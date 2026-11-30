/**
 * Trace rows: one per model call, written by the router. The row matches the
 * `traces` table from VX-02 (supabase/migrations). Traces never hold prompt or
 * answer text, only who called what, which model answered, and what it cost.
 */
import type { AgentName, RouteName } from "./config";

export interface TraceRow {
  id: string;
  journey_id: string;
  agent: AgentName;
  /** "transcribe" for voice-to-text, otherwise the language-model route. */
  route: RouteName | "transcribe";
  /** The model that answered (from the response when the provider reports it). */
  model: string;
  prompt_version: string;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd: number | null;
  /** Seconds of audio, for voice-to-text calls (otherwise absent). */
  audio_seconds?: number | null;
  latency_ms: number;
  created_at: string;
}

export interface TraceSink {
  write(row: TraceRow): Promise<void>;
}

/** Keeps rows in memory. For tests and local runs. */
export class InMemoryTraceSink implements TraceSink {
  readonly rows: TraceRow[] = [];
  async write(row: TraceRow): Promise<void> {
    this.rows.push(row);
  }
}

/**
 * Writes rows to the Supabase `traces` table through its REST API (PostgREST),
 * so no extra client library is needed. Use a server-side key; it never leaves
 * the server and is never logged.
 */
export class SupabaseTraceSink implements TraceSink {
  constructor(
    private readonly options: {
      url: string;
      serviceKey: string;
      table?: string;
      fetch?: typeof fetch;
    },
  ) {}

  async write(row: TraceRow): Promise<void> {
    const table = this.options.table ?? "traces";
    const doFetch = this.options.fetch ?? fetch;
    const res = await doFetch(`${this.options.url.replace(/\/$/, "")}/rest/v1/${table}`, {
      method: "POST",
      headers: {
        apikey: this.options.serviceKey,
        Authorization: `Bearer ${this.options.serviceKey}`,
        "Content-Type": "application/json",
        Prefer: "return=minimal",
      },
      body: JSON.stringify(row),
    });
    if (!res.ok) {
      // Status only: the response body could echo request data.
      throw new Error(`trace write failed: ${table} returned HTTP ${res.status}`);
    }
  }
}

/** Prints the row (no prompt text, no secrets). Local development fallback only. */
export class ConsoleTraceSink implements TraceSink {
  async write(row: TraceRow): Promise<void> {
    console.info(`[trace] ${JSON.stringify(row)}`);
  }
}

let defaultSink: TraceSink | undefined;

/**
 * The sink the router uses when a caller passes none.
 * - SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY set: the Supabase `traces` table.
 * - Otherwise on Vercel: throws, because a model call without a stored trace breaks C5.
 * - Otherwise (local): prints rows to the console.
 */
export function getDefaultTraceSink(env: Record<string, string | undefined> = process.env): TraceSink {
  if (defaultSink) return defaultSink;
  const url = env.SUPABASE_URL;
  const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && serviceKey) {
    defaultSink = new SupabaseTraceSink({ url, serviceKey });
  } else if (env.VERCEL) {
    throw new Error(
      "No trace sink: set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY so every model call is traced",
    );
  } else {
    defaultSink = new ConsoleTraceSink();
  }
  return defaultSink;
}

/** Replace the default sink (tests). Pass undefined to reset. */
export function setDefaultTraceSink(sink: TraceSink | undefined): void {
  defaultSink = sink;
}
