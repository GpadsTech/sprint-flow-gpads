import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import config from '../config.js';
import { getPool, withTransaction } from '../db/pool.js';
import { parseEntityPayload, safeUser } from '../entities/definitions.js';
import { allowedTaskPatch, canUpdate } from '../entities/permissions.js';
import { normalizeTaskCompletion } from '../entities/task-completion.js';
import { countEntities, createEntity, getRawEntity, listAllEntities, listEntities, updateEntity } from '../entities/repository.js';
import { linkFilesToEntity } from '../services/file-links.js';
import { badRequest, forbidden, notFound, unavailable } from '../lib/errors.js';
import { escapeHtml } from '../lib/html.js';
import { randomToken } from '../lib/security.js';
import { createAuthToken } from '../services/auth.js';
import { assertAnotherActiveAdmin } from '../services/admin-guard.js';
import { queueEmail } from '../services/email.js';
import { authenticate } from './auth.js';

const BACKUP_ENTITIES = Object.freeze([
  { name: 'Project', key: 'projects' },
  { name: 'Sprint', key: 'sprints' },
  { name: 'Task', key: 'tasks' },
  { name: 'Note', key: 'notes' },
  { name: 'Comment', key: 'comments' },
  { name: 'BacklogItem', key: 'backlogItems' },
  { name: 'Meeting', key: 'meetings' },
  { name: 'TaskActivity', key: 'taskActivities' },
  { name: 'TimeEntry', key: 'timeEntries' },
  { name: 'User', key: 'users' },
]);
const BACKUP_PAGE_SIZE = 5000;

