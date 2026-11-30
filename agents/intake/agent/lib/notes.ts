// Intake, text path (VX-05a): a field note in a DM becomes a pending signal,
// shown back as an English summary with Confirm / Correct.
//
//   handleNote     structuring model call (route small, via lib/router), code
//                  matches outlet and competitor, stores the signal: pending
//                  when filed, listed for the owner when not (rule 5)
//   confirmNote    reporter only; pending → confirmed on the Live plan (or on
//                  no plan when none is Live: stored, never routed, rule 2)
//   correctNote    reporter only; the draft is discarded and Longbow asks for
//                  the note again (the full correction flow is VX-05b)
// Every tap is a label (rule 9).

import { routerGenerateText } from "../../../../lib/router";
import type { CompetitorRow, Gap, OutletRow, SignalStore } from "../../../../lib/db/signal-store";
import {
  STRUCTURING_INSTRUCTIONS,
  STRUCTURING_PROMPT_VERSION,
  StructuringRejected,
  acceptStructuring,
  competitorContext,
  outletContext,
  structuringPlanContext,
  type Structured,
} from "../../../structuring/agent/lib/structure";

export const TERRITORY_ID = "ch-pcmo-iw";
export const CONFIRM_ACTION = "signal_confirm";
export const CORRECT_ACTION = "signal_correct";

export const SAVED_REPLY = "Saved.";
export const LISTED_REPLY = "Not matched — listed for Nicolas.";
export const CORRECT_REPLY = "What's wrong? Reply with the fix in one message, e.g. \"not Castrol, Total\".";
export const GAP_ACTION = "signal_gap";
export const FILE_ACTION = "listed_file";
export const GAP_FIXED_REPLY = (gap: string) => `Gap changed to ${gap}.`;

export type StructuringModel = (input: {
  instructions: string;
  planContext: string;
  context: { label: string; text: string }[];
  newInput: string;
  journeyId: string;
}) => Promise<{ text: string; model: string }>;

export const routerStructuringModel: StructuringModel = async ({ instructions, planContext, context, newInput, journeyId }) => {
  const { text, route } = await routerGenerateText({
    agent: "structuring",
    journeyId,
    promptVersion: STRUCTURING_PROMPT_VERSION,
    prompt: { instructions, planContext, context, newInput },
  });
  return { text, model: route.model };
};

export interface NoteDeps {
  readonly store: SignalStore;
  readonly model?: StructuringModel;
  readonly newJourneyId?: () => string;
}

export interface Reporter {
  readonly personaId: string;
  /** Set for a wholesaler's account manager: she may only name her own outlets. */
  readonly wholesalerId: string | null;
}

export type NoteResult =
  | { readonly kind: "pending"; readonly signalId: string; readonly structured: Structured; readonly journeyId: string }
  | { readonly kind: "listed"; readonly signalId: string; readonly structured: Structured; readonly journeyId: string };

interface StructureRun {
  readonly structured: Structured;
  readonly answeredBy: string;
}

/** One structuring call (plan first, outlets, competitors, the note last; rule 10), one retry. */
async function structure(
  deps: NoteDeps,
  reporter: Reporter,
  note: string,
  journeyId: string,
  correction?: string,
): Promise<StructureRun & { outlets: OutletRow[]; competitors: CompetitorRow[] }> {
  const [outlets, competitors, plan, topics] = await Promise.all([
    deps.store.loadOutlets(TERRITORY_ID, reporter.wholesalerId),
    deps.store.loadCompetitors(),
    deps.store.loadLivePlan(TERRITORY_ID),
    deps.store.listRecentTopics(TERRITORY_ID),
  ]);
  const model = deps.model ?? routerStructuringModel;
  const base = {
    instructions: STRUCTURING_INSTRUCTIONS,
    planContext: structuringPlanContext(plan),
    context: [
      { label: "outlets", text: outletContext(outlets) },
      { label: "competitors", text: competitorContext(competitors) },
      { label: "known_topics", text: topics.length ? topics.join("\n") : "(none yet)" },
    ],
    journeyId,
  };
  const input = correction ? `${note}\n\nCorrection from the sender (it overrides the note): ${correction}` : note;
  // Figures may come from the note or the correction.
  const source = correction ? `${note}\n${correction}` : note;
  let newInput = input;
  for (let attempt = 0; ; attempt++) {
    const answer = await model({ ...base, newInput });
    try {
      return { structured: acceptStructuring(answer.text, source, outlets, competitors), answeredBy: answer.model, outlets, competitors };
    } catch (e) {
      if (!(e instanceof StructuringRejected) || attempt === 1) throw e;
      newInput = `${input}\n\n(Your last answer was rejected: ${e.reasons.join("; ")}.)`;
    }
  }
}

