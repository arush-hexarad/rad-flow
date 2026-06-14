import { NextResponse, type NextRequest } from "next/server";

const COOKIE_NAME = "rad-flow-auth";
const PUBLIC_PATHS = new Set<string>(["/login", "/api/login"]);

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Allow public paths.
  if (PUBLIC_PATHS.has(pathname)) {
    return NextResponse.next();
  }

  const expected = process.env.APP_PASSWORD;
  // If no password is configured (e.g. fresh local clone without the env
  // var), allow through. The gate only activates when APP_PASSWORD is set.
  if (!expected) return NextResponse.next();

  const cookie = req.cookies.get(COOKIE_NAME)?.value;
  if (cookie && cookie === expected) {
    return NextResponse.next();
  }

  const url = req.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  if (pathname !== "/") url.searchParams.set("next", pathname);
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
