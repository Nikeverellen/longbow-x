/**
 * One-shot router call for code paths outside an eve turn (structuring a note,
 * writing the plan summary, a situation pack). Builds the prompt in rule-10
 * order and calls the routed model; the trace is written by the router.
 */
import { generateText } from "ai";
import { routedModel, type RouteCallOptions } from "./model";
import { buildPlanPrompt, type PlanPromptParts } from "./prompt";

export interface RouterGenerateOptions extends RouteCallOptions {
  prompt: PlanPromptParts;
  maxOutputTokens?: number;
  abortSignal?: AbortSignal;
}

export async function routerGenerateText(options: RouterGenerateOptions) {
  const { prompt, maxOutputTokens, abortSignal, ...route } = options;
  const { model, route: resolved } = routedModel(route);
  const built = buildPlanPrompt(prompt);
  const result = await generateText({
    model,
    system: built.system,
    messages: built.messages,
    maxOutputTokens,
    abortSignal,
  });
  return { text: result.text, route: resolved, result };
}
