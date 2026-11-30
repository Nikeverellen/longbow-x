/**
 * I2 — Speed per step (VX-10). P50 and P90 per agent step from the traces, and
 * whether the 30-second note-to-summary target holds at P90. The live numbers
 * come from `npm run report:speed` on the production traces after 10 A1 runs.
 */
import { describe, expect, it } from "vitest";
import { formatSpeed, percentile, speedReport } from "../lib/report/speed";

describe("I2: P50 / P90 from the traces", () => {
  it("percentile interpolates like the usual definition", () => {
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50)).toBe(5.5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBeCloseTo(9.1, 9);
    expect(percentile([42], 90)).toBe(42);
    expect(Number.isNaN(percentile([], 50))).toBe(true);
  });

  it("per step, and note → summary adds transcription and structuring of the same journey", () => {
    const rows = [];
    for (let i = 1; i <= 10; i++) {
      rows.push({ agent: "intake", route: "transcribe", latency_ms: 2000 + i * 100, journey_id: `J-note-D1-${i}` });
      rows.push({ agent: "structuring", route: "small", latency_ms: 3000 + i * 200, journey_id: `J-note-D1-${i}` });
      rows.push({ agent: "planner", route: "large", latency_ms: 8000, journey_id: `J-plan-D2-${i}` });
    }
    const r = speedReport(rows);
    expect(r.steps.map((s) => s.step)).toEqual(["intake · transcribe", "planner · large", "structuring · small"]);
    expect(r.steps.find((s) => s.step === "structuring · small")).toMatchObject({ n: 10, p50: 4100, p90: 4820 });
    expect(r.summary).toMatchObject({ n: 10, p50: 6650, p90: 7730 });
    expect(r.summaryTargetHolds).toBe(true);
    expect(formatSpeed(r)).toContain("30-second summary target at P90: holds.");
  });

  it("misses the target when P90 is over 30 s", () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({ agent: "structuring", route: "small", latency_ms: 25_000 + i * 2000, journey_id: `J-note-x-${i}` }));
    expect(speedReport(rows).summaryTargetHolds).toBe(false);
  });
});
