// A DM harness for the note tests: real migrations and seed, fake models, fake Slack.
import type { DmDeps, DmMessage } from "../../agents/intake/agent/lib/dm";
import { directory, plannerDb } from "./planner-fixtures";
import { fakeStructuring } from "./note-fixtures";

// Each test message gets its own Slack ts: one Slack message = one journey (C2).
let __tsCounter = 0;
const nextTs = () => `1700000000.${String(++__tsCounter).padStart(6, "0")}`;

export async function noteWorld() {
  const { db, store, signals } = await plannerDb();
  const deps = (answers: unknown[], extra: Partial<DmDeps> = {}) => {
    const f = fakeStructuring(answers);
    const d: DmDeps & { calls: typeof f.calls } = { directory, store: () => store, signals: () => signals, structuringModel: f.model, calls: f.calls, ...extra };
    return d;
  };
  const signalRows = async () => (await db.query<Record<string, unknown>>("select * from public.signals where source in ('text', 'voice') order by created_at")).rows;
  const labelRows = async () => (await db.query<Record<string, unknown>>("select * from public.labels order by created_at")).rows;
  return { db, store, signals, deps, signalRows, labelRows };
}

export const dm = (userId: string, text: string, extra: Partial<DmMessage> = {}): DmMessage => ({
  userId, isBot: false, isEdit: false, channelType: "im", text, channelId: `D0${userId}`, ts: nextTs(), ...extra,
});

export function actionsOf(card: { body: Record<string, unknown> }) {
  return (card.body.blocks as { type: string; elements?: Record<string, unknown>[] }[]).find((b) => b.type === "actions")!.elements!;
}
