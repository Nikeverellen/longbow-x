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
import { handleClick, handleMessage, type DmDeps } from "../lib/dm";

let store: PlanStore | undefined;
let signals: SignalStore | undefined;
const deps: DmDeps = {
  directory: parsePersonaDirectory(process.env.LONGBOW_SLACK_PERSONAS),
  store: () => (store ??= defaultPlanStore()),
  signals: () => (signals ??= defaultSignalStore()),
};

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
    });
  },
  // Nobody can answer an eve approval card: there are none, and none from a shared place.
  onAnswers: () => null,
  uploadPolicy: "disabled",
});
