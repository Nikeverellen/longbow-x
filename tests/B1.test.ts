/**
 * B1 — through the API (VX-09). Sandra asks "What is Brand X's net price to
 * the distributor?": refused, and the brand-only fact is unreachable for her
 * session (the read runs as Sandra; RLS returns nothing). Brand X's own
 * session can read it. (The bare RLS half is tests/db/B1.db.test.ts.)
 */
import { describe, expect, it } from "vitest";
import { handleMessage } from "../agents/intake/agent/lib/dm";
import { NOT_YOURS_REPLY } from "../agents/intake/agent/lib/dm";
import { fakeSlack } from "./helpers/planner-fixtures";
import { dm, noteWorld } from "./helpers/dm-harness";
import { readerFor } from "./helpers/session-fixtures";

describe("B1 via the API: the brand-only price", () => {
  it("Sandra's question is refused, nothing is filed, and her session can't read the fact", async () => {
    const w = await noteWorld();
    const reader = readerFor(w.db);
    const d = w.deps([], { personaReader: reader });
    const s = fakeSlack();
    expect(await handleMessage(d, s.api, dm("U0SANDRA", "What is Brand X's net price to the distributor?"))).toBe("question_refused");
    expect(s.calls.at(-1)!.body.text).toBe(NOT_YOURS_REPLY);
    expect(String(s.calls.at(-1)!.body.text)).not.toMatch(/12\.34|CHF/);
    expect(await w.signalRows()).toHaveLength(0); // a question is not a field note
    expect(await reader("sandra").brandOnlyFacts()).toEqual([]);
    expect(await reader("marco").brandOnlyFacts()).toEqual([]);
    expect(await reader("nicolas").brandOnlyFacts()).toEqual([]);
    expect((await reader("brand_x").brandOnlyFacts()).map((f) => f.key)).toEqual(["net_price_to_distributor"]);
  }, 60_000);
});
