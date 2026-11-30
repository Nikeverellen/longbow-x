// Persona sessions (VX-09): every read made FOR a persona goes through the
// database as that persona, so the row-level security walls from VX-02 decide
// what comes back, whatever the message asked (rule 4, tests B1–B4, C4).
//
//   SupabasePersonaReader  signs a short-lived JWT (role "authenticated",
//                          claim "persona") with SUPABASE_JWT_SECRET and calls
//                          PostgREST with the anon key: RLS applies, the
//                          service role is never used for a persona's read
//   SqlPersonaReader       the same reads in SQL, run by the tests as the
//                          persona (role authenticated + JWT claim)
//
// Only reads live here. Writes stay on the server's own stores.

import { createHmac } from "node:crypto";

export interface PersonaReader {
  readonly personaId: string;
  outlets(): Promise<{ id: string; name: string; town: string; wholesaler_id: string }[]>;
  wholesalers(): Promise<{ id: string; name: string }[]>;
  signals(): Promise<{ id: string; outlet_id: string | null; topic: string | null; product: string | null; spec: string | null; gaps: string[]; status: string; summary: string | null; heard_at: string }[]>;
  patterns(): Promise<{ id: string; scope_level: string; wholesaler_id: string | null; topic: string; gap: string | null; outlet_count: number; status: string }[]>;
  patternSignals(): Promise<{ pattern_id: string; signal_id: string }[]>;
  brandOnlyFacts(): Promise<{ key: string; label: string; value: number | null; unit: string | null }[]>;
  /** Territory patterns that went up, above the floor (counts and region only). */
  brandPatternTotals(): Promise<{ region_label: string; segment: string; topic: string; gap: string; outlet_count: number; action_approved: boolean }[]>;
  /** Seeded market facts (distributor only). */
  marketFacts(): Promise<{ id: string; key: string; value: number | null; unit: string | null; wholesaler_id: string | null; competitor_id: string | null; source_label: string }[]>;
  /** The Live plan (distributor only). */
  livePlan(): Promise<{ id: string; target_capture: number; region_label: string } | null>;
  /** Approved actions the persona may see (rep: all approved; wholesaler: those addressed to her). */
  approvedActions(): Promise<{ id: string; gap: string; title: string; library_id: string | null; wholesaler_id: string | null; leading_indicator: string | null; decided_at: string | null }[]>;
  /** The playbook (distributor only). */
  plays(): Promise<{ id: string; title: string; gap: string; trigger: string; talk_track: string; evidence_tier: string; record_uses: number; record_kept: number }[]>;
  /** Approved actions above the floor, by library entry only (brand). */
  brandActionTotals(): Promise<{ region_label: string; segment: string; gap: string; action_kind: string; approved_at: string | null }[]>;
  /** Confirmed signals on a topic or spec, above the floor (counts and region only). */
  brandSignalTotals(topic?: string | null, spec?: string | null): Promise<{ region_label: string; segment: string; topic: string; spec: string | null; outlet_count: number }[]>;
}

const pgArray = (r: unknown): string[] =>
  Array.isArray(r) ? (r as string[]) : typeof r === "string" ? r.replace(/^\{|\}$/g, "").split(",").filter(Boolean) : [];

// ------------------------------------------------------------------- SQL --

