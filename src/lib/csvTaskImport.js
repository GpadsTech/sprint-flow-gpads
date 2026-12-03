function normalizeCsvDate(value) {
  if (!value) return '';
  let date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    const match = String(value).match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{2,4})/);
    if (match) {
      let [, day, month, year] = match;
      if (year.length === 2) year = `20${year}`;
      date = new Date(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`);
    }
  }
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

function isCsvTrue(value) {
  const normalized = String(value || '').toLowerCase().trim();
  return ['true', 'sim', 'yes', '1', '100%', 'concluído', 'concluido', 'done', 'completo', 'x', 'v', 'completo '].includes(normalized);
}

function mapCsvPriority(value) {
  const normalized = String(value || '').toLowerCase().trim();
  if (['alta', 'high', 'urgente', 'crítica', 'critica', 'p0', 'p1'].some((candidate) => normalized.includes(candidate))) return 'alta';
  if (['baixa', 'low', 'p3'].some((candidate) => normalized.includes(candidate))) return 'baixa';
  return 'media';
}

// Constrói o payload estrito da API a partir das linhas e do mapeamento do
// CSV. A descrição permanece um campo independente de observações.
export function buildCsvTaskPayloads({
  rows = [],
  mapping = {},
  members = [],
  sprintId = '',
} = {}) {
  const memberByName = {};
  for (const member of members) {
    const displayName = String(member?.full_name || member?.email || '').trim().toLowerCase();
    if (displayName) memberByName[displayName] = member.id;
  }

  const indexes = Object.fromEntries(
    Object.entries(mapping)
      .filter(([, value]) => value != null && value !== '')
      .map(([key, value]) => [key, Number(value)]),
  );

  return rows.map((row) => {
    const get = (key) => (indexes[key] != null ? String(row[indexes[key]] || '').trim() : '');
    const title = get('title');
    if (!title) return null;

    const assigneeName = get('assignee');
    const ownerId = memberByName[assigneeName.toLowerCase().trim()] || '';
    const completed = isCsvTrue(get('completed'));
    return {
      title,
      description: get('description') || '',
      observations: get('observations') || '',
      project: get('project') || '',
      sprint_id: sprintId,
      owner_id: ownerId,
      status: completed ? 'DONE' : 'TODO',
      type: 'planejada',
      priority: mapCsvPriority(get('priority')),
      complexity: 1,
      estimated_hours: 0,
      real_hours: 0,
      due_date: normalizeCsvDate(get('due_date')),
      start_date: normalizeCsvDate(get('start_date')),
      completed_date: completed ? (normalizeCsvDate(get('due_date')) || new Date().toISOString().slice(0, 10)) : '',
      has_impediment: false,
      has_rework: false,
      dod_met: completed,
      approved: false,
    };
  }).filter(Boolean);
}
