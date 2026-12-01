// Shared by the auth pages and protected routes. Redirect validation is security-sensitive,
// so it lives in one place and only accepts a same-origin path.

import { sanitizeAuthFragment, SENSITIVE_AUTH_PARAMS } from "./authCallback.js";

const BLOCKED_BOOTSTRAP_PARAMS = [
  ...SENSITIVE_AUTH_PARAMS,
  "app_id",
  "app_base_url",
  "functions_version",
  "from_url",
];

// Resolve a redirect target to a safe same-origin path.
//
// The same-origin check alone is not enough: a value like /.//evil.com or
// /\evil.com parses same-origin but normalizes to a protocol-relative
// //evil.com when assigned to location.href. Require exactly one leading slash.
export function safeReturnPath(raw, fallback = "/") {
  if (typeof raw !== "string" || !raw) return fallback;
  try {
    const url = new URL(raw, window.location.origin);
    if (url.origin !== window.location.origin) return fallback;
    for (const param of BLOCKED_BOOTSTRAP_PARAMS) url.searchParams.delete(param);
    const path = `${url.pathname}${url.search}${sanitizeAuthFragment(url.hash)}`;
    if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) return fallback;
    return path;
  } catch {
    return fallback;
  }
}

export function safeReturnTo() {
  const raw = new URLSearchParams(window.location.search).get("returnTo");
  return safeReturnPath(raw);
}
