// Ask the plan (VX-13, rule 7, test A10). The model maps a question to one or
// two of the four fixed queries and fills their parameters, nothing else.
// Code refuses any query or parameter outside the allowed values, runs the
// queries through the asker's own session (their walls), and words the
// answer itself from the query results, naming the queries and facts used.

import { z } from "zod";
import { routerGenerateText } from "../../../../lib/router";
import type { PersonaReader } from "../../../../lib/db/persona-session";
import { PERIODS, QUERY_IDS, QUERY_LABEL, q1, q2, q3, q4, type Period, type QueryId } from "../../../../lib/db/ask-queries";
import { percent, shortLitres } from "../../../planner/agent/lib/plan-writer";

export const ASK_PROMPT_VERSION = "ask/v1";
/** The specs Q1 accepts. Anything else is refused by code. */
export const ALLOWED_SPECS = ["0W-20", "5W-30", "0W-30", "5W-40", "dexos2"] as const;

export const ASK_INSTRUCTIONS = `You map a question about a Territory Plan to fixed database queries. You never answer the question yourself and never write SQL.

The queries:
- Q1: outlets with a signal on a spec in a period. Params: {"spec": one of ${ALLOWED_SPECS.join(", ")}, "period": one of ${PERIODS.join(", ")}}
- Q2: gap split and capture vs target for the territory. No params. Use it for "biggest gap", "capture", "target", "progress".
- Q3: patterns open on the plan, with counts. No params.
- Q4: actions approved, with their leading indicator. No params.

Pick one or two queries that together answer the question. If no query can answer it (a forecast, a what-if, a price, anything not listed), answer with none and say why: "forecast" for what-if or future effects, "other" otherwise.

Answer with JSON only, no code fence:
{"queries": [{"id": "Q1", "params": {"spec": "0W-20", "period": "this_month"}}, {"id": "Q2", "params": {}}]}
or
{"none": "forecast"}`;

const answerSchema = z.union([
  z.object({ queries: z.array(z.object({ id: z.string(), params: z.record(z.string(), z.unknown()).default({}) })).min(1).max(2) }),
  z.object({ none: z.enum(["forecast", "other"]) }),
]);

export type AskModel = (input: { instructions: string; planContext: string; newInput: string; journeyId: string }) => Promise<{ text: string; model: string }>;

export const routerAskModel: AskModel = async ({ instructions, planContext, newInput, journeyId }) => {
  const { text, route } = await routerGenerateText({ agent: "ask", journeyId, promptVersion: ASK_PROMPT_VERSION, prompt: { instructions, planContext, newInput } });
  return { text, model: route.model };
};

export type Choice =
  | { readonly ok: true; readonly queries: readonly ({ id: "Q1"; spec: string; period: Period } | { id: "Q2" | "Q3" | "Q4" })[] }
  | { readonly ok: false; readonly reason: "forecast" | "other" | "refused"; readonly detail?: string };

