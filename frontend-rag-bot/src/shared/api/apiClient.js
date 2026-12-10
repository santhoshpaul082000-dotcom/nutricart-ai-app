const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "http://localhost:8000").replace(/\/+$/, "");

function isFormData(value) {
  return typeof FormData !== "undefined" && value instanceof FormData;
}

export class ApiError extends Error {
  constructor(message, { status = 0, code = "UNKNOWN_ERROR", details = null, requestId = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

function createRequestId() {
  return globalThis.crypto?.randomUUID?.() || `web-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

export async function apiRequest(path, { method = "GET", body, headers = {}, signal } = {}) {
  const requestHeaders = new Headers(headers);
  const requestId = createRequestId();
  requestHeaders.set("X-Request-ID", requestId);
  if (body !== undefined && !isFormData(body) && !requestHeaders.has("Content-Type")) {
    requestHeaders.set("Content-Type", "application/json");
  }

  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: requestHeaders,
      body: body === undefined || isFormData(body) || typeof body === "string" ? body : JSON.stringify(body),
      credentials: "include",
      signal,
    });
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new ApiError("Network error: unable to reach the API server.", {
      status: 0,
      code: "NETWORK_ERROR",
      details: error.message,
      requestId,
    });
  }

  const responseText = await response.text();
  let data = null;
  if (responseText) {
    try {
      data = JSON.parse(responseText);
    } catch {
      data = { message: responseText };
    }
  }
  const responseId = response.headers.get("X-Request-ID") || requestId;

  if (!response.ok) {
    throw new ApiError(data?.detail || data?.message || `Request failed with status ${response.status}.`, {
      status: response.status,
      code: data?.code || `HTTP_${response.status}`,
      details: data,
      requestId: responseId,
    });
  }

  return data;
}
