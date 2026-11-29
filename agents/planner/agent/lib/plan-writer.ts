// The planner's writing step (VX-11): a short plan summary and three
// priorities, worded by the model from numbers code computed (VX-04).
//
// The model never writes a figure. It gets a fact sheet of named tokens such
// as {capture} and {volume_to_target}, writes its text with those tokens, and
// code fills them in. Any digit or number word in the model's own text, or an
// unknown token, rejects the draft (rule 1, tests A7 / G2). Capture and target
// always render with their base (of addressable, sell-in basis).

import { z } from "zod";
import type { PlanNumbers } from "../../../../lib/model";

export const PLANNER_PROMPT_VERSION = "planner/v1";

export const PLANNER_INSTRUCTIONS = `You are the planner of Longbow. You write the Territory Plan's summary and its three priorities for the territory owner to approve.

How you write:
- Use ONLY the tokens in the fact sheet for every figure, exactly as written, in curly braces, e.g. {capture} or {gap_spec}. Code replaces each token with the number it computed.
- Never write a digit or a number in words (no "three", "half", "percent", "million"). If a figure is not in the fact sheet, leave it out.
- Summary: two or three plain sentences: where the territory stands against the target, and how the gap splits.
- Priorities: exactly three, one per gap: coverage (appoint where we have no point of sale), share (win back volume a named competitor holds), spec (a product decision, never a sales target). Each has a short title and one or two sentences.
- Plain English for a sales director. No hype.

Answer with JSON only, no code fence:
{"summary": "...", "priorities": [{"gap": "coverage", "title": "...", "text": "..."}, {"gap": "share", ...}, {"gap": "spec", ...}]}`;

// ---------------------------------------------------------------- tokens --

const nf = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

export function litres(v: number): string {
  return `${nf.format(Math.round(v))} L`;
}

/** 540000 → "540k L", 1000000 → "1M L". */
export function shortLitres(v: number): string {
  if (v >= 1e6) return `${trim(v / 1e6)}M L`;
  if (v >= 1e3) return `${trim(v / 1e3)}k L`;
  return `${Math.round(v)} L`;
}

function trim(x: number): string {
  return String(Math.round(x * 10) / 10);
}

export function percent(v: number, decimals = 1): string {
  const f = 10 ** decimals;
  return `${Math.round(v * 100 * f) / f}%`;
}

export interface FactSheet {
  /** token → rendered figure */
  readonly tokens: Readonly<Record<string, string>>;
  /** token → what it is and where it came from, for the prompt */
  readonly meaning: Readonly<Record<string, string>>;
}

export function factSheet(n: PlanNumbers): FactSheet {
  const base = `of addressable (${shortLitres(n.addressable.value)} of ${shortLitres(n.potential.value)}), sell-in basis`;
  const rows: [string, string, string][] = [
    ["potential", litres(n.potential.value), "market potential, doors × offtake (code)"],
    ["addressable", litres(n.addressable.value), "potential after the spec filter (code)"],
    ["captured", litres(n.inputs.captured.value), "our current volume (seed)"],
    ["capture", `${percent(n.capture.value)} ${base}`, "our capture today (code)"],
    ["target_capture", `${percent(n.targetCapture.value)} ${base}`, "the plan's target capture (target)"],
    ["target_volume", litres(n.targetVolume.value), "volume at target (code)"],
    ["volume_to_target", litres(n.volumeToTarget.value), "volume still to win to reach the target (code)"],
    ["progress_to_target", percent(n.progressToTarget.value, 0), "how far capture is towards the target (code)"],
    ["gap_total", litres(n.gap.total.value), "the whole gap (code)"],
    ["gap_coverage", litres(n.gap.coverage.value), "coverage gap: volume where we have no point of sale (code)"],
    ["gap_share", litres(n.gap.share.value), "share gap: volume a competitor holds at doors we reach (code)"],
    ["gap_spec", litres(n.gap.spec.value), "spec gap: volume needing a spec we cannot serve (code)"],
    ["split_coverage", percent(n.gapSplit.coverage.value, 0), "coverage part of the gap (code)"],
    ["split_share", percent(n.gapSplit.share.value, 0), "share part of the gap (code)"],
    ["split_spec", percent(n.gapSplit.spec.value, 0), "spec part of the gap (code)"],
    ["doors", nf.format(n.inputs.doors.value), "independent workshops in the territory (seed)"],
  ];
  return {
    tokens: Object.fromEntries(rows.map(([k, v]) => [k, v])),
    meaning: Object.fromEntries(rows.map(([k, v, m]) => [k, `${m} = ${v}`])),
  };
}

