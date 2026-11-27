const pad = (n) => String(n).padStart(2, '0');

export function frNum(value, digits = 1) {
  if (value == null || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('fr-FR', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value);
}

export function frDate(date) {
  if (!date) return '—';
  return `${pad(date.d)}/${pad(date.m)}/${date.y}`;
}

export function frClock(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const d = new Date(ms);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function frClockMs(ms) {
  if (ms == null || !Number.isFinite(ms)) return '—';
  const d = new Date(ms);
  return `${frClock(ms)}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

export function frDuration(ms) {
  if (ms == null || !Number.isFinite(ms) || ms < 0) return '—';
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h} h ${pad(m)} min`;
  return `${pad(m)}:${pad(s)}`;
}

export function parseFrDate(text) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(text).trim());
  if (!m) return null;
  const date = { d: Number(m[1]), m: Number(m[2]), y: Number(m[3]) };
  const dt = new Date(date.y, date.m - 1, date.d);
  if (dt.getFullYear() !== date.y || dt.getMonth() !== date.m - 1 || dt.getDate() !== date.d) return null;
  return date;
}

export function dateKey(date) {
  if (!date) return '';
  return `${date.y}-${pad(date.m)}-${pad(date.d)}`;
}

export function sameDate(a, b) {
  return !!a && !!b && a.y === b.y && a.m === b.m && a.d === b.d;
}
