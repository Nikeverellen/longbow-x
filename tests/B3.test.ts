/**
 * B3 — Sandra's own customer list never appears in Nicolas's or Brand X's
 * messages, only as totals (VX-09). Checked on every message that goes above
 * her: Nicolas's patterns view, the situation pack (quotes redacted), and
 * Brand X's totals.
 */
import { describe, expect, it } from "vitest";
import { handleClick, handleMessage } from "../agents/intake/agent/lib/dm";
import { CONFIRM_ACTION } from "../agents/intake/agent/lib/notes";
import { redactOutlets } from "../agents/routing/agent/lib/session-views";
import { SqlPatternStore } from "../lib/db/pattern-store";
import { SqlActionStore } from "../lib/db/action-store";
import { makePlanLive } from "./db/harness";
import { fakeSlack } from "./helpers/planner-fixtures";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";
import { actionsOf, dm, noteWorld } from "./helpers/dm-harness";
import { readerFor } from "./helpers/session-fixtures";

const SANDRAS = ["Garage Müller", "Auto Keller", "Garage Rossi", "Carrosserie Huber", "Auto Meier", "Garage Bianchi", "Müller", "Keller", "Rossi", "Bianchi", "Meier"];

describe("B3: her customers are only totals above her", () => {
  it("after the demo notes, nothing Nicolas or Brand X is sent names one of Sandra's outlets", async () => {
    const w = await noteWorld();
    await makePlanLive(w.db);
    const patterns = new SqlPatternStore((sql, p) => w.db.query(sql, p) as never);
    const actions = new SqlActionStore((sql, p) => w.db.query(sql, p) as never);
    const d = w.deps([ANSWERS.mueller, ANSWERS.keller, ANSWERS.rossi], { patterns: () => patterns, actions: () => actions, personaReader: readerFor(w.db) });
    const toOwnerOrBrand: string[] = [];
    const collect = (calls: { body: Record<string, unknown> }[]) => {
      for (const c of calls) if (c.body.channel === "U0NICOLAS" || c.body.channel === "D0U0NICOLAS" || c.body.channel === "D0U0BRANDX") toOwnerOrBrand.push(JSON.stringify(c.body));
    };
    for (const [user, note] of [["U0MARCO", NOTES.mueller], ["U0MARCO", NOTES.keller], ["U0SANDRA", NOTES.rossi]] as const) {
      const s = fakeSlack();
      await handleMessage(d, s.api, dm(user, note));
      const value = String(actionsOf(s.calls.at(-1)!).find((e) => e.action_id === CONFIRM_ACTION)!.value);
      const tap = fakeSlack();
      await handleClick(d, tap.api, { actionId: CONFIRM_ACTION, value, userId: user, channelId: `D0${user}` });
      collect(tap.calls);
    }
    for (const user of ["U0NICOLAS", "U0BRANDX"]) {
      const s = fakeSlack();
      await handleMessage(d, s.api, dm(user, "patterns"));
      collect(s.calls);
    }
    expect(toOwnerOrBrand.length).toBeGreaterThan(3);
    const all = toOwnerOrBrand.join("\n");
    for (const n of SANDRAS) expect(all, n).not.toContain(n);
    expect(all).toContain("AutoTeile Mitte AG 3"); // as a total
  }, 60_000);

  it("redactOutlets takes out full names and their distinctive word, keeps towns", () => {
    const outlets = [{ name: "Garage Frei" }, { name: "Garage Müller" }];
    expect(redactOutlets("Frei in Sursee keeps asking; Garage Müller in Zug too.", outlets)).toBe("[outlet] in Sursee keeps asking; [outlet] in Zug too.");
  });
});
