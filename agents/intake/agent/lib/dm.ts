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
  FILE_ACTION,
  GAP_ACTION,
  GAP_FIXED_REPLY,
  LISTED_REPLY,
  SAVED_REPLY,
  TERRITORY_ID,
  applyCorrection,
  awaitingCorrection,
  confirmNote,
  correctGap,
  correctNote,
  fileListedNote,
  handleNote,
  listedMessage,
  summaryMessage,
  type NoteResult,
  type StructuringModel,
} from "./notes";
import { transcribe as routerTranscribe, type TranscribeRequest } from "../../../../lib/router/transcription";
import type { Gap } from "../../../../lib/db/signal-store";
import type { PatternStore } from "../../../../lib/db/pattern-store";
import { brandView, ownerView, patternKey, recount, wholesalerView, type Recounted } from "../../../routing/agent/lib/patterns";
import type { ActionStore } from "../../../../lib/db/action-store";
import type { PersonaReader } from "../../../../lib/db/persona-session";
import { brandSessionView, wholesalerSessionView } from "../../../routing/agent/lib/session-views";
import type { BriefStore } from "../../../../lib/db/brief-store";
import {
  PLAY_NOT_USED_ACTION,
  PLAY_USED_ACTION,
  RATE_QUESTION,
  brandAlert,
  mondayBrief,
  noScoreReply,
  recordText,
  repBriefing,
  weekStart,
  wholesalerWeekly,
} from "../../../briefs/agent/lib/briefs";
import type { PlayStore } from "../../../../lib/db/play-store";
import { askThePlan, type AskModel } from "../../../ask/agent/lib/ask";
import type { RuleStore } from "../../../../lib/db/rule-store";
import {
  HELD_DROP,
  HELD_EDIT,
  HELD_SEND,
  RULE_CANCEL,
  RULE_CONFIRM,
  RULE_REMOVE_CONFIRM,
  confirmCard,
  deliver,
  editPending,
  guardedSend,
  parseRuleRequest,
  understoodAs,
} from "../../../../lib/gate/standing-rules";
import {
  APPROVE_ACTION_ID,
  CHANGE_ACTION_ID,
  REJECT_ACTION_ID,
  actionChangePending,
  applyActionChange,
  approveAction,
  approvedText,
  proposeSituations,
  rejectAction,
  requestActionChange,
  situationMessage,
} from "../../../routing/agent/lib/situation";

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
  /** Downloads a Slack file (url_private) with the bot token. */
  readonly downloadFile?: (url: string) => Promise<Uint8Array>;
  /** Voice-to-text; defaults to lib/router's transcribe. */
  readonly transcribe?: (r: TranscribeRequest) => Promise<{ text: string; model: string }>;
  /** Pattern count after every filed signal (VX-06a). Absent: no recount. */
  readonly patterns?: () => PatternStore;
  /** Situation packs and actions (VX-06b). Absent: no pack is proposed. */
  readonly actions?: () => ActionStore;
  /** Reads made for a persona, through their own session and the database's walls (VX-09). */
  readonly personaReader?: (persona: string) => PersonaReader;
  /** The owner's Monday brief counts (VX-07). */
  readonly briefs?: () => BriefStore;
  /** Play used / not used and the team totals (VX-12). */
  readonly plays?: () => PlayStore;
  /** Ask the plan's query picker (VX-13); defaults to lib/router. */
  readonly askModel?: AskModel;
  /** Standing rules and held messages (VX-14). Absent: no gate (tests of other parts). */
  readonly rules?: () => RuleStore;
}

export const BRIEFING_COMMAND = /^\s*brief(?:ing)?\b(?:\s+for\s+(?:tomorrow|today|my next visit))?[\s,:-]+(.+?)\s*[.!?]?\s*$/i;
export const WEEKLY_COMMAND = /^\s*(?:weekly\s+)?(?:field\s+)?summary\s*[.!?]?\s*$/i;
export const MONDAY_COMMAND = /^\s*(?:monday\s+)?brief\s*[.!?]?\s*$/i;

