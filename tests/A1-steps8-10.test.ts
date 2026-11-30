/**
 * A1 steps 8–10 (VX-07), on the state after demo step 7 (Müller, Keller from
 * Marco, Rossi from Sandra, all confirmed; the 0W-20 action approved):
 *   8   Marco: "Briefing for tomorrow, Garage Müller" → the answer (the approved
 *       interim 0W-20 product via AutoTeile Mitte) and the talk track
 *       (the coaching line and Play used / not used are VX-12)
 *   9   Brand X gets the alert: territory total, no outlet or wholesaler name
 *   10  Nicolas: "monday brief" → opens with the run summary counted in code,
 *       then progress vs the 18% target, the pattern, the action, listed notes
 *   +   Sandra's weekly field summary includes "heard, not in the plan"
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { handleClick, handleMessage, type DmDeps } from "../agents/intake/agent/lib/dm";
import { CONFIRM_ACTION } from "../agents/intake/agent/lib/notes";
import { APPROVE_ACTION_ID } from "../agents/routing/agent/lib/situation";
import { SqlPatternStore } from "../lib/db/pattern-store";
import { SqlActionStore } from "../lib/db/action-store";
import { SqlBriefStore } from "../lib/db/brief-store";
import { asServer, makePlanLive } from "./db/harness";
import { fakeSlack } from "./helpers/planner-fixtures";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";
import { actionsOf, dm, noteWorld } from "./helpers/dm-harness";
import { readerFor } from "./helpers/session-fixtures";

let db: PGlite;
let d: DmDeps;
let brandCalls: { body: Record<string, unknown> }[] = [];

beforeAll(async () => {
  const w = await noteWorld();
  db = w.db;
  await makePlanLive(db);
  const q = (sql: string, p?: unknown[]) => db.query(sql, p) as never;
  d = w.deps([ANSWERS.mueller, ANSWERS.keller, ANSWERS.rossi, ANSWERS.baar], {
    patterns: () => new SqlPatternStore(q), actions: () => new SqlActionStore(q), briefs: () => new SqlBriefStore(q), personaReader: readerFor(db),
  });
  for (const [user, note] of [["U0MARCO", NOTES.mueller], ["U0MARCO", NOTES.keller], ["U0SANDRA", NOTES.rossi]] as const) {
    const s = fakeSlack();
    await handleMessage(d, s.api, dm(user, note));
    const value = String(actionsOf(s.calls.at(-1)!).find((e) => e.action_id === CONFIRM_ACTION)!.value);
    await handleClick(d, fakeSlack().api, { actionId: CONFIRM_ACTION, value, userId: user, channelId: `D0${user}` });
  }
  await handleMessage(d, fakeSlack().api, dm("U0MARCO", NOTES.baar)); // one listed note
  // Sandra hears about a 20 L pack twice (no gap).
  await asServer(db, `insert into public.signals (territory_id, outlet_id, reported_by, source, status, topic, product, gaps, summary, original_quote, confirmed_at, journey_id)
    values ('ch-pcmo-iw', 'auto-meier', 'sandra', 'text', 'confirmed', '20l-pack', '20 L pack', '{}', 's', 'Auto Meier wants a 20 L pack', now(), 'J-20-1'),
           ('ch-pcmo-iw', 'garage-bianchi', 'sandra', 'text', 'confirmed', '20l-pack', '20 L pack', '{}', 's', 'Bianchi too', now(), 'J-20-2')`);
  const [action] = (await db.query<{ id: string }>("select id from public.actions where status = 'proposed'")).rows;
  const tap = fakeSlack();
  await handleClick(d, tap.api, { actionId: APPROVE_ACTION_ID, value: action!.id, userId: "U0NICOLAS", channelId: "D0N" });
  brandCalls = tap.calls.filter((c) => c.body.channel === "U0BRANDX");
}, 120_000);

describe("A1 step 8: Marco's pre-visit briefing", () => {
  it("has the answer and where to get it, and the coaching for the gaps he heard", async () => {
    const s = fakeSlack();
    expect(await handleMessage(d, s.api, dm("U0MARCO", "Briefing for tomorrow, Garage Müller"))).toBe("briefing_posted");
    const text = String(s.calls.at(-1)!.body.text);
    expect(text).toContain("*Briefing: Garage Müller, Zug* (via AutoTeile Mitte AG)");
    expect(text).toContain("What you heard there: wants 0W-20 hybrid, currently Castrol, delivery late twice.");
    expect(text).toContain("*The answer* (spec gap, approved): Interim approved product + wholesaler listing + rep talk track. Get it via AutoTeile Mitte AG.");
    // Coaching lines (VX-12, tests/A11.test.ts) replace the bare talk tracks.
    expect(text).toContain('*Tip* (play P-01 "Hybrid 0W-20: approval first" · evidence: generic · not yet tested), because they said: wants 0W-20 hybrid, currently Castrol, delivery late twice. Lead with the OEM approval, then the interim product and where to get it.');
  });

  it("an unknown outlet gets a question back, not a guess", async () => {
    const s = fakeSlack();
    expect(await handleMessage(d, s.api, dm("U0MARCO", "Briefing for tomorrow, Garage Nowhere"))).toBe("briefing_unknown_outlet");
  });
});

describe("A1 step 9 / U1c: Brand X's alert", () => {
  it("after Approve: central Switzerland, the total, distributor action approved; no outlet or wholesaler name, no count of wholesalers", () => {
    expect(brandCalls).toHaveLength(1);
    const text = String(brandCalls[0]!.body.text);
    expect(text).toBe("• Central Switzerland × PCMO: 0W-20 on the spec gap, 8 outlets, distributor action approved");
    for (const n of ["Müller", "Keller", "Rossi", "Frei", "AutoTeile", "Grossist", "wholesaler"]) expect(text).not.toContain(n);
  });
});

describe("A1 step 10: the Monday brief", () => {
  it("opens with the run summary counted in code, then progress vs target, the pattern, the action, the listed note", async () => {
    const s = fakeSlack();
    expect(await handleMessage(d, s.api, dm("U0NICOLAS", "monday brief"))).toBe("monday_brief_posted");
    const text = String(s.calls.at(-1)!.body.text);
    const lines = text.split("\n");
    expect(lines[0]).toBe("*Monday brief*");
    expect(lines[1]).toBe("This week: 6 notes from 2 people, 5 filed to accounts, 1 listed for you, 1 new pattern, 1 action approved, 0 plays used.");
    expect(text).toContain("*Progress vs target:* capture 14.8% vs 18% target of addressable (540k L of 1M L), sell-in basis; 17.2k L to go.");
    expect(text).toContain("0W-20 hybrid: 8 outlets via 2 wholesalers on the spec gap (50% of the gap to your 18% target).");
    expect(text).toContain("Interim approved product + wholesaler listing + rep talk track (spec): weekly 0W-20 requests, baseline 8");
    expect(text).toContain(`*Listed for you:*\n• "${NOTES.baar}"`);
    expect(text).toContain("*Plays used (team total):* 0");
  });

  it("every count in the run summary equals the database", async () => {
    const n = async (sql: string) => Number((await db.query<{ n: number }>(sql)).rows[0]!.n);
    expect(await n("select count(*)::int as n from public.signals where source in ('text','voice')")).toBe(6);
    expect(await n("select count(distinct reported_by)::int as n from public.signals where source in ('text','voice')")).toBe(2);
    expect(await n("select count(*)::int as n from public.signals where source in ('text','voice') and status = 'listed'")).toBe(1);
    expect(await n("select count(*)::int as n from public.actions where status = 'approved'")).toBe(1);
  });
});

describe("Sandra's weekly field summary", () => {
  it("has her pattern by name and 'heard, not in the plan', nothing of Grossist Ost", async () => {
    const s = fakeSlack();
    expect(await handleMessage(d, s.api, dm("U0SANDRA", "weekly summary"))).toBe("weekly_posted");
    const text = String(s.calls.at(-1)!.body.text);
    expect(text).toContain("*Your weekly field summary*:");
    expect(text).toContain("3 of my outlets on the spec gap, 0W-20 hybrid: Auto Keller, Garage Müller, Garage Rossi");
    expect(text).toContain("Heard, not in the plan: 20 L pack (2 outlets: Auto Meier, Garage Bianchi)");
    for (const n of ["Grossist", "Frei", "Brunner", "8 outlets"]) expect(text).not.toContain(n);
  });
});
