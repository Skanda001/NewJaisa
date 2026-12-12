import { NextResponse } from "next/server";
import { verifyReviewerBasicAuth } from "@/lib/services/auth.js";

const REALM_HEADER = 'Basic realm="TestX Reviewer"';

export function proxy(request) {
  const authorized = verifyReviewerBasicAuth(
    request.headers.get("authorization"),
    process.env.REVIEWER_PASSWORD
  );

  if (authorized) {
    return NextResponse.next();
  }

  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json(
      {
        error: {
          code: "UNAUTHORIZED",
          message: "Reviewer authentication is required.",
        },
      },
      {
        status: 401,
        headers: { "WWW-Authenticate": REALM_HEADER },
      }
    );
  }

  return new NextResponse("Reviewer authentication is required.", {
    status: 401,
    headers: {
      "WWW-Authenticate": REALM_HEADER,
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

export const config = {
  matcher: ["/reviewer/:path*", "/api/reviewer/:path*"],
};
