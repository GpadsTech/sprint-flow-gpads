import { randomUUID } from 'node:crypto';
import { getPool, withTransaction } from '../db/pool.js';
import { badRequest, conflict } from '../lib/errors.js';
import { getEntityDefinition, safeUser } from './definitions.js';
import { entityFileUrls, linkFilesToEntity, removedEntityFileUrls } from '../services/file-links.js';

const PARENT_REFERENCES = {
  Project: { field: 'project_id', tables: ['sprints', 'notes', 'backlog_items', 'meetings'] },
  Sprint: { field: 'sprint_id', tables: ['tasks'] },
};

async function lockReferencedParent(database, field, id) {
  // Pair this lock with the parent delete so the reference survives until commit.
  const table = field === 'project_id' ? 'projects' : 'sprints';
  const result = await database.query(`SELECT id FROM ${table} WHERE id = $1 FOR KEY SHARE`, [id]);
  if (!result.rows.length) throw badRequest('A referenced record does not exist', 'INVALID_REFERENCE');
}

const ARRAY_FIELDS = new Set(['members', 'owners', 'dependencies', 'cells']);
const NUMBER_FIELDS = new Set([
  'complexity',
  'estimated_hours',
  'real_hours',
  'blocked_hours',
  'rework_hours',
  'estimate',
  'hours',
]);
const RELATION_FIELDS = new Set([
  'project_id',
  'sprint_id',
  'task_id',
  'parent_id',
  'owner_id',
  'author_id',
  'user_id',
]);
const FILTER_FIELDS = new Set([
  'id',
  'created_date',
  'updated_date',
  'created_by_id',
]);
const SORT_FIELDS = new Set([
  'id',
  'created_date',
  'updated_date',
  'name',
  'title',
  'start_date',
  'end_date',
  'start_datetime',
  'entry_date',
  'status',
  'priority',
  'due_date',
]);

function dbColumn(entityName, field) {
  if (entityName === 'User' && field === 'is_verified') return 'email_verified';
  return field;
}

function normalizeValue(field, value) {
  if (value === undefined) return undefined;
  if (RELATION_FIELDS.has(field) && value === '') return null;
  if (field === 'attachments' && value === null) return [];
  if (field === 'members' && value === null) return [];
  if (field === 'owners' && value === null) return [];
  if (field === 'dependencies' && value === null) return [];
  if (field === 'cells' && value === null) return [];
  return value;
}

function serializeRow(entityName, row) {
  if (!row) return null;
  const output = { ...row };
  for (const field of NUMBER_FIELDS) {
    if (output[field] !== null && output[field] !== undefined) output[field] = Number(output[field]);
  }
  if (entityName === 'Task') {
    // The baseline is an internal database invariant, not an editable entity
    // field. Keeping it out of entity payloads also avoids sending it back
    // through strict Task save payloads.
    delete output.legacy_real_hours;
    delete output.legacy_hours_initialized_at;
  }
  if (entityName === 'User') return safeUser(output);
  return output;
}

async function syncEntityFileLinks(entityName, payload, entityId, database) {
  const urls = entityFileUrls(entityName, payload);
  if (!urls.length) return 0;
  return linkFilesToEntity(database, { entityType: entityName, entityId, urls });
}

function assertDefinition(entityName) {
  const definition = getEntityDefinition(entityName);
  if (!definition) {
    const error = new Error(`Unsupported entity: ${entityName}`);
    error.statusCode = 404;
    error.code = 'ENTITY_NOT_ALLOWED';
    throw error;
  }
  return definition;
}

function buildWhere(entityName, filter, user, values) {
  const definition = assertDefinition(entityName);
  const clauses = [];
  const entries = Object.entries(filter || {});
  for (const [field, rawExpected] of entries) {
    if (!Object.hasOwn(definition.fields, field) && !FILTER_FIELDS.has(field)) {
      const error = new Error(`Unsupported filter field: ${field}`);
      error.statusCode = 400;
      error.code = 'INVALID_FILTER';
      throw error;
    }
    const column = dbColumn(entityName, field);
    if (rawExpected && typeof rawExpected === 'object' && !Array.isArray(rawExpected)) {
      const operators = Object.keys(rawExpected);
      if (operators.some((operator) => !['$in', '$ne'].includes(operator))) {
        const error = new Error(`Unsupported filter operator for ${field}`);
        error.statusCode = 400;
        error.code = 'INVALID_FILTER';
        throw error;
      }
      if (Object.hasOwn(rawExpected, '$in')) {
        const list = rawExpected.$in;
        if (!Array.isArray(list)) {
          const error = new Error(`$in for ${field} must be an array`);
          error.statusCode = 400;
          error.code = 'INVALID_FILTER';
          throw error;
        }
        if (list.length === 0) {
          clauses.push('FALSE');
          continue;
        }
        values.push(list);
        if (ARRAY_FIELDS.has(field)) clauses.push(`"${column}" && $${values.length}`);
        else clauses.push(`"${column}" = ANY($${values.length})`);
      }
      if (Object.hasOwn(rawExpected, '$ne')) {
        values.push(rawExpected.$ne);
        if (ARRAY_FIELDS.has(field)) clauses.push(`NOT ("${column}" @> ARRAY[$${values.length}]::text[])`);
        else clauses.push(`"${column}" IS DISTINCT FROM $${values.length}`);
      }
      continue;
    }
    if (rawExpected === null) {
      clauses.push(`"${column}" IS NULL`);
      continue;
    }
    values.push(rawExpected);
    if (ARRAY_FIELDS.has(field)) clauses.push(`"${column}" @> ARRAY[$${values.length}]::text[]`);
    else clauses.push(`"${column}" = $${values.length}`);
  }

  if (entityName === 'Project' && user?.role !== 'admin') {
    values.push(user.id);
    clauses.push(`("created_by_id" = $${values.length} OR $${values.length} = ANY("members"))`);
  }
  if (entityName === 'TimeEntry' && user?.role !== 'admin') {
    values.push(user.id);
    clauses.push(`"user_id" = $${values.length}`);
  }
  return clauses;
}

