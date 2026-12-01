import test from 'node:test';
import assert from 'node:assert/strict';

import { safeReturnPath } from './authReturnTo.js';

test.beforeEach(() => {
  globalThis.window = {
    location: {
      origin: 'https://sprintflow.example',
    },
  };
});

test('safeReturnPath aceita somente caminhos internos', () => {
  assert.equal(safeReturnPath('/projects?view=active'), '/projects?view=active');
  assert.equal(safeReturnPath('https://sprintflow.example/tasks'), '/tasks');
  assert.equal(safeReturnPath('https://evil.example/tasks'), '/');
  assert.equal(safeReturnPath('//evil.example/tasks'), '/');
  assert.equal(safeReturnPath('/\\evil.example/tasks'), '/');
});

test('safeReturnPath remove parâmetros de bootstrap legados', () => {
  assert.equal(
    safeReturnPath('/board?access_token=secret&from_url=https://evil.example'),
    '/board',
  );
});

test('safeReturnPath remove challenges MFA de query e fragmento', () => {
  assert.equal(safeReturnPath('/mfa?challenge_token=secret'), '/mfa');
  assert.equal(safeReturnPath('/mfa#challenge_token=secret&return_to=%2Fboard'), '/mfa#return_to=%2Fboard');
});
