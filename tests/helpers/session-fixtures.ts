// Persona sessions on the test database: every read runs as the persona
// (role authenticated + JWT claim), so the VX-02 walls decide, as on Supabase.
import type { PGlite } from "@electric-sql/pglite";
import { asPersona, type PersonaId } from "../db/harness";
import { SqlPersonaReader } from "../../lib/db/persona-session";

export const readerFor = (db: PGlite) => (persona: string) =>
  new SqlPersonaReader(persona, (p, sql, params) => asPersona(db, p as PersonaId, sql, params));
