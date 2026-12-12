import {
  requireReviewerAuth,
  serviceErrorResponse,
} from "@/lib/services/http.js";
import { getReviewerSessionLog } from "@/lib/services/sessions.js";

export const dynamic = "force-dynamic";

export async function GET(request, context) {
  const authError = requireReviewerAuth(request);
  if (authError) {
    return authError;
  }

  const { id } = await context.params;
  const result = getReviewerSessionLog(id);
  if (!result.ok) {
    return serviceErrorResponse(result);
  }

  return new Response(result.data.content, {
    status: 200,
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Content-Disposition": `attachment; filename="${result.data.fileName}"`,
      "Cache-Control": "no-store",
    },
  });
}
