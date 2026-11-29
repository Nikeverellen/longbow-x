/**
 * C5 — Traces and router: every run in our trace tables with journey ID, model,
 * prompt version and cost; model calls go through our router.
 *
 * In scope (VX-03): one router call writes exactly one trace row with those
 * fields (generate and stream paths); the Supabase sink writes the row to the
 * `traces` table; every agent's eve model comes from the router.
 * Out of scope: "every run" of the full A1 loop (needs VX-05..VX-07) and a live
 * Supabase check (needs VX-02's migration applied).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { generateText, streamText } from "ai";
import { describe, expect, it } from "vitest";
import {
  AGENTS,
  InMemoryTraceSink,
  SupabaseTraceSink,
  loadRouterConfig,
  routedModel,
  routerGenerateText,
  type TraceRow,
} from "../lib/router";
import { FAKE_PLAN, mockFactory } from "./helpers/mock-models";

const config = loadRouterConfig({ env: {} });
const TRACE_COLUMNS = [
  "agent",
  "cost_usd",
  "created_at",
  "id",
  "input_tokens",
  "journey_id",
  "latency_ms",
  "model",
  "output_tokens",
  "prompt_version",
  "route",
].sort();

describe("C5 traces and router", () => {
  it("a generate call writes one trace row with journey ID, model, prompt version and cost", async () => {
    const sink = new InMemoryTraceSink();
    const mocks = mockFactory({ cost: "0.00042", text: "spec gap" });
    let t = 1_000;
    const { text } = await routerGenerateText({
      agent: "structuring",
      journeyId: "J-TEST-0001",
      promptVersion: "structuring/v1",
      config,
      sink,
      modelFactory: mocks.factory,
      now: () => (t += 250),
      prompt: {
        instructions: "Place the note on a gap.",
        planContext: FAKE_PLAN,
        newInput: "Fake Garage A wants 0W-20 for hybrids.",
      },
    });

    expect(text).toBe("spec gap");
    expect(sink.rows).toHaveLength(1);
    const row = sink.rows[0]!;
    expect(Object.keys(row).sort()).toEqual(TRACE_COLUMNS);
    expect(row).toMatchObject({
      journey_id: "J-TEST-0001",
      agent: "structuring",
      route: "small",
      model: "mistral/mistral-small-latest",
      prompt_version: "structuring/v1",
      input_tokens: 120,
      output_tokens: 30,
      cost_usd: 0.00042,
      latency_ms: 250,
    });
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Date(row.created_at).toString()).not.toBe("Invalid Date");
  });

  it("a streamed call writes one trace row when the stream ends", async () => {
    const sink = new InMemoryTraceSink();
    const mocks = mockFactory({ cost: "0.0031" });
    const { model } = routedModel({
      agent: "briefs",
      journeyId: "J-TEST-0002",
      promptVersion: "briefs/v1",
      config,
      sink,
      modelFactory: mocks.factory,
    });
    const result = streamText({ model, prompt: "fake" });
    await result.text;
    await result.finishReason;
    expect(sink.rows).toHaveLength(1);
    expect(sink.rows[0]).toMatchObject({
      journey_id: "J-TEST-0002",
      agent: "briefs",
      route: "large",
      model: "mistral/mistral-small-latest",
      prompt_version: "briefs/v1",
      cost_usd: 0.0031,
    });
  });

  it("cost falls back to configured prices, and is null when nothing reports it", async () => {
    const priced = structuredClone(config);
    priced.routes.small.pricePerMillionTokensUsd = { input: 1, output: 3 };
    const sink = new InMemoryTraceSink();
    const mocks = mockFactory({ input: 1_000_000, output: 1_000_000 });
    const { model } = routedModel({
      agent: "ask",
      journeyId: "J-TEST-0003",
      promptVersion: "ask/v1",
      config: priced,
      sink,
      modelFactory: mocks.factory,
    });
    await generateText({ model, prompt: "fake" });
    expect(sink.rows[0]!.cost_usd).toBe(4);

    const noPrices = structuredClone(config);
    noPrices.routes.small.pricePerMillionTokensUsd = null;
    const unpriced = new InMemoryTraceSink();
    const { model: m2 } = routedModel({
      agent: "ask",
      journeyId: "J-TEST-0004",
      promptVersion: "ask/v1",
      config: noPrices,
      sink: unpriced,
      modelFactory: mockFactory().factory,
    });
    await generateText({ model: m2, prompt: "fake" });
    expect(unpriced.rows[0]!.cost_usd).toBeNull();
  });

  it("the Supabase sink posts the row to the traces table", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(null, { status: 201 });
    }) as unknown as typeof fetch;
    const sink = new SupabaseTraceSink({
      url: "https://example.supabase.test/",
      serviceKey: "test-key-not-real",
      fetch: fakeFetch,
    });
    const row: TraceRow = {
      id: "00000000-0000-4000-8000-000000000001",
      journey_id: "J-TEST-0005",
      agent: "planner",
      route: "large",
      model: "mistral/mistral-large-latest",
      prompt_version: "planner/v1",
      input_tokens: 10,
      output_tokens: 5,
      cost_usd: 0.001,
      latency_ms: 12,
      created_at: "2026-11-27T00:00:00.000Z",
    };
    await sink.write(row);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://example.supabase.test/rest/v1/traces");
    expect(calls[0]!.init.method).toBe("POST");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(row);

    const failing = new SupabaseTraceSink({
      url: "https://example.supabase.test",
      serviceKey: "test-key-not-real",
      fetch: (async () => new Response("secret echo", { status: 500 })) as unknown as typeof fetch,
    });
    await expect(failing.write(row)).rejects.toThrow("HTTP 500");
    await expect(failing.write(row)).rejects.not.toThrow("secret echo");
  });

  it("every agent's eve model comes from the router", () => {
    for (const agent of AGENTS) {
      const src = readFileSync(join(import.meta.dirname, "..", "agents", agent, "agent", "agent.ts"), "utf8");
      expect(src, agent).toContain('from "../../../lib/router/eve"');
      expect(src, agent).toContain(`eveRoutedModel({ agent: "${agent}"`);
      expect(src, agent).not.toMatch(/model:\s*["'`]/); // no hard-coded model id
    }
  });
});
