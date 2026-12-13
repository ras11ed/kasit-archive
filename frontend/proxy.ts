import { NextResponse, type NextRequest } from "next/server";

import { auth0 } from "./lib/auth0";

const PUBLIC_PAGES = ["/"];

export async function proxy(request: NextRequest) {
  const response = await auth0.middleware(request);
  const { pathname } = request.nextUrl;

  // Auth routes, API routes (they return 401 themselves) and public pages pass through.
  if (pathname.startsWith("/auth") || pathname.startsWith("/api") || PUBLIC_PAGES.includes(pathname)) {
    return response;
  }

  const session = await auth0.getSession(request);

  if (!session) {
    const login = new URL("/auth/login", request.nextUrl.origin);
    login.searchParams.set("returnTo", pathname + request.nextUrl.search);
    return NextResponse.redirect(login);
  }

  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|.*\\.(?:png|jpg|jpeg|webp|svg|jfif|gif|ico)$).*)",
  ],
};
