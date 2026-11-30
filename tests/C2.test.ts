/**
 * C2 — Kill the worker between step 6 and step 7, resume (VX-10). The resumed
 * run re-delivers the same Slack events and taps. Nothing happens twice: no
 * second model call, no second signal, action, pack, approval or message.
 * One Slack message = one journey ID (`J-note-<channel>-<ts>`), and every
 * state change is conditional.
 */
import { describe, expect, it } from "vitest";
import { handleClick, handleMessage, slackJourney, type DmMessage } from "../agents/intake/agent/lib/dm";
import { CONFIRM_ACTION } from "../agents/intake/agent/lib/notes";
import { APPROVE_ACTION_ID } from "../agents/routing/agent/lib/situation";
import { SqlPatternStore } from "../lib/db/pattern-store";
import { SqlActionStore } from "../lib/db/action-store";
import { makePlanLive } from "./db/harness";
import { GOOD_DRAFT, fakeModel, fakeSlack } from "./helpers/planner-fixtures";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";
import { actionsOf, noteWorld } from "./helpers/dm-harness";
import { readerFor } from "./helpers/session-fixtures";

const msg = (userId: string, text: string, ts: string): DmMessage => ({ userId, isBot: false, isEdit: false, channelType: "im", text, channelId: `D0${userId}`, ts });

describe("C2: a resumed run does nothing twice", () => {
  it("steps 1–7, then the same events and taps again: one of everything", async () => {
    const w = await noteWorld();
    await makePlanLive(w.db);
    const q = (sql: string, p?: unknown[]) => w.db.query(sql, p) as never;
    const d = w.deps([ANSWERS.mueller, ANSWERS.keller, ANSWERS.rossi], { patterns: () => new SqlPatternStore(q), actions: () => new SqlActionStore(q), personaReader: readerFor(w.db) });
    const events = [msg("U0MARCO", NOTES.mueller, "1.000001"), msg("U0MARCO", NOTES.keller, "1.000002"), msg("U0SANDRA", NOTES.rossi, "1.000003")];

    const run = async () => {
      const calls: { body: Record<string, unknown> }[] = [];
      for (const e of events) {
        const s = fakeSlack();
        await handleMessage(d, s.api, e);
        calls.push(...s.calls);
        const sig = await w.signals.findByJourney(slackJourney("note", e));
        const tap = fakeSlack();
        await handleClick(d, tap.api, { actionId: CONFIRM_ACTION, value: sig!, userId: e.userId!, channelId: e.channelId });
        calls.push(...tap.calls);
      }
      const [a] = (await w.db.query<{ id: string }>("select id from public.actions order by created_at limit 1")).rows;
      const tap = fakeSlack();
      await handleClick(d, tap.api, { actionId: APPROVE_ACTION_ID, value: a!.id, userId: "U0NICOLAS", channelId: "D0N" });
      calls.push(...tap.calls);
      return calls;
    };

    const first = await run();
    const modelCalls = d.calls.length;
    expect(modelCalls).toBe(3);
    expect(first.filter((c) => String(c.body.text).startsWith("Situation pack") || String(c.body.text).startsWith("Update: Situation pack")).length).toBeGreaterThan(0);

    // "Kill" and resume: the same three Slack events and the same taps arrive again.
    const second = await run();
    expect(d.calls.length).toBe(modelCalls); // no second model call
    const count = async (sql: string) => Number((await w.db.query<{ n: number }>(sql)).rows[0]!.n);
    expect(await count("select count(*)::int as n from public.signals where source = 'text'")).toBe(3);
    expect(await count("select count(*)::int as n from public.actions")).toBe(1);
    expect(await count("select count(*)::int as n from public.actions where status = 'approved'")).toBe(1);
    expect(await count("select count(*)::int as n from public.labels where kind = 'approve' and subject_table = 'actions'")).toBe(1);
    expect(await count("select count(*)::int as n from public.labels where kind = 'confirm'")).toBe(3);
    // The resumed run posts no summary card, no pack and no "Saved." again.
    expect(second.map((c) => String(c.body.text))).toEqual([]);
  }, 120_000);

  it("a retried 'build plan' builds no second draft and makes no second model call", async () => {
    const w = await noteWorld();
    const planner = fakeModel([GOOD_DRAFT, GOOD_DRAFT]);
    const d = w.deps([], { model: planner.model });
    const e = msg("U0NICOLAS", "build plan", "2.000001");
    expect(await handleMessage(d, fakeSlack().api, e)).toBe("draft_posted");
    const again = fakeSlack();
    expect(await handleMessage(d, again.api, e)).toBe("duplicate_ignored");
    expect(planner.calls).toHaveLength(1);
    expect(again.calls).toHaveLength(0);
  }, 60_000);

  it("the same note sent again as a new Slack message is a new note (only retries are dropped)", async () => {
    const w = await noteWorld();
    const d = w.deps([ANSWERS.mueller, ANSWERS.mueller]);
    expect(await handleMessage(d, fakeSlack().api, msg("U0MARCO", NOTES.mueller, "3.000001"))).toBe("note_summary_posted");
    expect(await handleMessage(d, fakeSlack().api, msg("U0MARCO", NOTES.mueller, "3.000002"))).toBe("note_summary_posted");
    expect(await w.signalRows()).toHaveLength(2);
  }, 60_000);
});
