// Standing rules and the messages they hold (VX-14, A9). Server side.

export interface RuleRow {
  readonly id: string;
  readonly scope_kind: "outlet" | "account" | "tier";
  readonly outlet_id: string | null;
  readonly wholesaler_id: string | null;
  readonly status: "pending" | "active" | "removed";
  readonly original_words: string;
  readonly understood_as: string | null;
  readonly journey_id: string | null;
}

export interface HeldRow {
  readonly id: string;
  readonly rule_id: string;
  readonly outlet_id: string;
  readonly to_persona: string;
  readonly kind: string;
  readonly text: string;
  readonly blocks: unknown;
  readonly status: string;
  readonly journey_id: string | null;
}

export type RuleLabelKind = "rule_confirm" | "rule_remove" | "send" | "edit" | "drop";

export interface RuleStore {
  insertPendingRule(r: { outletId: string; originalWords: string; understoodAs: string; setBy: string; journeyId: string }): Promise<string>;
  loadRule(id: string): Promise<RuleRow | null>;
  activate(id: string): Promise<boolean>;
  /** pending → removed (cancelled), or active → removed (lifted), with who and the words. */
  remove(id: string, who: string, words: string, from: "pending" | "active"): Promise<boolean>;
  /** Active rules covering this outlet (outlet scope, or account scope on the outlet or its wholesaler). */
  activeFor(outletId: string, wholesalerId: string | null): Promise<RuleRow[]>;
  insertHeld(h: { ruleId: string; outletId: string; toPersona: string; kind: "briefing" | "offer" | "other"; text: string; blocks: unknown; status: "held" | "blocked"; journeyId: string }): Promise<string>;
  loadHeld(id: string): Promise<HeldRow | null>;
  /** held → sent / edited / dropped, by the owner. */
  decideHeld(id: string, status: "sent" | "edited" | "dropped", who: string, finalText: string | null): Promise<boolean>;
  /** Held messages waiting for an edit text (the owner tapped Edit since), newest first. */
  listHeld(): Promise<HeldRow[]>;
  lastEditRequest(heldId: string): Promise<string | null>;
  writeLabel(l: { kind: RuleLabelKind; subjectTable: "standing_rule" | "held_messages"; subjectId: string; originalOutput: unknown; change: unknown; who: string; planId: string | null; journeyId: string }): Promise<void>;
  livePlanId(): Promise<string | null>;
}

