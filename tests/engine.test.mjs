import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFilename, resolveDate } from '../src/shared/filename.js';
import { lttb } from '../src/shared/lttb.js';
import { absoluteTimes, parseClock, parseCsv } from '../src/shared/parse.js';
import { interpretationHtml } from '../src/shared/markdown.js';
import { analyse } from '../src/shared/rules.js';
import { buildSessions } from '../src/shared/sessions.js';
import { combineTotals, summarize } from '../src/shared/stats.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const csvDir = path.join(root, 'ecutalk');
let failed = 0;

function check(name, fn) {
  try {
    fn();
    console.log(`ok  ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`ECHEC  ${name}`);
    console.error(error);
  }
}

check('horloge', () => {
  assert.equal(parseClock('05:12:46.707'), (5 * 3600 + 12 * 60 + 46) * 1000 + 707);
  assert.equal(parseClock('mauvais'), null);
});

check('dates du nom de fichier', () => {
  const april = parseFilename('ecutalk342026_3.csv');
  assert.equal(april.segment, 3);
  assert.deepEqual(april.candidates, [{ y: 2026, m: 4, d: 3 }]);
  const january = parseFilename('ecutalk212026.csv');
  assert.equal(january.segment, null);
  assert.deepEqual(january.candidates, [{ y: 2026, m: 1, d: 2 }]);
  const ambiguous = parseFilename('ecutalk1112026.csv');
  assert.equal(ambiguous.candidates.length, 2);
  assert.deepEqual(ambiguous.candidates[0], { y: 2026, m: 11, d: 1 });
  assert.deepEqual(ambiguous.candidates[1], { y: 2026, m: 1, d: 11 });
  const resolved = resolveDate(ambiguous, Date.parse('2026-01-11'), { 1112026: { y: 2026, m: 1, d: 11 } });
  assert.equal(resolved.source, 'user');
  assert.deepEqual(resolved.date, { y: 2026, m: 1, d: 11 });
  const unknown = resolveDate(parseFilename('notes.csv'), Date.parse('2026-04-03T12:00:00'), {});
  assert.equal(unknown.source, 'fichier');
  assert.equal(unknown.date.m, 4);
});

check('minuit', () => {
  const files = [
    { id: 'nuit', date: { y: 2026, m: 4, d: 3 }, n: 2, startClock: 23 * 3600000 + 55 * 60000, endClock: 23 * 3600000 + 58 * 60000, crossesMidnight: false },
    { id: 'matin', date: { y: 2026, m: 4, d: 3 }, n: 2, startClock: 2 * 60000, endClock: 5 * 60000, crossesMidnight: false },
  ];
  const { sessions, proposals } = buildSessions(files, { gapMinutes: 10 });
  assert.equal(sessions.length, 1);
  assert.deepEqual(sessions[0].fileIds, ['nuit', 'matin']);
  assert.equal(proposals.length, 0);
  assert.ok(sessions[0].end > sessions[0].start);
});

const expected = {
  'ecutalk212026.csv': 2123,
  'ecutalk212026_0.csv': 3648,
  'ecutalk342026.csv': 99,
  'ecutalk342026_0.csv': 200,
  'ecutalk342026_1.csv': 16185,
  'ecutalk342026_2.csv': 12659,
  'ecutalk342026_3.csv': 10786,
  'ecutalk342026_4.csv': 5005,
  'ecutalk342026_5.csv': 7166,
};

const loaded = [];
for (const name of Object.keys(expected)) {
  const text = fs.readFileSync(path.join(csvDir, name), 'utf8');
  const parsed = parseCsv(text);
  const named = parseFilename(name);
  const resolved = resolveDate(named, 0, {});
  const abs = absoluteTimes(parsed.timeMs, resolved.date);
  const stats = summarize(parsed, abs);
  const analysis = analyse(parsed, abs, {});
  loaded.push({
    id: name,
    name,
    date: resolved.date,
    n: parsed.n,
    parsed,
    abs,
    stats,
    analysis,
    startClock: parsed.timeMs[0],
    endClock: parsed.timeMs.at(-1),
    crossesMidnight: parsed.timeMs.at(-1) + 1000 < parsed.timeMs[0],
  });
}

check('les neuf journaux', () => {
  assert.equal(loaded.reduce((sum, file) => sum + file.n, 0), 57871);
  for (const file of loaded) {
    assert.equal(file.parsed.ok, true, file.name);
    assert.equal(file.parsed.invalidCount, 0, file.name);
    assert.equal(file.n, expected[file.name], file.name);
  }
  const cold = loaded.find((file) => file.name === 'ecutalk342026_0.csv');
  assert.ok(cold.stats.channels.rpm.min >= 1000 && cold.stats.channels.rpm.max <= 1100);
  assert.ok(cold.stats.channels.water.max < 60);
  const parked = loaded.find((file) => file.name === 'ecutalk342026.csv');
  assert.equal(parked.stats.channels.rpm.max, 0);
  assert.ok(Math.abs(parked.stats.channels.battery.min - 12.32) < 0.02);
  const restart = loaded.find((file) => file.name === 'ecutalk342026_3.csv');
  assert.ok(restart.stats.channels.water.max >= 96);
  assert.ok(restart.stats.channels.battery.min <= 8.8);
  assert.ok(restart.analysis.alerts.some((alert) => alert.rule === 'voltageCrank'));
  assert.ok(restart.analysis.alerts.some((alert) => alert.rule === 'temp'));
  const idle = loaded.find((file) => file.name === 'ecutalk212026.csv');
  assert.ok(idle.stats.channels.rpm.max >= 900 && idle.stats.channels.rpm.max <= 950);
  assert.ok(idle.analysis.alerts.some((alert) => alert.rule === 'idleHot'));
  const fast = loaded.find((file) => file.name === 'ecutalk342026_4.csv');
  assert.ok(fast.stats.channels.speed.max >= 70);
  assert.ok(fast.analysis.events.some((event) => event.kind === 'wot'));
});

check('sessions du 3 avril et du 2 janvier', () => {
  const { sessions, proposals } = buildSessions(loaded, { gapMinutes: 10 });
  const january = sessions.filter((session) => session.date?.m === 1);
  const april = sessions.filter((session) => session.date?.m === 4);
  assert.equal(january.length, 1);
  assert.equal(january[0].fileIds.length, 2);
  assert.equal(april.length, 2);
  assert.equal(april[0].fileIds.length, 1);
  assert.equal(april[1].fileIds.length, 6);
  assert.equal(proposals.length, 1);
  const merged = buildSessions(loaded, { gapMinutes: 10, mergedKeys: [proposals[0].dateKey] });
  const trip = merged.sessions.find((session) => session.date?.m === 4);
  const files = trip.fileIds.map((id) => loaded.find((file) => file.id === id));
  const totals = combineTotals(files);
  assert.ok(Math.abs(totals.distanceKm - 18.1) < 0.3, totals.distanceKm);
  assert.ok(Math.abs(totals.fuelL - 1.66) < 0.15, totals.fuelL);
});

check('décimation', () => {
  const x = Array.from({ length: 1000 }, (_, i) => i);
  const y = x.map((i) => Math.sin(i / 20));
  const reduced = lttb(x, y, 50);
  assert.equal(reduced.x.length, 50);
  assert.equal(reduced.x[0], 0);
  assert.equal(reduced.x.at(-1), 999);
});

check('interprétation Markdown rendue pour l’export', () => {
  const html = interpretationHtml(`## Synthèse
- **Niveau : à surveiller.** Rien de critique.
- *Fait mesuré :* eau max 96 °C.

1. **Batterie** : contrôler les cosses.
2. Pression d’essence.

Ni code défaut dans le dossier.`);
  assert.match(html, /<h3>Synthèse<\/h3>/);
  assert.match(html, /<strong>Niveau : à surveiller\.<\/strong>/);
  assert.match(html, /<em>Fait mesuré :<\/em>/);
  assert.match(html, /<ul>/);
  assert.match(html, /<ol>/);
  assert.match(html, /<p>Ni code défaut dans le dossier\.<\/p>/);
  assert.doesNotMatch(html, /## Synthèse/);
  assert.doesNotMatch(html, /\*\*Niveau/);
  assert.doesNotMatch(html, /contenteditable/);
});

check('interprétation HTML échappée', () => {
  const html = interpretationHtml('<script>alert(1)</script> **ok** et fichier _0');
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /<strong>ok<\/strong>/);
  assert.match(html, /fichier _0/);
});

if (failed) {
  console.error(`${failed} test(s) en échec`);
  process.exit(1);
}
console.log('tous les tests passent');
