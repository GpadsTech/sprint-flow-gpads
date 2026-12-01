const API_FILE_PATH = /^\/api\/files\/[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;

function defaultOrigin() {
  return globalThis.window?.location?.origin || "http://localhost";
}

/**
 * Return the canonical same-origin URL for a file served by the independent API.
 * Absolute URLs are accepted only when they point to the current origin. The
 * relative result lets the browser send the session cookie to the API.
 */
export function apiFileUrl(value, origin = defaultOrigin()) {
  if (typeof value !== "string") return null;

  const raw = value.trim();
  if (!raw) return null;
  if (API_FILE_PATH.test(raw)) return raw;

  try {
    const url = new URL(raw, origin);
    if (url.origin !== origin || !API_FILE_PATH.test(url.pathname)) return null;
    return url.pathname;
  } catch {
    return null;
  }
}
