import test from 'node:test';
import assert from 'node:assert/strict';

import { consumeMfaCallback } from './authCallback.js';

test('callback MFA remove o challenge da URL antes de devolvê-lo', () => {
  let cleanUrl = null;
  const location = {
    pathname: '/mfa',
    search: '',
    hash: '#challenge_token=secret-challenge&return_to=%2Fboard',
  };
  const history = {
    replaceState(_state, _title, url) {
      cleanUrl = url;
    },
  };

  const result = consumeMfaCallback({ location, history });

  assert.equal(result.challengeToken, 'secret-challenge');
  assert.equal(result.returnTo, '/board');
  assert.equal(cleanUrl, '/mfa');
  assert.equal(cleanUrl.includes('secret-challenge'), false);
});

test('parâmetros sensíveis do callback são removidos da query', () => {
  let cleanUrl = null;
  const location = {
    pathname: '/mfa',
    search: '?code=oauth-code&state=oauth-state&popup=1',
    hash: '',
  };
  const history = {
    replaceState(_state, _title, url) {
      cleanUrl = url;
    },
  };

  const result = consumeMfaCallback({ location, history });

  assert.equal(result.challengeToken, null);
  assert.equal(cleanUrl, '/mfa?popup=1');
  assert.equal(cleanUrl.includes('oauth-code'), false);
  assert.equal(cleanUrl.includes('oauth-state'), false);
});
