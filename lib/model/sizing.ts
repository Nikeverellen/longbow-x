// The deterministic model, ported from the full Longbow repo
// (Nikeverellen/longbow, server/src/longbow/sizing.py at 1069647).
//
// No model touches any arithmetic here. An agent extracts parameters and
// writes prose; code computes the number. Same functions, same formulas, same
// results on the same inputs (tests/A7.test.ts checks this against figures
// produced by the Python original, tests/fixtures/vx04-sizing-py-golden.json).
//
// Two rules carried over from the original:
//   * We never average. Disagreement between voices is an output.
//   * Volume you are not permitted to serve is not yours to win: it is the
//     spec gap, a product decision, never part of anyone's target.

export type Voice = "demand" | "trade" | "purchased" | "top_down";

/** One voice's answer, with the provenance that lets it be attacked. */
export interface Estimate {
  readonly voice: Voice;
  readonly value: number;
  readonly unit: string;
  readonly method: string;
  readonly sources?: readonly string[];
  readonly asOf?: string;
  readonly confidence?: number;
}

export interface Divergence {
  readonly low: number;
  readonly high: number;
  readonly ratio: number;
  readonly voices: readonly Voice[];
  /** The parameter most likely responsible. */
  readonly driver: string | null;
  /** More than 25% apart. */
  readonly material: boolean;
}

// ------------------------------------------------------------------ demand --

/** Litres per vehicle per year, and the derivation that produced it. */
export function coefficient(
  annualKm: number,
  drainIntervalKm: number,
  sumpLitres: number,
): { value: number; method: string } {
  if (drainIntervalKm <= 0) throw new RangeError("drain interval must be positive");
  const value = (annualKm / drainIntervalKm) * sumpLitres;
  const n0 = (x: number) => Math.round(x).toLocaleString("en-US");
  const method = `${n0(annualKm)} km/yr ÷ ${n0(drainIntervalKm)} km interval × ${sumpLitres.toFixed(1)} L sump`;
  return { value, method };
}

/** potential = parc × litres per vehicle per year */
export function demandModel(parc: number, litresPerVehicleYear: number): number {
  return parc * litresPerVehicleYear;
}

/**
 * Registry-counted population × average annual offtake per door, optionally
 * weighted by size band (a haulier with 400 trucks is not one with 3).
 */
export function doorsModel(
  doorCount: number,
  offtakePerDoor: number,
  sizeWeights?: Readonly<Record<string, number>>,
  doorMix?: Readonly<Record<string, number>>,
): number {
  if (!sizeWeights || !doorMix || Object.keys(sizeWeights).length === 0 || Object.keys(doorMix).length === 0) {
    return doorCount * offtakePerDoor;
  }
  let weighted = 0;
  for (const [band, weight] of Object.entries(sizeWeights)) weighted += (doorMix[band] ?? 0) * weight;
  return doorCount * offtakePerDoor * (weighted || 1);
}

// ------------------------------------------------------------------- trade --

/** Apparent consumption. A CATEGORY ceiling, not a segment figure. */
export function tradeModel(production: number, imports: number, exports: number): number {
  return production + imports - exports;
}

// -------------------------------------------------------------- divergence --

/** Compare the voices. Never reconcile them. */
export function divergence(estimates: readonly Estimate[], driverHint: string | null = null): Divergence | null {
  const values = estimates.map((e) => e.value).filter((v) => v);
  if (values.length < 2) return null;
  const low = Math.min(...values);
  const high = Math.max(...values);
  if (low <= 0) return null;
  const ratio = (high - low) / low;
  return { low, high, ratio, voices: estimates.map((e) => e.voice), driver: driverHint, material: ratio > 0.25 };
}

// ------------------------------------------------------- the actual output --

/**
 * The gap splits three ways, and each way has a different owner:
 * coverage (no point of sale → appoint), share (present but losing to a named
 * competitor → convert), spec (cannot be served → a product decision).
 */
export interface GapDecomposition {
  readonly coverage: number;
  readonly share: number;
  readonly spec: number;
  readonly total: number;
}

/** Volume we may serve: potential × servable share. */
export function specFilter(potential: number, servableShare: number): number {
  if (!(servableShare >= 0 && servableShare <= 1)) {
    throw new RangeError("servable share must be a fraction between 0 and 1");
  }
  return potential * servableShare;
}

/**
 * Splits the gap. `potential` is the volume BEFORE the spec filter (as in the
 * original's `addressable` argument); `unservable` is the spec gap.
 */
export function decomposeGap(
  potential: number,
  captured: number,
  unreachedShare: number,
  unservable = 0,
): GapDecomposition {
  const reachableGap = Math.max(0, potential - captured - unservable);
  const coverage = reachableGap * unreachedShare;
  const share = reachableGap - coverage;
  return { coverage, share, spec: unservable, total: coverage + share + unservable };
}

/**
 * capture = our volume ÷ addressable volume (after the spec filter). The only
 * metric with the market as its denominator. Null when either is missing.
 */
export function capture(captured: number | null | undefined, addressable: number): number | null {
  if (captured == null || !addressable) return null;
  return captured / addressable;
}
