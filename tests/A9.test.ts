/**
 * A9 — A typed rule becomes a code gate (VX-14, rule 6).
 * Nicolas: "Nothing goes to Garage Müller without my yes." → the rule as
 * understood, Confirm → one active standing_rule row with his words.
 *   (a) Marco's next briefing for Garage Müller is held; Nicolas gets
 *       Send / Edit / Drop; nothing reaches Marco until Send
 *   (b) a forced send that skips the gate is blocked by code and logged
 *   (c) other outlets are unaffected
 *   (d) "Remove the rule for Garage Müller" lifts it, confirmed and logged
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { handleClick, handleMessage, type DmDeps } from "../agents/intake/agent/lib/dm";
import { CONFIRM_ACTION } from "../agents/intake/agent/lib/notes";
import { BlockedByRule, HELD_DROP, HELD_EDIT, HELD_SEND, RULE_CANCEL, RULE_CONFIRM, RULE_REMOVE_CONFIRM, deliver, parseRuleRequest } from "../lib/gate/standing-rules";
import { SqlRuleStore } from "../lib/db/rule-store";
import { makePlanLive } from "./db/harness";
import { fakeSlack } from "./helpers/planner-fixtures";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";
import { actionsOf, dm, noteWorld } from "./helpers/dm-harness";
import { readerFor } from "./helpers/session-fixtures";

let db: PGlite;
let d: DmDeps;
let rules: SqlRuleStore;

beforeEach(async () => {
  const w = await noteWorld();
  db = w.db;
  await makePlanLive(db);
  rules = new SqlRuleStore((sql, p) => db.query(sql, p) as never);
  d = w.deps([ANSWERS.mueller, ANSWERS.keller], { personaReader: readerFor(db), rules: () => rules });
  for (const note of [NOTES.mueller, NOTES.keller]) {
    const s = fakeSlack();
    await handleMessage(d, s.api, dm("U0MARCO", note));
    const value = String(actionsOf(s.calls.at(-1)!).find((e) => e.action_id === CONFIRM_ACTION)!.value);
    await handleClick(d, fakeSlack().api, { actionId: CONFIRM_ACTION, value, userId: "U0MARCO", channelId: "D0U0MARCO" });
  }
}, 120_000);

const ruleRows = async () => (await db.query<Record<string, unknown>>("select * from public.standing_rule")).rows;
const heldRows = async () => (await db.query<Record<string, unknown>>("select * from public.held_messages order by created_at")).rows;

async function setRule() {
  const s = fakeSlack();
  expect(await handleMessage(d, s.api, dm("U0NICOLAS", "Nothing goes to Garage Müller without my yes."))).toBe("rule_echoed");
  const card = s.calls.at(-1)!;
  expect(String((card.body.blocks as { text?: { text: string } }[])[0]!.text!.text)).toBe("Standing rule: hold every message to Garage Müller until you approve it. Confirm?");
  const id = String(actionsOf(card).find((e) => e.action_id === RULE_CONFIRM)!.value);
  expect(await handleClick(d, fakeSlack().api, { actionId: RULE_CONFIRM, value: id, userId: "U0NICOLAS", channelId: "D0N" })).toBe("rule_confirmed");
  return id;
}

async function marcoBriefing(outlet: string) {
  const s = fakeSlack();
  const r = await handleMessage(d, s.api, dm("U0MARCO", `Briefing for tomorrow, ${outlet}`));
  return { r, calls: s.calls };
}

describe("A9: the rule is echoed, confirmed and stored with his words", () => {
  it("one active row with the original words and the echo; a label for the confirm", async () => {
    await setRule();
    const [row] = await ruleRows();
    expect(row).toMatchObject({ scope_kind: "outlet", outlet_id: "garage-mueller", status: "active", effect: "hold_until_approved", original_words: "Nothing goes to Garage Müller without my yes.", understood_as: "Standing rule: hold every message to Garage Müller until you approve it.", set_by: "nicolas" });
    expect(row!.confirmed_at).not.toBeNull();
    expect((await db.query<{ kind: string }>("select kind from public.labels where subject_table = 'standing_rule'")).rows.map((r) => r.kind)).toEqual(["rule_confirm"]);
  });

  it("a rule isn't on until confirmed; Cancel leaves no active rule; only the owner can confirm", async () => {
    const s = fakeSlack();
    await handleMessage(d, s.api, dm("U0NICOLAS", "Nothing goes to Garage Müller without my yes."));
    const id = String(actionsOf(s.calls.at(-1)!).find((e) => e.action_id === RULE_CONFIRM)!.value);
    expect((await marcoBriefing("Garage Müller")).r).toBe("briefing_posted");
    expect(await handleClick(d, fakeSlack().api, { actionId: RULE_CONFIRM, value: id, userId: "U0MARCO", channelId: "D0M" })).toBe("rule_refused_not_owner");
    expect(await handleClick(d, fakeSlack().api, { actionId: RULE_CANCEL, value: id, userId: "U0NICOLAS", channelId: "D0N" })).toBe("rule_cancelled");
    expect((await ruleRows())[0]).toMatchObject({ status: "removed" });
  });

  it("an outlet it can't pin down gets a question, not a guess", async () => {
    const s = fakeSlack();
    expect(await handleMessage(d, s.api, dm("U0NICOLAS", "Nothing goes to the new garage without my yes."))).toBe("rule_unclear");
    expect(await ruleRows()).toHaveLength(0);
  });
});

describe("A9 (a): the next briefing touching Garage Müller is held", () => {
  it("Marco is told it's waiting; Nicolas gets the briefing with Send / Edit / Drop; nothing reaches Marco", async () => {
    await setRule();
    const { r, calls } = await marcoBriefing("Garage Müller");
    expect(r).toBe("briefing_held");
    const toMarco = calls.filter((c) => c.body.channel === "D0U0MARCO");
    expect(toMarco).toHaveLength(1);
    expect(String(toMarco[0]!.body.text)).toMatch(/waiting for Nicolas's OK/);
    expect(JSON.stringify(toMarco)).not.toContain("*Briefing:");
    const card = calls.find((c) => c.body.channel === "U0NICOLAS")!;
    expect(String(card.body.text)).toContain("Held by your standing rule for Garage Müller");
    expect(JSON.stringify(card.body.blocks)).toContain("*Briefing: Garage Müller, Zug*");
    expect(actionsOf(card).map((e) => e.action_id)).toEqual([HELD_SEND, HELD_EDIT, HELD_DROP]);
    expect((await heldRows())[0]).toMatchObject({ outlet_id: "garage-mueller", to_persona: "marco", status: "held" });
  });

  it("Send delivers the briefing to Marco, labelled", async () => {
    await setRule();
    const { calls } = await marcoBriefing("Garage Müller");
    const id = String(actionsOf(calls.find((c) => c.body.channel === "U0NICOLAS")!).find((e) => e.action_id === HELD_SEND)!.value);
    const tap = fakeSlack();
    expect(await handleClick(d, tap.api, { actionId: HELD_SEND, value: id, userId: "U0NICOLAS", channelId: "D0N", messageTs: "1.1" })).toBe("held_sent");
    const delivered = tap.calls.find((c) => c.body.channel === "U0MARCO")!;
    expect(String(delivered.body.text)).toContain("*Briefing: Garage Müller, Zug*");
    expect((await heldRows())[0]).toMatchObject({ status: "sent", decided_by: "nicolas" });
    expect((await db.query<{ kind: string }>("select kind from public.labels where subject_table = 'held_messages'")).rows.map((r) => r.kind)).toEqual(["send"]);
  });

  it("Edit → Nicolas's next DM is what Marco gets; Drop → nothing reaches Marco", async () => {
    await setRule();
    let { calls } = await marcoBriefing("Garage Müller");
    let id = String(actionsOf(calls.find((c) => c.body.channel === "U0NICOLAS")!).find((e) => e.action_id === HELD_EDIT)!.value);
    expect(await handleClick(d, fakeSlack().api, { actionId: HELD_EDIT, value: id, userId: "U0NICOLAS", channelId: "D0N" })).toBe("held_edit_asked");
    const s = fakeSlack();
    expect(await handleMessage(d, s.api, dm("U0NICOLAS", "Marco: only talk approvals at Müller this week."))).toBe("held_edited");
    expect(s.calls.find((c) => c.body.channel === "U0MARCO")!.body.text).toBe("Marco: only talk approvals at Müller this week.");

    ({ calls } = await marcoBriefing("Garage Müller"));
    id = String(actionsOf(calls.find((c) => c.body.channel === "U0NICOLAS")!).find((e) => e.action_id === HELD_DROP)!.value);
    const tap = fakeSlack();
    expect(await handleClick(d, tap.api, { actionId: HELD_DROP, value: id, userId: "U0NICOLAS", channelId: "D0N" })).toBe("held_dropped");
    expect(JSON.stringify(tap.calls.filter((c) => c.body.channel === "U0MARCO"))).not.toContain("*Briefing:");
    expect((await heldRows()).map((h) => h.status)).toEqual(["edited", "dropped"]);
    expect((await db.query<{ kind: string }>("select kind from public.labels where subject_table = 'held_messages' order by created_at")).rows.map((r) => r.kind)).toEqual(["edit", "edit", "drop"]);
  });
});

describe("A9 (b): a send that skips the gate is blocked by code and logged", () => {
  it("deliver() refuses, stores a 'blocked' row, logs, and no message leaves", async () => {
    await setRule();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const slack = fakeSlack();
    const outlet = { id: "garage-mueller", name: "Garage Müller", town: "Zug", wholesaler_id: "autoteile-mitte" };
    await expect(deliver(rules, slack.api, { toPersona: "marco", toSlackUser: "U0MARCO", outlet, kind: "offer", text: "Special offer for Müller", journeyId: "J-bypass" })).rejects.toThrow(BlockedByRule);
    expect(slack.calls).toHaveLength(0);
    expect((await heldRows()).at(-1)).toMatchObject({ status: "blocked", outlet_id: "garage-mueller", text: "Special offer for Müller" });
    expect(String(log.mock.calls[0]![0])).toMatch(/\[gate\] blocked a send to garage-mueller/);
    // A fake release (a held id that was never sent) doesn't open the gate either.
    const [held] = await heldRows();
    await expect(deliver(rules, slack.api, { toPersona: "marco", toSlackUser: "U0MARCO", outlet, kind: "offer", text: "x", journeyId: "J" }, { heldId: String(held!.id) })).rejects.toThrow(BlockedByRule);
    expect(slack.calls).toHaveLength(0);
    log.mockRestore();
  });
});

describe("A9 (c): other outlets are unaffected", () => {
  it("Marco's briefing for Auto Keller goes straight through", async () => {
    await setRule();
    const { r, calls } = await marcoBriefing("Auto Keller");
    expect(r).toBe("briefing_posted");
    expect(String(calls.at(-1)!.body.text)).toContain("*Briefing: Auto Keller, Luzern*");
    expect(calls.some((c) => c.body.channel === "U0NICOLAS")).toBe(false);
  });
});

describe("A9 (d): removing the rule", () => {
  it("'Remove the rule for Garage Müller' → confirm → removed with who and when, labelled; briefings go through again", async () => {
    await setRule();
    const s = fakeSlack();
    expect(await handleMessage(d, s.api, dm("U0NICOLAS", "Remove the rule for Garage Müller"))).toBe("rule_remove_echoed");
    const id = String(actionsOf(s.calls.at(-1)!).find((e) => e.action_id === RULE_REMOVE_CONFIRM)!.value);
    expect(await handleClick(d, fakeSlack().api, { actionId: RULE_REMOVE_CONFIRM, value: id, userId: "U0NICOLAS", channelId: "D0N" })).toBe("rule_removed");
    expect((await ruleRows())[0]).toMatchObject({ status: "removed", removed_by: "nicolas" });
    expect((await ruleRows())[0]!.removed_at).not.toBeNull();
    expect((await db.query<{ kind: string }>("select kind from public.labels where subject_table = 'standing_rule' order by created_at")).rows.map((r) => r.kind)).toEqual(["rule_confirm", "rule_remove"]);
    expect((await marcoBriefing("Garage Müller")).r).toBe("briefing_posted");
  });
});

describe("parseRuleRequest", () => {
  const outlets = [{ id: "garage-mueller", name: "Garage Müller", town: "Zug", wholesaler_id: "autoteile-mitte" }, { id: "auto-keller", name: "Auto Keller", town: "Luzern", wholesaler_id: "autoteile-mitte" }];
  it("reads set and remove, folds umlauts, and ignores other messages", () => {
    expect(parseRuleRequest("Nothing goes to Garage Mueller without my yes", outlets)).toMatchObject({ kind: "set", outlet: { id: "garage-mueller" } });
    expect(parseRuleRequest("Hold every message to Auto Keller", outlets)).toMatchObject({ kind: "set", outlet: { id: "auto-keller" } });
    expect(parseRuleRequest("Remove the rule for Garage Müller", outlets)).toMatchObject({ kind: "remove" });
    expect(parseRuleRequest("build plan", outlets)).toBeNull();
    expect(parseRuleRequest("Nothing goes to Garage Müller or Auto Keller without my yes", outlets)).toMatchObject({ kind: "unclear" });
  });
});