export async function listEntities(entityName, {
  filter = {},
  sort = '-created_date',
  limit = 500,
  offset = 0,
  user,
  client = null,
} = {}) {
  const definition = assertDefinition(entityName);
  const database = client || (await import('../db/pool.js')).getPool();
  const values = [];
  const clauses = buildWhere(entityName, filter, user, values);
  let sortField = String(sort || '-created_date').replace(/^-/, '');
  if (!SORT_FIELDS.has(sortField)) sortField = 'created_date';
  const direction = String(sort || '').startsWith('-') ? 'DESC' : 'ASC';
  const safeLimit = Math.max(1, Math.min(5000, Number(limit) || 500));
  const parsedOffset = Number(offset);
  const safeOffset = Number.isFinite(parsedOffset) ? Math.max(0, Math.floor(parsedOffset)) : 0;
  values.push(safeLimit);
  const limitParameter = values.length;
  values.push(safeOffset);
  const offsetParameter = values.length;
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const query = `SELECT * FROM "${definition.table}" ${where} ORDER BY "${dbColumn(entityName, sortField)}" ${direction} NULLS LAST, "id" ASC LIMIT $${limitParameter} OFFSET $${offsetParameter}`;
  const result = await database.query(query, values);
  return result.rows.map((row) => serializeRow(entityName, row));
}

export async function listAllEntities(entityName, {
  filter = {},
  sort = '-created_date',
  user,
  client = null,
  pageSize = 1000,
  maxRows = 100000,
} = {}) {
  const safePageSize = Math.max(1, Math.min(5000, Number(pageSize) || 1000));
  const safeMaxRows = Math.max(safePageSize, Math.min(250000, Number(maxRows) || 100000));
  const rows = [];
  let offset = 0;

  while (true) {
    const page = await listEntities(entityName, {
      filter,
      sort,
      limit: safePageSize,
      offset,
      user,
      client,
    });
    if (rows.length + page.length > safeMaxRows) {
      const error = new Error(`Entity result limit exceeded for ${entityName}`);
      error.statusCode = 413;
      error.code = 'ENTITY_RESULT_LIMIT';
      throw error;
    }
    rows.push(...page);
    offset += page.length;
    if (page.length < safePageSize) return rows;
  }
}

export async function getEntity(entityName, id, { user = null, client = null } = {}) {
  const definition = assertDefinition(entityName);
  const database = client || (await import('../db/pool.js')).getPool();
  const result = await database.query(`SELECT * FROM "${definition.table}" WHERE id = $1`, [id]);
  const row = result.rows[0];
  if (!row) return null;
  const serialized = serializeRow(entityName, row);
  if (entityName === 'Project' && user?.role !== 'admin') {
    const members = Array.isArray(row.members) ? row.members : [];
    if (row.created_by_id !== user.id && !members.includes(user.id)) return null;
  }
  if (entityName === 'TimeEntry' && user?.role !== 'admin' && row.user_id !== user.id) return null;
  return serialized;
}

export async function getRawEntity(entityName, id, { client = null } = {}) {
  const definition = assertDefinition(entityName);
  const database = client || (await import('../db/pool.js')).getPool();
  const result = await database.query(`SELECT * FROM "${definition.table}" WHERE id = $1`, [id]);
  return result.rows[0] || null;
}

