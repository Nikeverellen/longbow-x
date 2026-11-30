// The one screen is the owner's (spec §2). Every page and API route of the
// Next.js app needs Nicolas's password; the eve agents (/eve/*) are separate
// services and never pass through here.
import { NextResponse, type NextRequest } from "next/server";
import { checkScreenAuth } from "./lib/screen/auth";

export function proxy(request: NextRequest) {
  const r = checkScreenAuth(request.headers.get("authorization"));
  if (r === "ok") return NextResponse.next();
  if (r === "unconfigured") return new NextResponse("The screen is not set up yet (LONGBOW_SCREEN_PASSWORD).", { status: 503 });
  return new NextResponse("Owner only.", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Longbow", charset="UTF-8"' } });
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
