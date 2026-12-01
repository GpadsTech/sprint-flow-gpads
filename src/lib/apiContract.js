export class ApiContractError extends Error {
  constructor(message, code = "INVALID_API_RESPONSE", details = null) {
    super(message);
    this.name = "ApiContractError";
    this.code = code;
    this.details = details;
  }
}

function responseShape(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

export function unwrapApiData(result) {
  if (result && typeof result === "object" && Object.prototype.hasOwnProperty.call(result, "data")) {
    return result.data;
  }
  return result;
}

export function requireEntityRows(payload, entityName, { allowItemsResults = true } = {}) {
  const value = unwrapApiData(payload);
  if (Array.isArray(value)) return value;
  if (allowItemsResults && value && typeof value === "object") {
    if (Array.isArray(value.items)) return value.items;
    if (Array.isArray(value.results)) return value.results;
  }

  throw new ApiContractError(
    `A API retornou uma resposta inválida para ${entityName}.`,
    "INVALID_ENTITY_RESPONSE",
    { entityName, received: responseShape(value) },
  );
}

export function requireFunctionRows(payload, key, label = key) {
  const value = unwrapApiData(payload);
  const rows = value && typeof value === "object" ? value[key] : null;
  if (Array.isArray(rows)) return rows;

  throw new ApiContractError(
    `A API retornou uma resposta inválida para ${label}.`,
    "INVALID_FUNCTION_RESPONSE",
    { field: key, received: responseShape(value) },
  );
}

export function requireBulkCreatedRows(payload, requestedCount) {
  const value = unwrapApiData(payload);
  if (!Array.isArray(value)) {
    throw new ApiContractError(
      "A API não confirmou as linhas criadas.",
      "INVALID_BULK_RESPONSE",
      { received: responseShape(value) },
    );
  }
  if (Number.isInteger(requestedCount) && value.length !== requestedCount) {
    throw new ApiContractError(
      `A API criou ${value.length} de ${requestedCount} registros solicitados.`,
      "INCOMPLETE_BULK_IMPORT",
      { requested: requestedCount, created: value.length },
    );
  }
  return value;
}

export function parseRetryAfter(value) {
  if (value === null || value === undefined || value === "") return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds);
  const timestamp = Date.parse(String(value));
  if (!Number.isFinite(timestamp)) return null;
  return Math.max(0, Math.ceil((timestamp - Date.now()) / 1000));
}
