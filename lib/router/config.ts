/**
 * Route configuration: which model answers for which route, and which route
 * each agent uses. Switching a route is a config change (routes.json or an
 * environment variable), never a code change. See test I1.
 *
 * Environment overrides (all optional, applied on top of routes.json):
 *   LONGBOW_ROUTE_SMALL_MODEL / LONGBOW_ROUTE_LARGE_MODEL        AI Gateway model id
 *   LONGBOW_ROUTE_SMALL_PROVIDER_ONLY / ..._LARGE_PROVIDER_ONLY  comma list, e.g. "baseten"
 *   LONGBOW_ROUTE_SMALL_CONTEXT_WINDOW / ..._LARGE_CONTEXT_WINDOW integer tokens
 *   LONGBOW_AGENT_<AGENT>_ROUTE                                  "small" | "large"
 *   LONGBOW_INFERENCE_REGION                                     "eu" | "us" | "au" | "jp"
 */
import { z } from "zod";
import routesFile from "./routes.json";

export const AGENTS = ["planner", "intake", "structuring", "routing", "briefs", "ask"] as const;
export type AgentName = (typeof AGENTS)[number];

export const ROUTES = ["small", "large"] as const;
export type RouteName = (typeof ROUTES)[number];

export const INFERENCE_REGIONS = ["eu", "us", "au", "jp"] as const;
export type InferenceRegion = (typeof INFERENCE_REGIONS)[number];

const priceSchema = z
  .object({
    input: z.number().nonnegative(),
    output: z.number().nonnegative(),
  })
  .nullable();

const routeSchema = z.object({
  /** AI Gateway model id, `provider/model`, as listed by https://ai-gateway.vercel.sh/v1/models */
  model: z.string().regex(/^[a-z0-9-]+\/[A-Za-z0-9._-]+$/, "model must be a provider/model id"),
  contextWindowTokens: z.number().int().positive(),
  /** Restrict AI Gateway to these providers (e.g. ["baseten"] for the I1 DeepSeek switch). */
  providerOnly: z.array(z.string().min(1)).nullable(),
  pricePerMillionTokensUsd: priceSchema,
});
export type RouteConfig = z.infer<typeof routeSchema>;

const configSchema = z.object({
  inferenceRegion: z.enum(INFERENCE_REGIONS),
  routes: z.object({ small: routeSchema, large: routeSchema }),
  agents: z.object({
    planner: z.enum(ROUTES),
    intake: z.enum(ROUTES),
    structuring: z.enum(ROUTES),
    routing: z.enum(ROUTES),
    briefs: z.enum(ROUTES),
    ask: z.enum(ROUTES),
  }),
});
export type RouterConfig = z.infer<typeof configSchema>;

type Env = Record<string, string | undefined>;

function applyEnv(raw: RouterConfig, env: Env): RouterConfig {
  const out: RouterConfig = structuredClone(raw);
  if (env.LONGBOW_INFERENCE_REGION) {
    out.inferenceRegion = env.LONGBOW_INFERENCE_REGION as InferenceRegion;
  }
  for (const route of ROUTES) {
    const prefix = `LONGBOW_ROUTE_${route.toUpperCase()}_`;
    const model = env[`${prefix}MODEL`];
    if (model) out.routes[route].model = model;
    const only = env[`${prefix}PROVIDER_ONLY`];
    if (only !== undefined) {
      const list = only.split(",").map((s) => s.trim()).filter(Boolean);
      out.routes[route].providerOnly = list.length > 0 ? list : null;
    }
    const ctx = env[`${prefix}CONTEXT_WINDOW`];
    if (ctx) out.routes[route].contextWindowTokens = Number(ctx);
  }
  for (const agent of AGENTS) {
    const route = env[`LONGBOW_AGENT_${agent.toUpperCase()}_ROUTE`];
    if (route) out.agents[agent] = route as RouteName;
  }
  return out;
}

/**
 * Load and validate the route config. `file` defaults to routes.json and `env`
 * to process.env; tests pass their own. Throws on an invalid config, so a bad
 * switch fails loudly before any model call.
 */
export function loadRouterConfig(
  options: { file?: unknown; env?: Env } = {},
): RouterConfig {
  const file = options.file ?? routesFile;
  const env = options.env ?? process.env;
  const parsed = configSchema.parse(stripComments(file));
  return configSchema.parse(applyEnv(parsed, env));
}

function stripComments(value: unknown): unknown {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const { $comment: _ignored, ...rest } = value as Record<string, unknown>;
    return rest;
  }
  return value;
}

export interface ResolvedRoute extends RouteConfig {
  agent: AgentName;
  route: RouteName;
  inferenceRegion: InferenceRegion;
}

/** Which route and model an agent uses under the given config. */
export function resolveRoute(
  agent: AgentName,
  config: RouterConfig = loadRouterConfig(),
  routeOverride?: RouteName,
): ResolvedRoute {
  const route = routeOverride ?? config.agents[agent];
  return { ...config.routes[route], agent, route, inferenceRegion: config.inferenceRegion };
}
