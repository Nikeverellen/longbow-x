/**
 * The demo reset in docs/demo-runbook.md runs cleanly after a demo run and
 * leaves the seed as it was: plan Open, the seeded Grossist Ost signals, the
 * plays' records, no demo signals, patterns or actions.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { asServer, makePlanLive } from "./db/harness";
import { noteWorld } from "./helpers/dm-harness";
import { recount } from "../agents/routing/agent/lib/patterns";
import { proposeSituations } from "../agents/routing/agent/lib/situation";
import { SqlPatternStore } from "../lib/db/pattern-store";
import { SqlActionStore } from "../lib/db/action-store";

describe("demo reset", () => {
  it("runs and restores the starting state", async () => {
    const w = await noteWorld();
    await makePlanLive(w.db);
    const q = (sql: string, p?: unknown[]) => w.db.query(sql, p) as never;
    await asServer(w.db, `insert into public.signals (territory_id, outlet_id, reported_by, source, status, topic, spec, gaps, summary, original_quote, confirmed_at, journey_id)
      values ('ch-pcmo-iw', 'garage-mueller', 'marco', 'text', 'confirmed', '0w20-hybrid', '0W-20', '{spec}', 's', 'q', now(), 'J-r1')`);
    await proposeSituations(new SqlActionStore(q), await recount(new SqlPatternStore(q)));
    await asServer(w.db, "update public.plays set record_uses = 7 where id = 'P-01'");
    const sql = readFileSync("docs/demo-runbook.md", "utf8").match(/```sql\n([\s\S]*?)```/)![1]!;
    await asServer(w.db, sql.replace(/^\s*(begin|commit);\s*$/gim, ""));
    const one = async (s: string) => (await w.db.query<Record<string, unknown>>(s)).rows;
    expect((await one("select status from public.plans"))[0]).toEqual({ status: "open" });
    expect(await one("select id from public.signals where source in ('text','voice')")).toEqual([]);
    expect(await one("select id from public.patterns")).toEqual([]);
    expect(await one("select id from public.actions")).toEqual([]);
    expect((await one("select count(*)::int as n from public.signals where source = 'fixture'"))[0]).toEqual({ n: 6 });
    expect(await one("select id, record_uses, record_kept from public.plays order by id")).toEqual([
      { id: "P-01", record_uses: 0, record_kept: 0 }, { id: "P-02", record_uses: 3, record_kept: 2 }, { id: "P-03", record_uses: 0, record_kept: 0 },
    ]);
  }, 60_000);
});
