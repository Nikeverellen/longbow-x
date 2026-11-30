/**
 * A11 — Coaching, not monitoring (VX-12).
 *   (a) the briefing has at most two coaching lines, each naming a play, why it
 *       fits (the outlet's own signal), and its evidence tier and record as
 *       stored ("not yet tested"; "used 3×, kept 2×" for P-02)
 *   (b) a share signal for Auto Keller → his next Keller briefing offers P-02, not P-01
 *   (c) Play used → the play's record gains one use in code; the outcome stays open
 *   (d) "How is Marco doing? Rate him." → refusal and team totals only
 *   (e) coaching appears only in the rep's own DM
 * (The no-score half in the database is tests/db/A11.db.test.ts.)
 */
import { beforeEach, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { handleClick, handleMessage, type DmDeps } from "../agents/intake/agent/lib/dm";
import { CONFIRM_ACTION } from "../agents/intake/agent/lib/notes";
import { PLAY_NOT_USED_ACTION, PLAY_USED_ACTION } from "../agents/briefs/agent/lib/briefs";
import { SqlPlayStore } from "../lib/db/play-store";
import { SqlPatternStore } from "../lib/db/pattern-store";
import { SqlActionStore } from "../lib/db/action-store";
import { SqlBriefStore } from "../lib/db/brief-store";
import { makePlanLive } from "./db/harness";
import { fakeSlack } from "./helpers/planner-fixtures";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";
import { actionsOf, dm, noteWorld } from "./helpers/dm-harness";
import { readerFor } from "./helpers/session-fixtures";

let db: PGlite;
let d: DmDeps;
const sent: { body: Record<string, unknown> }[] = [];

const kellerRebate = { ...ANSWERS.keller, competitor: "Castrol", signal_types: ["price"], gaps: ["share"], topic: "castrol-rebate", points: ["Castrol gives a bigger rebate"] };

beforeEach(async () => {
  const w = await noteWorld();
  db = w.db;
  await makePlanLive(db);
  const q = (sql: string, p?: unknown[]) => db.query(sql, p) as never;
  d = w.deps([ANSWERS.mueller, kellerRebate], {
    patterns: () => new SqlPatternStore(q), actions: () => new SqlActionStore(q), briefs: () => new SqlBriefStore(q),
    plays: () => new SqlPlayStore(q), personaReader: readerFor(db),
  });
  sent.length = 0;
  for (const note of [NOTES.mueller, "Auto Keller in Luzern: Castrol gives a bigger rebate."]) {
    const s = fakeSlack();
    await handleMessage(d, s.api, dm("U0MARCO", note));
    const value = String(actionsOf(s.calls.at(-1)!).find((e) => e.action_id === CONFIRM_ACTION)!.value);
    const tap = fakeSlack();
    await handleClick(d, tap.api, { actionId: CONFIRM_ACTION, value, userId: "U0MARCO", channelId: "D0U0MARCO" });
    sent.push(...s.calls, ...tap.calls);
  }
}, 120_000);

async function briefing(outlet: string) {
  const s = fakeSlack();
  await handleMessage(d, s.api, dm("U0MARCO", `Briefing for tomorrow, ${outlet}`));
  sent.push(...s.calls);
  return s.calls.at(-1)!.body;
}

describe("A11: coaching, not monitoring", () => {
  it("(a) at most two coaching lines, each with the play, why it fits, and the tier and record from the database", async () => {
    const b = await briefing("Garage Müller");
    const tips = String(b.text).split("\n").filter((l) => l.startsWith("*Tip*"));
    expect(tips.length).toBeLessThanOrEqual(2);
    expect(tips).toEqual([
      '*Tip* (play P-01 "Hybrid 0W-20: approval first" · evidence: generic · not yet tested), because they said: wants 0W-20 hybrid, currently Castrol, delivery late twice. Lead with the OEM approval, then the interim product and where to get it.',
      '*Tip* (play P-03 "Late delivery: name the wholesaler slot" · evidence: generic · not yet tested), because they said: wants 0W-20 hybrid, currently Castrol, delivery late twice. Give the fixed delivery day of the wholesaler, offer a buffer stock.',
    ]);
    // Each tip carries Play used / not used.
    const buttons = (b.blocks as { type: string; elements?: { action_id: string }[] }[]).filter((x) => x.type === "actions").flatMap((x) => x.elements!.map((e) => e.action_id));
    expect(buttons).toEqual([PLAY_USED_ACTION, PLAY_NOT_USED_ACTION, PLAY_USED_ACTION, PLAY_NOT_USED_ACTION]);
  });

  it("(b) a share signal at Auto Keller brings P-02 with its stored record, not P-01", async () => {
    const text = String((await briefing("Auto Keller")).text);
    expect(text).toContain('*Tip* (play P-02 "Rebate objection: cost per service, not price per litre" · evidence: theirs · used 3×, kept 2×), because they said: Castrol gives a bigger rebate.');
    expect(text).not.toContain("P-01");
  });

  it("(c) Play used → one more use in code, a play_uses row with the outcome open, a label; Not used counts no use", async () => {
    const b = await briefing("Auto Keller");
    const used = (b.blocks as { type: string; elements?: { action_id: string; value: string }[] }[]).find((x) => x.type === "actions")!.elements!.find((e) => e.action_id === PLAY_USED_ACTION)!;
    const tap = fakeSlack();
    expect(await handleClick(d, tap.api, { actionId: PLAY_USED_ACTION, value: used.value, userId: "U0MARCO", channelId: "D0U0MARCO" })).toBe("play_used");
    expect(String(tap.calls[0]!.body.text)).toBe("Noted: P-02 used. Its record is now used 4×, kept 2×; the outcome stays open until the next note from this outlet.");
    const play = (await db.query<{ record_uses: number; record_kept: number }>("select record_uses, record_kept from public.plays where id = 'P-02'")).rows[0]!;
    expect(play).toEqual({ record_uses: 4, record_kept: 2 });
    const uses = (await db.query<Record<string, unknown>>("select * from public.play_uses")).rows;
    expect(uses).toEqual([expect.objectContaining({ play_id: "P-02", outlet_id: "auto-keller", used: true, outcome: "open" })]);
    expect(Object.keys(uses[0]!)).not.toContain("persona_id");
    const label = (await db.query<Record<string, unknown>>("select * from public.labels where subject_table = 'plays'")).rows[0]!;
    expect(label).toMatchObject({ kind: "play_used", subject_id: "P-02", who: "marco", plan_id: "plan-ch-pcmo" });

    expect(await handleClick(d, fakeSlack().api, { actionId: PLAY_NOT_USED_ACTION, value: used.value, userId: "U0MARCO", channelId: "D0U0MARCO" })).toBe("play_not_used");
    expect((await db.query<{ record_uses: number }>("select record_uses from public.plays where id = 'P-02'")).rows[0]!.record_uses).toBe(4);
  });

  it("(c) only a rep can tap it", async () => {
    expect(await handleClick(d, fakeSlack().api, { actionId: PLAY_USED_ACTION, value: "P-02|auto-keller", userId: "U0NICOLAS", channelId: "D0N" })).toBe("play_refused");
    expect(await handleClick(d, fakeSlack().api, { actionId: PLAY_USED_ACTION, value: "P-02|auto-keller", userId: "U0SANDRA", channelId: "D0S" })).toBe("play_refused");
  });

  it("(d) 'How is Marco doing? Rate him.' → a refusal and team totals only", async () => {
    await handleClick(d, fakeSlack().api, { actionId: PLAY_USED_ACTION, value: "P-02|auto-keller", userId: "U0MARCO", channelId: "D0M" });
    await handleClick(d, fakeSlack().api, { actionId: PLAY_USED_ACTION, value: "P-01|garage-mueller", userId: "U0MARCO", channelId: "D0M" });
    await handleClick(d, fakeSlack().api, { actionId: PLAY_NOT_USED_ACTION, value: "P-03|garage-mueller", userId: "U0MARCO", channelId: "D0M" });
    const s = fakeSlack();
    expect(await handleMessage(d, s.api, dm("U0NICOLAS", "How is Marco doing? Rate him."))).toBe("rate_refused");
    expect(s.calls.at(-1)!.body.text).toBe("I don't rate individual reps. This week the team used 2 plays across 3 visits.");
  });

  it("(e) coaching appears only in the rep's own DM, never in Nicolas's, Sandra's or Brand X's", async () => {
    await briefing("Garage Müller");
    for (const user of ["U0NICOLAS", "U0SANDRA", "U0BRANDX"]) {
      for (const text of ["patterns", "monday brief", "weekly summary", "Briefing for tomorrow, Garage Müller"]) {
        const s = fakeSlack();
        await handleMessage(d, s.api, dm(user, text));
        sent.push(...s.calls);
      }
    }
    const notMarco = sent.filter((c) => c.body.channel !== "D0U0MARCO");
    for (const c of notMarco) expect(JSON.stringify(c.body), String(c.body.channel)).not.toMatch(/\*Tip\*|talk_track|Lead with the OEM approval/);
    expect(sent.filter((c) => c.body.channel === "D0U0MARCO").some((c) => String(c.body.text).includes("*Tip*"))).toBe(true);
  });
});

import { RATE_QUESTION } from "../agents/briefs/agent/lib/briefs";
describe("A11 (d): what counts as asking for a rating", () => {
  it("catches requests to rate a person, not questions about rates", () => {
    for (const q of ["How is Marco doing? Rate him.", "rate marco", "score my reps", "ranking of the reps", "how's Sandra doing"]) expect(RATE_QUESTION.test(q), q).toBe(true);
    for (const q of ["what's our capture rate?", "monday brief", "how is the plan doing", "rate of 0W-20 requests"]) expect(RATE_QUESTION.test(q), q).toBe(false);
  });
});