/** Code's check of the model's pick: only Q1–Q4, only allowed parameter values. */
export function validateChoice(raw: string): Choice {
  let a: z.infer<typeof answerSchema>;
  try {
    a = answerSchema.parse(JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")));
  } catch {
    return { ok: false, reason: "refused", detail: "not the JSON shape asked for" };
  }
  if ("none" in a) return { ok: false, reason: a.none };
  const out: ({ id: "Q1"; spec: string; period: Period } | { id: "Q2" | "Q3" | "Q4" })[] = [];
  for (const q of a.queries) {
    if (!(QUERY_IDS as readonly string[]).includes(q.id)) return { ok: false, reason: "refused", detail: `unknown query ${q.id}` };
    const id = q.id as QueryId;
    if (id === "Q1") {
      const spec = q.params.spec;
      const period = q.params.period ?? "last_4_weeks";
      if (typeof spec !== "string" || !(ALLOWED_SPECS as readonly string[]).includes(spec)) return { ok: false, reason: "refused", detail: `spec ${JSON.stringify(spec)} not allowed` };
      if (typeof period !== "string" || !(PERIODS as readonly string[]).includes(period)) return { ok: false, reason: "refused", detail: `period ${JSON.stringify(period)} not allowed` };
      if (Object.keys(q.params).some((k) => k !== "spec" && k !== "period")) return { ok: false, reason: "refused", detail: "unexpected parameter" };
      out.push({ id, spec, period: period as Period });
    } else {
      if (Object.keys(q.params).length) return { ok: false, reason: "refused", detail: `${id} takes no parameters` };
      out.push({ id });
    }
  }
  return { ok: true, queries: out };
}

export const OUT_OF_SCOPE = "Not in the data yet: that needs a play with a recorded effect.";
export const NOT_IN_DATA = "That's not in the data I can answer from.";

const periodWords: Record<Period, string> = { this_week: "this week", this_month: "this month", last_4_weeks: "in the last 4 weeks" };

export interface Asker {
  readonly personaId: string;
  readonly tier: string;
  readonly isOwner: boolean;
}

export interface AskAnswer {
  readonly text: string;
  readonly used: readonly string[];
}

export async function askThePlan(
  input: { question: string; asker: Asker; reader: PersonaReader; model?: AskModel; now?: Date; journeyId?: string },
): Promise<AskAnswer> {
  const now = input.now ?? new Date();
  const journeyId = input.journeyId ?? `J-ask-${crypto.randomUUID()}`;
  const model = input.model ?? routerAskModel;
  const planContext = "Territory Plan: Switzerland × PCMO via independent workshops. The four fixed queries are listed in your instructions.";
  const { text } = await model({ instructions: ASK_INSTRUCTIONS, planContext, newInput: input.question, journeyId });
  const choice = validateChoice(text);
  if (!choice.ok) return { text: choice.reason === "forecast" ? OUT_OF_SCOPE : NOT_IN_DATA, used: [] };

  const parts: string[] = [];
  const used: string[] = [];
  const facts = new Set<string>();
  for (const q of choice.queries) {
    if (q.id === "Q1") {
      const r = await q1(input.reader, input.asker.tier, input.asker.isOwner, { spec: q.spec, period: q.period }, now);
      used.push(`Q1 (${QUERY_LABEL.Q1}: ${q.spec}, ${periodWords[q.period]})`);
      if (r.kind === "totals") {
        const region = r.region.charAt(0).toUpperCase() + r.region.slice(1);
        parts.push(r.count ? `${region}${r.segment ? ` × ${r.segment}` : ""}: ${r.count} outlets asked for ${q.spec} ${periodWords.last_4_weeks}.` : `Nothing above the floor of 3 outlets for ${q.spec} yet.`);
      } else if (r.kind === "counts") {
        parts.push(`${r.count} outlets via ${r.wholesalers} wholesaler${r.wholesalers === 1 ? "" : "s"} asked for ${q.spec} ${periodWords[q.period]}.`);
      } else {
        parts.push(r.count ? `${r.count} of your outlets asked for ${q.spec} ${periodWords[q.period]}: ${r.outlets.join(", ")}.` : `None of your outlets asked for ${q.spec} ${periodWords[q.period]}.`);
      }
    } else if (q.id === "Q2") {
      const r = await q2(input.reader);
      used.push(`Q2 (${QUERY_LABEL.Q2})`);
      if (!r) {
        parts.push("The plan's figures aren't available to you.");
      } else {
        const n = r.numbers;
        r.factIds.forEach((f) => facts.add(f));
        const gaps = (["coverage", "share", "spec"] as const).map((g) => ({ g, v: n.gapSplit[g].value })).sort((a, b) => b.v - a.v);
        const base = `of addressable (${shortLitres(n.addressable.value)} of ${shortLitres(n.potential.value)}), sell-in basis`;
        parts.push(`Biggest gap: ${gaps[0]!.g}, ${percent(gaps[0]!.v, 0)} of the gap to your ${percent(n.targetCapture.value)} target. Capture today ${percent(n.capture.value)} ${base}.`);
      }
    } else if (q.id === "Q3") {
      const r = await q3(input.reader, input.asker.tier);
      used.push(`Q3 (${QUERY_LABEL.Q3})`);
      parts.push(r.length ? `Open patterns: ${r.map((p) => `${p.topic} on ${p.gap ?? "no gap"}, ${p.count} outlets`).join("; ")}.` : "No open pattern you can see.");
    } else {
      const r = await q4(input.reader, input.asker.tier);
      used.push(`Q4 (${QUERY_LABEL.Q4})`);
      parts.push(r.length ? `Approved: ${r.map((a) => `${a.title} (${a.gap}${a.leading ? `; ${a.leading}` : ""})`).join("; ")}.` : "No approved action you can see.");
    }
  }
  const footer = `_Used: ${used.join(", ")}${facts.size ? `; facts: ${[...facts].join(", ")}` : ""}._`;
  return { text: `${parts.join(" ")}\n${footer}`, used };
}
