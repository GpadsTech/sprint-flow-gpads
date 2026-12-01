import test from 'node:test';
import assert from 'node:assert/strict';

import {
  appDateKey,
  formatDateOnly,
  formatDayMonth,
  fromDateTimeInput,
  toDateTimeInput,
  weekdayLabelFromKey,
} from './datetime.js';

test('fromDateTimeInput interpreta a hora de Brasília', () => {
  assert.equal(fromDateTimeInput('2026-11-13T14:00'), '2026-11-13T17:00:00.000Z');
});

test('toDateTimeInput converte UTC para a hora de Brasília', () => {
  assert.equal(toDateTimeInput('2026-11-13T17:00:00.000Z'), '2026-11-13T14:00');
});

test('datas de calendário não sofrem deslocamento de fuso', () => {
  assert.equal(formatDateOnly('2026-11-13'), '13/11/2026');
  assert.equal(formatDayMonth('2026-11-13'), '13/11');
  assert.equal(appDateKey('2026-11-13T23:30:00.000Z'), '2026-11-13');
});

test('weekdayLabelFromKey usa o dia da semana da data pura', () => {
  assert.equal(weekdayLabelFromKey('2026-11-13'), 'sex, 13');
});
