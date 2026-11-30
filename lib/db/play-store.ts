// Play used / not used (VX-12, A11). Server side: the tap writes one play_uses
// row and, when used, adds one use to the play's record, in code. play_uses
// has no persona column (rule 8): who tapped is only in labels, which only
// the tapper and the server can read.

export interface PlayStore {
  /** Records one tap; returns the play's record afterwards, or null if the play doesn't exist. */
  recordUse(playId: string, outletId: string, used: boolean, journeyId: string): Promise<{ record_uses: number; record_kept: number } | null>;
  writeLabel(l: { kind: "play_used" | "play_not_used"; playId: string; outletId: string; who: string; planId: string | null; journeyId: string; before: unknown }): Promise<void>;
  loadPlay(playId: string): Promise<{ id: string; title: string; record_uses: number; record_kept: number } | null>;
  /** This week's team totals: plays used, and visits (taps, used or not). No per-rep figure. */
  weekTotals(territoryId: string, since: Date): Promise<{ playsUsed: number; visits: number }>;
  livePlanId(territoryId: string): Promise<string | null>;
}

export type QueryFn = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

export class SqlPlayStore implements PlayStore {
  constructor(private readonly query: QueryFn) {}

  async loadPlay(playId: string): ReturnType<PlayStore["loadPlay"]> {
    const { rows } = await this.query("select id, title, record_uses, record_kept from public.plays where id = $1", [playId]);
    return rows[0] ? { id: String(rows[0].id), title: String(rows[0].title), record_uses: Number(rows[0].record_uses), record_kept: Number(rows[0].record_kept) } : null;
  }

  async recordUse(playId: string, outletId: string, used: boolean, journeyId: string) {
    if (!(await this.loadPlay(playId))) return null;
    await this.query("insert into public.play_uses (play_id, outlet_id, used, journey_id) values ($1, $2, $3, $4)", [playId, outletId, used, journeyId]);
    if (used) await this.query("update public.plays set record_uses = record_uses + 1, updated_at = now() where id = $1", [playId]);
    const p = await this.loadPlay(playId);
    return p && { record_uses: Number(p.record_uses), record_kept: Number(p.record_kept) };
  }

  async writeLabel(l: Parameters<PlayStore["writeLabel"]>[0]) {
    await this.query(
      `insert into public.labels (kind, subject_table, subject_id, original_output, change, who, model, prompt_version, plan_id, journey_id)
       values ($1, 'plays', $2, $3::jsonb, $4::jsonb, $5, 'code', 'briefs/coaching-v1', $6, $7)`,
      [l.kind, l.playId, JSON.stringify(l.before), JSON.stringify({ outlet_id: l.outletId, used: l.kind === "play_used" }), l.who, l.planId, l.journeyId],
    );
  }

  async weekTotals(territoryId: string, since: Date) {
    const { rows } = await this.query(
      `select count(*) filter (where u.used)::int as used, count(*)::int as visits
       from public.play_uses u join public.outlets o on o.id = u.outlet_id
       where o.territory_id = $1 and u.created_at >= $2`,
      [territoryId, since.toISOString()],
    );
    return { playsUsed: Number(rows[0]?.used ?? 0), visits: Number(rows[0]?.visits ?? 0) };
  }

  async livePlanId(territoryId: string) {
    const { rows } = await this.query("select id from public.plans where territory_id = $1 and status = 'live' limit 1", [territoryId]);
    return rows[0] ? String(rows[0].id) : null;
  }
}

export class SupabasePlayStore implements PlayStore {
  constructor(private readonly options: { url: string; serviceKey: string; fetch?: typeof fetch }) {}

