import test from 'node:test';
import assert from 'node:assert/strict';

import { buildCsvTaskPayloads } from './csvTaskImport.js';

test('CSV task import preserves the mapped description in the Task payload', () => {
  const [task] = buildCsvTaskPayloads({
    rows: [[
      'Tarefa importada',
      'Maria Silva',
      '2026-01-10',
      '2026-01-01',
      'sim',
      'Descrição completa da tarefa',
      'Projeto X',
      'alta',
    ]],
    mapping: {
      title: '0',
      assignee: '1',
      due_date: '2',
      start_date: '3',
      completed: '4',
      description: '5',
      project: '6',
      priority: '7',
    },
    members: [{ id: 'member-1', full_name: 'Maria Silva' }],
    sprintId: 'sprint-1',
  });

  assert.equal(task.description, 'Descrição completa da tarefa');
  assert.equal(task.owner_id, 'member-1');
  assert.equal(task.sprint_id, 'sprint-1');
  assert.equal(task.status, 'DONE');
  assert.equal(task.completed_date, '2026-01-10');
  assert.equal(task.due_date, '2026-01-10');
  assert.equal(task.start_date, '2026-01-01');
  assert.equal(task.priority, 'alta');
});

test('CSV task import keeps description separate from observations', () => {
  const [task] = buildCsvTaskPayloads({
    rows: [['Tarefa', '', '', '', '', 'Descrição original', '', '', 'Observação separada']],
    mapping: { title: '0', description: '5', observations: '8' },
    members: [],
    sprintId: 'sprint-1',
  });

  assert.equal(task.description, 'Descrição original');
  assert.equal(task.observations, 'Observação separada');
});

test('CSV task import sends an empty observations field when the column is not mapped', () => {
  const [task] = buildCsvTaskPayloads({
    rows: [['Tarefa', '', '', '', '', 'Descrição original', '', '']],
    mapping: { title: '0', description: '5' },
    members: [],
    sprintId: 'sprint-1',
  });

  assert.equal(task.description, 'Descrição original');
  assert.equal(task.observations, '');
});
