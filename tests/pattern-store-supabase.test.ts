/**
 * The Supabase pattern store against a fake PostgREST: loadCountable must not
 * use an embedded outlets join (signals has two foreign keys to outlets, which
 * PostgREST answers with HTTP 300; live failure on 30 Nov). It maps each
 * signal's wholesaler from the outlets list instead. And a failed count in
 * the "patterns" DM gets a reply, never silence.
 */
import { describe, expect, it } from "vitest";
import { SupabasePatternStore } from "../lib/db/pattern-store";
import { handleMessage } from "../agents/intake/agent/lib/dm";
import { fakeSlack } from "./helpers/planner-fixtures";
import { dm, noteWorld } from "./helpers/dm-harness";

describe("SupabasePatternStore.loadCountable", () => {
  it("asks for signals without an embed and maps the wholesaler from outlets", async () => {
    const urls: string[] = [];
    const fetchFake = (async (url: string) => {
      urls.push(url);
      const body = url.includes("/rest/v1/signals")
        ? [{ id: "s1", status: "confirmed", outlet_id: "garage-mueller", topic: "0w20-hybrid", gaps: ["spec"], heard_at: "2026-11-30T00:00:00Z", product: null, spec: "0W-20" }]
        : [{ id: "garage-mueller", name: "Garage Müller", town: "Zug", wholesaler_id: "autoteile-mitte" }];
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    const store = new SupabasePatternStore({ url: "https://db.example", serviceKey: "k", fetch: fetchFake });
    const rows = await store.loadCountable("ch-pcmo-iw", new Date("2026-11-01T00:00:00Z"));
    expect(rows).toEqual([expect.objectContaining({ id: "s1", wholesaler_id: "autoteile-mitte", gaps: ["spec"] })]);
    const signalsUrl = urls.find((u) => u.includes("/rest/v1/signals"))!;
    expect(signalsUrl).not.toContain("outlets(");
  });
});

describe("the patterns DM never goes silent", () => {
  it("a store error gets a reply naming the error", { timeout: 60_000 }, async () => {
    const broken = { loadLivePlan: async () => { throw new Error("pattern store: signals returned HTTP 300"); } } as never;
    const slack = fakeSlack();
    const w = await noteWorld();
    const d = w.deps([], { patterns: () => broken });
    expect(await handleMessage(d, slack.api, dm("U0NICOLAS", "patterns"))).toBe("patterns_failed");
    expect(String(slack.calls.at(-1)!.body.text)).toMatch(/^I couldn't count the patterns/);
  });
});
