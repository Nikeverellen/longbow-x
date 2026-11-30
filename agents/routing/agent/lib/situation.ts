// Routing, part b (VX-06b): when a pattern first goes up, the owner gets the
// situation pack unprompted, with Approve / Reject / Change.
//
//   proposeSituations  for every territory pattern on a gap: propose the
//                      library action for that gap (or the gap's play) unless
//                      one is already proposed or approved; a rejected one
//                      comes back only if the pattern has grown since (A6)
//   approveAction      owner only; proposed → approved, with gap, owner,
//                      leading indicator, baseline (code count), outcome metric
//   rejectAction       owner only; kept, with the outlet count at the time
//   requestActionChange / applyActionChange   Change → the owner's next DM
//                      rewrites the action, the pack is posted again
// The pack is built in code: every figure is a code count or a lib/model
// plan figure (rule 1). Every tap is a label (rule 9).

import type { ActionRow, ActionStore, LibraryEntry, Play } from "../../../../lib/db/action-store";
import { patternKey, type Recounted } from "./patterns";
import { shortLitres } from "../../../planner/agent/lib/plan-writer";
import { redactOutlets } from "./session-views";

export const APPROVE_ACTION_ID = "action_approve";
export const REJECT_ACTION_ID = "action_reject";
export const CHANGE_ACTION_ID = "action_change";
export const OWNER = "nicolas";
export const PACK_PROMPT_VERSION = "routing/pack-v1";

export interface Situation {
  readonly action: ActionRow;
  readonly message: { text: string; blocks: unknown[] };
}

const pct = (v: number) => `${Math.round(v * 100)}%`;

function actionFor(gap: "coverage" | "share" | "spec", entry: LibraryEntry | null, plays: readonly Play[]) {
  if (entry) {
    return { libraryId: entry.id, title: entry.name, tier: entry.evidence_tier, leading: entry.leading_indicator, outcome: entry.outcome_metric };
  }
  const play = plays[0];
  if (!play) return null;
  return {
    libraryId: null,
    title: `Run play ${play.id}: ${play.title}`,
    tier: play.evidence_tier,
    leading: "weekly notes on this topic",
    outcome: "outlets that stayed or ordered vs control",
  };
}

/** Builds the situation pack for one proposed action. */
export async function situationMessage(store: ActionStore, world: Recounted, action: ActionRow): Promise<{ text: string; blocks: unknown[] }> {
  const c = world.counts.find((x) => x.scope === "territory" && x.goesUp && world.patternIds.get(patternKey(x)) === action.pattern_id);
  const label = c ? (world.labels.get(c.topic) ?? c.topic) : action.title;
  const perW = c
    ? world.wholesalers
        .map((w) => ({ name: w.name, n: c.outletIds.filter((id) => world.outlets.find((o) => o.id === id)?.wholesaler_id === w.id).length }))
        .filter((x) => x.n > 0)
    : [];
  const n = world.numbers;
  const base = n ? `of addressable (${shortLitres(n.addressable.value)} of ${shortLitres(n.potential.value)}), sell-in basis` : "";
  const gapLine = n
    ? `The ${action.gap} gap is ${pct(n.gapSplit[action.gap].value)} of the gap to your ${pct(n.targetCapture.value)} target (${base}).`
    : "";
  // The owner sees totals across wholesalers; a wholesaler's customers stay unnamed in his messages (B3).
  const quotes = c ? (await store.quotes(c.signalIds)).slice(0, 3).map((q) => redactOutlets(q, world.outlets)) : [];
  const plays = await store.playsFor(action.gap);
  const playLines = plays.map((p) => `Play ${p.id} "${p.title}" (evidence: ${p.evidence_tier}; record: ${p.record_uses === 0 ? "none yet" : `used ${p.record_uses}×, stayed or ordered ${p.record_kept}×`})`);

  const lines = [
    `*Situation: ${label} on the ${action.gap} gap*`,
    c ? `${c.outletCount} outlets via ${perW.length} wholesaler${perW.length === 1 ? "" : "s"} (${perW.map((x) => `${x.name} ${x.n}`).join(" · ")}), last 4 weeks.` : "",
    gapLine,
    quotes.length ? `What they said:\n${quotes.map((q) => `> ${q}`).join("\n")}` : "",
    `*Proposed action:* ${action.title} · evidence: ${action.evidence_tier ?? "none"}`,
    `Leading indicator: ${action.leading_indicator}, baseline ${action.baseline} (${action.baseline_source}) · outcome: ${action.outcome_metric}`,
    playLines.length ? playLines.join("\n") : "",
  ].filter(Boolean);
  const text = lines.join("\n");
  return {
    text: `Situation pack: ${label} on the ${action.gap} gap`,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text } },
      {
        type: "actions",
        elements: [
          { type: "button", style: "primary", text: { type: "plain_text", text: "Approve" }, action_id: APPROVE_ACTION_ID, value: action.id },
          { type: "button", style: "danger", text: { type: "plain_text", text: "Reject" }, action_id: REJECT_ACTION_ID, value: action.id },
          { type: "button", text: { type: "plain_text", text: "Change" }, action_id: CHANGE_ACTION_ID, value: action.id },
        ],
      },
    ],
  };
}

