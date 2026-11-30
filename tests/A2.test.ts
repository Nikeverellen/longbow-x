/**
 * A2 — Correction (VX-05b). Marco taps Correct and says "not Castrol, Total":
 * the stored signal shows Total, and the correction is written to the eval set
 * (a `correct` label with the note, the correction, before and after).
 * Also G1's one-tap gap correction, logged the same way.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { handleClick, handleMessage } from "../agents/intake/agent/lib/dm";
import { CONFIRM_ACTION, CORRECT_ACTION, GAP_ACTION } from "../agents/intake/agent/lib/notes";
import { evalSetFromLabels } from "../agents/structuring/agent/lib/eval-set";
import { makePlanLive } from "./db/harness";
import { fakeSlack } from "./helpers/planner-fixtures";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";
import { actionsOf, dm, noteWorld } from "./helpers/dm-harness";

let w: Awaited<ReturnType<typeof noteWorld>>;
beforeEach(async () => {
  w = await noteWorld();
  await makePlanLive(w.db);
}, 60_000);

const corrected = { ...ANSWERS.mueller, competitor: "Total", points: ["wants 0W-20 hybrid", "currently Total", "delivery late twice"] };

describe("A2: Correct → 'not Castrol, Total' → stored signal shows Total", () => {
  it("the reply is taken as the correction, the card is redone, and the signal shows Total", async () => {
    const d = w.deps([ANSWERS.mueller, corrected]);
    const s1 = fakeSlack();
    await handleMessage(d, s1.api, dm("U0MARCO", NOTES.mueller));
    const correct = actionsOf(s1.calls.at(-1)!).find((e) => e.action_id === CORRECT_ACTION)!;
    await handleClick(d, fakeSlack().api, { actionId: CORRECT_ACTION, value: String(correct.value), userId: "U0MARCO", channelId: "D0U0MARCO" });

    const s2 = fakeSlack();
    expect(await handleMessage(d, s2.api, dm("U0MARCO", "not Castrol, Total"))).toBe("note_corrected");
    expect(d.calls[1]!.newInput).toMatch(/Correction from the sender \(it overrides the note\): not Castrol, Total$/);
    expect(s2.calls.at(-1)!.body.text).toBe("Garage Müller, Zug: wants 0W-20 hybrid, currently Total, delivery late twice. Correct?");

    const [s] = await w.signalRows();
    expect(s).toMatchObject({ status: "pending", competitor_id: "total", original_quote: NOTES.mueller });

    // Confirm the corrected card: one signal, confirmed, showing Total.
    const confirm = actionsOf(s2.calls.at(-1)!).find((e) => e.action_id === CONFIRM_ACTION)!;
    expect(await handleClick(d, fakeSlack().api, { actionId: CONFIRM_ACTION, value: String(confirm.value), userId: "U0MARCO", channelId: "D0U0MARCO" })).toBe("note_confirmed");
    expect(await w.signalRows()).toHaveLength(1);
    expect((await w.signalRows())[0]).toMatchObject({ status: "confirmed", competitor_id: "total" });
  });

  it("the correction is an eval-set case: note, correction, before (Castrol) and after (Total)", async () => {
    const d = w.deps([ANSWERS.mueller, corrected]);
    const s1 = fakeSlack();
    await handleMessage(d, s1.api, dm("U0MARCO", NOTES.mueller));
    const value = String(actionsOf(s1.calls.at(-1)!).find((e) => e.action_id === CORRECT_ACTION)!.value);
    await handleClick(d, fakeSlack().api, { actionId: CORRECT_ACTION, value, userId: "U0MARCO", channelId: "D0U0MARCO" });
    await handleMessage(d, fakeSlack().api, dm("U0MARCO", "not Castrol, Total"));

    const cases = evalSetFromLabels(await w.labelRows());
    expect(cases).toHaveLength(1);
    expect(cases[0]).toMatchObject({
      kind: "correct",
      note: NOTES.mueller,
      correction: "not Castrol, Total",
      before: { competitor_id: "castrol" },
      expected: { competitor_id: "total" },
      promptVersion: "structuring/v1",
    });
  });

  it("without tapping Correct first, a second message is a new note, not a correction", async () => {
    const d = w.deps([ANSWERS.mueller, ANSWERS.keller]);
    await handleMessage(d, fakeSlack().api, dm("U0MARCO", NOTES.mueller));
    expect(await handleMessage(d, fakeSlack().api, dm("U0MARCO", NOTES.keller))).toBe("note_summary_posted");
    expect(await w.signalRows()).toHaveLength(2);
  });
});

describe("G1 one-tap gap correction", () => {
  it("'Wrong gap?' → share replaces the gaps, before or after Confirm, logged as gap_correct and in the eval set", async () => {
    const d = w.deps([ANSWERS.mueller]);
    const s1 = fakeSlack();
    await handleMessage(d, s1.api, dm("U0MARCO", NOTES.mueller));
    const select = actionsOf(s1.calls.at(-1)!).find((e) => e.action_id === GAP_ACTION)!;
    const option = (select.options as { value: string }[]).find((o) => o.value.endsWith("|share"))!;
    const tap = fakeSlack();
    expect(await handleClick(d, tap.api, { actionId: GAP_ACTION, selectedOptionValue: option.value, userId: "U0MARCO", channelId: "D0U0MARCO" })).toBe("gap_corrected");
    expect(tap.calls[0]!.body.text).toBe("Gap changed to share.");
    expect(String((await w.signalRows())[0]!.gaps)).toBe("{share}");
    const cases = evalSetFromLabels(await w.labelRows());
    expect(cases[0]).toMatchObject({ kind: "gap_correct", note: NOTES.mueller, expected: { gaps: ["share"] } });
  });

  it("someone else can't change the gap", async () => {
    const d = w.deps([ANSWERS.mueller]);
    const s1 = fakeSlack();
    await handleMessage(d, s1.api, dm("U0MARCO", NOTES.mueller));
    const v = (actionsOf(s1.calls.at(-1)!).find((e) => e.action_id === GAP_ACTION)!.options as { value: string }[])[0]!.value;
    expect(await handleClick(d, fakeSlack().api, { actionId: GAP_ACTION, selectedOptionValue: v, userId: "U0SANDRA", channelId: "D0X" })).toBe("gap_refused");
  });
});
