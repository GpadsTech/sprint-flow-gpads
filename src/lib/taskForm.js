const EMPTY_TASK_FORM = Object.freeze({
  title: '', description: '', project: '', sprint_id: '', owner_id: '', owners: [],
  status: 'BACKLOG', type: 'planejada', priority: 'media', complexity: 1, cell: '',
  estimated_hours: 0, real_hours: 0, due_date: '',
  completed_date: '', has_impediment: false, blocked_hours: 0, impediment_desc: '',
  has_rework: false, rework_hours: 0, dod_met: false, approved: false,
  deviation_reason: '', observations: '', dependencies: []
});

function emptyTaskForm(defaultSprintId, sprints) {
  return {
    ...EMPTY_TASK_FORM,
    owners: [],
    dependencies: [],
    sprint_id: defaultSprintId || (sprints[0]?.id || ''),
  };
}

export function createTaskForm({ task = null, defaultSprintId = '', sprints = [] } = {}) {
  if (!task) return emptyTaskForm(defaultSprintId, sprints);
  const owners = Array.isArray(task.owners) && task.owners.length > 0
    ? task.owners : (task.owner_id ? [task.owner_id] : []);
  return {
    ...emptyTaskForm(defaultSprintId, sprints),
    ...task,
    owners,
    dependencies: Array.isArray(task.dependencies) ? task.dependencies : [],
  };
}
