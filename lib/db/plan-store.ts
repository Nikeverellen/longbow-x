// Plan state and labels: the typed queries the planner flow needs (VX-11).
//
// Two implementations of one interface:
//   - SupabasePlanStore: PostgREST with the service-role key (server side only;
//     persona walls are for persona sessions, the server writes).
//   - SqlPlanStore: plain SQL through any `query(sql, params)` function, used by
//     the tests on an in-process Postgres with the real migrations and seed.
//
// The Open → Live transition is a conditional update in code: it only happens
// when the plan is still Open AND the approval names the draft the owner was
// shown (its journey ID), so a stale button can never approve a newer draft.

import type { MarketFact } from "../model";

export interface PlanRow {
  readonly id: string;
  readonly territory_id: string;
  readonly status: "open" | "live" | "archived" | string;
  readonly target_capture: number;
  readonly summary: string | null;
  readonly priorities: unknown;
  readonly model: string | null;
  readonly prompt_version: string | null;
  readonly journey_id: string | null;
  readonly approved_by: string | null;
  readonly approved_at: string | null;
  readonly updated_at: string;
}

export interface PlanDraft {
  readonly summary: string;
  readonly priorities: unknown;
  readonly numbers: unknown;
  readonly gapSplit: { readonly coverage: number; readonly share: number; readonly spec: number };
  readonly model: string;
  readonly promptVersion: string;
  readonly journeyId: string;
}

export type LabelKind = "approve" | "reject" | "change" | "edit";

export interface LabelInput {
  readonly kind: LabelKind;
  readonly subjectTable: "plans";
  readonly subjectId: string;
  readonly originalOutput: unknown;
  readonly change: unknown;
  readonly who: string;
  readonly model: string | null;
  readonly promptVersion: string | null;
  readonly planId: string;
  readonly journeyId: string;
}

export interface PlanStore {
  loadPlan(planId: string): Promise<PlanRow | null>;
  loadFacts(territoryId: string): Promise<MarketFact[]>;
  /** Writes the draft onto an Open plan. Returns false if the plan is not Open. */
  saveDraft(planId: string, draft: PlanDraft): Promise<boolean>;
  /** Open → Live for the draft with this journey ID. Returns false if nothing changed. */
  approve(planId: string, journeyId: string, who: string): Promise<boolean>;
  writeLabel(label: LabelInput): Promise<void>;
  /** When the owner last tapped Change on this plan (ISO time), or null. */
  lastChangeRequest(planId: string): Promise<string | null>;
}

const PLAN_COLUMNS =
  "id, territory_id, status, target_capture, summary, priorities, model, prompt_version, journey_id, approved_by, approved_at, updated_at";

function toPlan(r: Record<string, unknown>): PlanRow {
  return {
    ...(r as unknown as PlanRow),
    target_capture: Number(r.target_capture),
    approved_at: r.approved_at == null ? null : new Date(r.approved_at as string).toISOString(),
    updated_at: new Date(r.updated_at as string).toISOString(),
  };
}

function toFact(r: Record<string, unknown>): MarketFact {
  return { ...(r as unknown as MarketFact), value: r.value == null ? null : Number(r.value) };
}

// ------------------------------------------------------------------- SQL --

export type QueryFn = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

export class SqlPlanStore implements PlanStore {
  constructor(private readonly query: QueryFn) {}

  async loadPlan(planId: string) {
    const { rows } = await this.query(`select ${PLAN_COLUMNS} from public.plans where id = $1`, [planId]);
    return rows[0] ? toPlan(rows[0]) : null;
  }

  async loadFacts(territoryId: string) {
    const { rows } = await this.query(
      "select id, key, value, unit, wholesaler_id, competitor_id, source_label from public.market_facts where territory_id = $1",
      [territoryId],
    );
    return rows.map(toFact);
  }

  async saveDraft(planId: string, d: PlanDraft) {
    const { rows } = await this.query(
      `update public.plans set summary = $2, priorities = $3::jsonb, numbers = $4::jsonb,
         gap_split_coverage = $5, gap_split_share = $6, gap_split_spec = $7,
         gap_split_source = 'code: lib/model computePlanNumbers',
         model = $8, prompt_version = $9, journey_id = $10, updated_at = now()
       where id = $1 and status = 'open' returning id`,
      [planId, d.summary, JSON.stringify(d.priorities), JSON.stringify(d.numbers),
        d.gapSplit.coverage, d.gapSplit.share, d.gapSplit.spec, d.model, d.promptVersion, d.journeyId],
    );
    return rows.length === 1;
  }

