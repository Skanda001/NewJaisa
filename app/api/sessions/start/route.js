import {
  readJsonBodyWithLimit,
  serviceErrorResponse,
} from "@/lib/services/http.js";
import { startCandidateSession } from "@/lib/services/sessions.js";

const MAX_START_BODY_BYTES = 16 * 1024;

export async function POST(request) {
  const parsed = await readJsonBodyWithLimit(request, MAX_START_BODY_BYTES);
  if (!parsed.ok) {
    return serviceErrorResponse(parsed);
  }

  const result = startCandidateSession(parsed.data, Date.now(), process.env);
  if (!result.ok) {
    return serviceErrorResponse(result);
  }

  return Response.json(result.data, { status: result.status });
}
