import {
  readJsonBodyWithLimit,
  requireReviewerAuth,
  serviceErrorResponse,
} from "@/lib/services/http.js";
import { setReviewerSessionScore } from "@/lib/services/sessions.js";

const MAX_SCORE_BODY_BYTES = 4 * 1024;

export async function PATCH(request, context) {
  const authError = requireReviewerAuth(request);
  if (authError) {
    return authError;
  }

  const parsed = await readJsonBodyWithLimit(request, MAX_SCORE_BODY_BYTES);
  if (!parsed.ok) {
    return serviceErrorResponse(parsed);
  }

  const { id } = await context.params;
  const result = setReviewerSessionScore(id, parsed.data);
  if (!result.ok) {
    return serviceErrorResponse(result);
  }

  return Response.json(result.data, { status: result.status });
}