  async approve(planId: string, journeyId: string, who: string) {
    const { rows } = await this.query(
      `update public.plans set status = 'live', approved_by = $3, approved_at = now(), updated_at = now()
       where id = $1 and status = 'open' and journey_id = $2 and summary is not null returning id`,
      [planId, journeyId, who],
    );
    return rows.length === 1;
  }

  async writeLabel(l: LabelInput) {
    await this.query(
      `insert into public.labels (kind, subject_table, subject_id, original_output, change, who, model, prompt_version, plan_id, journey_id)
       values ($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, $9, $10)`,
      [l.kind, l.subjectTable, l.subjectId, JSON.stringify(l.originalOutput),
        l.change == null ? null : JSON.stringify(l.change), l.who, l.model, l.promptVersion, l.planId, l.journeyId],
    );
  }

  async lastChangeRequest(planId: string) {
    const { rows } = await this.query(
      `select max(created_at) as at from public.labels
       where subject_table = 'plans' and subject_id = $1 and kind = 'change' and change ->> 'requested' = 'true'`,
      [planId],
    );
    const at = rows[0]?.at;
    return at == null ? null : new Date(at as string).toISOString();
  }
}

// -------------------------------------------------------------- Supabase --

export class SupabasePlanStore implements PlanStore {
  constructor(
    private readonly options: { url: string; serviceKey: string; fetch?: typeof fetch },
  ) {}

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
    if (!res.ok) {
      // Status only: a response body could echo request data.
      throw new Error(`plan store: ${path.split("?")[0]} returned HTTP ${res.status}`);
    }
    const text = await res.text();
    return text ? (JSON.parse(text) as Record<string, unknown>[]) : [];
  }

  async loadPlan(planId: string) {
    const rows = await this.rest(`plans?id=eq.${encodeURIComponent(planId)}&select=${PLAN_COLUMNS.replace(/ /g, "")}`);
    return rows[0] ? toPlan(rows[0]) : null;
  }

  async loadFacts(territoryId: string) {
    const rows = await this.rest(
      `market_facts?territory_id=eq.${encodeURIComponent(territoryId)}&select=id,key,value,unit,wholesaler_id,competitor_id,source_label`,
    );
    return rows.map(toFact);
  }

  async saveDraft(planId: string, d: PlanDraft) {
    const rows = await this.rest(`plans?id=eq.${encodeURIComponent(planId)}&status=eq.open`, {
      method: "PATCH",
      body: JSON.stringify({
        summary: d.summary,
        priorities: d.priorities,
        numbers: d.numbers,
        gap_split_coverage: d.gapSplit.coverage,
        gap_split_share: d.gapSplit.share,
        gap_split_spec: d.gapSplit.spec,
        gap_split_source: "code: lib/model computePlanNumbers",
        model: d.model,
        prompt_version: d.promptVersion,
        journey_id: d.journeyId,
        updated_at: new Date().toISOString(),
      }),
    });
    return rows.length === 1;
  }

  async approve(planId: string, journeyId: string, who: string) {
    const now = new Date().toISOString();
    const rows = await this.rest(
      `plans?id=eq.${encodeURIComponent(planId)}&status=eq.open&journey_id=eq.${encodeURIComponent(journeyId)}&summary=not.is.null`,
      { method: "PATCH", body: JSON.stringify({ status: "live", approved_by: who, approved_at: now, updated_at: now }) },
    );
    return rows.length === 1;
  }

  async writeLabel(l: LabelInput) {
    await this.rest("labels", {
      method: "POST",
      prefer: "return=minimal",
      body: JSON.stringify({
        kind: l.kind,
        subject_table: l.subjectTable,
        subject_id: l.subjectId,
        original_output: l.originalOutput,
        change: l.change,
        who: l.who,
        model: l.model,
        prompt_version: l.promptVersion,
        plan_id: l.planId,
        journey_id: l.journeyId,
      }),
    });
  }

  async lastChangeRequest(planId: string) {
    const rows = await this.rest(
      `labels?subject_table=eq.plans&subject_id=eq.${encodeURIComponent(planId)}&kind=eq.change&change->>requested=eq.true&select=created_at&order=created_at.desc&limit=1`,
    );
    return rows[0] ? new Date(rows[0].created_at as string).toISOString() : null;
  }
}

/** The server's store, from SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. */
export function defaultPlanStore(env: Record<string, string | undefined> = process.env): PlanStore {
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("plan store: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  return new SupabasePlanStore({ url, serviceKey });
}