export async function createEntity(entityName, payload, { user, client = null, id = randomUUID(), createdDate = null } = {}) {
  const definition = assertDefinition(entityName);
  const fields = Object.keys(payload).filter((field) => Object.hasOwn(definition.fields, field));
  const parentField = fields.find((field) => (field === 'project_id' || field === 'sprint_id') && payload[field]);
  if (parentField && !client) {
    return withTransaction((transaction) => createEntity(entityName, payload, { user, client: transaction, id, createdDate }));
  }
  const database = client || getPool();
  if (parentField) await lockReferencedParent(database, parentField, payload[parentField]);
  const columns = ['id', ...fields.map((field) => dbColumn(entityName, field)), 'created_by_id', 'created_by'];
  const values = [id];
  const placeholders = ['$1'];
  for (const field of fields) {
    values.push(normalizeValue(field, payload[field]));
    placeholders.push(`$${values.length}`);
  }
  values.push(user?.id || null);
  placeholders.push(`$${values.length}`);
  values.push(user ? { id: user.id, email: user.email, full_name: user.full_name } : null);
  placeholders.push(`$${values.length}`);
  if (createdDate) {
    columns.push('created_date');
    values.push(createdDate);
    placeholders.push(`$${values.length}`);
  }
  const query = `INSERT INTO "${definition.table}" (${columns.map((column) => `"${column}"`).join(', ')}) VALUES (${placeholders.join(', ')}) RETURNING *`;
  const result = await database.query(query, values);
  await syncEntityFileLinks(entityName, payload, id, database);
  return serializeRow(entityName, result.rows[0]);
}

export async function updateEntity(entityName, id, payload, { client = null } = {}) {
  const definition = assertDefinition(entityName);
  const fields = Object.keys(payload).filter((field) => Object.hasOwn(definition.fields, field));
  if (!fields.length) return getEntity(entityName, id, { client });
  const parentField = fields.find((field) => (field === 'project_id' || field === 'sprint_id') && payload[field]);
  if (parentField && !client) {
    return withTransaction((transaction) => updateEntity(entityName, id, payload, { client: transaction }));
  }
  const database = client || getPool();
  const lock = parentField ? ' FOR NO KEY UPDATE' : '';
  const current = (await database.query(`SELECT * FROM "${definition.table}" WHERE id = $1${lock}`, [id])).rows[0];
  if (!current) return null;
  // Legacy imports can contain unresolved references. Validate only new links.
  if (parentField && payload[parentField] !== current[parentField]) {
    await lockReferencedParent(database, parentField, payload[parentField]);
  }
  const values = [];
  const assignments = fields.map((field) => {
    values.push(normalizeValue(field, payload[field]));
    return `"${dbColumn(entityName, field)}" = $${values.length}`;
  });
  values.push(id);
  const query = `UPDATE "${definition.table}" SET ${assignments.join(', ')}, "updated_date" = now() WHERE id = $${values.length} RETURNING *`;
  const result = await database.query(query, values);
  await syncEntityFileLinks(entityName, payload, id, database);
  const removedUrls = removedEntityFileUrls(entityName, current, payload);
  const removedFileIds = removedUrls.map((url) => url.match(/^\/api\/files\/([^/]+)$/)?.[1]).filter(Boolean);
  if (removedFileIds.length) {
    await database.query(
      `UPDATE files SET entity_type = NULL, entity_id = NULL
        WHERE id = ANY($1::text[]) AND entity_type = $2 AND entity_id = $3`,
      [removedFileIds, entityName, id],
    );
  }
  return result.rows[0] ? serializeRow(entityName, result.rows[0]) : null;
}

export async function deleteEntity(entityName, id, { client = null } = {}) {
  const definition = assertDefinition(entityName);
  const references = Object.hasOwn(PARENT_REFERENCES, entityName) ? PARENT_REFERENCES[entityName] : null;
  if (references && !client) {
    return withTransaction((transaction) => deleteEntity(entityName, id, { client: transaction }));
  }
  const database = client || getPool();
  if (references) {
    const parent = await database.query(`SELECT id FROM "${definition.table}" WHERE id = $1 FOR UPDATE`, [id]);
    if (!parent.rows.length) return null;
    const children = references.tables.map((table) => `EXISTS (SELECT 1 FROM ${table} WHERE ${references.field} = $1)`);
    const result = await database.query(`SELECT ${children.join(' OR ')} AS has_children`, [id]);
    if (result.rows[0].has_children) {
      throw conflict('Move or remove linked records before deleting this record', 'ENTITY_HAS_DEPENDENTS');
    }
  }
  const result = await database.query(`DELETE FROM "${definition.table}" WHERE id = $1 RETURNING id`, [id]);
  return result.rows[0] || null;
}

export async function bulkCreateEntities(entityName, items, { user, client = null } = {}) {
  const output = [];
  for (const item of items) output.push(await createEntity(entityName, item, { user, client }));
  return output;
}

export async function countEntities(entityName, { client = null } = {}) {
  const definition = assertDefinition(entityName);
  const database = client || (await import('../db/pool.js')).getPool();
  const result = await database.query(`SELECT count(*)::integer AS count FROM "${definition.table}"`);
  return result.rows[0].count;
}

export function serializeEntityRow(entityName, row) {
  return serializeRow(entityName, row);
}
