// B4 (database half): Sandra never sees anything from Grossist Ost, not its
// outlets, not its counts, not that it exists in this plan.
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asPersona, asServer, freshDb, makePlanLive } from "./harness";

let db: PGlite;
beforeAll(async () => {
  db = await freshDb();
  await makePlanLive(db);
  // Demo steps 1–5 as rows: Marco on Müller and Keller, Sandra on Rossi, then the patterns.
  await asServer(db, `
    insert into public.signals (territory_id, plan_id, outlet_id, reported_by, source, status, topic, spec, signal_types, gaps, original_quote, confirmed_at) values
      ('ch-pcmo-iw', 'plan-ch-pcmo', 'garage-mueller', 'marco',  'voice', 'confirmed', '0w20-hybrid', '0W-20', '{request}', '{spec,coverage}', 'Garage Müller in Zug, they want 0W-20 for hybrids', now()),
      ('ch-pcmo-iw', 'plan-ch-pcmo', 'auto-keller',    'marco',  'voice', 'confirmed', '0w20-hybrid', '0W-20', '{request}', '{spec}', 'Auto Keller wants 0W-20 hybrid', now()),
      ('ch-pcmo-iw', 'plan-ch-pcmo', 'garage-rossi',   'sandra', 'text',  'confirmed', '0w20-hybrid', '0W-20', '{request}', '{spec}', 'Garage Rossi is asking again for 0W-20 hybrid', now());
    insert into public.patterns (plan_id, territory_id, scope_level, wholesaler_id, topic, gap, outlet_count, window_start, window_end) values
      ('plan-ch-pcmo', 'ch-pcmo-iw', 'wholesaler', 'autoteile-mitte', '0w20-hybrid', 'spec', 3, now() - interval '4 weeks', now()),
      ('plan-ch-pcmo', 'ch-pcmo-iw', 'wholesaler', 'grossist-ost',    '0w20-hybrid', 'spec', 5, now() - interval '4 weeks', now()),
      ('plan-ch-pcmo', 'ch-pcmo-iw', 'territory',  null,              '0w20-hybrid', 'spec', 8, now() - interval '4 weeks', now());
    insert into public.actions (plan_id, gap, title, status, wholesaler_id, leading_indicator, baseline, outcome_metric, decided_by, decided_at) values
      ('plan-ch-pcmo', 'spec', 'List interim 0W-20', 'approved', 'autoteile-mitte', 'weekly 0W-20 requests', 8, 'outlets carrying the line vs control', 'nicolas', now()),
      ('plan-ch-pcmo', 'spec', 'List interim 0W-20', 'approved', 'grossist-ost',    'weekly 0W-20 requests', 8, 'outlets carrying the line vs control', 'nicolas', now());
  `);
});

const dump = async (sql: string) => JSON.stringify(await asPersona(db, "sandra", sql));

describe("B4 wholesaler to wholesaler", () => {
  it("Sandra's outlets are her six only", async () => {
    const rows = await asPersona<any>(db, "sandra", "select wholesaler_id from public.outlets");
    expect(rows.length).toBe(6);
    expect(new Set(rows.map((r) => r.wholesaler_id))).toEqual(new Set(["autoteile-mitte"]));
  });

  it("U1 (a): Sandra's 0W-20 signals are Müller, Keller, Rossi and nothing from Grossist Ost", async () => {
    const rows = await asPersona<any>(db, "sandra", "select outlet_id from public.signals order by outlet_id");
    expect(rows.map((r) => r.outlet_id)).toEqual(["auto-keller", "garage-mueller", "garage-rossi"]);
  });

  it("Sandra sees only her own wholesaler-level pattern (3), not Grossist Ost's (5) or the territory's (8)", async () => {
    const rows = await asPersona<any>(db, "sandra", "select scope_level, outlet_count from public.patterns");
    expect(rows).toEqual([{ scope_level: "wholesaler", outlet_count: 3 }]);
  });

  it("no table Sandra can read mentions Grossist Ost or its outlets", async () => {
    const tables = ["territories", "wholesalers", "personas", "outlets", "competitors", "market_facts", "plans", "signals",
      "patterns", "pattern_signals", "action_library", "plays", "play_uses", "actions", "standing_rule", "labels", "traces"];
    for (const t of tables) {
      const text = await dump(`select * from public.${t}`);
      for (const needle of ["grossist", "Grossist", "Frei", "Brunner", "Weber", "Steiner", "Rotkreuz", "Kälin", "kaelin"]) {
        expect(text, `${t} leaks ${needle}`).not.toContain(needle);
      }
    }
  });

  it("Sandra sees no plan and no market facts (they would size the other wholesaler)", async () => {
    expect(await asPersona(db, "sandra", "select * from public.plans")).toEqual([]);
    expect(await asPersona(db, "sandra", "select * from public.market_facts")).toEqual([]);
  });

  it("the owner sees both wholesalers: 8 outlets via 2 wholesalers on the spec gap", async () => {
    const [r] = await asPersona<any>(db, "nicolas", `
      select count(distinct s.outlet_id)::int outlets, count(distinct o.wholesaler_id)::int wholesalers
      from public.signals s join public.outlets o on o.id = s.outlet_id
      where s.topic = '0w20-hybrid' and 'spec' = any(s.gaps)`);
    expect(r).toEqual({ outlets: 8, wholesalers: 2 });
  });

  it("B3: Brand X reads none of Sandra's outlets", async () => {
    expect(await asPersona(db, "brand_x", "select * from public.outlets")).toEqual([]);
  });
});
