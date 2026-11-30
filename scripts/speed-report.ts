// I2: P50 / P90 per step from the traces table. Needs SUPABASE_URL and
// SUPABASE_SERVICE_ROLE_KEY in the environment (e.g. `vercel env pull`).
//   npm run report:speed -- --since 2026-11-30T00:00:00Z
import { formatSpeed, speedReport, type TraceTiming } from "../lib/report/speed";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY first.");
  process.exit(1);
}
const sinceArg = process.argv.indexOf("--since");
const since = sinceArg > 0 ? process.argv[sinceArg + 1] : new Date(Date.now() - 7 * 86_400_000).toISOString();
const res = await fetch(`${url.replace(/\/$/, "")}/rest/v1/traces?created_at=gte.${encodeURIComponent(since!)}&select=agent,route,latency_ms,journey_id&limit=10000`, {
  headers: { apikey: key, Authorization: `Bearer ${key}` },
});
if (!res.ok) {
  console.error(`traces returned HTTP ${res.status}`);
  process.exit(1);
}
const rows = (await res.json()) as TraceTiming[];
console.log(`Traces since ${since}: ${rows.length}\n`);
console.log(formatSpeed(speedReport(rows)));
