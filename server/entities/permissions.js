const ADMIN_ONLY_ENTITIES = new Set(['Project', 'Sprint', 'BacklogItem']);
const AUTHOR_ENTITIES = new Set(['Note', 'Comment']);

// The legacy Task schema declared admin-only updates, but the effective
// behavior audited in the deployed app let an assigned task member change
// workflow-only fields. The independent API preserves that effective behavior.
// Do not narrow it to the declarative rules without a product decision.
const TASK_MEMBER_MUTABLE_FIELDS = new Set([
  'status',
  'completed_date',
  'attachments',
  'dependencies',
]);

function isAdmin(user) {
  return user?.role === 'admin';
}

function taskMember(record, user) {
  if (!record || !user) return false;
  const owners = Array.isArray(record.owners) ? record.owners : [];
  return record.owner_id === user.id || owners.includes(user.id);
}

export function canRead(entityName, user, record = null) {
  if (!user) return false;
  if (isAdmin(user)) return true;
  if (entityName === 'Project') {
    if (!record) return true;
    const members = Array.isArray(record.members) ? record.members : [];
    return record.created_by_id === user.id || members.includes(user.id);
  }
  if (entityName === 'TimeEntry') {
    if (!record) return true;
    return record.user_id === user.id;
  }
  return true;
}

export function canCreate(entityName, user, payload = {}) {
  if (!user) return false;
  if (ADMIN_ONLY_ENTITIES.has(entityName)) return isAdmin(user);
  if (entityName === 'Task') return isAdmin(user);
  if (entityName === 'TaskActivity') return payload.user_id === user.id;
  if (entityName === 'TimeEntry') return payload.user_id === user.id;
  if (entityName === 'User') return isAdmin(user);
  return true;
}

export function canUpdate(entityName, user, record, payload = {}) {
  if (!user || !record) return false;
  if (isAdmin(user)) return true;
  if (entityName === 'Task') {
    if (!taskMember(record, user)) return false;
    return Object.keys(payload).every((field) => TASK_MEMBER_MUTABLE_FIELDS.has(field));
  }
  if (AUTHOR_ENTITIES.has(entityName)) {
    return record.author_id === user.id || record.created_by_id === user.id;
  }
  if (entityName === 'Meeting') return record.created_by_id === user.id;
  if (entityName === 'TimeEntry') return record.user_id === user.id;
  if (entityName === 'User') return record.id === user.id;
  return false;
}

export function canDelete(entityName, user, record) {
  if (!user || !record) return false;
  if (isAdmin(user)) return true;
  if (entityName === 'Task') return record.created_by_id === user.id;
  if (AUTHOR_ENTITIES.has(entityName)) return record.author_id === user.id || record.created_by_id === user.id;
  if (entityName === 'Meeting') return record.created_by_id === user.id;
  if (entityName === 'TimeEntry') return record.user_id === user.id;
  return false;
}

export function allowedTaskPatch(user, patch) {
  if (isAdmin(user)) return { ...patch };
  return Object.fromEntries(
    Object.entries(patch).filter(([field]) => TASK_MEMBER_MUTABLE_FIELDS.has(field)),
  );
}

// Bulk creation is reserved for administrators. The only consumer is the
// administrative import, and an unrestricted endpoint would let any
// authenticated account fill the database with thousands of rows at once.
export function canBulkCreate(_entityName, user) {
  return isAdmin(user);
}

export function taskMemberForTest(record, user) {
  return taskMember(record, user);
}
