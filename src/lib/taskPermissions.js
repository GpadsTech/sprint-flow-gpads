// Espelha a autorização efetiva do runtime independente para a UI.
// Membros atribuídos podem alterar os campos de fluxo da tarefa; a
// exclusão continua restrita ao creator da tarefa ou a administradores.
export function isTaskMember(task, user) {
  if (!task || !user?.id) return false;
  if (task.owner_id === user.id) return true;
  return Array.isArray(task.owners) && task.owners.includes(user.id);
}

export function canManageTask(task, user) {
  if (!task?.id || !user) return false;
  if (user.role === 'admin') return true;
  return isTaskMember(task, user);
}

export function canDeleteTask(task, user) {
  if (!task?.id || !user) return false;
  if (user.role === 'admin') return true;
  return Boolean(task.created_by_id && task.created_by_id === user.id);
}
