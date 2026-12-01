import { apiRequest, db, getAuthOptions } from '@/api/client';
import { consumeMfaCallback } from '@/lib/authCallback';
import { safeReturnPath } from '@/lib/authReturnTo';

// The app's MFA uses the independent same-origin API. Passwords and one-time codes are sent in
// request bodies only. Password sign-in keeps its short-lived challenge in sessionStorage for the
// current tab. Provider sign-in keeps the challenge in an HttpOnly cookie; the browser only receives
// non-secret challenge metadata. Challenges are never placed in a URL by the current flow.

const MFA_CHALLENGE_KEY = 'sprintflow.mfa.challenge.v1';
const MFA_CHALLENGE_MAX_AGE = 10 * 60 * 1000;

let resumed;

export class MfaError extends Error {
  constructor(message, status, retryAfter, code) {
    super(message);
    this.name = 'MfaError';
    this.status = status;
    this.retryAfter = retryAfter;
    this.code = code;
  }

  // The challenge or grant is gone (expired or used up): sign in again. A 409 is either a concurrent
  // change or the last-method guard; its message says which, so it gets no sign-in link.
  get mustSignInAgain() {
    return this.status === 401 || this.code === 'INVALID_MFA_CHALLENGE';
  }
}

async function request(path, { method = 'POST', body } = {}) {
  try {
    return await apiRequest(path, { method, body });
  } catch (error) {
    if (error instanceof MfaError) throw error;
    throw new MfaError(
      error.message || 'Something went wrong. Try again.',
      error.status || 0,
      Number(error.retryAfter) || null,
      error.code || null,
    );
  }
}

function challengeReference(challenge) {
  if (!challenge) return null;
  if (typeof challenge === 'string') return challenge;
  return (
    challenge.challenge_token ||
    challenge.challenge ||
    challenge.challenge_reference ||
    challenge.challenge_id ||
    challenge.mfa_session_token ||
    challenge.mfa_management_token ||
    challenge.session_id ||
    null
  );
}

function normalizeChallenge(challenge, extra = {}) {
  if (!challenge) return null;
  const value = typeof challenge === 'object' ? challenge : { challenge_token: challenge };
  const reference = challengeReference(value);
  const methods = value.mfa_methods || value.methods || extra.methods || [];
  return {
    ...value,
    challenge: reference,
    challenge_token: reference,
    mfa_methods: Array.isArray(methods) ? methods : [],
    next_step: value.next_step || extra.next_step || 'verify',
  };
}

function readStoredChallenge() {
  try {
    const raw = sessionStorage.getItem(MFA_CHALLENGE_KEY);
    if (!raw) return null;
    const stored = JSON.parse(raw);
    if (!stored?.challenge || Date.now() - Number(stored.createdAt || 0) > MFA_CHALLENGE_MAX_AGE) {
      sessionStorage.removeItem(MFA_CHALLENGE_KEY);
      return null;
    }
    return stored;
  } catch {
    return null;
  }
}

export function saveMfaChallenge(challenge, returnTo = '/') {
  if (!challenge) throw new Error('The server did not return an MFA challenge.');
  const record = {
    challenge: normalizeChallenge(challenge),
    returnTo: safeReturnPath(returnTo),
    createdAt: Date.now(),
  };
  try {
    sessionStorage.setItem(MFA_CHALLENGE_KEY, JSON.stringify(record));
  } catch {
    throw new Error('Unable to start MFA in this browser session.');
  }
  resumed = undefined;
}

export function clearMfaChallenge() {
  try {
    sessionStorage.removeItem(MFA_CHALLENGE_KEY);
  } catch {
    // sessionStorage can be unavailable in privacy-restricted browser contexts.
  }
}

export function getMfaReturnTo() {
  return readStoredChallenge()?.returnTo || null;
}

