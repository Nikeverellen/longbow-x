// Fixtures for the VX-05a note tests: the demo notes and what a good
// structuring answer for each looks like (the fake model returns these).
import type { StructuringModel } from "../../agents/intake/agent/lib/notes";

export const NOTES = {
  mueller: "Garage Müller in Zug, they want 0W-20 for hybrids, they're on Castrol now, delivery was late twice.",
  keller: "Auto Keller in Luzern, same thing, they want 0W-20 for their hybrids.",
  rossi: "Garage Rossi is asking again for 0W-20 hybrid, we have nothing in the range.",
  baar: "Was at a new garage in Baar, didn't catch the name, they want something against oil consumption.",
};

export const ANSWERS = {
  mueller: {
    outlet: { name: "Garage Müller", town: "Zug" }, spec: "0W-20", product: "0W-20 hybrid", competitor: "Castrol",
    signal_types: ["request", "complaint"], gaps: ["spec", "coverage"], topic: "0w20-hybrid",
    points: ["wants 0W-20 hybrid", "currently Castrol", "delivery late twice"], confidence: 0.92,
  },
  keller: {
    outlet: { name: "Auto Keller", town: "Luzern" }, spec: "0W-20", product: "0W-20 hybrid", competitor: null,
    signal_types: ["request"], gaps: ["spec"], topic: "0w20-hybrid", points: ["wants 0W-20 hybrid"], confidence: 0.9,
  },
  rossi: {
    outlet: { name: "Garage Rossi", town: null }, spec: "0W-20", product: "0W-20 hybrid", competitor: null,
    signal_types: ["request"], gaps: ["spec"], topic: "0w20-hybrid", points: ["asks again for 0W-20 hybrid", "nothing in our range"], confidence: 0.88,
  },
  baar: {
    outlet: { name: null, town: "Baar" }, spec: null, product: null, competitor: null,
    signal_types: ["request"], gaps: [], topic: "oil-consumption", points: ["new garage in Baar", "wants something against oil consumption"], confidence: 0.3,
  },
};

export function fakeStructuring(answers: unknown[]) {
  const calls: Parameters<StructuringModel>[0][] = [];
  const model: StructuringModel = async (input) => {
    calls.push(input);
    const a = answers[Math.min(calls.length - 1, answers.length - 1)];
    return { text: typeof a === "string" ? a : JSON.stringify(a), model: "mock/structuring" };
  };
  return { model, calls };
}
