function todayInAppTimezone() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export function normalizeTaskCompletion(current, patch, today = todayInAppTimezone()) {
  if (!patch || !Object.hasOwn(patch, 'status')) return patch;
  const normalized = { ...patch };
  const status = normalized.status;

  if (status !== 'DONE') {
    normalized.completed_date = '';
    return normalized;
  }

  if (!normalized.completed_date && current?.status === 'DONE' && current?.completed_date) {
    normalized.completed_date = current.completed_date;
  } else if (!normalized.completed_date) {
    normalized.completed_date = today;
  }

  return normalized;
}