// One MFA credential (sign-in challenge, then the management grant) and every call made with it.
// Each success may rotate the grant and revoke older sessions, so the reference is swapped every time.
export function mfaSession(challenge) {
  let credential = challengeReference(challenge);
  const factorIds = {};
  let disableChallengeToken = null;

  const call = async (suffix, body, {
    method = 'POST',
    includeChallenge = true,
    rotateCredential = true,
  } = {}) => {
    let payload = body;
    if (method !== 'GET' && includeChallenge && credential) {
      payload = { ...(body || {}), challenge_token: credential };
    }
    const result = await request(`/auth/mfa/${suffix}`, { method, body: payload });
    if (rotateCredential) {
      const rotated = challengeReference(result);
      if (rotated) credential = rotated;
    }
    return result;
  };

  const rememberFactors = (result) => {
    for (const factor of result?.factors || []) {
      if (factor?.id && factor?.type) factorIds[factor.type] = factor.id;
    }
    return result;
  };

  return {
    // Sign-in with an enrolled method. method: 'totp' | 'sms'
    verify: (code, method, rememberDevice) => call('verify', {
      code,
      method,
      remember_device: rememberDevice,
    }),
    sendSignInCode: () => call('resend'),
    // Enrollment, and adding or replacing a method during management.
    setupAuthenticator: () => call('totp/setup', {}, { includeChallenge: false }),
    confirmAuthenticator: (code) => call('totp/verify', { code }),
    sendPhoneCode: (phoneNumber) => call('sms/send-code', { phone_number: phoneNumber }, {
      includeChallenge: false,
    }),
    confirmPhone: (code) => call('sms/verify', { code }),
    // Management only.
    status: async () => rememberFactors(await call('status', undefined, {
      method: 'GET',
      includeChallenge: false,
    })),
    sendProofCode: async (method) => {
      if (method !== 'sms') return { sent: true };
      const factorId = factorIds.sms;
      if (!factorId) throw new MfaError('SMS factor not found', 404, null);
      const result = await call('sms/send-code', { factor_id: factorId }, {
        includeChallenge: false,
        rotateCredential: false,
      });
      disableChallengeToken = result.challenge_token || challengeReference(result);
      return result;
    },
    removeMethod: async (method, code) => {
      const factorId = factorIds[method];
      if (!factorId) throw new MfaError('MFA factor not found', 404, null);
      const payload = { factor_id: factorId, code };
      if (method === 'sms' && disableChallengeToken) payload.challenge_token = disableChallengeToken;
      const result = await call('disable', payload, { includeChallenge: false });
      delete factorIds[method];
      disableChallengeToken = null;
      return result;
    },
    forgetDevices: () => call('trusted-devices/clear', {}, { includeChallenge: false }),
  };
}

// Password sign-in that opens factor management instead of signing in.
export async function signInToManageMfa(email, password) {
  const result = await request('/auth/login', {
    method: 'POST',
    body: { email, password },
  });
  if (result?.mfa_required) {
    return {
      ...result,
      challenge: {
        ...normalizeChallenge(result.challenge || result.mfa_challenge_token, {
          methods: result.methods || result.mfa_methods,
        }),
        manage: true,
      },
    };
  }
  return result;
}

function consumeHashChallenge() {
  const callback = consumeMfaCallback({
    location: window.location,
    history: window.history,
  });
  if (!callback.challengeToken) return null;

  // Remove the credential-bearing callback URL before retaining the short-lived reference for
  // this tab. The challenge itself is kept in sessionStorage, never in the address bar.
  const returnTo = safeReturnPath(callback.returnTo);
  const challenge = normalizeChallenge(
    { challenge_token: callback.challengeToken },
    { methods: ['totp', 'sms'] },
  );
  saveMfaChallenge(challenge, returnTo);
  return challenge;
}

async function resumeServerChallenge() {
  try {
    const result = await request('/auth/mfa/challenge', { method: 'GET' });
    if (!result?.mfa_required) return null;
    return normalizeChallenge(
      {
        ...result,
        challenge: null,
        challenge_token: null,
      },
      { methods: result.methods || result.mfa_methods },
    );
  } catch (error) {
    if (error?.code === 'INVALID_MFA_CHALLENGE') return null;
    throw error;
  }
}

// Picks up a challenge created by password or provider sign-in. Password sign-in stores it in
// sessionStorage. Provider sign-in reads only challenge metadata from an HttpOnly server cookie;
// the challenge credential itself remains in the cookie and is consumed by the API.
export function resumeMfa() {
  // React StrictMode can mount the page twice. Reuse the first exchange for this page visit.
  resumed ||= (async () => {
    const hashChallenge = consumeHashChallenge();
    if (hashChallenge) return hashChallenge;

    const serverChallenge = await resumeServerChallenge();
    if (serverChallenge) return serverChallenge;

    const stored = readStoredChallenge();
    return stored?.challenge || null;
  })();
  return resumed;
}

// The app's sign-in settings.
export async function loadSignInOptions() {
  return getAuthOptions();
}

// provider: 'google' | 'microsoft' | 'apple' | 'sso'. The independent provider
// endpoint owns the complete flow, including its MFA redirect. manage asks for factor settings.
export async function signInWithProvider(provider, returnTo, { manage = false } = {}) {
  const target = manage ? '/mfa' : safeReturnPath(returnTo);
  return db.auth.loginWithProvider(provider, target, {
    action: manage ? 'manage' : undefined,
  });
}

// After MFA: a popup sign-in hands completion to the window that opened it; otherwise go on.
export function finishSignIn(_accessToken, returnTo) {
  clearMfaChallenge();
  const target = safeReturnPath(returnTo);
  if (new URLSearchParams(window.location.search).get('popup') === '1' && window.opener) {
    window.opener.postMessage({ type: 'sprintflow-auth-complete', authenticated: true }, window.location.origin);
    window.close();
    return;
  }
  window.location.assign(target);
}
