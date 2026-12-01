export function pendingTaskDependencies(task, allTasks = []) {
  const dependencyIds = Array.isArray(task?.dependencies) ? task.dependencies : [];
  return dependencyIds
    .map((id) => allTasks.find((candidate) => candidate?.id === id))
    .filter((dependency) => dependency && dependency.status !== 'DONE');
}
