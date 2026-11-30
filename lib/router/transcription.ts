/**
 * Voice-to-text through the router (VX-05b, test I3).
 *
 * First choice: Mistral Voxtral Mini Transcribe, called directly with
 * MISTRAL_API_KEY like every Mistral model, with a context-bias word list of
 * product terms and outlet names so "0W-20", "dexos2" and "Müller" come out
 * as spoken. The model is switchable by config (LONGBOW_TRANSCRIBE_MODEL); the
 * backup (GPT-4o mini Transcribe via AI Gateway) is one env change away once
 * it's needed (spec §5: decide on the first run of I3).
 *
 * Every call writes one trace row: journey ID, agent, route "transcribe", the
 * model, prompt version, audio seconds and cost from the per-minute price.
 * The transcript itself never goes in the trace.
 */
import { transcribe as sdkTranscribe, gateway } from "ai";
import { createMistral } from "@ai-sdk/mistral";
import type { TranscriptionModelV4 } from "@ai-sdk/provider";
import type { AgentName } from "./config";
import { MissingProviderKeyError } from "./model";
import { getDefaultTraceSink, type TraceSink } from "./trace";

export const DEFAULT_TRANSCRIBE_MODEL = "mistral/voxtral-mini-latest";
/** USD per minute of audio, Mistral's list price for Voxtral Mini Transcribe. */
export const TRANSCRIBE_PRICE_PER_MINUTE_USD: Readonly<Record<string, number>> = {
  "mistral/voxtral-mini-latest": 0.003,
};

/** Product terms and names that recognition should favour (context bias). */
export const BASE_BIAS_WORDS = ["0W-20", "5W-30", "dexos2", "DX2", "Castrol", "Total", "OEM", "hybrid"];

type Env = Record<string, string | undefined>;
export type TranscriptionFactory = (modelId: string) => TranscriptionModelV4;

export function defaultTranscriptionFactory(env: Env = process.env): TranscriptionFactory {
  return (modelId) => {
    const [provider, ...rest] = modelId.split("/");
    if (provider === "mistral") {
      const apiKey = env.MISTRAL_API_KEY?.trim();
      if (!apiKey) throw new MissingProviderKeyError("mistral", "MISTRAL_API_KEY");
      return createMistral({ apiKey }).transcription(rest.join("/") as never) as TranscriptionModelV4;
    }
    return gateway.transcriptionModel?.(modelId) as TranscriptionModelV4;
  };
}

/**
 * Mistral's context bias takes single terms: no spaces, no commas. Names such
 * as "Auto Brunner" are split into their words ("Auto", "Brunner"), stray
 * punctuation is dropped, and duplicates go; at most 100 terms.
 */
export function biasTerms(words: readonly string[]): string[] {
  const out = new Set<string>();
  for (const w of words) {
    for (const part of w.split(/[\s,]+/)) {
      const term = part.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
      if (term.length >= 2) out.add(term);
    }
  }
  return [...out].slice(0, 100);
}

export interface TranscribeRequest {
  agent: AgentName;
  journeyId: string;
  promptVersion: string;
  audio: Uint8Array;
  mediaType: string;
  /** Product terms and outlet names to bias recognition toward. */
  biasWords?: readonly string[];
  /** Tests pass a fake. */
  factory?: TranscriptionFactory;
  sink?: TraceSink;
  env?: Env;
  now?: () => number;
}

export interface TranscribeResult {
  text: string;
  model: string;
  durationSeconds: number | null;
}

export async function transcribe(request: TranscribeRequest): Promise<TranscribeResult> {
  const env = request.env ?? process.env;
  const modelId = env.LONGBOW_TRANSCRIBE_MODEL?.trim() || DEFAULT_TRANSCRIBE_MODEL;
  const model = (request.factory ?? defaultTranscriptionFactory(env))(modelId);
  const now = request.now ?? (() => Date.now());
  const bias = biasTerms([...BASE_BIAS_WORDS, ...(request.biasWords ?? [])]);
  const started = now();
  const result = await sdkTranscribe({
    model,
    audio: request.audio,
    providerOptions: { mistral: { contextBias: bias, language: "en" } },
  });
  const seconds = typeof result.durationInSeconds === "number" ? result.durationInSeconds : null;
  const perMinute = TRANSCRIBE_PRICE_PER_MINUTE_USD[modelId];
  await (request.sink ?? getDefaultTraceSink()).write({
    id: crypto.randomUUID(),
    journey_id: request.journeyId,
    agent: request.agent,
    route: "transcribe",
    model: result.responses?.[0]?.modelId ? `${modelId.split("/")[0]}/${result.responses[0].modelId}` : modelId,
    prompt_version: request.promptVersion,
    input_tokens: null,
    output_tokens: null,
    cost_usd: seconds != null && perMinute != null ? (seconds / 60) * perMinute : null,
    audio_seconds: seconds,
    latency_ms: Math.max(0, Math.round(now() - started)),
    created_at: new Date().toISOString(),
  });
  return { text: result.text, model: modelId, durationSeconds: seconds };
}
