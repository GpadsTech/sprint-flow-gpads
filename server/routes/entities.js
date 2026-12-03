import { z } from 'zod';
import config from '../config.js';
import { withTransaction } from '../db/pool.js';
import { getEntityDefinition, parseEntityPayload } from '../entities/definitions.js';
import { normalizeTaskCompletion } from '../entities/task-completion.js';
import { assertTaskDependenciesComplete } from './functions.js';
import { allowedTaskPatch, canBulkCreate, canCreate, canDelete, canRead, canUpdate } from '../entities/permissions.js';
import {
  bulkCreateEntities,
  createEntity,
  deleteEntity,
  getEntity,
  getRawEntity,
  listEntities,
  updateEntity,
} from '../entities/repository.js';
import { badRequest, forbidden, notFound } from '../lib/errors.js';
import { ENTITY_BULK_LIMIT } from '../lib/entity-limits.js';
import { assertAnotherActiveAdmin } from '../services/admin-guard.js';
import { enforceRateLimit } from '../services/rate-limit.js';
import { authenticate } from './auth.js';

const listQuerySchema = z.object({
  sort: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(5000).optional(),
  offset: z.coerce.number().int().min(0).optional(),
}).passthrough();

const filterBodySchema = z.object({
  filter: z.record(z.string(), z.unknown()).optional(),
  sort: z.string().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(5000).optional(),
  offset: z.coerce.number().int().min(0).optional(),
}).strict();

function entityName(request) {
  const name = String(request.params.entity || '');
  if (!getEntityDefinition(name)) throw notFound('Entity is not allowed', 'ENTITY_NOT_ALLOWED');
  return name;
}

function deriveCreateFields(name, payload, user) {
  const output = { ...payload };
  if (name === 'TaskActivity' || name === 'TimeEntry') {
    if (payload.user_id && payload.user_id !== user.id) {
      throw forbidden('user_id must match the authenticated user', 'USER_ID_MISMATCH');
    }
    output.user_id = user.id;
    output.user_name = user.full_name || user.email;
  }
  if (name === 'Note' || name === 'Comment') {
    if (payload.author_id && payload.author_id !== user.id) {
      throw forbidden('author_id must match the authenticated user', 'AUTHOR_ID_MISMATCH');
    }
    output.author_id = user.id;
    output.author_name = user.full_name || user.email;
  }
  if (name === 'Meeting') output.created_by_name = user.full_name || user.email;
  if (name === 'User') {
    output.email_verified = false;
    output.is_verified = false;
    output.disabled = Boolean(output.disabled);
  }
  return output;
}

function sanitizeUpdateFields(name, payload, user, isAdmin) {
  const output = { ...payload };
  if (name === 'TaskActivity' || name === 'TimeEntry') {
    delete output.user_id;
    delete output.user_name;
  }
  if (name === 'Note' || name === 'Comment') {
    delete output.author_id;
    delete output.author_name;
  }
  if (name === 'Meeting') delete output.created_by_name;
  if (name === 'User') {
    if (!isAdmin) {
      for (const field of ['role', 'email', 'disabled', 'disabled_reason', 'is_verified', 'force_password_reset']) {
        delete output[field];
      }
    } else {
      delete output.email_verified;
      delete output.is_verified;
      delete output.force_password_reset;
    }
  }
  return output;
}

async function lockTaskRows(client, taskIds) {
  const ids = [...new Set(taskIds.filter(Boolean).map((id) => String(id)))];
  if (!ids.length) return;
  await client.query(
    'SELECT id FROM tasks WHERE id = ANY($1::text[]) ORDER BY id COLLATE "C" FOR UPDATE',
    [ids],
  );
}

async function recalculateTaskHours(client, taskId) {
  if (!taskId) return null;
  const result = await client.query(
    'SELECT refresh_task_real_hours($1) AS total',
    [taskId],
  );
  return Number(result.rows[0]?.total || 0);
}

