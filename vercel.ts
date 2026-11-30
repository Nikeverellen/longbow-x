// Vercel services: the one screen (Next.js, at the root) and the six eve
// agents, each its own service, deployed together. withEve adds the agents
// and their /eve/<name>/v1/* routes (Slack stays at /eve/intake/v1/slack);
// everything else goes to the screen.
import { withEve } from "eve/vercel";

export default await withEve({
  services: {
    web: { framework: "nextjs", root: ".", buildCommand: "next build" },
  },
  routes: [{ src: "^(.*)$", destination: { type: "service", service: "web" } }],
});