export interface NoteInput {
  /** The words as typed, or the transcript of a voice note. */
  readonly text: string;
  readonly source: "text" | "voice";
}

export async function handleNote(deps: NoteDeps, reporter: Reporter, input: string | NoteInput): Promise<NoteResult> {
  const note: NoteInput = typeof input === "string" ? { text: input, source: "text" } : input;
  const journeyId = (deps.newJourneyId ?? (() => `J-note-${crypto.randomUUID()}`))();
  const { structured: s, answeredBy } = await structure(deps, reporter, note.text, journeyId);

  const signalId = await deps.store.insertSignal({
    territoryId: TERRITORY_ID,
    outletId: s.filed ? s.outlet!.id : null,
    reportedBy: reporter.personaId,
    source: note.source,
    status: s.filed ? "pending" : "listed",
    topic: s.topic,
    spec: s.spec,
    product: s.product,
    competitorId: s.competitor?.id ?? null,
    signalTypes: s.signalTypes,
    gaps: s.filed ? s.gaps : [],
    summary: s.summary,
    originalQuote: note.text,
    transcript: note.source === "voice" ? note.text : null,
    language: "en",
    confidence: s.confidence,
    suggestedOutletId: s.suggestedOutlet?.id ?? null,
    suggestedGap: (s.proposedGaps[0] ?? null) as Gap | null,
    journeyId,
    model: answeredBy,
    promptVersion: STRUCTURING_PROMPT_VERSION,
  });
  return { kind: s.filed ? "pending" : "listed", signalId, structured: s, journeyId };
}

export type TapResult = { readonly ok: true; readonly planId: string | null } | { readonly ok: false; readonly reason: "not_reporter_or_not_pending" };

export async function confirmNote(deps: NoteDeps, signalId: string, who: string): Promise<TapResult> {
  const before = await deps.store.loadSignal(signalId);
  if (!before || before.reported_by !== who || before.status !== "pending") return { ok: false, reason: "not_reporter_or_not_pending" };
  const plan = await deps.store.loadLivePlan(TERRITORY_ID);
  const ok = await deps.store.confirmSignal(signalId, who, plan?.id ?? null);
  if (!ok) return { ok: false, reason: "not_reporter_or_not_pending" };
  await deps.store.writeLabel({
    kind: "confirm",
    signalId,
    originalOutput: snapshot(before),
    change: null,
    who,
    model: before.model,
    promptVersion: before.prompt_version,
    planId: plan?.id ?? null,
    journeyId: before.journey_id ?? signalId,
  });
  return { ok: true, planId: plan?.id ?? null };
}

/** Correct, step 1: the sender taps Correct; Longbow asks what's wrong. The draft stays pending. */
export async function correctNote(deps: NoteDeps, signalId: string, who: string): Promise<TapResult> {
  const before = await deps.store.loadSignal(signalId);
  if (!before || before.reported_by !== who || before.status !== "pending") return { ok: false, reason: "not_reporter_or_not_pending" };
  await deps.store.writeLabel({
    kind: "correct",
    signalId,
    originalOutput: snapshot(before),
    change: { requested: true },
    who,
    model: before.model,
    promptVersion: before.prompt_version,
    planId: before.plan_id ?? (await deps.store.loadLivePlan(TERRITORY_ID))?.id ?? null,
    journeyId: before.journey_id ?? signalId,
  });
  return { ok: true, planId: null };
}

