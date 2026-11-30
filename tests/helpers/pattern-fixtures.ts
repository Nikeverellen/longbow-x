// Fixtures for the VX-06a pattern tests: a database with the real migrations
// and seed, a pattern store on it, and a quick way to add confirmed signals.
import { freshDb, asServer, makePlanLive } from "../db/harness";
import { SqlPatternStore } from "../../lib/db/pattern-store";

export async function patternDb(opts: { live?: boolean } = {}) {
  const db = await freshDb();
  if (opts.live !== false) await makePlanLive(db);
  const store = new SqlPatternStore((sql, params) => db.query(sql, params) as never);
  let n = 0;
  /** A confirmed signal from `who` on `outlet`, `topic`, `gaps`, heard `daysAgo`. */
  const add = async (who: string, outlet: string, topic: string, gaps: string[], opts: { daysAgo?: number; status?: string; product?: string } = {}) => {
    n++;
    const status = opts.status ?? "confirmed";
    const heard = `now() - interval '${opts.daysAgo ?? 0} days' - interval '${n} minutes'`;
    await asServer(db, `insert into public.signals (territory_id, outlet_id, reported_by, source, status, topic, product, gaps, summary, original_quote, heard_at, confirmed_at, journey_id)
      values ('ch-pcmo-iw', ${status === "listed" ? "null" : `'${outlet}'`}, '${who}', 'text', '${status}', '${topic}', ${opts.product ? `'${opts.product}'` : "null"},
        '{${status === "listed" ? "" : gaps.join(",")}}'::public.gap_type[], 'test', 'test note ${n}', ${heard}, ${status === "confirmed" ? heard : "null"}, 'J-test-${n}')`);
  };
  const patterns = async () =>
    (await db.query<Record<string, unknown>>("select * from public.patterns where status = 'open' order by scope_level, wholesaler_id nulls first, topic")).rows;
  return { db, store, add, patterns };
}
