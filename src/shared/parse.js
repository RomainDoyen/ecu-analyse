import { COLUMNS } from './columns.js';

const TIME = /^(\d{1,2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/;

export function parseClock(text) {
  const m = TIME.exec(String(text).trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = Number(m[3]);
  if (h > 23 || min > 59 || sec > 59) return null;
  const frac = m[4] ? Number(m[4].padEnd(3, '0')) : 0;
  return ((h * 60 + min) * 60 + sec) * 1000 + frac;
}

function splitCsv(line) {
  if (!line.includes('"')) return line.split(',').map((s) => s.trim());
  const out = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { out.push(cur.trim()); cur = ''; }
    else cur += c;
  }
  out.push(cur.trim());
  return out;
}

function parseNumber(text) {
  const s = String(text).trim().replace(',', '.');
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/**
 * Lit un CSV ECU Talk. Les lignes invalides sont signalées et ignorées.
 * Les séries restent des tableaux de nombres, dans l'ordre chronologique du fichier.
 */
export function parseCsv(text) {
  const raw = String(text).replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/);
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop();
  const invalid = [];
  const noteInvalid = (line, reason) => {
    if (invalid.length < 40) invalid.push({ line, reason });
  };

  if (!lines.length || !lines[0].trim()) {
    return { ok: false, reason: 'Fichier vide.', missing: [], unknown: [], invalid, invalidCount: 0, n: 0 };
  }

  const header = splitCsv(lines[0]);
  const indexByName = new Map();
  header.forEach((name, i) => { if (!indexByName.has(name)) indexByName.set(name, i); });
  const missing = COLUMNS.filter((c) => !indexByName.has(c.name)).map((c) => c.name);
  const known = new Set(COLUMNS.map((c) => c.name));
  const unknown = header.filter((name) => name && !known.has(name));
  if (missing.length) {
    return {
      ok: false,
      reason: `En-tête incomplet (${missing.length} colonne${missing.length > 1 ? 's' : ''} manquante${missing.length > 1 ? 's' : ''}).`,
      missing,
      unknown,
      columnCount: header.length,
      invalid,
      invalidCount: 0,
      n: 0,
    };
  }

  const cols = {};
  const flags = {};
  for (const col of COLUMNS) {
    if (col.kind === 'num' || col.kind === 'index') cols[col.key] = [];
    if (col.kind === 'flag') flags[col.key] = [];
  }
  const timeMs = [];
  let invalidCount = 0;

  for (let li = 1; li < lines.length; li++) {
    const line = lines[li];
    if (!line.trim()) continue;
    const cells = splitCsv(line);
    const lineNo = li + 1;
    if (cells.length < header.length) {
      invalidCount++;
      noteInvalid(lineNo, `seulement ${cells.length} champs`);
      continue;
    }
    const clock = parseClock(cells[indexByName.get('Time')]);
    if (clock == null) {
      invalidCount++;
      noteInvalid(lineNo, 'heure illisible');
      continue;
    }
    const numbers = {};
    const bits = {};
    let bad = null;
    for (const col of COLUMNS) {
      if (col.kind === 'time') continue;
      const cell = cells[indexByName.get(col.name)];
      if (col.kind === 'flag') {
        const n = parseNumber(cell);
        if (n !== 0 && n !== 1) { bad = col.name; break; }
        bits[col.key] = n;
      } else {
        const n = parseNumber(cell);
        if (n == null) { bad = col.name; break; }
        numbers[col.key] = n;
      }
    }
    if (bad) {
      invalidCount++;
      noteInvalid(lineNo, `valeur invalide : ${bad}`);
      continue;
    }
    timeMs.push(clock);
    for (const key of Object.keys(numbers)) cols[key].push(numbers[key]);
    for (const key of Object.keys(bits)) flags[key].push(bits[key]);
  }

  return {
    ok: true,
    reason: null,
    missing: [],
    unknown,
    columnCount: header.length,
    invalid,
    invalidCount,
    n: timeMs.length,
    timeMs,
    cols,
    flags,
  };
}

/** Horodatage absolu local. Si l'heure recule dans le fichier, on passe au jour suivant. */
export function absoluteTimes(timeMs, date) {
  const base = date
    ? new Date(date.y, date.m - 1, date.d).getTime()
    : new Date(2000, 0, 1).getTime();
  const out = new Array(timeMs.length);
  let day = 0;
  let prev = -1;
  for (let i = 0; i < timeMs.length; i++) {
    if (prev >= 0 && timeMs[i] + 1000 < prev) day++;
    out[i] = base + day * 86400000 + timeMs[i];
    prev = timeMs[i];
  }
  return out;
}