/** The sender's pending note waiting for a correction (tapped Correct since its last change), if any. */
export async function awaitingCorrection(deps: NoteDeps, who: string): Promise<string | null> {
  for (const s of await deps.store.listPendingBy(who)) {
    const at = await deps.store.lastCorrectionRequest(s.id);
    if (at && s.updated_at && at >= s.updated_at) return s.id;
  }
  return null;
}

/**
 * Correct, step 2: the sender's reply ("not Castrol, Total") redoes the
 * structuring with the correction last, rewrites the signal, and stores the
 * before / after as a `correct` label: that row is an eval-set case (A2).
 */
export async function applyCorrection(
  deps: NoteDeps,
  reporter: Reporter,
  signalId: string,
  correction: string,
): Promise<NoteResult> {
  const before = await deps.store.loadSignal(signalId);
  if (!before || before.reported_by !== reporter.personaId || before.status !== "pending") {
    throw new Error("that note is no longer waiting for a correction");
  }
  const journeyId = before.journey_id ?? signalId;
  const { structured: s, answeredBy } = await structure(deps, reporter, before.original_quote, journeyId, correction);
  const ok = await deps.store.updateFields(signalId, reporter.personaId, {
    status: s.filed ? "pending" : "listed",
    outletId: s.filed ? s.outlet!.id : null,
    topic: s.topic,
    spec: s.spec,
    product: s.product,
    competitorId: s.competitor?.id ?? null,
    signalTypes: s.signalTypes,
    gaps: s.filed ? s.gaps : [],
    summary: s.summary,
    confidence: s.confidence,
    suggestedOutletId: s.suggestedOutlet?.id ?? null,
    suggestedGap: (s.proposedGaps[0] ?? null) as Gap | null,
    model: answeredBy,
    promptVersion: STRUCTURING_PROMPT_VERSION,
  });
  if (!ok) throw new Error("that note is no longer waiting for a correction");
  const after = await deps.store.loadSignal(signalId);
  await deps.store.writeLabel({
    kind: "correct",
    signalId,
    originalOutput: snapshot(before),
    change: { correction, note: before.original_quote, after: snapshot(after) },
    who: reporter.personaId,
    model: answeredBy,
    promptVersion: STRUCTURING_PROMPT_VERSION,
    planId: before.plan_id ?? (await deps.store.loadLivePlan(TERRITORY_ID))?.id ?? null,
    journeyId,
  });
  return { kind: s.filed ? "pending" : "listed", signalId, structured: s, journeyId };
}

/** One-tap gap correction (G1), by the sender, before or after Confirm. */
export async function correctGap(deps: NoteDeps, signalId: string, who: string, gap: Gap): Promise<TapResult> {
  const before = await deps.store.loadSignal(signalId);
  if (!before || before.reported_by !== who || !["pending", "confirmed"].includes(before.status)) {
    return { ok: false, reason: "not_reporter_or_not_pending" };
  }
  if (!(await deps.store.setGaps(signalId, who, [gap]))) return { ok: false, reason: "not_reporter_or_not_pending" };
  await deps.store.writeLabel({
    kind: "gap_correct",
    signalId,
    originalOutput: snapshot(before),
    change: { gaps: [gap], note: before.original_quote },
    who,
    model: before.model,
    promptVersion: before.prompt_version,
    planId: before.plan_id ?? (await deps.store.loadLivePlan(TERRITORY_ID))?.id ?? null,
    journeyId: before.journey_id ?? signalId,
  });
  return { ok: true, planId: before.plan_id };
}

