// Routing, part a (VX-06a): count patterns in code after every filed signal,
// keep the patterns table in step, and group what each level may see.
//
//   recount        count (lib/model/pattern) → save open patterns → close the
//                  ones that fell below the threshold. No Live plan: nothing.
//   wholesalerView her own outlets, by name (Sandra)
//   ownerView      totals across wholesalers, with the gap's share and the
//                  target (Nicolas); "heard, not in the plan" as one line each
//   brandView      the territory total only, above the floor, no outlet or
//                  wholesaler name and no count of wholesalers (Brand X)
// Every number in these texts is a code count or a plan figure from lib/model.

import { THRESHOLD, WINDOW_DAYS, countPatterns, type Gap, type PatternCount } from "../../../../lib/model/pattern";
import { computePlanNumbers, type PlanNumbers } from "../../../../lib/model/plan";
import type { CountRow, OutletInfo, PatternStore, PlanInfo, WholesalerInfo } from "../../../../lib/db/pattern-store";

export const TERRITORY_ID = "ch-pcmo-iw";
export const SEGMENT = "PCMO";
/** The brand sees a total only when it covers at least this many outlets (rule 4). */
export const BRAND_FLOOR = 3;

export interface World {
  readonly plan: PlanInfo | null;
  readonly counts: readonly PatternCount[];
  readonly outlets: readonly OutletInfo[];
  readonly wholesalers: readonly WholesalerInfo[];
  readonly labels: ReadonlyMap<string, string>;
  readonly numbers: PlanNumbers | null;
}

/** What to call a topic: the most common product named, else the spec, else the topic words. */
export function topicLabels(rows: readonly CountRow[]): Map<string, string> {
  const by = new Map<string, Map<string, number>>();
  const spec = new Map<string, string>();
  for (const r of rows) {
    if (!r.topic) continue;
    if (r.product) {
      const m = by.get(r.topic) ?? new Map<string, number>();
      m.set(r.product, (m.get(r.product) ?? 0) + 1);
      by.set(r.topic, m);
    }
    if (r.spec && !spec.has(r.topic)) spec.set(r.topic, r.spec);
  }
  const out = new Map<string, string>();
  for (const r of rows) {
    if (!r.topic || out.has(r.topic)) continue;
    const products = by.get(r.topic);
    const best = products ? [...products.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0] : null;
    out.set(r.topic, best ?? spec.get(r.topic) ?? r.topic.replace(/-/g, " "));
  }
  return out;
}

export async function loadWorld(store: PatternStore, now = new Date()): Promise<World> {
  const plan = await store.loadLivePlan(TERRITORY_ID);
  const since = new Date(now.getTime() - WINDOW_DAYS * 86_400_000);
  const [rows, outlets, wholesalers, facts] = await Promise.all([
    store.loadCountable(TERRITORY_ID, since),
    store.loadOutlets(TERRITORY_ID),
    store.loadWholesalers(TERRITORY_ID),
    plan ? store.loadFacts(TERRITORY_ID) : Promise.resolve([]),
  ]);
  const counts = countPatterns(
    rows.map((r) => ({ id: r.id, status: r.status, outletId: r.outlet_id, wholesalerId: r.wholesaler_id, topic: r.topic, gaps: r.gaps, heardAt: new Date(r.heard_at) })),
    { now, planLive: plan !== null },
  );
  const numbers = plan ? computePlanNumbers(TERRITORY_ID, facts, plan.target_capture) : null;
  return { plan, counts, outlets, wholesalers, labels: topicLabels(rows), numbers };
}

/** The key of a counted pattern: scope, wholesaler, topic, gap. */
export const patternKey = (c: Pick<PatternCount, "scope" | "wholesalerId" | "topic" | "gap">) =>
  [c.scope, c.wholesalerId ?? "", c.topic, c.gap ?? ""].join("|");

export interface Recounted extends World {
  /** patternKey → the saved pattern row's id. */
  readonly patternIds: ReadonlyMap<string, string>;
}

