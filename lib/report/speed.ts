// I2 — speed per step, from the traces (VX-10). Pure: give it trace rows,
// get P50 and P90 latency per agent and route, and whether the 30-second
// summary target holds (structuring + transcription at P90).

export interface TraceTiming {
  readonly agent: string;
  readonly route: string;
  readonly latency_ms: number;
  readonly journey_id: string;
}

export function percentile(values: readonly number[], p: number): number {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const rank = (p / 100) * (s.length - 1);
  const lo = Math.floor(rank);
  const hi = Math.ceil(rank);
  return s[lo]! + (s[hi]! - s[lo]!) * (rank - lo);
}

export interface StepSpeed {
  readonly step: string;
  readonly n: number;
  readonly p50: number;
  readonly p90: number;
}

/** P50/P90 per agent·route, plus the time from a note to its summary (transcribe + structure in one journey). */
export function speedReport(rows: readonly TraceTiming[]): { steps: StepSpeed[]; summary: StepSpeed | null; summaryTargetHolds: boolean | null } {
  const groups = new Map<string, number[]>();
  for (const r of rows) {
    const k = `${r.agent} · ${r.route}`;
    (groups.get(k) ?? groups.set(k, []).get(k)!).push(r.latency_ms);
  }
  const steps = [...groups.entries()]
    .map(([step, v]) => ({ step, n: v.length, p50: Math.round(percentile(v, 50)), p90: Math.round(percentile(v, 90)) }))
    .sort((a, b) => a.step.localeCompare(b.step));
  const perNote = new Map<string, number>();
  for (const r of rows) {
    if (!r.journey_id.startsWith("J-note-")) continue;
    if (r.agent === "structuring" || r.route === "transcribe") perNote.set(r.journey_id, (perNote.get(r.journey_id) ?? 0) + r.latency_ms);
  }
  const v = [...perNote.values()];
  const summary = v.length ? { step: "note → summary (transcribe + structure)", n: v.length, p50: Math.round(percentile(v, 50)), p90: Math.round(percentile(v, 90)) } : null;
  return { steps, summary, summaryTargetHolds: summary ? summary.p90 <= 30_000 : null };
}

export function formatSpeed(r: ReturnType<typeof speedReport>): string {
  const lines = ["step | runs | P50 ms | P90 ms", "--- | --- | --- | ---", ...r.steps.map((s) => `${s.step} | ${s.n} | ${s.p50} | ${s.p90}`)];
  if (r.summary) lines.push(`**${r.summary.step}** | ${r.summary.n} | ${r.summary.p50} | ${r.summary.p90}`);
  lines.push("", r.summaryTargetHolds == null ? "No note journeys in the traces yet." : `30-second summary target at P90: ${r.summaryTargetHolds ? "holds" : "missed"}.`);
  return lines.join("\n");
}
