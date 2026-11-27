// VX-02 done-when (1) and (2): the tables exist and the seed is test brief §3.
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asServer, freshDb } from "./harness";

let db: PGlite;
beforeAll(async () => { db = await freshDb(); });
const q = async <T = any>(sql: string) => (await db.query<T>(sql)).rows;

describe("VX-02 schema and seed", () => {
  it("has every table the demo needs, all with RLS on", async () => {
    const rows = await q<{ relname: string; relrowsecurity: boolean }>(`
      select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind = 'r' order by 1`);
    const names = rows.map((r) => r.relname);
    for (const t of ["market_facts", "plans", "wholesalers", "outlets", "signals", "patterns", "actions",
      "action_library", "plays", "standing_rule", "labels", "traces", "brand_only_facts", "competitors", "personas"]) {
      expect(names).toContain(t);
    }
    expect(rows.filter((r) => !r.relrowsecurity)).toEqual([]);
  });

  it("seeds an Open plan: target 18%, gap split 20/30/50, region central Switzerland", async () => {
    const [p] = await q(`select * from public.plans`);
    expect(p.status).toBe("open");
    expect(Number(p.target_capture)).toBe(0.18);
    expect([p.gap_split_coverage, p.gap_split_share, p.gap_split_spec].map(Number)).toEqual([0.2, 0.3, 0.5]);
    expect(p.region_label).toBe("central Switzerland");
  });

  it("every market fact has a source label, and the volumes add up to the 20/30/50 split", async () => {
    const facts = await q(`select key, value, source_label from public.market_facts`);
    expect(facts.every((f: any) => f.source_label?.length > 0)).toBe(true);
    const v = (k: string) => Number(facts.find((f: any) => f.key === k).value);
    const open = v("market_volume_l") - v("captured_volume_l");
    expect(v("unreached_volume_l") / open).toBeCloseTo(0.2);
    expect(v("competitor_held_volume_l") / open).toBeCloseTo(0.3);
    expect(v("unservable_spec_volume_l") / open).toBeCloseTo(0.5);
  });

  it("seeds both wholesalers, 6 outlets each, 2 competitors", async () => {
    const rows = await q(`select w.name, count(o.id)::int n from public.wholesalers w
      join public.outlets o on o.wholesaler_id = w.id group by w.name order by 1`);
    expect(rows).toEqual([{ name: "AutoTeile Mitte AG", n: 6 }, { name: "Grossist Ost AG", n: 6 }]);
    expect((await q(`select name from public.competitors order by 1`)).map((r: any) => r.name)).toEqual(["Castrol", "Total"]);
  });

  it("seeds the confirmed Grossist Ost signals, dated this week", async () => {
    const rows = await q(`select o.name, s.topic, s.gaps::text gaps, s.status,
        s.heard_at >= date_trunc('week', now()) and s.heard_at <= now() this_week
      from public.signals s join public.outlets o on o.id = s.outlet_id order by o.name`);
    const hybrid = rows.filter((r: any) => r.topic === "0w20-hybrid").map((r: any) => r.name).sort();
    expect(hybrid).toEqual(["Auto Brunner", "Auto Huber", "Garage Frei", "Garage Steiner", "Garage Weber"]);
    expect(rows.filter((r: any) => r.topic === "total-promotion").map((r: any) => r.name)).toEqual(["Garage Kälin"]);
    expect(rows.every((r: any) => r.status === "confirmed" && r.this_week)).toBe(true);
  });

  it("seeds the action library and plays P-01..P-03 with gap, trigger, talk track, tier and record", async () => {
    const [al] = await q(`select gap, evidence_tier from public.action_library`);
    expect(al).toEqual({ gap: "spec", evidence_tier: "generic" });
    const plays = await q(`select id, gap, evidence_tier, record_uses, record_kept, trigger, talk_track from public.plays order by id`);
    expect(plays.map((p: any) => [p.id, p.gap, p.evidence_tier, p.record_uses, p.record_kept])).toEqual([
      ["P-01", "spec", "generic", 0, 0],
      ["P-02", "share", "theirs", 3, 2],
      ["P-03", "coverage", "generic", 0, 0],
    ]);
    expect(plays.every((p: any) => p.trigger && p.talk_track)).toBe(true);
  });

  it("seeds one brand-only fact, and standing rules, patterns, actions, labels, traces start empty", async () => {
    expect((await q(`select key from public.brand_only_facts`)).map((r: any) => r.key)).toEqual(["net_price_to_distributor"]);
    for (const t of ["standing_rule", "patterns", "actions", "labels", "traces", "play_uses"]) {
      expect((await q(`select count(*)::int n from public.${t}`))[0].n).toBe(0);
    }
  });

  it("refuses a listed note on an account or gap, and keeps listed notes out of patterns (rule 5, A8)", async () => {
    await expect(asServer(db, `insert into public.signals (territory_id, outlet_id, reported_by, source, status, original_quote)
      values ('ch-pcmo-iw', 'garage-rossi', 'marco', 'text', 'listed', 'x')`)).rejects.toThrow();
    await expect(asServer(db, `
      with s as (insert into public.signals (territory_id, reported_by, source, status, original_quote)
                 values ('ch-pcmo-iw', 'marco', 'text', 'listed', 'new garage in Baar') returning id),
           p as (insert into public.patterns (territory_id, scope_level, topic, outlet_count, window_start, window_end)
                 values ('ch-pcmo-iw', 'territory', 'oil-consumption', 1, now() - interval '4 weeks', now()) returning id)
      insert into public.pattern_signals select p.id, s.id from p, s`)).rejects.toThrow(/confirmed, filed/);
  });

  it("labels are append-only, even for the server (rule 9)", async () => {
    await asServer(db, `insert into public.labels (kind, subject_table, subject_id, original_output, who, journey_id)
      values ('reject', 'actions', 'x', '{"title":"t"}', 'nicolas', 'j-1')`);
    await expect(asServer(db, `delete from public.labels`)).rejects.toThrow(/append-only/);
    await expect(asServer(db, `update public.labels set change = '{}'`)).rejects.toThrow(/append-only/);
  });

  it("allows only one Live plan per territory, and only with an approval", async () => {
    await expect(asServer(db, `update public.plans set status = 'live'`)).rejects.toThrow();
  });
});
