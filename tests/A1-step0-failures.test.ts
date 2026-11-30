/**
 * A1 step 0, failure path: when building the plan fails, the owner's reply and
 * the runtime log name the step and the error (class, HTTP status), and never
 * a credential. Nothing is saved.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import type { SqlPlanStore } from "../lib/db/plan-store";
import type { SqlSignalStore } from "../lib/db/signal-store";
import { describeFailure, handleMessage, type DmMessage } from "../agents/intake/agent/lib/dm";
import { PlanBuildStepError } from "../agents/planner/agent/lib/plan-flow";
import { directory, fakeSlack, plannerDb } from "./helpers/planner-fixtures";

let db: PGlite;
let store: SqlPlanStore;
let signals: SqlSignalStore;
beforeEach(async () => ({ db, store, signals } = await plannerDb()), 60_000);
afterEach(() => vi.restoreAllMocks());

const dm: DmMessage = { userId: "U0NICOLAS", isBot: false, isEdit: false, channelType: "im", text: "build plan", channelId: "D0OWNER", ts: "1.1" };

class FakeGatewayAuthError extends Error {
  readonly statusCode = 401;
  constructor() {
    super("Unauthenticated request to AI Gateway. Bearer sk-abcdefghijklmnop was rejected");
    this.name = "GatewayAuthenticationError";
  }
}

describe("A1 step 0: a failed build says where and why", () => {
  it("a model error: step, class and HTTP status in the reply and the log; no key; nothing saved", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const slack = fakeSlack();
    const model = async () => {
      throw Object.assign(new Error("Failed after 3 attempts"), { name: "AI_RetryError", lastError: new FakeGatewayAuthError() });
    };
    expect(await handleMessage({ directory, store: () => store, signals: () => signals, model }, slack.api, dm)).toBe("build_failed");
    const reply = String(slack.calls.at(-1)!.body.text);
    expect(reply).toBe("Something went wrong building the plan (step: model, GatewayAuthenticationError, HTTP 401); nothing was saved.");
    const logged = String(log.mock.calls[0]![0]);
    expect(logged).toContain('"step":"model"');
    expect(logged).toContain('"status":401');
    expect(logged).not.toContain("sk-abcdefghijklmnop");
    expect((await db.query<{ summary: string | null }>("select summary from public.plans where id = 'plan-ch-pcmo'")).rows[0]!.summary).toBeNull();
  });

  it("a store error names the store step", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const slack = fakeSlack();
    const broken = { ...store, loadPlan: store.loadPlan.bind(store), loadFacts: async () => { throw new Error("plan store: market_facts returned HTTP 401"); } };
    await handleMessage({ directory, store: () => broken as never, signals: () => signals, model: async () => ({ text: "", model: "x" }) }, slack.api, dm);
    expect(String(slack.calls.at(-1)!.body.text)).toContain("step: load_facts, Error");
  });

  it("describeFailure redacts things that look like credentials", () => {
    const d = describeFailure(new PlanBuildStepError("save", new Error("bad token eyJhbGciOiJIUzI1NiJ9.payload.sig and sb_secret_abcdefghijk")));
    expect(d).toMatchObject({ step: "save", error: "Error" });
    expect(d.message).not.toMatch(/eyJhbGci|sb_secret_abcdefghijk/);
  });
});
