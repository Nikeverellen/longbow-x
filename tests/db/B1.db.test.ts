// B1 (database half): the brand-only net price is unreachable for Sandra's session.
// The API and agent half is VX-09.
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asPersona, freshDb } from "./harness";

let db: PGlite;
beforeAll(async () => { db = await freshDb(); });

describe("B1 brand-only fact", () => {
  it("Sandra reads no brand-only fact", async () => {
    expect(await asPersona(db, "sandra", "select * from public.brand_only_facts")).toEqual([]);
  });
  it("neither does the rep, the owner, a fixture persona or a session without a persona", async () => {
    for (const p of ["marco", "nicolas", "grossist_ost_am", null] as const) {
      expect(await asPersona(db, p, "select * from public.brand_only_facts")).toEqual([]);
    }
  });
  it("the anon role cannot even select the table", async () => {
    await expect(db.transaction(async (tx) => {
      await tx.exec("set local role anon");
      await tx.query("select * from public.brand_only_facts");
    })).rejects.toThrow(/permission denied/);
  });
  it("Brand X reads it", async () => {
    const rows = await asPersona<any>(db, "brand_x", "select key, value from public.brand_only_facts");
    expect(rows.map((r) => r.key)).toEqual(["net_price_to_distributor"]);
  });
});