  private async rest(path: string, init: RequestInit & { prefer?: string } = {}): Promise<Record<string, unknown>[]> {
    const doFetch = this.options.fetch ?? fetch;
    const res = await doFetch(`${this.options.url.replace(/\/$/, "")}/rest/v1/${path}`, {
      ...init,
      headers: {
        apikey: this.options.serviceKey,
        Authorization: `Bearer ${this.options.serviceKey}`,
        "Content-Type": "application/json",
        Prefer: init.prefer ?? "return=representation",
      },
    });
    if (!res.ok) throw new Error(`play store: ${path.split("?")[0]} returned HTTP ${res.status}`);
    const text = await res.text();
    return text ? (JSON.parse(text) as Record<string, unknown>[]) : [];
  }

  async loadPlay(playId: string): ReturnType<PlayStore["loadPlay"]> {
    const rows = await this.rest(`plays?id=eq.${encodeURIComponent(playId)}&select=id,title,record_uses,record_kept`);
    return rows[0] ? { id: String(rows[0].id), title: String(rows[0].title), record_uses: Number(rows[0].record_uses), record_kept: Number(rows[0].record_kept) } : null;
  }

  async recordUse(playId: string, outletId: string, used: boolean, journeyId: string) {
    const p = await this.loadPlay(playId);
    if (!p) return null;
    await this.rest("play_uses", { method: "POST", prefer: "return=minimal", body: JSON.stringify({ play_id: playId, outlet_id: outletId, used, journey_id: journeyId }) });
    if (!used) return { record_uses: Number((p as { record_uses: number }).record_uses), record_kept: Number((p as { record_kept: number }).record_kept) };
    // Conditional on the count read, so two taps at once can't both add the same use.
    const uses = Number((p as { record_uses: number }).record_uses);
    const rows = await this.rest(`plays?id=eq.${encodeURIComponent(playId)}&record_uses=eq.${uses}`, {
      method: "PATCH",
      body: JSON.stringify({ record_uses: uses + 1, updated_at: new Date().toISOString() }),
    });
    if (rows.length !== 1) return this.recordUseRetry(playId);
    return { record_uses: uses + 1, record_kept: Number((p as { record_kept: number }).record_kept) };
  }

  private async recordUseRetry(playId: string) {
    const p = (await this.loadPlay(playId)) as { record_uses: number; record_kept: number } | null;
    if (!p) return null;
    await this.rest(`plays?id=eq.${encodeURIComponent(playId)}&record_uses=eq.${p.record_uses}`, {
      method: "PATCH",
      body: JSON.stringify({ record_uses: Number(p.record_uses) + 1, updated_at: new Date().toISOString() }),
    });
    return { record_uses: Number(p.record_uses) + 1, record_kept: Number(p.record_kept) };
  }

  async writeLabel(l: Parameters<PlayStore["writeLabel"]>[0]) {
    await this.rest("labels", {
      method: "POST",
      prefer: "return=minimal",
      body: JSON.stringify({
        kind: l.kind, subject_table: "plays", subject_id: l.playId, original_output: l.before,
        change: { outlet_id: l.outletId, used: l.kind === "play_used" }, who: l.who, model: "code",
        prompt_version: "briefs/coaching-v1", plan_id: l.planId, journey_id: l.journeyId,
      }),
    });
  }

  async weekTotals(territoryId: string, since: Date) {
    const [uses, outlets] = await Promise.all([
      this.rest(`play_uses?created_at=gte.${encodeURIComponent(since.toISOString())}&select=used,outlet_id`),
      this.rest(`outlets?territory_id=eq.${encodeURIComponent(territoryId)}&select=id`),
    ]);
    const ids = new Set(outlets.map((o) => String(o.id)));
    const mine = uses.filter((u) => ids.has(String(u.outlet_id)));
    return { playsUsed: mine.filter((u) => u.used === true).length, visits: mine.length };
  }

  async livePlanId(territoryId: string) {
    const rows = await this.rest(`plans?territory_id=eq.${encodeURIComponent(territoryId)}&status=eq.live&select=id&limit=1`);
    return rows[0] ? String(rows[0].id) : null;
  }
}

export function defaultPlayStore(env: Record<string, string | undefined> = process.env): PlayStore {
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("play store: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  return new SupabasePlayStore({ url, serviceKey });
}
