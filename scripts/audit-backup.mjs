import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const root = path.resolve(import.meta.dirname, '..');
const sourcePath = path.resolve(root, process.argv[2] || 'data/backup-sprintflow-2026-11-17.json');
const backup = JSON.parse(fs.readFileSync(sourcePath, 'utf8'));
const data = backup.data || {};

const expectedCollections = [
  'projects',
  'sprints',
  'tasks',
  'notes',
  'comments',
  'backlogItems',
  'meetings',
  'taskActivities',
  'timeEntries',
  'users',
];

const expectedCollectionLabels = {
  projects: 'Project',
  sprints: 'Sprint',
  tasks: 'Task',
  notes: 'Note',
  comments: 'Comment',
  backlogItems: 'BacklogItem',
  meetings: 'Meeting',
  taskActivities: 'TaskActivity',
  timeEntries: 'TimeEntry',
  users: 'User',
};

const ids = Object.fromEntries(Object.entries(data).map(([collection, rows]) => [
  collection,
  new Set((Array.isArray(rows) ? rows : []).map((row) => row?.id).filter(Boolean)),
]));

const rowsFor = (collection) => (Array.isArray(data[collection]) ? data[collection] : []);
const listFor = (value) => (Array.isArray(value) ? value : []);
const projectNames = new Set(rowsFor('projects').map((project) => project?.name).filter(Boolean));
const unresolved = [];
function check(reference, expectedCollection, context, { allowName = false } = {}) {
  if (!reference) return;
  const knownIds = ids[expectedCollection] || new Set();
  const isKnown = knownIds.has(reference) || (allowName && expectedCollection === 'projects' && projectNames.has(reference));
  if (!isKnown) {
    unresolved.push({ reference, expectedCollection, context });
  }
}

for (const project of rowsFor('projects')) {
  for (const member of listFor(project?.members)) check(member, 'users', `project:${project.id}:members`);
  check(project.created_by_id, 'users', `project:${project.id}:created_by_id`);
}

for (const sprint of rowsFor('sprints')) {
  check(sprint.project_id, 'projects', `sprint:${sprint.id}:project_id`);
  check(sprint.created_by_id, 'users', `sprint:${sprint.id}:created_by_id`);
}

for (const task of rowsFor('tasks')) {
  check(task.sprint_id, 'sprints', `task:${task.id}:sprint_id`);
  check(task.owner_id, 'users', `task:${task.id}:owner_id`);
  for (const owner of task.owners || []) check(owner, 'users', `task:${task.id}:owners`);
  for (const dependency of task.dependencies || []) check(dependency, 'tasks', `task:${task.id}:dependencies`);
  check(task.created_by_id, 'users', `task:${task.id}:created_by_id`);
}

for (const note of rowsFor('notes')) {
  check(note.project_id, 'projects', `note:${note.id}:project_id`);
  check(note.author_id, 'users', `note:${note.id}:author_id`);
  check(note.created_by_id, 'users', `note:${note.id}:created_by_id`);
}

for (const comment of rowsFor('comments')) {
  check(comment.task_id, 'tasks', `comment:${comment.id}:task_id`);
  check(comment.author_id, 'users', `comment:${comment.id}:author_id`);
  check(comment.created_by_id, 'users', `comment:${comment.id}:created_by_id`);
}

for (const item of rowsFor('backlogItems')) {
  check(item.project_id, 'projects', `backlogItem:${item.id}:project_id`);
  check(item.parent_id, 'backlogItems', `backlogItem:${item.id}:parent_id`);
  check(item.created_by_id, 'users', `backlogItem:${item.id}:created_by_id`);
}

for (const meeting of rowsFor('meetings')) {
  check(meeting.project_id, 'projects', `meeting:${meeting.id}:project_id`);
  for (const attendee of meeting.attendees || []) check(attendee, 'users', `meeting:${meeting.id}:attendees`);
  check(meeting.created_by_id, 'users', `meeting:${meeting.id}:created_by_id`);
}

for (const activity of rowsFor('taskActivities')) {
  check(activity.task_id, 'tasks', `taskActivity:${activity.id}:task_id`);
  check(activity.user_id, 'users', `taskActivity:${activity.id}:user_id`);
  check(activity.created_by_id, 'users', `taskActivity:${activity.id}:created_by_id`);
}

for (const entry of rowsFor('timeEntries')) {
  check(entry.task_id, 'tasks', `timeEntry:${entry.id}:task_id`);
  check(entry.user_id, 'users', `timeEntry:${entry.id}:user_id`);
  check(entry.created_by_id, 'users', `timeEntry:${entry.id}:created_by_id`);
}

const unresolvedByReference = new Map();
for (const item of unresolved) {
  const key = `${item.expectedCollection}:${item.reference}`;
  const entry = unresolvedByReference.get(key) || { ...item, occurrences: 0, contexts: [] };
  entry.occurrences += 1;
  entry.contexts.push(item.context);
  unresolvedByReference.set(key, entry);
}

const missingCollections = expectedCollections.filter((collection) => !Object.hasOwn(data, collection));
const invalidCollections = expectedCollections.filter((collection) => (
  Object.hasOwn(data, collection) && !Array.isArray(data[collection])
));
const actualCounts = Object.fromEntries(expectedCollections.map((collection) => [
  collection,
  Array.isArray(data[collection]) ? data[collection].length : null,
]));
const declaredCounts = backup.counts && typeof backup.counts === 'object' && !Array.isArray(backup.counts)
  ? backup.counts
  : {};
const missingDeclaredCounts = expectedCollections.filter((collection) => !Object.hasOwn(declaredCounts, collection));
const declaredCountMismatches = Object.entries(declaredCounts)
  .filter(([collection, count]) => actualCounts[collection] !== count)
  .map(([collection, count]) => ({ collection, declared: count, actual: actualCounts[collection] }));

const unresolvedReferences = [...unresolvedByReference.values()].map((item) => ({
  reference: item.reference,
  expectedCollection: expectedCollectionLabels[item.expectedCollection] || item.expectedCollection,
  occurrences: item.occurrences,
  contexts: item.contexts,
}));

const fileBuffer = fs.readFileSync(sourcePath);
const report = {
  source: path.relative(root, sourcePath),
  bytes: fileBuffer.length,
  sha256: createHash('sha256').update(fileBuffer).digest('hex'),
  exported_at: backup.exported_at || null,
  app: backup.app || null,
  actualCounts,
  missingCollections,
  invalidCollections,
  missingDeclaredCounts,
  declaredCountMismatches,
  unresolvedReferences,
};

console.log(JSON.stringify(report, null, 2));
if (
  missingCollections.length
  || invalidCollections.length
  || missingDeclaredCounts.length
  || declaredCountMismatches.length
  || unresolvedReferences.length
) {
  process.exitCode = 2;
}
