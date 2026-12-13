import { NextResponse, type NextRequest } from "next/server";

import {
  isBlockedGrafanaPath,
  stripGrafanaCredentials,
} from "./src/lib/grafana/proxy-headers";

export function middleware(request: NextRequest) {
  if (isBlockedGrafanaPath(request.nextUrl.pathname)) {
    return new NextResponse(null, { status: 404 });
  }

  return NextResponse.next({
    request: { headers: stripGrafanaCredentials(request.headers) },
  });
}

export const config = {
  // Rewrites match case-insensitively, while middleware matchers are case-sensitive.
  matcher: ["/grafana/:path*", "/:prefix([gG][rR][aA][fF][aA][nN][aA])/:path*"],
};
