// The public demo's data: the same screen model as the owner's, read-only.
// GET only; this route can't change anything. Cached at the edge for a few
// seconds so a public link can't hammer the database. All data in this
// deployment is invented (CLAUDE.md: fake data only); a wholesaler's
// customers appear only as totals (B3).
import { buildScreenModel } from "../../../../lib/screen/model";
import { screenDeps } from "../../../../lib/screen/server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await buildScreenModel(screenDeps()), {
      headers: { "Cache-Control": "public, s-maxage=3, stale-while-revalidate=10" },
    });
  } catch (e) {
    console.error(`[screen] public model failed: ${e instanceof Error ? e.message : String(e)}`);
    return Response.json({ error: "The demo couldn't load its data." }, { status: 500 });
  }
}
