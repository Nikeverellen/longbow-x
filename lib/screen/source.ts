// What the one screen reads that the other stores don't: the latest signals.
export interface ScreenSignal {
  readonly id: string;
  readonly outlet_id: string | null;
  readonly status: string;
  readonly gaps: string[];
  readonly summary: string | null;
  readonly source: string;
  readonly heard_at: string;
}

export interface ScreenSource {
  recentSignals(territoryId: string, limit: number): Promise<ScreenSignal[]>;
}

const pgArray = (r: unknown): string[] =>
  Array.isArray(r) ? (r as string[]) : typeof r === "string" ? r.replace(/^\{|\}$/g, "").split(",").filter(Boolean) : [];

export type QueryFn = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

export class SqlScreenSource implements ScreenSource {
  constructor(private readonly query: QueryFn) {}
  async recentSignals(territoryId: string, limit: number) {
    const { rows } = await this.query(
      `select id, outlet_id, status, gaps, summary, source, heard_at from public.signals
       where territory_id = $1 and status in ('confirmed', 'listed') order by heard_at desc limit $2`,
      [territoryId, limit],
    );
    return rows.map((r) => ({ ...(r as unknown as ScreenSignal), gaps: pgArray(r.gaps), heard_at: new Date(r.heard_at as string).toISOString() }));
  }
}

export class SupabaseScreenSource implements ScreenSource {
  constructor(private readonly options: { url: string; serviceKey: string; fetch?: typeof fetch }) {}
  async recentSignals(territoryId: string, limit: number) {
    const doFetch = this.options.fetch ?? fetch;
    const res = await doFetch(
      `${this.options.url.replace(/\/$/, "")}/rest/v1/signals?territory_id=eq.${encodeURIComponent(territoryId)}&status=in.(confirmed,listed)` +
        `&select=id,outlet_id,status,gaps,summary,source,heard_at&order=heard_at.desc&limit=${limit}`,
      { headers: { apikey: this.options.serviceKey, Authorization: `Bearer ${this.options.serviceKey}` }, cache: "no-store" },
    );
    if (!res.ok) throw new Error(`screen source: signals returned HTTP ${res.status}`);
    return ((await res.json()) as Record<string, unknown>[]).map((r) => ({ ...(r as unknown as ScreenSignal), gaps: pgArray(r.gaps) }));
  }
}
