/**
 * Mistral models are called directly on Mistral's API with our own
 * MISTRAL_API_KEY (no AI Gateway in the path); every other provider still
 * goes through AI Gateway. Without the key, a Mistral call fails before any
 * request. The key never reaches a trace row. No real calls are made.
 */
import { generateText } from "ai";
import { describe, expect, it } from "vitest";
import { InMemoryTraceSink, loadRouterConfig, routedModel } from "../lib/router";
import { MissingProviderKeyError, costOf, defaultModelFactory, resolveRoute } from "../lib/router";
import { mockFactory } from "./helpers/mock-models";

const FAKE_KEY = "test-mistral-key-not-real";

describe("Mistral direct", () => {
  it("mistral/* builds a Mistral provider model with the model name after the slash", () => {
    const m = defaultModelFactory({ MISTRAL_API_KEY: FAKE_KEY })("mistral/mistral-small-latest");
    expect(m.provider).toBe("mistral.chat");
    expect(m.modelId).toBe("mistral-small-latest");
  });

  it("other providers still go through AI Gateway", () => {
    const m = defaultModelFactory({})("deepseek/deepseek-v4-pro");
    expect(m.provider).toBe("gateway");
    expect(m.modelId).toBe("deepseek/deepseek-v4-pro");
  });

  it("without MISTRAL_API_KEY a Mistral route fails before any call", () => {
    expect(() => defaultModelFactory({})("mistral/mistral-large-latest")).toThrow(MissingProviderKeyError);
    expect(() =>
      routedModel({ agent: "planner", journeyId: "J", promptVersion: "p", config: loadRouterConfig({ env: {} }), env: {} }),
    ).toThrow(/MISTRAL_API_KEY is not set/);
  });

  it("both default routes are Mistral, called directly", () => {
    const config = loadRouterConfig({ env: {} });
    expect(resolveRoute("structuring", config).model).toBe("mistral/mistral-small-latest");
    expect(resolveRoute("planner", config)).toMatchObject({ route: "large", model: "mistral/mistral-small-latest" });
  });

  it("cost comes from the list prices in routes.json when the provider reports none", () => {
    const route = resolveRoute("planner", loadRouterConfig({ env: {} }));
    const usage = { inputTokens: { total: 1_000_000 }, outputTokens: { total: 1_000_000 } } as Parameters<typeof costOf>[0];
    expect(costOf(usage, undefined, route)).toBeCloseTo(0.15 + 0.6, 9);
  });

  it("the key never appears in the trace row", async () => {
    const sink = new InMemoryTraceSink();
    const { model } = routedModel({
      agent: "structuring", journeyId: "J-M-1", promptVersion: "structuring/v1",
      config: loadRouterConfig({ env: {} }), sink, modelFactory: mockFactory().factory, env: { MISTRAL_API_KEY: FAKE_KEY },
    });
    await generateText({ model, prompt: "fake note" });
    expect(sink.rows).toHaveLength(1);
    expect(JSON.stringify(sink.rows)).not.toContain(FAKE_KEY);
  });
});
