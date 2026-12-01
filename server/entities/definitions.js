import { z } from 'zod';
import { badRequest } from '../lib/errors.js';

const shortText = z.union([z.string().max(500), z.null()]).optional();
const longText = z.union([z.string().max(50_000), z.null()]).optional();
const numberValue = z.union([z.number().finite(), z.null()]).optional();
const booleanValue = z.union([z.boolean(), z.null()]).optional();
const idValue = z.union([z.string().max(128), z.null()]).optional();
const stringList = z.union([z.array(z.string().max(128)).max(500), z.null()]).optional();

const entity = (fields, required = []) => ({ fields, required });

export const ENTITY_DEFINITIONS = Object.freeze({
  Project: entity({
    name: z.union([z.string().min(1).max(300), z.null()]),
    description: shortText,
    color: shortText,
    start_date: shortText,
    end_date: shortText,
    members: stringList,
    is_sample: booleanValue,
  }, ['name']),
  Sprint: entity({
    name: z.union([z.string().min(1).max(300), z.null()]),
    project_id: idValue,
    start_date: shortText,
    end_date: shortText,
    goal: longText,
    status: z.enum(['planejamento', 'ativa', 'encerrada']).nullable().optional(),
    is_sample: booleanValue,
  }, ['name']),
  Task: entity({
    sprint_id: idValue,
    title: z.union([z.string().min(1).max(500), z.null()]),
    description: longText,
    project: shortText,
    cell: z.union([z.enum(['gestao', 'ia_ambiental', 'hardware', 'pd', 'aplicacoes_plataforma', 'engenharia_dados']), z.literal('')]).nullable().optional(),
    owner_id: idValue,
    owners: stringList,
    status: z.enum(['BACKLOG', 'TODO', 'DOING', 'VALIDACAO', 'DONE', 'IMPEDIMENTO']).nullable().optional(),
    type: z.enum(['planejada', 'nao_planejada']).nullable().optional(),
    priority: z.enum(['alta', 'media', 'baixa']).nullable().optional(),
    complexity: z.union([z.number().finite().min(0), z.null()]).optional(),
    estimated_hours: numberValue,
    real_hours: numberValue,
    start_date: shortText,
    due_date: shortText,
    original_due_date: shortText,
    completed_date: shortText,
    has_impediment: booleanValue,
    blocked_hours: numberValue,
    impediment_desc: longText,
    has_rework: booleanValue,
    rework_hours: numberValue,
    dod_met: booleanValue,
    approved: booleanValue,
    deviation_reason: longText,
    observations: longText,
    dependencies: stringList,
    attachments: z.union([z.array(z.record(z.string(), z.unknown())).max(100), z.null()]).optional(),
    is_sample: booleanValue,
  }, ['title']),
  Note: entity({
    project_id: z.union([z.string().min(1).max(128), z.null()]),
    title: z.union([z.string().min(1).max(500), z.null()]),
    content: longText,
    author_id: idValue,
    author_name: shortText,
    is_sample: booleanValue,
  }, ['project_id', 'title']),
  Comment: entity({
    task_id: z.union([z.string().min(1).max(128), z.null()]),
    author_id: idValue,
    author_name: shortText,
    text: z.union([z.string().min(1).max(20_000), z.null()]),
    is_sample: booleanValue,
  }, ['task_id', 'text']),
  BacklogItem: entity({
    project_id: z.union([z.string().min(1).max(128), z.null()]),
    item_type: z.enum(['historia', 'epico']).nullable().optional(),
    title: z.union([z.string().min(1).max(500), z.null()]),
    user_story: longText,
    priority: z.enum(['muito_alta', 'alta', 'media', 'baixa']).nullable().optional(),
    estimate: numberValue,
    status: z.enum(['backlog', 'a_fazer', 'em_analise', 'concluido']).nullable().optional(),
    parent_id: idValue,
    notes: longText,
    is_sample: booleanValue,
  }, ['project_id', 'title']),
  Meeting: entity({
    title: z.union([z.string().min(1).max(500), z.null()]),
    description: longText,
    start_datetime: z.union([z.string().max(100), z.null()]),
    end_datetime: z.union([z.string().max(100), z.null()]),
    type: z.enum(['reuniao', 'cerimonia', 'teste', 'entrega', 'campo', 'outro']).nullable().optional(),
    project_id: idValue,
    location: shortText,
    attendees: stringList,
    created_by_name: shortText,
    is_sample: booleanValue,
  }, ['title', 'start_datetime']),
  TaskActivity: entity({
    task_id: z.union([z.string().min(1).max(128), z.null()]),
    task_title: shortText,
    user_id: idValue,
    user_name: shortText,
    action: z.enum(['moved', 'created', 'updated', 'commented', 'attached', 'dependency_added']).nullable().optional(),
    from_status: shortText,
    to_status: shortText,
    details: longText,
    is_sample: booleanValue,
  }, ['task_id', 'action']),
  TimeEntry: entity({
    task_id: z.union([z.string().min(1).max(128), z.null()]),
    task_title: shortText,
    user_id: idValue,
    user_name: shortText,
    hours: z.union([z.number().finite().min(0), z.null()]),
    entry_date: shortText,
    note: longText,
    is_sample: booleanValue,
  }, ['task_id', 'hours']),
  User: entity({
    email: z.union([z.string().email().max(320), z.null()]).optional(),
    full_name: shortText,
    role: z.enum(['admin', 'user']).nullable().optional(),
    initials: z.union([z.string().max(10), z.null()]).optional(),
    color: shortText,
    role_title: shortText,
    cells: stringList,
    photo_url: shortText,
    disabled: booleanValue,
    disabled_reason: shortText,
    is_verified: booleanValue,
    force_password_reset: booleanValue,
  }, ['role']),
});

