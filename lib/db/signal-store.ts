// Signals and their labels: the typed queries intake and structuring need (VX-05a).
//
// Same two implementations as the plan store: SupabaseSignalStore (PostgREST,
// service role, server side) and SqlSignalStore (plain SQL, used by the tests
// on an in-process Postgres with the real migrations and seed).
//
// Confirm and discard are conditional updates in code: only the person who
// sent the note can confirm it, only while it is still pending.

export type Gap = "coverage" | "share" | "spec";

export interface OutletRow {
  readonly id: string;
  readonly name: string;
  readonly town: string;
  readonly wholesaler_id: string;
}

export interface CompetitorRow {
  readonly id: string;
  readonly name: string;
}

export interface LivePlan {
  readonly id: string;
  readonly summary: string | null;
  readonly priorities: unknown;
}

export interface NewSignal {
  readonly territoryId: string;
  readonly outletId: string | null;
  readonly reportedBy: string;
  readonly source: "text" | "voice";
  readonly status: "pending" | "listed";
  readonly topic: string | null;
  readonly spec: string | null;
  readonly product: string | null;
  readonly competitorId: string | null;
  readonly signalTypes: readonly string[];
  readonly gaps: readonly Gap[];
  readonly summary: string;
  readonly originalQuote: string;
  readonly transcript: string | null;
  readonly language: string;
  readonly confidence: number;
  readonly suggestedOutletId: string | null;
  readonly suggestedGap: Gap | null;
  readonly journeyId: string;
  readonly model: string;
  readonly promptVersion: string;
}

export interface SignalRow {
  readonly id: string;
  readonly source?: string;
  readonly suggested_outlet_id?: string | null;
  readonly suggested_gap?: Gap | null;
  readonly updated_at?: string;
  readonly status: string;
  readonly reported_by: string;
  readonly outlet_id: string | null;
  readonly plan_id: string | null;
  readonly summary: string | null;
  readonly spec: string | null;
  readonly competitor_id: string | null;
  readonly signal_types: string[];
  readonly gaps: Gap[];
  readonly original_quote: string;
  readonly journey_id: string | null;
  readonly model: string | null;
  readonly prompt_version: string | null;
}

export interface SignalLabel {
  readonly kind: "confirm" | "correct" | "gap_correct" | "file";
  readonly signalId: string;
  readonly originalOutput: unknown;
  readonly change: unknown;
  readonly who: string;
  readonly model: string | null;
  readonly promptVersion: string | null;
  readonly planId: string | null;
  readonly journeyId: string;
}

/** Fields a correction rewrites. */
export interface SignalFields {
  readonly status: "pending" | "listed";
  readonly outletId: string | null;
  readonly topic: string | null;
  readonly spec: string | null;
  readonly product: string | null;
  readonly competitorId: string | null;
  readonly signalTypes: readonly string[];
  readonly gaps: readonly Gap[];
  readonly summary: string;
  readonly confidence: number;
  readonly suggestedOutletId: string | null;
  readonly suggestedGap: Gap | null;
  readonly model: string;
  readonly promptVersion: string;
}

