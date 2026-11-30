/**
 * A10 — Ask the plan (VX-13), and A1 step 7b.
 *   (a) 7b: "How many outlets asked for 0W-20 this month, and where is my
 *       biggest gap?" → "8 outlets via 2 wholesalers … Biggest gap: spec, 50%
 *       of the gap to your 18% target"; figures equal the database, and
 *       changing a seeded count changes the answer
 *   (b) walls: Sandra gets only her own outlets by name; Brand X count and region only
 *   (c) out of scope: a what-if gets "Not in the data yet: that needs a play
 *       with a recorded effect." and no figure
 *   (d) every answer names the query and facts it used
 *   (e) the model only picks Q1–Q4 and fills parameters; anything else is refused by code
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { handleMessage, type DmDeps } from "../agents/intake/agent/lib/dm";
import { askThePlan, validateChoice, OUT_OF_SCOPE, NOT_IN_DATA } from "../agents/ask/agent/lib/ask";
import { asServer, makePlanLive } from "./db/harness";
import { fakeSlack } from "./helpers/planner-fixtures";
import { dm, noteWorld } from "./helpers/dm-harness";
import { readerFor } from "./helpers/session-fixtures";

let db: PGlite;
let d: DmDeps;
const pick = (answer: unknown) => async () => ({ text: JSON.stringify(answer), model: "mock/ask" });
const Q1_Q2 = { queries: [{ id: "Q1", params: { spec: "0W-20", period: "this_month" } }, { id: "Q2", params: {} }] };
const Q1 = { queries: [{ id: "Q1", params: { spec: "0W-20", period: "this_month" } }] };

beforeAll(async () => {
  const w = await noteWorld();
  db = w.db;
  await makePlanLive(db);
  // Demo steps 1–4 as rows: Müller and Keller (Marco), Rossi (Sandra), all confirmed, 0W-20.
  await asServer(db, `insert into public.signals (territory_id, outlet_id, reported_by, source, status, topic, spec, gaps, summary, original_quote, confirmed_at, journey_id) values
    ('ch-pcmo-iw', 'garage-mueller', 'marco',  'text', 'confirmed', '0w20-hybrid', '0W-20', '{spec}', 's', 'q', now(), 'J-a1'),
    ('ch-pcmo-iw', 'auto-keller',    'marco',  'text', 'confirmed', '0w20-hybrid', '0W-20', '{spec}', 's', 'q', now(), 'J-a2'),
    ('ch-pcmo-iw', 'garage-rossi',   'sandra', 'text', 'confirmed', '0w20-hybrid', '0W-20', '{spec}', 's', 'q', now(), 'J-a3')`);
  d = w.deps([], { personaReader: readerFor(db) });
}, 60_000);

const ask = async (user: string, q: string, answer: unknown) => {
  const s = fakeSlack();
  const r = await handleMessage({ ...d, askModel: pick(answer) }, s.api, dm(user, q));
  return { r, text: String(s.calls.at(-1)!.body.text) };
};

describe("A10 (a) / A1 step 7b", () => {
  it("Nicolas: 8 outlets via 2 wholesalers, biggest gap spec 50% of the gap to 18%, with the base; queries and facts named", async () => {
    const { r, text } = await ask("U0NICOLAS", "How many outlets asked for 0W-20 this month, and where is my biggest gap?", Q1_Q2);
    expect(r).toBe("asked");
    expect(text).toContain("8 outlets via 2 wholesalers asked for 0W-20 this month.");
    expect(text).toContain("Biggest gap: spec, 50% of the gap to your 18% target. Capture today 14.8% of addressable (540k L of 1M L), sell-in basis.");
    expect(text).toContain("_Used: Q1 (outlets with a signal on a spec in a period: 0W-20, this month), Q2 (gap split and capture vs target for the territory); facts: mf-doors, mf-offtake, mf-market, mf-captured, mf-unreached, mf-competitor, mf-unservable._");
  });

  it("the figures equal the database, and a changed count changes the answer", async () => {
    const n = Number((await db.query<{ n: number }>("select count(distinct outlet_id)::int as n from public.signals where status = 'confirmed' and spec = '0W-20'")).rows[0]!.n);
    expect(n).toBe(8);
    await asServer(db, `insert into public.signals (territory_id, outlet_id, reported_by, source, status, topic, spec, gaps, summary, original_quote, confirmed_at, journey_id)
      values ('ch-pcmo-iw', 'auto-meier', 'marco', 'text', 'confirmed', '0w20-hybrid', '0W-20', '{spec}', 's', 'q', now(), 'J-a4')`);
    const { text } = await ask("U0NICOLAS", "How many outlets asked for 0W-20 this month?", Q1);
    expect(text).toContain("9 outlets via 2 wholesalers asked for 0W-20 this month.");
    await asServer(db, "delete from public.signals where journey_id = 'J-a4'");
  });
});

describe("A10 (b): walls", () => {
  it("Sandra: only her own outlets, by name", async () => {
    const { text } = await ask("U0SANDRA", "Which garages want 0W-20?", Q1);
    expect(text).toContain("3 of your outlets asked for 0W-20 this month: Auto Keller, Garage Müller, Garage Rossi.");
    for (const n of ["Frei", "Brunner", "Weber", "Steiner", "Huber", "Grossist", "8 outlets"]) expect(text).not.toContain(n);
  });

  it("Sandra can't get the plan's figures: Q2 says so", async () => {
    const { text } = await ask("U0SANDRA", "Where is the biggest gap?", { queries: [{ id: "Q2", params: {} }] });
    expect(text).toContain("The plan's figures aren't available to you.");
    expect(text).not.toMatch(/\d+%/);
  });

  it("Brand X: count and region only, no names", async () => {
    const { text } = await ask("U0BRANDX", "Which garages want 0W-20?", Q1);
    expect(text).toContain("Central Switzerland × PCMO: 8 outlets asked for 0W-20 in the last 4 weeks.");
    for (const n of ["Garage", "Auto ", "Müller", "Keller", "Rossi", "Frei", "AutoTeile", "Grossist", "wholesaler"]) expect(text).not.toContain(n);
  });
});

describe("A10 (c): out of scope", () => {
  it("a what-if gets 'Not in the data yet…' and no figure", async () => {
    const { r, text } = await ask("U0NICOLAS", "What will capture be if AutoTeile Mitte lists the product?", { none: "forecast" });
    expect(r).toBe("asked_not_in_data");
    expect(text).toBe(OUT_OF_SCOPE);
    expect(text).not.toMatch(/\d/);
  });
});

describe("A10 (e): the model only picks Q1–Q4; code refuses the rest", () => {
  it("refuses unknown queries, SQL, specs or periods outside the allowed values, and extra parameters", () => {
    for (const bad of [
      { queries: [{ id: "Q5", params: {} }] },
      { queries: [{ id: "SELECT * FROM brand_only_facts", params: {} }] },
      { queries: [{ id: "Q1", params: { spec: "0W-20'; drop table plans; --", period: "this_month" } }] },
      { queries: [{ id: "Q1", params: { spec: "0W-20", period: "since 2019" } }] },
      { queries: [{ id: "Q1", params: { spec: "0W-20", period: "this_month", wholesaler: "grossist-ost" } }] },
      { queries: [{ id: "Q2", params: { territory: "other" } }] },
      { sql: "select 1" },
    ]) {
      expect(validateChoice(JSON.stringify(bad)), JSON.stringify(bad)).toMatchObject({ ok: false, reason: "refused" });
    }
    expect(validateChoice(JSON.stringify(Q1_Q2))).toMatchObject({ ok: true });
  });

  it("a refused pick answers 'not in the data', and nothing is run", async () => {
    const reader = readerFor(db)("nicolas");
    let touched = false;
    const spy = new Proxy(reader, { get: (t, k) => (typeof (t as never)[k] === "function" ? (...a: unknown[]) => ((touched = true), (t as never as Record<string, (...x: unknown[]) => unknown>)[k as string]!(...a)) : (t as never)[k]) });
    const a = await askThePlan({ question: "x?", asker: { personaId: "nicolas", tier: "distributor", isOwner: true }, reader: spy, model: pick({ queries: [{ id: "Q9", params: {} }] }) });
    expect(a.text).toBe(NOT_IN_DATA);
    expect(touched).toBe(false);
  });

  it("the prompt puts plan context first and the question last (rule 10)", async () => {
    const seen: { planContext: string; newInput: string }[] = [];
    await askThePlan({ question: "Where is my biggest gap?", asker: { personaId: "nicolas", tier: "distributor", isOwner: true }, reader: readerFor(db)("nicolas"), model: async (i) => (seen.push(i), { text: JSON.stringify({ queries: [{ id: "Q2", params: {} }] }), model: "m" }) });
    expect(seen[0]!.planContext).toMatch(/^Territory Plan:/);
    expect(seen[0]!.newInput).toBe("Where is my biggest gap?");
  });
});

describe("A10 (d): every answer names its query", () => {
  it("Q3 and Q4 answers carry their 'Used:' line", async () => {
    for (const id of ["Q3", "Q4"]) {
      const { text } = await ask("U0NICOLAS", "What's open?", { queries: [{ id, params: {} }] });
      expect(text).toMatch(new RegExp(`_Used: ${id} \\(`));
    }
  });
});
