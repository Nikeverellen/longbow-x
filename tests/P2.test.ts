/**
 * P2 — The improvement loop runs once (VX-10). The eval set is built from the
 * field's corrections; the current and a candidate structuring prompt are
 * scored on it side by side; the candidate ships only if it holds. Offline
 * here with a fake model; `npm run eval:structuring` runs it on the real
 * corrections and the real model.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { evalSetFromLabels } from "../agents/structuring/agent/lib/eval-set";
import { STRUCTURING_INSTRUCTIONS, acceptStructuring } from "../agents/structuring/agent/lib/structure";
import { aggregate, scoreCase, shipDecision } from "../lib/report/eval";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";

const OUTLETS = [
  { id: "garage-mueller", name: "Garage Müller", town: "Zug", wholesaler_id: "autoteile-mitte" },
  { id: "auto-keller", name: "Auto Keller", town: "Luzern", wholesaler_id: "autoteile-mitte" },
];
const COMPETITORS = [{ id: "castrol", name: "Castrol" }, { id: "total", name: "Total" }];

// Two corrections from the field, as labels (the A2 "not Castrol, Total" and a gap fix).
const LABELS = [
  { id: "l1", subject_table: "signals", subject_id: "s1", kind: "correct", who: "marco", model: "m", prompt_version: "structuring/v2", created_at: "2026-11-30T08:00:00Z",
    original_output: { competitor_id: "castrol", gaps: ["spec", "coverage"] }, change: { correction: "not Castrol, Total", note: NOTES.mueller, after: { outlet_id: "garage-mueller", competitor_id: "total", gaps: ["spec", "coverage"] } } },
  { id: "l2", subject_table: "signals", subject_id: "s2", kind: "gap_correct", who: "marco", model: "m", prompt_version: "structuring/v2", created_at: "2026-11-30T08:05:00Z",
    original_output: { gaps: ["spec"] }, change: { gaps: ["share"], note: "Auto Keller in Luzern: Castrol gives a bigger rebate." } },
];

describe("P2: current vs candidate prompt on the eval set from corrections", () => {
  it("builds the eval set, scores both prompts, and ships the candidate only if it holds", () => {
    const cases = evalSetFromLabels(LABELS);
    expect(cases).toHaveLength(2);
    // What each prompt's (fake) model answered for each case.
    const rebate = { ...ANSWERS.keller, points: ["Castrol gives a bigger rebate"] };
    const currentAnswers = [ANSWERS.mueller /* still Castrol */, { ...rebate, gaps: ["spec"] }];
    const candidateAnswers = [{ ...ANSWERS.mueller, competitor: "Total" }, { ...rebate, gaps: ["share"], competitor: "Castrol" }];
    const score = (answers: unknown[]) => cases.map((c, i) => scoreCase(c, acceptStructuring(JSON.stringify(answers[i]), `${c.note}\n${c.correction ?? ""}`, OUTLETS, COMPETITORS)));
    const current = aggregate("current prompt", score(currentAnswers));
    const candidate = aggregate("candidate prompt", score(candidateAnswers));
    expect(current.accuracy).toBeCloseTo(2 / 4, 9);
    expect(candidate.accuracy).toBe(1);
    const d = shipDecision(current, candidate);
    expect(d.ships).toBe(true);
    expect(d.text).toBe("current prompt: 50% · candidate prompt: 100% on 2 cases → candidate holds: ship it.");
    expect(shipDecision(candidate, current).ships).toBe(false);
  });

  it("the candidate prompt exists, differs from the current one, and keeps every current rule", () => {
    const cand = readFileSync("prompts/structuring-candidate.md", "utf8");
    expect(cand).not.toBe(STRUCTURING_INSTRUCTIONS);
    for (const line of STRUCTURING_INSTRUCTIONS.split("\n").filter((l) => l.startsWith("- "))) expect(cand).toContain(line);
    expect(cand).toContain('If the sender corrects themselves ("not Castrol, Total"), use the corrected value.');
  });
});
