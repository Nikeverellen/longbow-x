/**
 * House rule 10 (VX-03 done-when 4): plan context first in every prompt, the
 * new input last. No test ID in the brief; it backs C5 and the caching order.
 */
import { describe, expect, it } from "vitest";
import {
  InMemoryTraceSink,
  assertPlanFirst,
  buildPlanPrompt,
  loadRouterConfig,
  routerGenerateText,
} from "../lib/router";
import { FAKE_PLAN, mockFactory } from "./helpers/mock-models";

describe("rule 10: plan context first, new input last", () => {
  it("builds plan context, then other context in order, then the new input", () => {
    const prompt = buildPlanPrompt({
      instructions: "You are structuring.",
      planContext: FAKE_PLAN,
      context: [
        { label: "outlets", text: "Fake Garage A, Fake Garage B" },
        { label: "competitors", text: "Competitor 1" },
      ],
      newInput: "Fake Garage A wants 0W-20.",
    });
    expect(prompt.system).toBe("You are structuring.");
    const texts = prompt.messages.map((m) => m.content as string);
    expect(texts[0]).toMatch(/^<plan_context>\n.*18%/);
    expect(texts[1]).toMatch(/^<outlets>/);
    expect(texts[2]).toMatch(/^<competitors>/);
    expect(texts[3]).toBe("<new_input>\nFake Garage A wants 0W-20.\n</new_input>");
  });

  it("refuses a prompt without plan context or new input", () => {
    expect(() => buildPlanPrompt({ instructions: "x", planContext: " ", newInput: "n" })).toThrow(/planContext/);
    expect(() => buildPlanPrompt({ instructions: "x", planContext: FAKE_PLAN, newInput: "" })).toThrow(/newInput/);
  });

  it("refuses context labels that would impersonate the plan or the new input", () => {
    expect(() =>
      buildPlanPrompt({
        instructions: "x",
        planContext: FAKE_PLAN,
        context: [{ label: "new_input", text: "early" }],
        newInput: "n",
      }),
    ).toThrow(/reserved/);
  });

  it("assertPlanFirst rejects a prompt in the wrong order", () => {
    const good = buildPlanPrompt({ instructions: "x", planContext: FAKE_PLAN, newInput: "note" });
    expect(() => assertPlanFirst(good)).not.toThrow();
    expect(() => assertPlanFirst({ ...good, messages: [...good.messages].reverse() })).toThrow(/rule 10/);
  });

  it("the router sends the messages to the model in that order", async () => {
    const mocks = mockFactory();
    await routerGenerateText({
      agent: "structuring",
      journeyId: "J-R10-1",
      promptVersion: "structuring/v2",
      config: loadRouterConfig({ env: {} }),
      sink: new InMemoryTraceSink(),
      modelFactory: mocks.factory,
      prompt: { instructions: "sys", planContext: FAKE_PLAN, newInput: "the new note" },
    });
    const sent = mocks.models.get("mistral/mistral-small-latest")!.doGenerateCalls[0]!.prompt;
    expect(sent.map((m) => m.role)).toEqual(["system", "user", "user"]);
    const textOf = (i: number) => JSON.stringify(sent[i]!.content);
    expect(textOf(1)).toContain("<plan_context>");
    expect(textOf(2)).toContain("the new note");
  });
});
