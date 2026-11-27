/**
 * I1 — Swap the model by config (route-switch part only).
 *
 * In scope (VX-03): structuring on the small route, planner / situation pack /
 * briefs on the large route; switching a route by config file or environment
 * variable changes the model with no code change; the trace shows which model
 * answered; the AI Gateway inference region is set on every request.
 * Out of scope: rerunning A1 on the switched route and comparing results (needs
 * the full loop), and a live call to the Baseten DeepSeek deployment.
 */
import { generateText, streamText } from "ai";
import { describe, expect, it } from "vitest";
import routesFile from "../lib/router/routes.json";
import { InMemoryTraceSink, loadRouterConfig, resolveRoute, routedModel } from "../lib/router";
import { mockFactory } from "./helpers/mock-models";

describe("I1 swap the model by config", () => {
  it("default routes: structuring small; planner, routing (situation pack) and briefs large", () => {
    const config = loadRouterConfig({ env: {} });
    expect(resolveRoute("structuring", config)).toMatchObject({ route: "small", model: "mistral/mistral-small" });
    for (const agent of ["planner", "routing", "briefs"] as const) {
      expect(resolveRoute(agent, config)).toMatchObject({ route: "large", model: "mistral/mistral-large-4" });
    }
  });

  it("an env variable switches one route to DeepSeek on Baseten; the trace shows the new model", async () => {
    const config = loadRouterConfig({
      env: {
        LONGBOW_ROUTE_SMALL_MODEL: "deepseek/deepseek-v4-pro",
        LONGBOW_ROUTE_SMALL_PROVIDER_ONLY: "baseten",
      },
    });
    const sink = new InMemoryTraceSink();
    const mocks = mockFactory();
    const { model } = routedModel({
      agent: "structuring",
      journeyId: "J-I1-1",
      promptVersion: "structuring/v1",
      config,
      sink,
      modelFactory: mocks.factory,
    });
    await generateText({ model, prompt: "fake note" });

    expect(mocks.requestedIds).toEqual(["deepseek/deepseek-v4-pro"]);
    expect(sink.rows[0]).toMatchObject({ route: "small", model: "deepseek/deepseek-v4-pro" });
    const sent = mocks.models.get("deepseek/deepseek-v4-pro")!.doGenerateCalls[0]!;
    expect(sent.providerOptions?.gateway).toMatchObject({ only: ["baseten"] });
    // The large route is untouched.
    expect(resolveRoute("planner", config).model).toBe("mistral/mistral-large-4");
  });

  it("the config file switches a route, and an agent can be moved to another route", () => {
    const file = structuredClone(routesFile) as typeof routesFile;
    file.routes.large.model = "deepseek/deepseek-v4-pro";
    const config = loadRouterConfig({ file, env: { LONGBOW_AGENT_ASK_ROUTE: "large" } });
    expect(resolveRoute("briefs", config).model).toBe("deepseek/deepseek-v4-pro");
    expect(resolveRoute("ask", config)).toMatchObject({ route: "large", model: "deepseek/deepseek-v4-pro" });
  });

  it("the trace records the model that answered, as the response reports it", async () => {
    const sink = new InMemoryTraceSink();
    const { model } = routedModel({
      agent: "planner",
      journeyId: "J-I1-2",
      promptVersion: "planner/v1",
      config: loadRouterConfig({ env: {} }),
      sink,
      modelFactory: mockFactory({ answeredBy: "mistral/mistral-large-4-2611" }).factory,
    });
    await generateText({ model, prompt: "fake" });
    expect(sink.rows[0]!.model).toBe("mistral/mistral-large-4-2611");
  });

  it("the EU inference region is set on every request, generate and stream, and a caller cannot drop it", async () => {
    const config = loadRouterConfig({ env: {} });
    const mocks = mockFactory();
    const { model } = routedModel({
      agent: "briefs",
      journeyId: "J-I1-3",
      promptVersion: "briefs/v1",
      config,
      sink: new InMemoryTraceSink(),
      modelFactory: mocks.factory,
    });
    await generateText({
      model,
      prompt: "fake",
      providerOptions: { gateway: { inferenceRegion: { scope: "global" }, tags: ["demo"] } },
    });
    const s = streamText({ model, prompt: "fake" });
    await s.text;

    const mock = mocks.models.get("mistral/mistral-large-4")!;
    const region = { scope: "zone", geoRegion: "eu" };
    expect(mock.doGenerateCalls[0]!.providerOptions?.gateway).toMatchObject({ inferenceRegion: region, tags: ["demo"] });
    expect(mock.doStreamCalls[0]!.providerOptions?.gateway).toMatchObject({ inferenceRegion: region });
  });

  it("an invalid switch fails loudly before any call", () => {
    expect(() => loadRouterConfig({ env: { LONGBOW_ROUTE_SMALL_MODEL: "not a model id" } })).toThrow();
    expect(() => loadRouterConfig({ env: { LONGBOW_INFERENCE_REGION: "mars" } })).toThrow();
    expect(() => loadRouterConfig({ env: { LONGBOW_AGENT_PLANNER_ROUTE: "medium" } })).toThrow();
  });
});
