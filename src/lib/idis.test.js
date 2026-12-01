import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeBurndown,
  computeMemberMetrics,
  computeSprintMetrics,
  deviationLabel,
  getOwnerIds,
} from './idis.js';

test('getOwnerIds prioriza a lista de responsáveis', () => {
  assert.deepEqual(getOwnerIds({ owners: ['a', 'b'], owner_id: 'c' }), ['a', 'b']);
  assert.deepEqual(getOwnerIds({ owners: [], owner_id: 'c' }), ['c']);
  assert.deepEqual(getOwnerIds({}), []);
});

test('computeSprintMetrics consolida tarefas e horas', () => {
  const metrics = computeSprintMetrics([
    {
      status: 'DONE',
      type: 'planejada',
      estimated_hours: 5,
      real_hours: 4,
      blocked_hours: 1,
      rework_hours: 0.5,
    },
    {
      status: 'DOING',
      type: 'nao_planejada',
      estimated_hours: 3,
      real_hours: 2,
      blocked_hours: 0,
      rework_hours: 0,
    },
  ]);

  assert.equal(metrics.totalTasks, 2);
  assert.equal(metrics.completedTasks, 1);
  assert.equal(metrics.completionRate, 0.5);
  assert.equal(metrics.totalEstimated, 8);
  assert.equal(metrics.totalReal, 6);
  assert.equal(metrics.unplannedHours, 2);
  assert.equal(metrics.blockedHours, 1);
  assert.equal(metrics.reworkHours, 0.5);
});

test('computeMemberMetrics mantém o score dentro de 0 a 100', () => {
  const metrics = computeMemberMetrics([
    {
      status: 'DONE',
      estimated_hours: 4,
      real_hours: 4,
      dod_met: true,
      approved: true,
      has_rework: false,
    },
  ]);

  assert.equal(metrics.totalTasks, 1);
  assert.equal(metrics.completionRate, 1);
  assert.equal(metrics.qualityRate, 1);
  assert.ok(metrics.idis >= 0 && metrics.idis <= 100);
});

test('computeBurndown não gera série para período inválido', () => {
  assert.deepEqual(computeBurndown([], { start_date: '', end_date: '' }), []);
  assert.deepEqual(computeBurndown([], { start_date: '2026-11-10', end_date: '2026-11-01' }), []);
});

test('deviationLabel classifica o desvio de horas', () => {
  assert.equal(deviationLabel(4, 4), 'No prazo');
  assert.equal(deviationLabel(4, 6), '2h acima');
  assert.equal(deviationLabel(4, 2), '2h abaixo');
});
