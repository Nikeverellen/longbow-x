// The Longbow Slack app's front door (VX-01, VX-11).
//
// One Slack app ("Longbow") in the Longbow-Xdemo workspace, 1:1 DMs only.
// Credentials come from SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET in the
// environment (Vercel env vars); nothing is committed.
//
// Every message is decided in code (agents/intake/agent/lib/dm.ts): a hello
// names the persona's role; the owner's "build plan" runs demo step 0 and
// posts the draft with Approve / Change. No eve model turn starts here.

import { slackChannel, type SlackMessage } from "eve/channels/slack";
import { parsePersonaDirectory } from "../../../../lib/personas";
import { defaultPlanStore, type PlanStore } from "../../../../lib/db/plan-store";
import { defaultSignalStore, type SignalStore } from "../../../../lib/db/signal-store";
import { defaultPatternStore, type PatternStore } from "../../../../lib/db/pattern-store";
import { defaultActionStore, type ActionStore } from "../../../../lib/db/action-store";
import { personaReaderFactory, type PersonaReader } from "../../../../lib/db/persona-session";
import { defaultBriefStore, type BriefStore } from "../../../../lib/db/brief-store";
import { defaultPlayStore, type PlayStore } from "../../../../lib/db/play-store";
import { defaultRuleStore, type RuleStore } from "../../../../lib/db/rule-store";
import { handleClick, handleMessage, type DmDeps } from "../lib/dm";

let store: PlanStore | undefined;
let signals: SignalStore | undefined;
let patterns: PatternStore | undefined;
let actions: ActionStore | undefined;
let readerFor: ((persona: string) => PersonaReader) | undefined;
let briefs: BriefStore | undefined;
let plays: PlayStore | undefined;
let rules: RuleStore | undefined;
const deps: DmDeps = {
  directory: parsePersonaDirectory(process.env.LONGBOW_SLACK_PERSONAS),
  store: () => (store ??= defaultPlanStore()),
  signals: () => (signals ??= defaultSignalStore()),
  patterns: () => (patterns ??= defaultPatternStore()),
  actions: () => (actions ??= defaultActionStore()),
  personaReader: (persona) => (readerFor ??= personaReaderFactory())(persona),
  briefs: () => (briefs ??= defaultBriefStore()),
  plays: () => (plays ??= defaultPlayStore()),
  rules: () => (rules ??= defaultRuleStore()),
  downloadFile,
};

/** Downloads a private Slack file with the bot token (needs the files:read scope). */
async function downloadFile(url: string): Promise<Uint8Array> {
  const token = process.env.SLACK_BOT_TOKEN;
  if (!token) throw new Error("SLACK_BOT_TOKEN is not set");
  if (!/^https:\/\/files\.slack\.com\//.test(url)) throw new Error("not a Slack file URL");
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Slack file download returned HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

function audioOf(message: SlackMessage) {
  const a = message.attachments.find((x) => x.type === "audio" || x.mimeType?.startsWith("audio/") || x.mimeType === "video/mp4" && /audio|voice/i.test(x.name ?? ""));
  return a?.url ? { url: a.url, mimeType: a.mimeType ?? "audio/webm", size: a.size } : undefined;
}

function inbound(message: SlackMessage, isEdit: boolean, channelType: string) {
  return {
    userId: message.author?.userId,
    isBot: message.author?.isBot !== false,
    isEdit,
    channelType,
    text: message.text,
    channelId: message.channelId,
    ts: message.ts,
    threadTs: message.threadTs,
    audio: audioOf(message),
  };
}

export default slackChannel({
  botName: "Longbow",
  // A DM is always 1:1 here; Slack marks it channel_type "im".
  onDirectMessage: async (ctx, message) => {
    await handleMessage(deps, ctx.slack, inbound(message, Boolean(ctx.edit), "im"));
    return null;
  },
  // Mentions in channels or group DMs only get a pointer to the DM.
  onAppMention: async (ctx, message) => {
    await handleMessage(deps, ctx.slack, inbound(message, Boolean(ctx.edit), "channel"));
    return null;
  },
  // Approve / Change on the plan draft. The clicker is checked in code.
  onInteraction: async (action, ctx) => {
    await handleClick(deps, ctx.slack, {
      actionId: action.actionId,
      value: action.value,
      userId: action.user.id,
      channelId: ctx.slack.channelId,
      messageTs: action.messageTs,
      selectedOptionValue: action.selectedOptionValue,
    });
  },
  // Nobody can answer an eve approval card: there are none, and none from a shared place.
  onAnswers: () => null,
  // Voice notes only (VX-05b); any other file is ignored.
  uploadPolicy: { maxBytes: 25 * 1024 * 1024, allowedMediaTypes: ["audio/*", "video/mp4", "video/webm"] },
});