function roundHours(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

async function taskHoursSnapshot(client, taskId) {
  await client.query('SELECT refresh_task_real_hours($1)', [taskId]);
  const result = await client.query(
    'SELECT real_hours, legacy_real_hours FROM tasks WHERE id = $1',
    [taskId],
  );
  const task = result.rows[0];
  return {
    total: roundHours(task?.real_hours),
    legacy: roundHours(task?.legacy_real_hours),
  };
}

async function freshUser(userId, client = null) {
  const database = client || getPool();
  const result = await database.query('SELECT * FROM users WHERE id = $1', [userId]);
  return result.rows[0] || null;
}

export default async function functionRoutes(fastify) {
  fastify.post('/api/functions/:name', { preHandler: authenticate }, async (request) => {
    const name = String(request.params.name || '');
    const body = request.body && typeof request.body === 'object' && !Array.isArray(request.body) ? request.body : {};
    switch (name) {
      case 'listUsers': {
        const users = await listAllEntities('User', { sort: '-created_date', user: request.authUser });
        return { data: { users } };
      }
      case 'saveTask':
        return { data: await saveTask(body, request) };
      case 'updateUser':
        return { data: await updateUser(body, request) };
      case 'inviteTeamMember':
        return { data: await inviteTeamMember(body, request) };
      case 'notifyMeetingAttendees':
        return { data: await notifyMeetingAttendees(body, request) };
      case 'backupData':
        return { data: await backupData(request) };
      case 'logTaskTime':
        return { data: await logTaskTime(body, request) };
      case 'importMarkdown':
        return { data: await importMarkdown(body, request) };
      default:
        throw notFound(`Function not found: ${name}`, 'FUNCTION_NOT_FOUND');
    }
  });
}

async function saveTask(body, request) {
  const action = body.action || 'update';
  if (action === 'create') {
    if (request.authUser.role !== 'admin') throw forbidden('Only administrators can create tasks', 'PERMISSION_DENIED');
    const payload = parseEntityPayload('Task', body.data || {});
    const task = await withTransaction((client) => createEntity('Task', payload, { user: request.authUser, client }));
    return { task };
  }
  if (action !== 'update') throw badRequest('action must be create or update', 'INVALID_ACTION');
  if (!body.id) throw badRequest('id is required', 'VALIDATION_ERROR');
  const parsed = parseEntityPayload('Task', body.patch || {}, { partial: true });
  const task = await getRawEntity('Task', body.id);
  if (!task) throw notFound('Task not found', 'NOT_FOUND');
  if (!canUpdate('Task', request.authUser, task, parsed)) throw forbidden('Permission denied', 'PERMISSION_DENIED');
  // Preserve the audited effective saveTask behavior: assigned members may
  // change workflow fields even though the declarative legacy rules are admin-only.
  const allowed = request.authUser.role === 'admin' ? parsed : allowedTaskPatch(request.authUser, parsed);
  if (!Object.keys(allowed).length) throw forbidden('You may only change status, completed_date, attachments, or dependencies', 'PERMISSION_DENIED');
  const normalized = normalizeTaskCompletion(task, allowed);
  const updated = await withTransaction(async (client) => {
    await client.query('SELECT id FROM tasks WHERE id = $1 FOR UPDATE', [task.id]);
    await assertTaskDependenciesComplete(task.id, normalized, client);
    return updateTask(body.id, normalized, client);
  });
  return { task: updated };
}

export async function assertTaskDependenciesComplete(taskId, patch, client = null) {
  if (patch.status !== 'DONE') return;
  const database = client || getPool();
  const dependencies = Array.isArray(patch.dependencies)
    ? patch.dependencies
    : (await database.query('SELECT dependencies FROM tasks WHERE id = $1', [taskId])).rows[0]?.dependencies || [];
  const result = await database.query("SELECT id FROM tasks WHERE id = ANY($1::text[]) AND status <> 'DONE'", [dependencies]);
  if (result.rows.length) {
    throw badRequest('Complete the task dependencies before marking this task done', 'TASK_DEPENDENCIES_PENDING');
  }
}

async function updateTask(id, patch, client = null) {
  return updateEntity('Task', id, patch, { client });
}

async function updateUser(body, request) {
  const schema = z.object({ userId: z.string().min(1).max(128), data: z.record(z.string(), z.unknown()) }).strict();
  const input = schema.parse(body);
  const actor = await freshUser(request.authUser.id);
  if (!actor) throw unauthorizedUser();
  const isAdmin = actor.role === 'admin';
  if (input.userId !== actor.id && !isAdmin) throw forbidden('Permission denied', 'PERMISSION_DENIED');
  const target = await freshUser(input.userId);
  if (!target) throw notFound('User not found', 'NOT_FOUND');

  // The profile fields are validated with the same contract used by the
  // generic entity route, so an invalid value fails with a field-level error
  // instead of a generic database error.
  const allowed = {};
  for (const field of ['initials', 'color', 'role_title', 'cells', 'photo_url']) {
    if (!Object.hasOwn(input.data, field)) continue;
    const parsed = parseEntityPayload('User', { [field]: input.data[field] }, { partial: true });
    const value = parsed[field];
    if (value === undefined) continue;
    // `cells` is NOT NULL in the database, so clearing it means an empty list.
    allowed[field] = value === null && field === 'cells' ? [] : value;
  }
  if (isAdmin && Object.hasOwn(input.data, 'role')) {
    allowed.role = input.data.role;
  }
  if (!Object.keys(allowed).length) return { user: safeUser(target) };

  const updated = await withTransaction(async (client) => {
    if (allowed.role === 'user') {
      await assertAnotherActiveAdmin(client, target.id);
    }
    const values = [target.id];
    const assignments = [];
    for (const [field, value] of Object.entries(allowed)) {
      values.push(value);
      assignments.push(`"${field}" = $${values.length}`);
    }
    const result = await client.query(
      `UPDATE users SET ${assignments.join(', ')}, updated_date = now()
        WHERE id = $1 RETURNING *`,
      values,
    );
    if (Object.hasOwn(allowed, 'photo_url')) {
      if (allowed.photo_url) {
        await linkFilesToEntity(client, {
          entityType: 'User',
          entityId: target.id,
          urls: [allowed.photo_url],
        });
      } else {
        // Clearing the photo releases the previously linked file.
        await client.query(
          `UPDATE files SET entity_type = NULL, entity_id = NULL
            WHERE entity_type = 'User' AND entity_id = $1`,
          [target.id],
        );
      }
    }
    return result.rows[0];
  });
  return { user: safeUser(updated) };
}

function unauthorizedUser() {
  return forbidden('Authenticated user no longer exists', 'USER_NOT_FOUND');
}

async function inviteTeamMember(body, request) {
  const schema = z.object({
    email: z.string().email().max(320),
    role: z.enum(['admin', 'user']).optional(),
    initials: z.string().max(10).optional(),
    color: z.string().max(50).optional(),
    role_title: z.string().max(300).optional(),
    cells: z.array(z.string().max(100)).max(100).optional(),
  }).strict();
  const input = schema.parse(body);
  const actor = await freshUser(request.authUser.id);
  if (!actor || actor.role !== 'admin') throw forbidden('Only administrators can invite team members', 'PERMISSION_DENIED');
  const email = input.email.trim().toLowerCase();

  return withTransaction(async (client) => {
    const existing = await client.query('SELECT * FROM users WHERE lower(email) = lower($1) LIMIT 1', [email]);
    let user = existing.rows[0];
    const profile = {
      initials: input.initials || email.slice(0, 2).toUpperCase(),
      color: input.color || '#4A7BC7',
      role_title: input.role_title || '',
      cells: input.cells || [],
      role: input.role || 'user',
    };
    if (!user) {
      const created = await client.query(
        `INSERT INTO users (id, email, full_name, role, initials, color, role_title, cells, email_verified, created_by_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, false, $9) RETURNING *`,
        [
          randomUUID(),
          email,
          email.split('@')[0],
          profile.role,
          profile.initials,
          profile.color,
          profile.role_title,
          profile.cells,
          actor.id,
        ],
      );
      user = created.rows[0];
    } else {
      if (input.role === 'user') await assertAnotherActiveAdmin(client, user.id);
      const updated = await client.query(
        `UPDATE users SET initials = $2, color = $3, role_title = $4, cells = $5, role = COALESCE($6, role), updated_date = now()
          WHERE id = $1 RETURNING *`,
        [user.id, profile.initials, profile.color, profile.role_title, profile.cells, input.role ?? null],
      );
      user = updated.rows[0];
    }

    const token = randomToken(32);
    await createAuthToken({
      userId: user.id,
      purpose: 'invitation',
      token,
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
      client,
    });
    const inviteLink = `${config.APP_ORIGIN.replace(/\/$/, '')}/register?invitation_token=${encodeURIComponent(token)}`;
    await queueEmail({
      to: email,
      subject: `${config.APP_NAME}: convite para a equipe`,
      html: `<p>Você recebeu um convite para participar do ${escapeHtml(config.APP_NAME)}.</p><p><a href="${escapeHtml(inviteLink)}">Criar minha conta</a></p><p>O convite expira em sete dias.</p>`,
      text: `Crie sua conta: ${inviteLink}`,
      template: 'invitation',
    }, { client });
    return { success: true, queued: true, sent: 0, user: safeUser(user) };
  });
}

async function notifyMeetingAttendees(body, request, {
  database = getPool(),
  queue = queueEmail,
} = {}) {
  const schema = z.object({
    meeting_id: z.string().trim().min(1).max(128),
  }).strict();
  const input = schema.parse(body);
  const actorId = String(request.authUser?.id || '');
  const actor = actorId ? await freshUser(actorId, database) : null;
  if (!actor) throw forbidden('Authenticated user no longer exists', 'USER_NOT_FOUND');

  const meetingResult = await database.query('SELECT * FROM meetings WHERE id = $1', [input.meeting_id]);
  const meeting = meetingResult.rows[0];
  if (!meeting) throw notFound('Meeting not found', 'NOT_FOUND');

  const creatorId = meeting.created_by_id || meeting.created_by?.id || null;
  if (actor.role !== 'admin' && creatorId !== actor.id) {
    throw forbidden('Only the meeting creator or an administrator can notify attendees', 'PERMISSION_DENIED');
  }

  const attendeeIds = [...new Set(
    (Array.isArray(meeting.attendees) ? meeting.attendees : [])
      .filter((id) => typeof id === 'string' && id),
  )];
  if (!attendeeIds.length) {
    return { success: true, meeting_id: input.meeting_id, queued: 0, sent: 0 };
  }

  const recipients = await database.query(
    'SELECT id, email, full_name FROM users WHERE id = ANY($1::text[]) ORDER BY id',
    [attendeeIds],
  );
  const typeLabels = {
    reuniao: 'Reunião',
    cerimonia: 'Cerimônia',
    teste: 'Teste',
    entrega: 'Entrega',
    campo: 'Campo',
    outro: 'Evento',
  };
  const typeLabel = typeLabels[meeting.type] || 'Evento';
  const title = String(meeting.title || '');
  const startValue = String(meeting.start_datetime || '');
  const startDate = new Date(startValue);
  const dateText = Number.isNaN(startDate.getTime())
    ? escapeHtml(startValue)
    : startDate.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'long' });
  const timeText = Number.isNaN(startDate.getTime())
    ? ''
    : startDate.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', timeStyle: 'short' });
  const organizer = [
    meeting.created_by_name,
    meeting.created_by?.full_name,
    meeting.created_by?.email,
  ].find((value) => typeof value === 'string' && value.trim()) || 'Organizador';
  const location = String(meeting.location || '');
  const description = String(meeting.description || '');
  const subject = `${typeLabel}: ${title}`;
  const html = `<div><h2>${escapeHtml(title)}</h2><p>${escapeHtml(organizer)} convidou você para um evento no ${escapeHtml(config.APP_NAME)}.</p><p><strong>Tipo:</strong> ${escapeHtml(typeLabel)}</p><p><strong>Data:</strong> ${dateText}</p><p><strong>Horário:</strong> ${escapeHtml(timeText)}</p>${location ? `<p><strong>Local:</strong> ${escapeHtml(location)}</p>` : ''}${description ? `<div>${escapeHtml(description).replaceAll('\n', '<br>')}</div>` : ''}</div>`;
  let queued = 0;
  for (const user of recipients.rows) {
    if (!user.email) continue;
    await queue(
      { to: user.email, subject, html, text: `${subject}\n${dateText} ${timeText}`, template: 'meeting_invite' },
      { client: database },
    );
    queued += 1;
  }
  return { success: true, meeting_id: input.meeting_id, queued, sent: 0 };
}