export type QueryFn = (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;

const RULE_COLS = "id, scope_kind, outlet_id, wholesaler_id, status, original_words, understood_as, journey_id";
const HELD_COLS = "id, rule_id, outlet_id, to_persona, kind, text, blocks, status, journey_id";

export class SqlRuleStore implements RuleStore {
  constructor(private readonly query: QueryFn) {}

  async insertPendingRule(r: Parameters<RuleStore["insertPendingRule"]>[0]) {
    const { rows } = await this.query(
      `insert into public.standing_rule (scope_kind, outlet_id, effect, status, original_words, understood_as, set_by, journey_id)
       values ('outlet', $1, 'hold_until_approved', 'pending', $2, $3, $4, $5) returning id`,
      [r.outletId, r.originalWords, r.understoodAs, r.setBy, r.journeyId],
    );
    return String(rows[0]!.id);
  }
  async loadRule(id: string) {
    return ((await this.query(`select ${RULE_COLS} from public.standing_rule where id = $1`, [id])).rows[0] as never) ?? null;
  }
  async activate(id: string) {
    return (await this.query("update public.standing_rule set status = 'active', confirmed_at = now() where id = $1 and status = 'pending' returning id", [id])).rows.length === 1;
  }
  async remove(id: string, who: string, words: string, from: "pending" | "active") {
    return (
      await this.query(
        "update public.standing_rule set status = 'removed', removed_by = $2, removed_at = now(), removal_words = $3 where id = $1 and status = $4::public.rule_status returning id",
        [id, who, words, from],
      )
    ).rows.length === 1;
  }
  async activeFor(outletId: string, wholesalerId: string | null) {
    return (
      await this.query(
        `select ${RULE_COLS} from public.standing_rule where status = 'active' and (
           (scope_kind = 'outlet' and outlet_id = $1) or (scope_kind = 'account' and (outlet_id = $1 or wholesaler_id = $2)))`,
        [outletId, wholesalerId],
      )
    ).rows as never;
  }
  async insertHeld(h: Parameters<RuleStore["insertHeld"]>[0]) {
    const { rows } = await this.query(
      `insert into public.held_messages (rule_id, outlet_id, to_persona, kind, text, blocks, status, journey_id)
       values ($1, $2, $3, $4, $5, $6::jsonb, $7, $8) returning id`,
      [h.ruleId, h.outletId, h.toPersona, h.kind, h.text, h.blocks == null ? null : JSON.stringify(h.blocks), h.status, h.journeyId],
    );
    return String(rows[0]!.id);
  }
  async loadHeld(id: string) {
    return ((await this.query(`select ${HELD_COLS} from public.held_messages where id = $1`, [id])).rows[0] as never) ?? null;
  }
  async decideHeld(id: string, status: "sent" | "edited" | "dropped", who: string, finalText: string | null) {
    return (
      await this.query(
        "update public.held_messages set status = $2, decided_by = $3, decided_at = now(), final_text = $4 where id = $1 and status = 'held' returning id",
        [id, status, who, finalText],
      )
    ).rows.length === 1;
  }
  async listHeld() {
    return (await this.query(`select ${HELD_COLS} from public.held_messages where status = 'held' order by created_at desc limit 10`)).rows as never;
  }
  async lastEditRequest(heldId: string) {
    const at = (await this.query("select max(created_at) as at from public.labels where subject_table = 'held_messages' and subject_id = $1 and kind = 'edit' and change ->> 'requested' = 'true'", [heldId])).rows[0]?.at;
    return at == null ? null : new Date(at as string).toISOString();
  }
  async writeLabel(l: Parameters<RuleStore["writeLabel"]>[0]) {
    await this.query(
      `insert into public.labels (kind, subject_table, subject_id, original_output, change, who, model, prompt_version, plan_id, journey_id)
       values ($1, $2, $3, $4::jsonb, $5::jsonb, $6, 'code', 'gate/standing-rule-v1', $7, $8)`,
      [l.kind, l.subjectTable, l.subjectId, JSON.stringify(l.originalOutput), l.change == null ? null : JSON.stringify(l.change), l.who, l.planId, l.journeyId],
    );
  }
  async livePlanId() {
    const r = (await this.query("select id from public.plans where status = 'live' limit 1")).rows[0];
    return r ? String(r.id) : null;
  }
}

export class SupabaseRuleStore implements RuleStore {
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
    if (!res.ok) throw new Error(`rule store: ${path.split("?")[0]} returned HTTP ${res.status}`);
    const text = await res.text();
    return text ? (JSON.parse(text) as Record<string, unknown>[]) : [];
  }
  private now = () => new Date().toISOString();

  async insertPendingRule(r: Parameters<RuleStore["insertPendingRule"]>[0]) {
    const rows = await this.rest("standing_rule?select=id", {
      method: "POST",
      body: JSON.stringify({ scope_kind: "outlet", outlet_id: r.outletId, effect: "hold_until_approved", status: "pending", original_words: r.originalWords, understood_as: r.understoodAs, set_by: r.setBy, journey_id: r.journeyId }),
    });
    return String(rows[0]!.id);
  }
  async loadRule(id: string) {
    return ((await this.rest(`standing_rule?id=eq.${id}&select=${RULE_COLS.replace(/ /g, "")}`))[0] as never) ?? null;
  }
  async activate(id: string) {
    return (await this.rest(`standing_rule?id=eq.${id}&status=eq.pending`, { method: "PATCH", body: JSON.stringify({ status: "active", confirmed_at: this.now() }) })).length === 1;
  }
  async remove(id: string, who: string, words: string, from: "pending" | "active") {
    return (await this.rest(`standing_rule?id=eq.${id}&status=eq.${from}`, { method: "PATCH", body: JSON.stringify({ status: "removed", removed_by: who, removed_at: this.now(), removal_words: words }) })).length === 1;
  }
  async activeFor(outletId: string, wholesalerId: string | null) {
    const o = encodeURIComponent(outletId);
    const w = wholesalerId ? `,and(scope_kind.eq.account,wholesaler_id.eq.${encodeURIComponent(wholesalerId)})` : "";
    return (await this.rest(`standing_rule?status=eq.active&or=(and(scope_kind.eq.outlet,outlet_id.eq.${o}),and(scope_kind.eq.account,outlet_id.eq.${o})${w})&select=${RULE_COLS.replace(/ /g, "")}`)) as never;
  }
  async insertHeld(h: Parameters<RuleStore["insertHeld"]>[0]) {
    const rows = await this.rest("held_messages?select=id", {
      method: "POST",
      body: JSON.stringify({ rule_id: h.ruleId, outlet_id: h.outletId, to_persona: h.toPersona, kind: h.kind, text: h.text, blocks: h.blocks ?? null, status: h.status, journey_id: h.journeyId }),
    });
    return String(rows[0]!.id);
  }
  async loadHeld(id: string) {
    return ((await this.rest(`held_messages?id=eq.${id}&select=${HELD_COLS.replace(/ /g, "")}`))[0] as never) ?? null;
  }
  async decideHeld(id: string, status: "sent" | "edited" | "dropped", who: string, finalText: string | null) {
    return (await this.rest(`held_messages?id=eq.${id}&status=eq.held`, { method: "PATCH", body: JSON.stringify({ status, decided_by: who, decided_at: this.now(), final_text: finalText }) })).length === 1;
  }
  async listHeld() {
    return (await this.rest(`held_messages?status=eq.held&select=${HELD_COLS.replace(/ /g, "")}&order=created_at.desc&limit=10`)) as never;
  }
  async lastEditRequest(heldId: string) {
    const rows = await this.rest(`labels?subject_table=eq.held_messages&subject_id=eq.${heldId}&kind=eq.edit&change->>requested=eq.true&select=created_at&order=created_at.desc&limit=1`);
    return rows[0] ? new Date(rows[0].created_at as string).toISOString() : null;
  }
  async writeLabel(l: Parameters<RuleStore["writeLabel"]>[0]) {
    await this.rest("labels", {
      method: "POST",
      prefer: "return=minimal",
      body: JSON.stringify({ kind: l.kind, subject_table: l.subjectTable, subject_id: l.subjectId, original_output: l.originalOutput, change: l.change, who: l.who, model: "code", prompt_version: "gate/standing-rule-v1", plan_id: l.planId, journey_id: l.journeyId }),
    });
  }
  async livePlanId() {
    const rows = await this.rest("plans?status=eq.live&select=id&limit=1");
    return rows[0] ? String(rows[0].id) : null;
  }
}

export function defaultRuleStore(env: Record<string, string | undefined> = process.env): RuleStore {
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("rule store: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set");
  return new SupabaseRuleStore({ url, serviceKey });
}
