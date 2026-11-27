# Longbow X

The Vercel X prototype of Longbow: one Territory Plan, signals up, actions down.

Start with `CLAUDE.md`. Specs, tests and tasks are in `docs/`.

Fake data only.

## Commands

```
npm install
npm test          # all tests (vitest)
npm run test:db   # database tests only: tests/db/
```

The database tests need no Supabase account and no server: they load `tests/db/supabase-stub.sql`
(roles `anon`, `authenticated`, `service_role` and `auth.jwt()`, each created only if missing),
then every file in `supabase/migrations/` and `supabase/seed/` into an in-process Postgres 17 (PGlite).

## Database (VX-02)

- `supabase/migrations/20261127120000_vx02_schema.sql`: tables.
- `supabase/migrations/20261127120100_vx02_walls.sql`: tier walls (row-level security) and the brand totals.
- `supabase/seed/seed.sql`: the fake data set of the test brief §3.

**How a session gets its tier.** The server signs a JWT per persona session with role `authenticated` and one
custom claim, `persona` (`marco`, `sandra`, `nicolas`, `brand_x`; top-level or under `app_metadata`). Tier, role and
wholesaler are looked up in `public.personas`, never taken from the token. Persona sessions only read; every write goes
through the server's `service_role`.

**The walls.** Owner: the whole territory, but not brand-only facts or other people's labels. Rep: plan, market facts,
outlets, his own signals, approved actions, plays. Wholesaler: her own wholesaler, outlets, signals on them,
her wholesaler-level patterns and approved actions addressed to her; nothing that names or counts the other wholesaler
(no plan, no market facts, no territory patterns). Brand: brand-only facts only. It gets totals through
`brand_signal_totals()`, `brand_pattern_totals()` and `brand_action_totals()`, which return a row only for a Live plan,
on a gap, covering at least 3 distinct outlets, and never an outlet or wholesaler name.

**A new table must enable RLS** in its migration: Supabase grants new `public` tables to `anon` and `authenticated`
by default. `tests/db/VX02.seed.db.test.ts` fails if any table in `public` has RLS off.