async function backupData(request, {
  database = getPool(),
  list = listEntities,
  count = countEntities,
  transaction = null,
} = {}) {
  const actor = await freshUser(request.authUser.id, database);
  if (!actor || actor.role !== 'admin') throw forbidden('Only administrators can export backups', 'PERMISSION_DENIED');

  const runTransaction = transaction || ((work) => withTransaction(
    (client) => work(client),
    // Counts and all pages must describe the same database snapshot.
    { isolation: 'REPEATABLE READ READ ONLY' },
  ));

  return runTransaction(async (client) => {
    const data = {};
    const counts = {};
    const entityReports = {};
    for (const entity of BACKUP_ENTITIES) {
      const expected = Number(await count(entity.name, { client }));
      const rows = [];
      let offset = 0;
      while (true) {
        const page = await list(entity.name, {
          filter: {},
          sort: '-created_date',
          limit: BACKUP_PAGE_SIZE,
          offset,
          user: actor,
          client,
        });
        if (!Array.isArray(page)) {
          const error = new Error(`Backup listing returned an invalid page for ${entity.name}`);
          error.code = 'BACKUP_LISTING_INVALID';
          throw error;
        }
        rows.push(...page);
        if (page.length < BACKUP_PAGE_SIZE) break;
        offset += page.length;
      }
      const exported = rows.length;
      data[entity.key] = rows;
      counts[entity.key] = expected;
      entityReports[entity.key] = { expected, exported, complete: expected === exported };
    }

    const complete = Object.values(entityReports).every((report) => report.complete);
    if (!complete) {
      const error = new Error('Backup completeness verification failed');
      error.code = 'BACKUP_INCOMPLETE';
      error.details = entityReports;
      throw error;
    }
    const totalExpected = Object.values(entityReports).reduce((sum, report) => sum + report.expected, 0);
    const totalExported = Object.values(entityReports).reduce((sum, report) => sum + report.exported, 0);
    return {
      exported_at: new Date().toISOString(),
      app: config.APP_NAME,
      counts,
      completeness: {
        complete: true,
        total_expected: totalExpected,
        total_exported: totalExported,
        entities: entityReports,
      },
      // Password hashes and encrypted phone numbers are never exported. A
      // restore therefore requires a password reset for every account.
      omitted_fields: ['users.password_hash', 'users.phone_encrypted'],
      restore_requirements: [
        'Every restored account must complete a password reset before signing in.',
        'At least one restored account must keep the administrator role.',
      ],
      data,
    };
  });
}

