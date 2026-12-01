import test from 'node:test';
import assert from 'node:assert/strict';

import {
  enabledOidcProviders,
  normalizeAuthOptions,
  normalizeOidcProviders,
} from './authOptions.js';

test('providers OIDC vêm somente de oauth_providers', () => {
  const options = normalizeAuthOptions({
    oauth_providers: ['google', 'apple', 'sso'],
    unrelated_setting: true,
  });

  assert.deepEqual(options.oauth_providers, ['google', 'apple', 'sso']);
  assert.deepEqual(
    enabledOidcProviders(options).map((provider) => provider.id),
    ['google', 'apple', 'sso'],
  );
});

test('providers ausentes ou não suportados não ativam botões', () => {
  assert.deepEqual(normalizeOidcProviders(undefined), []);
  assert.deepEqual(normalizeOidcProviders(['unsupported', 'unknown']), []);
  assert.deepEqual(
    enabledOidcProviders({ unrelated_setting: true }).map((provider) => provider.id),
    [],
  );
});
