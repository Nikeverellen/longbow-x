// The Longbow Slack app's front door (VX-01).
//
// One Slack app ("Longbow") in the Longbow-Xdemo workspace, 1:1 DMs only.
// Credentials come from SLACK_BOT_TOKEN and SLACK_SIGNING_SECRET in the
// environment (Vercel env vars); nothing is committed.
//
// For now every message is answered in code with no model call: a known
// persona saying hello gets a reply naming their role and tier. The agents'
// logic (intake, structuring, …) replaces the holding reply in later tasks.

import { slackChannel, type SlackMessage } from "eve/channels/slack";
import { decide, parsePersonaDirectory, replyPlacement, type InboundMessage } from "../../../../lib/personas";

const directory = parsePersonaDirectory(process.env.LONGBOW_SLACK_PERSONAS);

function toInbound(message: SlackMessage, isEdit: boolean): InboundMessage {
  return {
    userId: message.author?.userId,
    isBot: message.author?.isBot !== false,
    isEdit,
    channelType: typeof message.raw.channel_type === "string" ? message.raw.channel_type : undefined,
    text: message.text,
  };
}

type Ctx = {
  edit?: unknown;
  thread: { post(text: string): Promise<unknown> };
  slack: { request(operation: string, body: unknown): Promise<unknown> };
};

async function handle(ctx: Ctx, message: SlackMessage, channelType?: string) {
  const inbound = toInbound(message, Boolean(ctx.edit));
  const decision = decide(directory, channelType ? { ...inbound, channelType } : inbound);
  if (decision.kind === "reply") {
    const where = replyPlacement(channelType ?? inbound.channelType, message.ts, message.threadTs);
    if (where === "conversation") {
      // In a DM, answer in the conversation itself, not as a thread reply.
      await ctx.slack.request("chat.postMessage", { channel: message.channelId, text: decision.text });
    } else {
      await ctx.thread.post(decision.text);
    }
  }
  // No model turn starts here yet.
  return null;
}

export default slackChannel({
  botName: "Longbow",
  // A DM is always 1:1 here; Slack marks it channel_type "im".
  onDirectMessage: (ctx, message) => handle(ctx, message, "im"),
  // Mentions in channels or group DMs only get a pointer to the DM.
  onAppMention: (ctx, message) => handle(ctx, message, "channel"),
  // Nobody can answer an approval card from a shared place.
  onAnswers: () => null,
  uploadPolicy: "disabled",
});
