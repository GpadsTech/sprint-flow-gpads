export const STATUS_COLUMNS = ['BACKLOG', 'TODO', 'DOING', 'VALIDACAO', 'DONE', 'IMPEDIMENTO'];
export const STATUS_LABELS = {
  BACKLOG: 'Backlog', TODO: 'A fazer', DOING: 'Em andamento', VALIDACAO: 'Validação', DONE: 'Concluído', IMPEDIMENTO: 'Bloqueado',
};
export const STATUS_COLORS = {
  BACKLOG: 'bg-slate-400', TODO: 'bg-blue-500', DOING: 'bg-amber-500', VALIDACAO: 'bg-violet-500', DONE: 'bg-emerald-500', IMPEDIMENTO: 'bg-red-500',
};
export const PRIORITY_LABELS = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
export const PRIORITY_COLORS = { alta: 'bg-red-100 text-red-700', media: 'bg-amber-100 text-amber-700', baixa: 'bg-emerald-100 text-emerald-700' };
export const TYPE_LABELS = { planejada: 'Planejada', nao_planejada: 'Não planejada' };
export const CELL_OPTIONS = [
  { value: 'gestao', label: 'Gestão' }, { value: 'ia_ambiental', label: 'IA Ambiental' },
  { value: 'hardware', label: 'Hardware' }, { value: 'pd', label: 'P&D' },
  { value: 'aplicacoes_plataforma', label: 'Aplicações e Plataforma' }, { value: 'engenharia_dados', label: 'Engenharia de Dados' },
];
export const CELL_LABELS = Object.fromEntries(CELL_OPTIONS.map((item) => [item.value, item.label]));

export const BACKLOG_TYPE_OPTIONS = [{ value: 'historia', label: 'História' }, { value: 'epico', label: 'Épico' }];
export const BACKLOG_PRIORITY_OPTIONS = [
  { value: 'muito_alta', label: 'Muito alta' }, { value: 'alta', label: 'Alta' },
  { value: 'media', label: 'Média' }, { value: 'baixa', label: 'Baixa' },
];
export const BACKLOG_STATUS_OPTIONS = [
  { value: 'backlog', label: 'Backlog' }, { value: 'a_fazer', label: 'A fazer' },
  { value: 'em_analise', label: 'Em análise' }, { value: 'concluido', label: 'Concluído' },
];
export const BACKLOG_PRIORITY_LABELS = Object.fromEntries(BACKLOG_PRIORITY_OPTIONS.map((item) => [item.value, item.label]));
export const BACKLOG_PRIORITY_COLORS = {
  muito_alta: 'bg-red-100 text-red-700', alta: 'bg-orange-100 text-orange-700', media: 'bg-amber-100 text-amber-700', baixa: 'bg-emerald-100 text-emerald-700',
};
export const BACKLOG_PRIORITY_ORDER = { muito_alta: 0, alta: 1, media: 2, baixa: 3 };
export const BACKLOG_STATUS_LABELS = Object.fromEntries(BACKLOG_STATUS_OPTIONS.map((item) => [item.value, item.label]));
export const BACKLOG_STATUS_COLORS = {
  backlog: 'bg-slate-100 text-slate-700', a_fazer: 'bg-blue-100 text-blue-700', em_analise: 'bg-violet-100 text-violet-700', concluido: 'bg-emerald-100 text-emerald-700',
};
export const BACKLOG_TYPE_COLORS = { historia: 'bg-blue-100 text-blue-700', epico: 'bg-purple-100 text-purple-700' };

const round = (value, digits = 2) => Number(Number(value || 0).toFixed(digits));
const clamp = (value, min = 0, max = 100) => Math.min(max, Math.max(min, value));
export const getOwnerIds = (task) => Array.isArray(task?.owners) && task.owners.length ? task.owners : (task?.owner_id ? [task.owner_id] : []);

