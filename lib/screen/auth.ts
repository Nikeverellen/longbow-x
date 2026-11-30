// Owner-only access to the screen (spec §2: "Owner view only"). HTTP Basic
// auth against LONGBOW_SCREEN_PASSWORD. Without it set, the screen is closed.

/** The owner's screen and every route that can change something. Everything else is the public demo. */
export function isOwnerPath(pathname: string): boolean {
  return pathname === "/owner" || pathname.startsWith("/owner/") || pathname.startsWith("/api/owner/") || pathname === "/api/owner";
}

export type AuthResult = "ok" | "unconfigured" | "denied";

function equal(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function checkScreenAuth(header: string | null, env: Record<string, string | undefined> = process.env): AuthResult {
  const password = env.LONGBOW_SCREEN_PASSWORD;
  if (!password) return "unconfigured";
  const m = /^Basic\s+(.+)$/i.exec(header ?? "");
  if (!m) return "denied";
  let decoded = "";
  try {
    decoded = atob(m[1]!);
  } catch {
    return "denied";
  }
  const i = decoded.indexOf(":");
  const user = decoded.slice(0, i);
  const pass = decoded.slice(i + 1);
  return i > 0 && equal(user.toLowerCase(), "nicolas") && equal(pass, password) ? "ok" : "denied";
}
