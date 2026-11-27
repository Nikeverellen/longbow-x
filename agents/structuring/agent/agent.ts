import { defineAgent } from "eve";
import { eveRoutedModel } from "../../../lib/router/eve";

// Model comes from lib/router (route "small" by default, see lib/router/routes.json):
// every model call is region-pinned and leaves a trace row.
// Memory is off: this agent has no memory.ts or memory/ directory (eve memory is opt-in by file).
export default defineAgent({
  model: eveRoutedModel({ agent: "structuring", promptVersion: "structuring/v0-stub" }),
  experimental: {
    // Delete eve's workflow run data when a run ends (test C3: nothing stored outside our Postgres).
    workflow: { retention: 0 },
  },
});
