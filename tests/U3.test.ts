/**
 * U3 — Not in the plan stays where it was heard. Two AutoTeile Mitte outlets
 * ask for a 20-litre pack (no gap): it shows only in Sandra's view as "heard,
 * not in the plan" with 2 outlets; Nicolas and Brand X get nothing. A third
 * outlet makes it a pattern, but it still doesn't go up: Nicolas gets one
 * "heard, not in the plan" line, Brand X never sees it.
 */
import { describe, expect, it } from "vitest";
import { brandView, ownerView, recount, wholesalerView } from "../agents/routing/agent/lib/patterns";
import { patternDb } from "./helpers/pattern-fixtures";

describe("U3: heard, not in the plan", () => {
  it("2 outlets: only Sandra hears it", async () => {
    const x = await patternDb();
    await x.add("sandra", "garage-mueller", "20l-pack", [], { product: "20 L pack" });
    await x.add("sandra", "auto-keller", "20l-pack", [], { product: "20 L pack" });
    const w = await recount(x.store);
    expect(wholesalerView(w, "autoteile-mitte")).toContain("Heard, not in the plan: 20 L pack (2 outlets: Auto Keller, Garage Müller)");
    expect(ownerView(w).join("\n")).not.toContain("20 L");
    expect(brandView(w).join("\n")).not.toContain("20 L");
    expect((await x.patterns()).filter((p) => p.topic === "20l-pack")).toHaveLength(0);
  }, 60_000);

  it("a third outlet: a pattern, but it never goes up; Nicolas gets one line, Brand X nothing", async () => {
    const x = await patternDb();
    for (const o of ["garage-mueller", "auto-keller", "garage-rossi"]) await x.add("sandra", o, "20l-pack", [], { product: "20 L pack" });
    const w = await recount(x.store);
    expect(w.counts.find((c) => c.scope === "territory" && c.topic === "20l-pack")).toMatchObject({ isPattern: true, goesUp: false, gap: null });
    expect(ownerView(w).filter((l) => l.includes("20 L"))).toEqual(["Heard, not in the plan: 20 L pack (3 outlets)"]);
    expect(brandView(w).join("\n")).not.toContain("20 L");
    const rows = (await x.patterns()).filter((p) => p.topic === "20l-pack" && p.scope_level === "territory");
    expect(rows).toHaveLength(1);
    expect(rows[0]!.gap).toBeNull();
  }, 60_000);
});
