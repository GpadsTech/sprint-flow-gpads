export function relativeDate(date) {
  if (!date) return '';
  const now = new Date();
  const d = new Date(date);
  const diff = now - d;
  const min = Math.floor(diff / 60000);
  const hr = Math.floor(min / 60);
  const day = Math.floor(hr / 24);
  if (min < 1) return 'agora';
  if (min < 60) return `há ${min} min`;
  if (hr < 24) return `há ${hr}h`;
  if (day === 1) return 'ontem';
  if (day < 30) return `há ${day} dias`;
  const mon = Math.floor(day / 30);
  if (mon < 12) return `há ${mon} ${mon === 1 ? 'mês' : 'meses'}`;
  const yr = Math.floor(mon / 12);
  return `há ${yr} ${yr === 1 ? 'ano' : 'anos'}`;
}