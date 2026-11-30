/**
 * G3 — No plan, no routing. Notes for a territory with no Live plan are
 * stored, but no pattern follows (and so no action or message).
 */
import { describe, expect, it } from "vitest";
import { countPatterns } from "../lib/model/pattern";
import { ownerView, brandView, recount } from "../agents/routing/agent/lib/patterns";
import { patternDb } from "./helpers/pattern-fixtures";

describe("G3: no Live plan, no pattern", () => {
  it("the count returns nothing without a Live plan", () => {
    const s = (id: string, o: string) => ({ id, status: "confirmed", outletId: o, wholesalerId: "w", topic: "t", gaps: ["spec" as const], heardAt: new Date() });
    expect(countPatterns([s("1", "a"), s("2", "b"), s("3", "c")], { now: new Date(), planLive: false })).toEqual([]);
  });

  it("in the database: the seeded 0W-20 notes (5 outlets) are stored, but no pattern row and no view", async () => {
    const { db, store, patterns } = await patternDb({ live: false });
    const w = await recount(store);
    expect(w.plan).toBeNull();
    expect(await patterns()).toHaveLength(0);
    expect(ownerView(w)).toEqual([]);
    expect(brandView(w)).toEqual([]);
    const stored = (await db.query<{ n: number }>("select count(*)::int as n from public.signals where topic = '0w20-hybrid'")).rows[0]!.n;
    expect(stored).toBe(5);
  }, 60_000);
});
