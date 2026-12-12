import {
  getBearerTokenFromRequest,
  readJsonBodyWithLimit,
  serviceErrorResponse,
} from "@/lib/services/http.js";
import { submitCandidateAssessment } from "@/lib/services/sessions.js";

const MAX_SUBMIT_BODY_BYTES = 128 * 1024;

export async function POST(request) {
  const token = getBearerTokenFromRequest(request);
  const parsed = await readJsonBodyWithLimit(request, MAX_SUBMIT_BODY_BYTES);
  if (!parsed.ok) {
    return serviceErrorResponse(parsed);
  }

  const result = submitCandidateAssessment(token, parsed.data, Date.now());
  if (!result.ok) {
    return serviceErrorResponse(result);
  }

  return Response.json(result.data, { status: result.status });
}
