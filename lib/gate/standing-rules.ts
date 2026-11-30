// Standing rules as a code gate (VX-14, rule 6, test A9).
//
// The owner types a rule ("Nothing goes to Garage Müller without my yes.").
// Code reads the outlet from the words, echoes the rule as understood and
// stores it pending; it is active only after he confirms. From then on every
// outlet-facing message goes through `guardedSend`: if an active rule covers
// the outlet, the message is HELD and the owner gets Send / Edit / Drop.
// `deliver`, the only function that actually posts an outlet-facing message,
// checks the rules again itself, so a caller that skips the gate (a model
// ignoring the rule) is blocked by code and logged, and nothing leaves.

import type { RuleRow, RuleStore } from "../db/rule-store";
import { fold } from "../../agents/structuring/agent/lib/structure";

export const RULE_CONFIRM = "rule_confirm";
export const RULE_CANCEL = "rule_cancel";
export const RULE_REMOVE_CONFIRM = "rule_remove_confirm";
export const HELD_SEND = "held_send";
export const HELD_EDIT = "held_edit";
export const HELD_DROP = "held_drop";

export interface OutletRef { readonly id: string; readonly name: string; readonly town: string; readonly wholesaler_id: string }

export type RuleRequest =
  | { readonly kind: "set"; readonly outlet: OutletRef }
  | { readonly kind: "remove"; readonly outlet: OutletRef }
  | { readonly kind: "unclear"; readonly reason: string };

const SET = /\b(without my (yes|ok|okay|approval|say.?so)|nothing (goes|is sent|leaves) to|hold (every|all|any) (message|messages|thing|things) (to|for)|don'?t send anything to)\b/i;
const REMOVE = /\b(remove|lift|drop|delete|cancel) (the )?(standing )?rule\b/i;

/** Reads a rule request from the owner's words. The outlet must match exactly one outlet. Null: not a rule request. */
export function parseRuleRequest(text: string, outlets: readonly OutletRef[]): RuleRequest | null {
  const kind = REMOVE.test(text) ? "remove" : SET.test(text) ? "set" : null;
  if (!kind) return null;
  const t = fold(text);
  const hits = outlets.filter((o) => t.includes(fold(o.name)));
  if (hits.length !== 1) return { kind: "unclear", reason: hits.length ? "more than one outlet" : "no outlet I know" };
  return { kind, outlet: hits[0]! };
}

export const understoodAs = (o: OutletRef) => `Standing rule: hold every message to ${o.name} until you approve it.`;

export function confirmCard(text: string, confirmAction: string, value: string): { text: string; blocks: unknown[] } {
  return {
    text,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `${text} Confirm?` } },
      {
        type: "actions",
        elements: [
          { type: "button", style: "primary", text: { type: "plain_text", text: "Confirm" }, action_id: confirmAction, value },
          { type: "button", text: { type: "plain_text", text: "Cancel" }, action_id: RULE_CANCEL, value },
        ],
      },
    ],
  };
}

// ------------------------------------------------------------- the gate --

export interface OutletMessage {
  readonly toPersona: string;
  /** Slack user to deliver to. */
  readonly toSlackUser: string;
  readonly outlet: OutletRef;
  readonly kind: "briefing" | "offer" | "other";
  readonly text: string;
  readonly blocks?: unknown[];
  readonly journeyId: string;
}

export interface Poster { request(op: string, body: unknown): Promise<unknown> }

export class BlockedByRule extends Error {
  constructor(readonly ruleId: string, readonly outletId: string) {
    super(`blocked by standing rule ${ruleId}: message to ${outletId} not sent`);
    this.name = "BlockedByRule";
  }
}

async function rulesCovering(store: RuleStore, o: OutletRef): Promise<RuleRow[]> {
  return store.activeFor(o.id, o.wholesaler_id);
}

/**
 * The only way an outlet-facing message leaves. It checks the rules itself:
 * without a release (a held message the owner sent or edited), a covered
 * outlet means the send is refused, stored as 'blocked' and logged.
 */
export async function deliver(store: RuleStore, slack: Poster, msg: OutletMessage, release?: { heldId: string }): Promise<void> {
  const rules = await rulesCovering(store, msg.outlet);
  if (rules.length) {
    const held = release ? await store.loadHeld(release.heldId) : null;
    const released = held && (held.status === "sent" || held.status === "edited") && held.outlet_id === msg.outlet.id;
    if (!released) {
      await store.insertHeld({ ruleId: rules[0]!.id, outletId: msg.outlet.id, toPersona: msg.toPersona, kind: msg.kind, text: msg.text, blocks: msg.blocks ?? null, status: "blocked", journeyId: msg.journeyId });
      console.error(`[gate] blocked a send to ${msg.outlet.id} under standing rule ${rules[0]!.id}`);
      throw new BlockedByRule(rules[0]!.id, msg.outlet.id);
    }
  }
  await slack.request("chat.postMessage", { channel: msg.toSlackUser, text: msg.text, ...(msg.blocks ? { blocks: msg.blocks } : {}) });
}

export type GuardResult = { readonly sent: true } | { readonly sent: false; readonly heldId: string };

/** Sends an outlet-facing message, or holds it for the owner if a standing rule covers the outlet. */
export async function guardedSend(store: RuleStore, slack: Poster, msg: OutletMessage, ownerSlackUser: string | undefined): Promise<GuardResult> {
  const rules = await rulesCovering(store, msg.outlet);
  if (!rules.length) {
    await deliver(store, slack, msg);
    return { sent: true };
  }
  const heldId = await store.insertHeld({ ruleId: rules[0]!.id, outletId: msg.outlet.id, toPersona: msg.toPersona, kind: msg.kind, text: msg.text, blocks: msg.blocks ?? null, status: "held", journeyId: msg.journeyId });
  if (ownerSlackUser) {
    const preview = msg.text.length > 2800 ? `${msg.text.slice(0, 2800)}…` : msg.text;
    await slack.request("chat.postMessage", {
      channel: ownerSlackUser,
      text: `Held by your standing rule for ${msg.outlet.name}: a ${msg.kind} for ${msg.toPersona}.`,
      blocks: [
        { type: "section", text: { type: "mrkdwn", text: `*Held by your standing rule for ${msg.outlet.name}*: a ${msg.kind} for ${msg.toPersona === "marco" ? "Marco" : msg.toPersona}. Nothing has been sent.` } },
        { type: "section", text: { type: "mrkdwn", text: preview } },
        {
          type: "actions",
          elements: [
            { type: "button", style: "primary", text: { type: "plain_text", text: "Send" }, action_id: HELD_SEND, value: heldId },
            { type: "button", text: { type: "plain_text", text: "Edit" }, action_id: HELD_EDIT, value: heldId },
            { type: "button", style: "danger", text: { type: "plain_text", text: "Drop" }, action_id: HELD_DROP, value: heldId },
          ],
        },
      ],
    });
  }
  return { sent: false, heldId };
}

/** The owner's Edit is waiting for his text on this held message, if any. */
export async function editPending(store: RuleStore): Promise<string | null> {
  for (const h of await store.listHeld()) if (await store.lastEditRequest(h.id)) return h.id;
  return null;
}
