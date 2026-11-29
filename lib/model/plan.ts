// The numbers behind a Territory Plan, computed from market-fact rows.
//
// Input: the territory's market_facts rows (as stored by VX-02) and the plan's
// target capture. Output: every figure the plan shows, each with its source,
// so the screen and the planner can say where a number came from
// (seed fact, code, or target). The planner (VX-11) words these; it never
// computes or changes one (rules 1 and 10, tests A7 and G2).

import {
  capture,
  decomposeGap,
  divergence,
  doorsModel,
  specFilter,
  type Divergence,
  type GapDecomposition,
} from "./sizing";

/** One market_facts row, as VX-02 stores it (only the fields the model reads). */
export interface MarketFact {
  readonly id: string;
  readonly key: string;
  readonly value: number | string | null;
  readonly unit?: string | null;
  readonly wholesaler_id?: string | null;
  readonly competitor_id?: string | null;
  readonly source_label: string;
}

export type SourceKind = "seed" | "code" | "target";

export interface Sourced {
  readonly value: number;
  readonly unit: string;
  readonly source: SourceKind;
  /** Seed: the market_facts id and its source label. Code: the function and its inputs. Target: the plan. */
  readonly basis: string;
}

export interface PlanNumbers {
  readonly territoryId: string;
  readonly inputs: {
    readonly doors: Sourced;
    readonly offtakePerDoor: Sourced;
    readonly marketVolume: Sourced;
    readonly captured: Sourced;
    readonly unreached: Sourced;
    readonly competitorHeld: Sourced;
    readonly unservable: Sourced;
  };
  /** doors × offtake per door (doors mode). */
  readonly potential: Sourced;
  /** potential after the spec filter. */
  readonly addressable: Sourced;
  readonly gap: { readonly coverage: Sourced; readonly share: Sourced; readonly spec: Sourced; readonly total: Sourced };
  /** Each part of the gap as a fraction of the whole (sums to 1). */
  readonly gapSplit: { readonly coverage: Sourced; readonly share: Sourced; readonly spec: Sourced };
  readonly capture: Sourced;
  readonly targetCapture: Sourced;
  readonly targetVolume: Sourced;
  /** Volume still to win to reach the target (never below 0). */
  readonly volumeToTarget: Sourced;
  /** capture ÷ target capture. */
  readonly progressToTarget: Sourced;
  /** doors-mode potential vs the seeded market volume. Kept, never averaged. */
  readonly divergence: Divergence | null;
}

export class MissingFactError extends Error {
  constructor(key: string) {
    super(`market fact "${key}" is missing or not a number`);
    this.name = "MissingFactError";
  }
}

const REQUIRED = {
  doors: "workshop_doors",
  offtakePerDoor: "offtake_per_door_l",
  marketVolume: "market_volume_l",
  captured: "captured_volume_l",
  unreached: "unreached_volume_l",
  competitorHeld: "competitor_held_volume_l",
  unservable: "unservable_spec_volume_l",
} as const;

function seedFact(facts: readonly MarketFact[], key: string): Sourced {
  // Territory-level facts only (no wholesaler or competitor split).
  const row = facts.find((f) => f.key === key && !f.wholesaler_id && !f.competitor_id);
  const value = row == null ? NaN : typeof row.value === "string" ? Number(row.value) : (row.value ?? NaN);
  if (!row || !Number.isFinite(value)) throw new MissingFactError(key);
  return { value, unit: row.unit ?? "", source: "seed", basis: `${row.id}: ${row.source_label}` };
}

const code = (value: number, unit: string, basis: string): Sourced => ({ value, unit, source: "code", basis });

export function computePlanNumbers(
  territoryId: string,
  facts: readonly MarketFact[],
  targetCapture: number,
): PlanNumbers {
  if (!(targetCapture > 0 && targetCapture < 1)) throw new RangeError("target capture must be between 0 and 1");

  const inputs = {
    doors: seedFact(facts, REQUIRED.doors),
    offtakePerDoor: seedFact(facts, REQUIRED.offtakePerDoor),
    marketVolume: seedFact(facts, REQUIRED.marketVolume),
    captured: seedFact(facts, REQUIRED.captured),
    unreached: seedFact(facts, REQUIRED.unreached),
    competitorHeld: seedFact(facts, REQUIRED.competitorHeld),
    unservable: seedFact(facts, REQUIRED.unservable),
  };

  const potentialL = doorsModel(inputs.doors.value, inputs.offtakePerDoor.value);
  const reached = inputs.unreached.value + inputs.competitorHeld.value;
  const unreachedShare = reached > 0 ? inputs.unreached.value / reached : 0;
  const servableShare = potentialL > 0 ? Math.max(0, potentialL - inputs.unservable.value) / potentialL : 0;
  const addressableL = specFilter(potentialL, Math.min(1, servableShare));
  const gap: GapDecomposition = decomposeGap(potentialL, inputs.captured.value, unreachedShare, inputs.unservable.value);
  const cap = capture(inputs.captured.value, addressableL) ?? 0;
  const targetVolumeL = targetCapture * addressableL;
  const split = (part: number) => (gap.total > 0 ? part / gap.total : 0);

  return {
    territoryId,
    inputs,
    potential: code(potentialL, "L/yr", "doorsModel(workshop_doors, offtake_per_door_l)"),
    addressable: code(addressableL, "L/yr", "specFilter(potential, 1 − unservable_spec_volume_l ÷ potential)"),
    gap: {
      coverage: code(gap.coverage, "L/yr", "decomposeGap: reachable gap × unreached share"),
      share: code(gap.share, "L/yr", "decomposeGap: reachable gap − coverage"),
      spec: code(gap.spec, "L/yr", "decomposeGap: unservable_spec_volume_l"),
      total: code(gap.total, "L/yr", "decomposeGap: coverage + share + spec"),
    },
    gapSplit: {
      coverage: code(split(gap.coverage), "share", "gap.coverage ÷ gap.total"),
      share: code(split(gap.share), "share", "gap.share ÷ gap.total"),
      spec: code(split(gap.spec), "share", "gap.spec ÷ gap.total"),
    },
    capture: code(cap, "share", "capture(captured_volume_l, addressable)"),
    targetCapture: { value: targetCapture, unit: "share", source: "target", basis: "plan.target_capture" },
    targetVolume: code(targetVolumeL, "L/yr", "target capture × addressable"),
    volumeToTarget: code(Math.max(0, targetVolumeL - inputs.captured.value), "L/yr", "target volume − captured"),
    progressToTarget: code(cap / targetCapture, "share", "capture ÷ target capture"),
    divergence: divergence(
      [
        { voice: "demand", value: potentialL, unit: "L/yr", method: "doors × offtake" },
        { voice: "top_down", value: inputs.marketVolume.value, unit: "L/yr", method: "seeded market volume" },
      ],
      "offtake per door",
    ),
  };
}

/** Rounded to a fixed number of decimals, for the gap split stored on the plan row. */
export function roundTo(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(value * f) / f;
}
