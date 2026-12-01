import test from 'node:test';
import assert from 'node:assert/strict';

import { meetingInviteQueueNotice, readEmailQueueResult } from './emailQueue.js';

test('resultado de notificação distingue itens enfileirados de itens enviados', () => {
  assert.deepEqual(readEmailQueueResult({ data: { queued: 3, sent: 0 } }), {
    queued: 3,
    sent: 0,
  });
  assert.deepEqual(readEmailQueueResult({ queued: 1, sent: 0 }), {
    queued: 1,
    sent: 0,
  });
});

test('convite enfileirado não é apresentado como enviado', () => {
  const queue = readEmailQueueResult({ data: { queued: true, sent: 0 } });

  assert.deepEqual(queue, { queued: true, sent: 0 });
  assert.equal(meetingInviteQueueNotice(queue).title, 'Convites enfileirados');
});

test('resposta sem contagens confiáveis não inventa quantidade', () => {
  assert.deepEqual(readEmailQueueResult({}), { queued: null, sent: null });
  assert.deepEqual(readEmailQueueResult({ queued: -1, sent: '0' }), {
    queued: null,
    sent: null,
  });
});

test('resposta sem estado da fila não afirma que houve enfileiramento', () => {
  const notice = meetingInviteQueueNotice(readEmailQueueResult({}));

  assert.notEqual(notice.title, 'Convites enfileirados');
  assert.match(notice.description, /não informou/i);
});
