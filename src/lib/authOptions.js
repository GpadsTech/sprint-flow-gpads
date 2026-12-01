const OIDC_PROVIDERS = Object.freeze([
  Object.freeze({ id: "google", name: "Google" }),
  Object.freeze({ id: "microsoft", name: "Microsoft" }),
  Object.freeze({ id: "apple", name: "Apple" }),
  Object.freeze({ id: "sso", name: "SSO" }),
]);

export function normalizeOidcProviders(value) {
  if (!Array.isArray(value)) return [];

  const requested = new Set(
    value
      .filter((provider) => typeof provider === "string")
      .map((provider) => provider.trim().toLowerCase())
      .filter(Boolean),
  );

  return OIDC_PROVIDERS
    .filter((provider) => requested.has(provider.id))
    .map((provider) => provider.id);
}

export function normalizeAuthOptions(result = {}) {
  const options = result && typeof result === "object" ? result : {};

  return {
    ...options,
    app_name: options.app_name || "SprintFlow",
    oauth_providers: normalizeOidcProviders(options.oauth_providers),
    enable_username_password: options.enable_username_password !== false,
  };
}

export function enabledOidcProviders(options) {
  const enabled = new Set(normalizeOidcProviders(options?.oauth_providers));
  return OIDC_PROVIDERS.filter((provider) => enabled.has(provider.id));
}
