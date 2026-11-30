/**
 * C4 — Walls via API (= B1, B2, B4): the wholesaler session cannot read
 * brand-only facts or the other wholesaler's data, and the API signs each
 * persona session as that persona, never as the service role.
 */
import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { SupabasePersonaReader, personaJwt, personaReaderFactory } from "../lib/db/persona-session";
import { noteWorld } from "./helpers/dm-harness";
import { readerFor } from "./helpers/session-fixtures";

describe("C4: the session is the persona's", () => {
  it("the wholesaler session can't read brand-only facts or Grossist Ost", async () => {
    const w = await noteWorld();
    const r = readerFor(w.db)("sandra");
    expect(await r.brandOnlyFacts()).toEqual([]);
    expect((await r.outlets()).map((o) => o.wholesaler_id)).not.toContain("grossist-ost");
    expect((await r.wholesalers()).map((x) => x.id)).not.toContain("grossist-ost");
  }, 60_000);

  it("the JWT is HS256, role authenticated, the persona claim, a 60 s life, and verifies with the secret", () => {
    const t = personaJwt("sandra", "test-secret", 1_000_000);
    const [h, p, sig] = t.split(".");
    const payload = JSON.parse(Buffer.from(p!, "base64url").toString());
    expect(payload).toEqual({ role: "authenticated", aud: "authenticated", sub: "persona:sandra", persona: "sandra", iat: 1_000_000, exp: 1_000_060 });
    expect(JSON.parse(Buffer.from(h!, "base64url").toString())).toEqual({ alg: "HS256", typ: "JWT" });
    expect(sig).toBe(createHmac("sha256", "test-secret").update(`${h}.${p}`).digest("base64url"));
  });

  it("the Supabase reader sends the anon key and the persona's JWT, never the service key", async () => {
    let headers: Record<string, string> = {};
    const fetchFake = (async (_url: string, init: RequestInit) => {
      headers = init.headers as Record<string, string>;
      return new Response("[]", { status: 200 });
    }) as unknown as typeof fetch;
    const r = new SupabasePersonaReader("sandra", { url: "https://db.example", anonKey: "anon-key", jwtSecret: "test-secret", fetch: fetchFake });
    await r.brandOnlyFacts();
    expect(headers.apikey).toBe("anon-key");
    const jwt = headers.Authorization!.replace("Bearer ", "");
    expect(JSON.parse(Buffer.from(jwt.split(".")[1]!, "base64url").toString()).persona).toBe("sandra");
  });

  it("without the session env vars there is no reader (no silent fallback to the service role)", () => {
    expect(() => personaReaderFactory({ SUPABASE_URL: "x", SUPABASE_SERVICE_ROLE_KEY: "y" })).toThrow(/SUPABASE_ANON_KEY and SUPABASE_JWT_SECRET/);
  });
});
