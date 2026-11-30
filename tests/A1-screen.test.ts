/**
 * A1 (visual), the one screen (VX-08): the data behind it after the demo run,
 * and the owner-only gate. Every number shows its source; every signal shows
 * its gap; a wholesaler's customers appear only as totals (B3).
 */
import { beforeAll, describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { buildScreenModel, type ScreenModel } from "../lib/screen/model";
import { SqlScreenSource } from "../lib/screen/source";
import { checkScreenAuth } from "../lib/screen/auth";
import { SqlPlanStore } from "../lib/db/plan-store";
import { SqlPatternStore } from "../lib/db/pattern-store";
import { SqlActionStore } from "../lib/db/action-store";
import { SqlBriefStore } from "../lib/db/brief-store";
import { handleClick, handleMessage } from "../agents/intake/agent/lib/dm";
import { CONFIRM_ACTION } from "../agents/intake/agent/lib/notes";
import { APPROVE_ACTION_ID } from "../agents/routing/agent/lib/situation";
import { makePlanLive } from "./db/harness";
import { fakeSlack } from "./helpers/planner-fixtures";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";
import { actionsOf, dm, noteWorld } from "./helpers/dm-harness";
import { readerFor } from "./helpers/session-fixtures";

let db: PGlite;
let m: ScreenModel;
const deps = () => {
  const q = (sql: string, p?: unknown[]) => db.query(sql, p) as never;
  return { plans: new SqlPlanStore(q), patterns: new SqlPatternStore(q), actions: new SqlActionStore(q), briefs: new SqlBriefStore(q), source: new SqlScreenSource(q) };
};

beforeAll(async () => {
  const w = await noteWorld();
  db = w.db;
  await makePlanLive(db);
  const s = deps();
  const d = w.deps([ANSWERS.mueller, ANSWERS.keller, ANSWERS.rossi, ANSWERS.baar], { patterns: () => s.patterns, actions: () => s.actions, briefs: () => s.briefs, personaReader: readerFor(db) });
  for (const [user, note] of [["U0MARCO", NOTES.mueller], ["U0MARCO", NOTES.keller], ["U0SANDRA", NOTES.rossi]] as const) {
    const sl = fakeSlack();
    await handleMessage(d, sl.api, dm(user, note));
    const value = String(actionsOf(sl.calls.at(-1)!).find((e) => e.action_id === CONFIRM_ACTION)!.value);
    await handleClick(d, fakeSlack().api, { actionId: CONFIRM_ACTION, value, userId: user, channelId: `D0${user}` });
  }
  await handleMessage(d, fakeSlack().api, dm("U0MARCO", NOTES.baar));
  const [a] = (await db.query<{ id: string }>("select id from public.actions where status = 'proposed'")).rows;
  await handleClick(d, fakeSlack().api, { actionId: APPROVE_ACTION_ID, value: a!.id, userId: "U0NICOLAS", channelId: "D0N" });
  m = await buildScreenModel(deps());
}, 120_000);

describe("A1 screen: market on top, plan in the centre, signals left, actions right", () => {
  it("the market band: doors, offtake (seed), potential, addressable (code), who holds the doors, competitors", () => {
    expect(m.market.map((f) => [f.label, f.display, f.source])).toEqual([
      ["Independent workshops", "400", "seed"],
      ["Offtake per workshop", "2,500 L/yr", "seed"],
      ["Market potential", "1,000,000 L/yr", "code"],
      ["Addressable", "540,000 L/yr", "code"],
      ["Our volume", "80,000 L/yr", "seed"],
    ]);
    expect(m.holders.map((f) => `${f.label} ${f.display}`)).toEqual(["AutoTeile Mitte AG 55%", "Grossist Ost AG 45%"]);
    expect(m.competitors.map((f) => `${f.label} ${f.display}`)).toEqual(["Castrol 34%", "Total 21%"]);
  });

  it("the plan: Live, target and capture with their base, the gap split from code", () => {
    expect(m.plan.status).toBe("live");
    expect(m.plan.figures.find((f) => f.label === "Target")).toMatchObject({ display: "18% of addressable (540k L of 1M L), sell-in basis", source: "target" });
    expect(m.plan.figures.find((f) => f.label === "Capture")).toMatchObject({ display: "14.8% of addressable (540k L of 1M L), sell-in basis", source: "code" });
    expect(m.plan.gapSplit.map((g) => `${g.gap} ${g.share.display} ${g.litres.display}`)).toEqual(["coverage 20% 184k L", "share 30% 276k L", "spec 50% 460k L"]);
  });

  it("every number on the screen shows its source and basis", () => {
    const all = [...m.market, ...m.holders, ...m.competitors, ...m.plan.figures, ...m.plan.gapSplit.flatMap((g) => [g.share, g.litres]), ...m.actions.flatMap((a) => (a.baseline ? [a.baseline] : []))];
    for (const f of all) {
      expect(["seed", "code", "target"]).toContain(f.source);
      expect(f.basis.length).toBeGreaterThan(5);
    }
    for (const f of all.filter((x) => x.source === "seed")) expect(f.basis).toMatch(/^mf-/);
  });

  it("signals up: each on its gap (or listed), with the wholesaler, no outlet named (B3)", () => {
    expect(m.signals.length).toBeGreaterThanOrEqual(9);
    const listed = m.signals.filter((s) => s.status === "listed");
    expect(listed).toHaveLength(1);
    for (const s of m.signals.filter((x) => x.status === "confirmed")) expect(s.gaps.length + (s.text ? 0 : 1)).toBeGreaterThan(0);
    const all = JSON.stringify(m.signals) + JSON.stringify(m.patterns);
    for (const n of ["Müller", "Keller", "Rossi", "Frei", "Brunner"]) expect(all).not.toContain(n);
    expect(m.patterns.join("\n")).toContain("8 outlets via 2 wholesalers on the spec gap");
  });

  it("actions down: the approved action with its indicator, baseline (code) and outcome", () => {
    expect(m.actions).toEqual([expect.objectContaining({ status: "approved", gap: "spec", leading: "weekly 0W-20 requests", outcome: "outlets carrying the line vs control" })]);
    expect(m.actions[0]!.baseline).toMatchObject({ display: "8", source: "code" });
  });

  it("follows the database: a new confirmed signal shows on the next load", async () => {
    await db.exec(`insert into public.signals (territory_id, outlet_id, reported_by, source, status, topic, gaps, summary, original_quote, confirmed_at, journey_id)
      values ('ch-pcmo-iw', 'auto-meier', 'marco', 'text', 'confirmed', 'late-delivery', '{coverage}', 'Auto Meier, Zug: delivery late.', 'Auto Meier: delivery late', now(), 'J-screen')`);
    const again = await buildScreenModel(deps());
    expect(again.signals[0]).toMatchObject({ gaps: ["coverage"], wholesaler: "AutoTeile Mitte AG", text: "[outlet], Zug: delivery late." });
  });
});

describe("Owner only", () => {
  const basic = (u: string, p: string) => `Basic ${btoa(`${u}:${p}`)}`;
  it("closed until LONGBOW_SCREEN_PASSWORD is set; the right password opens it; anything else is denied", () => {
    expect(checkScreenAuth(basic("nicolas", "x"), {})).toBe("unconfigured");
    const env = { LONGBOW_SCREEN_PASSWORD: "s3cret" };
    expect(checkScreenAuth(basic("nicolas", "s3cret"), env)).toBe("ok");
    expect(checkScreenAuth(basic("Nicolas", "s3cret"), env)).toBe("ok");
    expect(checkScreenAuth(basic("sandra", "s3cret"), env)).toBe("denied");
    expect(checkScreenAuth(basic("nicolas", "wrong"), env)).toBe("denied");
    expect(checkScreenAuth(null, env)).toBe("denied");
    expect(checkScreenAuth("Basic !!!", env)).toBe("denied");
  });
});
