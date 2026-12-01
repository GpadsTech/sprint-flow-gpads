import test from 'node:test';
import assert from 'node:assert/strict';

import { ApiError, apiErrorFromResponse, apiErrorMessage } from './apiErrors.js';

test('api errors preserve the retry-after response header', () => {
  const error = apiErrorFromResponse(
    {
      status: 429,
      statusText: 'Too Many Requests',
      headers: { get: (name) => (name.toLowerCase() === 'retry-after' ? '15' : null) },
    },
    { error: { message: 'Aguarde antes de tentar novamente.', code: 'RATE_LIMITED' } },
  );

  assert.ok(error instanceof ApiError);
  assert.equal(error.status, 429);
  assert.equal(error.code, 'RATE_LIMITED');
  assert.equal(error.retryAfter, 15);
});

test('api error messages use the direct and nested server messages', () => {
  assert.equal(apiErrorMessage(new ApiError('Falha direta'), 'fallback'), 'Falha direta');
  assert.equal(
    apiErrorMessage({ details: { error: { message: 'Falha aninhada' } } }, 'fallback'),
    'Falha aninhada',
  );
  assert.equal(apiErrorMessage({}, 'fallback'), 'fallback');
});