export const ENTITY_NAMES = Object.freeze(Object.keys(ENTITY_DEFINITIONS));

export function getEntityDefinition(name) {
  if (!Object.hasOwn(ENTITY_DEFINITIONS, name)) return null;
  return { name, table: tableName(name), ...ENTITY_DEFINITIONS[name] };
}

function tableName(name) {
  return {
    Project: 'projects',
    Sprint: 'sprints',
    Task: 'tasks',
    Note: 'notes',
    Comment: 'comments',
    BacklogItem: 'backlog_items',
    Meeting: 'meetings',
    TaskActivity: 'task_activities',
    TimeEntry: 'time_entries',
    User: 'users',
  }[name];
}

export function parseEntityPayload(name, payload, { partial = false } = {}) {
  const definition = getEntityDefinition(name);
  if (!definition) throw new Error(`Unknown entity: ${name}`);
  const sanitized = { ...(payload ?? {}) };
  for (const field of ['id', 'created_date', 'updated_date', 'created_by_id', 'created_by']) delete sanitized[field];
  const schema = z.object(definition.fields).strict();
  const parsed = schema.parse(sanitized);
  if (!partial) {
    for (const field of definition.required) {
      if (parsed[field] === undefined || parsed[field] === null || parsed[field] === '') {
        throw badRequest(`${field} is required`, 'VALIDATION_ERROR');
      }
    }
  }
  return parsed;
}

export const SAFE_USER_FIELDS = Object.freeze([
  'id',
  'email',
  'full_name',
  'role',
  'initials',
  'color',
  'role_title',
  'cells',
  'photo_url',
  'disabled',
  'is_verified',
  'force_password_reset',
  'created_date',
  'updated_date',
]);

export function safeUser(user) {
  if (!user) return null;
  const output = {};
  for (const field of SAFE_USER_FIELDS) {
    if (field === 'is_verified') output[field] = Boolean(user.email_verified ?? user.is_verified);
    else if (Object.hasOwn(user, field)) output[field] = user[field];
  }
  return output;
}