/** Proposes an action for every pattern that went up and has none open. Returns what to send the owner. */
export async function proposeSituations(store: ActionStore, world: Recounted): Promise<Situation[]> {
  if (!world.plan) return [];
  const out: Situation[] = [];
  for (const c of world.counts.filter((x) => x.goesUp)) {
    const patternId = world.patternIds.get(patternKey(c));
    if (!patternId || !c.gap) continue;
    const previous = await store.actionsForPattern(patternId);
    const open = previous.find((a) => a.status === "proposed");
    if (open) {
      // Still waiting for Nicolas and the pattern grew: the baseline follows the code count, and he gets the update.
      if (open.baseline != null && c.outletCount > open.baseline && (await store.setBaseline(open.id, c.outletCount))) {
        const action = (await store.loadAction(open.id))!;
        const m = await situationMessage(store, world, action);
        out.push({ action, message: { ...m, text: `Update: ${m.text}` } });
      }
      continue;
    }
    if (previous.some((a) => a.status !== "rejected")) continue; // already approved or changed
    const lastRejected = previous.find((a) => a.status === "rejected");
    if (lastRejected) {
      const then = await store.outletCountAtReject(lastRejected.id);
      if (then != null && c.outletCount <= then) continue; // A6: not again unless the pattern grew
    }
    const [entry, plays] = await Promise.all([store.libraryFor(c.gap), store.playsFor(c.gap)]);
    const a = actionFor(c.gap, entry, plays);
    if (!a) continue;
    const id = await store.insertAction({
      planId: world.plan.id,
      patternId,
      libraryId: a.libraryId,
      gap: c.gap,
      title: a.title,
      ownerPersonaId: OWNER,
      evidenceTier: a.tier,
      leadingIndicator: a.leading,
      baseline: c.outletCount,
      baselineSource: "code: distinct outlets on this pattern, last 4 weeks",
      outcomeMetric: a.outcome,
      model: "code",
      promptVersion: PACK_PROMPT_VERSION,
      journeyId: `J-action-${crypto.randomUUID()}`,
    });
    const action = (await store.loadAction(id))!;
    out.push({ action, message: await situationMessage(store, world, action) });
  }
  return out;
}

export type DecideResult = { readonly ok: true; readonly action: ActionRow } | { readonly ok: false; readonly reason: "not_owner" | "not_proposed" };

function snapshot(a: ActionRow, outletCount?: number) {
  return {
    title: a.title, gap: a.gap, library_id: a.library_id, leading_indicator: a.leading_indicator, baseline: a.baseline,
    outcome_metric: a.outcome_metric, evidence_tier: a.evidence_tier, ...(outletCount != null ? { outlet_count: outletCount } : {}),
  };
}

export async function approveAction(store: ActionStore, actionId: string, who: string | undefined): Promise<DecideResult> {
  if (who !== OWNER) return { ok: false, reason: "not_owner" };
  const before = await store.loadAction(actionId);
  if (!before || !(await store.decide(actionId, "approved", OWNER))) return { ok: false, reason: "not_proposed" };
  await store.writeLabel({ kind: "approve", actionId, originalOutput: snapshot(before), change: null, who: OWNER, model: before.model, promptVersion: before.prompt_version, planId: before.plan_id, journeyId: before.journey_id ?? actionId });
  return { ok: true, action: (await store.loadAction(actionId))! };
}

export async function rejectAction(store: ActionStore, actionId: string, who: string | undefined, outletCount: number | null): Promise<DecideResult> {
  if (who !== OWNER) return { ok: false, reason: "not_owner" };
  const before = await store.loadAction(actionId);
  if (!before || !(await store.decide(actionId, "rejected", OWNER))) return { ok: false, reason: "not_proposed" };
  await store.writeLabel({ kind: "reject", actionId, originalOutput: snapshot(before, outletCount ?? undefined), change: { rejected: true }, who: OWNER, model: before.model, promptVersion: before.prompt_version, planId: before.plan_id, journeyId: before.journey_id ?? actionId });
  return { ok: true, action: (await store.loadAction(actionId))! };
}

export async function requestActionChange(store: ActionStore, actionId: string, who: string | undefined): Promise<DecideResult> {
  if (who !== OWNER) return { ok: false, reason: "not_owner" };
  const before = await store.loadAction(actionId);
  if (!before || before.status !== "proposed") return { ok: false, reason: "not_proposed" };
  await store.writeLabel({ kind: "change", actionId, originalOutput: snapshot(before), change: { requested: true }, who: OWNER, model: before.model, promptVersion: before.prompt_version, planId: before.plan_id, journeyId: before.journey_id ?? actionId });
  return { ok: true, action: before };
}

/** The proposed action the owner tapped Change on since its last edit, if any. */
export async function actionChangePending(store: ActionStore, planId: string): Promise<ActionRow | null> {
  for (const a of await store.listProposed(planId)) {
    const at = await store.lastChangeRequest(a.id);
    if (at && at >= a.updated_at) return a;
  }
  return null;
}

export async function applyActionChange(store: ActionStore, action: ActionRow, instruction: string): Promise<ActionRow> {
  const title = instruction.trim().slice(0, 300);
  if (!(await store.retitle(action.id, title))) throw new Error("that action is no longer proposed");
  const after = (await store.loadAction(action.id))!;
  await store.writeLabel({ kind: "change", actionId: action.id, originalOutput: snapshot(action), change: { instruction, title }, who: OWNER, model: action.model, promptVersion: action.prompt_version, planId: action.plan_id, journeyId: action.journey_id ?? action.id });
  return after;
}

/** The approved action, as the owner's confirmation reads it. */
export function approvedText(a: ActionRow): string {
  return `*Approved.* ${a.title}. Gap: ${a.gap} · owner: Nicolas · leading indicator: ${a.leading_indicator}, baseline ${a.baseline} · outcome: ${a.outcome_metric}.`;
}
