/**
 * Extension point for voice-to-text (VX-05b, test I3). Not built yet.
 *
 * Plan (spec §5): first choice Mistral Voxtral Mini Transcribe V2 (EU) with a
 * context-bias word list (0W-20, dexos2, DX2, garage names); backup GPT-4o mini
 * Transcribe via AI Gateway. It goes through this router like every model call:
 * add a "transcribe" route to routes.json, call it from here, and write the same
 * TraceRow (tokens null, cost from the provider's per-minute price).
 */
import type { AgentName } from "./config";

export interface TranscribeRequest {
  agent: AgentName;
  journeyId: string;
  promptVersion: string;
  audio: Uint8Array;
  mediaType: string;
  /** Product terms and outlet names to bias recognition toward. */
  biasWords?: readonly string[];
}

export interface TranscribeResult {
  text: string;
  model: string;
}

export async function transcribe(_request: TranscribeRequest): Promise<TranscribeResult> {
  throw new Error("transcribe: not built yet (VX-05b). Voice-to-text goes through lib/router.");
}
