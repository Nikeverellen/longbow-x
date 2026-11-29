// Demo step 0 (VX-11): build the plan from code numbers, show it to the owner
// in Slack with Approve / Change, and turn it Open → Live on Approve.
//
//   buildDraft     code computes the numbers (lib/model), the planner words them
//                  (plan-writer), the draft is saved on the Open plan
//   approvePlan    owner only; Open → Live for the draft shown; label stored
//   requestChange  owner taps Change; label stored; Longbow asks what to change
//   applyChange    the owner's next DM is the instruction; redraft; label stored
//
// Gates live here in code, not in the model: only the owner can approve or
// change, and only the draft he was shown can go Live.

import { computePlanNumbers, roundTo, type PlanNumbers } from "../../../../lib/model";
import { routerGenerateText } from "../../../../lib/router";
import type { PlanStore } from "../../../../lib/db/plan-store";
import {
  PLANNER_INSTRUCTIONS,
  PLANNER_PROMPT_VERSION,
  PlanTextRejected,
  acceptDraft,
  factSheet,
  planContext,
  type WrittenPlan,
} from "./plan-writer";

export const DEMO_PLAN_ID = "plan-ch-pcmo";
export const TERRITORY_NAME = "Switzerland × PCMO via independent workshops";
/** The persona who owns the territory and approves its plan. */
export const OWNER = "nicolas";

/** Writes one answer for a prompt; the default goes through lib/router (traced, region-pinned). */
export type PlannerModel = (input: {
  instructions: string;
  planContext: string;
  newInput: string;
  journeyId: string;
}) => Promise<{ text: string; model: string }>;

export const routerPlannerModel: PlannerModel = async ({ instructions, planContext: ctx, newInput, journeyId }) => {
  const { text, route } = await routerGenerateText({
    agent: "planner",
    journeyId,
    promptVersion: PLANNER_PROMPT_VERSION,
    prompt: { instructions, planContext: ctx, newInput },
  });
  return { text, model: route.model };
};

export interface FlowDeps {
  readonly store: PlanStore;
  readonly model?: PlannerModel;
  readonly newJourneyId?: () => string;
}

export interface Draft {
  readonly planId: string;
  readonly journeyId: string;
  readonly numbers: PlanNumbers;
  readonly written: WrittenPlan;
  readonly model: string;
}

/** Which step of building the plan failed, so the cause shows in logs and in Slack. */
export type BuildStep = "load_plan" | "load_facts" | "numbers" | "model" | "save";

export class PlanBuildStepError extends Error {
  constructor(readonly step: BuildStep, override readonly cause: unknown) {
    super(`plan build failed at ${step}`);
    this.name = "PlanBuildStepError";
  }
}

async function step<T>(name: BuildStep, run: () => Promise<T> | T): Promise<T> {
  try {
    return await run();
  } catch (e) {
    // Our own refusals keep their meaning; anything else is tagged with its step.
    if (e instanceof PlanFlowError || e instanceof PlanTextRejected || e instanceof PlanBuildStepError) throw e;
    throw new PlanBuildStepError(name, e);
  }
}

export class PlanFlowError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanFlowError";
  }
}

const BUILD_INPUT = "Write the plan summary and the three priorities from the fact sheet.";

export async function buildDraft(deps: FlowDeps, planId = DEMO_PLAN_ID, instruction?: string): Promise<Draft> {
  const plan = await step("load_plan", () => deps.store.loadPlan(planId));
  if (!plan) throw new PlanFlowError(`plan ${planId} not found`);
  if (plan.status !== "open") throw new PlanFlowError(`the plan is ${plan.status}, not open`);

  const facts = await step("load_facts", () => deps.store.loadFacts(plan.territory_id));
  const numbers = await step("numbers", () => computePlanNumbers(plan.territory_id, facts, plan.target_capture));
  const sheet = factSheet(numbers);
  const context = planContext(TERRITORY_NAME, sheet);
  const journeyId = (deps.newJourneyId ?? (() => `J-plan-${crypto.randomUUID()}`))();
  const model = deps.model ?? routerPlannerModel;

  // The owner's change request is new input, so it goes last (rule 10).
  let newInput = instruction
    ? `${BUILD_INPUT}\nThe owner asked for this change to the previous draft: ${instruction}`
    : BUILD_INPUT;
  let written: WrittenPlan | undefined;
  let answeredBy = "";
  for (let attempt = 0; attempt < 2 && !written; attempt++) {
    const answer = await step("model", () =>
      model({ instructions: PLANNER_INSTRUCTIONS, planContext: context, newInput, journeyId }),
    );
    answeredBy = answer.model;
    try {
      written = acceptDraft(answer.text, sheet);
    } catch (e) {
      if (!(e instanceof PlanTextRejected) || attempt === 1) throw e;
      newInput += `\nYour last answer was rejected: ${e.reasons.join("; ")}. Use only the tokens for figures.`;
    }
  }

  const split = {
    coverage: roundTo(numbers.gapSplit.coverage.value, 4),
    share: roundTo(numbers.gapSplit.share.value, 4),
    spec: 0,
  };
  split.spec = roundTo(1 - split.coverage - split.share, 4);

  const saved = await step("save", () => deps.store.saveDraft(planId, {
    summary: written!.summary,
    priorities: written!.priorities,
    numbers: { ...numbers, summaryTemplate: written!.summaryTemplate },
    gapSplit: split,
    model: answeredBy,
    promptVersion: PLANNER_PROMPT_VERSION,
    journeyId,
  }));
  if (!saved) throw new PlanFlowError("the plan stopped being open while the draft was written");
  return { planId, journeyId, numbers, written: written!, model: answeredBy };
}

