// What Longbow does with a Slack DM or button click, as plain functions the
// channel calls (and the tests call with a fake Slack). No model turn starts
// here: replies are code, and the planner's one model call goes through
// lib/router.

import {
  DM_ONLY_REPLY,
  decide,
  replyPlacement,
  resolvePersona,
  type InboundMessage,
  type PersonaDirectory,
} from "../../../../lib/personas";
import type { PlanStore } from "../../../../lib/db/plan-store";
import {
  APPROVE_ACTION,
  BUILD_COMMAND,
  CHANGE_ACTION,
  OWNER,
  PlanBuildStepError,
  PlanFlowError,
  applyChange,
  approvePlan,
  buildDraft,
  changePending,
  draftMessage,
  parseButtonValue,
  requestChange,
  type PlannerModel,
} from "../../../planner/agent/lib/plan-flow";
import { PlanTextRejected } from "../../../planner/agent/lib/plan-writer";
import { isGreeting } from "../../../../lib/personas";
import type { SignalStore } from "../../../../lib/db/signal-store";
import {
  CONFIRM_ACTION,
  CORRECT_ACTION,
  CORRECT_REPLY,
  LISTED_REPLY,
  SAVED_REPLY,
  confirmNote,
  correctNote,
  handleNote,
  summaryMessage,
  type StructuringModel,
} from "./notes";

export interface SlackApi {
  request(operation: string, body: unknown): Promise<unknown>;
}

export interface DmDeps {
  readonly directory: PersonaDirectory;
  /** Created on first use, so a missing env var only matters when the plan is used. */
  readonly store: () => PlanStore;
  readonly model?: PlannerModel;
  /** Created on first use, like the plan store. */
  readonly signals: () => SignalStore;
  readonly structuringModel?: StructuringModel;
}

export interface DmMessage extends InboundMessage {
  readonly channelId: string;
  readonly ts: string;
  readonly threadTs?: string;
}

export const NOT_OWNER_REPLY = "Only the territory owner can build or approve the plan.";
export const BUILDING_REPLY = "Building the plan from the market facts…";
export const CHANGE_PROMPT = "What should change? Reply here in one message and I'll redraft the plan.";

async function say(slack: SlackApi, m: DmMessage, text: string, extra: Record<string, unknown> = {}) {
  const inThread = replyPlacement(m.channelType, m.ts, m.threadTs) === "thread";
  await slack.request("chat.postMessage", {
    channel: m.channelId,
    text,
    ...(inThread ? { thread_ts: m.threadTs ?? m.ts } : {}),
    ...extra,
  });
}

/**
 * A short, safe description of a failure: the step, the error's class, an
 * HTTP status if it has one, and the first line of its message with anything
 * that looks like a credential removed. Never the prompt, never a key.
 */
