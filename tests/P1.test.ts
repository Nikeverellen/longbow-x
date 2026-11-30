/**
 * P1 — Every tap is a label (the taps built so far: plan Approve / Change,
 * note Confirm / Correct, gap correction, filing a listed note). After a run,
 * an export of the labels table shows one complete row per tap: original
 * output, change (null only for a plain confirm or approve), who, model,
 * prompt version, plan and journey ID. Labels can't be edited or deleted.
 * Standing rules, held messages, actions and plays are later tasks.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { handleClick, handleMessage } from "../agents/intake/agent/lib/dm";
import { CONFIRM_ACTION, CORRECT_ACTION, FILE_ACTION, GAP_ACTION } from "../agents/intake/agent/lib/notes";
import { APPROVE_ACTION, CHANGE_ACTION } from "../agents/planner/agent/lib/plan-flow";
import { asServer } from "./db/harness";
import { GOOD_DRAFT, fakeModel, fakeSlack } from "./helpers/planner-fixtures";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";
import { actionsOf, dm, noteWorld } from "./helpers/dm-harness";

let w: Awaited<ReturnType<typeof noteWorld>>;
let rows: Record<string, unknown>[];

beforeAll(async () => {
  w = await noteWorld();
  const planner = fakeModel([GOOD_DRAFT, GOOD_DRAFT]);
  const corrected = { ...ANSWERS.mueller, competitor: "Total", points: ["wants 0W-20 hybrid", "currently Total"] };
  const d = w.deps([ANSWERS.mueller, corrected, ANSWERS.keller, ANSWERS.baar], { model: planner.model });
  const click = (userId: string, actionId: string, value: string, select = false) =>
    handleClick(d, fakeSlack().api, { actionId, userId, channelId: `D0${userId}`, ...(select ? { selectedOptionValue: value } : { value }) });

  // Plan: build, Change, redraft, Approve.
  let s = fakeSlack();
  await handleMessage(d, s.api, dm("U0NICOLAS", "build plan"));
  let card = s.calls.find((c) => c.body.blocks)!;
  await click("U0NICOLAS", CHANGE_ACTION, String(actionsOf(card).find((e) => e.action_id === CHANGE_ACTION)!.value));
  s = fakeSlack();
  await handleMessage(d, s.api, dm("U0NICOLAS", "Lead with Luzern"));
  card = s.calls.find((c) => c.body.blocks)!;
  await click("U0NICOLAS", APPROVE_ACTION, String(actionsOf(card).find((e) => e.action_id === APPROVE_ACTION)!.value));

  // Note 1: Correct → fix → Confirm.
  s = fakeSlack();
  await handleMessage(d, s.api, dm("U0MARCO", NOTES.mueller));
  await click("U0MARCO", CORRECT_ACTION, String(actionsOf(s.calls.at(-1)!).find((e) => e.action_id === CORRECT_ACTION)!.value));
  s = fakeSlack();
  await handleMessage(d, s.api, dm("U0MARCO", "not Castrol, Total"));
  await click("U0MARCO", CONFIRM_ACTION, String(actionsOf(s.calls.at(-1)!).find((e) => e.action_id === CONFIRM_ACTION)!.value));

  // Note 2: gap correction, then Confirm.
  s = fakeSlack();
  await handleMessage(d, s.api, dm("U0MARCO", NOTES.keller));
  const kellerCard = s.calls.at(-1)!;
  const gapOpt = (actionsOf(kellerCard).find((e) => e.action_id === GAP_ACTION)!.options as { value: string }[]).find((o) => o.value.endsWith("|coverage"))!;
  await click("U0MARCO", GAP_ACTION, gapOpt.value, true);
  await click("U0MARCO", CONFIRM_ACTION, String(actionsOf(kellerCard).find((e) => e.action_id === CONFIRM_ACTION)!.value));

  // Note 3: listed, then filed by Nicolas.
  await handleMessage(d, fakeSlack().api, dm("U0MARCO", NOTES.baar));
  const listed = (await w.signalRows()).find((r) => r.status === "listed")!;
  await click("U0NICOLAS", FILE_ACTION, `${listed.id}|garage-rossi|spec`, true);

  rows = await w.labelRows();
}, 120_000);

describe("P1: one complete label per tap", () => {
  it("every tap left exactly one label, in order", () => {
    expect(rows.map((r) => r.kind)).toEqual([
      "change", "change", "approve", // plan: Change tap, the change itself, Approve
      "correct", "correct", "confirm", // note 1: Correct tap, the correction, Confirm
      "gap_correct", "confirm", // note 2
      "file", // note 3
    ]);
  });

  it("each row has original output, who, model, prompt version, plan and journey ID", () => {
    for (const r of rows) {
      expect(r.original_output, String(r.kind)).not.toBeNull();
      expect(r.who, String(r.kind)).toMatch(/^(nicolas|marco)$/);
      expect(r.model, String(r.kind)).toMatch(/^mock\//);
      expect(r.prompt_version, String(r.kind)).toMatch(/^(planner\/v1|structuring\/v2)$/);
      expect(r.plan_id, String(r.kind)).toBe("plan-ch-pcmo");
      expect(String(r.journey_id), String(r.kind)).toMatch(/^J-(plan|note)-/);
      if (r.kind !== "confirm" && r.kind !== "approve") expect(r.change, String(r.kind)).not.toBeNull();
    }
  });

  it("labels can't be edited or deleted, even by the server", async () => {
    await expect(asServer(w.db, "update public.labels set who = 'marco'")).rejects.toThrow(/append-only/);
    await expect(asServer(w.db, "delete from public.labels")).rejects.toThrow(/append-only/);
  });
});
