import test from 'node:test';
import assert from 'node:assert/strict';

import { summarizeTaskTime } from './taskTimeSummary.js';

test('non-admin time summary never treats other members entries as legacy hours', () => {
  const summary = summarizeTaskTime({
    taskTotal: 10,
    entries: [{ hours: 2 }],
    includeLegacy: false,
  });

  assert.equal(summary.logged, 2);
  assert.equal(summary.legacy, 0);
});

test('admin time summary reports the remaining legacy baseline', () => {
  const summary = summarizeTaskTime({
    taskTotal: 10,
    entries: [{ hours: 2 }, { hours: 1.5 }],
    includeLegacy: true,
  });

  assert.equal(summary.logged, 3.5);
  assert.equal(summary.legacy, 6.5);
});
