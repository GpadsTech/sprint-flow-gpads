// Fonte única de verdade para datas e horários do sistema.
// Todo horário é exibido e interpretado no fuso de Brasília (America/Sao_Paulo, UTC-03:00),
// independentemente do fuso do dispositivo do usuário ou do servidor que renderiza.
export const APP_TZ = 'America/Sao_Paulo';
const APP_OFFSET = '-03:00';

const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

const pad2 = (n) => String(n).padStart(2, '0');

function toDate(value) {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(value);
  return isNaN(d.getTime()) ? null : d;
}

// "2026-11-13T14:00" (hora de parede em Brasília) -> ISO UTC
export function fromDateTimeInput(value) {
  if (!value) return null;
  const base = value.length === 16 ? `${value}:00` : value;
  return new Date(`${base}${APP_OFFSET}`).toISOString();
}

// ISO UTC -> "2026-11-13T14:00" (hora de parede em Brasília), formato do input datetime-local
export function toDateTimeInput(value) {
  const d = toDate(value);
  if (!d) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(d).reduce((acc, p) => { acc[p.type] = p.value; return acc; }, {});
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

// Chave "YYYY-MM-DD" no fuso do sistema (para agrupar e comparar dias)
export function appDateKey(value) {
  const d = toDate(value);
  if (!d) return '';
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

export function todayInAppTz() {
  return appDateKey(new Date());
}

// Chave "YYYY-MM-DD" de uma data de calendário montada em horário local
export function localDateKey(date) {
  if (!(date instanceof Date) || isNaN(date.getTime())) return '';
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function formatTime(value) {
  const d = toDate(value);
  if (!d) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: APP_TZ, hour: '2-digit', minute: '2-digit',
  }).format(d);
}

export function formatWeekdayDate(value) {
  const d = toDate(value);
  if (!d) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: APP_TZ, weekday: 'short', day: '2-digit', month: '2-digit',
  }).format(d);
}

export function formatDateTimeLong(value) {
  const d = toDate(value);
  if (!d) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: APP_TZ, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric',
  }).format(d);
}

export function formatTimestamp(value) {
  const d = toDate(value);
  if (!d) return '';
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: APP_TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  }).format(d);
}

// Campos de data pura ("YYYY-MM-DD") não passam por conversão de fuso:
// são lidos como estão, evitando perder um dia.
export function formatDateOnly(value) {
  if (!value) return '';
  const key = String(value).slice(0, 10);
  const [y, m, d] = key.split('-');
  if (!y || !m || !d) return '';
  return `${d}/${m}/${y}`;
}

export function formatDayMonth(value) {
  if (!value) return '';
  const key = String(value).slice(0, 10);
  const [, m, d] = key.split('-');
  if (!m || !d) return '';
  return `${d}/${m}`;
}

// Rótulo curto de um dia de calendário (sem deslocar de fuso)
export function weekdayLabelFromKey(key) {
  if (!key) return '';
  const d = new Date(`${key}T12:00:00Z`);
  if (isNaN(d.getTime())) return '';
  return `${WEEKDAYS[d.getUTCDay()]}, ${pad2(d.getUTCDate())}`;
}

export { pad2, WEEKDAYS };