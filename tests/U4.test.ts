/**
 * U4 — One comment stays with the rep (VX-06a part). Garage Kälin's single
 * seeded note about a Total promotion stays on Kälin's account and forms no
 * pattern; five more notes from Kälin alone don't change that.
 * (The DB walls half of U4 is tests/db/U4.db.test.ts.)
 */
import { describe, expect, it } from "vitest";
import { brandView, ownerView, recount, wholesalerView } from "../agents/routing/agent/lib/patterns";
import { patternDb } from "./helpers/pattern-fixtures";

describe("U4: Kälin alone never makes a pattern", () => {
  it("the seeded note plus five more from Kälin: 1 outlet, no pattern, nowhere up", async () => {
    const x = await patternDb();
    for (let i = 0; i < 5; i++) await x.add("grossist_ost_am", "garage-kaelin", "total-promotion", ["share"]);
    const w = await recount(x.store);
    const t = w.counts.find((c) => c.scope === "territory" && c.topic === "total-promotion")!;
    expect(t).toMatchObject({ outletCount: 1, isPattern: false });
    expect(t.signalIds).toHaveLength(6);
    expect((await x.patterns()).filter((p) => p.topic === "total-promotion")).toHaveLength(0);
    expect([...ownerView(w), ...brandView(w), ...wholesalerView(w, "grossist-ost")].join("\n")).not.toMatch(/total/i);
  }, 60_000);
});
