import { safeReturnPath } from "../lib/authReturnTo.js";
import { normalizeAuthOptions } from "../lib/authOptions.js";
import { apiFileUrl } from "../lib/mediaUrls.js";
import {
  ApiContractError,
  requireBulkCreatedRows,
  requireEntityRows,
  unwrapApiData,
} from "../lib/apiContract.js";
import { ApiError, apiErrorFromResponse } from "../lib/apiErrors.js";

export { ApiError };

const API_ROOT = "/api";
const ENTITY_NAMES = new Set([
  "Project",
  "Sprint",
  "Task",
  "Note",
  "Comment",
  "BacklogItem",
  "Meeting",
  "TaskActivity",
  "TimeEntry",
  "User",
]);

let csrfToken = null;
let sessionUser = null;
let sessionRequest = null;

function apiPath(path) {
  if (/^https?:/i.test(path)) {
    throw new ApiError("The API client only accepts same-origin paths.", 0, "INVALID_API_PATH");
  }
  if (path.startsWith(API_ROOT)) return path;
  return `${API_ROOT}${path.startsWith("/") ? "" : "/"}${path}`;
}

async function readResponse(response) {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function responseError(response, result) {
  return apiErrorFromResponse(response, result);
}

function updateSessionState(payload) {
  if (!payload || typeof payload !== "object") return;
  if (Object.prototype.hasOwnProperty.call(payload, "user")) {
    sessionUser = payload.user || null;
  }
  if (Object.prototype.hasOwnProperty.call(payload, "csrfToken")) {
    csrfToken = payload.csrfToken || null;
  } else if (Object.prototype.hasOwnProperty.call(payload, "csrf_token")) {
    csrfToken = payload.csrf_token || null;
  }
}

function clearSessionState() {
  csrfToken = null;
  sessionUser = null;
}

async function fetchSession() {
  const response = await fetch(`${API_ROOT}/auth/session`, {
    method: "GET",
    credentials: "include",
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  const result = await readResponse(response);

  if (response.status === 401) {
    clearSessionState();
    return { user: null, csrfToken: null };
  }
  if (!response.ok) throw responseError(response, result);

  const payload = result && typeof result === "object" ? result : {};
  updateSessionState(payload);
  return {
    user: sessionUser,
    csrfToken,
  };
}

function getSession() {
  if (!sessionRequest) {
    sessionRequest = fetchSession().finally(() => {
      sessionRequest = null;
    });
  }
  return sessionRequest;
}

async function ensureCsrfToken() {
  if (csrfToken) return csrfToken;
  const session = await getSession();
  if (session.csrfToken) return session.csrfToken;

  // Anonymous sessions do not have a server-side CSRF token. The public auth
  // options endpoint issues the same pre-auth token used by OTP and MFA calls.
  const options = await getAuthOptions();
  return options.csrfToken || csrfToken || null;
}

function isMutation(method) {
  return !["GET", "HEAD", "OPTIONS"].includes(String(method).toUpperCase());
}

function isFormData(body) {
  return typeof FormData !== "undefined" && body instanceof FormData;
}

export async function apiRequest(path, options = {}) {
  const {
    method = "GET",
    body,
    headers = {},
    signal,
    allowNotFound = false,
    retryCsrf = true,
  } = options;
  const mutating = isMutation(method);

  if (mutating) await ensureCsrfToken();

  const requestHeaders = { Accept: "application/json", ...headers };
  let requestBody = body;
  if (body !== undefined && !isFormData(body)) {
    requestHeaders["Content-Type"] = "application/json";
    requestBody = JSON.stringify(body);
  }
  if (mutating && csrfToken) requestHeaders["x-csrf-token"] = csrfToken;

  const response = await fetch(apiPath(path), {
    method,
    credentials: "include",
    headers: requestHeaders,
    body: requestBody,
    signal,
  });
  const result = await readResponse(response);

  if (!response.ok) {
    if (allowNotFound && response.status === 404) return null;
    const error = responseError(response, result);
    const isCsrfError =
      response.status === 403 &&
      (String(error.code || "").toLowerCase().includes("csrf") ||
        String(error.message || "").toLowerCase().includes("csrf"));
    if (mutating && isCsrfError && retryCsrf) {
      csrfToken = null;
      await ensureCsrfToken();
      return apiRequest(path, { ...options, retryCsrf: false });
    }
    throw error;
  }

  updateSessionState(result);
  return result;
}

function unwrapData(result) {
  return unwrapApiData(result);
}

function strictEntityRows(payload, entityName, options = undefined) {
  try {
    return requireEntityRows(payload, entityName, options);
  } catch (error) {
    if (error instanceof ApiContractError) {
      throw new ApiError(error.message, 200, error.code, error.details);
    }
    throw error;
  }
}

function strictBulkCreatedRows(payload, requestedCount) {
  try {
    return requireBulkCreatedRows(payload, requestedCount);
  } catch (error) {
    if (error instanceof ApiContractError) {
      throw new ApiError(error.message, 200, error.code, error.details);
    }
    throw error;
  }
}

export async function getAuthOptions() {
  const result = await apiRequest("/auth/options", { method: "GET" });
  return normalizeAuthOptions(unwrapData(result) || {});
}

function normalizeMfaChallenge(result) {
  if (!result?.mfa_required) return result;
  const raw = result.challenge || result.mfa_challenge_token || result.challenge_id || result.challenge_reference;
  const challenge =
    raw && typeof raw === "object"
      ? { ...raw }
      : { challenge: raw || null, challenge_token: raw || null };
  if (!challenge.challenge_token && challenge.challenge) challenge.challenge_token = challenge.challenge;
  const methods = result.methods || result.mfa_methods || challenge.mfa_methods || [];
  challenge.mfa_methods = Array.isArray(methods) ? methods : [];
  if (!challenge.next_step && result.next_step) challenge.next_step = result.next_step;
  if (!challenge.next_step) challenge.next_step = 'verify';
  return { ...result, challenge };
}

function normalizePageOptions({ pageSize = 1000, maxRows = 100000 } = {}) {
  const normalizedPageSize = Math.max(1, Math.min(5000, Number(pageSize) || 1000));
  const normalizedMaxRows = Math.max(normalizedPageSize, Math.min(250000, Number(maxRows) || 100000));
  return { pageSize: normalizedPageSize, maxRows: normalizedMaxRows };
}

async function collectEntityPages(loadPage, entityName, options = {}) {
  const { pageSize, maxRows } = normalizePageOptions(options);
  const rows = [];
  let offset = 0;

  while (true) {
    const page = await loadPage(offset, pageSize);
    if (rows.length + page.length > maxRows) {
      throw new ApiError(
        `A API retornou mais de ${maxRows} registros para ${entityName}; a carga foi interrompida para evitar dados truncados.`,
        200,
        "ENTITY_RESULT_LIMIT",
        { entityName, maxRows },
      );
    }
    rows.push(...page);
    offset += page.length;
    if (page.length < pageSize) return rows;
  }
}

function entityApi(entityName) {
  if (!ENTITY_NAMES.has(entityName)) {
    throw new Error(`Unknown entity: ${entityName}`);
  }
  const base = `/entities/${encodeURIComponent(entityName)}`;

  return {
    async list(sort = "-created_date", limit = 500) {
      const params = new URLSearchParams();
      if (sort !== undefined && sort !== null) params.set("sort", String(sort));
      if (limit !== undefined && limit !== null) params.set("limit", String(limit));
      const query = params.toString();
      const result = await apiRequest(`${base}/list${query ? `?${query}` : ""}`, { method: "GET" });
      return strictEntityRows(result, entityName);
    },

    async listAll(sort = "-created_date", options = {}) {
      return collectEntityPages(
        async (offset, limit) => {
          const params = new URLSearchParams({ sort: String(sort), limit: String(limit), offset: String(offset) });
          const result = await apiRequest(`${base}/list?${params.toString()}`, { method: "GET" });
          return strictEntityRows(result, entityName);
        },
        entityName,
        options,
      );
    },

    async filter(filter = {}, sort = "-created_date", limit = 500) {
      const result = await apiRequest(`${base}/filter`, {
        method: "POST",
        body: { filter, sort, limit },
      });
      return strictEntityRows(result, entityName);
    },

    async filterAll(filter = {}, sort = "-created_date", options = {}) {
      return collectEntityPages(
        async (offset, limit) => {
          const result = await apiRequest(`${base}/filter`, {
            method: "POST",
            body: { filter, sort, limit, offset },
          });
          return strictEntityRows(result, entityName);
        },
        entityName,
        options,
      );
    },

    async get(id, options = {}) {
      const result = await apiRequest(`${base}/${encodeURIComponent(id)}`, {
        method: "GET",
        allowNotFound: options.allowNotFound === true,
      });
      return unwrapData(result) || null;
    },

    async create(data) {
      const result = await apiRequest(base, { method: "POST", body: data });
      return unwrapData(result);
    },

    async update(id, patch) {
      const result = await apiRequest(`${base}/${encodeURIComponent(id)}`, {
        method: "PATCH",
        body: patch,
      });
      return unwrapData(result);
    },

    async delete(id) {
      const result = await apiRequest(`${base}/${encodeURIComponent(id)}`, { method: "DELETE" });
      return unwrapData(result) || { id };
    },

    async bulkCreate(items) {
      const result = await apiRequest(`${base}/bulk`, {
        method: "POST",
        body: { items },
      });
      return strictBulkCreatedRows(result, items.length);
    },
  };
}

const entities = new Proxy(
  {},
  {
    get(_target, entityName) {
      return entityApi(String(entityName));
    },
  },
);

async function uploadFile({ file }) {
  if (!file) throw new ApiError("A file is required.", 0, "FILE_REQUIRED");
  const form = new FormData();
  if (file.name) form.append("file", file, file.name);
  else form.append("file", file);
  const result = unwrapData(await apiRequest("/files", { method: "POST", body: form }));
  const fileUrl = apiFileUrl(result?.file_url);
  if (!fileUrl) {
    throw new ApiError("The API returned an invalid file URL.", 0, "INVALID_FILE_URL");
  }
  return { ...result, file_url: fileUrl };
}

const auth = {
  async firstAdminSetupStatus() {
    return apiRequest('/auth/first-admin/status');
  },

  async createFirstAdmin(data) {
    return apiRequest('/auth/first-admin', { method: 'POST', body: data });
  },

  async me() {
    const session = await getSession();
    return session.user || null;
  },

  async isAuthenticated() {
    return Boolean(await auth.me());
  },

  async loginViaEmailPassword(email, password) {
    const result = await apiRequest("/auth/login", {
      method: "POST",
      body: { email, password },
    });
    updateSessionState(result);
    return normalizeMfaChallenge(result);
  },

  async loginWithProvider(provider, returnTo = "/", options = {}) {
    const providerId = String(provider || "").toLowerCase();
    if (!/^[a-z][a-z0-9_-]*$/.test(providerId)) {
      throw new ApiError("Invalid authentication provider.", 0, "INVALID_PROVIDER");
    }

    const authOptions = await getAuthOptions();
    if (!authOptions.oauth_providers.includes(providerId)) {
      throw new ApiError(
        `${providerId === "sso" ? "SSO" : providerId[0].toUpperCase() + providerId.slice(1)} sign-in is not enabled.`,
        403,
        "PROVIDER_DISABLED",
      );
    }

    const url = new URL(`${API_ROOT}/auth/oauth/${encodeURIComponent(providerId)}/start`, window.location.origin);
    const target = safeReturnPath(returnTo);
    url.searchParams.set("returnTo", target);
    url.searchParams.set("return_to", target);
    if (options.action) url.searchParams.set("action", options.action);
    window.location.assign(url.href);
    return { redirecting: true };
  },

  async register(data = {}) {
    const body = { ...data, email: data.email, password: data.password };
    const invitationToken = body.invitationToken || body.invitation_token;
    delete body.invitationToken;
    delete body.invitation_token;
    // The server currently accepts both spellings, while its registration service reads the
    // camel-case form. Send both so invitation-based registration works with that contract.
    if (invitationToken) {
      body.invitation_token = invitationToken;
      body.invitationToken = invitationToken;
    }
    const result = await apiRequest("/auth/register", { method: "POST", body });
    updateSessionState(result);
    return result;
  },

  async verifyOtp({ email, otpCode, otp_code, token } = {}) {
    const code = otpCode || otp_code || token;
    const result = await apiRequest("/auth/verify-otp", {
      method: "POST",
      body: { email, otpCode: code },
    });
    updateSessionState(result);
    return normalizeMfaChallenge(result);
  },

  async resendOtp(email) {
    return apiRequest("/auth/resend-otp", {
      method: "POST",
      body: { email },
    });
  },

  async resetPasswordRequest(email) {
    return apiRequest("/auth/password/forgot", {
      method: "POST",
      body: { email },
    });
  },

  async resetPassword({ resetToken, reset_token, token, newPassword, new_password, password } = {}) {
    const resetValue = resetToken || reset_token || token;
    const passwordValue = newPassword || new_password || password;
    const result = await apiRequest("/auth/password/reset", {
      method: "POST",
      body: { token: resetValue, newPassword: passwordValue },
    });
    clearSessionState();
    return result;
  },

  async logout() {
    try {
      return await apiRequest("/auth/logout", { method: "POST", body: {} });
    } finally {
      clearSessionState();
    }
  },

  redirectToLogin(returnTo = "/") {
    const target = safeReturnPath(returnTo);
    const destination = target === "/" ? "/login" : `/login?returnTo=${encodeURIComponent(target)}`;
    window.location.assign(destination);
  },
};

export const db = {
  auth,
  entities,
  functions: {
    async invoke(name, body = {}) {
      const result = await apiRequest(`/functions/${encodeURIComponent(name)}`, {
        method: "POST",
        body,
      });
      if (result && typeof result === "object" && Object.prototype.hasOwnProperty.call(result, "data")) {
        return result;
      }
      return { data: result ?? null };
    },
  },
  files: {
    upload: uploadFile,
  },
};

export default db;