export interface SignalStore {
  /** Outlets the reporter may name: one wholesaler's, or the whole territory's when null. */
  loadOutlets(territoryId: string, wholesalerId: string | null): Promise<OutletRow[]>;
  loadCompetitors(): Promise<CompetitorRow[]>;
  loadLivePlan(territoryId: string): Promise<LivePlan | null>;
  /** Topics already used in the territory (last 4 weeks), so "the same thing" gets the same key. */
  listRecentTopics(territoryId: string): Promise<string[]>;
  insertSignal(s: NewSignal): Promise<string>;
  /** A signal already made from this journey (one Slack message = one journey), or null. */
  findByJourney(journeyId: string): Promise<string | null>;
  loadSignal(id: string): Promise<SignalRow | null>;
  /** pending → confirmed, by its reporter, on the Live plan if there is one. False if nothing changed. */
  confirmSignal(id: string, who: string, planId: string | null): Promise<boolean>;
  /** pending → discarded, by its reporter. False if nothing changed. */
  discardSignal(id: string, who: string): Promise<boolean>;
  writeLabel(l: SignalLabel): Promise<void>;
  /** Rewrites a pending signal after a correction, by its reporter. False if nothing changed. */
  updateFields(id: string, who: string, f: SignalFields): Promise<boolean>;
  /** One-tap gap correction, by the reporter, while pending or confirmed. */
  setGaps(id: string, who: string, gaps: readonly Gap[]): Promise<boolean>;
  /** The reporter's pending signals, newest first. */
  listPendingBy(who: string): Promise<SignalRow[]>;
  /** When the reporter last tapped Correct on this signal (ISO), or null. */
  lastCorrectionRequest(signalId: string): Promise<string | null>;
  /** Notes listed for the owner, oldest first. */
  listListed(territoryId: string): Promise<SignalRow[]>;
  /** listed → confirmed on an outlet and a gap (the owner files it). False if nothing changed. */
  fileListed(id: string, outletId: string, gap: Gap, planId: string | null): Promise<boolean>;
}

const SIGNAL_COLUMNS =
  "id, source, status, reported_by, outlet_id, plan_id, summary, spec, competitor_id, signal_types, gaps, original_quote, suggested_outlet_id, suggested_gap, journey_id, model, prompt_version, updated_at";

function pgArray(r: unknown): string[] {
  if (Array.isArray(r)) return r as string[];
  if (typeof r === "string") return r.replace(/^\{|\}$/g, "").split(",").filter(Boolean);
  return [];
}

/** A Postgres array literal, so every driver passes it the same way. */
function pgArrayLiteral(values: readonly string[]): string {
  return `{${values.map((v) => `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`).join(",")}}`;
}

function toSignal(r: Record<string, unknown>): SignalRow {
  return {
    ...(r as unknown as SignalRow),
    signal_types: pgArray(r.signal_types),
    gaps: pgArray(r.gaps) as Gap[],
    updated_at: r.updated_at == null ? undefined : new Date(r.updated_at as string).toISOString(),
  };
}

// ------------------------------------------------------------------- SQL --

export type QueryFn = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

export class SqlSignalStore implements SignalStore {
  constructor(private readonly query: QueryFn) {}

  async loadOutlets(territoryId: string, wholesalerId: string | null) {
    const { rows } = wholesalerId
      ? await this.query("select id, name, town, wholesaler_id from public.outlets where territory_id = $1 and wholesaler_id = $2 order by name", [territoryId, wholesalerId])
      : await this.query("select id, name, town, wholesaler_id from public.outlets where territory_id = $1 order by name", [territoryId]);
    return rows as unknown as OutletRow[];
  }

  async loadCompetitors() {
    return (await this.query("select id, name from public.competitors order by name")).rows as unknown as CompetitorRow[];
  }

  async loadLivePlan(territoryId: string) {
    const { rows } = await this.query(
      "select id, summary, priorities from public.plans where territory_id = $1 and status = 'live' limit 1",
      [territoryId],
    );
    return (rows[0] as unknown as LivePlan) ?? null;
  }

  async listRecentTopics(territoryId: string) {
    const { rows } = await this.query(
      `select distinct topic from public.signals where territory_id = $1 and topic is not null
         and status in ('pending', 'confirmed') and heard_at >= now() - interval '28 days' order by topic limit 50`,
      [territoryId],
    );
    return rows.map((r) => String(r.topic));
  }

