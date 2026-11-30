/**
 * A1 steps 6–7 (VX-06b). When the third AutoTeile Mitte outlet confirms
 * (8 outlets via 2 wholesalers on the spec gap), Nicolas gets the situation
 * pack unprompted: the gap it explains (spec 50%), "8 outlets via 2
 * wholesalers", the quotes, the library action, evidence tier "generic", with
 * Approve / Reject / Change. Approve records gap, owner, leading indicator
 * (weekly 0W-20 requests, baseline 8) and outcome metric. Also A4 for the
 * message: below the threshold Nicolas gets nothing.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { handleClick, handleMessage, type DmDeps } from "../agents/intake/agent/lib/dm";
import { CONFIRM_ACTION } from "../agents/intake/agent/lib/notes";
import { APPROVE_ACTION_ID, CHANGE_ACTION_ID, REJECT_ACTION_ID } from "../agents/routing/agent/lib/situation";
import { SqlPatternStore } from "../lib/db/pattern-store";
import { SqlActionStore } from "../lib/db/action-store";
import { makePlanLive } from "./db/harness";
import { fakeSlack } from "./helpers/planner-fixtures";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";
import { actionsOf, dm, noteWorld } from "./helpers/dm-harness";

let w: Awaited<ReturnType<typeof noteWorld>>;
let d: DmDeps & { calls: unknown[] };
beforeEach(async () => {
  w = await noteWorld();
  await makePlanLive(w.db);
  const patterns = new SqlPatternStore((sql, p) => w.db.query(sql, p) as never);
  const actions = new SqlActionStore((sql, p) => w.db.query(sql, p) as never);
  d = w.deps([ANSWERS.mueller, ANSWERS.keller, ANSWERS.rossi], { patterns: () => patterns, actions: () => actions });
}, 60_000);

/** Sends and confirms a note; returns every Slack call made by the Confirm tap. */
async function sendConfirm(user: string, note: string) {
  const s = fakeSlack();
  await handleMessage(d, s.api, dm(user, note));
  const value = String(actionsOf(s.calls.at(-1)!).find((e) => e.action_id === CONFIRM_ACTION)!.value);
  const tap = fakeSlack();
  expect(await handleClick(d, tap.api, { actionId: CONFIRM_ACTION, value, userId: user, channelId: `D0${user}` })).toBe("note_confirmed");
  return tap.calls;
}
const packsIn = (calls: { op: string; body: Record<string, unknown> }[]) => calls.filter((c) => c.body.channel === "U0NICOLAS" && String(c.body.text).startsWith("Situation pack"));
const actionRows = async () => (await w.db.query<Record<string, unknown>>("select * from public.actions order by created_at")).rows;

describe("A1 step 6: the situation pack arrives unprompted", () => {
  it("one action per pattern: proposed once, then each new outlet sends Nicolas an update with the new count", async () => {
    // The seeded Grossist Ost notes are 5 outlets on the spec gap, so the territory pattern is already up with Müller (6).
    const first = await sendConfirm("U0MARCO", NOTES.mueller);
    expect(packsIn(first)).toHaveLength(1);
    const second = await sendConfirm("U0MARCO", NOTES.keller);
    expect(second.filter((c) => String(c.body.text).startsWith("Update: Situation pack"))).toHaveLength(1);
    const third = await sendConfirm("U0SANDRA", NOTES.rossi);
    const update = third.find((c) => String(c.body.text).startsWith("Update: Situation pack"))!;
    expect(String((update.body.blocks as { text?: { text: string } }[])[0]!.text!.text)).toContain("8 outlets via 2 wholesalers");
    expect(await actionRows()).toHaveLength(1);
    expect(Number((await actionRows())[0]!.baseline)).toBe(8);
  });

  it("A4: a topic with 2 outlets sends Nicolas nothing", async () => {
    const two = { ...ANSWERS.keller, topic: "20l-pack", gaps: ["spec"], points: ["wants a 20 L pack"] };
    d = { ...d, structuringModel: async () => ({ text: JSON.stringify(two), model: "mock" }) };
    const a = await sendConfirm("U0MARCO", "Auto Keller wants a 20 L pack");
    expect(a.filter((c) => String(c.body.text).includes("20 L"))).toHaveLength(0);
  });

  it("the pack: spec 50% of the gap to 18% (with its base), 8 outlets via 2 wholesalers, quotes, AL-01 generic, three buttons", async () => {
    await sendConfirm("U0MARCO", NOTES.mueller);
    await sendConfirm("U0MARCO", NOTES.keller);
    await sendConfirm("U0SANDRA", NOTES.rossi);
    const s = fakeSlack();
    await handleMessage(d, s.api, dm("U0NICOLAS", "patterns")); // re-renders nothing new: the action exists
    const [action] = await actionRows();
    const { situationMessage } = await import("../agents/routing/agent/lib/situation");
    const { recount } = await import("../agents/routing/agent/lib/patterns");
    const world = await recount(new SqlPatternStore((sql, p) => w.db.query(sql, p) as never));
    const msg = await situationMessage(new SqlActionStore((sql, p) => w.db.query(sql, p) as never), world, action as never);
    const text = (msg.blocks[0] as { text: { text: string } }).text.text;
    expect(text).toContain("*Situation: 0W-20 hybrid on the spec gap*");
    expect(text).toContain("8 outlets via 2 wholesalers (AutoTeile Mitte AG 3 · Grossist Ost AG 5), last 4 weeks.");
    expect(text).toContain("The spec gap is 50% of the gap to your 18% target (of addressable (540k L of 1M L), sell-in basis).");
    expect(text).toContain("> [outlet] is asking again for 0W-20 hybrid"); // B3: no wholesaler customer named to the owner
    expect(text).toContain("*Proposed action:* Interim approved product + wholesaler listing + rep talk track · evidence: generic");
    expect(text).toContain('Play P-01 "Hybrid 0W-20: approval first" (evidence: generic; record: none yet)');
    expect(actionsOf({ body: { blocks: msg.blocks } }).map((e) => e.action_id)).toEqual([APPROVE_ACTION_ID, REJECT_ACTION_ID, CHANGE_ACTION_ID]);
  });
});

