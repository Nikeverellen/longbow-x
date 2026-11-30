// The four fixed ask-the-plan queries (VX-13, rule 7). Parameterised, run in
// code through the asker's own persona session, so the database's walls
// decide what each answer may contain. The model never writes SQL: it only
// picks one of these and fills its parameters, which code validates first.
//
//   Q1  outlets with a signal on a spec in a period
//   Q2  gap split and capture vs target for the territory
//   Q3  patterns open on the plan, with counts
//   Q4  actions approved, with their leading indicator

import type { PersonaReader } from "./persona-session";
import { computePlanNumbers, type PlanNumbers } from "../model/plan";

export const QUERY_IDS = ["Q1", "Q2", "Q3", "Q4"] as const;
export type QueryId = (typeof QUERY_IDS)[number];
export const PERIODS = ["this_week", "this_month", "last_4_weeks"] as const;
export type Period = (typeof PERIODS)[number];

export const QUERY_LABEL: Readonly<Record<QueryId, string>> = {
  Q1: "outlets with a signal on a spec in a period",
  Q2: "gap split and capture vs target for the territory",
  Q3: "patterns open on the plan, with counts",
  Q4: "actions approved, with their leading indicator",
};

export interface Q1Params { readonly spec: string; readonly period: Period }

export type Q1Result =
  | { readonly kind: "names"; readonly outlets: string[]; readonly wholesalers: number; readonly count: number }
  | { readonly kind: "totals"; readonly count: number; readonly region: string; readonly segment: string }
  | { readonly kind: "counts"; readonly count: number; readonly wholesalers: number };

export function periodStart(p: Period, now: Date): Date {
  if (p === "this_month") return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  if (p === "this_week") {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    return new Date(d.getTime() - ((d.getUTCDay() + 6) % 7) * 86_400_000);
  }
  return new Date(now.getTime() - 28 * 86_400_000);
}

/** Q1. Names for a rep or a wholesaler (their own outlets), counts across wholesalers for the owner, a territory total for the brand. */
export async function q1(reader: PersonaReader, tier: string, isOwner: boolean, params: Q1Params, now: Date): Promise<Q1Result> {
  if (tier === "brand") {
    const rows = await reader.brandSignalTotals(null, params.spec);
    // One row per topic; the largest is the safe total (no outlet counted twice across topics).
    const count = rows.reduce((n, r) => Math.max(n, r.outlet_count), 0);
    return { kind: "totals", count, region: rows[0]?.region_label ?? "the territory", segment: rows[0]?.segment ?? "" };
  }
  const since = periodStart(params.period, now).getTime();
  const [signals, outlets] = await Promise.all([reader.signals(), reader.outlets()]);
  const byId = new Map(outlets.map((o) => [o.id, o]));
  const ids = [...new Set(signals.filter((s) => s.status === "confirmed" && s.outlet_id && s.spec === params.spec && new Date(s.heard_at).getTime() >= since).map((s) => s.outlet_id!))]
    .filter((id) => byId.has(id));
  const wholesalers = new Set(ids.map((id) => byId.get(id)!.wholesaler_id)).size;
  if (isOwner) return { kind: "counts", count: ids.length, wholesalers };
  return { kind: "names", outlets: ids.map((id) => byId.get(id)!.name).sort((a, b) => a.localeCompare(b)), wholesalers, count: ids.length };
}

/** Q2. Distributor only (market facts and the plan). Null when the asker's walls don't reach them. */
export async function q2(reader: PersonaReader): Promise<{ numbers: PlanNumbers; factIds: string[] } | null> {
  const [plan, facts] = await Promise.all([reader.livePlan(), reader.marketFacts()]);
  if (!plan || facts.length === 0) return null;
  const numbers = computePlanNumbers("ch-pcmo-iw", facts, plan.target_capture);
  return { numbers, factIds: Object.values(numbers.inputs).map((f) => f.basis.split(":")[0]!) };
}

/** Q3. Open patterns the asker may see: brand totals for the brand. */
export async function q3(reader: PersonaReader, tier: string): Promise<{ topic: string; gap: string | null; count: number; scope: string }[]> {
  if (tier === "brand") return (await reader.brandPatternTotals()).map((p) => ({ topic: p.topic, gap: p.gap, count: p.outlet_count, scope: "territory" }));
  return (await reader.patterns()).filter((p) => p.status === "open").map((p) => ({ topic: p.topic, gap: p.gap, count: p.outlet_count, scope: p.scope_level }));
}

/** Q4. Approved actions the asker may see: by library entry only for the brand. */
export async function q4(reader: PersonaReader, tier: string): Promise<{ title: string; gap: string; leading: string | null }[]> {
  if (tier === "brand") return (await reader.brandActionTotals()).map((a) => ({ title: a.action_kind, gap: a.gap, leading: null }));
  return (await reader.approvedActions()).map((a) => ({ title: a.title, gap: a.gap, leading: a.leading_indicator }));
}