async function logTaskTime(body, request, { transaction = withTransaction } = {}) {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body : {};
  const action = input.action || 'log';
  if (action === 'delete') {
    if (!input.entry_id) throw badRequest('entry_id is required', 'VALIDATION_ERROR');
    return transaction(async (client) => {
      // Lock the entry before its task. All time-entry mutation paths use this
      // order, which prevents a delete/update race from changing task_id
      // between authorization and deletion.
      const entryResult = await client.query(
        'SELECT * FROM time_entries WHERE id = $1 FOR UPDATE',
        [input.entry_id],
      );
      const entry = entryResult.rows[0];
      if (!entry) throw notFound('Time entry not found', 'NOT_FOUND');
      if (request.authUser.role !== 'admin' && entry.user_id !== request.authUser.id) {
        throw forbidden('You may only delete your own time entries', 'PERMISSION_DENIED');
      }

      const taskResult = await client.query(
        'SELECT * FROM tasks WHERE id = $1 FOR UPDATE',
        [entry.task_id],
      );
      const task = taskResult.rows[0];
      await client.query('DELETE FROM time_entries WHERE id = $1', [entry.id]);

      const hours = task ? await taskHoursSnapshot(client, task.id) : { total: 0, legacy: 0 };
      if (task) {
        await client.query(
          `INSERT INTO task_activities
             (id, task_id, task_title, user_id, user_name, action, details, created_by_id)
           VALUES ($1, $2, $3, $4, $5, 'updated', $6, $4)`,
          [
            randomUUID(),
            task.id,
            task.title || '',
            request.authUser.id,
            request.authUser.full_name || request.authUser.email,
            `Removeu ${roundHours(entry.hours)}h (total: ${hours.total}h; base legada: ${hours.legacy}h)`,
          ],
        );
      }
      return {
        success: true,
        real_hours: hours.total,
        legacy_real_hours: hours.legacy,
      };
    });
  }

  if (action !== 'log') throw badRequest('action must be log or delete', 'INVALID_ACTION');
  if (!input.task_id) throw badRequest('task_id is required', 'VALIDATION_ERROR');
  const hours = Number(input.hours);
  if (!Number.isFinite(hours) || hours <= 0) throw badRequest('Hours must be greater than zero', 'INVALID_HOURS');
  if (hours > 24) throw badRequest('The maximum per time entry is 24 hours', 'INVALID_HOURS');
  const note = String(input.note || '').slice(0, 500);
  const entryDate = input.entry_date || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) {
    throw badRequest('entry_date must use YYYY-MM-DD', 'VALIDATION_ERROR');
  }

  return transaction(async (client) => {
    // The task lock serializes concurrent additions/deletions. The database
    // trigger then recomputes the total as legacy baseline + committed entries.
    const taskResult = await client.query(
      'SELECT * FROM tasks WHERE id = $1 FOR UPDATE',
      [input.task_id],
    );
    const task = taskResult.rows[0];
    if (!task) throw notFound('Task not found', 'NOT_FOUND');

    const entryResult = await client.query(
      `INSERT INTO time_entries
         (id, task_id, task_title, user_id, user_name, hours, entry_date, note, created_by_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $4)
       RETURNING *`,
      [
        randomUUID(),
        task.id,
        task.title || '',
        request.authUser.id,
        request.authUser.full_name || request.authUser.email,
        roundHours(hours),
        entryDate,
        note,
      ],
    );
    const totals = await taskHoursSnapshot(client, task.id);
    await client.query(
      `INSERT INTO task_activities
         (id, task_id, task_title, user_id, user_name, action, details, created_by_id)
       VALUES ($1, $2, $3, $4, $5, 'updated', $6, $4)`,
      [
        randomUUID(),
        task.id,
        task.title || '',
        request.authUser.id,
        request.authUser.full_name || request.authUser.email,
        `Registrou ${roundHours(hours)}h (total: ${totals.total}h; base legada: ${totals.legacy}h)`,
      ],
    );
    return {
      success: true,
      entry: entryResult.rows[0],
      real_hours: totals.total,
      legacy_real_hours: totals.legacy,
    };
  });
}

