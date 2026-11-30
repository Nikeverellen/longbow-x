/**
 * A1 step 5 — Code counts 3 distinct outlets in 4 weeks at AutoTeile Mitte on
 * the spec gap → a pattern is created, from the Slack flow itself: Marco's two
 * notes and Sandra's one, each confirmed, recount after every Confirm.
 */
import { describe, expect, it } from "vitest";
import { handleClick, handleMessage } from "../agents/intake/agent/lib/dm";
import { CONFIRM_ACTION } from "../agents/intake/agent/lib/notes";
import { SqlPatternStore } from "../lib/db/pattern-store";
import { makePlanLive } from "./db/harness";
import { fakeSlack } from "./helpers/planner-fixtures";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";
import { actionsOf, dm, noteWorld } from "./helpers/dm-harness";

describe("A1 step 5: the third outlet makes the pattern", () => {
  it("after Müller and Keller: no AutoTeile Mitte pattern; after Rossi: one, with 3 outlets", async () => {
    const w = await noteWorld();
    await makePlanLive(w.db);
    const patterns = new SqlPatternStore((sql, p) => w.db.query(sql, p) as never);
    const d = w.deps([ANSWERS.mueller, ANSWERS.keller, ANSWERS.rossi], { patterns: () => patterns });
    const sendConfirm = async (user: string, note: string) => {
      const s = fakeSlack();
      await handleMessage(d, s.api, dm(user, note));
      const value = String(actionsOf(s.calls.at(-1)!).find((e) => e.action_id === CONFIRM_ACTION)!.value);
      expect(await handleClick(d, fakeSlack().api, { actionId: CONFIRM_ACTION, value, userId: user, channelId: "D0" })).toBe("note_confirmed");
    };
    const atm = async () =>
      (await w.db.query<{ outlet_count: number; gap: string }>("select outlet_count, gap from public.patterns where scope_level = 'wholesaler' and wholesaler_id = 'autoteile-mitte' and status = 'open'")).rows;

    await sendConfirm("U0MARCO", NOTES.mueller);
    await sendConfirm("U0MARCO", NOTES.keller);
    expect(await atm()).toEqual([]);
    await sendConfirm("U0SANDRA", NOTES.rossi);
    expect(await atm()).toEqual([{ outlet_count: 3, gap: "spec" }]);

    // And "patterns" in Sandra's DM shows it by name.
    const s = fakeSlack();
    expect(await handleMessage(d, s.api, dm("U0SANDRA", "patterns"))).toBe("patterns_posted");
    expect(String(s.calls.at(-1)!.body.text)).toContain("3 of my outlets on the spec gap");
  }, 60_000);
});