export function describeFailure(e: unknown): { step: string; error: string; status?: number; message: string } {
  const step = e instanceof PlanBuildStepError ? e.step : "build";
  let inner = e instanceof PlanBuildStepError ? e.cause : e;
  // The AI SDK wraps retried failures; the last attempt's error says what happened.
  const last = (inner as { lastError?: unknown } | null)?.lastError;
  if (last) inner = last;
  const err = inner instanceof Error ? inner : new Error(String(inner));
  const status = (err as { statusCode?: unknown; status?: unknown }).statusCode ?? (err as { status?: unknown }).status;
  const message = (err.message.split("\n")[0] ?? "")
    .replace(/(sk|sb|pk)[-_][A-Za-z0-9_-]{8,}/g, "[redacted]")
    .replace(/eyJ[A-Za-z0-9._-]{10,}/g, "[redacted]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
    .slice(0, 300);
  return { step, error: err.name, ...(typeof status === "number" ? { status } : {}), message };
}

function failureText(e: unknown): string {
  if (e instanceof PlanTextRejected) return "I couldn't write the plan text without inventing figures, so nothing was saved. Try again.";
  if (e instanceof PlanFlowError) return `I couldn't build the plan: ${e.message}.`;
  const d = describeFailure(e);
  // Runtime log for the operator: where it broke and how, nothing sensitive.
  console.error(`[plan] build failed ${JSON.stringify(d)}`);
  const status = d.status ? `, HTTP ${d.status}` : "";
  return `Something went wrong building the plan (step: ${d.step}, ${d.error}${status}); nothing was saved.`;
}

/** Handles one inbound message. Returns what it did, for the tests. */
export async function handleMessage(deps: DmDeps, slack: SlackApi, m: DmMessage): Promise<string> {
  const persona = m.channelType === "im" && !m.isBot && !m.isEdit ? resolvePersona(deps.directory, m.userId) : undefined;

  if (persona && BUILD_COMMAND.test(m.text)) {
    if (persona.id !== OWNER) {
      await say(slack, m, NOT_OWNER_REPLY);
      return "refused_build";
    }
    await say(slack, m, BUILDING_REPLY);
    try {
      const draft = await buildDraft({ store: deps.store(), model: deps.model });
      await say(slack, m, ...messageArgs(draftMessage(draft)));
      return "draft_posted";
    } catch (e) {
      await say(slack, m, failureText(e));
      return "build_failed";
    }
  }

  if (persona?.id === OWNER && m.text.trim()) {
    const flow = { store: deps.store(), model: deps.model };
    if (await changePending(flow)) {
      await say(slack, m, BUILDING_REPLY);
      try {
        const draft = await applyChange(flow, m.text.trim());
        await say(slack, m, ...messageArgs(draftMessage(draft)));
        return "redraft_posted";
      } catch (e) {
        await say(slack, m, failureText(e));
        return "build_failed";
      }
    }
  }

  // A field note from a rep or a wholesaler's account manager (VX-05a, text path).
  if (persona?.reportsNotes && m.text.trim() && !isGreeting(m.text)) {
    try {
      const r = await handleNote(
        { store: deps.signals(), model: deps.structuringModel },
        { personaId: persona.id, wholesalerId: persona.wholesalerId },
        m.text.trim(),
      );
      if (r.kind === "listed") {
        await say(slack, m, LISTED_REPLY);
        return "note_listed";
      }
      await say(slack, m, ...messageArgs(summaryMessage(r)));
      return "note_summary_posted";
    } catch (e) {
      const d = describeFailure(e);
      console.error(`[note] structuring failed ${JSON.stringify(d)}`);
      await say(slack, m, `I couldn't read that note (${d.error}${d.status ? `, HTTP ${d.status}` : ""}); nothing was saved. Try again.`);
      return "note_failed";
    }
  }

  const decision = decide(deps.directory, m);
  if (decision.kind === "ignore") return `ignored_${decision.reason}`;
  await say(slack, m, decision.text);
  return decision.text === DM_ONLY_REPLY ? "dm_pointer" : "replied";
}

function messageArgs(msg: { text: string; blocks: unknown[] }): [string, Record<string, unknown>] {
  return [msg.text, { blocks: msg.blocks }];
}

export interface ButtonClick {
  readonly actionId: string;
  readonly value?: string;
  readonly userId: string;
  readonly channelId: string;
  readonly messageTs?: string;
}

/** Handles Approve / Change. Returns what it did, for the tests. */
export async function handleClick(deps: DmDeps, slack: SlackApi, click: ButtonClick): Promise<string> {
  if (click.actionId === CONFIRM_ACTION || click.actionId === CORRECT_ACTION) return handleNoteClick(deps, slack, click);
  if (click.actionId !== APPROVE_ACTION && click.actionId !== CHANGE_ACTION) return "not_ours";
  const target = parseButtonValue(click.value);
  if (!target) return "bad_value";
  const who = deps.directory[click.userId];
  const flow = { store: deps.store(), model: deps.model };
  const post = (text: string) => slack.request("chat.postMessage", { channel: click.channelId, text });

  if (click.actionId === APPROVE_ACTION) {
    const r = await approvePlan(flow, { ...target, who });
    if (!r.ok) {
      await post(r.reason === "not_owner" ? NOT_OWNER_REPLY : "That draft is no longer the one waiting for approval, so nothing changed.");
      return `approve_refused_${r.reason}`;
    }
    if (click.messageTs) {
      // Replace the buttons so the card can't be tapped again.
      await slack.request("chat.update", {
        channel: click.channelId,
        ts: click.messageTs,
        text: "Territory Plan approved. The plan is Live.",
        blocks: [{ type: "section", text: { type: "mrkdwn", text: "*Approved.* The Territory Plan is now *Live*." } }],
      });
    } else {
      await post("Approved. The Territory Plan is now Live.");
    }
    return "approved";
  }

  const r = await requestChange(flow, { ...target, who });
  if (!r.ok) {
    await post(r.reason === "not_owner" ? NOT_OWNER_REPLY : "That draft is no longer the one waiting for approval.");
    return `change_refused_${r.reason}`;
  }
  await post(CHANGE_PROMPT);
  return "change_requested";
}

async function handleNoteClick(deps: DmDeps, slack: SlackApi, click: ButtonClick): Promise<string> {
  const who = deps.directory[click.userId];
  const signalId = click.value;
  if (!who || !signalId) return "note_refused";
  const flow = { store: deps.signals(), model: deps.structuringModel };
  const confirm = click.actionId === CONFIRM_ACTION;
  const r = confirm ? await confirmNote(flow, signalId, who) : await correctNote(flow, signalId, who);
  if (!r.ok) {
    await slack.request("chat.postMessage", { channel: click.channelId, text: "That note is no longer waiting for you, so nothing changed." });
    return `note_${confirm ? "confirm" : "correct"}_refused`;
  }
  const text = confirm ? SAVED_REPLY : CORRECT_REPLY;
  if (click.messageTs) {
    // Replace the buttons so the card can't be tapped twice.
    await slack.request("chat.update", { channel: click.channelId, ts: click.messageTs, text, blocks: [{ type: "section", text: { type: "mrkdwn", text } }] });
  } else {
    await slack.request("chat.postMessage", { channel: click.channelId, text });
  }
  return confirm ? "note_confirmed" : "note_corrected";
}
