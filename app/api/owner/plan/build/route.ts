// Build plan (demo step 0) from the screen: the same flow as "build plan" in
// Slack (VX-11). Code computes the numbers, the planner words them, the draft
// goes to Nicolas's DM with Approve / Change.
import { buildDraft, draftMessage, OWNER } from "../../../../../agents/planner/agent/lib/plan-flow";
import { defaultPlanStore } from "../../../../../lib/db/plan-store";
import { parsePersonaDirectory } from "../../../../../lib/personas";
import { slackDm } from "../../../../../lib/screen/server";
import { checkScreenAuth } from "../../../../../lib/screen/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(request: Request) {
  // Checked here too, not only in proxy.ts: this route changes the plan.
  if (checkScreenAuth(request.headers.get("authorization")) !== "ok") return new Response("Owner only.", { status: 401 });
  try {
    const draft = await buildDraft({ store: defaultPlanStore() });
    const directory = parsePersonaDirectory(process.env.LONGBOW_SLACK_PERSONAS);
    const owner = Object.entries(directory).find(([, p]) => p === OWNER)?.[0];
    if (owner) {
      const msg = draftMessage(draft);
      await slackDm(owner, msg.text, msg.blocks);
    }
    return Response.json({ ok: true, sentToSlack: Boolean(owner) });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error(`[screen] build plan failed: ${message}`);
    return Response.json({ ok: false, error: message.slice(0, 200) }, { status: 400 });
  }
}
