import { parseRetryAfter } from "./apiContract.js";

function nonEmptyString(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export class ApiError extends Error {
  constructor(message, status = 0, code = null, details = null, retryAfter = null) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
    this.retryAfter = retryAfter ?? null;
  }
}

export function retryAfterFromHeaders(headers) {
  if (!headers) return null;

  let rawValue;
  if (typeof headers.get === "function") {
    rawValue = headers.get("retry-after");
  } else if (typeof headers === "object") {
    const headerName = Object.keys(headers).find((name) => name.toLowerCase() === "retry-after");
    rawValue = headerName ? headers[headerName] : null;
  }

  const value = nonEmptyString(rawValue);
  if (!value) return null;
  return parseRetryAfter(value);
}

function detailMessage(details) {
  const direct = nonEmptyString(details);
  if (direct) return direct;

  if (Array.isArray(details)) {
    const messages = details.map(detailMessage).filter(Boolean);
    return messages.length ? messages.join("; ") : null;
  }

  if (!details || typeof details !== "object") return null;

  const nestedError = details.error;
  const candidates = [
    details.message,
    details.detail,
    typeof nestedError === "string" ? nestedError : nestedError?.message,
    typeof nestedError === "object" ? nestedError?.detail : null,
  ];

  for (const candidate of candidates) {
    const message = nonEmptyString(candidate);
    if (message) return message;
  }

  if (Array.isArray(details.errors)) {
    const messages = details.errors.map(detailMessage).filter(Boolean);
    if (messages.length) return messages.join("; ");
  }

  return null;
}

function errorCode(error) {
  return (
    nonEmptyString(error?.code) ||
    nonEmptyString(error?.details?.error?.code) ||
    nonEmptyString(error?.details?.code) ||
    null
  );
}

export function apiErrorMessage(error, fallback = "Request failed") {
  const code = errorCode(error);
  if (code === "ENTITY_HAS_DEPENDENTS") return "Mova ou remova os registros vinculados antes de excluir.";
  if (code === "LAST_ADMIN_REQUIRED") return "É necessário manter pelo menos um administrador ativo.";
  const direct = nonEmptyString(error?.message) || nonEmptyString(error);
  if (direct) return direct;

  const details = detailMessage(error?.details);
  if (details) return details;

  if (code) return `${fallback} (${code})`;
  return fallback;
}

export function apiErrorFromResponse(response, result) {
  const resultObject = result && typeof result === "object" ? result : null;
  const nestedError = resultObject?.error;
  const errorObject = nestedError && typeof nestedError === "object" ? nestedError : null;
  const message =
    nonEmptyString(errorObject?.message) ||
    nonEmptyString(typeof nestedError === "string" ? nestedError : null) ||
    nonEmptyString(resultObject?.message) ||
    nonEmptyString(resultObject?.detail) ||
    nonEmptyString(typeof result === "string" ? result : null) ||
    nonEmptyString(response?.statusText) ||
    "Request failed";
  const code =
    nonEmptyString(errorObject?.code) ||
    nonEmptyString(resultObject?.code) ||
    null;

  return new ApiError(
    message,
    Number(response?.status) || 0,
    code,
    result,
    retryAfterFromHeaders(response?.headers),
  );
}