describe("A1 step 7: Approve records the action", () => {
  it("gap spec, owner Nicolas, leading indicator weekly 0W-20 requests with baseline 8, outcome metric; label stored", async () => {
    await sendConfirm("U0MARCO", NOTES.mueller);
    await sendConfirm("U0MARCO", NOTES.keller);
    await sendConfirm("U0SANDRA", NOTES.rossi);
    const [a] = await actionRows();
    const tap = fakeSlack();
    expect(await handleClick(d, tap.api, { actionId: APPROVE_ACTION_ID, value: String(a!.id), userId: "U0NICOLAS", channelId: "D0N", messageTs: "1.1" })).toBe("action_approved");
    const [after] = await actionRows();
    expect(after).toMatchObject({
      status: "approved", gap: "spec", owner_persona_id: "nicolas", decided_by: "nicolas", library_id: "AL-01",
      leading_indicator: "weekly 0W-20 requests", outcome_metric: "outlets carrying the line vs control", evidence_tier: "generic",
    });
    expect(Number(after!.baseline)).toBe(8);
    expect(String(tap.calls[0]!.body.text)).toContain("leading indicator: weekly 0W-20 requests, baseline 8");
    const label = (await w.labelRows()).find((l) => l.subject_table === "actions")!;
    expect(label).toMatchObject({ kind: "approve", who: "nicolas", plan_id: "plan-ch-pcmo" });
  });

  it("only the owner can decide", async () => {
    await sendConfirm("U0MARCO", NOTES.mueller);
    const [a] = await actionRows();
    expect(await handleClick(d, fakeSlack().api, { actionId: APPROVE_ACTION_ID, value: String(a!.id), userId: "U0SANDRA", channelId: "D0S" })).toBe("action_approve_refused_not_owner");
  });

  it("Change → Nicolas's next DM rewrites the action, the pack comes back, both are labels", async () => {
    await sendConfirm("U0MARCO", NOTES.mueller);
    const [a] = await actionRows();
    expect(await handleClick(d, fakeSlack().api, { actionId: CHANGE_ACTION_ID, value: String(a!.id), userId: "U0NICOLAS", channelId: "D0N" })).toBe("action_change_asked");
    const s = fakeSlack();
    expect(await handleMessage(d, s.api, dm("U0NICOLAS", "List the interim product at both wholesalers first"))).toBe("action_changed");
    expect(String((s.calls.at(-1)!.body.blocks as { text?: { text: string } }[])[0]!.text!.text)).toContain("*Proposed action:* List the interim product at both wholesalers first");
    const kinds = (await w.labelRows()).filter((l) => l.subject_table === "actions").map((l) => l.kind);
    expect(kinds).toEqual(["change", "change"]);
  });
});
