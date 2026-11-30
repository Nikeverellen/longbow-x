// Vercel services: the one screen (Next.js, at the root) and the eve agents
// that take traffic, deployed together. withEve adds every workspace agent
// and its /eve/<name>/v1/* routes; everything else goes to the screen.
//
// Only the agents with a channel are deployed. The others (planner,
// structuring, routing, briefs, ask) run today as code imported by the intake
// agent's Slack channel, so they take no HTTP traffic, and the Hobby plan
// allows at most 12 functions per deployment (the first preview with all six
// agents plus the screen was refused for it). Add an agent here when it gets
// its own channel or schedule.
import { withEve } from "eve/vercel";

const DEPLOYED_AGENTS = ["intake"];

const composed = await withEve({
  services: {
    web: { framework: "nextjs", root: ".", buildCommand: "next build" },
  },
  routes: [{ src: "^(.*)$", destination: { type: "service", service: "web" } }],
});

const keep = (service: string) => service === "web" || DEPLOYED_AGENTS.some((a) => service === `eve-${a}`);
const target = (r: (typeof composed.routes)[number]) =>
  typeof r.destination === "object" && r.destination ? r.destination.service : undefined;

export default {
  ...composed,
  services: Object.fromEntries(Object.entries(composed.services).filter(([name]) => keep(name))),
  routes: composed.routes.filter((r) => {
    const s = target(r);
    return s === undefined || keep(s);
  }),
};
