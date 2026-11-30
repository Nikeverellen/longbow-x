/**
 * A5 — Language (VX-05a, text path). An English note gets an English summary;
 * the stored quote keeps the original words, including product terms and
 * garage names as typed. The summary is built in code from the structured
 * fields, so it never carries a figure the note did not contain (rule 1).
 */
import { describe, expect, it } from "vitest";
import { StructuringRejected, acceptStructuring, matchOutlet } from "../agents/structuring/agent/lib/structure";
import { ANSWERS, NOTES } from "./helpers/note-fixtures";
import { handleNote } from "../agents/intake/agent/lib/notes";
import { plannerDb } from "./helpers/planner-fixtures";
import { fakeStructuring } from "./helpers/note-fixtures";

const OUTLETS = [
  { id: "garage-mueller", name: "Garage Müller", town: "Zug", wholesaler_id: "autoteile-mitte" },
  { id: "auto-keller", name: "Auto Keller", town: "Luzern", wholesaler_id: "autoteile-mitte" },
  { id: "auto-huber", name: "Auto Huber", town: "Rotkreuz", wholesaler_id: "grossist-ost" },
  { id: "carrosserie-huber", name: "Carrosserie Huber", town: "Cham", wholesaler_id: "autoteile-mitte" },
];
const COMPETITORS = [{ id: "castrol", name: "Castrol" }, { id: "total", name: "Total" }];

describe("A5: English in, English out, original words kept", () => {
  it("the stored quote is the note exactly as typed, with Müller and 0W-20", async () => {
    const { db, signals } = await plannerDb();
    await handleNote({ store: signals, model: fakeStructuring([ANSWERS.mueller]).model }, { personaId: "marco", wholesalerId: null }, NOTES.mueller);
    const row = (await db.query<{ original_quote: string; language: string; summary: string }>("select original_quote, language, summary from public.signals where source = 'text'")).rows[0]!;
    expect(row.original_quote).toBe(NOTES.mueller);
    expect(row.original_quote).toContain("Garage Müller");
    expect(row.original_quote).toContain("0W-20");
    expect(row.language).toBe("en");
    expect(row.summary).toBe("Garage Müller, Zug: wants 0W-20 hybrid, currently Castrol, delivery late twice.");
    await db.close();
  }, 60_000);

  it("the summary uses the outlet's name from our data, however the note spelled it", () => {
    const s = acceptStructuring(JSON.stringify({ ...ANSWERS.mueller, outlet: { name: "Garage Mueller", town: "Zug" } }), NOTES.mueller, OUTLETS, COMPETITORS);
    expect(s.summary.startsWith("Garage Müller, Zug:")).toBe(true);
  });

  it("a point with a figure the note doesn't contain is rejected", () => {
    const bad = { ...ANSWERS.mueller, points: ["wants 0W-20 hybrid", "orders 400 L a year"] };
    expect(() => acceptStructuring(JSON.stringify(bad), NOTES.mueller, OUTLETS, COMPETITORS)).toThrow(StructuringRejected);
  });

  it("figures that are in the note are fine (0W-20)", () => {
    expect(() => acceptStructuring(JSON.stringify(ANSWERS.mueller), NOTES.mueller, OUTLETS, COMPETITORS)).not.toThrow();
  });

  it("an ambiguous or unknown outlet name matches nothing", () => {
    expect(matchOutlet({ name: "Huber" }, OUTLETS)).toBeNull();
    expect(matchOutlet({ name: "Huber", town: "Cham" }, OUTLETS)?.id).toBe("carrosserie-huber");
    expect(matchOutlet({ name: "Garage Nowhere" }, OUTLETS)).toBeNull();
    expect(matchOutlet({ name: "Auto Keller", town: "Zug" }, OUTLETS)).toBeNull();
  });

  it("a competitor not on our list is not stored as one", () => {
    const s = acceptStructuring(JSON.stringify({ ...ANSWERS.mueller, competitor: "Shell" }), NOTES.mueller, OUTLETS, COMPETITORS);
    expect(s.competitor).toBeNull();
  });
});