/** The fact sheet as plan context for the prompt (rule 10: plan context first). */
export function planContext(territoryName: string, sheet: FactSheet): string {
  const lines = Object.entries(sheet.meaning).map(([k, m]) => `{${k}}: ${m}`);
  return [`Territory: ${territoryName}`, "Fact sheet (use the tokens, never the numbers):", ...lines].join("\n");
}

// ------------------------------------------------------------ validation --

export const GAPS = ["coverage", "share", "spec"] as const;
export type Gap = (typeof GAPS)[number];

const draftSchema = z.object({
  summary: z.string().min(1),
  priorities: z
    .array(z.object({ gap: z.enum(GAPS), title: z.string().min(1), text: z.string().min(1) }))
    .length(3),
});
export type DraftTemplate = z.infer<typeof draftSchema>;

export interface Priority {
  readonly gap: Gap;
  readonly title: string;
  readonly text: string;
  /** What the model wrote, with tokens. */
  readonly template: { readonly title: string; readonly text: string };
}

export interface WrittenPlan {
  readonly summary: string;
  readonly summaryTemplate: string;
  readonly priorities: readonly Priority[];
}

export class PlanTextRejected extends Error {
  constructor(readonly reasons: readonly string[]) {
    super(`planner draft rejected: ${reasons.join("; ")}`);
    this.name = "PlanTextRejected";
  }
}

const NUMBER_WORDS =
  /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|billion|half|halves|third|thirds|quarter|quarters|dozen|percent|per cent)\b/i;

/** Problems with one piece of model text, or [] if it only uses known tokens. */
export function figureProblems(text: string, tokens: Readonly<Record<string, string>>, where: string): string[] {
  const problems: string[] = [];
  for (const m of text.matchAll(/\{([a-z_]+)\}/g)) {
    if (!(m[1]! in tokens)) problems.push(`${where}: unknown token {${m[1]}}`);
  }
  const bare = text.replace(/\{[a-z_]+\}/g, "");
  if (/[{}]/.test(bare)) problems.push(`${where}: malformed token`);
  const digit = bare.match(/\d[\d.,]*/);
  if (digit) problems.push(`${where}: wrote the figure "${digit[0]}" itself`);
  const word = bare.match(NUMBER_WORDS);
  if (word) problems.push(`${where}: wrote the number word "${word[0]}"`);
  return problems;
}

function render(text: string, tokens: Readonly<Record<string, string>>): string {
  return text.replace(/\{([a-z_]+)\}/g, (_, k: string) => tokens[k]!);
}

function parseJson(raw: string): unknown {
  const s = raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(s);
}

/** Validates the model's answer and fills in the tokens. Throws PlanTextRejected. */
export function acceptDraft(raw: string, sheet: FactSheet): WrittenPlan {
  let parsed: DraftTemplate;
  try {
    parsed = draftSchema.parse(parseJson(raw));
  } catch {
    throw new PlanTextRejected(["not the JSON shape asked for (summary + exactly three priorities)"]);
  }
  const gaps = parsed.priorities.map((p) => p.gap).sort();
  const problems: string[] = [];
  if (gaps.join() !== [...GAPS].sort().join()) problems.push("priorities must cover coverage, share and spec once each");
  problems.push(...figureProblems(parsed.summary, sheet.tokens, "summary"));
  parsed.priorities.forEach((p) => {
    problems.push(...figureProblems(p.title, sheet.tokens, `${p.gap} title`));
    problems.push(...figureProblems(p.text, sheet.tokens, `${p.gap} priority`));
  });
  if (problems.length) throw new PlanTextRejected(problems);
  const order = (g: Gap) => GAPS.indexOf(g);
  return {
    summary: render(parsed.summary, sheet.tokens),
    summaryTemplate: parsed.summary,
    priorities: [...parsed.priorities]
      .sort((a, b) => order(a.gap) - order(b.gap))
      .map((p) => ({
        gap: p.gap,
        title: render(p.title, sheet.tokens),
        text: render(p.text, sheet.tokens),
        template: { title: p.title, text: p.text },
      })),
  };
}