export type ApproveResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not_owner" | "stale_or_not_open" };

export async function approvePlan(
  deps: FlowDeps,
  input: { planId: string; journeyId: string; who: string | undefined },
): Promise<ApproveResult> {
  if (input.who !== OWNER) return { ok: false, reason: "not_owner" };
  const plan = await deps.store.loadPlan(input.planId);
  const ok = await deps.store.approve(input.planId, input.journeyId, OWNER);
  if (!ok || !plan) return { ok: false, reason: "stale_or_not_open" };
  await deps.store.writeLabel({
    kind: "approve",
    subjectTable: "plans",
    subjectId: input.planId,
    originalOutput: { summary: plan.summary, priorities: plan.priorities },
    change: null,
    who: OWNER,
    model: plan.model,
    promptVersion: plan.prompt_version,
    planId: input.planId,
    journeyId: input.journeyId,
  });
  return { ok: true };
}

export async function requestChange(
  deps: FlowDeps,
  input: { planId: string; journeyId: string; who: string | undefined },
): Promise<ApproveResult> {
  if (input.who !== OWNER) return { ok: false, reason: "not_owner" };
  const plan = await deps.store.loadPlan(input.planId);
  if (!plan || plan.status !== "open" || plan.journey_id !== input.journeyId) {
    return { ok: false, reason: "stale_or_not_open" };
  }
  await deps.store.writeLabel({
    kind: "change",
    subjectTable: "plans",
    subjectId: input.planId,
    originalOutput: { summary: plan.summary, priorities: plan.priorities },
    change: { requested: true },
    who: OWNER,
    model: plan.model,
    promptVersion: plan.prompt_version,
    planId: input.planId,
    journeyId: input.journeyId,
  });
  return { ok: true };
}

/** True when the owner tapped Change after the current draft was saved. */
export async function changePending(deps: FlowDeps, planId = DEMO_PLAN_ID): Promise<boolean> {
  const plan = await deps.store.loadPlan(planId);
  if (!plan || plan.status !== "open") return false;
  const at = await deps.store.lastChangeRequest(planId);
  return at != null && at >= plan.updated_at;
}

export async function applyChange(deps: FlowDeps, instruction: string, planId = DEMO_PLAN_ID): Promise<Draft> {
  const before = await deps.store.loadPlan(planId);
  const draft = await buildDraft(deps, planId, instruction);
  await deps.store.writeLabel({
    kind: "change",
    subjectTable: "plans",
    subjectId: planId,
    originalOutput: { summary: before?.summary ?? null, priorities: before?.priorities ?? null },
    change: { instruction, summary: draft.written.summary, priorities: draft.written.priorities },
    who: OWNER,
    model: draft.model,
    promptVersion: PLANNER_PROMPT_VERSION,
    planId,
    journeyId: draft.journeyId,
  });
  return draft;
}

// ---------------------------------------------------------------- Slack --

export const APPROVE_ACTION = "plan_approve";
export const CHANGE_ACTION = "plan_change";

const GAP_LABEL = { coverage: "Coverage", share: "Share", spec: "Spec" } as const;

/** The draft as a Slack message with Approve / Change. Button value: planId|journeyId. */
export function draftMessage(d: Draft): { text: string; blocks: unknown[] } {
  const value = `${d.planId}|${d.journeyId}`;
  const priorities = d.written.priorities
    .map((p, i) => `*${i + 1}. ${GAP_LABEL[p.gap]}: ${p.title}*\n${p.text}`)
    .join("\n\n");
  return {
    text: `Territory Plan draft: ${d.written.summary}`,
    blocks: [
      { type: "header", text: { type: "plain_text", text: "Territory Plan: draft for your approval" } },
      { type: "section", text: { type: "mrkdwn", text: d.written.summary } },
      { type: "section", text: { type: "mrkdwn", text: priorities } },
      {
        type: "context",
        elements: [{ type: "mrkdwn", text: "Every figure is computed in code from the seeded market facts; sources are stored on the plan." }],
      },
      {
        type: "actions",
        elements: [
          { type: "button", style: "primary", text: { type: "plain_text", text: "Approve" }, action_id: APPROVE_ACTION, value },
          { type: "button", text: { type: "plain_text", text: "Change" }, action_id: CHANGE_ACTION, value },
        ],
      },
    ],
  };
}

export function parseButtonValue(value: string | undefined): { planId: string; journeyId: string } | null {
  const [planId, journeyId] = (value ?? "").split("|");
  return planId && journeyId ? { planId, journeyId } : null;
}

export const BUILD_COMMAND = /^\s*(build( the)? plan|plan)\s*[.!]?\s*$/i;
