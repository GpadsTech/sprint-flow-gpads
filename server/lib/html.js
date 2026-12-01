export function escapeHtml(value) {
  const amp = String.fromCharCode(38);
  return String(value ?? '')
    .replaceAll('&', `${amp}amp;`)
    .replaceAll('<', `${amp}lt;`)
    .replaceAll('>', `${amp}gt;`)
    .replaceAll('"', `${amp}quot;`)
    .replaceAll("'", `${amp}#039;`);
}

export function safeReturnPath(value, fallback = '/') {
  if (typeof value !== 'string' || !value.startsWith('/') || value.startsWith('//') || value.includes('\\')) return fallback;
  if (/[\u0000-\u001f\u007f]/.test(value)) return fallback;
  return value;
}
