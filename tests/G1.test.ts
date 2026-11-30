/**
 * G1 — Signal to gap. Five notes with known answers:
 *   "wants 0W-20 for hybrids" → spec · "too expensive compared with Castrol" → share ·
 *   "the wholesaler had nothing in stock" → coverage · "delivery was late twice" → coverage ·
 *   "new garage opened in Cham" → coverage (new outlet).
 *
 * Offline (always): the pipeline keeps the proposed gaps on a filed note and
 * puts nothing on a gap for a listed one. The model's own accuracy (5 of 5)
 * needs the real model: set LONGBOW_LIVE_EVAL=1 and MISTRAL_API_KEY to run the
 * live half, which calls Mistral through lib/router. One-tap gap correction is
 * VX-05b.
 */
import { describe, expect, it } from "vitest";
import { acceptStructuring, STRUCTURING_INSTRUCTIONS, competitorContext, outletContext, structuringPlanContext } from "../agents/structuring/agent/lib/structure";
import { routerStructuringModel } from "../agents/intake/agent/lib/notes";
import { InMemoryTraceSink, setDefaultTraceSink } from "../lib/router";

const OUTLETS = [
  { id: "garage-mueller", name: "Garage Müller", town: "Zug", wholesaler_id: "autoteile-mitte" },
  { id: "auto-keller", name: "Auto Keller", town: "Luzern", wholesaler_id: "autoteile-mitte" },
  { id: "garage-rossi", name: "Garage Rossi", town: "Baar", wholesaler_id: "autoteile-mitte" },
  { id: "carrosserie-huber", name: "Carrosserie Huber", town: "Cham", wholesaler_id: "autoteile-mitte" },
];
const COMPETITORS = [{ id: "castrol", name: "Castrol" }, { id: "total", name: "Total" }];

const CASES = [
  { note: "Garage Müller in Zug wants 0W-20 for hybrids.", gap: "spec", outlet: "Garage Müller" },
  { note: "Auto Keller in Luzern says we're too expensive compared with Castrol.", gap: "share", outlet: "Auto Keller" },
  { note: "Garage Rossi in Baar: the wholesaler had nothing in stock last week.", gap: "coverage", outlet: "Garage Rossi" },
  { note: "Garage Müller in Zug: delivery was late twice.", gap: "coverage", outlet: "Garage Müller" },
  { note: "Carrosserie Huber in Cham says a new garage opened in Cham.", gap: "coverage", outlet: "Carrosserie Huber" },
] as const;

describe("G1 (offline): the pipeline keeps the gap the model proposed", () => {
  for (const c of CASES) {
    it(`${c.gap}: ${c.note}`, () => {
      const answer = { outlet: { name: c.outlet, town: null }, spec: null, competitor: null, signal_types: ["request"], gaps: [c.gap], topic: "t", points: ["noted"], confidence: 0.9 };
      const s = acceptStructuring(JSON.stringify(answer), c.note, OUTLETS, COMPETITORS);
      expect(s.filed).toBe(true);
      expect(s.gaps).toEqual([c.gap]);
    });
  }
});

const live = process.env.LONGBOW_LIVE_EVAL === "1" && !!process.env.MISTRAL_API_KEY;

describe.skipIf(!live)("G1 (live): 5 of 5 notes placed on the right gap by the real model", () => {
  it("places every note on its known gap", async () => {
    setDefaultTraceSink(new InMemoryTraceSink());
    let right = 0;
    for (const c of CASES) {
      const { text } = await routerStructuringModel({
        instructions: STRUCTURING_INSTRUCTIONS,
        planContext: structuringPlanContext(null),
        context: [{ label: "outlets", text: outletContext(OUTLETS) }, { label: "competitors", text: competitorContext(COMPETITORS) }],
        newInput: c.note,
        journeyId: "J-G1-live",
      });
      const s = acceptStructuring(text, c.note, OUTLETS, COMPETITORS);
      if (s.filed && s.gaps.includes(c.gap)) right++;
    }
    setDefaultTraceSink(undefined);
    expect(right).toBe(5);
  }, 120_000);
});
