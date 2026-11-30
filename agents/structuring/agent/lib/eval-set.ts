// The structuring eval set (A2, P2): every correction the field makes is a
// test case. Built from the `labels` table, nothing else: a `correct` label
// with a correction, or a `gap_correct` label, becomes one case with the note,
// what structuring proposed, and what the person said it should be.

export interface EvalCase {
  readonly labelId: string;
  readonly kind: "correct" | "gap_correct";
  readonly signalId: string;
  readonly note: string;
  readonly correction: string | null;
  /** What structuring proposed (before the person's change). */
  readonly before: Record<string, unknown>;
  /** What the person said it should be. */
  readonly expected: Record<string, unknown>;
  readonly who: string;
  readonly model: string | null;
  readonly promptVersion: string | null;
  readonly createdAt: string;
}

type LabelRow = Record<string, unknown>;

export function evalSetFromLabels(rows: readonly LabelRow[]): EvalCase[] {
  const out: EvalCase[] = [];
  for (const r of rows) {
    if (r.subject_table !== "signals") continue;
    const change = (r.change ?? {}) as Record<string, unknown>;
    const before = (r.original_output ?? {}) as Record<string, unknown>;
    const base = {
      labelId: String(r.id),
      signalId: String(r.subject_id),
      note: String(change.note ?? ""),
      before,
      who: String(r.who),
      model: (r.model as string | null) ?? null,
      promptVersion: (r.prompt_version as string | null) ?? null,
      createdAt: new Date(r.created_at as string).toISOString(),
    };
    if (r.kind === "correct" && typeof change.correction === "string") {
      out.push({ ...base, kind: "correct", correction: change.correction, expected: (change.after ?? {}) as Record<string, unknown> });
    } else if (r.kind === "gap_correct") {
      out.push({ ...base, kind: "gap_correct", correction: null, expected: { gaps: change.gaps } });
    }
  }
  return out;
}
