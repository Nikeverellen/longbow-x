// P2 — the improvement loop (VX-10). Each eval case is a correction from the
// field (labels: correct, gap_correct; see agents/structuring/agent/lib/eval-set.ts).
// A prompt is scored on how often structuring now gives what the person said
// it should be. Pure scoring here; scripts/eval-structuring.ts runs the model.

import type { EvalCase } from "../../agents/structuring/agent/lib/eval-set";
import type { Structured } from "../../agents/structuring/agent/lib/structure";

export interface CaseScore {
  readonly labelId: string;
  readonly fields: number;
  readonly right: number;
}

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x) => b.includes(x));

/** Scores one structuring result against the fields the person set (outlet, competitor, gaps). */
export function scoreCase(c: EvalCase, s: Structured | null): CaseScore {
  const exp = c.expected as { outlet_id?: string | null; competitor_id?: string | null; gaps?: string[] };
  const checks: boolean[] = [];
  if ("outlet_id" in exp) checks.push((s?.outlet?.id ?? s?.suggestedOutlet?.id ?? null) === (exp.outlet_id ?? null));
  if ("competitor_id" in exp) checks.push((s?.competitor?.id ?? null) === (exp.competitor_id ?? null));
  if (exp.gaps) checks.push(sameSet(s?.gaps.length ? s.gaps : (s?.proposedGaps ?? []), exp.gaps));
  return { labelId: c.labelId, fields: checks.length, right: checks.filter(Boolean).length };
}

export interface PromptScore {
  readonly prompt: string;
  readonly cases: number;
  readonly accuracy: number;
}

export function aggregate(prompt: string, scores: readonly CaseScore[]): PromptScore {
  const fields = scores.reduce((n, s) => n + s.fields, 0);
  const right = scores.reduce((n, s) => n + s.right, 0);
  return { prompt, cases: scores.length, accuracy: fields ? right / fields : 0 };
}

/** v2 ships only if it holds: at least as accurate as the current prompt on the same cases. */
export function shipDecision(current: PromptScore, candidate: PromptScore): { ships: boolean; text: string } {
  const ships = candidate.cases > 0 && candidate.accuracy >= current.accuracy;
  const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
  return {
    ships,
    text: `${current.prompt}: ${pct(current.accuracy)} · ${candidate.prompt}: ${pct(candidate.accuracy)} on ${candidate.cases} cases → ${ships ? "candidate holds: ship it" : "candidate doesn't hold: keep the current prompt"}.`,
  };
}
