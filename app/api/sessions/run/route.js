import { executeLanguageTests } from "@/lib/services/codeExecutor.js";
import { MAX_CODE_LENGTH, SUPPORTED_LANGUAGES } from "@/lib/services/constants.js";
import {
  getBearerTokenFromRequest,
  readJsonBodyWithLimit,
  serviceErrorResponse,
} from "@/lib/services/http.js";
import { listRecruiterQuestionBank, authenticateCandidateToken } from "@/lib/services/sessions.js";
import { deriveSessionStatus } from "@/lib/services/assessment.js";
import { getQuestionById } from "@/lib/services/questions.js";

const MAX_RUN_BODY_BYTES = 64 * 1024;

export async function POST(request) {
  const token = getBearerTokenFromRequest(request);
  const auth = authenticateCandidateToken(token);
  if (!auth.ok) {
    return serviceErrorResponse(auth);
  }

  const { session } = auth;
  if (session.submitted_at !== null) {
    return serviceErrorResponse({
      status: 409,
      code: "ALREADY_SUBMITTED",
      message: "Assessment has already been submitted.",
    });
  }

  const status = deriveSessionStatus(session, Date.now());
  if (status === "Expired") {
    return serviceErrorResponse({
      status: 409,
      code: "SESSION_EXPIRED",
      message: "Assessment time has expired.",
    });
  }

  const parsed = await readJsonBodyWithLimit(request, MAX_RUN_BODY_BYTES);
  if (!parsed.ok) {
    return serviceErrorResponse(parsed);
  }

  const code = typeof parsed.data?.code === "string" ? parsed.data.code : "";
  const language =
    typeof parsed.data?.language === "string"
      ? parsed.data.language.trim().toLowerCase()
      : "python";

  if (!SUPPORTED_LANGUAGES.includes(language) || language === "javascript") {
    return serviceErrorResponse({
      status: 400,
      code: "INVALID_LANGUAGE",
      message: "Server runner accepts python, java, or cpp.",
    });
  }
  if (code.length > MAX_CODE_LENGTH) {
    return serviceErrorResponse({
      status: 400,
      code: "VALIDATION_ERROR",
      message: `Code exceeds maximum length of ${MAX_CODE_LENGTH} characters.`,
    });
  }

  const bank = listRecruiterQuestionBank();
  const question = getQuestionById(session.question_id, bank.customQuestions);
  const result = await executeLanguageTests({ code, language, question });

  return Response.json(result, { status: 200 });
}
