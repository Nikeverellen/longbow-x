// Structuring (VX-05a): a rep's or wholesaler's note → a typed signal on a gap.
//
// The model proposes; code decides:
//   - the model returns fields as JSON (outlet as named, spec, competitor,
//     types, gaps, a few short English points, its confidence)
//   - code matches the outlet against the outlets the sender may name, and
//     the competitor against the known list; it never trusts an id the model
//     made up
//   - code builds the English summary from those fields; a figure in a point
//     must appear in the note itself (rule 1)
//   - no confident outlet match, or no confident gap: the note is LISTED for
//     the owner, never filed (rule 5)

import { z } from "zod";
import type { CompetitorRow, Gap, LivePlan, OutletRow } from "../../../../lib/db/signal-store";

export const STRUCTURING_PROMPT_VERSION = "structuring/v2";
/** Below this, the note is listed for the owner instead of filed. */
export const MIN_CONFIDENCE = 0.6;

export const STRUCTURING_INSTRUCTIONS = `You are the structuring step of Longbow. A field sales rep or a wholesaler's account manager sent a short note about a workshop (an outlet). Turn it into one structured signal.

The gaps of the Territory Plan:
- spec: the outlet needs a product or specification we cannot serve today (for example 0W-20 for hybrids, an OEM approval we lack).
- share: we are present but losing to a competitor (price, rebate, a competitor's promotion, "too expensive compared with Castrol").
- coverage: we do not reach the outlet well: no point of sale, the wholesaler had nothing in stock, late delivery, or a new outlet we do not serve.
A note can touch more than one gap. If it touches none of them, return an empty gaps list.

Rules:
- outlet: the outlet's name exactly as written in the note, and its town if given. Pick from the outlet list when one clearly matches; otherwise give what the note says. Never invent one.
- competitor: the competitor named in the note, or null.
- points: two to four very short English phrases a sales director can scan, e.g. "wants 0W-20 hybrid", "currently Castrol", "delivery late 2×". Only facts from the note. Do not add numbers that are not in the note.
- topic: a short lowercase key for "the same thing", e.g. "0w20-hybrid", "castrol-rebate", "late-delivery". If the note is about the same thing as one of the known topics, use that topic exactly; patterns are counted by topic.
- confidence: 0 to 1, how sure you are about the outlet and the gaps together.
- Keep the note's own words (product terms, garage names) unchanged where you quote them.

Answer with JSON only, no code fence:
{"outlet": {"name": "...", "town": "..."}, "spec": "0W-20" | null, "product": "..." | null, "competitor": "Castrol" | null, "signal_types": ["request" | "complaint" | "competitor_move" | "price" | "new_outlet" | "other"], "gaps": ["spec" | "share" | "coverage"], "topic": "...", "points": ["..."], "confidence": 0.0}`;

const answerSchema = z.object({
  outlet: z.object({ name: z.string().nullable(), town: z.string().nullable().optional() }).nullable(),
  spec: z.string().nullable(),
  product: z.string().nullable().optional(),
  competitor: z.string().nullable(),
  signal_types: z.array(z.enum(["request", "complaint", "competitor_move", "price", "new_outlet", "other"])),
  gaps: z.array(z.enum(["spec", "share", "coverage"])),
  topic: z.string(),
  points: z.array(z.string().min(1)).min(1).max(4),
  confidence: z.number().min(0).max(1),
});
export type StructuringAnswer = z.infer<typeof answerSchema>;

export class StructuringRejected extends Error {
  constructor(readonly reasons: readonly string[]) {
    super(`structuring answer rejected: ${reasons.join("; ")}`);
    this.name = "StructuringRejected";
  }
}

// ------------------------------------------------------------- context --

/** Plan context first (rule 10): the Live plan's summary and priorities, or that there is none yet. */
export function structuringPlanContext(plan: LivePlan | null): string {
  if (!plan) return "No Live Territory Plan yet. Place the note on the gaps as defined in your instructions.";
  const priorities = Array.isArray(plan.priorities)
    ? (plan.priorities as { gap?: string; title?: string }[]).map((p) => `- ${p.gap}: ${p.title}`).join("\n")
    : "";
  return [`Live Territory Plan: ${plan.summary ?? ""}`, "Priorities:", priorities].join("\n");
}

export function outletContext(outlets: readonly OutletRow[]): string {
  return outlets.map((o) => `- ${o.name} (${o.town})`).join("\n");
}

