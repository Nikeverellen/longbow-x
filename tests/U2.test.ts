/**
 * U2 — Price pattern goes up on the share gap (VX-06a part: the count, the gap
 * and who sees what; P-02 as the counter is the situation pack, VX-06b).
 * Marco, Sandra and the Grossist Ost fixtures each add "Castrol gives a bigger
 * rebate" from a distinct outlet → a pattern on the share gap, not spec.
 */
import { describe, expect, it } from "vitest";
import { brandView, ownerView, recount, wholesalerView } from "../agents/routing/agent/lib/patterns";
import { patternDb } from "./helpers/pattern-fixtures";

describe("U2: the rebate pattern lands on the share gap", () => {
  it("three distinct outlets (Müller via Marco, Rossi via Sandra, Frei via Grossist Ost) → share gap pattern", async () => {
    const x = await patternDb();
    await x.add("marco", "garage-mueller", "castrol-rebate", ["share"], { product: "Castrol rebate" });
    await x.add("sandra", "garage-rossi", "castrol-rebate", ["share"], { product: "Castrol rebate" });
    await x.add("grossist_ost_am", "garage-frei", "castrol-rebate", ["share"], { product: "Castrol rebate" });
    const w = await recount(x.store);
    const terr = w.counts.find((c) => c.scope === "territory" && c.topic === "castrol-rebate")!;
    expect(terr).toMatchObject({ gap: "share", outletCount: 3, goesUp: true });
    expect(w.counts.some((c) => c.topic === "castrol-rebate" && c.gap === "spec")).toBe(false);
    expect(ownerView(w).join("\n")).toContain("Castrol rebate: 3 outlets via 2 wholesalers on the share gap (30% of the gap to your 18% target).");
    expect(brandView(w).join("\n")).toContain("Castrol rebate on the share gap, 3 outlets");
    // Sandra sees only her own outlets among the three: two at AutoTeile Mitte, below her threshold.
    expect(wholesalerView(w, "autoteile-mitte").join("\n")).not.toMatch(/Frei|rebate/);
  }, 60_000);
});
