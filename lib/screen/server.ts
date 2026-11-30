// Server-side wiring for the screen's route handlers (service role: the
// owner's view covers the whole territory, and the screen is owner-only).
import { defaultPlanStore } from "../db/plan-store";
import { defaultPatternStore } from "../db/pattern-store";
import { defaultActionStore } from "../db/action-store";
import { defaultBriefStore } from "../db/brief-store";
import { SupabaseScreenSource } from "./source";
import type { ScreenDeps } from "./model";

export function screenDeps(env: Record<string, string | undefined> = process.env): ScreenDeps {
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("screen: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  return {
    plans: defaultPlanStore(env),
    patterns: defaultPatternStore(env),
    actions: defaultActionStore(env),
    briefs: defaultBriefStore(env),
    source: new SupabaseScreenSource({ url, serviceKey }),
  };
}

/** Posts a message to a Slack user's DM with the bot token. */
export async function slackDm(userId: string, text: string, blocks: unknown[] | undefined, env: Record<string, string | undefined> = process.env): Promise<void> {
  const token = env.SLACK_BOT_TOKEN;
  if (!token) throw new Error("SLACK_BOT_TOKEN is not set");
  const res = await fetch("https://slack.com/api/chat.postMessage", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({ channel: userId, text, ...(blocks ? { blocks } : {}) }),
  });
  const body = (await res.json()) as { ok?: boolean; error?: string };
  if (!body.ok) throw new Error(`Slack chat.postMessage failed: ${body.error ?? res.status}`);
}