export function competitorContext(competitors: readonly CompetitorRow[]): string {
  return competitors.map((c) => `- ${c.name}`).join("\n");
}

// ------------------------------------------------------------ matching --

export function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ae/g, "a")
    .replace(/oe/g, "o")
    .replace(/ue/g, "u")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** The one outlet the note names, by name (and town when given), or null if none or ambiguous. */
export function matchOutlet(
  named: { name: string | null; town?: string | null } | null,
  outlets: readonly OutletRow[],
): OutletRow | null {
  if (!named?.name) return null;
  const name = fold(named.name);
  if (!name) return null;
  let hits = outlets.filter((o) => fold(o.name) === name);
  if (hits.length === 0) hits = outlets.filter((o) => fold(o.name).includes(name) || name.includes(fold(o.name)));
  if (named.town && hits.length > 1) hits = hits.filter((o) => fold(o.town) === fold(named.town!));
  if (named.town && hits.length === 1 && fold(hits[0]!.town) !== fold(named.town)) return null;
  return hits.length === 1 ? hits[0]! : null;
}

export function matchCompetitor(name: string | null, competitors: readonly CompetitorRow[]): CompetitorRow | null {
  if (!name) return null;
  const f = fold(name);
  return competitors.find((c) => fold(c.name) === f) ?? null;
}

// --------------------------------------------------------------- result --

export interface Structured {
  readonly filed: boolean;
  readonly outlet: OutletRow | null;
  /** Best guess kept for one-tap filing when listed. */
  readonly suggestedOutlet: OutletRow | null;
  readonly competitor: CompetitorRow | null;
  readonly spec: string | null;
  readonly product: string | null;
  readonly signalTypes: readonly string[];
  readonly gaps: readonly Gap[];
  /** The gaps the model proposed, kept as the suggestion when the note is listed. */
  readonly proposedGaps: readonly Gap[];
  readonly topic: string;
  readonly points: readonly string[];
  readonly confidence: number;
  /** English summary, built in code. */
  readonly summary: string;
  /** Why it was listed, for the log. */
  readonly listedBecause: string | null;
}

function parseJson(raw: string): unknown {
  return JSON.parse(raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
}

/** A figure in a point must be one the note itself contains. */
export function figureProblems(points: readonly string[], note: string): string[] {
  const inNote = new Set((note.match(/\d+(?:[.,]\d+)?/g) ?? []).map((d) => d));
  const problems: string[] = [];
  for (const p of points) {
    for (const d of p.match(/\d+(?:[.,]\d+)?/g) ?? []) {
      if (!inNote.has(d)) problems.push(`point "${p}" has the figure ${d}, which the note does not contain`);
    }
  }
  return problems;
}

export function acceptStructuring(
  raw: string,
  note: string,
  outlets: readonly OutletRow[],
  competitors: readonly CompetitorRow[],
): Structured {
  let a: StructuringAnswer;
  try {
    a = answerSchema.parse(parseJson(raw));
  } catch {
    throw new StructuringRejected(["not the JSON shape asked for"]);
  }
  const problems = figureProblems(a.points, note);
  if (problems.length) throw new StructuringRejected(problems);

  const outlet = matchOutlet(a.outlet, outlets);
  const competitor = matchCompetitor(a.competitor, competitors);
  const gaps = [...new Set(a.gaps)] as Gap[];
  const topic = a.topic.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "other";

  let listedBecause: string | null = null;
  if (!outlet) listedBecause = a.outlet?.name ? `no single outlet matches "${a.outlet.name}"` : "no outlet named";
  else if (a.confidence < MIN_CONFIDENCE) listedBecause = `confidence ${a.confidence} below ${MIN_CONFIDENCE}`;

  const head = outlet ? `${outlet.name}, ${outlet.town}` : (a.outlet?.name ?? "Unknown outlet");
  return {
    filed: listedBecause === null,
    outlet: listedBecause === null ? outlet : null,
    suggestedOutlet: outlet,
    competitor,
    spec: a.spec,
    product: a.product ?? null,
    signalTypes: [...new Set(a.signal_types)],
    gaps: listedBecause === null ? gaps : [],
    proposedGaps: gaps,
    topic,
    points: a.points,
    confidence: a.confidence,
    summary: `${head}: ${a.points.join(", ")}.`,
    listedBecause,
  };
}
