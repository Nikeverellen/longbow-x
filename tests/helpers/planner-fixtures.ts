// Shared fixtures for the VX-11 planner tests: a fresh database with the real
// migrations and seed, a store on it, a fake planner model and a fake Slack.
import { freshDb } from "../db/harness";
import { SqlPlanStore } from "../../lib/db/plan-store";
import { SqlSignalStore } from "../../lib/db/signal-store";
import type { PlannerModel } from "../../agents/planner/agent/lib/plan-flow";
import { parsePersonaDirectory } from "../../lib/personas";

export const GOOD_DRAFT = JSON.stringify({
  summary:
    "We hold {capture} against a target of {target_capture}, with {volume_to_target} still to win. The gap of {gap_total} splits {split_coverage} coverage, {split_share} share and {split_spec} spec.",
  priorities: [
    { gap: "coverage", title: "Reach the unserved workshops", text: "Appoint points of sale for the {gap_coverage} we do not reach today." },
    { gap: "share", title: "Win back competitor volume", text: "Convert {gap_share} held by competitors at workshops we already serve." },
    { gap: "spec", title: "Decide on the hybrid spec", text: "{gap_spec} needs a spec we cannot serve: a product decision, not a sales target." },
  ],
});

export function fakeModel(answers: string[]) {
  const calls: Parameters<PlannerModel>[0][] = [];
  const model: PlannerModel = async (input) => {
    calls.push(input);
    return { text: answers[Math.min(calls.length - 1, answers.length - 1)]!, model: "mock/planner" };
  };
  return { model, calls };
}

export async function plannerDb() {
  const db = await freshDb();
  const store = new SqlPlanStore((sql, params) => db.query(sql, params) as never);
  const signals = new SqlSignalStore((sql, params) => db.query(sql, params) as never);
  return { db, store, signals };
}

export function fakeSlack() {
  const calls: { op: string; body: Record<string, unknown> }[] = [];
  return {
    calls,
    api: { request: async (op: string, body: unknown) => (calls.push({ op, body: body as Record<string, unknown> }), { ok: true }) },
  };
}

export const directory = parsePersonaDirectory(
  JSON.stringify({ U0MARCO: "marco", U0SANDRA: "sandra", U0NICOLAS: "nicolas", U0BRANDX: "brand_x" }),
);
