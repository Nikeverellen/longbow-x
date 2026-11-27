// U4 (database half): Garage Kälin's single seeded note stays on Kälin's account.
// The pattern count itself is lib/model (VX-06); here: it is stored, the right
// people can see it, and the brand floor keeps it from the brand, however often Kälin repeats.
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asPersona, asServer, freshDb, makePlanLive } from "./harness";

let db: PGlite;
beforeAll(async () => { db = await freshDb(); await makePlanLive(db); });

describe("U4 one comment stays", () => {
  it("is stored on Kälin's account with its original quote", async () => {
    const rows = await asPersona<any>(db, "nicolas",
      "select outlet_id, original_quote from public.signals where topic = 'total-promotion'");
    expect(rows).toHaveLength(1);
    expect(rows[0].outlet_id).toBe("garage-kaelin");
    expect(rows[0].original_quote).toMatch(/Total/);
  });

  it("five more notes from Kälin alone still give the brand nothing", async () => {
    const one = `insert into public.signals (territory_id, plan_id, outlet_id, reported_by, source, status, topic, competitor_id,
      signal_types, gaps, original_quote, confirmed_at) values ('ch-pcmo-iw', 'plan-ch-pcmo', 'garage-kaelin', 'grossist_ost_am',
      'fixture', 'confirmed', 'total-promotion', 'total', '{competitor_move}', '{share}', 'Total promotion again', now());`;
    await asServer(db, one.repeat(5));
    expect(await asPersona(db, "brand_x", "select * from public.brand_signal_totals(p_topic => 'total-promotion')")).toEqual([]);
  });

  it("Sandra never sees it (not her outlet)", async () => {
    expect(await asPersona(db, "sandra", "select * from public.signals where topic = 'total-promotion'")).toEqual([]);
  });
});
