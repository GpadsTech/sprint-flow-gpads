export class ApiError extends Error {
  constructor(statusCode, code, message, details = undefined, retryAfter = undefined) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.retryAfter = retryAfter;
  }
}

export const badRequest = (message, code = 'BAD_REQUEST', details) => new ApiError(400, code, message, details);
export const unauthorized = (message = 'Authentication required', code = 'UNAUTHORIZED') => new ApiError(401, code, message);
export const forbidden = (message = 'Permission denied', code = 'FORBIDDEN') => new ApiError(403, code, message);
export const notFound = (message = 'Not found', code = 'NOT_FOUND') => new ApiError(404, code, message);
export const conflict = (message, code = 'CONFLICT') => new ApiError(409, code, message);
export const unavailable = (message, code = 'UNAVAILABLE') => new ApiError(503, code, message);
export const tooManyRequests = (message, code = 'RATE_LIMITED', retryAfter = undefined) => new ApiError(429, code, message, undefined, retryAfter);
