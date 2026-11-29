/**
 * The router: every Longbow model call goes through `routedModel` (or the
 * helpers built on it). It
 *   - picks the model for the agent's route from config (config.ts),
 *   - calls Mistral directly with MISTRAL_API_KEY, other providers through AI Gateway,
 *   - writes one trace row per call: journey ID, agent, route, the model that
 *     answered, prompt version, tokens, cost, latency.
 */
import { gateway, wrapLanguageModel } from "ai";
import { createMistral } from "@ai-sdk/mistral";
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

/** Builds the provider model for a model id. Tests pass a mock. */
export type ModelFactory = (modelId: string) => LanguageModelV4;

type Env = Record<string, string | undefined>;

/**
 * Providers we call directly with our own key instead of through AI Gateway.
 * Keyed by the provider part of the model id ("mistral/mistral-small-latest").
 * The key is read from the environment and never written to a trace or a log.
 */
export const DIRECT_PROVIDERS: Readonly<Record<string, { envVar: string; create: (apiKey: string, model: string) => LanguageModelV4 }>> = {
  mistral: {
    envVar: "MISTRAL_API_KEY",
    create: (apiKey, model) => createMistral({ apiKey })(model) as LanguageModelV4,
  },
};

export class MissingProviderKeyError extends Error {
  constructor(provider: string, envVar: string) {
    super(`${envVar} is not set: "${provider}" models are called directly with our own key`);
    this.name = "MissingProviderKeyError";
  }
}

/** Mistral models go straight to Mistral with MISTRAL_API_KEY; anything else goes through AI Gateway. */
export function defaultModelFactory(env: Env = process.env): ModelFactory {
  return (modelId) => {
    const slash = modelId.indexOf("/");
    const provider = modelId.slice(0, slash);
    const direct = DIRECT_PROVIDERS[provider];
    if (!direct) return gateway(modelId) as LanguageModelV4;
    const apiKey = env[direct.envVar]?.trim();
    if (!apiKey) throw new MissingProviderKeyError(provider, direct.envVar);
    return direct.create(apiKey, modelId.slice(slash + 1));
  };
}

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

/** Gateway provider options the router adds to every request. */
export function gatewayOptionsFor(route: ResolvedRoute): Record<string, unknown> {
  return route.providerOnly ? { only: route.providerOnly } : {};
}

function withGatewayOptions(
  params: LanguageModelV4CallOptions,
  route: ResolvedRoute,
): LanguageModelV4CallOptions {
  const existing = (params.providerOptions ?? {}) as Record<string, Record<string, unknown>>;
  return {
    ...params,
    providerOptions: {
      ...existing,
      // Router options win: a provider restriction cannot be dropped by a caller.
      gateway: { ...(existing.gateway ?? {}), ...gatewayOptionsFor(route) },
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
 * The model for one agent call, wrapped so the call is traced.
 * Pass the result to `generateText` / `streamText` / eve.
 */
export function routedModel(options: RouteCallOptions): RoutedModel {
  const config = options.config ?? loadRouterConfig();
  const route = resolveRoute(options.agent, config, options.route);
  const base = (options.modelFactory ?? defaultModelFactory(options.env ?? process.env))(route.model);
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
      transformParams: async ({ params }) => withGatewayOptions(params, route),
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
