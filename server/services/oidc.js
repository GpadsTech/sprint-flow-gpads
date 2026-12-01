import { randomUUID } from 'node:crypto';
import {
  ClientSecretPost,
  authorizationCodeGrant,
  buildAuthorizationUrl,
  calculatePKCECodeChallenge,
  discovery,
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
} from 'openid-client';
import config from '../config.js';
import { getPool, withTransaction } from '../db/pool.js';
import { badRequest, forbidden, notFound, unavailable } from '../lib/errors.js';
import { safeReturnPath } from '../lib/html.js';
import { randomToken, safeEqual, sha256 } from '../lib/security.js';
import { decryptStoredSecret, encryptStoredSecret } from '../lib/secret-vault.js';
import { createLoginChallenge, isTrustedDevice, listEnabledFactors } from './mfa.js';
import { enforceRateLimit } from './rate-limit.js';

const providerCache = new Map();
const OIDC_TRANSACTION_TTL_MS = 10 * 60 * 1000;
const OIDC_BROWSER_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,128}$/;

export function oidcBindingCookieOptions() {
  return {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: 'lax',
    path: '/api/auth/oauth',
    maxAge: Math.floor(OIDC_TRANSACTION_TTL_MS / 1000),
  };
}

function verifiedEmailClaim(claims) {
  return claims?.email_verified === true || claims?.email_verified === 'true';
}

export function supportedProviders() {
  return ['google', 'microsoft', 'apple', 'sso'];
}

export function enabledProviders() {
  return supportedProviders().filter((provider) => {
    const value = config.providers[provider];
    return Boolean(value?.issuer && value?.clientId);
  });
}

export function getProviderConfig(provider) {
  if (!supportedProviders().includes(provider)) throw notFound('OIDC provider not found', 'OIDC_PROVIDER_NOT_FOUND');
  const value = config.providers[provider];
  if (!value?.issuer || !value?.clientId) {
    throw notFound('OIDC provider is not configured', 'OIDC_PROVIDER_DISABLED');
  }
  if (value.issuer && value.clientId && !value.clientSecret) {
    // Public clients are valid with PKCE; no error is required here.
  }
  return value;
}

function callbackUrl(provider) {
  return `${config.apiBaseUrl.replace(/\/$/, '')}/api/auth/oauth/${provider}/callback`;
}

async function discoverProvider(provider) {
  const providerConfig = getProviderConfig(provider);
  const cached = providerCache.get(provider);
  if (cached) return cached;
  const metadata = {
    redirect_uris: [callbackUrl(provider)],
    ...(providerConfig.clientSecret ? { client_secret: providerConfig.clientSecret } : {}),
  };
  const client = await discovery(
    new URL(providerConfig.issuer),
    providerConfig.clientId,
    metadata,
    providerConfig.clientSecret ? ClientSecretPost(providerConfig.clientSecret) : undefined,
  );
  providerCache.set(provider, client);
  return client;
}

export function oidcBrowserTokenForStart(existingBrowserToken = null) {
  return typeof existingBrowserToken === 'string'
    && OIDC_BROWSER_TOKEN_PATTERN.test(existingBrowserToken)
    ? existingBrowserToken
    : randomToken(32);
}

