// Actions, the action library, plays and action labels (VX-06b). SQL for the
// tests, PostgREST for the server.

import type { Gap } from "../model/pattern";

export interface LibraryEntry {
  readonly id: string;
  readonly name: string;
  readonly components: string[];
  readonly gap: Gap;
  readonly evidence_tier: "generic" | "theirs";
  readonly leading_indicator: string;
  readonly outcome_metric: string;
}

export interface Play {
  readonly id: string;
  readonly title: string;
  readonly gap: Gap;
  readonly trigger: string;
  readonly talk_track: string;
  readonly evidence_tier: "generic" | "theirs";
  readonly record_uses: number;
  readonly record_kept: number;
}

export interface ActionRow {
  readonly id: string;
  readonly plan_id: string;
  readonly pattern_id: string | null;
  readonly library_id: string | null;
  readonly gap: Gap;
  readonly title: string;
  readonly status: "proposed" | "approved" | "rejected" | "changed";
  readonly owner_persona_id: string | null;
  readonly evidence_tier: string | null;
  readonly leading_indicator: string | null;
  readonly baseline: number | null;
  readonly baseline_source: string | null;
  readonly outcome_metric: string | null;
  readonly decided_by: string | null;
  readonly decided_at: string | null;
  readonly model: string | null;
  readonly prompt_version: string | null;
  readonly journey_id: string | null;
  readonly updated_at: string;
}

export interface NewAction {
  readonly planId: string;
  readonly patternId: string;
  readonly libraryId: string | null;
  readonly gap: Gap;
  readonly title: string;
  readonly ownerPersonaId: string;
  readonly evidenceTier: "generic" | "theirs" | null;
  readonly leadingIndicator: string;
  readonly baseline: number;
  readonly baselineSource: string;
  readonly outcomeMetric: string;
  readonly model: string;
  readonly promptVersion: string;
  readonly journeyId: string;
}

export interface ActionLabel {
  readonly kind: "approve" | "reject" | "change";
  readonly actionId: string;
  readonly originalOutput: unknown;
  readonly change: unknown;
  readonly who: string;
  readonly model: string | null;
  readonly promptVersion: string | null;
  readonly planId: string;
  readonly journeyId: string;
}

export interface ActionStore {
  libraryFor(gap: Gap): Promise<LibraryEntry | null>;
  playsFor(gap: Gap): Promise<Play[]>;
  /** Every action ever proposed for this pattern, newest first. */
  actionsForPattern(patternId: string): Promise<ActionRow[]>;
  insertAction(a: NewAction): Promise<string>;
  loadAction(id: string): Promise<ActionRow | null>;
  /** proposed → approved / rejected, by `who`. False if nothing changed. */
  decide(id: string, status: "approved" | "rejected", who: string): Promise<boolean>;
  /** A proposed action's baseline follows its pattern's code count until it's decided. */
  setBaseline(id: string, baseline: number): Promise<boolean>;
  /** Rewrites a proposed action's title (the owner's Change). */
  retitle(id: string, title: string): Promise<boolean>;
  writeLabel(l: ActionLabel): Promise<void>;
  /** When the owner last tapped Change on this action (ISO), or null. */
  lastChangeRequest(actionId: string): Promise<string | null>;
  /** Proposed actions, newest first. */
  listProposed(planId: string): Promise<ActionRow[]>;
  /** The pattern's outlet count when this action was rejected (from its reject label), or null. */
  outletCountAtReject(actionId: string): Promise<number | null>;
  /** The original quotes of these signals. */
  quotes(signalIds: readonly string[]): Promise<string[]>;
}

const ACTION_COLUMNS =
  "id, plan_id, pattern_id, library_id, gap, title, status, owner_persona_id, evidence_tier, leading_indicator, baseline, baseline_source, outcome_metric, decided_by, decided_at, model, prompt_version, journey_id, updated_at";

const toAction = (r: Record<string, unknown>): ActionRow => ({
  ...(r as unknown as ActionRow),
  baseline: r.baseline == null ? null : Number(r.baseline),
  decided_at: r.decided_at == null ? null : new Date(r.decided_at as string).toISOString(),
  updated_at: new Date(r.updated_at as string).toISOString(),
});

const pgArray = (r: unknown): string[] =>
  Array.isArray(r) ? (r as string[]) : typeof r === "string" ? r.replace(/^\{|\}$/g, "").split(",").filter(Boolean).map((x) => x.replace(/^"|"$/g, "")) : [];

// ------------------------------------------------------------------- SQL --

export type QueryFn = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

export class SqlActionStore implements ActionStore {
  constructor(private readonly query: QueryFn) {}

