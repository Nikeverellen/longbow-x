// No agent has eve's built-in tools (bash, read/write/edit file, web fetch/search,
// the `agent` sub-agent tool). A Slack message must never be able to run a command.
// Each agent's own task adds only the tools it needs; this list says which those are.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const ALLOWED_TOOLS: Record<string, readonly string[]> = {
  planner: [],
  intake: [],
  structuring: [],
  routing: [],
  briefs: [],
  ask: [],
};

const BUILT_IN = ["bash", "read_file", "write_file", "edit_file", "web_fetch", "web_search", "agent", "glob", "grep"];

function info(agent: string) {
  const out = execFileSync("node", ["node_modules/eve/bin/eve.js", "info", "--agent", agent, "--json"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  });
  return JSON.parse(out.slice(out.indexOf("{"))) as {
    status: string;
    diagnostics: { errors: number };
    tools: Array<string | { name: string }>;
    subagents: unknown[];
  };
}

describe("built-in tools are off on every agent", () => {
  for (const [agent, allowed] of Object.entries(ALLOWED_TOOLS)) {
    it(`${agent}: defaultTools is false in agent.ts`, () => {
      const src = readFileSync(`agents/${agent}/agent/agent.ts`, "utf8");
      expect(src).toMatch(/defaultTools:\s*false/);
    });

    it(`${agent}: compiled agent has only its allowed tools and no sub-agents`, () => {
      const i = info(agent);
      expect(i.status).toBe("ready");
      expect(i.diagnostics.errors).toBe(0);
      const names = i.tools.map((t) => (typeof t === "string" ? t : t.name)).sort();
      expect(names).toEqual([...allowed].sort());
      for (const b of BUILT_IN) expect(names).not.toContain(b);
      expect(i.subagents).toEqual([]);
    }, 120_000);
  }
});
