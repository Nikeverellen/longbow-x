/**
 * U1 — Product request goes up, grouped per level (VX-06a: the counts and the
 * per-level texts; the situation pack and the brand alert are VX-06b / VX-07).
 * After demo steps 1–4 (Müller, Keller, Rossi at AutoTeile Mitte) plus the five
 * seeded Grossist Ost notes:
 *   (a) Sandra sees her 3 outlets by name and nothing from Grossist Ost
 *   (b) Nicolas sees 8 outlets via 2 wholesalers on the spec gap, the gap's
 *       share and the target, and each wholesaler's part
 *   (c) Brand X sees central Switzerland, no outlet or wholesaler name, no count of wholesalers
 *   (d) every count equals the database
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { brandView, ownerView, recount, wholesalerView, type World } from "../agents/routing/agent/lib/patterns";
import { patternDb } from "./helpers/pattern-fixtures";

let db: PGlite;
let w: World;
const GROSSIST_OST = ["Garage Frei", "Auto Brunner", "Garage Weber", "Garage Steiner", "Auto Huber", "Grossist Ost"];

beforeAll(async () => {
  const x = await patternDb();
  db = x.db;
  for (const o of ["garage-mueller", "auto-keller"]) await x.add("marco", o, "0w20-hybrid", ["spec"], { product: "0W-20 hybrid" });
  await x.add("sandra", "garage-rossi", "0w20-hybrid", ["spec"], { product: "0W-20 hybrid" });
  w = await recount(x.store);
}, 60_000);

describe("U1: grouped one level wider at each tier", () => {
  it("(a) Sandra: her 3 outlets by name, nothing from Grossist Ost", () => {
    const text = wholesalerView(w, "autoteile-mitte").join("\n");
    expect(text).toBe("3 of my outlets on the spec gap, 0W-20 hybrid: Auto Keller, Garage Müller, Garage Rossi");
    for (const name of GROSSIST_OST) expect(text).not.toContain(name);
  });

  it("(b) Nicolas: 8 outlets via 2 wholesalers on the spec gap, 50% of the gap to the 18% target, each wholesaler's part", () => {
    const text = ownerView(w).join("\n");
    expect(text).toContain("0W-20 hybrid: 8 outlets via 2 wholesalers on the spec gap (50% of the gap to your 18% target).");
    expect(text).toContain("AutoTeile Mitte AG 3 · Grossist Ost AG 5");
    expect(text).not.toMatch(/Garage|Auto (Keller|Brunner|Huber)/);
  });

  it("(c) Brand X: central Switzerland, the total only", () => {
    const text = brandView(w).join("\n");
    expect(text).toBe("Central Switzerland × PCMO: 0W-20 hybrid on the spec gap, 8 outlets");
    for (const name of [...GROSSIST_OST, "AutoTeile", "Müller", "Keller", "Rossi", "wholesaler"]) expect(text).not.toContain(name);
  });

  it("(d) every count equals the database", async () => {
    const terr = (await db.query<{ outlet_count: number; n: number }>(
      `select p.outlet_count, (select count(distinct s.outlet_id)::int from public.pattern_signals ps join public.signals s on s.id = ps.signal_id where ps.pattern_id = p.id) as n
       from public.patterns p where p.scope_level = 'territory' and p.topic = '0w20-hybrid' and p.gap = 'spec' and p.status = 'open'`)).rows;
    expect(terr).toEqual([{ outlet_count: 8, n: 8 }]);
    const per = (await db.query<{ wholesaler_id: string; outlet_count: number }>(
      "select wholesaler_id, outlet_count from public.patterns where scope_level = 'wholesaler' and topic = '0w20-hybrid' and status = 'open' order by wholesaler_id")).rows;
    expect(per).toEqual([{ wholesaler_id: "autoteile-mitte", outlet_count: 3 }, { wholesaler_id: "grossist-ost", outlet_count: 5 }]);
  });
});
