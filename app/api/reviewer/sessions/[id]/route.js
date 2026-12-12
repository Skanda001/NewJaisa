import {
  requireReviewerAuth,
  serviceErrorResponse,
} from "@/lib/services/http.js";
import { getReviewerSessionDetail } from "@/lib/services/sessions.js";

export const dynamic = "force-dynamic";

export async function GET(request, context) {
  const authError = requireReviewerAuth(request);
  if (authError) {
    return authError;
  }

  const { id } = await context.params;
  const result = getReviewerSessionDetail(id, Date.now());
  if (!result.ok) {
    return serviceErrorResponse(result);
  }

  return Response.json(result.data, {
    status: result.status,
    headers: { "Cache-Control": "no-store" },
  });
}
