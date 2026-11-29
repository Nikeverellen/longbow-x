/**
 * G2 — Plan from code numbers (numbers half, VX-04).
 *
 * On the real seed file (loaded into an in-process Postgres), lib/model gives
 * the plan's figures: gap split 20 / 30 / 50, target 18%, and every number
 * carries its source. The stored plan row's split equals what code computes.
 * The text half (the planner words only these numbers) is VX-11.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDb } from "./db/harness";
import { computePlanNumbers, roundTo, type MarketFact, type PlanNumbers } from "../lib/model";

let db: PGlite;
let facts: MarketFact[];
let plan: { target_capture: string; gap_split_coverage: string; gap_split_share: string; gap_split_spec: string };
let n: PlanNumbers;

beforeAll(async () => {
  db = await freshDb();
  facts = (await db.query<MarketFact>("select id, key, value::float8 as value, unit, wholesaler_id, competitor_id, source_label from public.market_facts where territory_id = 'ch-pcmo-iw'")).rows;
  plan = (await db.query<typeof plan>("select target_capture, gap_split_coverage, gap_split_share, gap_split_spec from public.plans where id = 'plan-ch-pcmo'")).rows[0]!;
  n = computePlanNumbers("ch-pcmo-iw", facts, Number(plan.target_capture));
}, 60_000);
afterAll(async () => db?.close());

describe("G2: plan numbers from the seed", () => {
  it("gap split is 20 / 30 / 50 and matches the stored plan row", () => {
    expect(roundTo(n.gapSplit.coverage.value, 4)).toBe(0.2);
    expect(roundTo(n.gapSplit.share.value, 4)).toBe(0.3);
    expect(roundTo(n.gapSplit.spec.value, 4)).toBe(0.5);
    expect(roundTo(n.gapSplit.coverage.value, 4)).toBe(Number(plan.gap_split_coverage));
    expect(roundTo(n.gapSplit.share.value, 4)).toBe(Number(plan.gap_split_share));
    expect(roundTo(n.gapSplit.spec.value, 4)).toBe(Number(plan.gap_split_spec));
  });

  it("potential, addressable, capture vs the 18% target", () => {
    expect(n.potential.value).toBe(1_000_000);
    expect(n.addressable.value).toBe(540_000);
    expect(roundTo(n.capture.value, 4)).toBe(0.1481);
    expect(n.targetCapture).toMatchObject({ value: 0.18, source: "target" });
    expect(n.targetVolume.value).toBeCloseTo(97_200, 6);
    expect(n.volumeToTarget.value).toBeCloseTo(17_200, 6);
    expect(roundTo(n.progressToTarget.value, 3)).toBe(0.823);
  });

  it("every number shows its source: seed facts by id, the rest code or target", () => {
    for (const s of Object.values(n.inputs)) {
      expect(s.source).toBe("seed");
      expect(s.basis).toMatch(/^mf-[a-z-]+: Seed \(invented\)/);
    }
    const derived = [n.potential, n.addressable, n.capture, n.targetVolume, n.volumeToTarget, n.progressToTarget,
      ...Object.values(n.gap), ...Object.values(n.gapSplit)];
    for (const s of derived) expect(s.source).toBe("code");
  });

  it("changing one seeded fact in the database changes the numbers", async () => {
    await db.exec("update public.market_facts set value = 120000 where id = 'mf-captured'");
    const rows = (await db.query<MarketFact>("select id, key, value::float8 as value, unit, wholesaler_id, competitor_id, source_label from public.market_facts where territory_id = 'ch-pcmo-iw'")).rows;
    const m = computePlanNumbers("ch-pcmo-iw", rows, 0.18);
    expect(m.capture.value).toBeCloseTo(120000 / 540000, 12);
    expect(m.gapSplit.spec.value).not.toBe(n.gapSplit.spec.value);
  });
});
