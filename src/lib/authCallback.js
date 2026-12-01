const SENSITIVE_AUTH_PARAMS = Object.freeze([
  "access_token",
  "clear_access_token",
  "challenge_token",
  "mfa_challenge_token",
  "code",
  "state",
]);

function stripSensitiveAuthParams(params) {
  let changed = false;
  for (const name of SENSITIVE_AUTH_PARAMS) {
    if (!params.has(name)) continue;
    params.delete(name);
    changed = true;
  }
  return changed;
}

export function sanitizeAuthFragment(fragment) {
  if (typeof fragment !== "string" || !fragment) return "";

  const raw = fragment.startsWith("#") ? fragment.slice(1) : fragment;
  const params = new URLSearchParams(raw);
  if (!stripSensitiveAuthParams(params)) return fragment;

  const serialized = params.toString();
  return serialized ? `#${serialized}` : "";
}

export function consumeMfaCallback({ location, history }) {
  const query = new URLSearchParams(location.search || "");
  const fragment = location.hash || "";
  const fragmentParams = new URLSearchParams(fragment.startsWith("#") ? fragment.slice(1) : fragment);

  const challengeToken =
    fragmentParams.get("challenge_token") ||
    fragmentParams.get("mfa_challenge_token") ||
    query.get("challenge_token") ||
    query.get("mfa_challenge_token") ||
    null;
  const returnTo =
    fragmentParams.get("return_to") ||
    fragmentParams.get("returnTo") ||
    query.get("return_to") ||
    query.get("returnTo") ||
    null;

  const queryChanged = stripSensitiveAuthParams(query);
  const cleanQuery = queryChanged ? query.toString() : location.search || "";
  const cleanFragment = challengeToken ? "" : sanitizeAuthFragment(fragment);
  const currentUrl = `${location.pathname}${location.search || ""}${location.hash || ""}`;
  const cleanUrl = `${location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}${cleanFragment}`;

  if (cleanUrl !== currentUrl) {
    history.replaceState(null, "", cleanUrl);
  }

  return { challengeToken, returnTo };
}

export { SENSITIVE_AUTH_PARAMS };
