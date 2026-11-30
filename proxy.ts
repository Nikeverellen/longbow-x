// longbow.team is the public, read-only demo. The owner's screen (/owner) and
// every route that can change something (/api/owner/*) need Nicolas's
// password. The eve agents (/eve/*) are separate services and never pass
// through here.
import { NextResponse, type NextRequest } from "next/server";
import { checkScreenAuth, isOwnerPath } from "./lib/screen/auth";

export function proxy(request: NextRequest) {
  if (!isOwnerPath(request.nextUrl.pathname)) return NextResponse.next();
  const r = checkScreenAuth(request.headers.get("authorization"));
  if (r === "ok") return NextResponse.next();
  if (r === "unconfigured") return new NextResponse("The screen is not set up yet (LONGBOW_SCREEN_PASSWORD).", { status: 503 });
  return new NextResponse("Owner only.", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="Longbow", charset="UTF-8"' } });
}

export const config = { matcher: ["/owner", "/owner/:path*", "/api/owner/:path*"] };