/** The owner files a listed note on an outlet and a gap in one tap (A8). */
export async function fileListedNote(
  deps: NoteDeps,
  input: { signalId: string; outletId: string; gap: Gap; who: string },
): Promise<TapResult> {
  const before = await deps.store.loadSignal(input.signalId);
  if (!before || before.status !== "listed") return { ok: false, reason: "not_reporter_or_not_pending" };
  const plan = await deps.store.loadLivePlan(TERRITORY_ID);
  if (!(await deps.store.fileListed(input.signalId, input.outletId, input.gap, plan?.id ?? null))) {
    return { ok: false, reason: "not_reporter_or_not_pending" };
  }
  await deps.store.writeLabel({
    kind: "file",
    signalId: input.signalId,
    originalOutput: { ...snapshot(before), suggested_outlet_id: before.suggested_outlet_id, suggested_gap: before.suggested_gap },
    change: { outlet_id: input.outletId, gap: input.gap },
    who: input.who,
    model: before.model,
    promptVersion: before.prompt_version,
    planId: plan?.id ?? null,
    journeyId: before.journey_id ?? input.signalId,
  });
  return { ok: true, planId: plan?.id ?? null };
}

function snapshot(s: Awaited<ReturnType<SignalStore["loadSignal"]>>) {
  return s && {
    summary: s.summary, outlet_id: s.outlet_id, spec: s.spec, competitor_id: s.competitor_id,
    signal_types: s.signal_types, gaps: s.gaps,
  };
}

/** The summary card: "Garage Müller, Zug: wants 0W-20 hybrid, … Correct?" with Confirm / Correct. */
export function summaryMessage(r: NoteResult): { text: string; blocks: unknown[] } {
  const text = `${r.structured.summary} Correct?`;
  return {
    text,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text } },
      {
        type: "actions",
        elements: [
          { type: "button", style: "primary", text: { type: "plain_text", text: "Confirm" }, action_id: CONFIRM_ACTION, value: r.signalId },
          { type: "button", text: { type: "plain_text", text: "Correct" }, action_id: CORRECT_ACTION, value: r.signalId },
          {
            type: "static_select",
            action_id: GAP_ACTION,
            placeholder: { type: "plain_text", text: "Wrong gap?" },
            options: (["coverage", "share", "spec"] as const).map((g) => ({
              text: { type: "plain_text", text: `Gap: ${g}` },
              value: `${r.signalId}|${g}`,
            })),
          },
        ],
      },
    ],
  };
}

/** One listed note for the owner, with a single "File to…" menu: outlet × gap, suggestion first. */
export function listedMessage(
  note: { id: string; original_quote: string; suggested_outlet_id?: string | null; suggested_gap?: Gap | null },
  outlets: readonly OutletRow[],
): { text: string; blocks: unknown[] } {
  const gaps: Gap[] = ["spec", "share", "coverage"];
  const ordered = [...outlets].sort((a, b) => (a.id === note.suggested_outlet_id ? -1 : b.id === note.suggested_outlet_id ? 1 : a.name.localeCompare(b.name)));
  const groups = ordered.slice(0, 33).map((o) => ({
    label: { type: "plain_text", text: `${o.name}, ${o.town}`.slice(0, 75) },
    options: [...gaps]
      .sort((a, b) => (a === note.suggested_gap ? -1 : b === note.suggested_gap ? 1 : 0))
      .map((g) => ({ text: { type: "plain_text", text: `${o.name} · ${g}`.slice(0, 75) }, value: `${note.id}|${o.id}|${g}` })),
  }));
  const quote = `> ${note.original_quote.replace(/\n/g, "\n> ")}`;
  return {
    text: `Listed for you: ${note.original_quote}`,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `*Listed for you*\n${quote}` } },
      { type: "actions", elements: [{ type: "static_select", action_id: FILE_ACTION, placeholder: { type: "plain_text", text: "File to…" }, option_groups: groups }] },
    ],
  };
}
