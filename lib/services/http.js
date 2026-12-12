import { extractBearerToken, verifyReviewerBasicAuth } from "./auth.js";

/**
 * Build a uniform JSON error response matching the API error contract.
 */
export function jsonError(status, code, message, details, headers = undefined) {
  return Response.json(
    {
      error: {
        code,
        message,
        ...(details !== undefined ? { details } : {}),
      },
    },
    { status, headers }
  );
}

/**
 * Convert a service failure object into a uniform JSON error response.
 */
export function serviceErrorResponse(result) {
  return jsonError(result.status, result.code, result.message, result.details);
}

/**
 * Read and parse a JSON request body while enforcing a byte size limit.
 */
export async function readJsonBodyWithLimit(request, maxBytes) {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const declaredLength = Number(contentLengthHeader);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return {
        ok: false,
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        message: "Request body exceeds maximum allowed size.",
      };
    }
  }

  let rawText;
  try {
    rawText = await request.text();
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_BODY",
      message: "Unable to read request body.",
    };
  }

  if (Buffer.byteLength(rawText, "utf8") > maxBytes) {
    return {
      ok: false,
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      message: "Request body exceeds maximum allowed size.",
    };
  }

  if (!rawText.trim()) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_JSON",
      message: "Request body must be valid JSON.",
    };
  }

  try {
    const data = JSON.parse(rawText);
    return { ok: true, data };
  } catch {
    return {
      ok: false,
      status: 400,
      code: "INVALID_JSON",
      message: "Request body must be valid JSON.",
    };
  }
}

/**
 * Extract the candidate Bearer token from a Request.
 */
export function getBearerTokenFromRequest(request) {
  return extractBearerToken(request.headers.get("authorization"));
}

/**
 * Enforce HTTP Basic auth for reviewer endpoints using REVIEWER_PASSWORD.
 * Returns null when authorized, or a 401 Response when unauthorized or unset.
 */
export function requireReviewerAuth(request) {
  const authorized = verifyReviewerBasicAuth(
    request.headers.get("authorization"),
    process.env.REVIEWER_PASSWORD
  );
  if (!authorized) {
    return jsonError(
      401,
      "UNAUTHORIZED",
      "Reviewer authentication is required.",
      undefined,
      { "WWW-Authenticate": 'Basic realm="Reviewer Dashboard"' }
    );
  }
  return null;
}