export async function startOidcLogin({ provider, returnTo = '/', browserToken: existingBrowserToken = null }) {
  getProviderConfig(provider);
  let client;
  try {
    client = await discoverProvider(provider);
  } catch {
    throw unavailable('OIDC provider discovery failed', 'OIDC_DISCOVERY_FAILED');
  }
  const state = randomState();
  const nonce = randomNonce();
  const verifier = randomPKCECodeVerifier();
  const browserToken = oidcBrowserTokenForStart(existingBrowserToken);
  const safeReturn = safeReturnPath(returnTo, '/');
  const transactionId = randomUUID();
  const pool = getPool();
  // Expired transactions are removed opportunistically, so the table cannot grow
  // without bound.
  await pool.query('DELETE FROM oauth_transactions WHERE expires_at < now()');
  await pool.query(
    `INSERT INTO oauth_transactions
       (id, provider, state_hash, state_encrypted, code_verifier_encrypted, nonce_encrypted,
        browser_hash, return_to, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      transactionId,
      provider,
      sha256(state),
      encryptStoredSecret(state, 'oauth-state'),
      encryptStoredSecret(verifier, 'oauth-pkce'),
      encryptStoredSecret(nonce, 'oauth-nonce'),
      sha256(browserToken),
      safeReturn,
      new Date(Date.now() + OIDC_TRANSACTION_TTL_MS),
    ],
  );
  const authorizationUrl = buildAuthorizationUrl(client, {
    redirect_uri: callbackUrl(provider),
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
  });
  return { authorizationUrl: authorizationUrl.href, transactionId, browserToken };
}

// The OIDC callback must come from the same browser that started the login.
export function oidcBrowserBindingMatches(transaction, browserToken) {
  if (!transaction?.browser_hash) return false;
  if (!browserToken) return false;
  return safeEqual(transaction.browser_hash, sha256(browserToken));
}

async function consumeOidcTransaction(provider, state, browserToken) {
  if (!state) throw badRequest('OIDC state is missing', 'INVALID_OIDC_STATE');
  const pool = getPool();
  const result = await pool.query(
    `SELECT * FROM oauth_transactions
      WHERE provider = $1 AND state_hash = $2 AND consumed_at IS NULL AND expires_at > now()
      LIMIT 1`,
    [provider, sha256(state)],
  );
  const transaction = result.rows[0];
  if (!transaction) throw badRequest('OIDC state is invalid or expired', 'INVALID_OIDC_STATE');
  const expectedState = decryptStoredSecret(transaction.state_encrypted, 'oauth-state');
  if (!expectedState || !safeEqual(expectedState, state)) {
    throw badRequest('OIDC state is invalid or expired', 'INVALID_OIDC_STATE');
  }
  // The callback must come from the same browser that started the login. Do not
  // consume the transaction when this check fails, so a leaked callback URL
  // cannot be used to deny service to the legitimate browser.
  if (!oidcBrowserBindingMatches(transaction, browserToken)) {
    throw badRequest('OIDC login was started in another browser', 'INVALID_OIDC_BROWSER');
  }
  const consumed = await pool.query(
    `UPDATE oauth_transactions
        SET consumed_at = now()
      WHERE id = $1 AND consumed_at IS NULL AND expires_at > now()
      RETURNING id`,
    [transaction.id],
  );
  if (!consumed.rows[0]) throw badRequest('OIDC state is invalid or expired', 'INVALID_OIDC_STATE');
  const verifier = decryptStoredSecret(transaction.code_verifier_encrypted, 'oauth-pkce');
  const nonce = decryptStoredSecret(transaction.nonce_encrypted, 'oauth-nonce');
  if (!verifier || !nonce) throw unavailable('OIDC transaction cannot be decrypted', 'OIDC_CONFIGURATION_ERROR');
  return { transaction, verifier, nonce };
}

export async function upsertOidcUser(provider, claims, { client = null } = {}) {
  const subject = String(claims.sub || '');
  const email = claims.email ? String(claims.email).trim().toLowerCase() : null;
  if (!subject) throw badRequest('OIDC identity has no subject', 'INVALID_OIDC_IDENTITY');
  if (!email) throw badRequest('OIDC identity has no email claim', 'INVALID_OIDC_IDENTITY');
  // A local account is only linked or created from an email the provider
  // confirms as verified. Otherwise an unverified claim could take over an
  // existing account.
  const emailVerified = verifiedEmailClaim(claims);
  if (!emailVerified) {
    throw badRequest(
      'The identity provider did not verify this email address.',
      'OIDC_EMAIL_NOT_VERIFIED',
    );
  }

  return withTransaction(async (client) => {
    const accountResult = await client.query(
      'SELECT * FROM oauth_accounts WHERE provider = $1 AND provider_subject = $2',
      [provider, subject],
    );
    let user;
    if (accountResult.rows[0]) {
      const userResult = await client.query('SELECT * FROM users WHERE id = $1', [accountResult.rows[0].user_id]);
      user = userResult.rows[0];
    } else {
      const userResult = await client.query('SELECT * FROM users WHERE lower(email) = lower($1) LIMIT 1', [email]);
      user = userResult.rows[0];
      if (!user) {
        if (!config.ALLOW_SELF_REGISTRATION) {
          throw forbidden('Account registration is disabled', 'REGISTRATION_DISABLED');
        }
        if (!emailVerified) {
          throw badRequest('The identity provider did not verify this email address', 'OIDC_EMAIL_NOT_VERIFIED');
        }
        const id = randomUUID();
        const created = await client.query(
          `INSERT INTO users (id, email, full_name, role, email_verified, initials, color)
           VALUES ($1, $2, $3, 'user', $4, $5, '#4A7BC7') RETURNING *`,
          [
            id,
            email,
            claims.name || email.split('@')[0],
            true,
            String(claims.name || email).slice(0, 2).toUpperCase(),
          ],
        );
        user = created.rows[0];
      } else {
        if (!emailVerified) {
          throw badRequest(
            'The identity provider did not verify this email address. Sign in with your password first.',
            'OIDC_EMAIL_NOT_VERIFIED',
          );
        }
        if (!user.email_verified) {
          const updated = await client.query(
            'UPDATE users SET email_verified = true, updated_date = now() WHERE id = $1 RETURNING *',
            [user.id],
          );
          user = updated.rows[0];
        }
      }
      await client.query(
        `INSERT INTO oauth_accounts (id, provider, provider_subject, user_id, email)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (provider, provider_subject) DO UPDATE SET user_id = EXCLUDED.user_id, email = EXCLUDED.email, updated_at = now()`,
        [randomUUID(), provider, subject, user.id, email],
      );
    }
    if (!user) throw notFound('OIDC user could not be resolved', 'OIDC_USER_NOT_FOUND');
    if (user.disabled) throw badRequest('This account is disabled', 'ACCOUNT_DISABLED');
    if (user.force_password_reset) {
      throw forbidden('A password reset is required before signing in', 'PASSWORD_RESET_REQUIRED');
    }
    return user;
  }, { client });
}

export async function completeOidcLogin({ provider, request }) {
  getProviderConfig(provider);
  const state = request.query?.state;
  const browserToken = request.cookies?.[config.OIDC_BIND_COOKIE_NAME];
  const { transaction, verifier, nonce } = await consumeOidcTransaction(provider, state, browserToken);
  if (request.query?.error) {
    throw badRequest(`OIDC provider returned: ${String(request.query.error).slice(0, 200)}`, 'OIDC_PROVIDER_ERROR');
  }
  if (!request.query?.code) throw badRequest('OIDC code is missing', 'INVALID_OIDC_CALLBACK');
  let client;
  try {
    client = await discoverProvider(provider);
  } catch {
    throw unavailable('OIDC provider discovery failed', 'OIDC_DISCOVERY_FAILED');
  }
  const currentUrl = new URL(request.raw.url, config.apiBaseUrl);
  let tokens;
  try {
    tokens = await authorizationCodeGrant(
      client,
      currentUrl,
      { expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier },
      {},
    );
  } catch {
    throw badRequest('OIDC authorization response is invalid', 'INVALID_OIDC_CALLBACK');
  }
  const claims = tokens.claims();
  const user = await upsertOidcUser(provider, claims);
  const factors = await listEnabledFactors(user.id);
  let login = null;
  if (factors.length) {
    const trusted = await isTrustedDevice({ request, userId: user.id, factorId: factors[0].id });
    if (!trusted) {
      await enforceRateLimit(request, {
        action: 'mfa_challenge',
        identity: user.id,
        maxAttempts: config.rateLimits.mfaChallenge.maxAttempts,
        code: 'MFA_RATE_LIMITED',
      });
      login = await createLoginChallenge(user, { purpose: 'oauth', factors });
    }
  }
  if (login) {
    return {
      mfaRequired: true,
      challengeToken: login.challenge.token,
      methods: [login.method],
      returnTo: transaction.return_to,
    };
  }
  return { user, mfaRequired: false, returnTo: transaction.return_to };
}

export function clearOidcCache() {
  providerCache.clear();
}
