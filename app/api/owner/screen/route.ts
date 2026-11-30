import { buildScreenModel } from "../../../../lib/screen/model";
import { screenDeps } from "../../../../lib/screen/server";
import { checkScreenAuth } from "../../../../lib/screen/auth";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (checkScreenAuth(request.headers.get("authorization")) !== "ok") return new Response("Owner only.", { status: 401 });
  // Local design check only: a saved model instead of the database. Never in production.
  const fixture = process.env.NODE_ENV !== "production" ? process.env.LONGBOW_SCREEN_FIXTURE : undefined;
  if (fixture) {
    const { readFile } = await import("node:fs/promises");
    return new Response(await readFile(fixture, "utf8"), { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
  }
  try {
    return Response.json(await buildScreenModel(screenDeps()), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    console.error(`[screen] model failed: ${e instanceof Error ? e.message : String(e)}`);
    return Response.json({ error: "The screen couldn't load its data." }, { status: 500 });
  }
}