  async libraryFor(gap: Gap) {
    const { rows } = await this.query("select * from public.action_library where gap = $1 order by id limit 1", [gap]);
    return rows[0] ? ({ ...(rows[0] as unknown as LibraryEntry), components: pgArray(rows[0].components) }) : null;
  }

  async playsFor(gap: Gap) {
    return (await this.query("select id, title, gap, trigger, talk_track, evidence_tier, record_uses, record_kept from public.plays where gap = $1 order by id", [gap])).rows as unknown as Play[];
  }

  async actionsForPattern(patternId: string) {
    const { rows } = await this.query(`select ${ACTION_COLUMNS} from public.actions where pattern_id = $1 order by created_at desc`, [patternId]);
    return rows.map(toAction);
  }

  async insertAction(a: NewAction) {
    const { rows } = await this.query(
      `insert into public.actions (plan_id, pattern_id, library_id, gap, title, owner_persona_id, evidence_tier, leading_indicator,
         baseline, baseline_source, outcome_metric, model, prompt_version, journey_id)
       values ($1, $2, $3, $4::public.gap_type, $5, $6, $7::public.evidence_tier, $8, $9, $10, $11, $12, $13, $14) returning id`,
      [a.planId, a.patternId, a.libraryId, a.gap, a.title, a.ownerPersonaId, a.evidenceTier, a.leadingIndicator,
        a.baseline, a.baselineSource, a.outcomeMetric, a.model, a.promptVersion, a.journeyId],
    );
    return String(rows[0]!.id);
  }

  async loadAction(id: string) {
    const { rows } = await this.query(`select ${ACTION_COLUMNS} from public.actions where id = $1`, [id]);
    return rows[0] ? toAction(rows[0]) : null;
  }

  async decide(id: string, status: "approved" | "rejected", who: string) {
    const { rows } = await this.query(
      `update public.actions set status = $2::public.action_status, decided_by = $3, decided_at = now(), updated_at = now()
       where id = $1 and status = 'proposed' returning id`,
      [id, status, who],
    );
    return rows.length === 1;
  }

  async setBaseline(id: string, baseline: number) {
    const { rows } = await this.query(
      "update public.actions set baseline = $2, updated_at = now() where id = $1 and status = 'proposed' returning id",
      [id, baseline],
    );
    return rows.length === 1;
  }

  async retitle(id: string, title: string) {
    const { rows } = await this.query(
      "update public.actions set title = $2, updated_at = now() where id = $1 and status = 'proposed' returning id",
      [id, title],
    );
    return rows.length === 1;
  }

  async writeLabel(l: ActionLabel) {
    await this.query(
      `insert into public.labels (kind, subject_table, subject_id, original_output, change, who, model, prompt_version, plan_id, journey_id)
       values ($1, 'actions', $2, $3::jsonb, $4::jsonb, $5, $6, $7, $8, $9)`,
      [l.kind, l.actionId, JSON.stringify(l.originalOutput), l.change == null ? null : JSON.stringify(l.change), l.who, l.model, l.promptVersion, l.planId, l.journeyId],
    );
  }

  async lastChangeRequest(actionId: string) {
    const { rows } = await this.query(
      `select max(created_at) as at from public.labels where subject_table = 'actions' and subject_id = $1
         and kind = 'change' and change ->> 'requested' = 'true'`,
      [actionId],
    );
    const at = rows[0]?.at;
    return at == null ? null : new Date(at as string).toISOString();
  }

  async listProposed(planId: string) {
    const { rows } = await this.query(`select ${ACTION_COLUMNS} from public.actions where plan_id = $1 and status = 'proposed' order by created_at desc`, [planId]);
    return rows.map(toAction);
  }

  async outletCountAtReject(actionId: string) {
    const { rows } = await this.query(
      `select (original_output ->> 'outlet_count')::int as n from public.labels
       where subject_table = 'actions' and subject_id = $1 and kind = 'reject' order by created_at desc limit 1`,
      [actionId],
    );
    return rows[0]?.n == null ? null : Number(rows[0].n);
  }

  async quotes(signalIds: readonly string[]) {
    if (!signalIds.length) return [];
    const { rows } = await this.query("select original_quote from public.signals where id = any($1::uuid[]) order by heard_at desc", [`{${signalIds.join(",")}}`]);
    return rows.map((r) => String(r.original_quote));
  }
}

// -------------------------------------------------------------- Supabase --

