import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ApiContractError,
  parseRetryAfter,
  requireBulkCreatedRows,
  requireEntityRows,
  requireFunctionRows,
  unwrapApiData,
} from './apiContract.js';

test('entity responses accept the supported collection envelopes', () => {
  assert.deepEqual(requireEntityRows([{ id: '1' }], 'Task'), [{ id: '1' }]);
  assert.deepEqual(requireEntityRows({ data: [{ id: '2' }] }, 'Task'), [{ id: '2' }]);
  assert.deepEqual(requireEntityRows({ items: [{ id: '3' }] }, 'Task'), [{ id: '3' }]);
  assert.deepEqual(requireEntityRows({ results: [{ id: '4' }] }, 'Task'), [{ id: '4' }]);
});

test('malformed entity responses fail instead of becoming an empty list', () => {
  assert.throws(
    () => requireEntityRows({ data: { unexpected: true } }, 'Task'),
    (error) => error instanceof ApiContractError && error.code === 'INVALID_ENTITY_RESPONSE',
  );
  assert.throws(
    () => requireEntityRows(null, 'Task'),
    (error) => error instanceof ApiContractError && error.code === 'INVALID_ENTITY_RESPONSE',
  );
});

test('function responses must preserve an explicit collection', () => {
  assert.deepEqual(requireFunctionRows({ data: { users: [{ id: 'u1' }] } }, 'users', 'User'), [{ id: 'u1' }]);
  assert.throws(
    () => requireFunctionRows({ data: { users: null } }, 'users', 'User'),
    (error) => error instanceof ApiContractError && error.code === 'INVALID_FUNCTION_RESPONSE',
  );
  assert.throws(
    () => requireFunctionRows({ data: {} }, 'users', 'User'),
    (error) => error instanceof ApiContractError && error.code === 'INVALID_FUNCTION_RESPONSE',
  );
});

test('bulk responses must confirm every requested row', () => {
  const rows = [{ id: '1' }, { id: '2' }];
  assert.deepEqual(requireBulkCreatedRows({ data: rows }, 2), rows);
  assert.throws(
    () => requireBulkCreatedRows({ data: [{ id: '1' }] }, 2),
    (error) => error instanceof ApiContractError && error.code === 'INCOMPLETE_BULK_IMPORT',
  );
  assert.throws(
    () => requireBulkCreatedRows({ data: { count: 2 } }, 2),
    (error) => error instanceof ApiContractError && error.code === 'INVALID_BULK_RESPONSE',
  );
});

test('api data unwrapping preserves direct payloads', () => {
  assert.deepEqual(unwrapApiData({ data: [1] }), [1]);
  assert.deepEqual(unwrapApiData([1]), [1]);
  assert.equal(unwrapApiData(null), null);
});

test('retry-after accepts numeric seconds and rejects invalid values', () => {
  assert.equal(parseRetryAfter('12'), 12);
  assert.equal(parseRetryAfter('0'), 0);
  assert.equal(parseRetryAfter('invalid'), null);
  assert.equal(parseRetryAfter(null), null);
});
