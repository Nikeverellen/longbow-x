/**
 * I3 — Product terms in speech (VX-05b).
 *
 * Offline (always): a voice note in a DM is downloaded, transcribed through
 * lib/router with a context-bias list (product terms plus the sender's outlet
 * names and towns), and the transcript goes through the same note pipeline:
 * stored as source "voice", with the transcript as the original quote, on one
 * journey ID with its own trace row (route "transcribe", audio seconds, cost).
 *
 * Live (opt-in): put English voice clips in tests/fixtures/voice/ with an
 * expected.json of { "file": "exact words" } and run with LONGBOW_LIVE_EVAL=1
 * and MISTRAL_API_KEY. Pass: 9 of 10 clips have every product term and
 * garage name right ("0W-20", "dexos2", "DX2", Müller, Kälin, Rossi).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { handleMessage } from "../agents/intake/agent/lib/dm";
import { InMemoryTraceSink } from "../lib/router";
import { BASE_BIAS_WORDS, biasTerms, transcribe } from "../lib/router/transcription";
import { makePlanLive } from "./db/harness";
import { fakeSlack } from "./helpers/planner-fixtures";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";
import { dm, noteWorld } from "./helpers/dm-harness";

let w: Awaited<ReturnType<typeof noteWorld>>;
beforeEach(async () => {
  w = await noteWorld();
  await makePlanLive(w.db);
}, 60_000);

describe("I3 (offline): a voice note goes through transcription, then the same pipeline", () => {
  it("bias terms are single words: names split, punctuation dropped, no duplicates", () => {
    expect(biasTerms(["Auto Brunner", "Garage Kälin", "Auto Huber", "0W-20", "Castrol,", " DX2 "])).toEqual(["Auto", "Brunner", "Garage", "Kälin", "Huber", "0W-20", "Castrol", "DX2"]);
  });

  it("downloads, transcribes with the bias list, and stores a voice signal with the transcript as the quote", async () => {
    const asked: { url?: string; bias?: readonly string[]; journeyId?: string; agent?: string } = {};
    const d = w.deps([ANSWERS.mueller], {
      downloadFile: async (url) => ((asked.url = url), new Uint8Array([1, 2, 3])),
      transcribe: async (r) => ((asked.bias = r.biasWords), (asked.journeyId = r.journeyId), (asked.agent = r.agent), { text: NOTES.mueller, model: "mistral/voxtral-mini-latest" }),
    });
    const slack = fakeSlack();
    const result = await handleMessage(d, slack.api, dm("U0MARCO", "", { audio: { url: "https://files.slack.com/files-pri/T1-F1/voice.webm", mimeType: "audio/webm", size: 2048 } }));
    expect(result).toBe("note_summary_posted");
    expect(asked.url).toBe("https://files.slack.com/files-pri/T1-F1/voice.webm");
    expect(asked.agent).toBe("intake");
    expect(asked.bias).toEqual(expect.arrayContaining(["Garage Müller", "Garage Kälin", "Garage Rossi", "Zug", "Castrol"]));
    expect(slack.calls.at(-1)!.body.text).toBe("Garage Müller, Zug: wants 0W-20 hybrid, currently Castrol, delivery late twice. Correct?");
    const [s] = await w.signalRows();
    expect(s).toMatchObject({ source: "voice", original_quote: NOTES.mueller, transcript: NOTES.mueller, journey_id: asked.journeyId });
  });

  it("Sandra's voice notes are biased toward her own outlets only", async () => {
    let bias: readonly string[] = [];
    const d = w.deps([ANSWERS.rossi], {
      downloadFile: async () => new Uint8Array([1]),
      transcribe: async (r) => ((bias = r.biasWords ?? []), { text: NOTES.rossi, model: "m" }),
    });
    await handleMessage(d, fakeSlack().api, dm("U0SANDRA", "", { audio: { url: "https://files.slack.com/x", mimeType: "audio/mp4" } }));
    expect(bias).toContain("Garage Rossi");
    expect(bias).not.toContain("Garage Frei");
  });

  it("an empty transcript saves nothing; a too-large file is refused", async () => {
    const d = w.deps([ANSWERS.mueller], { downloadFile: async () => new Uint8Array([1]), transcribe: async () => ({ text: "  ", model: "m" }) });
    expect(await handleMessage(d, fakeSlack().api, dm("U0MARCO", "", { audio: { url: "https://files.slack.com/x", mimeType: "audio/webm" } }))).toBe("voice_empty");
    const big = fakeSlack();
    expect(await handleMessage(d, big.api, dm("U0MARCO", "", { audio: { url: "https://files.slack.com/x", mimeType: "audio/webm", size: 30 * 1024 * 1024 } }))).toBe("note_failed");
    expect(await w.signalRows()).toHaveLength(0);
  });

  it("the router's transcribe sends the bias list to Voxtral and writes one trace row (audio seconds, cost, no text)", async () => {
    const sink = new InMemoryTraceSink();
    let sent: Record<string, unknown> | undefined;
    const factory = () => ({
      specificationVersion: "v4" as const,
      provider: "mistral.transcription",
      modelId: "voxtral-mini-latest",
      async doGenerate(options: { providerOptions?: Record<string, unknown> }) {
        sent = options.providerOptions;
        return {
          text: NOTES.mueller, segments: [], language: "en", durationInSeconds: 60, warnings: [],
          response: { timestamp: new Date(), modelId: "voxtral-mini-2602" },
        };
      },
    });
    const r = await transcribe({ agent: "intake", journeyId: "J-I3", promptVersion: "intake/voice-v1", audio: new Uint8Array([1]), mediaType: "audio/webm", biasWords: ["Garage Müller"], factory: factory as never, sink, env: {} });
    expect(r.text).toBe(NOTES.mueller);
    const bias = (sent?.mistral as { contextBias: string[] }).contextBias;
    expect(bias).toEqual(expect.arrayContaining([...BASE_BIAS_WORDS, "Garage", "Müller"]));
    // Mistral refuses terms with spaces or commas (live 400 on "Auto Brunner").
    for (const t of bias) expect(t).not.toMatch(/[\s,]/);
    expect(sink.rows).toHaveLength(1);
    expect(sink.rows[0]).toMatchObject({ journey_id: "J-I3", agent: "intake", route: "transcribe", audio_seconds: 60, cost_usd: 0.003 });
    expect(JSON.stringify(sink.rows[0])).not.toContain("Müller");
  });
});

const dir = join(import.meta.dirname, "fixtures", "voice");
const expectedPath = join(dir, "expected.json");
const live = process.env.LONGBOW_LIVE_EVAL === "1" && !!process.env.MISTRAL_API_KEY && existsSync(expectedPath);
const TERMS = ["0W-20", "dexos2", "DX2", "Müller", "Kälin", "Rossi"];

describe.skipIf(!live)("I3 (live): 9 of 10 clips transcribed right on Voxtral", () => {
  it("gets the product terms and garage names right", async () => {
    const expected = JSON.parse(readFileSync(expectedPath, "utf8")) as Record<string, string>;
    let right = 0;
    for (const [file, words] of Object.entries(expected)) {
      const r = await transcribe({ agent: "intake", journeyId: "J-I3-live", promptVersion: "intake/voice-v1", audio: readFileSync(join(dir, file)), mediaType: "audio/mpeg", sink: new InMemoryTraceSink() });
      const needed = TERMS.filter((t) => words.includes(t));
      if (needed.every((t) => r.text.includes(t))) right++;
    }
    expect(right).toBeGreaterThanOrEqual(Math.ceil(Object.keys(expected).length * 0.9));
  }, 300_000);
});
