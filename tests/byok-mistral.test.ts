/**
 * Our own Mistral key goes to AI Gateway on every Mistral call (request-scoped
 * BYOK), so Mistral bills our account. The key never reaches a trace row, and
 * on Vercel a Mistral call without the key fails instead of falling back to
 * Gateway's own credentials. No real calls: mock models only.
 */
import { generateText, streamText } from "ai";
import { describe, expect, it } from "vitest";
import { InMemoryTraceSink, loadRouterConfig, routedModel } from "../lib/router";
import { MissingProviderKeyError, byokFor } from "../lib/router/model";
import { mockFactory } from "./helpers/mock-models";

const FAKE_KEY = "test-mistral-key-not-real";

function call(env: Record<string, string | undefined>, configEnv: Record<string, string> = {}) {
  const sink = new InMemoryTraceSink();
  const mocks = mockFactory();
  const { model, route } = routedModel({
    agent: "structuring",
    journeyId: "J-BYOK-1",
    promptVersion: "structuring/v1",
    config: loadRouterConfig({ env: configEnv }),
    sink,
    modelFactory: mocks.factory,
    env,
  });
  return { model, route, sink, mocks };
}

describe("Mistral key as request-scoped BYOK", () => {
  it("sends MISTRAL_API_KEY with a generate call, with no region pin", async () => {
    const { model, route, sink, mocks } = call({ MISTRAL_API_KEY: FAKE_KEY });
    await generateText({ model, prompt: "fake note" });
    const sent = mocks.models.get(route.model)!.doGenerateCalls[0]!;
    expect(sent.providerOptions?.gateway).toMatchObject({ byok: { mistral: [{ apiKey: FAKE_KEY }] } });
    expect(sent.providerOptions?.gateway).not.toHaveProperty("inferenceRegion");
    expect(sink.rows).toHaveLength(1);
  });

  it("sends it with a stream call too", async () => {
    const { model, route, mocks } = call({ MISTRAL_API_KEY: FAKE_KEY });
    const r = streamText({ model, prompt: "fake note" });
    await r.text;
    const sent = mocks.models.get(route.model)!.doStreamCalls[0]!;
    expect(sent.providerOptions?.gateway).toMatchObject({ byok: { mistral: [{ apiKey: FAKE_KEY }] } });
  });

  it("a caller cannot replace our key", async () => {
    const { model, route, mocks } = call({ MISTRAL_API_KEY: FAKE_KEY });
    await generateText({
      model,
      prompt: "fake note",
      providerOptions: { gateway: { byok: { mistral: [{ apiKey: "someone-else" }] } } },
    });
    const sent = mocks.models.get(route.model)!.doGenerateCalls[0]!;
    expect(sent.providerOptions?.gateway).toMatchObject({ byok: { mistral: [{ apiKey: FAKE_KEY }] } });
  });

  it("the key never appears in the trace row", async () => {
    const { model, sink } = call({ MISTRAL_API_KEY: FAKE_KEY });
    await generateText({ model, prompt: "fake note" });
    expect(JSON.stringify(sink.rows)).not.toContain(FAKE_KEY);
  });

  it("on Vercel, a Mistral call without the key fails before reaching the model", async () => {
    const { model, route, sink, mocks } = call({ VERCEL: "1" });
    await expect(generateText({ model, prompt: "fake note" })).rejects.toThrow(MissingProviderKeyError);
    expect(mocks.models.get(route.model)?.doGenerateCalls ?? []).toHaveLength(0);
    expect(sink.rows).toHaveLength(0);
  });

  it("locally without the key, no BYOK is sent (Gateway's own login is used)", () => {
    const route = { model: "mistral/mistral-small" } as Parameters<typeof byokFor>[0];
    expect(byokFor(route, {})).toBeUndefined();
  });

  it("a non-Mistral route (I1 DeepSeek on Baseten) gets no Mistral key", async () => {
    const { model, route, mocks } = call(
      { MISTRAL_API_KEY: FAKE_KEY, VERCEL: "1" },
      { LONGBOW_ROUTE_SMALL_MODEL: "deepseek/deepseek-v4-pro", LONGBOW_ROUTE_SMALL_PROVIDER_ONLY: "baseten" },
    );
    await generateText({ model, prompt: "fake note" });
    const gw = mocks.models.get(route.model)!.doGenerateCalls[0]!.providerOptions?.gateway as Record<string, unknown>;
    expect(gw.byok).toBeUndefined();
    expect(JSON.stringify(gw)).not.toContain(FAKE_KEY);
  });
});
