// The one screen's data (VX-08), for the owner. Every number carries its
// source: "seed" (a seeded market fact, with its id and label), "code" (a
// count or lib/model figure) or "target" (the plan). Built from the same
// stores as Slack, so the screen and the DMs can't disagree. A wholesaler's
// customers appear only as totals and wholesaler names (B3).

import type { PlanStore } from "../db/plan-store";
import type { PatternStore } from "../db/pattern-store";
import type { ActionStore } from "../db/action-store";
import type { BriefStore } from "../db/brief-store";
import type { ScreenSource } from "./source";
import { computePlanNumbers } from "../model/plan";
import { loadWorld, ownerView, TERRITORY_ID } from "../../agents/routing/agent/lib/patterns";
import { redactOutlets } from "../../agents/routing/agent/lib/session-views";
import { DEMO_PLAN_ID, TERRITORY_NAME } from "../../agents/planner/agent/lib/plan-flow";
import { litres, percent, shortLitres } from "../../agents/planner/agent/lib/plan-writer";

export type Source = "seed" | "code" | "target";

export interface Figure {
  readonly label: string;
  readonly display: string;
  readonly source: Source;
  readonly basis: string;
}

export interface ScreenModel {
  readonly territory: string;
  readonly market: Figure[];
  readonly holders: Figure[];
  readonly competitors: Figure[];
  readonly plan: {
    readonly status: string;
    readonly summary: string | null;
    readonly priorities: { gap: string; title: string; text: string }[];
    readonly figures: Figure[];
    readonly gapSplit: { gap: string; share: Figure; litres: Figure }[];
    readonly approvedBy: string | null;
  };
  readonly signals: { id: string; gaps: string[]; wholesaler: string | null; text: string; status: string; source: string; heardAt: string }[];
  readonly patterns: string[];
  readonly actions: { id: string; title: string; gap: string; status: string; leading: string | null; baseline: Figure | null; outcome: string | null }[];
  readonly updatedAt: string;
}

export interface ScreenDeps {
  readonly plans: PlanStore;
  readonly patterns: PatternStore;
  readonly actions: ActionStore;
  readonly briefs: BriefStore;
  readonly source: ScreenSource;
  readonly now?: Date;
}

const seed = (label: string, display: string, basis: string): Figure => ({ label, display, source: "seed", basis });
const code = (label: string, display: string, basis: string): Figure => ({ label, display, source: "code", basis });

export async function buildScreenModel(d: ScreenDeps): Promise<ScreenModel> {
  const plan = await d.plans.loadPlan(DEMO_PLAN_ID);
  if (!plan) throw new Error(`plan ${DEMO_PLAN_ID} not found`);
  const [facts, world, signals, outlets, wholesalers] = await Promise.all([
    d.plans.loadFacts(plan.territory_id),
    loadWorld(d.patterns, d.now ?? new Date()),
    d.source.recentSignals(plan.territory_id, 30),
    d.patterns.loadOutlets(plan.territory_id),
    d.patterns.loadWholesalers(plan.territory_id),
  ]);
  const n = computePlanNumbers(plan.territory_id, facts, plan.target_capture);
  const base = `of addressable (${shortLitres(n.addressable.value)} of ${shortLitres(n.potential.value)}), sell-in basis`;
  const wName = new Map(wholesalers.map((w) => [w.id, w.name]));
  const outletW = new Map(outlets.map((o) => [o.id, o.wholesaler_id]));

  const market: Figure[] = [
    seed("Independent workshops", n.inputs.doors.value.toLocaleString("en-US"), n.inputs.doors.basis),
    seed("Offtake per workshop", litres(n.inputs.offtakePerDoor.value) + "/yr", n.inputs.offtakePerDoor.basis),
    code("Market potential", litres(n.potential.value) + "/yr", n.potential.basis),
    code("Addressable", litres(n.addressable.value) + "/yr", n.addressable.basis),
    seed("Our volume", litres(n.inputs.captured.value) + "/yr", n.inputs.captured.basis),
  ];
  const holders = facts
    .filter((f) => f.key === "doors_held_share" && f.wholesaler_id)
    .map((f) => seed(wName.get(f.wholesaler_id!) ?? f.wholesaler_id!, percent(Number(f.value), 0), `${f.id}: ${f.source_label}`));
  const competitors = facts
    .filter((f) => f.key === "competitor_volume_share" && f.competitor_id)
    .map((f) => seed(f.competitor_id!.charAt(0).toUpperCase() + f.competitor_id!.slice(1), percent(Number(f.value), 0), `${f.id}: ${f.source_label}`));

  const figures: Figure[] = [
    { label: "Target", display: `${percent(n.targetCapture.value)} ${base}`, source: "target", basis: n.targetCapture.basis },
    code("Capture", `${percent(n.capture.value)} ${base}`, n.capture.basis),
    code("To target", shortLitres(n.volumeToTarget.value), n.volumeToTarget.basis),
    code("Progress", percent(n.progressToTarget.value, 0), n.progressToTarget.basis),
  ];
  const gapSplit = (["coverage", "share", "spec"] as const).map((g) => ({
    gap: g,
    share: code(`${g} share`, percent(n.gapSplit[g].value, 0), n.gapSplit[g].basis),
    litres: code(`${g} volume`, shortLitres(n.gap[g].value), n.gap[g].basis),
  }));

  const [proposed, approved] = await Promise.all([
    d.actions.listProposed(plan.id),
    d.briefs.approvedSince(plan.id, new Date(0)),
  ]);
  const actions = [
    ...approved.map((a, i) => ({ id: `approved-${i}`, title: a.title, gap: a.gap, status: "approved", leading: a.leading_indicator, outcome: a.outcome_metric, baseline: a.baseline })),
    ...proposed.map((a) => ({ id: a.id, title: a.title, gap: a.gap, status: "proposed", leading: a.leading_indicator, outcome: a.outcome_metric, baseline: a.baseline })),
  ].map((a) => ({ ...a, baseline: a.baseline == null ? null : code("Baseline", String(a.baseline), "code: distinct outlets on this pattern, last 4 weeks") }));

  return {
    territory: TERRITORY_NAME,
    market,
    holders,
    competitors,
    plan: {
      status: plan.status,
      summary: plan.summary,
      priorities: Array.isArray(plan.priorities) ? (plan.priorities as { gap: string; title: string; text: string }[]).map(({ gap, title, text }) => ({ gap, title, text })) : [],
      figures,
      gapSplit,
      approvedBy: plan.approved_by,
    },
    signals: signals.map((s) => ({
      id: s.id,
      gaps: s.gaps,
      wholesaler: s.outlet_id ? (wName.get(outletW.get(s.outlet_id) ?? "") ?? null) : null,
      text: redactOutlets(s.summary ?? "", outlets),
      status: s.status,
      source: s.source,
      heardAt: s.heard_at,
    })),
    patterns: ownerView(world),
    actions,
    updatedAt: (d.now ?? new Date()).toISOString(),
  };
}
