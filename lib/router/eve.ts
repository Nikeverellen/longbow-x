/**
 * eve adapter: an agent's `model` in agent.ts. eve runs this before every
 * model call of a turn; it does no I/O (config is bundled, env is read in
 * memory), so nothing needs ctx.memo. The model eve gets is the routed model,
 * so eve's own harness calls are region-pinned and traced like any other.
 *
 * Journey ID: the eve session's root session id for now. VX-05 replaces this
 * with the journey ID of the signal the turn works on.
 */
import { defineDynamic } from "eve/models";
import type { AgentName } from "./config";
import { routedModel } from "./model";

export function eveRoutedModel(options: { agent: AgentName; promptVersion: string }) {
  return defineDynamic((ctx) => {
    const { model, route } = routedModel({
      agent: options.agent,
      promptVersion: options.promptVersion,
      journeyId: ctx.session.parent?.rootSessionId ?? ctx.session.id,
    });
    return { model, modelContextWindowTokens: route.contextWindowTokens };
  });
}
