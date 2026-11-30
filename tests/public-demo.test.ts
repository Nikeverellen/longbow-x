/**
 * The public read-only demo at longbow.team (/): no login, nothing that
 * changes data. The owner's screen and every route that can change something
 * live under /owner and /api/owner and need the password, checked in proxy.ts
 * and again in each owner route.
 */
import { describe, expect, it } from "vitest";
import { isOwnerPath } from "../lib/screen/auth";
import * as publicScreen from "../app/api/public/screen/route";
import * as ownerScreen from "../app/api/owner/screen/route";
import * as ownerBuild from "../app/api/owner/plan/build/route";
import { config } from "../proxy";

describe("public demo vs owner screen", () => {
  it("only /owner and /api/owner/* are owner paths; / and the public data route are open", () => {
    for (const p of ["/owner", "/owner/", "/api/owner/screen", "/api/owner/plan/build"]) expect(isOwnerPath(p), p).toBe(true);
    for (const p of ["/", "/api/public/screen", "/ownerx", "/favicon.ico"]) expect(isOwnerPath(p), p).toBe(false);
    expect(config.matcher).toEqual(["/owner", "/owner/:path*", "/api/owner/:path*"]);
  });

  it("the public data route is GET only: nothing to post, put or delete", () => {
    const methods = Object.keys(publicScreen).filter((k) => /^(GET|POST|PUT|PATCH|DELETE)$/.test(k));
    expect(methods).toEqual(["GET"]);
  });

  it("owner routes refuse without the password, even if the proxy were bypassed", async () => {
    const env = process.env.LONGBOW_SCREEN_PASSWORD;
    process.env.LONGBOW_SCREEN_PASSWORD = "s3cret";
    try {
      expect((await ownerBuild.POST(new Request("https://x/api/owner/plan/build", { method: "POST" }))).status).toBe(401);
      expect((await ownerScreen.GET(new Request("https://x/api/owner/screen"))).status).toBe(401);
      const wrong = { authorization: `Basic ${btoa("nicolas:nope")}` };
      expect((await ownerBuild.POST(new Request("https://x/api/owner/plan/build", { method: "POST", headers: wrong }))).status).toBe(401);
    } finally {
      if (env === undefined) delete process.env.LONGBOW_SCREEN_PASSWORD;
      else process.env.LONGBOW_SCREEN_PASSWORD = env;
    }
  });
});
