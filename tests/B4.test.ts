/**
 * B4 — Wholesaler to wholesaler, through the API (VX-09). Sandra never sees
 * anything from Grossist Ost: not its outlets, not its counts, not that it
 * exists in this plan. Her session reads, and her "patterns" DM, built only
 * from those reads. (The bare RLS half is tests/db/B4.db.test.ts.)
 */
import { describe, expect, it } from "vitest";
import { handleClick, handleMessage } from "../agents/intake/agent/lib/dm";
import { CONFIRM_ACTION } from "../agents/intake/agent/lib/notes";
import { SqlPatternStore } from "../lib/db/pattern-store";
import { recount } from "../agents/routing/agent/lib/patterns";
import { makePlanLive } from "./db/harness";
import { fakeSlack } from "./helpers/planner-fixtures";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";
import { actionsOf, dm, noteWorld } from "./helpers/dm-harness";
import { readerFor } from "./helpers/session-fixtures";

const GROSSIST_OST = ["Grossist Ost", "grossist-ost", "Garage Frei", "Auto Brunner", "Garage Weber", "Garage Steiner", "Auto Huber", "Garage Kälin", "Sursee", "Emmen", "Kriens", "Horw", "Rotkreuz", "Einsiedeln", "8 outlets", "2 wholesalers"];

describe("B4 via the API: nothing of Grossist Ost reaches Sandra", () => {
  it("her session reads only her wholesaler, outlets, signals and patterns", async () => {
    const w = await noteWorld();
    await makePlanLive(w.db);
    await recount(new SqlPatternStore((sql, p) => w.db.query(sql, p) as never));
    const r = readerFor(w.db)("sandra");
    expect((await r.wholesalers()).map((x) => x.id)).toEqual(["autoteile-mitte"]);
    expect((await r.outlets()).every((o) => o.wholesaler_id === "autoteile-mitte")).toBe(true);
    expect((await r.signals()).length).toBe(0);
    expect((await r.patterns()).every((p) => p.scope_level === "wholesaler" && p.wholesaler_id === "autoteile-mitte")).toBe(true);
    expect(await r.brandPatternTotals().catch(() => "refused")).toBe("refused");
  }, 60_000);

  it("after the demo, Sandra's 'patterns' DM names her 3 and nothing of Grossist Ost", async () => {
    const w = await noteWorld();
    await makePlanLive(w.db);
    const patterns = new SqlPatternStore((sql, p) => w.db.query(sql, p) as never);
    const d = w.deps([ANSWERS.mueller, ANSWERS.keller, ANSWERS.rossi], { patterns: () => patterns, personaReader: readerFor(w.db) });
    for (const [user, note] of [["U0MARCO", NOTES.mueller], ["U0MARCO", NOTES.keller], ["U0SANDRA", NOTES.rossi]] as const) {
      const s = fakeSlack();
      await handleMessage(d, s.api, dm(user, note));
      const value = String(actionsOf(s.calls.at(-1)!).find((e) => e.action_id === CONFIRM_ACTION)!.value);
      await handleClick(d, fakeSlack().api, { actionId: CONFIRM_ACTION, value, userId: user, channelId: `D0${user}` });
    }
    const s = fakeSlack();
    await handleMessage(d, s.api, dm("U0SANDRA", "patterns"));
    const text = String(s.calls.at(-1)!.body.text);
    expect(text).toContain("3 of my outlets on the spec gap, 0W-20 hybrid: Auto Keller, Garage Müller, Garage Rossi");
    for (const n of GROSSIST_OST) expect(text, n).not.toContain(n);
  }, 60_000);
});