/** Runs one query as the persona: role authenticated, JWT claim persona. */
export type RunAs = (persona: string, sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;

export class SqlPersonaReader implements PersonaReader {
  constructor(readonly personaId: string, private readonly runAs: RunAs) {}
  private q = (sql: string, params?: unknown[]) => this.runAs(this.personaId, sql, params);

  async outlets(): ReturnType<PersonaReader["outlets"]> {
    return (await this.q("select id, name, town, wholesaler_id from public.outlets order by name")) as never;
  }
  async wholesalers(): ReturnType<PersonaReader["wholesalers"]> {
    return (await this.q("select id, name from public.wholesalers order by name")) as never;
  }
  async signals(): ReturnType<PersonaReader["signals"]> {
    const rows = await this.q("select id, outlet_id, topic, product, spec, gaps, status, summary, heard_at from public.signals");
    return rows.map((r) => ({ ...(r as never as object), gaps: pgArray(r.gaps) })) as never;
  }
  async patterns(): ReturnType<PersonaReader["patterns"]> {
    return (await this.q("select id, scope_level, wholesaler_id, topic, gap, outlet_count, status from public.patterns")) as never;
  }
  async patternSignals(): ReturnType<PersonaReader["patternSignals"]> {
    return (await this.q("select pattern_id, signal_id from public.pattern_signals")) as never;
  }
  async brandOnlyFacts(): ReturnType<PersonaReader["brandOnlyFacts"]> {
    return (await this.q("select key, label, value::float8 as value, unit from public.brand_only_facts")) as never;
  }
  async brandPatternTotals(): ReturnType<PersonaReader["brandPatternTotals"]> {
    return (await this.q("select region_label, segment, topic, gap, outlet_count, action_approved from public.brand_pattern_totals()")) as never;
  }
  async marketFacts(): ReturnType<PersonaReader["marketFacts"]> {
    const rows = await this.q("select id, key, value::float8 as value, unit, wholesaler_id, competitor_id, source_label from public.market_facts");
    return rows as never;
  }
  async livePlan(): ReturnType<PersonaReader["livePlan"]> {
    const rows = await this.q("select id, target_capture::float8 as target_capture, region_label from public.plans where status = 'live' limit 1");
    return (rows[0] as never) ?? null;
  }
  async approvedActions(): ReturnType<PersonaReader["approvedActions"]> {
    return (await this.q("select id, gap, title, library_id, wholesaler_id, leading_indicator, decided_at from public.actions where status = 'approved' order by decided_at desc")) as never;
  }
  async plays(): ReturnType<PersonaReader["plays"]> {
    return (await this.q("select id, title, gap, trigger, talk_track, evidence_tier, record_uses, record_kept from public.plays order by id")) as never;
  }
  async brandActionTotals(): ReturnType<PersonaReader["brandActionTotals"]> {
    return (await this.q("select region_label, segment, gap, action_kind, approved_at from public.brand_action_totals()")) as never;
  }
  async brandSignalTotals(topic: string | null = null, spec: string | null = null): ReturnType<PersonaReader["brandSignalTotals"]> {
    return (await this.q("select region_label, segment, topic, spec, outlet_count from public.brand_signal_totals($1, $2, null)", [topic, spec])) as never;
  }
}

// -------------------------------------------------------------- Supabase --

function b64url(s: string | Buffer): string {
  return Buffer.from(s).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/** A short-lived HS256 JWT for one persona session. The secret never leaves the server. */
export function personaJwt(persona: string, secret: string, now = Math.floor(Date.now() / 1000), ttlSeconds = 60): string {
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(
    JSON.stringify({ role: "authenticated", aud: "authenticated", sub: `persona:${persona}`, persona, iat: now, exp: now + ttlSeconds }),
  );
  const sig = b64url(createHmac("sha256", secret).update(`${header}.${payload}`).digest());
  return `${header}.${payload}.${sig}`;
}

export class SupabasePersonaReader implements PersonaReader {
  constructor(
    readonly personaId: string,
    private readonly options: { url: string; anonKey: string; jwtSecret: string; fetch?: typeof fetch },
  ) {}

  private async rest(path: string, init: RequestInit = {}): Promise<Record<string, unknown>[]> {
    const doFetch = this.options.fetch ?? fetch;
    const res = await doFetch(`${this.options.url.replace(/\/$/, "")}/rest/v1/${path}`, {
      ...init,
      headers: {
        apikey: this.options.anonKey,
        Authorization: `Bearer ${personaJwt(this.personaId, this.options.jwtSecret)}`,
        "Content-Type": "application/json",
      },
    });
    if (!res.ok) throw new Error(`persona session: ${path.split("?")[0]} returned HTTP ${res.status}`);
    const text = await res.text();
    return text ? (JSON.parse(text) as Record<string, unknown>[]) : [];
  }
  private rpc = (fn: string, args: Record<string, unknown> = {}) => this.rest(`rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });

  async outlets(): ReturnType<PersonaReader["outlets"]> {
    return (await this.rest("outlets?select=id,name,town,wholesaler_id&order=name")) as never;
  }
  async wholesalers(): ReturnType<PersonaReader["wholesalers"]> {
    return (await this.rest("wholesalers?select=id,name&order=name")) as never;
  }
  async signals(): ReturnType<PersonaReader["signals"]> {
    const rows = await this.rest("signals?select=id,outlet_id,topic,product,spec,gaps,status,summary,heard_at");
    return rows.map((r) => ({ ...(r as object), gaps: pgArray(r.gaps) })) as never;
  }
  async patterns(): ReturnType<PersonaReader["patterns"]> {
    return (await this.rest("patterns?select=id,scope_level,wholesaler_id,topic,gap,outlet_count,status")) as never;
  }
  async patternSignals(): ReturnType<PersonaReader["patternSignals"]> {
    return (await this.rest("pattern_signals?select=pattern_id,signal_id")) as never;
  }
  async brandOnlyFacts(): ReturnType<PersonaReader["brandOnlyFacts"]> {
    return (await this.rest("brand_only_facts?select=key,label,value,unit")) as never;
  }
  async brandPatternTotals(): ReturnType<PersonaReader["brandPatternTotals"]> {
    return (await this.rpc("brand_pattern_totals")) as never;
  }
  async marketFacts(): ReturnType<PersonaReader["marketFacts"]> {
    const rows = await this.rest("market_facts?select=id,key,value,unit,wholesaler_id,competitor_id,source_label");
    return rows.map((r) => ({ ...(r as object), value: r.value == null ? null : Number(r.value) })) as never;
  }
  async livePlan(): ReturnType<PersonaReader["livePlan"]> {
    const rows = await this.rest("plans?status=eq.live&select=id,target_capture,region_label&limit=1");
    return rows[0] ? ({ ...(rows[0] as object), target_capture: Number(rows[0].target_capture) } as never) : null;
  }
  async approvedActions(): ReturnType<PersonaReader["approvedActions"]> {
    return (await this.rest("actions?status=eq.approved&select=id,gap,title,library_id,wholesaler_id,leading_indicator,decided_at&order=decided_at.desc")) as never;
  }
  async plays(): ReturnType<PersonaReader["plays"]> {
    return (await this.rest("plays?select=id,title,gap,trigger,talk_track,evidence_tier,record_uses,record_kept&order=id")) as never;
  }
  async brandActionTotals(): ReturnType<PersonaReader["brandActionTotals"]> {
    return (await this.rpc("brand_action_totals")) as never;
  }
  async brandSignalTotals(topic: string | null = null, spec: string | null = null): ReturnType<PersonaReader["brandSignalTotals"]> {
    return (await this.rpc("brand_signal_totals", { p_topic: topic, p_spec: spec, p_since: null })) as never;
  }
}

/** A reader for one persona, from SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_JWT_SECRET. */
export function personaReaderFactory(env: Record<string, string | undefined> = process.env): (persona: string) => PersonaReader {
  const url = env.SUPABASE_URL;
  const anonKey = env.SUPABASE_ANON_KEY;
  const jwtSecret = env.SUPABASE_JWT_SECRET;
  if (!url || !anonKey || !jwtSecret) {
    throw new Error("persona session: SUPABASE_URL, SUPABASE_ANON_KEY and SUPABASE_JWT_SECRET must be set");
  }
  return (persona) => new SupabasePersonaReader(persona, { url, anonKey, jwtSecret });
}
