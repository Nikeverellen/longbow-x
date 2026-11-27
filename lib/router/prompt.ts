/**
 * Prompt builder for house rule 10: plan context first in every prompt, the
 * new input last (caching order). The order is fixed in code: callers hand
 * over named parts and cannot place them themselves.
 *
 * Order of the built prompt:
 *   1. system: the agent's instructions (stable across calls)
 *   2. user:   the plan context (stable while the plan is unchanged)
 *   3. user:   further reference context, in the order given (optional)
 *   4. user:   the new input (the signal, note or question): always last
 */
import type { ModelMessage } from "ai";

export interface PlanPromptParts {
  /** Agent instructions; goes in the system prompt. */
  instructions: string;
  /** The Live (or draft) plan as text, rendered from code numbers. Required. */
  planContext: string;
  /** Other stable context (wholesaler, outlet list, action library), before the new input. */
  context?: readonly { label: string; text: string }[];
  /** The new signal, note or question. Required; always the last message. */
  newInput: string;
}

export interface PlanPrompt {
  system: string;
  messages: ModelMessage[];
}

export const PLAN_CONTEXT_TAG = "plan_context";
export const NEW_INPUT_TAG = "new_input";

function tagged(tag: string, text: string): string {
  return `<${tag}>\n${text}\n</${tag}>`;
}

export function buildPlanPrompt(parts: PlanPromptParts): PlanPrompt {
  if (!parts.planContext.trim()) {
    throw new Error("buildPlanPrompt: planContext is required (rule 10: plan context first)");
  }
  if (!parts.newInput.trim()) {
    throw new Error("buildPlanPrompt: newInput is required");
  }
  const messages: ModelMessage[] = [
    { role: "user", content: tagged(PLAN_CONTEXT_TAG, parts.planContext) },
    ...(parts.context ?? []).map(
      (c): ModelMessage => ({ role: "user", content: tagged(safeTag(c.label), c.text) }),
    ),
    { role: "user", content: tagged(NEW_INPUT_TAG, parts.newInput) },
  ];
  const prompt = { system: parts.instructions, messages };
  assertPlanFirst(prompt);
  return prompt;
}

function safeTag(label: string): string {
  const tag = label.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
  if (!tag || tag === PLAN_CONTEXT_TAG || tag === NEW_INPUT_TAG) {
    throw new Error(`buildPlanPrompt: context label "${label}" is reserved or empty`);
  }
  return tag;
}

function textOf(message: ModelMessage): string {
  const { content } = message;
  if (typeof content === "string") return content;
  return content
    .map((part) => ("text" in part && typeof part.text === "string" ? part.text : ""))
    .join("");
}

/**
 * Checks a prompt follows rule 10: the first message carries the plan context,
 * the last carries the new input, and neither appears anywhere else. The router
 * runs this on every prompt built here; tests run it on anything else.
 */
export function assertPlanFirst(prompt: PlanPrompt): void {
  const { messages } = prompt;
  if (messages.length < 2) throw new Error("rule 10: prompt needs plan context and new input");
  const first = textOf(messages[0]!);
  const last = textOf(messages[messages.length - 1]!);
  if (!first.startsWith(`<${PLAN_CONTEXT_TAG}>`)) {
    throw new Error("rule 10: the first message must be the plan context");
  }
  if (!last.startsWith(`<${NEW_INPUT_TAG}>`)) {
    throw new Error("rule 10: the last message must be the new input");
  }
  messages.slice(1, -1).forEach((m) => {
    const t = textOf(m);
    if (t.startsWith(`<${PLAN_CONTEXT_TAG}>`) || t.startsWith(`<${NEW_INPUT_TAG}>`)) {
      throw new Error("rule 10: plan context and new input appear once each, first and last");
    }
  });
}
