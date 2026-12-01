function roundHours(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

// Usuários comuns recebem somente os próprios apontamentos. Portanto, o total
// global da tarefa não pode ser interpretado como horas legadas para esse
// usuário: outras entradas de teammates fariam parte desse saldo.
export function summarizeTaskTime({ taskTotal = 0, entries = [], includeLegacy = false } = {}) {
  const logged = roundHours(entries.reduce((sum, entry) => sum + (Number(entry?.hours) || 0), 0));
  const legacy = includeLegacy
    ? roundHours((Number(taskTotal) || 0) - logged)
    : 0;
  return { logged, legacy };
}
