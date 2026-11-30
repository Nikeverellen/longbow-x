/**
 * A1 step 0 — Build plan (VX-11). The owner asks for the plan in his DM, code
 * computes the numbers, the planner words them, the draft arrives with
 * Approve / Change, and Approve turns the plan Open → Live with provenance and
 * a label. Fake planner model and fake Slack; real migrations and seed.
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { SqlPlanStore } from "../lib/db/plan-store";
import type { SqlSignalStore } from "../lib/db/signal-store";
import { handleClick, handleMessage, type DmDeps, type DmMessage } from "../agents/intake/agent/lib/dm";
import { APPROVE_ACTION, CHANGE_ACTION } from "../agents/planner/agent/lib/plan-flow";
import { GOOD_DRAFT, directory, fakeModel, fakeSlack, plannerDb } from "./helpers/planner-fixtures";

// Each test message gets its own Slack ts: one Slack message = one journey (C2).
let __tsCounter = 0;
const nextTs = () => `1700000000.${String(++__tsCounter).padStart(6, "0")}`;

let db: PGlite;
let store: SqlPlanStore;
let signals: SqlSignalStore;

beforeEach(async () => {
  ({ db, store, signals } = await plannerDb());
}, 60_000);

const dm = (userId: string, text: string): DmMessage => ({
  userId, isBot: false, isEdit: false, channelType: "im", text, channelId: "D0OWNER", ts: nextTs(),
});

function deps(answers = [GOOD_DRAFT]): DmDeps & { calls: ReturnType<typeof fakeModel>["calls"] } {
  const m = fakeModel(answers);
  return { directory, store: () => store, signals: () => signals, model: m.model, calls: m.calls };
}

async function buildAndGetButtons(d: DmDeps) {
  const slack = fakeSlack();
  expect(await handleMessage(d, slack.api, dm("U0NICOLAS", "build plan"))).toBe("draft_posted");
  const card = slack.calls.find((c) => c.body.blocks)!;
  const actions = (card.body.blocks as { type: string; elements?: { action_id: string; value: string }[] }[]).find((b) => b.type === "actions")!;
  return { slack, card, approve: actions.elements!.find((e) => e.action_id === APPROVE_ACTION)!, change: actions.elements!.find((e) => e.action_id === CHANGE_ACTION)! };
}

const planRow = async () =>
  (await db.query<Record<string, unknown>>("select status, summary, priorities, approved_by, approved_at, journey_id, model, prompt_version, gap_split_coverage, gap_split_share, gap_split_spec, numbers from public.plans where id = 'plan-ch-pcmo'")).rows[0]!;
const labels = async () => (await db.query<Record<string, unknown>>("select * from public.labels where subject_table = 'plans' order by created_at")).rows;

describe("A1 step 0: build the plan", () => {
  it("the owner's 'build plan' posts the draft in the DM itself, with Approve and Change", async () => {
    const { slack, card } = await buildAndGetButtons(deps());
    expect(slack.calls[0]!.body).toMatchObject({ channel: "D0OWNER", text: "Building the plan from the market facts…" });
    expect(card.body.thread_ts).toBeUndefined();
    expect(card.body.text).toContain("14.8% of addressable (540k L of 1M L), sell-in basis");
    const row = await planRow();
    expect(row.status).toBe("open");
    expect(row.summary).toContain("17,200 L still to win");
    expect(row).toMatchObject({ model: "mock/planner", prompt_version: "planner/v1" });
    expect([row.gap_split_coverage, row.gap_split_share, row.gap_split_spec].map(Number)).toEqual([0.2, 0.3, 0.5]);
    expect((row.numbers as { capture: { source: string } }).capture.source).toBe("code");
  });

  it("the prompt puts the plan's fact sheet first and the request last (rule 10)", async () => {
    const d = deps();
    await buildAndGetButtons(d);
    expect(d.calls[0]!.planContext).toMatch(/^Territory: .*\nFact sheet/);
    expect(d.calls[0]!.planContext).toContain("{capture}:");
    expect(d.calls[0]!.newInput).toMatch(/^Write the plan summary/);
  });

  it("someone other than the owner cannot build the plan", async () => {
    const slack = fakeSlack();
    expect(await handleMessage(deps(), slack.api, dm("U0MARCO", "build plan"))).toBe("refused_build");
    expect((await planRow()).summary).toBeNull();
  });
});

describe("A1 step 0: Approve turns the plan Live", () => {
  it("Approve by the owner: Open → Live with approver and time, buttons replaced, label stored", async () => {
    const d = deps();
    const { approve } = await buildAndGetButtons(d);
    const slack = fakeSlack();
    expect(await handleClick(d, slack.api, { actionId: APPROVE_ACTION, value: approve.value, userId: "U0NICOLAS", channelId: "D0OWNER", messageTs: "1700000000.000200" })).toBe("approved");
    const row = await planRow();
    expect(row.status).toBe("live");
    expect(row.approved_by).toBe("nicolas");
    expect(row.approved_at).not.toBeNull();
    expect(slack.calls[0]).toMatchObject({ op: "chat.update", body: { ts: "1700000000.000200" } });
    const l = await labels();
    expect(l).toHaveLength(1);
    expect(l[0]).toMatchObject({ kind: "approve", subject_id: "plan-ch-pcmo", who: "nicolas", model: "mock/planner", prompt_version: "planner/v1", plan_id: "plan-ch-pcmo", journey_id: row.journey_id });
    expect((l[0]!.original_output as { summary: string }).summary).toBe(row.summary);
  });

  it("a non-owner's tap changes nothing", async () => {
    const d = deps();
    const { approve } = await buildAndGetButtons(d);
    expect(await handleClick(d, fakeSlack().api, { actionId: APPROVE_ACTION, value: approve.value, userId: "U0SANDRA", channelId: "D0X" })).toBe("approve_refused_not_owner");
    expect((await planRow()).status).toBe("open");
    expect(await labels()).toHaveLength(0);
  });

  it("an old draft's button cannot approve a newer draft; a second tap is a no-op", async () => {
    const d = deps();
    const first = await buildAndGetButtons(d);
    const second = await buildAndGetButtons(d);
    expect(await handleClick(d, fakeSlack().api, { actionId: APPROVE_ACTION, value: first.approve.value, userId: "U0NICOLAS", channelId: "D0OWNER" })).toBe("approve_refused_stale_or_not_open");
    expect((await planRow()).status).toBe("open");
    expect(await handleClick(d, fakeSlack().api, { actionId: APPROVE_ACTION, value: second.approve.value, userId: "U0NICOLAS", channelId: "D0OWNER" })).toBe("approved");
    expect(await handleClick(d, fakeSlack().api, { actionId: APPROVE_ACTION, value: second.approve.value, userId: "U0NICOLAS", channelId: "D0OWNER" })).toBe("approve_refused_stale_or_not_open");
    expect(await labels()).toHaveLength(1);
  });

  it("a Live plan cannot be rebuilt over", async () => {
    const d = deps();
    const { approve } = await buildAndGetButtons(d);
    await handleClick(d, fakeSlack().api, { actionId: APPROVE_ACTION, value: approve.value, userId: "U0NICOLAS", channelId: "D0OWNER" });
    const slack = fakeSlack();
    expect(await handleMessage(d, slack.api, dm("U0NICOLAS", "build plan"))).toBe("build_failed");
    expect(String(slack.calls.at(-1)!.body.text)).toContain("the plan is live, not open");
  });
});

describe("A1 step 0: Change redrafts", () => {
  it("Change → Longbow asks what to change → the owner's next DM redrafts with that instruction last; both taps are labels", async () => {
    const redraft = GOOD_DRAFT.replace("Reach the unserved workshops", "Appoint in Luzern first");
    const d = deps([GOOD_DRAFT, redraft]);
    const { change } = await buildAndGetButtons(d);
    const slack = fakeSlack();
    expect(await handleClick(d, slack.api, { actionId: CHANGE_ACTION, value: change.value, userId: "U0NICOLAS", channelId: "D0OWNER" })).toBe("change_requested");
    expect(String(slack.calls[0]!.body.text)).toMatch(/What should change/);

    expect(await handleMessage(d, fakeSlack().api, dm("U0NICOLAS", "Lead with Luzern for coverage"))).toBe("redraft_posted");
    expect(d.calls[1]!.newInput).toMatch(/Lead with Luzern for coverage$/);
    const row = await planRow();
    expect(row.status).toBe("open");
    expect(JSON.stringify(row.priorities)).toContain("Appoint in Luzern first");
    const l = await labels();
    expect(l.map((x) => x.kind)).toEqual(["change", "change"]);
    expect(l[0]!.change).toEqual({ requested: true });
    expect((l[1]!.change as { instruction: string }).instruction).toBe("Lead with Luzern for coverage");

    // No change pending any more: a hello is just a hello.
    expect(await handleMessage(d, fakeSlack().api, dm("U0NICOLAS", "hello"))).toBe("replied");
  });
});
