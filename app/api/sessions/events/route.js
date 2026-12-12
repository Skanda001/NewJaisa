import { MAX_BATCH_BYTES } from "@/lib/services/constants.js";
import {
  getBearerTokenFromRequest,
  readJsonBodyWithLimit,
  serviceErrorResponse,
} from "@/lib/services/http.js";
import { recordCandidateEvents } from "@/lib/services/sessions.js";

export async function POST(request) {
  const token = getBearerTokenFromRequest(request);
  const parsed = await readJsonBodyWithLimit(request, MAX_BATCH_BYTES);
  if (!parsed.ok) {
    return serviceErrorResponse(parsed);
  }

  const result = recordCandidateEvents(token, parsed.data, Date.now());
  if (!result.ok) {
    return serviceErrorResponse(result);
  }

  return Response.json(result.data, { status: result.status });
}
