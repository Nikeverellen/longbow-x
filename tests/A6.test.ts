/**
 * A6 — Reject. Nicolas taps Reject: the action is kept (rejected, with a
 * label) and is not proposed again for this gap unless the pattern grows.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { recount } from "../agents/routing/agent/lib/patterns";
import { proposeSituations, rejectAction } from "../agents/routing/agent/lib/situation";
import { SqlActionStore } from "../lib/db/action-store";
import { patternDb } from "./helpers/pattern-fixtures";

let x: Awaited<ReturnType<typeof patternDb>>;
let actions: SqlActionStore;
beforeEach(async () => {
  x = await patternDb();
  actions = new SqlActionStore((sql, p) => x.db.query(sql, p) as never);
}, 60_000);

describe("A6: a rejected action stays rejected unless the pattern grows", () => {
  it("proposed once; rejected; not proposed again at the same count; proposed again when a new outlet joins", async () => {
    const w1 = await recount(x.store);
    const first = await proposeSituations(actions, w1); // the seeded 5 Grossist Ost outlets on spec
    expect(first).toHaveLength(1);
    const c = w1.counts.find((y) => y.goesUp)!;
    expect((await rejectAction(actions, first[0]!.action.id, "nicolas", c.outletCount)).ok).toBe(true);

    expect(await proposeSituations(actions, await recount(x.store))).toHaveLength(0);
    // Same outlet again: no growth in distinct outlets.
    await x.add("grossist_ost_am", "garage-frei", "0w20-hybrid", ["spec"]);
    expect(await proposeSituations(actions, await recount(x.store))).toHaveLength(0);
    // A new outlet: the pattern grew, so it's proposed again.
    await x.add("marco", "garage-mueller", "0w20-hybrid", ["spec"]);
    expect(await proposeSituations(actions, await recount(x.store))).toHaveLength(1);

    const rows = (await x.db.query<{ status: string }>("select status from public.actions order by created_at")).rows;
    expect(rows.map((r) => r.status)).toEqual(["rejected", "proposed"]);
    const label = (await x.db.query<Record<string, unknown>>("select * from public.labels where kind = 'reject'")).rows[0]!;
    expect(label).toMatchObject({ who: "nicolas", subject_table: "actions" });
    expect((label.original_output as { outlet_count: number }).outlet_count).toBe(5);
  });

  it("only the owner can reject", async () => {
    const [p] = await proposeSituations(actions, await recount(x.store));
    expect(await rejectAction(actions, p!.action.id, "marco", 5)).toEqual({ ok: false, reason: "not_owner" });
  });
});
