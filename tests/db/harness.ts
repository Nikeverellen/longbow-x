// Test harness for the VX-02 schema: an in-process Postgres (PGlite) with the
// Supabase stub, every migration in order, and the seed. No server, no account.
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

export type PersonaId = "marco" | "sandra" | "nicolas" | "brand_x" | "grossist_ost_am";

export async function freshDb(): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(read("tests/db/supabase-stub.sql"));
  const migrations = readdirSync(join(root, "supabase/migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const f of migrations) await db.exec(read(join("supabase/migrations", f)));
  for (const f of readdirSync(join(root, "supabase/seed")).filter((f) => f.endsWith(".sql")).sort()) {
    await db.exec(read(join("supabase/seed", f)));
  }
  return db;
}

/** Runs one query as a persona session: role authenticated + JWT claim, rolled back after. */
export async function asPersona<T = Record<string, unknown>>(
  db: PGlite,
  persona: PersonaId | null,
  sql: string,
  params: unknown[] = [],
): Promise<T[]> {
  return db.transaction(async (tx) => {
    const claims = JSON.stringify(persona ? { role: "authenticated", persona } : { role: "authenticated" });
    await tx.query("select set_config('request.jwt.claims', $1, true)", [claims]);
    await tx.exec("set local role authenticated");
    const res = await tx.query<T>(sql, params);
    await tx.rollback();
    return res.rows;
  }) as Promise<T[]>;
}

/** Runs SQL as the server (service_role, bypasses RLS) and keeps the result. */
export async function asServer(db: PGlite, sql: string): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.exec("set local role service_role");
    await tx.exec(sql);
  });
}

/** Turns the seeded plan Live, as the planner's approval would. */
export async function makePlanLive(db: PGlite): Promise<void> {
  await asServer(
    db,
    "update public.plans set status = 'live', approved_by = 'nicolas', approved_at = now() where id = 'plan-ch-pcmo'",
  );
}