const markdownTaskSchema = z.object({
  title: z.string().min(1).max(500),
  assignee: z.string().max(300).optional(),
  priority: z.enum(['alta', 'media', 'baixa']).optional(),
  complexity: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(5), z.literal(8), z.literal(13)]).optional(),
  estimated_hours: z.number().finite().min(0).optional(),
  due_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
  type: z.enum(['planejada', 'nao_planejada']).optional(),
  description: z.string().max(50_000).optional(),
}).strict();

const markdownSchema = z.object({
  sprints: z.array(z.object({
    name: z.string().min(1).max(300),
    start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
    end_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().or(z.literal('')),
    goal: z.string().max(50_000).optional(),
    tasks: z.array(markdownTaskSchema),
  }).strict()),
}).strict();

async function importMarkdown(body, request) {
  const actor = await freshUser(request.authUser.id);
  if (!actor || actor.role !== 'admin') throw forbidden('Only administrators can import Markdown', 'PERMISSION_DENIED');
  const schema = z.object({
    markdown: z.string().min(1).max(1_000_000),
    project_id: z.string().min(1).max(128),
  }).strict();
  const input = schema.parse(body);
  if (!config.LLM_BASE_URL) {
    throw unavailable('Markdown import is unavailable because LLM_BASE_URL is not configured', 'LLM_UNAVAILABLE');
  }
  const responseJsonSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['sprints'],
    properties: {
      sprints: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['name', 'tasks'],
          properties: {
            name: { type: 'string' },
            start_date: { type: 'string' },
            end_date: { type: 'string' },
            goal: { type: 'string' },
            tasks: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['title'],
                properties: {
                  title: { type: 'string' },
                  assignee: { type: 'string' },
                  priority: { type: 'string', enum: ['alta', 'media', 'baixa'] },
                  complexity: { type: 'number', enum: [1, 2, 3, 5, 8, 13] },
                  estimated_hours: { type: 'number' },
                  due_date: { type: 'string' },
                  type: { type: 'string', enum: ['planejada', 'nao_planejada'] },
                  description: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
  };
  const endpoint = `${config.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`;
  const llmResponse = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(config.LLM_API_KEY ? { authorization: `Bearer ${config.LLM_API_KEY}` } : {}),
    },
    body: JSON.stringify({
      model: config.LLM_MODEL,
      messages: [
        {
          role: 'system',
          content: 'Extract sprints and tasks. Return only JSON matching the supplied schema. Use exact assignee names from the document.',
        },
        { role: 'user', content: input.markdown },
      ],
      response_format: { type: 'json_object' },
      response_json_schema: responseJsonSchema,
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!llmResponse.ok) throw unavailable(`LLM endpoint returned HTTP ${llmResponse.status}`, 'LLM_REQUEST_FAILED');
  const envelope = await llmResponse.json();
  const content = envelope?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw badRequest('LLM response did not contain JSON', 'LLM_INVALID_RESPONSE');
  let raw;
  try {
    raw = JSON.parse(content);
  } catch {
    throw badRequest('LLM response was not valid JSON', 'LLM_INVALID_RESPONSE');
  }
  const parsed = markdownSchema.parse(raw);

  return withTransaction(async (client) => {
    const [sprintsResult, usersResult] = await Promise.all([
      client.query('SELECT * FROM sprints WHERE project_id = $1', [input.project_id]),
      client.query('SELECT id, full_name, email FROM users'),
    ]);
    const memberNames = usersResult.rows.map((user) => ({
      id: user.id,
      name: String(user.full_name || user.email || '').toLowerCase().trim(),
    }));
    const created = { sprints: 0, tasks: 0, unmatchedAssignees: [] };
    for (const parsedSprint of parsed.sprints) {
      let sprint = sprintsResult.rows.find((item) => item.name === parsedSprint.name && item.project_id === input.project_id);
      if (!sprint) {
        sprint = await createEntity('Sprint', {
          name: parsedSprint.name,
          project_id: input.project_id,
          start_date: parsedSprint.start_date || '',
          end_date: parsedSprint.end_date || '',
          goal: parsedSprint.goal || '',
          status: 'planejamento',
        }, { user: actor, client });
        created.sprints += 1;
      }
      for (const task of parsedSprint.tasks) {
        const owner = memberNames.find((member) => member.name === String(task.assignee || '').toLowerCase().trim());
        if (task.assignee && !owner) created.unmatchedAssignees.push(task.assignee);
        await createEntity('Task', {
          title: task.title,
          description: task.description || '',
          project: input.project_id,
          sprint_id: sprint.id,
          owner_id: owner?.id || null,
          owners: owner ? [owner.id] : [],
          status: 'BACKLOG',
          type: task.type || 'planejada',
          priority: task.priority || 'media',
          complexity: task.complexity || 1,
          estimated_hours: task.estimated_hours || 0,
          real_hours: 0,
          due_date: task.due_date || '',
          start_date: '',
          has_impediment: false,
          has_rework: false,
          dod_met: false,
          approved: false,
        }, { user: actor, client });
        created.tasks += 1;
      }
    }
    return { success: true, ...created };
  });
}

export { backupData, importMarkdown, logTaskTime, notifyMeetingAttendees, saveTask, updateUser };
