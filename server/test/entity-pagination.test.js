import test from 'node:test';
import assert from 'node:assert/strict';

import { listAllEntities } from '../entities/repository.js';

const admin = { id: 'admin-1', role: 'admin' };

test('listAllEntities walks every page using SQL offsets', async () => {
  const calls = [];
  const database = {
    query: async (sql, values) => {
      calls.push({ sql, values });
      const limit = Number(values.at(-2));
      const offset = Number(values.at(-1));
      const remaining = Math.max(0, 3 - offset);
      const count = Math.min(limit, remaining);
      return {
        rows: Array.from({ length: count }, (_, index) => ({
          id: `task-${offset + index + 1}`,
        })),
      };
    },
  };

  const rows = await listAllEntities('Task', {
    client: database,
    user: admin,
    pageSize: 2,
    maxRows: 10,
  });

  assert.deepEqual(rows, [{ id: 'task-1' }, { id: 'task-2' }, { id: 'task-3' }]);
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /LIMIT \$\d+ OFFSET \$\d+/);
  assert.deepEqual(calls[0].values.slice(-2), [2, 0]);
  assert.deepEqual(calls[1].values.slice(-2), [2, 2]);
});

test('listAllEntities fails explicitly rather than truncating at the row limit', async () => {
  let queryCount = 0;
  const database = {
    query: async () => {
      queryCount += 1;
      return {
        rows: [
          { id: `task-${queryCount}-1` },
          { id: `task-${queryCount}-2` },
        ],
      };
    },
  };

  await assert.rejects(
    listAllEntities('Task', {
      client: database,
      user: admin,
      pageSize: 2,
      maxRows: 3,
    }),
    (error) => error?.code === 'ENTITY_RESULT_LIMIT' && error?.statusCode === 413,
  );
  assert.equal(queryCount, 2);
});