export function computeSprintMetrics(tasks = []) {
  const completedTasks = tasks.filter((task) => task.status === 'DONE').length;
  return {
    totalTasks: tasks.length,
    completedTasks,
    completionRate: tasks.length ? completedTasks / tasks.length : 0,
    plannedTasks: tasks.filter((task) => task.type !== 'nao_planejada').length,
    totalEstimated: round(tasks.reduce((sum, task) => sum + Number(task.estimated_hours || 0), 0)),
    totalReal: round(tasks.reduce((sum, task) => sum + Number(task.real_hours || 0), 0)),
    unplannedHours: round(tasks.filter((task) => task.type === 'nao_planejada').reduce((sum, task) => sum + Number(task.real_hours || task.estimated_hours || 0), 0)),
    blockedHours: round(tasks.reduce((sum, task) => sum + Number(task.blocked_hours || 0), 0)),
    reworkHours: round(tasks.reduce((sum, task) => sum + Number(task.rework_hours || 0), 0)),
  };
}

export function computeMemberMetrics(tasks = []) {
  const metrics = computeSprintMetrics(tasks);
  const completed = tasks.filter((task) => task.status === 'DONE');
  const adherenceValues = completed.map((task) => {
    const estimated = Number(task.estimated_hours || 0);
    const actual = Number(task.real_hours || 0);
    if (!estimated || !actual) return 1;
    return Math.min(estimated, actual) / Math.max(estimated, actual);
  });
  const avgAdherence = adherenceValues.length ? adherenceValues.reduce((sum, value) => sum + value, 0) / adherenceValues.length : 0;
  const qualityRate = completed.length ? completed.filter((task) => task.dod_met && task.approved && !task.has_rework).length / completed.length : 0;
  const baseScore = (metrics.completionRate * 40) + (avgAdherence * 30) + (qualityRate * 30);
  const unplannedImpact = metrics.totalReal ? Math.round((metrics.unplannedHours / metrics.totalReal) * 20) : 0;
  const idisWithoutUnplanned = Math.round(clamp(baseScore));
  return {
    ...metrics,
    totalTasks: tasks.length,
    deliveryRate: metrics.completionRate,
    avgAdherence,
    qualityRate,
    unplannedImpact,
    idisWithoutUnplanned,
    idis: Math.round(clamp(idisWithoutUnplanned - unplannedImpact)),
  };
}

export function computeBurndown(tasks = [], sprint) {
  if (!sprint?.start_date || !sprint?.end_date) return [];
  const start = new Date(`${sprint.start_date}T12:00:00`);
  const end = new Date(`${sprint.end_date}T12:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) return [];
  const total = tasks.reduce((sum, task) => sum + Number(task.estimated_hours || 0), 0);
  const days = Math.round((end - start) / 86400000) + 1;
  return Array.from({ length: days }, (_, index) => {
    const date = new Date(start);
    date.setDate(start.getDate() + index);
    const key = date.toISOString().slice(0, 10);
    const completed = tasks.filter((task) => task.completed_date && task.completed_date <= key)
      .reduce((sum, task) => sum + Number(task.estimated_hours || 0), 0);
    return { day: date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }), ideal: round(total * (1 - index / Math.max(days - 1, 1))), real: round(Math.max(0, total - completed)) };
  });
}

export function idisColor(value) {
  if (value >= 90) return { bg: 'bg-emerald-500', text: 'text-emerald-700' };
  if (value >= 75) return { bg: 'bg-blue-500', text: 'text-blue-700' };
  if (value >= 60) return { bg: 'bg-amber-500', text: 'text-amber-700' };
  return { bg: 'bg-red-500', text: 'text-red-700' };
}

export function deviationLabel(estimated, actual) {
  const difference = Number(actual || 0) - Number(estimated || 0);
  if (Math.abs(difference) < 0.01) return 'No prazo';
  return difference > 0 ? `${round(difference)}h acima` : `${round(Math.abs(difference))}h abaixo`;
}
