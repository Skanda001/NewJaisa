const DEFAULT_TIMEOUT_MS = 10_000;

export class ApiError extends Error {
  constructor(status, code, message, details = null, isNetwork = false) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.isNetwork = isNetwork;
  }
}

async function requestJson(
  url,
  {
    method = "GET",
    body,
    token,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    keepalive = false,
    fetchFn = fetch,
  } = {}
) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  const headers = {};
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let response;
  try {
    response = await fetchFn(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      keepalive,
    });
  } catch (err) {
    clearTimeout(timeoutId);
    const message =
      err?.name === "AbortError"
        ? "Request timed out. Please check your connection."
        : "Network error while contacting server.";
    throw new ApiError(0, "NETWORK_ERROR", message, null, true);
  }

  clearTimeout(timeoutId);

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    const errObj = data?.error ?? {};
    throw new ApiError(
      response.status,
      errObj.code ?? "HTTP_ERROR",
      errObj.message ?? `Request failed with status ${response.status}.`,
      errObj.details ?? null,
      false
    );
  }

  return data;
}

export function startSession({ name, email, consent }, opts = {}) {
  return requestJson("/api/sessions/start", {
    method: "POST",
    body: { name, email, consent },
    ...opts,
  });
}

export function fetchSessionMe(token, opts = {}) {
  return requestJson("/api/sessions/me", {
    method: "GET",
    token,
    ...opts,
  });
}

export function sendEventsBatch(token, events, opts = {}) {
  return requestJson("/api/sessions/events", {
    method: "POST",
    token,
    body: { events },
    ...opts,
  });
}

export function runServerTests(token, { code, language }, opts = {}) {
  return requestJson("/api/sessions/run", {
    method: "POST",
    token,
    body: { code, language },
    timeoutMs: 15_000,
    ...opts,
  });
}

export function submitAssessment(token, code, opts = {}) {
  const { testSummary, language, ...rest } = opts;
  return requestJson("/api/sessions/submit", {
    method: "POST",
    token,
    body: {
      code,
      ...(language ? { language } : {}),
      ...(testSummary ? { testSummary } : {}),
    },
    ...rest,
  });
}