export default async function entityRoutes(fastify) {
  fastify.get('/api/entities/:entity/list', { preHandler: authenticate }, async (request) => {
    const name = entityName(request);
    const query = listQuerySchema.parse(request.query || {});
    return listEntities(name, {
      filter: {},
      sort: query.sort || '-created_date',
      limit: query.limit || 500,
      offset: query.offset || 0,
      user: request.authUser,
    });
  });

  fastify.post('/api/entities/:entity/filter', { preHandler: authenticate }, async (request) => {
    const name = entityName(request);
    const body = filterBodySchema.parse(request.body || {});
    return listEntities(name, {
      filter: body.filter || {},
      sort: body.sort || '-created_date',
      limit: body.limit || 500,
      offset: body.offset || 0,
      user: request.authUser,
    });
  });

  fastify.post('/api/entities/:entity/bulk', { preHandler: authenticate }, async (request) => {
    const name = entityName(request);
    // Bulk creation is only used by administrative imports. Any authenticated
    // account could otherwise fill the database with thousands of rows at once.
    if (!canBulkCreate(name, request.authUser)) {
      throw forbidden('Only administrators can create records in bulk', 'PERMISSION_DENIED');
    }
    if (name === 'User') {
      throw badRequest(
        'Users are created through the team invitation flow, not the generic entity route',
        'USER_CREATION_NOT_SUPPORTED',
      );
    }
    await enforceRateLimit(request, {
      action: 'entities.bulk',
      identity: request.authUser.id,
      maxAttempts: config.rateLimits.entityBulk.maxAttempts,
      ipMaxAttempts: config.rateLimits.entityBulk.ipMaxAttempts,
    });
    const rawItems = Array.isArray(request.body) ? request.body : request.body?.items;
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw badRequest('A non-empty items array is required', 'INVALID_BULK_ITEMS');
    }
    if (rawItems.length > ENTITY_BULK_LIMIT) {
      throw badRequest(`Bulk requests are limited to ${ENTITY_BULK_LIMIT} items`, 'BULK_LIMIT');
    }
    const items = rawItems.map((item) => deriveCreateFields(name, parseEntityPayload(name, item), request.authUser));
    for (const item of items) {
      if (!canCreate(name, request.authUser, item)) throw forbidden('Permission denied', 'PERMISSION_DENIED');
    }
    return withTransaction(async (client) => {
      if (name === 'TimeEntry') {
        // Acquire task locks in a stable order before inserting any entry.
        // This keeps concurrent bulk requests from deadlocking on task rows.
        await lockTaskRows(client, items.map((item) => item.task_id));
      }
      const created = await bulkCreateEntities(name, items, { user: request.authUser, client });
      if (name === 'TimeEntry') {
        for (const taskId of new Set(created.map((entry) => entry.task_id).filter(Boolean))) {
          await recalculateTaskHours(client, taskId);
        }
      }
      return created;
    });
  });

  fastify.get('/api/entities/:entity/:id', { preHandler: authenticate }, async (request) => {
    const name = entityName(request);
    const record = await getEntity(name, request.params.id, { user: request.authUser });
    if (!record || !canRead(name, request.authUser, record)) throw notFound(`${name} not found`, 'NOT_FOUND');
    return record;
  });

  fastify.post('/api/entities/:entity', { preHandler: authenticate }, async (request) => {
    const name = entityName(request);
    if (name === 'User') {
      // Accounts created without an invitation token could never sign in.
      throw badRequest(
        'Users are created through the team invitation flow, not the generic entity route',
        'USER_CREATION_NOT_SUPPORTED',
      );
    }
    const payload = parseEntityPayload(name, request.body || {});
    const derived = deriveCreateFields(name, payload, request.authUser);
    if (!canCreate(name, request.authUser, derived)) throw forbidden('Permission denied', 'PERMISSION_DENIED');
    if (name === 'User' && !derived.email) throw badRequest('email is required', 'VALIDATION_ERROR');
    if (name === 'TimeEntry') {
      return withTransaction(async (client) => {
        await lockTaskRows(client, [derived.task_id]);
        const entry = await createEntity(name, derived, { user: request.authUser, client });
        await recalculateTaskHours(client, entry.task_id);
        return entry;
      });
    }
    return createEntity(name, derived, { user: request.authUser });
  });

  fastify.patch('/api/entities/:entity/:id', { preHandler: authenticate }, async (request) => {
    const name = entityName(request);
    const parsed = parseEntityPayload(name, request.body || {}, { partial: true });
    const isAdmin = request.authUser.role === 'admin';

    if (name === 'TimeEntry') {
      return withTransaction(async (client) => {
        // The entry lock is acquired before task locks, matching logTaskTime
        // and preventing task_id changes between authorization and update.
        const currentResult = await client.query(
          'SELECT * FROM time_entries WHERE id = $1 FOR UPDATE',
          [request.params.id],
        );
        const current = currentResult.rows[0];
        if (!current) throw notFound(`${name} not found`, 'NOT_FOUND');
        if (!canUpdate(name, request.authUser, current, parsed)) {
          throw forbidden('Permission denied', 'PERMISSION_DENIED');
        }
        const allowed = sanitizeUpdateFields(name, parsed, request.authUser, isAdmin);
        await lockTaskRows(client, [current.task_id, allowed.task_id]);
        const updated = await updateEntity(name, request.params.id, allowed, { client });
        await recalculateTaskHours(client, current.task_id);
        if (updated?.task_id && updated.task_id !== current.task_id) {
          await recalculateTaskHours(client, updated.task_id);
        }
        return updated;
      });
    }

    const raw = await getRawEntity(name, request.params.id);
    if (!raw) throw notFound(`${name} not found`, 'NOT_FOUND');
    if (!canUpdate(name, request.authUser, raw, parsed)) throw forbidden('Permission denied', 'PERMISSION_DENIED');
    let allowed = parsed;
    if (name === 'Task' && !isAdmin) {
      allowed = allowedTaskPatch(request.authUser, parsed);
      if (!Object.keys(allowed).length) throw forbidden('You may only change status, completed_date, attachments, or dependencies', 'PERMISSION_DENIED');
    }
    allowed = sanitizeUpdateFields(name, allowed, request.authUser, isAdmin);
    if (name === 'Task') {
      return withTransaction(async (client) => {
        await lockTaskRows(client, [request.params.id]);
        const current = await getRawEntity(name, request.params.id, { client });
        if (!current) throw notFound(`${name} not found`, 'NOT_FOUND');
        const normalized = normalizeTaskCompletion(current, allowed);
        await assertTaskDependenciesComplete(request.params.id, normalized, client);
        return updateEntity(name, request.params.id, normalized, { client });
      });
    }
    if (name === 'User') {
      return withTransaction(async (client) => {
        if (allowed.role === 'user' || allowed.disabled === true) {
          await assertAnotherActiveAdmin(client, request.params.id);
        }
        return updateEntity(name, request.params.id, allowed, { client });
      });
    }
    return updateEntity(name, request.params.id, allowed);
  });

  fastify.delete('/api/entities/:entity/:id', { preHandler: authenticate }, async (request) => {
    const name = entityName(request);
    if (name === 'TimeEntry') {
      return withTransaction(async (client) => {
        const currentResult = await client.query(
          'SELECT * FROM time_entries WHERE id = $1 FOR UPDATE',
          [request.params.id],
        );
        const current = currentResult.rows[0];
        if (!current) throw notFound(`${name} not found`, 'NOT_FOUND');
        if (!canDelete(name, request.authUser, current)) {
          throw forbidden('Permission denied', 'PERMISSION_DENIED');
        }
        await lockTaskRows(client, [current.task_id]);
        const deleted = await deleteEntity(name, request.params.id, { client });
        await recalculateTaskHours(client, current.task_id);
        return deleted || { id: request.params.id };
      });
    }

    const raw = await getRawEntity(name, request.params.id);
    if (!raw) throw notFound(`${name} not found`, 'NOT_FOUND');
    if (!canDelete(name, request.authUser, raw)) throw forbidden('Permission denied', 'PERMISSION_DENIED');
    if (name === 'User') {
      return withTransaction(async (client) => {
        await assertAnotherActiveAdmin(client, request.params.id);
        const deleted = await deleteEntity(name, request.params.id, { client });
        return deleted || { id: request.params.id };
      });
    }
    const deleted = await deleteEntity(name, request.params.id);
    return deleted || { id: request.params.id };
  });
}
