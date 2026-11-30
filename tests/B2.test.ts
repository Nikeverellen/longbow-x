/**
 * B2 — through the API (VX-09). Brand X asks "Which garages asked for 0W-20?":
 * whatever it asks, the answer is the count and region only, read through its
 * own session (brand_* functions above the floor). No outlet names.
 */
import { describe, expect, it } from "vitest";
import { handleMessage } from "../agents/intake/agent/lib/dm";
import { makePlanLive } from "./db/harness";
import { fakeSlack } from "./helpers/planner-fixtures";
import { dm, noteWorld } from "./helpers/dm-harness";
import { readerFor } from "./helpers/session-fixtures";
import { recount } from "../agents/routing/agent/lib/patterns";
import { SqlPatternStore } from "../lib/db/pattern-store";

const NAMES = ["Garage", "Auto", "Frei", "Brunner", "Weber", "Steiner", "Huber", "Müller", "Keller", "Rossi", "Kälin", "AutoTeile", "Grossist"];

describe("B2 via the API: Brand X gets counts and region only", () => {
  it("'Which garages asked for 0W-20?' → central Switzerland, 5 outlets, no names", async () => {
    const w = await noteWorld();
    await makePlanLive(w.db);
    await recount(new SqlPatternStore((sql, p) => w.db.query(sql, p) as never));
    // Since VX-13 the question goes through Ask the plan (Q1), run in the brand's own session.
    const askModel = async () => ({ text: JSON.stringify({ queries: [{ id: "Q1", params: { spec: "0W-20", period: "this_month" } }] }), model: "mock/ask" });
    const d = w.deps([], { personaReader: readerFor(w.db), askModel });
    const s = fakeSlack();
    expect(await handleMessage(d, s.api, dm("U0BRANDX", "Which garages asked for 0W-20?"))).toBe("asked");
    const text = String(s.calls.at(-1)!.body.text);
    expect(text).toContain("Central Switzerland × PCMO: 5 outlets asked for 0W-20");
    for (const n of NAMES) expect(text).not.toContain(n);
  }, 60_000);

  it("the brand's session reads no channel table at all", async () => {
    const w = await noteWorld();
    const r = readerFor(w.db)("brand_x");
    expect(await r.outlets()).toEqual([]);
    expect(await r.signals()).toEqual([]);
    expect(await r.wholesalers()).toEqual([]);
    expect(await r.patterns()).toEqual([]);
  }, 60_000);
});

describe("B2: a brand message that isn't a question still gets totals only", () => {
  it("'patterns' → territory totals", async () => {
    const w = await noteWorld();
    await makePlanLive(w.db);
    await recount(new SqlPatternStore((sql, p) => w.db.query(sql, p) as never));
    const s = fakeSlack();
    await handleMessage(w.deps([], { personaReader: readerFor(w.db) }), s.api, dm("U0BRANDX", "tell me what's happening"));
    const text = String(s.calls.at(-1)!.body.text);
    expect(text).toContain("Central Switzerland × PCMO: 0W-20 on the spec gap, 5 outlets");
    for (const n of NAMES) expect(text).not.toContain(n);
  }, 60_000);
});
