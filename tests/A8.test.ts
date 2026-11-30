/**
 * A8 — Listed, not filed (VX-05b). The Baar note matches no account and has no
 * clear gap: it's attached to no account, gap or pattern, Marco gets "Not
 * matched — listed for Nicolas.", Nicolas sees it with the original quote and
 * files it in one tap (outlet × gap), stored as a label. Listed notes never
 * form a pattern until filed. (The Monday brief and the screen are VX-07/VX-08.)
 */
import { beforeEach, describe, expect, it } from "vitest";
import { handleClick, handleMessage } from "../agents/intake/agent/lib/dm";
import { FILE_ACTION } from "../agents/intake/agent/lib/notes";
import { asServer, makePlanLive } from "./db/harness";
import { fakeSlack } from "./helpers/planner-fixtures";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";
import { actionsOf, dm, noteWorld } from "./helpers/dm-harness";

let w: Awaited<ReturnType<typeof noteWorld>>;
beforeEach(async () => {
  w = await noteWorld();
  await makePlanLive(w.db);
}, 60_000);

async function listBaar() {
  const d = w.deps([ANSWERS.baar]);
  const slack = fakeSlack();
  expect(await handleMessage(d, slack.api, dm("U0MARCO", NOTES.baar))).toBe("note_listed");
  expect(slack.calls.at(-1)!.body.text).toBe("Not matched — listed for Nicolas.");
  return d;
}

describe("A8: listed, not filed", () => {
  it("the Baar note is on no account, no gap", async () => {
    await listBaar();
    const [s] = await w.signalRows();
    expect(s).toMatchObject({ status: "listed", outlet_id: null, original_quote: NOTES.baar });
    expect(String(s!.gaps)).toBe("{}");
  });

  it("Nicolas asks 'listed' and sees it with the original quote and a 'File to…' menu", async () => {
    const d = await listBaar();
    const slack = fakeSlack();
    expect(await handleMessage(d, slack.api, dm("U0NICOLAS", "listed"))).toBe("listed_posted");
    const card = slack.calls.at(-1)!;
    expect(String(card.body.text)).toContain(NOTES.baar);
    const menu = actionsOf(card).find((e) => e.action_id === FILE_ACTION)!;
    const groups = menu.option_groups as { options: { value: string }[] }[];
    expect(groups.length).toBe(12);
    expect(groups.flatMap((g) => g.options)).toHaveLength(36);
  });

  it("someone else asking 'listed' gets nothing listed", async () => {
    const d = await listBaar();
    expect(await handleMessage(d, fakeSlack().api, dm("U0MARCO", "listed"))).not.toBe("listed_posted");
  });

  it("one tap files it on an outlet and a gap, on the Live plan, stored as a 'file' label", async () => {
    const d = await listBaar();
    const slack = fakeSlack();
    await handleMessage(d, slack.api, dm("U0NICOLAS", "listed"));
    const [s] = await w.signalRows();
    const tap = fakeSlack();
    expect(await handleClick(d, tap.api, { actionId: FILE_ACTION, selectedOptionValue: `${s!.id}|garage-rossi|spec`, userId: "U0NICOLAS", channelId: "D0U0NICOLAS", messageTs: "1.2" })).toBe("filed");
    expect(tap.calls[0]).toMatchObject({ op: "chat.update", body: { text: "Filed to Garage Rossi, Baar on the spec gap." } });
    const [after] = await w.signalRows();
    expect(after).toMatchObject({ status: "confirmed", outlet_id: "garage-rossi", plan_id: "plan-ch-pcmo", reported_by: "marco" });
    expect(String(after!.gaps)).toBe("{spec}");
    const label = (await w.labelRows()).find((l) => l.kind === "file")!;
    expect(label).toMatchObject({ who: "nicolas", subject_id: s!.id, change: { outlet_id: "garage-rossi", gap: "spec" }, plan_id: "plan-ch-pcmo" });
  });

  it("only the owner can file, and only once", async () => {
    const d = await listBaar();
    const [s] = await w.signalRows();
    const v = `${s!.id}|garage-rossi|spec`;
    expect(await handleClick(d, fakeSlack().api, { actionId: FILE_ACTION, selectedOptionValue: v, userId: "U0MARCO", channelId: "D0X" })).toBe("file_refused_not_owner");
    expect(await handleClick(d, fakeSlack().api, { actionId: FILE_ACTION, selectedOptionValue: v, userId: "U0NICOLAS", channelId: "D0X" })).toBe("filed");
    expect(await handleClick(d, fakeSlack().api, { actionId: FILE_ACTION, selectedOptionValue: v, userId: "U0NICOLAS", channelId: "D0X" })).toBe("file_refused");
  });

  it("three listed notes about the same thing can't be put into a pattern until filed", async () => {
    for (let i = 0; i < 3; i++) await listBaar();
    const ids = (await w.signalRows()).map((r) => r.id as string);
    const pat = "00000000-0000-4000-8000-0000000000a8";
    await asServer(w.db, `insert into public.patterns (id, territory_id, plan_id, scope_level, topic, gap, outlet_count, window_start, window_end)
      values ('${pat}', 'ch-pcmo-iw', 'plan-ch-pcmo', 'territory', 'oil-consumption', 'coverage', 3, now() - interval '28 days', now())`);
    for (const id of ids) {
      await expect(asServer(w.db, `insert into public.pattern_signals (pattern_id, signal_id) values ('${pat}', '${id}')`)).rejects.toThrow(/listed|confirmed|filed/i);
    }
  });
});