  async insertSignal(s: NewSignal) {
    const { rows } = await this.query(
      `insert into public.signals (territory_id, outlet_id, reported_by, source, status, topic, spec, product, competitor_id,
         signal_types, gaps, summary, original_quote, transcript, language, confidence, suggested_outlet_id, suggested_gap,
         journey_id, model, prompt_version)
       values ($1, $2, $3, $4, $5::public.signal_status, $6, $7, $8, $9, $10::text[], $11::public.gap_type[], $12, $13, $14, $15, $16, $17,
         $18::public.gap_type, $19, $20, $21)
       returning id`,
      [s.territoryId, s.outletId, s.reportedBy, s.source, s.status, s.topic, s.spec, s.product, s.competitorId,
        pgArrayLiteral(s.signalTypes), pgArrayLiteral(s.gaps), s.summary, s.originalQuote, s.transcript, s.language, s.confidence, s.suggestedOutletId,
        s.suggestedGap, s.journeyId, s.model, s.promptVersion],
    );
    return String(rows[0]!.id);
  }

  async findByJourney(journeyId: string) {
    const { rows } = await this.query("select id from public.signals where journey_id = $1 limit 1", [journeyId]);
    return rows[0] ? String(rows[0].id) : null;
  }

  async loadSignal(id: string) {
    const { rows } = await this.query(`select ${SIGNAL_COLUMNS} from public.signals where id = $1`, [id]);
    return rows[0] ? toSignal(rows[0]) : null;
  }

  async confirmSignal(id: string, who: string, planId: string | null) {
    const { rows } = await this.query(
      `update public.signals set status = 'confirmed', confirmed_at = now(), plan_id = $3, updated_at = now()
       where id = $1 and reported_by = $2 and status = 'pending' and outlet_id is not null returning id`,
      [id, who, planId],
    );
    return rows.length === 1;
  }

  async discardSignal(id: string, who: string) {
    const { rows } = await this.query(
      `update public.signals set status = 'discarded', updated_at = now()
       where id = $1 and reported_by = $2 and status = 'pending' returning id`,
      [id, who],
    );
    return rows.length === 1;
  }

  async writeLabel(l: SignalLabel) {
    await this.query(
      `insert into public.labels (kind, subject_table, subject_id, original_output, change, who, model, prompt_version, plan_id, journey_id)
       values ($1, 'signals', $2, $3::jsonb, $4::jsonb, $5, $6, $7, $8, $9)`,
      [l.kind, l.signalId, JSON.stringify(l.originalOutput), l.change == null ? null : JSON.stringify(l.change),
        l.who, l.model, l.promptVersion, l.planId, l.journeyId],
    );
  }

  async updateFields(id: string, who: string, f: SignalFields) {
    const { rows } = await this.query(
      `update public.signals set status = $3::public.signal_status, outlet_id = $4, topic = $5, spec = $6, product = $7,
         competitor_id = $8, signal_types = $9::text[], gaps = $10::public.gap_type[], summary = $11, confidence = $12,
         suggested_outlet_id = $13, suggested_gap = $14::public.gap_type, model = $15, prompt_version = $16, updated_at = now()
       where id = $1 and reported_by = $2 and status = 'pending' returning id`,
      [id, who, f.status, f.outletId, f.topic, f.spec, f.product, f.competitorId, pgArrayLiteral(f.signalTypes),
        pgArrayLiteral(f.gaps), f.summary, f.confidence, f.suggestedOutletId, f.suggestedGap, f.model, f.promptVersion],
    );
    return rows.length === 1;
  }

  async setGaps(id: string, who: string, gaps: readonly Gap[]) {
    const { rows } = await this.query(
      `update public.signals set gaps = $3::public.gap_type[], updated_at = now()
       where id = $1 and reported_by = $2 and status in ('pending', 'confirmed') returning id`,
      [id, who, pgArrayLiteral(gaps)],
    );
    return rows.length === 1;
  }

  async listPendingBy(who: string) {
    const { rows } = await this.query(
      `select ${SIGNAL_COLUMNS} from public.signals where reported_by = $1 and status = 'pending' order by updated_at desc limit 5`,
      [who],
    );
    return rows.map(toSignal);
  }

  async lastCorrectionRequest(signalId: string) {
    const { rows } = await this.query(
      `select max(created_at) as at from public.labels where subject_table = 'signals' and subject_id = $1
         and kind = 'correct' and change ->> 'requested' = 'true'`,
      [signalId],
    );
    const at = rows[0]?.at;
    return at == null ? null : new Date(at as string).toISOString();
  }

