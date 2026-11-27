import { dateKey } from './format.js';

const NAME = /^ecutalk(\d+)(?:_(\d+))?$/i;

function validPart(dayLen, day, monthLen, month, year) {
  if (year < 1990 || year > 2099) return false;
  if (dayLen === 1 && (day < 1 || day > 9)) return false;
  if (dayLen === 2 && (day < 10 || day > 31)) return false;
  if (monthLen === 1 && (month < 1 || month > 9)) return false;
  if (monthLen === 2 && (month < 10 || month > 12)) return false;
  const dt = new Date(year, month - 1, day);
  return dt.getFullYear() === year && dt.getMonth() === month - 1 && dt.getDate() === day;
}

/** Jour puis mois sans zéro initial, puis année sur 4 chiffres. `342026` = 3 avril 2026. */
export function parseFilename(filename) {
  const base = String(filename).replace(/^.*[\\/]/, '').replace(/\.csv$/i, '');
  const m = NAME.exec(base);
  if (!m) {
    return { ok: false, name: base, stem: null, segment: null, candidates: [] };
  }
  const digits = m[1];
  const segment = m[2] == null ? null : Number(m[2]);
  if (digits.length < 6) {
    return { ok: false, name: base, stem: digits, segment, candidates: [] };
  }
  const year = Number(digits.slice(-4));
  const rest = digits.slice(0, -4);
  const candidates = [];
  const seen = new Set();
  for (let dayLen = 1; dayLen <= 2 && dayLen < rest.length; dayLen++) {
    const monthLen = rest.length - dayLen;
    if (monthLen < 1 || monthLen > 2) continue;
    const day = Number(rest.slice(0, dayLen));
    const month = Number(rest.slice(dayLen));
    if (!validPart(dayLen, day, monthLen, month, year)) continue;
    const date = { y: year, m: month, d: day };
    const key = dateKey(date);
    if (seen.has(key)) continue;
    seen.add(key);
    candidates.push(date);
  }
  return {
    ok: candidates.length > 0,
    name: base,
    stem: digits,
    segment,
    candidates,
  };
}

export function dateFromMs(ms) {
  const d = new Date(ms);
  return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate() };
}

export function resolveDate(parsed, mtimeMs, choices) {
  const key = parsed.stem || parsed.name;
  const saved = choices?.[key];
  if (saved && Number.isFinite(saved.y) && Number.isFinite(saved.m) && Number.isFinite(saved.d)) {
    return { date: { y: saved.y, m: saved.m, d: saved.d }, source: 'user', key, candidates: parsed.candidates };
  }
  if (parsed.candidates.length === 1) {
    return { date: parsed.candidates[0], source: 'nom', key, candidates: parsed.candidates };
  }
  if (parsed.candidates.length > 1) {
    return { date: null, source: 'ambigu', key, candidates: parsed.candidates };
  }
  return {
    date: Number.isFinite(mtimeMs) ? dateFromMs(mtimeMs) : null,
    source: 'fichier',
    key,
    candidates: [],
  };
}
