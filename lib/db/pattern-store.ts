// Pattern rows and what the pattern count reads (VX-06a). SQL for tests,
// PostgREST for the server, like the other stores.

import type { Gap } from "../model/pattern";
import type { MarketFact } from "../model/plan";

export interface CountRow {
  readonly id: string;
  readonly status: string;
  readonly outlet_id: string | null;
  readonly wholesaler_id: string | null;
  readonly topic: string | null;
  readonly gaps: Gap[];
  readonly heard_at: string;
  readonly product: string | null;
  readonly spec: string | null;
}

export interface OutletInfo {
  readonly id: string;
  readonly name: string;
  readonly town: string;
  readonly wholesaler_id: string;
}

export interface WholesalerInfo {
  readonly id: string;
  readonly name: string;
}

export interface PlanInfo {
  readonly id: string;
  readonly territory_id: string;
  readonly region_label: string;
  readonly target_capture: number;
}

export interface PatternRowInput {
  readonly territoryId: string;
  readonly planId: string;
  readonly scope: "territory" | "wholesaler";
  readonly wholesalerId: string | null;
  readonly topic: string;
  readonly gap: Gap | null;
  readonly outletCount: number;
  readonly windowStart: Date;
  readonly windowEnd: Date;
  readonly signalIds: readonly string[];
}

export interface OpenPattern {
  readonly id: string;
  readonly scope_level: "territory" | "wholesaler";
  readonly wholesaler_id: string | null;
  readonly topic: string;
  readonly gap: Gap | null;
  readonly outlet_count: number;
}

export interface PatternStore {
  loadCountable(territoryId: string, since: Date): Promise<CountRow[]>;
  loadOutlets(territoryId: string): Promise<OutletInfo[]>;
  loadWholesalers(territoryId: string): Promise<WholesalerInfo[]>;
  loadLivePlan(territoryId: string): Promise<PlanInfo | null>;
  loadFacts(territoryId: string): Promise<MarketFact[]>;
  listOpen(territoryId: string): Promise<OpenPattern[]>;
  /** Insert or update the open pattern for (scope, wholesaler, topic, gap); its signals are replaced. Returns its id. */
  savePattern(p: PatternRowInput): Promise<string>;
  closePattern(id: string): Promise<void>;
}

function pgArray(r: unknown): string[] {
  if (Array.isArray(r)) return r as string[];
  if (typeof r === "string") return r.replace(/^\{|\}$/g, "").split(",").filter(Boolean);
  return [];
}

const sameKey = (o: OpenPattern, p: PatternRowInput) =>
  o.scope_level === p.scope && (o.wholesaler_id ?? null) === p.wholesalerId && o.topic === p.topic && (o.gap ?? null) === p.gap;

// ------------------------------------------------------------------- SQL --

export type QueryFn = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

export class SqlPatternStore implements PatternStore {
  constructor(private readonly query: QueryFn) {}

  async loadCountable(territoryId: string, since: Date) {
    const { rows } = await this.query(
      `select s.id, s.status, s.outlet_id, o.wholesaler_id, s.topic, s.gaps, s.heard_at, s.product, s.spec
       from public.signals s left join public.outlets o on o.id = s.outlet_id
       where s.territory_id = $1 and s.status = 'confirmed' and s.heard_at >= $2`,
      [territoryId, since.toISOString()],
    );
    return rows.map((r) => ({ ...(r as unknown as CountRow), gaps: pgArray(r.gaps) as Gap[], heard_at: new Date(r.heard_at as string).toISOString() }));
  }

  async loadOutlets(territoryId: string) {
    return (await this.query("select id, name, town, wholesaler_id from public.outlets where territory_id = $1 order by name", [territoryId])).rows as unknown as OutletInfo[];
  }

  async loadWholesalers(territoryId: string) {
    return (await this.query("select id, name from public.wholesalers where territory_id = $1 order by name", [territoryId])).rows as unknown as WholesalerInfo[];
  }

  async loadLivePlan(territoryId: string) {
    const { rows } = await this.query(
      "select id, territory_id, region_label, target_capture from public.plans where territory_id = $1 and status = 'live' limit 1",
      [territoryId],
    );
    return rows[0] ? { ...(rows[0] as unknown as PlanInfo), target_capture: Number(rows[0].target_capture) } : null;
  }

  async loadFacts(territoryId: string) {
    const { rows } = await this.query(
      "select id, key, value, unit, wholesaler_id, competitor_id, source_label from public.market_facts where territory_id = $1",
      [territoryId],
    );
    return rows.map((r) => ({ ...(r as unknown as MarketFact), value: r.value == null ? null : Number(r.value) }));
  }

  async listOpen(territoryId: string) {
    const { rows } = await this.query(
      "select id, scope_level, wholesaler_id, topic, gap, outlet_count from public.patterns where territory_id = $1 and status = 'open'",
      [territoryId],
    );
    return rows as unknown as OpenPattern[];
  }

  async savePattern(p: PatternRowInput) {
    const existing = (await this.listOpen(p.territoryId)).find((o) => sameKey(o, p));
    let id: string;
    if (existing) {
      id = existing.id;
      await this.query(
        `update public.patterns set outlet_count = $2, window_start = $3, window_end = $4, plan_id = $5, updated_at = now() where id = $1`,
        [id, p.outletCount, p.windowStart.toISOString(), p.windowEnd.toISOString(), p.planId],
      );
      await this.query("delete from public.pattern_signals where pattern_id = $1", [id]);
    } else {
      const { rows } = await this.query(
        `insert into public.patterns (territory_id, plan_id, scope_level, wholesaler_id, topic, gap, outlet_count, window_start, window_end)
         values ($1, $2, $3::public.pattern_scope, $4, $5, $6::public.gap_type, $7, $8, $9) returning id`,
        [p.territoryId, p.planId, p.scope, p.wholesalerId, p.topic, p.gap, p.outletCount, p.windowStart.toISOString(), p.windowEnd.toISOString()],
      );
      id = String(rows[0]!.id);
    }
    for (const s of p.signalIds) {
      await this.query("insert into public.pattern_signals (pattern_id, signal_id) values ($1, $2)", [id, s]);
    }
    return id;
  }

