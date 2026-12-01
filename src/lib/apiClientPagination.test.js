import test from 'node:test';
import assert from 'node:assert/strict';

import { db } from '../api/client.js';

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

test('listAll follows entity pages with stable offsets', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    requests.push({ url: String(url), options });
    const parsed = new URL(String(url), 'http://sprintflow.test');
    const offset = Number(parsed.searchParams.get('offset') || 0);
    const rows = offset === 0
      ? [{ id: 'task-1' }, { id: 'task-2' }]
      : [{ id: 'task-3' }];
    return jsonResponse(rows);
  };

  const rows = await db.entities.Task.listAll('-created_date', {
    pageSize: 2,
    maxRows: 10,
  });

  assert.deepEqual(rows, [{ id: 'task-1' }, { id: 'task-2' }, { id: 'task-3' }]);
  assert.equal(requests.length, 2);
  assert.match(requests[0].url, /\/api\/entities\/Task\/list\?/);
  assert.match(requests[0].url, /limit=2/);
  assert.match(requests[0].url, /offset=0/);
  assert.match(requests[1].url, /limit=2/);
  assert.match(requests[1].url, /offset=2/);
});

test('filterAll submits each offset and includes the CSRF token', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  const requests = [];
  globalThis.fetch = async (url, options = {}) => {
    const requestUrl = String(url);
    requests.push({ url: requestUrl, options });

    if (requestUrl.includes('/api/auth/session')) {
      return jsonResponse({ user: null }, 401);
    }
    if (requestUrl.includes('/api/auth/options')) {
      return jsonResponse({ csrfToken: 'csrf-for-pagination' });
    }
    if (requestUrl.includes('/api/entities/Task/filter')) {
      const payload = JSON.parse(options.body);
      const rows = payload.offset === 0
        ? [{ id: 'task-1' }, { id: 'task-2' }]
        : [{ id: 'task-3' }];
      return jsonResponse(rows);
    }

    throw new Error(`Unexpected request: ${requestUrl}`);
  };

  const rows = await db.entities.Task.filterAll({ sprint_id: 'sprint-1' }, '-created_date', {
    pageSize: 2,
    maxRows: 10,
  });

  assert.deepEqual(rows, [{ id: 'task-1' }, { id: 'task-2' }, { id: 'task-3' }]);
  const filterRequests = requests.filter(({ url }) => url.includes('/api/entities/Task/filter'));
  assert.equal(filterRequests.length, 2);
  assert.deepEqual(JSON.parse(filterRequests[0].options.body), {
    filter: { sprint_id: 'sprint-1' },
    sort: '-created_date',
    limit: 2,
    offset: 0,
  });
  assert.deepEqual(JSON.parse(filterRequests[1].options.body), {
    filter: { sprint_id: 'sprint-1' },
    sort: '-created_date',
    limit: 2,
    offset: 2,
  });
  assert.equal(filterRequests[0].options.headers['x-csrf-token'], 'csrf-for-pagination');
  assert.equal(filterRequests[1].options.headers['x-csrf-token'], 'csrf-for-pagination');
});

test('entity pagination fails explicitly instead of truncating beyond the row limit', async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  let requestCount = 0;
  globalThis.fetch = async () => {
    requestCount += 1;
    return jsonResponse([{ id: `task-${requestCount}-1` }, { id: `task-${requestCount}-2` }]);
  };

  await assert.rejects(
    db.entities.Task.listAll('-created_date', { pageSize: 2, maxRows: 2 }),
    (error) => error?.code === 'ENTITY_RESULT_LIMIT' && error?.status === 200,
  );
  assert.equal(requestCount, 2);
});
