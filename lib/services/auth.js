import crypto from "node:crypto";

/**
 * Generate a cryptographically random bearer token for a candidate session.
 */
export function generateSessionToken() {
  return crypto.randomBytes(32).toString("hex");
}

/**
 * Compute a deterministic SHA-256 hex digest for storing or looking up tokens.
 */
export function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

/**
 * Extract the bearer token from an Authorization header, or return null.
 */
export function extractBearerToken(authHeader) {
  if (typeof authHeader !== "string") {
    return null;
  }
  const match = authHeader.trim().match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

/**
 * Constant-time string comparison using SHA-256 digests so lengths never leak.
 */
export function safeEqualStrings(a, b) {
  if (typeof a !== "string" || typeof b !== "string") {
    return false;
  }
  const digestA = crypto.createHash("sha256").update(a).digest();
  const digestB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

/**
 * Verify HTTP Basic auth credentials against REVIEWER_PASSWORD.
 * Denies access if expectedPassword is unset or empty.
 */
export function verifyReviewerBasicAuth(authHeader, expectedPassword) {
  if (typeof expectedPassword !== "string" || expectedPassword.length === 0) {
    return false;
  }
  if (typeof authHeader !== "string") {
    return false;
  }
  const match = authHeader.trim().match(/^Basic\s+(\S+)$/i);
  if (!match) {
    return false;
  }

  let decoded;
  try {
    decoded = Buffer.from(match[1], "base64").toString("utf8");
  } catch {
    return false;
  }

  const colonIndex = decoded.indexOf(":");
  if (colonIndex <= 0) {
    return false;
  }

  const username = decoded.slice(0, colonIndex);
  const password = decoded.slice(colonIndex + 1);
  if (!username.trim()) {
    return false;
  }

  return safeEqualStrings(password, expectedPassword);
}
