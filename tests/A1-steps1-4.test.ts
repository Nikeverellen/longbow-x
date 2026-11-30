/**
 * A1 steps 1–4 (VX-05a, text path). Marco and Sandra send notes in their DMs;
 * each gets an English summary with Confirm / Correct; Confirm stores the
 * signal on the Live plan's gap with every field; every tap is a label.
 * Fake structuring model and fake Slack; real migrations and seed.
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { SqlPlanStore } from "../lib/db/plan-store";
import type { SqlSignalStore } from "../lib/db/signal-store";
import { handleClick, handleMessage, type DmDeps, type DmMessage } from "../agents/intake/agent/lib/dm";
import { CONFIRM_ACTION, CORRECT_ACTION } from "../agents/intake/agent/lib/notes";
import { makePlanLive } from "./db/harness";
import { directory, fakeSlack, plannerDb } from "./helpers/planner-fixtures";
import { ANSWERS, NOTES, fakeStructuring } from "./helpers/note-fixtures";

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
  userId, isBot: false, isEdit: false, channelType: "im", text, channelId: `D0${userId}`, ts: nextTs(),
});
const deps = (answers: unknown[]): DmDeps & { calls: ReturnType<typeof fakeStructuring>["calls"] } => {
  const f = fakeStructuring(answers);
  return { directory, store: () => store, signals: () => signals, structuringModel: f.model, calls: f.calls };
};
const buttons = (card: { body: Record<string, unknown> }) =>
  (card.body.blocks as { type: string; elements?: { action_id: string; value: string }[] }[]).find((b) => b.type === "actions")!.elements!;
const signalRows = async () =>
  (await db.query<Record<string, unknown>>("select * from public.signals where source = 'text' order by created_at")).rows;
const labelRows = async () =>
  (await db.query<Record<string, unknown>>("select * from public.labels where subject_table = 'signals' order by created_at")).rows;

async function sendAndConfirm(d: DmDeps, userId: string, note: string) {
  const slack = fakeSlack();
  expect(await handleMessage(d, slack.api, dm(userId, note))).toBe("note_summary_posted");
  const card = slack.calls.at(-1)!;
  const confirm = buttons(card).find((b) => b.action_id === CONFIRM_ACTION)!;
  const tap = fakeSlack();
  expect(await handleClick(d, tap.api, { actionId: CONFIRM_ACTION, value: confirm.value, userId, channelId: `D0${userId}`, messageTs: "1700000000.000200" })).toBe("note_confirmed");
  return { card, tap, signalId: confirm.value };
}

describe("A1 step 1: Marco's note → English summary with Confirm / Correct", () => {
  it("summary as in the demo script, in the DM itself, with both buttons", async () => {
    await makePlanLive(db);
    const slack = fakeSlack();
    expect(await handleMessage(deps([ANSWERS.mueller]), slack.api, dm("U0MARCO", NOTES.mueller))).toBe("note_summary_posted");
    const card = slack.calls.at(-1)!;
    expect(card.body.text).toBe("Garage Müller, Zug: wants 0W-20 hybrid, currently Castrol, delivery late twice. Correct?");
    expect(card.body.thread_ts).toBeUndefined();
    expect(buttons(card).map((b) => b.action_id)).toEqual([CONFIRM_ACTION, CORRECT_ACTION, "signal_gap"]);
    const [row] = await signalRows();
    expect(row).toMatchObject({ status: "pending", outlet_id: "garage-mueller", reported_by: "marco" });
  });

  it("the prompt has the plan first, then outlets and competitors, and the note last (rule 10)", async () => {
    await makePlanLive(db);
    const d = deps([ANSWERS.mueller]);
    await handleMessage(d, fakeSlack().api, dm("U0MARCO", NOTES.mueller));
    const c = d.calls[0]!;
    expect(c.planContext).toMatch(/^Live Territory Plan/);
    expect(c.context.map((x) => x.label)).toEqual(["outlets", "competitors", "known_topics"]);
    expect(c.context[0]!.text).toContain("Garage Kälin (Einsiedeln)");
    expect(c.newInput).toBe(NOTES.mueller);
  });
});

describe("A1 step 2: Confirm stores the signal on the gap", () => {
  it("'Saved.'; account, spec 0W-20, Castrol, request + complaint, gaps spec + coverage, quote, journey ID, Live plan", async () => {
    await makePlanLive(db);
    const { tap } = await sendAndConfirm(deps([ANSWERS.mueller]), "U0MARCO", NOTES.mueller);
    expect(tap.calls[0]).toMatchObject({ op: "chat.update", body: { text: "Saved." } });
    const [s] = await signalRows();
    expect(s).toMatchObject({
      status: "confirmed", outlet_id: "garage-mueller", spec: "0W-20", competitor_id: "castrol",
      original_quote: NOTES.mueller, plan_id: "plan-ch-pcmo", model: "mock/structuring", prompt_version: "structuring/v2",
    });
    expect(String(s!.signal_types)).toMatch(/request.*complaint/);
    expect(String(s!.gaps)).toMatch(/spec.*coverage/);
    expect(String(s!.journey_id)).toMatch(/^J-note-/);
    expect(s!.confirmed_at).not.toBeNull();
    const [l] = await labelRows();
    expect(l).toMatchObject({ kind: "confirm", subject_id: s!.id, who: "marco", model: "mock/structuring", prompt_version: "structuring/v2", plan_id: "plan-ch-pcmo", journey_id: s!.journey_id });
  });

  it("no Live plan: the signal is stored on no plan (stored, never routed)", async () => {
    await sendAndConfirm(deps([ANSWERS.mueller]), "U0MARCO", NOTES.mueller);
    const [s] = await signalRows();
    expect(s).toMatchObject({ status: "confirmed", plan_id: null });
  });

  it("only the sender can confirm, and only once", async () => {
    await makePlanLive(db);
    const d = deps([ANSWERS.mueller]);
    const slack = fakeSlack();
    await handleMessage(d, slack.api, dm("U0MARCO", NOTES.mueller));
    const value = buttons(slack.calls.at(-1)!).find((b) => b.action_id === CONFIRM_ACTION)!.value;
    expect(await handleClick(d, fakeSlack().api, { actionId: CONFIRM_ACTION, value, userId: "U0NICOLAS", channelId: "D0X" })).toBe("note_confirm_refused");
    expect(await handleClick(d, fakeSlack().api, { actionId: CONFIRM_ACTION, value, userId: "U0MARCO", channelId: "D0X" })).toBe("note_confirmed");
    // A repeated Confirm (a retry) changes nothing and posts nothing (C2).
    const again = fakeSlack();
    expect(await handleClick(d, again.api, { actionId: CONFIRM_ACTION, value, userId: "U0MARCO", channelId: "D0X" })).toBe("note_already_confirmed");
    expect(again.calls).toHaveLength(0);
    expect(await labelRows()).toHaveLength(1);
  });

  it("Correct asks what's wrong and keeps the draft pending (the fix itself is A2)", async () => {
    await makePlanLive(db);
    const d = deps([ANSWERS.mueller]);
    const slack = fakeSlack();
    await handleMessage(d, slack.api, dm("U0MARCO", NOTES.mueller));
    const value = buttons(slack.calls.at(-1)!).find((b) => b.action_id === CORRECT_ACTION)!.value;
    const tap = fakeSlack();
    expect(await handleClick(d, tap.api, { actionId: CORRECT_ACTION, value, userId: "U0MARCO", channelId: "D0X" })).toBe("note_correct_asked");
    expect(String(tap.calls[0]!.body.text)).toMatch(/What's wrong\?/);
    expect((await signalRows())[0]).toMatchObject({ status: "pending" });
    expect((await labelRows())[0]).toMatchObject({ kind: "correct", who: "marco", change: { requested: true } });
  });
});

describe("A1 steps 3–4: Auto Keller from Marco, Garage Rossi from Sandra", () => {
  it("two outlets on the spec gap at AutoTeile Mitte after step 3, three after step 4", async () => {
    await makePlanLive(db);
    await sendAndConfirm(deps([ANSWERS.mueller]), "U0MARCO", NOTES.mueller);
    await sendAndConfirm(deps([ANSWERS.keller]), "U0MARCO", NOTES.keller);
    const count = async () =>
      Number((await db.query<{ n: number }>(
        `select count(distinct s.outlet_id)::int as n from public.signals s join public.outlets o on o.id = s.outlet_id
         where s.status = 'confirmed' and 'spec' = any(s.gaps) and o.wholesaler_id = 'autoteile-mitte' and s.source = 'text'`)).rows[0]!.n);
    expect(await count()).toBe(2);
    const { card } = await sendAndConfirm(deps([ANSWERS.rossi]), "U0SANDRA", NOTES.rossi);
    expect(card.body.text).toBe("Garage Rossi, Baar: asks again for 0W-20 hybrid, nothing in our range. Correct?");
    expect(await count()).toBe(3);
  });

  it("Sandra can only name her own wholesaler's outlets", async () => {
    const d = deps([{ ...ANSWERS.rossi, outlet: { name: "Garage Frei", town: "Sursee" } }]);
    const slack = fakeSlack();
    expect(await handleMessage(d, slack.api, dm("U0SANDRA", "Garage Frei wants 0W-20"))).toBe("note_listed");
    expect(d.calls[0]!.context[0]!.text).not.toContain("Garage Frei");
    expect((await signalRows())[0]).toMatchObject({ status: "listed", outlet_id: null, suggested_outlet_id: null });
  });
});

describe("Rule 5: nothing is silently misfiled", () => {
  it("the A8 note (no outlet named) is listed for Nicolas, on no account and no gap", async () => {
    await makePlanLive(db);
    const slack = fakeSlack();
    expect(await handleMessage(deps([ANSWERS.baar]), slack.api, dm("U0MARCO", NOTES.baar))).toBe("note_listed");
    expect(slack.calls.at(-1)!.body.text).toBe("Not matched — listed for Nicolas.");
    const [s] = await signalRows();
    expect(s).toMatchObject({ status: "listed", outlet_id: null, original_quote: NOTES.baar });
    expect(String(s!.gaps)).toBe("{}");
  });

  it("a low-confidence match is listed, keeping the suggestion for one-tap filing later", async () => {
    await handleMessage(deps([{ ...ANSWERS.keller, confidence: 0.4 }]), fakeSlack().api, dm("U0MARCO", NOTES.keller));
    expect((await signalRows())[0]).toMatchObject({ status: "listed", outlet_id: null, suggested_outlet_id: "auto-keller", suggested_gap: "spec" });
  });
});

describe("Who sends notes", () => {
  it("the owner's and the brand's messages are not taken as field notes", async () => {
    const d = deps([ANSWERS.mueller]);
    expect(await handleMessage(d, fakeSlack().api, dm("U0NICOLAS", NOTES.mueller))).toBe("replied");
    expect(await handleMessage(d, fakeSlack().api, dm("U0BRANDX", NOTES.mueller))).toBe("replied");
    expect(d.calls).toHaveLength(0);
  });
  it("a hello is still just a hello", async () => {
    expect(await handleMessage(deps([ANSWERS.mueller]), fakeSlack().api, dm("U0MARCO", "hello"))).toBe("replied");
  });
});