export class SupabaseActionStore implements ActionStore {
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
    if (!res.ok) throw new Error(`action store: ${path.split("?")[0]} returned HTTP ${res.status}`);
    const text = await res.text();
    return text ? (JSON.parse(text) as Record<string, unknown>[]) : [];
  }

  async libraryFor(gap: Gap) {
    const rows = await this.rest(`action_library?gap=eq.${gap}&order=id&limit=1`);
    return rows[0] ? ({ ...(rows[0] as unknown as LibraryEntry), components: pgArray(rows[0].components) }) : null;
  }

  async playsFor(gap: Gap) {
    return (await this.rest(`plays?gap=eq.${gap}&select=id,title,gap,trigger,talk_track,evidence_tier,record_uses,record_kept&order=id`)) as unknown as Play[];
  }

  async actionsForPattern(patternId: string) {
    return (await this.rest(`actions?pattern_id=eq.${patternId}&select=${ACTION_COLUMNS.replace(/ /g, "")}&order=created_at.desc`)).map(toAction);
  }

  async insertAction(a: NewAction) {
    const rows = await this.rest("actions?select=id", {
      method: "POST",
      body: JSON.stringify({
        plan_id: a.planId, pattern_id: a.patternId, library_id: a.libraryId, gap: a.gap, title: a.title,
        owner_persona_id: a.ownerPersonaId, evidence_tier: a.evidenceTier, leading_indicator: a.leadingIndicator,
        baseline: a.baseline, baseline_source: a.baselineSource, outcome_metric: a.outcomeMetric,
        model: a.model, prompt_version: a.promptVersion, journey_id: a.journeyId,
      }),
    });
    return String(rows[0]!.id);
  }

  async loadAction(id: string) {
    const rows = await this.rest(`actions?id=eq.${id}&select=${ACTION_COLUMNS.replace(/ /g, "")}`);
    return rows[0] ? toAction(rows[0]) : null;
  }

  async decide(id: string, status: "approved" | "rejected", who: string) {
    const now = new Date().toISOString();
    const rows = await this.rest(`actions?id=eq.${id}&status=eq.proposed`, {
      method: "PATCH",
      body: JSON.stringify({ status, decided_by: who, decided_at: now, updated_at: now }),
    });
    return rows.length === 1;
  }

  async setBaseline(id: string, baseline: number) {
    const rows = await this.rest(`actions?id=eq.${id}&status=eq.proposed`, {
      method: "PATCH",
      body: JSON.stringify({ baseline, updated_at: new Date().toISOString() }),
    });
    return rows.length === 1;
  }

  async retitle(id: string, title: string) {
    const rows = await this.rest(`actions?id=eq.${id}&status=eq.proposed`, {
      method: "PATCH",
      body: JSON.stringify({ title, updated_at: new Date().toISOString() }),
    });
    return rows.length === 1;
  }

  async writeLabel(l: ActionLabel) {
    await this.rest("labels", {
      method: "POST",
      prefer: "return=minimal",
      body: JSON.stringify({
        kind: l.kind, subject_table: "actions", subject_id: l.actionId, original_output: l.originalOutput, change: l.change,
        who: l.who, model: l.model, prompt_version: l.promptVersion, plan_id: l.planId, journey_id: l.journeyId,
      }),
    });
  }

  async lastChangeRequest(actionId: string) {
    const rows = await this.rest(
      `labels?subject_table=eq.actions&subject_id=eq.${actionId}&kind=eq.change&change->>requested=eq.true&select=created_at&order=created_at.desc&limit=1`,
    );
    return rows[0] ? new Date(rows[0].created_at as string).toISOString() : null;
  }

  async listProposed(planId: string) {
    return (await this.rest(`actions?plan_id=eq.${encodeURIComponent(planId)}&status=eq.proposed&select=${ACTION_COLUMNS.replace(/ /g, "")}&order=created_at.desc`)).map(toAction);
  }

  async outletCountAtReject(actionId: string) {
    const rows = await this.rest(
      `labels?subject_table=eq.actions&subject_id=eq.${actionId}&kind=eq.reject&select=original_output&order=created_at.desc&limit=1`,
    );
    const n = (rows[0]?.original_output as { outlet_count?: unknown } | undefined)?.outlet_count;
    return n == null ? null : Number(n);
  }

  async quotes(signalIds: readonly string[]) {
    if (!signalIds.length) return [];
    const rows = await this.rest(`signals?id=in.(${signalIds.join(",")})&select=original_quote&order=heard_at.desc`);
    return rows.map((r) => String(r.original_quote));
  }
}

export function defaultActionStore(env: Record<string, string | undefined> = process.env): ActionStore {
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("action store: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  return new SupabaseActionStore({ url, serviceKey });
}
