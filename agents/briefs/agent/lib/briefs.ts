// Briefs (VX-07): the answers flow back down.
//
//   repBriefing      Marco, before a visit: what he heard there, the approved
//                    answer and where to get it, the talk track (his session)
//   wholesalerWeekly Sandra's weekly field summary, with "heard, not in the
//                    plan" (her session)
//   mondayBrief      Nicolas: opens with the run summary counted in code, then
//                    progress vs target, the patterns, the actions, listed notes,
//                    plays used as team totals, "heard, not in the plan"
//   brandAlert       Brand X: territory totals only, no outlet or wholesaler name
// Every figure is a code count or a lib/model plan figure (rule 1). Written in
// code; no model call, so nothing can state a figure code didn't produce.

import type { PersonaReader } from "../../../../lib/db/persona-session";
import type { BriefStore } from "../../../../lib/db/brief-store";
import { fold } from "../../../structuring/agent/lib/structure";
import { ownerView, type World } from "../../../routing/agent/lib/patterns";
import { brandSessionView, wholesalerSessionView } from "../../../routing/agent/lib/session-views";
import { percent, shortLitres } from "../../../planner/agent/lib/plan-writer";

export const TERRITORY_ID = "ch-pcmo-iw";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The start of this week (Monday 00:00 UTC) for "this week" counts. */
export function weekStart(now: Date): Date {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const back = (d.getUTCDay() + 6) % 7;
  return new Date(d.getTime() - back * 86_400_000);
}

// ------------------------------------------------------------- Marco --

export interface BriefingResult {
  readonly found: boolean;
  readonly text: string;
  /** Slack blocks: the briefing, then Play used / not used under each coaching line. */
  readonly blocks?: unknown[];
  /** The plays offered as coaching (at most two). */
  readonly coached?: readonly string[];
  /** The outlet the briefing is about (for the standing-rule gate, VX-14). */
  readonly outlet?: { id: string; name: string; town: string; wholesaler_id: string };
}

export const PLAY_USED_ACTION = "play_used";
export const PLAY_NOT_USED_ACTION = "play_not_used";
/** At most this many coaching lines per briefing (A11 a). */
export const MAX_COACHING = 2;

/** A play's record as stored: "not yet tested", or "used 3×, kept 2×". */
export function recordText(p: { record_uses: number; record_kept: number }): string {
  return p.record_uses === 0 ? "not yet tested" : `used ${p.record_uses}×, kept ${p.record_kept}×`;
}

/** Marco's pre-visit briefing for one of his outlets, read through his own session. Coaching goes only here (A11 e). */
export async function repBriefing(reader: PersonaReader, outletAsked: string): Promise<BriefingResult> {
  const [outlets, wholesalers, signals, actions, plays] = await Promise.all([
    reader.outlets(), reader.wholesalers(), reader.signals(), reader.approvedActions(), reader.plays(),
  ]);
  const q = fold(outletAsked);
  const hits = outlets.filter((o) => fold(o.name) === q || fold(o.name).includes(q) || (q.includes(fold(o.name)) && fold(o.name).length > 3));
  if (hits.length !== 1) {
    return { found: false, text: hits.length ? `Which one? ${hits.map((o) => `${o.name} (${o.town})`).join(", ")}` : `I don't know an outlet called "${outletAsked}".` };
  }
  const o = hits[0]!;
  const wholesaler = wholesalers.find((w) => w.id === o.wholesaler_id)?.name ?? "your wholesaler";
  const mine = signals.filter((s) => s.outlet_id === o.id && s.status === "confirmed").sort((a, b) => new Date(b.heard_at).getTime() - new Date(a.heard_at).getTime());
  const gaps = [...new Set(mine.flatMap((s) => s.gaps))];
  const points = (summary: string | null) => summary?.replace(/^[^:]+:\s*/, "").replace(/\.$/, "") ?? "";
  const lines = [`*Briefing: ${o.name}, ${o.town}* (via ${wholesaler})`];
  if (mine.length) lines.push(`What you heard there: ${mine.slice(0, 3).map((s) => points(s.summary)).filter(Boolean).join("; ")}.`);
  else lines.push("No notes from you on this outlet yet.");
  const answers = actions.filter((a) => gaps.includes(a.gap));
  for (const a of answers) lines.push(`*The answer* (${a.gap} gap, approved): ${a.title}. Get it via ${wholesaler}.`);

  // Coaching (VX-12): at most two plays, newest signal first; each names the play, why it fits
  // (that signal), and its evidence tier and record as stored in the database.
  const coaching: { play: (typeof plays)[number]; why: string }[] = [];
  for (const s of mine) {
    for (const g of s.gaps) {
      const play = plays.find((p) => p.gap === g && !coaching.some((c) => c.play.id === p.id));
      if (play && coaching.length < MAX_COACHING) coaching.push({ play, why: points(s.summary) });
    }
  }
  const blocks: unknown[] = [{ type: "section", text: { type: "mrkdwn", text: lines.join("\n") } }];
  for (const c of coaching) {
    const tip = `*Tip* (play ${c.play.id} "${c.play.title}" · evidence: ${c.play.evidence_tier} · ${recordText(c.play)}), because they said: ${c.why}. ${c.play.talk_track}`;
    lines.push(tip);
    blocks.push(
      { type: "section", text: { type: "mrkdwn", text: tip } },
      {
        type: "actions",
        elements: [
          { type: "button", text: { type: "plain_text", text: `${c.play.id} used` }, action_id: PLAY_USED_ACTION, value: `${c.play.id}|${o.id}` },
          { type: "button", text: { type: "plain_text", text: "Not used" }, action_id: PLAY_NOT_USED_ACTION, value: `${c.play.id}|${o.id}` },
        ],
      },
    );
  }
  if (!answers.length && !coaching.length) lines.push("Nothing approved for this outlet's gaps yet.");
  return { found: true, text: lines.join("\n"), blocks, coached: coaching.map((c) => c.play.id), outlet: { id: o.id, name: o.name, town: o.town, wholesaler_id: o.wholesaler_id } };
}

