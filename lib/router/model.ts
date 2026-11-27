/**
 * The router: every Longbow model call goes through `routedModel` (or the
 * helpers built on it). It
 *   - picks the model for the agent's route from config (config.ts),
 *   - sets the AI Gateway inference region on every request,
 *   - writes one trace row per call: journey ID, agent, route, the model that
 *     answered, prompt version, tokens, cost, latency.
 */
import { gateway, wrapLanguageModel } from "ai";
import type {
  LanguageModelV4,
  LanguageModelV4CallOptions,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
  SharedV4ProviderMetadata,
} from "@ai-sdk/provider";
import {
  loadRouterConfig,
  resolveRoute,
  type AgentName,
  type ResolvedRoute,
  type RouteName,
  type RouterConfig,
} from "./config";
import { getDefaultTraceSink, type TraceRow, type TraceSink } from "./trace";

/** Builds the provider model for a model id. Default: AI Gateway. Tests pass a mock. */
export type ModelFactory = (modelId: string) => LanguageModelV4;

export const gatewayModelFactory: ModelFactory = (modelId) => gateway(modelId) as LanguageModelV4;

export interface RouteCallOptions {
  agent: AgentName;
  journeyId: string;
  promptVersion: string;
  /** Use another route than the agent's default (e.g. the routing agent's situation pack on "large"). */
  route?: RouteName;
  config?: RouterConfig;
  sink?: TraceSink;
  modelFactory?: ModelFactory;
  now?: () => number;
  /** Environment for provider keys; defaults to process.env. Tests pass their own. */
  env?: Env;
}

export interface RoutedModel {
  model: LanguageModelV4;
  route: ResolvedRoute;
}

/**
 * Our own provider keys, sent to AI Gateway as request-scoped BYOK credentials,
 * so the provider bills our account. Keyed by the Gateway provider slug (the
 * part of the model id before "/"). The key is read from the environment on
 * each call and never written to a trace or a log.
 */
export const BYOK_ENV: Readonly<Record<string, string>> = {
  mistral: "MISTRAL_API_KEY",
};

type Env = Record<string, string | undefined>;

export class MissingProviderKeyError extends Error {
  constructor(provider: string, envVar: string) {
    super(`${envVar} is not set: the "${provider}" route must use our own key on Vercel`);
    this.name = "MissingProviderKeyError";
  }
}

/** BYOK credentials for a route's provider, or undefined when we have no key for it. */
export function byokFor(
  route: ResolvedRoute,
  env: Env = process.env,
): Record<string, Array<{ apiKey: string }>> | undefined {
  const provider = route.model.split("/")[0]!;
  const envVar = BYOK_ENV[provider];
  if (!envVar) return undefined;
  const apiKey = env[envVar]?.trim();
  if (!apiKey) {
    // On Vercel, never fall back to Gateway's own credentials for a provider we hold a key for.
    if (env.VERCEL) throw new MissingProviderKeyError(provider, envVar);
    return undefined;
  }
  return { [provider]: [{ apiKey }] };
}

/** Gateway provider options the router adds to every request. */
export function gatewayOptionsFor(
  route: ResolvedRoute,
  env: Env = process.env,
): Record<string, unknown> {
  const byok = byokFor(route, env);
  return {
    inferenceRegion: { scope: "zone", geoRegion: route.inferenceRegion },
    ...(route.providerOnly ? { only: route.providerOnly } : {}),
    ...(byok ? { byok } : {}),
  };
}

function withGatewayOptions(
  params: LanguageModelV4CallOptions,
  route: ResolvedRoute,
  env: Env,
): LanguageModelV4CallOptions {
  const existing = (params.providerOptions ?? {}) as Record<string, Record<string, unknown>>;
  return {
    ...params,
    providerOptions: {
      ...existing,
      // Router options win: the region and our key cannot be dropped by a caller.
      gateway: { ...(existing.gateway ?? {}), ...gatewayOptionsFor(route, env) },
    } as LanguageModelV4CallOptions["providerOptions"],
  };
}

/** Cost: AI Gateway's reported cost first, else configured prices, else null. */
export function costOf(
  usage: LanguageModelV4Usage | undefined,
  providerMetadata: SharedV4ProviderMetadata | undefined,
  route: ResolvedRoute,
): number | null {
  const gw = providerMetadata?.gateway as Record<string, unknown> | undefined;
  for (const key of ["cost", "marketCost"]) {
    const raw = gw?.[key];
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
    if (Number.isFinite(n)) return n;
  }
  const price = route.pricePerMillionTokensUsd;
  const input = usage?.inputTokens.total;
  const output = usage?.outputTokens.total;
  if (price && input !== undefined && output !== undefined) {
    return (input * price.input + output * price.output) / 1_000_000;
  }
  return null;
}

/**
 * The model for one agent call, wrapped so the call is traced and region-pinned.
 * Pass the result to `generateText` / `streamText` / eve.
 */
export function routedModel(options: RouteCallOptions): RoutedModel {
  const config = options.config ?? loadRouterConfig();
  const route = resolveRoute(options.agent, config, options.route);
  const base = (options.modelFactory ?? gatewayModelFactory)(route.model);
  const now = options.now ?? (() => Date.now());

  const record = async (
    started: number,
    usage: LanguageModelV4Usage | undefined,
    providerMetadata: SharedV4ProviderMetadata | undefined,
    answeredBy: string | undefined,
  ) => {
    const row: TraceRow = {
      id: crypto.randomUUID(),
      journey_id: options.journeyId,
      agent: options.agent,
      route: route.route,
      model: answeredBy ?? route.model,
      prompt_version: options.promptVersion,
      input_tokens: usage?.inputTokens.total ?? null,
      output_tokens: usage?.outputTokens.total ?? null,
      cost_usd: costOf(usage, providerMetadata, route),
      latency_ms: Math.max(0, Math.round(now() - started)),
      created_at: new Date().toISOString(),
    };
    await (options.sink ?? getDefaultTraceSink()).write(row);
  };

  const model = wrapLanguageModel({
    model: base,
    middleware: {
      specificationVersion: "v4",
      transformParams: async ({ params }) => withGatewayOptions(params, route, options.env ?? process.env),
      wrapGenerate: async ({ doGenerate }) => {
        const started = now();
        const result = await doGenerate();
        await record(started, result.usage, result.providerMetadata, result.response?.modelId);
        return result;
      },
      wrapStream: async ({ doStream }) => {
        const started = now();
        const result = await doStream();
        let usage: LanguageModelV4Usage | undefined;
        let metadata: SharedV4ProviderMetadata | undefined;
        let answeredBy: string | undefined;
        const tap = new TransformStream<LanguageModelV4StreamPart, LanguageModelV4StreamPart>({
          transform(part, controller) {
            if (part.type === "response-metadata" && part.modelId) answeredBy = part.modelId;
            if (part.type === "finish") {
              usage = part.usage;
              metadata = part.providerMetadata;
            }
            controller.enqueue(part);
          },
          async flush() {
            await record(started, usage, metadata, answeredBy);
          },
        });
        return { ...result, stream: result.stream.pipeThrough(tap) };
      },
    },
  });

  return { model, route };
}
