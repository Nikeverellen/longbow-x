/**
 * A4 — Below threshold. With 2 outlets, nothing goes up and no pattern is
 * stored (quiet rule). Also the 4-week window: an old note doesn't count.
 * (Nicolas getting no message is checked again when the situation pack
 * arrives in VX-06b.)
 */
import { describe, expect, it } from "vitest";
import { countPatterns } from "../lib/model/pattern";
import { ownerView, recount } from "../agents/routing/agent/lib/patterns";
import { patternDb } from "./helpers/pattern-fixtures";

describe("A4: below the threshold stays quiet", () => {
  it("two outlets: no pattern, nothing in the owner's view", async () => {
    const { add, store, patterns } = await patternDb();
    await add("marco", "garage-mueller", "castrol-rebate", ["share"]);
    await add("marco", "auto-keller", "castrol-rebate", ["share"]);
    const w = await recount(store);
    expect((await patterns()).filter((p) => p.topic === "castrol-rebate")).toHaveLength(0);
    expect(ownerView(w).join("\n")).not.toMatch(/castrol/i);
  }, 60_000);

  it("a note older than 4 weeks doesn't count", () => {
    const now = new Date("2026-11-30T12:00:00Z");
    const s = (id: string, outletId: string, day: string) => ({ id, status: "confirmed", outletId, wholesalerId: "w", topic: "t", gaps: ["spec" as const], heardAt: new Date(day) });
    const c = countPatterns([s("1", "a", "2026-11-29"), s("2", "b", "2026-11-28"), s("3", "c", "2026-10-15")], { now, planLive: true });
    expect(c.find((x) => x.scope === "territory")!.outletCount).toBe(2);
  });
});
