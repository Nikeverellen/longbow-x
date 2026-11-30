// Pattern count (VX-06a, rules 2 and 3). Pure, deterministic, unit-tested.
//
// A pattern is the same thing (topic) on the same gap, heard from at least
// THRESHOLD distinct outlets within WINDOW_DAYS. Repeats from one outlet count
// once (A3). Only confirmed, filed signals count (listed notes never do, A8).
// No Live plan: nothing is counted at all (rule 2, G3).
//
// It is counted at two levels:
//   - per wholesaler: among that wholesaler's own outlets (what Sandra sees)
//   - per territory: across all wholesalers (what goes up to the owner, and,
//     above the floor, to the brand)
// A pattern on no gap ("heard, not in the plan") is still counted, but never
// goes up (U3): goesUp is true only for a territory pattern on a gap.

export const THRESHOLD = 3;
export const WINDOW_DAYS = 28;

export type Gap = "coverage" | "share" | "spec";

export interface CountableSignal {
  readonly id: string;
  readonly status: string;
  readonly outletId: string | null;
  readonly wholesalerId: string | null;
  readonly topic: string | null;
  readonly gaps: readonly Gap[];
  readonly heardAt: Date;
}

export interface PatternCount {
  readonly scope: "territory" | "wholesaler";
  readonly wholesalerId: string | null;
  readonly topic: string;
  /** null = heard, not in the plan. */
  readonly gap: Gap | null;
  /** Distinct outlets, sorted. */
  readonly outletIds: readonly string[];
  readonly signalIds: readonly string[];
  readonly outletCount: number;
  /** At or above the threshold. */
  readonly isPattern: boolean;
  /** A territory pattern on a gap of the Live plan: it goes up to the owner. */
  readonly goesUp: boolean;
  readonly windowStart: Date;
  readonly windowEnd: Date;
}

export interface CountOptions {
  readonly now: Date;
  /** The Live plan exists. Without one, nothing is counted (rule 2). */
  readonly planLive: boolean;
  readonly threshold?: number;
  readonly windowDays?: number;
}

export function countPatterns(signals: readonly CountableSignal[], o: CountOptions): PatternCount[] {
  if (!o.planLive) return [];
  const threshold = o.threshold ?? THRESHOLD;
  const windowEnd = o.now;
  const windowStart = new Date(o.now.getTime() - (o.windowDays ?? WINDOW_DAYS) * 86_400_000);

  type Acc = { outlets: Set<string>; signals: string[] };
  const groups = new Map<string, Acc & { scope: "territory" | "wholesaler"; wholesalerId: string | null; topic: string; gap: Gap | null }>();
  const add = (scope: "territory" | "wholesaler", wholesalerId: string | null, topic: string, gap: Gap | null, s: CountableSignal) => {
    const key = [scope, wholesalerId ?? "", topic, gap ?? ""].join("|");
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { scope, wholesalerId, topic, gap, outlets: new Set(), signals: [] }));
    g.outlets.add(s.outletId!);
    g.signals.push(s.id);
  };

  for (const s of signals) {
    if (s.status !== "confirmed" || !s.outletId || !s.topic) continue;
    if (s.heardAt < windowStart || s.heardAt > windowEnd) continue;
    const gaps: (Gap | null)[] = s.gaps.length ? [...new Set(s.gaps)] : [null];
    for (const gap of gaps) {
      add("territory", null, s.topic, gap, s);
      if (s.wholesalerId) add("wholesaler", s.wholesalerId, s.topic, gap, s);
    }
  }

  return [...groups.values()]
    .map((g) => {
      const outletCount = g.outlets.size;
      const isPattern = outletCount >= threshold;
      return {
        scope: g.scope,
        wholesalerId: g.wholesalerId,
        topic: g.topic,
        gap: g.gap,
        outletIds: [...g.outlets].sort(),
        signalIds: [...g.signals].sort(),
        outletCount,
        isPattern,
        goesUp: isPattern && g.scope === "territory" && g.gap !== null,
        windowStart,
        windowEnd,
      };
    })
    .sort((a, b) => b.outletCount - a.outletCount || a.topic.localeCompare(b.topic) || String(a.gap).localeCompare(String(b.gap)));
}
