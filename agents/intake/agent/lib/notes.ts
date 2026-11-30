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
import type { Gap, SignalStore } from "../../../../lib/db/signal-store";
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
export const CORRECT_REPLY = "Discarded. Send the note again with the right details and I'll redo the summary.";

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

export async function handleNote(deps: NoteDeps, reporter: Reporter, note: string): Promise<NoteResult> {
  const [outlets, competitors, plan] = await Promise.all([
    deps.store.loadOutlets(TERRITORY_ID, reporter.wholesalerId),
    deps.store.loadCompetitors(),
    deps.store.loadLivePlan(TERRITORY_ID),
  ]);
  const journeyId = (deps.newJourneyId ?? (() => `J-note-${crypto.randomUUID()}`))();
  const model = deps.model ?? routerStructuringModel;
  const base = {
    instructions: STRUCTURING_INSTRUCTIONS,
    planContext: structuringPlanContext(plan),
    context: [
      { label: "outlets", text: outletContext(outlets) },
      { label: "competitors", text: competitorContext(competitors) },
    ],
    journeyId,
  };

  // The note is new input, so it goes last (rule 10). One retry with the reason.
  let newInput = note;
  let structured: Structured | undefined;
  let answeredBy = "";
  for (let attempt = 0; attempt < 2 && !structured; attempt++) {
    const answer = await model({ ...base, newInput });
    answeredBy = answer.model;
    try {
      structured = acceptStructuring(answer.text, note, outlets, competitors);
    } catch (e) {
      if (!(e instanceof StructuringRejected) || attempt === 1) throw e;
      newInput = `${note}\n\n(Your last answer was rejected: ${e.reasons.join("; ")}.)`;
    }
  }
  const s = structured!;

  const signalId = await deps.store.insertSignal({
    territoryId: TERRITORY_ID,
    outletId: s.filed ? s.outlet!.id : null,
    reportedBy: reporter.personaId,
    source: "text",
    status: s.filed ? "pending" : "listed",
    topic: s.topic,
    spec: s.spec,
    product: s.product,
    competitorId: s.competitor?.id ?? null,
    signalTypes: s.signalTypes,
    gaps: s.filed ? s.gaps : [],
    summary: s.summary,
    originalQuote: note,
    transcript: null,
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

export async function correctNote(deps: NoteDeps, signalId: string, who: string): Promise<TapResult> {
  const before = await deps.store.loadSignal(signalId);
  if (!before || before.reported_by !== who || before.status !== "pending") return { ok: false, reason: "not_reporter_or_not_pending" };
  const ok = await deps.store.discardSignal(signalId, who);
  if (!ok) return { ok: false, reason: "not_reporter_or_not_pending" };
  await deps.store.writeLabel({
    kind: "correct",
    signalId,
    originalOutput: snapshot(before),
    change: { discarded: true },
    who,
    model: before.model,
    promptVersion: before.prompt_version,
    planId: before.plan_id,
    journeyId: before.journey_id ?? signalId,
  });
  return { ok: true, planId: null };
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
        ],
      },
    ],
  };
}