  async closePattern(id: string) {
    await this.query("update public.patterns set status = 'closed', updated_at = now() where id = $1", [id]);
  }
}

// -------------------------------------------------------------- Supabase --

export class SupabasePatternStore implements PatternStore {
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
    if (!res.ok) throw new Error(`pattern store: ${path.split("?")[0]} returned HTTP ${res.status}`);
    const text = await res.text();
    return text ? (JSON.parse(text) as Record<string, unknown>[]) : [];
  }

  async loadCountable(territoryId: string, since: Date) {
    // No embedded join: signals has two foreign keys to outlets (outlet_id and
    // suggested_outlet_id), which PostgREST answers with HTTP 300. Map in code.
    const [rows, outlets] = await Promise.all([
      this.rest(
        `signals?territory_id=eq.${encodeURIComponent(territoryId)}&status=eq.confirmed&heard_at=gte.${encodeURIComponent(since.toISOString())}` +
          "&select=id,status,outlet_id,topic,gaps,heard_at,product,spec",
      ),
      this.loadOutlets(territoryId),
    ]);
    const wholesalerOf = new Map(outlets.map((o) => [o.id, o.wholesaler_id]));
    return rows.map((r) => ({
      id: String(r.id),
      status: String(r.status),
      outlet_id: (r.outlet_id as string | null) ?? null,
      wholesaler_id: r.outlet_id ? (wholesalerOf.get(String(r.outlet_id)) ?? null) : null,
      topic: (r.topic as string | null) ?? null,
      gaps: pgArray(r.gaps) as Gap[],
      heard_at: String(r.heard_at),
      product: (r.product as string | null) ?? null,
      spec: (r.spec as string | null) ?? null,
    }));
  }

  async loadOutlets(territoryId: string) {
    return (await this.rest(`outlets?territory_id=eq.${encodeURIComponent(territoryId)}&select=id,name,town,wholesaler_id&order=name`)) as unknown as OutletInfo[];
  }

  async loadWholesalers(territoryId: string) {
    return (await this.rest(`wholesalers?territory_id=eq.${encodeURIComponent(territoryId)}&select=id,name&order=name`)) as unknown as WholesalerInfo[];
  }

  async loadLivePlan(territoryId: string) {
    const rows = await this.rest(`plans?territory_id=eq.${encodeURIComponent(territoryId)}&status=eq.live&select=id,territory_id,region_label,target_capture&limit=1`);
    return rows[0] ? { ...(rows[0] as unknown as PlanInfo), target_capture: Number(rows[0].target_capture) } : null;
  }

  async loadFacts(territoryId: string) {
    const rows = await this.rest(
      `market_facts?territory_id=eq.${encodeURIComponent(territoryId)}&select=id,key,value,unit,wholesaler_id,competitor_id,source_label`,
    );
    return rows.map((r) => ({ ...(r as unknown as MarketFact), value: r.value == null ? null : Number(r.value) }));
  }

  async listOpen(territoryId: string) {
    return (await this.rest(
      `patterns?territory_id=eq.${encodeURIComponent(territoryId)}&status=eq.open&select=id,scope_level,wholesaler_id,topic,gap,outlet_count`,
    )) as unknown as OpenPattern[];
  }

  async savePattern(p: PatternRowInput) {
    const existing = (await this.listOpen(p.territoryId)).find((o) => sameKey(o, p));
    let id: string;
    if (existing) {
      id = existing.id;
      await this.rest(`patterns?id=eq.${id}`, {
        method: "PATCH",
        body: JSON.stringify({ outlet_count: p.outletCount, window_start: p.windowStart.toISOString(), window_end: p.windowEnd.toISOString(), plan_id: p.planId, updated_at: new Date().toISOString() }),
      });
      await this.rest(`pattern_signals?pattern_id=eq.${id}`, { method: "DELETE", prefer: "return=minimal" });
    } else {
      const rows = await this.rest("patterns?select=id", {
        method: "POST",
        body: JSON.stringify({
          territory_id: p.territoryId, plan_id: p.planId, scope_level: p.scope, wholesaler_id: p.wholesalerId, topic: p.topic,
          gap: p.gap, outlet_count: p.outletCount, window_start: p.windowStart.toISOString(), window_end: p.windowEnd.toISOString(),
        }),
      });
      id = String(rows[0]!.id);
    }
    if (p.signalIds.length) {
      await this.rest("pattern_signals", {
        method: "POST",
        prefer: "return=minimal",
        body: JSON.stringify(p.signalIds.map((s) => ({ pattern_id: id, signal_id: s }))),
      });
    }
    return id;
  }

  async closePattern(id: string) {
    await this.rest(`patterns?id=eq.${id}`, { method: "PATCH", prefer: "return=minimal", body: JSON.stringify({ status: "closed", updated_at: new Date().toISOString() }) });
  }
}

export function defaultPatternStore(env: Record<string, string | undefined> = process.env): PatternStore {
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("pattern store: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  return new SupabasePatternStore({ url, serviceKey });
}
