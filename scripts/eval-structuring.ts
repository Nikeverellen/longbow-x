// P2: rerun the eval set built from the field's corrections with the current
// structuring prompt and the candidate (prompts/structuring-candidate.md), and
// show both scores side by side. Needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// and MISTRAL_API_KEY (real model calls through lib/router, traced).
//   npm run eval:structuring
import { readFileSync } from "node:fs";
import { evalSetFromLabels } from "../agents/structuring/agent/lib/eval-set";
import { STRUCTURING_INSTRUCTIONS, acceptStructuring, competitorContext, outletContext, structuringPlanContext, type Structured } from "../agents/structuring/agent/lib/structure";
import { routerStructuringModel } from "../agents/intake/agent/lib/notes";
import { aggregate, scoreCase, shipDecision } from "../lib/report/eval";

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key || !process.env.MISTRAL_API_KEY) {
  console.error("Set SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY and MISTRAL_API_KEY first.");
  process.exit(1);
}
const get = async (path: string) => {
  const r = await fetch(`${url.replace(/\/$/, "")}/rest/v1/${path}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!r.ok) throw new Error(`${path.split("?")[0]} returned HTTP ${r.status}`);
  return (await r.json()) as Record<string, unknown>[];
};
const [labels, outlets, competitors] = await Promise.all([
  get("labels?subject_table=eq.signals&kind=in.(correct,gap_correct)&select=*&order=created_at"),
  get("outlets?select=id,name,town,wholesaler_id"),
  get("competitors?select=id,name"),
]);
const cases = evalSetFromLabels(labels).filter((c) => c.note);
console.log(`Eval set: ${cases.length} cases from the field's corrections.`);
if (!cases.length) process.exit(0);

const candidate = readFileSync(new URL("../prompts/structuring-candidate.md", import.meta.url), "utf8").replace(/^<!--.*?-->\n/s, "");
const run = async (name: string, instructions: string) => {
  const scores = [];
  for (const c of cases) {
    let s: Structured | null = null;
    try {
      const { text } = await routerStructuringModel({
        instructions,
        planContext: structuringPlanContext(null),
        context: [{ label: "outlets", text: outletContext(outlets as never) }, { label: "competitors", text: competitorContext(competitors as never) }],
        newInput: c.note,
        journeyId: `J-eval-${name}-${c.labelId}`,
      });
      s = acceptStructuring(text, c.note, outlets as never, competitors as never);
    } catch {
      s = null;
    }
    scores.push(scoreCase(c, s));
  }
  return aggregate(name, scores);
};
const current = await run("current prompt", STRUCTURING_INSTRUCTIONS);
const cand = await run("candidate prompt", candidate);
console.log(shipDecision(current, cand).text);