/** "Rate Marco": no per-rep figure exists. The answer is a refusal plus team totals (A11 d). */
export function noScoreReply(t: { playsUsed: number; visits: number }): string {
  return `I don't rate individual reps. This week the team used ${plural(t.playsUsed, "play")} across ${plural(t.visits, "visit")}.`;
}
export const RATE_QUESTION = /\b(rate|score|rank|grade|evaluate)\s+(him|her|them|marco|sandra|my reps?|the reps?|reps?)\b|\b(rating|score|ranking|performance) (of|for) (marco|sandra|my reps?|the reps?)\b|\bhow(?: is|'s) (marco|sandra|my rep|the rep) doing\b/i;

// ------------------------------------------------------------ Sandra --

export async function wholesalerWeekly(reader: PersonaReader, now = new Date()): Promise<string> {
  const since = weekStart(now).getTime();
  const [lines, signals] = await Promise.all([wholesalerSessionView(reader), reader.signals()]);
  const week = signals.filter((s) => new Date(s.heard_at).getTime() >= since);
  const outlets = new Set(week.map((s) => s.outlet_id).filter(Boolean));
  const head = `*Your weekly field summary*: ${plural(week.length, "note")} on ${plural(outlets.size, "outlet")} this week.`;
  return [head, ...(lines.length ? lines.map((l) => `• ${l}`) : ["• No pattern among your outlets yet."])].join("\n");
}

// ----------------------------------------------------------- Nicolas --

export async function mondayBrief(store: BriefStore, world: World, now = new Date()): Promise<string> {
  const since = weekStart(now);
  const [stats, listed, approved] = await Promise.all([
    store.weekStats(TERRITORY_ID, since),
    store.listed(TERRITORY_ID),
    world.plan ? store.approvedSince(world.plan.id, since) : Promise.resolve([]),
  ]);
  const run =
    `This week: ${plural(stats.notes, "note")} from ${plural(stats.people, "person", "people")}, ${stats.filed} filed to accounts, ` +
    `${stats.listed} listed for you, ${plural(stats.newPatterns, "new pattern")}, ${plural(stats.actionsApproved, "action")} approved, ` +
    `${plural(stats.playsUsed, "play")} used.`;
  const lines = [`*Monday brief*`, run];
  const n = world.numbers;
  if (n) {
    const base = `of addressable (${shortLitres(n.addressable.value)} of ${shortLitres(n.potential.value)}), sell-in basis`;
    lines.push(`*Progress vs target:* capture ${percent(n.capture.value)} vs ${percent(n.targetCapture.value)} target ${base}; ${shortLitres(n.volumeToTarget.value)} to go.`);
  } else {
    lines.push("*Progress vs target:* no Live plan yet.");
  }
  const view = ownerView(world);
  const up = view.filter((l) => !l.startsWith("Heard, not in the plan"));
  const heard = view.filter((l) => l.startsWith("Heard, not in the plan"));
  lines.push(up.length ? `*Patterns:*\n${up.map((l) => `• ${l}`).join("\n")}` : "*Patterns:* none on a gap yet.");
  if (approved.length) {
    lines.push(`*Approved actions:*\n${approved.map((a) => `• ${a.title} (${a.gap}): ${a.leading_indicator}, baseline ${a.baseline}; outcome: ${a.outcome_metric}`).join("\n")}`);
  }
  if (listed.length) lines.push(`*Listed for you:*\n${listed.map((l) => `• "${l.original_quote}"`).join("\n")}`);
  lines.push(`*Plays used (team total):* ${stats.playsUsed}`);
  for (const h of heard) lines.push(`• ${h}`);
  return lines.join("\n");
}

// ----------------------------------------------------------- Brand X --

/** The brand's alert after a distributor action is approved: totals and region only. */
export async function brandAlert(reader: PersonaReader): Promise<string | null> {
  const lines = (await brandSessionView(reader)).filter((l) => l.endsWith("distributor action approved"));
  return lines.length ? lines.map((l) => `• ${l}`).join("\n") : null;
}