  async listListed(territoryId: string) {
    const { rows } = await this.query(
      `select ${SIGNAL_COLUMNS} from public.signals where territory_id = $1 and status = 'listed' order by created_at limit 20`,
      [territoryId],
    );
    return rows.map(toSignal);
  }

  async fileListed(id: string, outletId: string, gap: Gap, planId: string | null) {
    const { rows } = await this.query(
      `update public.signals set status = 'confirmed', outlet_id = $2, gaps = array[$3::public.gap_type], plan_id = $4,
         confirmed_at = now(), updated_at = now()
       where id = $1 and status = 'listed' returning id`,
      [id, outletId, gap, planId],
    );
    return rows.length === 1;
  }
}

// -------------------------------------------------------------- Supabase --

export class SupabaseSignalStore implements SignalStore {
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
    if (!res.ok) throw new Error(`signal store: ${path.split("?")[0]} returned HTTP ${res.status}`);
    const text = await res.text();
    return text ? (JSON.parse(text) as Record<string, unknown>[]) : [];
  }

  async loadOutlets(territoryId: string, wholesalerId: string | null) {
    const w = wholesalerId ? `&wholesaler_id=eq.${encodeURIComponent(wholesalerId)}` : "";
    return (await this.rest(`outlets?territory_id=eq.${encodeURIComponent(territoryId)}${w}&select=id,name,town,wholesaler_id&order=name`)) as unknown as OutletRow[];
  }

  async loadCompetitors() {
    return (await this.rest("competitors?select=id,name&order=name")) as unknown as CompetitorRow[];
  }

  async loadLivePlan(territoryId: string) {
    const rows = await this.rest(`plans?territory_id=eq.${encodeURIComponent(territoryId)}&status=eq.live&select=id,summary,priorities&limit=1`);
    return (rows[0] as unknown as LivePlan) ?? null;
  }

  async listRecentTopics(territoryId: string) {
    const since = new Date(Date.now() - 28 * 86_400_000).toISOString();
    const rows = await this.rest(
      `signals?territory_id=eq.${encodeURIComponent(territoryId)}&status=in.(pending,confirmed)&topic=not.is.null&heard_at=gte.${encodeURIComponent(since)}&select=topic&limit=500`,
    );
    return [...new Set(rows.map((r) => String(r.topic)))].sort().slice(0, 50);
  }

  async insertSignal(s: NewSignal) {
    const rows = await this.rest("signals?select=id", {
      method: "POST",
      body: JSON.stringify({
        territory_id: s.territoryId, outlet_id: s.outletId, reported_by: s.reportedBy, source: s.source, status: s.status,
        topic: s.topic, spec: s.spec, product: s.product, competitor_id: s.competitorId, signal_types: s.signalTypes,
        gaps: s.gaps, summary: s.summary, original_quote: s.originalQuote, transcript: s.transcript, language: s.language,
        confidence: s.confidence, suggested_outlet_id: s.suggestedOutletId, suggested_gap: s.suggestedGap,
        journey_id: s.journeyId, model: s.model, prompt_version: s.promptVersion,
      }),
    });
    return String(rows[0]!.id);
  }

  async findByJourney(journeyId: string) {
    const rows = await this.rest(`signals?journey_id=eq.${encodeURIComponent(journeyId)}&select=id&limit=1`);
    return rows[0] ? String(rows[0].id) : null;
  }

  async loadSignal(id: string) {
    const rows = await this.rest(`signals?id=eq.${encodeURIComponent(id)}&select=${SIGNAL_COLUMNS.replace(/ /g, "")}`);
    return rows[0] ? toSignal(rows[0]) : null;
  }

  async confirmSignal(id: string, who: string, planId: string | null) {
    const now = new Date().toISOString();
    const rows = await this.rest(
      `signals?id=eq.${encodeURIComponent(id)}&reported_by=eq.${encodeURIComponent(who)}&status=eq.pending&outlet_id=not.is.null`,
      { method: "PATCH", body: JSON.stringify({ status: "confirmed", confirmed_at: now, plan_id: planId, updated_at: now }) },
    );
    return rows.length === 1;
  }

  async discardSignal(id: string, who: string) {
    const rows = await this.rest(
      `signals?id=eq.${encodeURIComponent(id)}&reported_by=eq.${encodeURIComponent(who)}&status=eq.pending`,
      { method: "PATCH", body: JSON.stringify({ status: "discarded", updated_at: new Date().toISOString() }) },
    );
    return rows.length === 1;
  }

  async writeLabel(l: SignalLabel) {
    await this.rest("labels", {
      method: "POST",
      prefer: "return=minimal",
      body: JSON.stringify({
        kind: l.kind, subject_table: "signals", subject_id: l.signalId, original_output: l.originalOutput, change: l.change,
        who: l.who, model: l.model, prompt_version: l.promptVersion, plan_id: l.planId, journey_id: l.journeyId,
      }),
    });
  }

  async updateFields(id: string, who: string, f: SignalFields) {
    const rows = await this.rest(
      `signals?id=eq.${encodeURIComponent(id)}&reported_by=eq.${encodeURIComponent(who)}&status=eq.pending`,
      {
        method: "PATCH",
        body: JSON.stringify({
          status: f.status, outlet_id: f.outletId, topic: f.topic, spec: f.spec, product: f.product,
          competitor_id: f.competitorId, signal_types: f.signalTypes, gaps: f.gaps, summary: f.summary,
          confidence: f.confidence, suggested_outlet_id: f.suggestedOutletId, suggested_gap: f.suggestedGap,
          model: f.model, prompt_version: f.promptVersion, updated_at: new Date().toISOString(),
        }),
      },
    );
    return rows.length === 1;
  }

  async setGaps(id: string, who: string, gaps: readonly Gap[]) {
    const rows = await this.rest(
      `signals?id=eq.${encodeURIComponent(id)}&reported_by=eq.${encodeURIComponent(who)}&status=in.(pending,confirmed)`,
      { method: "PATCH", body: JSON.stringify({ gaps, updated_at: new Date().toISOString() }) },
    );
    return rows.length === 1;
  }

  async listPendingBy(who: string) {
    const rows = await this.rest(
      `signals?reported_by=eq.${encodeURIComponent(who)}&status=eq.pending&select=${SIGNAL_COLUMNS.replace(/ /g, "")}&order=updated_at.desc&limit=5`,
    );
    return rows.map(toSignal);
  }

  async lastCorrectionRequest(signalId: string) {
    const rows = await this.rest(
      `labels?subject_table=eq.signals&subject_id=eq.${encodeURIComponent(signalId)}&kind=eq.correct&change->>requested=eq.true&select=created_at&order=created_at.desc&limit=1`,
    );
    return rows[0] ? new Date(rows[0].created_at as string).toISOString() : null;
  }

  async listListed(territoryId: string) {
    const rows = await this.rest(
      `signals?territory_id=eq.${encodeURIComponent(territoryId)}&status=eq.listed&select=${SIGNAL_COLUMNS.replace(/ /g, "")}&order=created_at&limit=20`,
    );
    return rows.map(toSignal);
  }

  async fileListed(id: string, outletId: string, gap: Gap, planId: string | null) {
    const now = new Date().toISOString();
    const rows = await this.rest(`signals?id=eq.${encodeURIComponent(id)}&status=eq.listed`, {
      method: "PATCH",
      body: JSON.stringify({ status: "confirmed", outlet_id: outletId, gaps: [gap], plan_id: planId, confirmed_at: now, updated_at: now }),
    });
    return rows.length === 1;
  }
}

export function defaultSignalStore(env: Record<string, string | undefined> = process.env): SignalStore {
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("signal store: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  return new SupabaseSignalStore({ url, serviceKey });
}
