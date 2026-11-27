/**
 * C3 — Storage: nothing about personas, outlets or signals stored on Vercel
 * outside our Postgres (check eve workflow storage and memory settings).
 *
 * In scope (VX-03): eve memory is off for all six agents (eve memory is opt-in:
 * it exists only when an agent has `memory.ts` or a `memory/` directory, or
 * imports `eve/memory`); every agent asks eve to delete workflow run data when a
 * run ends (`experimental.workflow.retention: 0`); traces hold no prompt or
 * answer text.
 * Out of scope: checking a deployed Vercel project's Workflow and Blob storage
 * after a real run (needs a deployment and the full loop); eve's built-in
 * sandbox file tools are still present on the stubs (see VX-03 PR notes).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { generateText } from "ai";
import { describe, expect, it } from "vitest";
import { AGENTS, InMemoryTraceSink, loadRouterConfig, routedModel } from "../lib/router";
import { mockFactory } from "./helpers/mock-models";

const root = join(import.meta.dirname, "..");

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === ".eve" || name === ".output" || name === "node_modules") return [];
    const p = join(dir, name);
    return statSync(p).isDirectory() ? filesUnder(p) : [p];
  });
}

describe("C3 storage: eve memory off, no run data kept", () => {
  it("the agent workspace has exactly the six agents", () => {
    const dirs = readdirSync(join(root, "agents")).filter((n) =>
      statSync(join(root, "agents", n)).isDirectory(),
    );
    expect(dirs.sort()).toEqual([...AGENTS].sort());
  });

  for (const agent of AGENTS) {
    it(`${agent}: no memory slot and workflow retention 0`, () => {
      const agentRoot = join(root, "agents", agent, "agent");
      expect(existsSync(join(agentRoot, "instructions.md"))).toBe(true);
      expect(existsSync(join(agentRoot, "memory.ts"))).toBe(false);
      expect(existsSync(join(agentRoot, "memory"))).toBe(false);
      for (const file of filesUnder(join(root, "agents", agent))) {
        if (!/\.(ts|mts|js|mjs)$/.test(file)) continue;
        expect(readFileSync(file, "utf8"), file).not.toMatch(/["']eve\/memory/);
      }
      const agentTs = readFileSync(join(agentRoot, "agent.ts"), "utf8");
      expect(agentTs).toMatch(/workflow:\s*\{\s*retention:\s*0\s*\}/);
    });
  }

  it("a trace row holds no prompt or answer text", async () => {
    const sink = new InMemoryTraceSink();
    const { model } = routedModel({
      agent: "intake",
      journeyId: "J-C3-1",
      promptVersion: "intake/v1",
      config: loadRouterConfig({ env: {} }),
      sink,
      modelFactory: mockFactory({ text: "ANSWER-FAKE-GARAGE" }).factory,
    });
    await generateText({ model, prompt: "NOTE-FAKE-GARAGE-B wants 0W-20" });
    const stored = JSON.stringify(sink.rows);
    expect(stored).not.toContain("NOTE-FAKE-GARAGE-B");
    expect(stored).not.toContain("ANSWER-FAKE-GARAGE");
  });
});
