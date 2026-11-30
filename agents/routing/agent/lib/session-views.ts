// What a wholesaler and the brand see, read through their own persona
// session (VX-09): the database's walls decide the rows, this code only words
// them. Nothing here uses the server's service role.

import type { PersonaReader } from "../../../../lib/db/persona-session";

/** Sandra: her wholesaler-level patterns with her outlets by name, and what she heard that isn't in the plan. */
export async function wholesalerSessionView(reader: PersonaReader): Promise<string[]> {
  const [patterns, links, signals, outlets] = await Promise.all([
    reader.patterns(), reader.patternSignals(), reader.signals(), reader.outlets(),
  ]);
  const nameOf = new Map(outlets.map((o) => [o.id, o.name]));
  const signalOf = new Map(signals.map((s) => [s.id, s]));
  const labelOf = (topic: string) => {
    const products = signals.filter((s) => s.topic === topic && s.product).map((s) => s.product!);
    return products[0] ?? signals.find((s) => s.topic === topic && s.spec)?.spec ?? topic.replace(/-/g, " ");
  };
  const lines: string[] = [];
  for (const p of patterns.filter((x) => x.status === "open" && x.scope_level === "wholesaler" && x.gap)) {
    const names = [...new Set(links.filter((l) => l.pattern_id === p.id).map((l) => signalOf.get(l.signal_id)?.outlet_id).filter((x): x is string => !!x))]
      .map((id) => nameOf.get(id))
      .filter((x): x is string => !!x)
      .sort((a, b) => a.localeCompare(b));
    lines.push(`${p.outlet_count} of my outlets on the ${p.gap} gap, ${labelOf(p.topic)}: ${names.join(", ")}`);
  }
  const heard = new Map<string, Set<string>>();
  for (const s of signals) {
    if (s.status !== "confirmed" || s.gaps.length || !s.topic || !s.outlet_id || !nameOf.has(s.outlet_id)) continue;
    (heard.get(s.topic) ?? heard.set(s.topic, new Set()).get(s.topic)!).add(s.outlet_id);
  }
  for (const [topic, ids] of heard) {
    const names = [...ids].map((id) => nameOf.get(id)!).sort((a, b) => a.localeCompare(b));
    lines.push(`Heard, not in the plan: ${labelOf(topic)} (${ids.size} outlet${ids.size === 1 ? "" : "s"}: ${names.join(", ")})`);
  }
  return lines;
}

/** Brand X: territory totals only, at or above the floor; counts and region, no outlet or wholesaler names. */
export async function brandSessionView(reader: PersonaReader): Promise<string[]> {
  const [patterns, signalTotals] = await Promise.all([reader.brandPatternTotals(), reader.brandSignalTotals()]);
  const specOf = new Map(signalTotals.map((t) => [t.topic, t.spec]));
  return patterns.map((p) => {
    const region = p.region_label.charAt(0).toUpperCase() + p.region_label.slice(1);
    const what = specOf.get(p.topic) ?? p.topic.replace(/-/g, " ");
    return `${region} × ${p.segment}: ${what} on the ${p.gap} gap, ${p.outlet_count} outlets${p.action_approved ? ", distributor action approved" : ""}`;
  });
}

/**
 * Outlet names out of a quote for a message that goes above the wholesaler
 * (B3): the full name and its distinctive word ("Garage Frei" and "Frei")
 * become "[outlet]". Towns stay.
 */
export function redactOutlets(text: string, outlets: readonly { name: string }[]): string {
  const generic = new Set(["garage", "auto", "carrosserie", "autohaus", "werkstatt"]);
  const terms = new Set<string>();
  for (const o of outlets) {
    terms.add(o.name);
    for (const w of o.name.split(/\s+/)) if (w.length > 2 && !generic.has(w.toLowerCase())) terms.add(w);
  }
  let out = text;
  for (const t of [...terms].sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(`(?<![\\p{L}])${t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}])`, "gu"), "[outlet]");
  }
  return out.replace(/(\[outlet\]\s*)+(?=\[outlet\])/g, "").replace(/\[outlet\] \[outlet\]/g, "[outlet]");
}
