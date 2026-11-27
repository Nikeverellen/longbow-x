// A11 (d), database half: no per-rep score, rank or rating in any table the
// owner or brand can query (product rule 8).
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { asPersona, asServer, freshDb } from "./harness";

let db: PGlite;
beforeAll(async () => {
  db = await freshDb();
  await asServer(db, `
    insert into public.play_uses (play_id, outlet_id, used) values ('P-01', 'garage-mueller', true);
    insert into public.labels (kind, subject_table, subject_id, original_output, who, journey_id)
      values ('play_used', 'plays', 'P-01', '{"play":"P-01"}', 'marco', 'j-1'),
             ('correct', 'signals', 's-1', '{"competitor":"castrol"}', 'marco', 'j-2');`);
});

describe("A11 no per-rep score", () => {
  it("no column anywhere is named like a score, rank or rating", async () => {
    const { rows } = await db.query<any>(`select table_name, column_name from information_schema.columns
      where table_schema = 'public' and column_name ~* '(score|rank|rating)'`);
    expect(rows).toEqual([]);
  });

  it("play_uses carries no persona, so team totals are the only thing it can give", async () => {
    const { rows } = await db.query<any>(`select column_name from information_schema.columns
      where table_schema = 'public' and table_name = 'play_uses'`);
    expect(rows.map((r: any) => r.column_name)).not.toEqual(expect.arrayContaining(["persona_id"]));
    expect(rows.some((r: any) => /persona|who|rep|reported/.test(r.column_name))).toBe(false);
    expect(await asPersona(db, "nicolas", "select count(*)::int n from public.play_uses")).toEqual([{ n: 1 }]);
  });

  it("Marco's taps (labels) are readable by Marco only, not by the owner or the brand", async () => {
    expect((await asPersona(db, "marco", "select * from public.labels")).length).toBe(2);
    expect(await asPersona(db, "nicolas", "select * from public.labels")).toEqual([]);
    expect(await asPersona(db, "brand_x", "select * from public.labels")).toEqual([]);
  });
});
