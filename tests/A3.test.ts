/**
 * A3 — Duplicate outlet. A second note from Garage Müller does not count
 * towards the pattern: distinct outlets only (VX-06a, lib/model/pattern).
 */
import { describe, expect, it } from "vitest";
import { countPatterns, type CountableSignal } from "../lib/model/pattern";
import { recount } from "../agents/routing/agent/lib/patterns";
import { patternDb } from "./helpers/pattern-fixtures";

const now = new Date("2026-11-30T12:00:00Z");
const sig = (id: string, outletId: string, extra: Partial<CountableSignal> = {}): CountableSignal => ({
  id, status: "confirmed", outletId, wholesalerId: "autoteile-mitte", topic: "0w20-hybrid", gaps: ["spec"], heardAt: new Date("2026-11-29T12:00:00Z"), ...extra,
});

describe("A3: distinct outlets only", () => {
  it("Müller twice + Keller = 2 outlets, not 3: no pattern", () => {
    const c = countPatterns([sig("1", "garage-mueller"), sig("2", "garage-mueller"), sig("3", "auto-keller")], { now, planLive: true });
    const t = c.find((x) => x.scope === "territory")!;
    expect(t).toMatchObject({ outletCount: 2, isPattern: false, goesUp: false });
    expect(t.signalIds).toHaveLength(3);
  });

  it("a third distinct outlet makes it a pattern", () => {
    const c = countPatterns([sig("1", "garage-mueller"), sig("2", "garage-mueller"), sig("3", "auto-keller"), sig("4", "garage-rossi")], { now, planLive: true });
    expect(c.find((x) => x.scope === "territory")).toMatchObject({ outletCount: 3, isPattern: true, goesUp: true, gap: "spec" });
  });

  it("in the database: five Müller notes and one Keller note leave no AutoTeile Mitte pattern", async () => {
    const { add, store, patterns } = await patternDb();
    for (let i = 0; i < 5; i++) await add("marco", "garage-mueller", "castrol-rebate", ["share"]);
    await add("marco", "auto-keller", "castrol-rebate", ["share"]);
    await recount(store);
    expect((await patterns()).filter((p) => p.topic === "castrol-rebate")).toHaveLength(0);
  }, 60_000);
});
