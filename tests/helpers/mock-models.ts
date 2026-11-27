/**
 * Mock models for router tests: no network, no keys. A factory hands the router
 * a MockLanguageModelV4 per model id and remembers what each one was called with.
 */
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";
import type { ModelFactory } from "../../lib/router/model";

export interface MockFactory {
  factory: ModelFactory;
  models: Map<string, MockLanguageModelV4>;
  requestedIds: string[];
}

const usage = (input: number, output: number) => ({
  inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: output, text: output, reasoning: 0 },
});

/**
 * @param cost  the cost AI Gateway reports in providerMetadata.gateway.cost; undefined = none
 * @param answeredBy  overrides the model id the response reports (default: the requested id)
 */
export function mockFactory(
  options: { text?: string; cost?: string; answeredBy?: string; input?: number; output?: number } = {},
): MockFactory {
  const models = new Map<string, MockLanguageModelV4>();
  const requestedIds: string[] = [];
  const text = options.text ?? "ok";
  const input = options.input ?? 120;
  const output = options.output ?? 30;
  const providerMetadata =
    options.cost !== undefined ? { gateway: { cost: options.cost } } : undefined;

  const factory: ModelFactory = (modelId) => {
    requestedIds.push(modelId);
    const answered = options.answeredBy ?? modelId;
    const model = new MockLanguageModelV4({
      provider: "gateway",
      modelId,
      doGenerate: async () => ({
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: "stop" },
        usage: usage(input, output),
        providerMetadata,
        response: { id: "resp-1", modelId: answered, timestamp: new Date(0) },
        warnings: [],
      }),
      doStream: async () => ({
        stream: simulateReadableStream<LanguageModelV4StreamPart>({
          chunks: [
            { type: "stream-start", warnings: [] },
            { type: "response-metadata", id: "resp-1", modelId: answered, timestamp: new Date(0) },
            { type: "text-start", id: "t1" },
            { type: "text-delta", id: "t1", delta: text },
            { type: "text-end", id: "t1" },
            {
              type: "finish",
              finishReason: { unified: "stop", raw: "stop" },
              usage: usage(input, output),
              providerMetadata,
            },
          ],
        }),
      }),
    });
    models.set(modelId, model);
    return model;
  };
  return { factory, models, requestedIds };
}

/** Fake plan text for prompts. Invented numbers, fake data only. */
export const FAKE_PLAN = "Territory Plan (Live, fake): target share 18%. Gaps: coverage 20, share 30, spec 50.";