/** Saves every pattern (≥ threshold) and closes open ones that no longer are. Returns the world it counted. */
export async function recount(store: PatternStore, now = new Date()): Promise<Recounted> {
  const world = await loadWorld(store, now);
  const patternIds = new Map<string, string>();
  if (!world.plan) return { ...world, patternIds }; // rule 2: no Live plan, no pattern
  const kept = new Set<string>();
  for (const c of world.counts.filter((x) => x.isPattern)) {
    const id = await store.savePattern({
      territoryId: TERRITORY_ID,
      planId: world.plan.id,
      scope: c.scope,
      wholesalerId: c.wholesalerId,
      topic: c.topic,
      gap: c.gap,
      outletCount: c.outletCount,
      windowStart: c.windowStart,
      windowEnd: c.windowEnd,
      signalIds: c.signalIds,
    });
    kept.add(id);
    patternIds.set(patternKey(c), id);
  }
  for (const open of await store.listOpen(TERRITORY_ID)) if (!kept.has(open.id)) await store.closePattern(open.id);
  return { ...world, patternIds };
}

// ----------------------------------------------------------------- views --

const pct = (v: number) => `${Math.round(v * 100)}%`;
const label = (w: World, topic: string) => w.labels.get(topic) ?? topic;
const names = (w: World, ids: readonly string[]) =>
  ids.map((id) => w.outlets.find((o) => o.id === id)?.name ?? id).sort((a, b) => a.localeCompare(b));

/** Sandra: patterns among her own outlets, by name, and what she heard that isn't in the plan. */
export function wholesalerView(w: World, wholesalerId: string): string[] {
  const mine = w.counts.filter((c) => c.scope === "wholesaler" && c.wholesalerId === wholesalerId);
  const lines: string[] = [];
  for (const c of mine.filter((x) => x.isPattern && x.gap)) {
    lines.push(`${c.outletCount} of my outlets on the ${c.gap} gap, ${label(w, c.topic)}: ${names(w, c.outletIds).join(", ")}`);
  }
  for (const c of mine.filter((x) => x.gap === null)) {
    lines.push(`Heard, not in the plan: ${label(w, c.topic)} (${c.outletCount} outlet${c.outletCount === 1 ? "" : "s"}: ${names(w, c.outletIds).join(", ")})`);
  }
  return lines;
}

/** Nicolas: totals across wholesalers on each gap, with the gap's share and the target. */
export function ownerView(w: World): string[] {
  const lines: string[] = [];
  const target = w.numbers ? pct(w.numbers.targetCapture.value) : null;
  for (const c of w.counts.filter((x) => x.goesUp)) {
    const perW = w.wholesalers
      .map((wh) => ({ name: wh.name, n: c.outletIds.filter((id) => w.outlets.find((o) => o.id === id)?.wholesaler_id === wh.id).length }))
      .filter((x) => x.n > 0);
    const share = w.numbers ? ` (${pct(w.numbers.gapSplit[c.gap!].value)} of the gap to your ${target} target)` : "";
    lines.push(
      `${label(w, c.topic)}: ${c.outletCount} outlets via ${perW.length} wholesaler${perW.length === 1 ? "" : "s"} on the ${c.gap} gap${share}. ` +
        perW.map((x) => `${x.name} ${x.n}`).join(" · "),
    );
  }
  for (const c of w.counts.filter((x) => x.scope === "territory" && x.isPattern && x.gap === null)) {
    lines.push(`Heard, not in the plan: ${label(w, c.topic)} (${c.outletCount} outlets)`);
  }
  return lines;
}

/** Brand X: the territory total only, at or above the floor, on a gap; no outlet or wholesaler name. */
export function brandView(w: World): string[] {
  if (!w.plan) return [];
  const region = w.plan.region_label.charAt(0).toUpperCase() + w.plan.region_label.slice(1);
  return w.counts
    .filter((c) => c.goesUp && c.outletCount >= BRAND_FLOOR)
    .map((c) => `${region} × ${SEGMENT}: ${label(w, c.topic)} on the ${c.gap} gap, ${c.outletCount} outlets`);
}

export { THRESHOLD };
export type { Gap };
