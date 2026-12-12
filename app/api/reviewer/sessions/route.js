import { requireReviewerAuth } from "@/lib/services/http.js";
import { listReviewerSessions } from "@/lib/services/sessions.js";

export const dynamic = "force-dynamic";

export async function GET(request) {
  const authError = requireReviewerAuth(request);
  if (authError) {
    return authError;
  }

  const sessions = listReviewerSessions(Date.now());
  return Response.json(
    { sessions },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
