// B2 (database half) and the brand floor: Brand X gets the count and region only,
// and nothing below 3 distinct outlets or without a Live plan.
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asPersona, asServer, freshDb, makePlanLive } from "./harness";

let db: PGlite;
beforeAll(async () => { db = await freshDb(); });

const CHANNEL_TABLES = ["territories", "wholesalers", "outlets", "competitors", "market_facts", "plans", "signals",
  "patterns", "pattern_signals", "action_library", "plays", "play_uses", "actions", "standing_rule", "labels", "traces"];

describe("B2 brand sees totals only", () => {
  it("Brand X reads no row of any channel table", async () => {
    for (const t of CHANNEL_TABLES) {
      expect(await asPersona(db, "brand_x", `select * from public.${t}`), t).toEqual([]);
    }
  });

  it("no plan Live: no totals at all", async () => {
    expect(await asPersona(db, "brand_x", "select * from public.brand_signal_totals()")).toEqual([]);
  });

  describe("with the plan Live", () => {
    beforeAll(async () => { await makePlanLive(db); });

    it("0W-20 hybrid: count and region, no names", async () => {
      const rows = await asPersona<any>(db, "brand_x", "select * from public.brand_signal_totals(p_spec => '0W-20')");
      expect(rows).toEqual([{ region_label: "central Switzerland", segment: "PCMO", topic: "0w20-hybrid", spec: "0W-20", outlet_count: 5 }]);
      const text = JSON.stringify(rows);
      for (const name of ["Frei", "Brunner", "Weber", "Steiner", "Huber", "Grossist", "AutoTeile"]) expect(text).not.toContain(name);
    });

    it("below the floor (Kälin's single Total note): nothing", async () => {
      expect(await asPersona(db, "brand_x", "select * from public.brand_signal_totals(p_topic => 'total-promotion')")).toEqual([]);
    });

    it("exactly at the floor shows, one below does not; repeats from one outlet don't count", async () => {
      const ins = (outlet: string) => `insert into public.signals (territory_id, plan_id, outlet_id, reported_by, source, status,
        topic, competitor_id, signal_types, gaps, original_quote, confirmed_at)
        values ('ch-pcmo-iw', 'plan-ch-pcmo', '${outlet}', 'marco', 'text', 'confirmed', 'castrol-rebate', 'castrol',
        '{price}', '{share}', 'Castrol gives a bigger rebate', now());`;
      await asServer(db, ins("garage-mueller") + ins("garage-mueller") + ins("garage-mueller") + ins("auto-keller"));
      const call = "select outlet_count from public.brand_signal_totals(p_topic => 'castrol-rebate')";
      expect(await asPersona(db, "brand_x", call)).toEqual([]);
      await asServer(db, ins("garage-frei"));
      expect(await asPersona(db, "brand_x", call)).toEqual([{ outlet_count: 3 }]);
    });

    it("a pattern that is not on a gap never reaches the brand (U3)", async () => {
      await asServer(db, `insert into public.patterns (plan_id, territory_id, scope_level, topic, gap, outlet_count, window_start, window_end)
        values ('plan-ch-pcmo', 'ch-pcmo-iw', 'territory', '20l-pack', null, 3, now() - interval '4 weeks', now()),
               ('plan-ch-pcmo', 'ch-pcmo-iw', 'territory', '0w20-hybrid', 'spec', 8, now() - interval '4 weeks', now()),
               ('plan-ch-pcmo', 'ch-pcmo-iw', 'territory', 'x-small', 'share', 2, now() - interval '4 weeks', now())`);
      const rows = await asPersona<any>(db, "brand_x", "select topic, gap, outlet_count from public.brand_pattern_totals()");
      expect(rows).toEqual([{ topic: "0w20-hybrid", gap: "spec", outlet_count: 8 }]);
    });

    it("a wholesaler is refused territory totals (they would reveal the other wholesaler)", async () => {
      await expect(asPersona(db, "sandra", "select * from public.brand_signal_totals()")).rejects.toThrow(/not available/);
      await expect(asPersona(db, "sandra", "select * from public.brand_pattern_totals()")).rejects.toThrow(/not available/);
    });
  });
});
