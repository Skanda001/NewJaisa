import {
  getBearerTokenFromRequest,
  serviceErrorResponse,
} from "@/lib/services/http.js";
import { getCandidateSessionState } from "@/lib/services/sessions.js";

export const dynamic = "force-dynamic";

export async function GET(request) {
  const token = getBearerTokenFromRequest(request);
  const result = getCandidateSessionState(token, Date.now());
  if (!result.ok) {
    return serviceErrorResponse(result);
  }

  return Response.json(result.data, {
    status: result.status,
    headers: { "Cache-Control": "no-store" },
  });
}
