import { serviceErrorResponse } from "@/lib/services/http.js";
import { removeRecruiterQuestion } from "@/lib/services/sessions.js";

export const dynamic = "force-dynamic";

export async function DELETE(_request, { params }) {
  const { id } = await params;
  const result = removeRecruiterQuestion(id);
  if (!result.ok) {
    return serviceErrorResponse(result);
  }
  return Response.json(result.data, { status: result.status });
}