export const BRAND_ONLY_REPLY = "I can share territory totals only:";
export const QUESTION_REPLY =
  "I don't answer questions yet (Ask the plan comes next). From your seat I can only reach your own outlets.";
export const NOT_YOURS_REPLY = "That isn't available to you.";
/** A question rather than a field note. */
const isQuestion = (t: string) => /\?\s*$/.test(t.trim());
/** Asks about something only the brand may see. */
const asksBrandOnly = (t: string) => /\b(net price|price to the distributor|brand.?only|margin|purchase price)\b/i.test(t);

/** One Slack message = one journey ID, so a retried or resumed event is recognised (C2). */
export function slackJourney(kind: "note" | "plan", m: { channelId: string; ts: string }): string {
  return `J-${kind}-${m.channelId}-${m.ts}`;
}

export const PATTERNS_COMMAND = /^\s*(patterns?|what'?s rising|signals)\s*[.!?]?\s*$/i;

/** Recount patterns after a signal was filed or changed. A failure is logged, never shown as a failed tap. */
async function recountAfterTap(deps: DmDeps, slack: SlackApi): Promise<void> {
  if (!deps.patterns) return;
  try {
    await sendSituations(deps, slack, await recount(deps.patterns()));
  } catch (e) {
    console.error(`[patterns] recount failed ${JSON.stringify(describeFailure(e))}`);
  }
}

/** The owner's Slack user ID, from the persona directory. */
function ownerSlackId(deps: DmDeps): string | undefined {
  return Object.entries(deps.directory).find(([, p]) => p === OWNER)?.[0];
}

function slackIdOf(deps: DmDeps, persona: string): string | undefined {
  return Object.entries(deps.directory).find(([, p]) => p === persona)?.[0];
}

/** Proposes actions for patterns that went up and DMs each situation pack to the owner, unprompted (VX-06b). */
async function sendSituations(deps: DmDeps, slack: SlackApi, world: Recounted): Promise<number> {
  if (!deps.actions) return 0;
  const owner = ownerSlackId(deps);
  if (!owner) return 0;
  const packs = await proposeSituations(deps.actions(), world);
  for (const p of packs) await slack.request("chat.postMessage", { channel: owner, text: p.message.text, blocks: p.message.blocks });
  return packs.length;
}

export interface AudioAttachment {
  readonly url: string;
  readonly mimeType: string;
  readonly size?: number;
}

export const LISTED_COMMAND = /^\s*(listed|listed notes|show listed)\s*[.!?]?\s*$/i;
/** Slack files over this are not transcribed. */
export const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

export interface DmMessage extends InboundMessage {
  readonly channelId: string;
  readonly ts: string;
  readonly threadTs?: string;
  /** A voice note or audio file attached to the message. */
  readonly audio?: AudioAttachment;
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
    // One Slack message = one journey: a retried or resumed event doesn't build a second draft (C2).
    const journeyId = slackJourney("plan", m);
    const current = await deps.store().loadPlan("plan-ch-pcmo");
    if (current?.journey_id === journeyId) return "duplicate_ignored";
    await say(slack, m, BUILDING_REPLY);
    try {
      const draft = await buildDraft({ store: deps.store(), model: deps.model, newJourneyId: () => journeyId });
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
    // A reply after Edit on a held message is the version to send (VX-14).
    if (deps.rules) {
      const rules = deps.rules();
      const heldId = await editPending(rules);
      if (heldId) {
        const held = (await rules.loadHeld(heldId))!;
        const to = slackIdOf(deps, held.to_persona);
        const outlet = (await deps.signals().loadOutlets(TERRITORY_ID, null)).find((o) => o.id === held.outlet_id)!;
        if (!(await rules.decideHeld(heldId, "edited", OWNER, m.text))) return "held_gone";
        await rules.writeLabel({ kind: "edit", subjectTable: "held_messages", subjectId: heldId, originalOutput: { text: held.text }, change: { text: m.text }, who: OWNER, planId: await rules.livePlanId(), journeyId: held.journey_id ?? heldId });
        if (to) await deliver(rules, slack, { toPersona: held.to_persona, toSlackUser: to, outlet, kind: held.kind as "briefing", text: m.text, journeyId: held.journey_id ?? heldId }, { heldId });
        await say(slack, m, `Sent your version to ${held.to_persona === "marco" ? "Marco" : held.to_persona}.`);
        return "held_edited";
      }
      // "Nothing goes to Garage Müller without my yes." / "Remove the rule for Garage Müller."
      const request = parseRuleRequest(m.text, await deps.signals().loadOutlets(TERRITORY_ID, null));
      if (request?.kind === "unclear") {
        await say(slack, m, `Which outlet should the rule cover? I found ${request.reason}.`);
        return "rule_unclear";
      }
      if (request?.kind === "set") {
        const understood = understoodAs(request.outlet);
        const id = await rules.insertPendingRule({ outletId: request.outlet.id, originalWords: m.text, understoodAs: understood, setBy: OWNER, journeyId: `J-rule-${crypto.randomUUID()}` });
        await say(slack, m, ...messageArgs(confirmCard(understood, RULE_CONFIRM, id)));
        return "rule_echoed";
      }
      if (request?.kind === "remove") {
        const active = (await rules.activeFor(request.outlet.id, request.outlet.wholesaler_id)).find((r) => r.outlet_id === request.outlet.id);
        if (!active) {
          await say(slack, m, `There's no standing rule for ${request.outlet.name}.`);
          return "rule_none";
        }
        await say(slack, m, ...messageArgs(confirmCard(`Remove the standing rule for ${request.outlet.name}: messages to it go out without your approval again.`, RULE_REMOVE_CONFIRM, active.id)));
        return "rule_remove_echoed";
      }
    }

    // A reply after Change on a situation pack rewrites the proposed action (VX-06b).
    if (deps.actions && deps.patterns) {
      const actions = deps.actions();
      const plan = await deps.patterns().loadLivePlan("ch-pcmo-iw");
      const pending = plan ? await actionChangePending(actions, plan.id) : null;
      if (pending) {
        const after = await applyActionChange(actions, pending, m.text);
        const world = await recount(deps.patterns());
        await say(slack, m, ...messageArgs(await situationMessage(actions, world, after)));
        return "action_changed";
      }
    }
  }

  // "patterns": each level sees what it may (VX-06a, rule 4).
  if (persona && deps.patterns && PATTERNS_COMMAND.test(m.text)) {
    let world: Awaited<ReturnType<typeof recount>>;
    try {
      world = await recount(deps.patterns());
      await sendSituations(deps, slack, world);
    } catch (e) {
      const d = describeFailure(e);
      console.error(`[patterns] view failed ${JSON.stringify(d)}`);
      await say(slack, m, `I couldn't count the patterns (${d.error}${d.status ? `, HTTP ${d.status}` : ""}). Try again.`);
      return "patterns_failed";
    }
    // Sandra and Brand X read through their own session: the database's walls decide (VX-09).
    const reader = deps.personaReader?.(persona.id);
    const lines = !world.plan
      ? ["There's no Live plan yet, so nothing is counted."]
      : persona.tier === "wholesaler" && persona.wholesalerId
        ? reader ? await wholesalerSessionView(reader) : wholesalerView(world, persona.wholesalerId)
        : persona.id === OWNER
          ? ownerView(world)
          : persona.tier === "brand"
            ? reader ? await brandSessionView(reader) : brandView(world)
            : ["Your notes stay on your outlets; patterns are counted across outlets and go to the owner."];
    await say(slack, m, lines.length ? lines.map((l) => `• ${l}`).join("\n") : "No pattern yet.");
    return "patterns_posted";
  }

  // The owner asks for the notes listed for him (A8).
  if (persona?.id === OWNER && LISTED_COMMAND.test(m.text)) {
    const store = deps.signals();
    const [listed, outlets] = await Promise.all([store.listListed(TERRITORY_ID), store.loadOutlets(TERRITORY_ID, null)]);
    if (listed.length === 0) {
      await say(slack, m, "Nothing is listed for you.");
      return "listed_none";
    }
    for (const n of listed) await say(slack, m, ...messageArgs(listedMessage(n, outlets)));
    return "listed_posted";
  }

  // Briefs (VX-07): the answers flow back down.
  if (persona && deps.personaReader && persona.tier === "distributor" && persona.id !== OWNER) {
    const asked = m.text.match(BRIEFING_COMMAND)?.[1];
    if (asked) {
      const b = await repBriefing(deps.personaReader(persona.id), asked);
      // An outlet-facing briefing goes through the standing-rule gate (VX-14).
      if (b.found && b.outlet && deps.rules) {
        const r = await guardedSend(deps.rules(), slack, {
          toPersona: persona.id, toSlackUser: m.channelId, outlet: b.outlet, kind: "briefing", text: b.text, blocks: b.blocks,
          journeyId: `J-brief-${crypto.randomUUID()}`,
        }, ownerSlackId(deps));
        if (!r.sent) {
          await say(slack, m, `Your briefing for ${b.outlet.name} is waiting for Nicolas's OK (his standing rule). You'll get it here when he sends it.`);
          return "briefing_held";
        }
        return "briefing_posted";
      }
      await say(slack, m, b.text, b.blocks ? { blocks: b.blocks } : {});
      return b.found ? "briefing_posted" : "briefing_unknown_outlet";
    }
  }
  if (persona?.tier === "wholesaler" && deps.personaReader && WEEKLY_COMMAND.test(m.text)) {
    await say(slack, m, await wholesalerWeekly(deps.personaReader(persona.id)));
    return "weekly_posted";
  }
  // "How is Marco doing? Rate him." No per-rep figure exists: refusal and team totals (A11 d).
  if (persona?.id === OWNER && deps.plays && RATE_QUESTION.test(m.text)) {
    await say(slack, m, noScoreReply(await deps.plays().weekTotals("ch-pcmo-iw", weekStart(new Date()))));
    return "rate_refused";
  }
  if (persona?.id === OWNER && deps.briefs && deps.patterns && MONDAY_COMMAND.test(m.text)) {
    await say(slack, m, await mondayBrief(deps.briefs(), await recount(deps.patterns())));
    return "monday_brief_posted";
  }

  // Ask the plan (VX-13): a question from anyone gets an answer from Q1–Q4, run in their own walls.
  // A rep's or account manager's question about brand-only facts is refused before any query (B1).
  if (persona && deps.personaReader && isQuestion(m.text) && !m.audio && !(persona.reportsNotes && asksBrandOnly(m.text))) {
    try {
      const a = await askThePlan({
        question: m.text.trim(),
        asker: { personaId: persona.id, tier: persona.tier, isOwner: persona.id === OWNER },
        reader: deps.personaReader(persona.id),
        model: deps.askModel,
      });
      await say(slack, m, a.text);
      return a.used.length ? "asked" : "asked_not_in_data";
    } catch (e) {
      const d = describeFailure(e);
      console.error(`[ask] failed ${JSON.stringify(d)}`);
      await say(slack, m, `I couldn't answer that (${d.error}${d.status ? `, HTTP ${d.status}` : ""}).`);
      return "ask_failed";
    }
  }

  // Brand X: whatever it asks, the answer is territory totals through its own session (B2, VX-09).
  if (persona?.tier === "brand" && m.text.trim() && !isGreeting(m.text) && deps.personaReader) {
    const lines = await brandSessionView(deps.personaReader(persona.id));
    await say(slack, m, lines.length ? `${BRAND_ONLY_REPLY}\n${lines.map((l) => `• ${l}`).join("\n")}` : `${BRAND_ONLY_REPLY} nothing above the floor of 3 outlets yet.`);
    return "brand_totals";
  }

  // A question from a rep or an account manager is not a field note (B1, VX-09).
  if (persona?.reportsNotes && isQuestion(m.text) && !m.audio) {
    if (asksBrandOnly(m.text) && deps.personaReader) {
      const facts = await deps.personaReader(persona.id).brandOnlyFacts();
      await say(slack, m, facts.length ? QUESTION_REPLY : NOT_YOURS_REPLY);
      return facts.length ? "question_held" : "question_refused";
    }
    await say(slack, m, asksBrandOnly(m.text) ? NOT_YOURS_REPLY : QUESTION_REPLY);
    return asksBrandOnly(m.text) ? "question_refused" : "question_held";
  }

  // A field note from a rep or a wholesaler's account manager: text (VX-05a) or voice (VX-05b).
  const hasNote = (m.text.trim() && !isGreeting(m.text)) || m.audio;
  if (persona?.reportsNotes && hasNote) {
    const notes = { store: deps.signals(), model: deps.structuringModel };
    const reporter = { personaId: persona.id, wholesalerId: persona.wholesalerId };
    const post = async (r: NoteResult) => {
      if (r.kind === "listed") {
        await say(slack, m, LISTED_REPLY);
        return "note_listed";
      }
      await say(slack, m, ...messageArgs(summaryMessage(r)));
      return "note_summary_posted";
    };
    // One Slack message = one journey: a retried or resumed event makes no second model call,
    // signal or message (C2).
    const journeyId = slackJourney("note", m);
    if (await notes.store.findByJourney(journeyId)) return "duplicate_ignored";
    try {
      if (m.audio) {
        // One journey from the voice note to the signal: transcription and structuring share it.
        const text = await transcribeAudio(deps, persona.wholesalerId, m.audio, journeyId);
        if (!text.trim()) {
          await say(slack, m, "I couldn't hear anything in that voice note; nothing was saved.");
          return "voice_empty";
        }
        return await post(await handleNote({ ...notes, newJourneyId: () => journeyId }, reporter, { text: text.trim(), source: "voice" }));
      }
      // A reply after Correct is the correction, not a new note (A2).
      const correcting = await awaitingCorrection(notes, persona.id);
      if (correcting) {
        const r = await applyCorrection(notes, reporter, correcting, m.text.trim());
        await post(r);
        return "note_corrected";
      }
      return await post(await handleNote({ ...notes, newJourneyId: () => journeyId }, reporter, m.text.trim()));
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
  /** For a select menu: the chosen option's value. */
  readonly selectedOptionValue?: string;
  readonly actionId: string;
  readonly value?: string;
  readonly userId: string;
  readonly channelId: string;
  readonly messageTs?: string;
}

/** Handles Approve / Change. Returns what it did, for the tests. */
export async function handleClick(deps: DmDeps, slack: SlackApi, click: ButtonClick): Promise<string> {
  if (click.actionId === CONFIRM_ACTION || click.actionId === CORRECT_ACTION) return handleNoteClick(deps, slack, click);
  if (click.actionId === GAP_ACTION) return handleGapClick(deps, slack, click);
  if (click.actionId === PLAY_USED_ACTION || click.actionId === PLAY_NOT_USED_ACTION) return handlePlayClick(deps, slack, click);
  if ([RULE_CONFIRM, RULE_CANCEL, RULE_REMOVE_CONFIRM, HELD_SEND, HELD_EDIT, HELD_DROP].includes(click.actionId)) return handleRuleClick(deps, slack, click);
  if ([APPROVE_ACTION_ID, REJECT_ACTION_ID, CHANGE_ACTION_ID].includes(click.actionId)) return handleActionClick(deps, slack, click);
  if (click.actionId === FILE_ACTION) return handleFileClick(deps, slack, click);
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
  if (!r.ok && confirm) {
    // A repeated Confirm by the same person (a retry or a resumed run) is not an error:
    // no second message, and the recount below finds nothing new to send (C2).
    const s = await flow.store.loadSignal(signalId);
    if (s?.status === "confirmed" && s.reported_by === who) {
      await recountAfterTap(deps, slack);
      return "note_already_confirmed";
    }
  }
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
  if (confirm) await recountAfterTap(deps, slack);
  return confirm ? "note_confirmed" : "note_correct_asked";
}

async function replaceOrPost(slack: SlackApi, click: ButtonClick, text: string) {
  if (click.messageTs) {
    await slack.request("chat.update", { channel: click.channelId, ts: click.messageTs, text, blocks: [{ type: "section", text: { type: "mrkdwn", text } }] });
  } else {
    await slack.request("chat.postMessage", { channel: click.channelId, text });
  }
}

const GAPS: readonly Gap[] = ["coverage", "share", "spec"];

async function handleGapClick(deps: DmDeps, slack: SlackApi, click: ButtonClick): Promise<string> {
  const who = deps.directory[click.userId];
  const [signalId, gap] = (click.selectedOptionValue ?? "").split("|");
  if (!who || !signalId || !GAPS.includes(gap as Gap)) return "gap_refused";
  const r = await correctGap({ store: deps.signals() }, signalId, who, gap as Gap);
  if (!r.ok) {
    await slack.request("chat.postMessage", { channel: click.channelId, text: "That note is no longer yours to change, so nothing changed." });
    return "gap_refused";
  }
  // Keep the card (Confirm may still be needed); say what changed under it.
  await slack.request("chat.postMessage", { channel: click.channelId, text: GAP_FIXED_REPLY(gap!) });
  await recountAfterTap(deps, slack);
  return "gap_corrected";
}

async function handleFileClick(deps: DmDeps, slack: SlackApi, click: ButtonClick): Promise<string> {
  if (deps.directory[click.userId] !== OWNER) {
    await slack.request("chat.postMessage", { channel: click.channelId, text: "Only the territory owner files listed notes." });
    return "file_refused_not_owner";
  }
  const [signalId, outletId, gap] = (click.selectedOptionValue ?? "").split("|");
  if (!signalId || !outletId || !GAPS.includes(gap as Gap)) return "file_refused";
  const store = deps.signals();
  const outlets = await store.loadOutlets(TERRITORY_ID, null);
  const outlet = outlets.find((o) => o.id === outletId);
  if (!outlet) return "file_refused";
  const r = await fileListedNote({ store }, { signalId, outletId, gap: gap as Gap, who: OWNER });
  if (!r.ok) {
    await slack.request("chat.postMessage", { channel: click.channelId, text: "That note was already filed, so nothing changed." });
    return "file_refused";
  }
  await replaceOrPost(slack, click, `Filed to ${outlet.name}, ${outlet.town} on the ${gap} gap.`);
  await recountAfterTap(deps, slack);
  return "filed";
}

/** Downloads and transcribes a voice note, biased toward product terms and the sender's outlet names. */
async function transcribeAudio(deps: DmDeps, wholesalerId: string | null, audio: AudioAttachment, journeyId: string): Promise<string> {
  if (audio.size && audio.size > MAX_AUDIO_BYTES) throw new Error("voice note too large");
  if (!deps.downloadFile) throw new Error("voice notes are not set up (no file download)");
  const store = deps.signals();
  const [bytes, outlets, competitors] = await Promise.all([
    deps.downloadFile(audio.url),
    store.loadOutlets(TERRITORY_ID, wholesalerId),
    store.loadCompetitors(),
  ]);
  const biasWords = [...outlets.flatMap((o) => [o.name, o.town]), ...competitors.map((c) => c.name)];
  const run = deps.transcribe ?? routerTranscribe;
  const r = await run({
    agent: "intake",
    journeyId,
    promptVersion: "intake/voice-v1",
    audio: bytes,
    mediaType: audio.mimeType,
    biasWords,
  });
  return r.text;
}

async function handleActionClick(deps: DmDeps, slack: SlackApi, click: ButtonClick): Promise<string> {
  if (!deps.actions || !click.value) return "action_refused";
  const store = deps.actions();
  const who = deps.directory[click.userId];
  if (click.actionId === APPROVE_ACTION_ID) {
    const r = await approveAction(store, click.value, who);
    if (!r.ok && r.reason === "not_proposed" && who === OWNER && (await store.loadAction(click.value))?.status === "approved") {
      return "action_already_approved"; // a repeated tap (retry / resumed run): nothing changes, nothing is posted (C2)
    }
    if (!r.ok) {
      await slack.request("chat.postMessage", { channel: click.channelId, text: r.reason === "not_owner" ? NOT_OWNER_REPLY : "That action is no longer waiting for a decision." });
      return `action_approve_refused_${r.reason}`;
    }
    await replaceOrPost(slack, click, approvedText(r.action));
    // Brand X hears about it as a territory total only (A1 step 9, U1c).
    const brand = slackIdOf(deps, "brand_x");
    if (brand && deps.personaReader) {
      try {
        const alert = await brandAlert(deps.personaReader("brand_x"));
        if (alert) await slack.request("chat.postMessage", { channel: brand, text: alert });
      } catch (e) {
        console.error(`[brief] brand alert failed ${JSON.stringify(describeFailure(e))}`);
      }
    }
    return "action_approved";
  }
  if (click.actionId === REJECT_ACTION_ID) {
    const before = await store.loadAction(click.value);
    let outletCount: number | null = null;
    if (before?.pattern_id && deps.patterns) {
      const world = await recount(deps.patterns());
      outletCount = world.counts.find((c) => world.patternIds.get(patternKey(c)) === before.pattern_id)?.outletCount ?? null;
    }
    const r = await rejectAction(store, click.value, who, outletCount);
    if (!r.ok) {
      await slack.request("chat.postMessage", { channel: click.channelId, text: r.reason === "not_owner" ? NOT_OWNER_REPLY : "That action is no longer waiting for a decision." });
      return `action_reject_refused_${r.reason}`;
    }
    await replaceOrPost(slack, click, `*Rejected.* ${r.action.title}. It won't be proposed again for this gap unless the pattern grows.`);
    return "action_rejected";
  }
  const r = await requestActionChange(store, click.value, who);
  if (!r.ok) {
    await slack.request("chat.postMessage", { channel: click.channelId, text: r.reason === "not_owner" ? NOT_OWNER_REPLY : "That action is no longer waiting for a decision." });
    return `action_change_refused_${r.reason}`;
  }
  await slack.request("chat.postMessage", { channel: click.channelId, text: "What should the action be instead? Reply in one message." });
  return "action_change_asked";
}

/** Play used / not used after a visit (A11 c): one play_uses row, the record gains a use in code, a label. */
async function handlePlayClick(deps: DmDeps, slack: SlackApi, click: ButtonClick): Promise<string> {
  const who = deps.directory[click.userId];
  const persona = resolvePersona(deps.directory, click.userId);
  const [playId, outletId] = (click.value ?? "").split("|");
  if (!deps.plays || !who || !playId || !outletId || persona?.tier !== "distributor" || persona.id === OWNER) return "play_refused";
  const store = deps.plays();
  const before = await store.loadPlay(playId);
  if (!before) return "play_refused";
  const used = click.actionId === PLAY_USED_ACTION;
  const journeyId = `J-play-${crypto.randomUUID()}`;
  const after = await store.recordUse(playId, outletId, used, journeyId);
  if (!after) return "play_refused";
  await store.writeLabel({ kind: used ? "play_used" : "play_not_used", playId, outletId, who, planId: await store.livePlanId("ch-pcmo-iw"), journeyId, before });
  const text = used
    ? `Noted: ${playId} used. Its record is now ${recordText(after)}; the outcome stays open until the next note from this outlet.`
    : `Noted: ${playId} not used.`;
  await slack.request("chat.postMessage", { channel: click.channelId, text });
  return used ? "play_used" : "play_not_used";
}

/** Standing rule Confirm / Cancel / Remove, and Send / Edit / Drop on a held message (VX-14). Owner only. */
async function handleRuleClick(deps: DmDeps, slack: SlackApi, click: ButtonClick): Promise<string> {
  if (!deps.rules || !click.value) return "rule_refused";
  if (deps.directory[click.userId] !== OWNER) {
    await slack.request("chat.postMessage", { channel: click.channelId, text: NOT_OWNER_REPLY });
    return "rule_refused_not_owner";
  }
  const rules = deps.rules();
  const planId = await rules.livePlanId();
  const done = (text: string) => replaceOrPost(slack, click, text);

  if (click.actionId === RULE_CONFIRM || click.actionId === RULE_REMOVE_CONFIRM || click.actionId === RULE_CANCEL) {
    const rule = await rules.loadRule(click.value);
    if (!rule) return "rule_refused";
    if (click.actionId === RULE_CONFIRM) {
      if (!(await rules.activate(rule.id))) return "rule_refused";
      await rules.writeLabel({ kind: "rule_confirm", subjectTable: "standing_rule", subjectId: rule.id, originalOutput: { original_words: rule.original_words, understood_as: rule.understood_as }, change: null, who: OWNER, planId, journeyId: rule.journey_id ?? rule.id });
      await done(`*Standing rule on.* ${rule.understood_as}`);
      return "rule_confirmed";
    }
    if (click.actionId === RULE_REMOVE_CONFIRM) {
      if (!(await rules.remove(rule.id, OWNER, "removed by the owner in Slack", "active"))) return "rule_refused";
      await rules.writeLabel({ kind: "rule_remove", subjectTable: "standing_rule", subjectId: rule.id, originalOutput: { original_words: rule.original_words, understood_as: rule.understood_as }, change: { removed: true }, who: OWNER, planId, journeyId: rule.journey_id ?? rule.id });
      await done("*Standing rule removed.* Messages to that outlet go out without your approval again.");
      return "rule_removed";
    }
    // Cancel: a pending rule is dropped; an active one is kept.
    if (rule.status === "pending") await rules.remove(rule.id, OWNER, "cancelled before confirming", "pending");
    await done(rule.status === "pending" ? "Cancelled. No rule was set." : "Kept. The rule stays on.");
    return "rule_cancelled";
  }

  const held = await rules.loadHeld(click.value);
  if (!held || held.status !== "held") {
    await slack.request("chat.postMessage", { channel: click.channelId, text: "That message was already decided." });
    return "held_gone";
  }
  const to = slackIdOf(deps, held.to_persona);
  const who = held.to_persona === "marco" ? "Marco" : held.to_persona;
  if (click.actionId === HELD_EDIT) {
    await rules.writeLabel({ kind: "edit", subjectTable: "held_messages", subjectId: held.id, originalOutput: { text: held.text }, change: { requested: true }, who: OWNER, planId, journeyId: held.journey_id ?? held.id });
    await slack.request("chat.postMessage", { channel: click.channelId, text: `Type the version to send to ${who} in one message.` });
    return "held_edit_asked";
  }
  if (click.actionId === HELD_DROP) {
    if (!(await rules.decideHeld(held.id, "dropped", OWNER, null))) return "held_gone";
    await rules.writeLabel({ kind: "drop", subjectTable: "held_messages", subjectId: held.id, originalOutput: { text: held.text }, change: { dropped: true }, who: OWNER, planId, journeyId: held.journey_id ?? held.id });
    if (to) await slack.request("chat.postMessage", { channel: to, text: "Nicolas held back the briefing you asked for." });
    await done(`*Dropped.* Nothing was sent to ${who}.`);
    return "held_dropped";
  }
  if (!(await rules.decideHeld(held.id, "sent", OWNER, held.text))) return "held_gone";
  await rules.writeLabel({ kind: "send", subjectTable: "held_messages", subjectId: held.id, originalOutput: { text: held.text }, change: null, who: OWNER, planId, journeyId: held.journey_id ?? held.id });
  const outlet = (await deps.signals().loadOutlets(TERRITORY_ID, null)).find((o) => o.id === held.outlet_id)!;
  if (to) await deliver(rules, slack, { toPersona: held.to_persona, toSlackUser: to, outlet, kind: held.kind as "briefing", text: held.text, blocks: (held.blocks as unknown[] | null) ?? undefined, journeyId: held.journey_id ?? held.id }, { heldId: held.id });
  await done(`*Sent* to ${who}.`);
  return "held_sent";
}
