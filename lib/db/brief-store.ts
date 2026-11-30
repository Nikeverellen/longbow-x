// What the owner's Monday brief counts (VX-07). Server side: the owner sees
// the whole territory. SQL for the tests, PostgREST for the server.

export interface WeekStats {
  readonly notes: number;
  readonly people: number;
  readonly filed: number;
  readonly listed: number;
  readonly newPatterns: number;
  readonly actionsApproved: number;
  readonly playsUsed: number;
}

export interface ListedNote { readonly id: string; readonly original_quote: string; readonly heard_at: string }
export interface ApprovedAction { readonly title: string; readonly gap: string; readonly leading_indicator: string | null; readonly baseline: number | null; readonly outcome_metric: string | null }

export interface BriefStore {
  weekStats(territoryId: string, since: Date): Promise<WeekStats>;
  listed(territoryId: string): Promise<ListedNote[]>;
  approvedSince(planId: string, since: Date): Promise<ApprovedAction[]>;
}

export type QueryFn = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

export class SqlBriefStore implements BriefStore {
  constructor(private readonly query: QueryFn) {}

  async weekStats(territoryId: string, since: Date): Promise<WeekStats> {
    const s = since.toISOString();
    const one = async (sql: string) => Number((await this.query(sql, [territoryId, s])).rows[0]?.n ?? 0);
    return {
      notes: await one("select count(*)::int as n from public.signals where territory_id = $1 and source in ('text', 'voice') and created_at >= $2"),
      people: await one("select count(distinct reported_by)::int as n from public.signals where territory_id = $1 and source in ('text', 'voice') and created_at >= $2"),
      filed: await one("select count(*)::int as n from public.signals where territory_id = $1 and source in ('text', 'voice') and created_at >= $2 and status = 'confirmed'"),
      listed: await one("select count(*)::int as n from public.signals where territory_id = $1 and source in ('text', 'voice') and created_at >= $2 and status = 'listed'"),
      newPatterns: await one("select count(*)::int as n from public.patterns where territory_id = $1 and created_at >= $2 and scope_level = 'territory' and gap is not null"),
      actionsApproved: await one("select count(*)::int as n from public.actions a join public.plans p on p.id = a.plan_id where p.territory_id = $1 and a.status = 'approved' and a.decided_at >= $2"),
      playsUsed: await one("select count(*)::int as n from public.play_uses u join public.outlets o on o.id = u.outlet_id where o.territory_id = $1 and u.used and u.created_at >= $2"),
    };
  }

  async listed(territoryId: string) {
    return (await this.query("select id, original_quote, heard_at from public.signals where territory_id = $1 and status = 'listed' order by heard_at", [territoryId])).rows as unknown as ListedNote[];
  }

  async approvedSince(planId: string, since: Date) {
    const { rows } = await this.query(
      "select title, gap, leading_indicator, baseline, outcome_metric from public.actions where plan_id = $1 and status = 'approved' and decided_at >= $2 order by decided_at",
      [planId, since.toISOString()],
    );
    return rows.map((r) => ({ ...(r as unknown as ApprovedAction), baseline: r.baseline == null ? null : Number(r.baseline) }));
  }
}

export class SupabaseBriefStore implements BriefStore {
  constructor(private readonly options: { url: string; serviceKey: string; fetch?: typeof fetch }) {}

  private async rest(path: string): Promise<Record<string, unknown>[]> {
    const doFetch = this.options.fetch ?? fetch;
    const res = await doFetch(`${this.options.url.replace(/\/$/, "")}/rest/v1/${path}`, {
      headers: { apikey: this.options.serviceKey, Authorization: `Bearer ${this.options.serviceKey}` },
    });
    if (!res.ok) throw new Error(`brief store: ${path.split("?")[0]} returned HTTP ${res.status}`);
    const text = await res.text();
    return text ? (JSON.parse(text) as Record<string, unknown>[]) : [];
  }

  async weekStats(territoryId: string, since: Date): Promise<WeekStats> {
    const t = encodeURIComponent(territoryId);
    const s = encodeURIComponent(since.toISOString());
    const [signals, patterns, plans, uses, outlets] = await Promise.all([
      this.rest(`signals?territory_id=eq.${t}&source=in.(text,voice)&created_at=gte.${s}&select=reported_by,status`),
      this.rest(`patterns?territory_id=eq.${t}&created_at=gte.${s}&scope_level=eq.territory&gap=not.is.null&select=id`),
      this.rest(`plans?territory_id=eq.${t}&select=id`),
      this.rest(`play_uses?used=eq.true&created_at=gte.${s}&select=outlet_id`),
      this.rest(`outlets?territory_id=eq.${t}&select=id`),
    ]);
    const planIds = plans.map((p) => String(p.id));
    const actions = planIds.length
      ? await this.rest(`actions?plan_id=in.(${planIds.map(encodeURIComponent).join(",")})&status=eq.approved&decided_at=gte.${s}&select=id`)
      : [];
    const outletIds = new Set(outlets.map((o) => String(o.id)));
    return {
      notes: signals.length,
      people: new Set(signals.map((x) => x.reported_by)).size,
      filed: signals.filter((x) => x.status === "confirmed").length,
      listed: signals.filter((x) => x.status === "listed").length,
      newPatterns: patterns.length,
      actionsApproved: actions.length,
      playsUsed: uses.filter((u) => outletIds.has(String(u.outlet_id))).length,
    };
  }

  async listed(territoryId: string) {
    return (await this.rest(`signals?territory_id=eq.${encodeURIComponent(territoryId)}&status=eq.listed&select=id,original_quote,heard_at&order=heard_at`)) as unknown as ListedNote[];
  }

  async approvedSince(planId: string, since: Date) {
    const rows = await this.rest(
      `actions?plan_id=eq.${encodeURIComponent(planId)}&status=eq.approved&decided_at=gte.${encodeURIComponent(since.toISOString())}&select=title,gap,leading_indicator,baseline,outcome_metric&order=decided_at`,
    );
    return rows.map((r) => ({ ...(r as unknown as ApprovedAction), baseline: r.baseline == null ? null : Number(r.baseline) }));
  }
}

export function defaultBriefStore(env: Record<string, string | undefined> = process.env): BriefStore {
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("brief store: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  return new SupabaseBriefStore({ url, serviceKey });
}
