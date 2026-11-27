import { NUMERIC } from './columns.js';
import { esc } from './escape.js';
import { frClock, frDate, frDuration, frNum } from './format.js';
import { SEVERITY_LABEL, overallLevel } from './rules.js';

const APP_VERSION = '0.1.0';

export function localInterpretation(files, totals) {
  const alerts = files.flatMap((f) => f.analysis.alerts.map((a) => ({ ...a, file: f.name })));
  const level = overallLevel(alerts);
  const facts = [];
  if (totals.distanceKm > 0.05) {
    facts.push(`Distance retenue ${frNum(totals.distanceKm, 1)} km, carburant ${frNum(totals.fuelL, 2)} L (${frNum(totals.lPer100, 1)} L/100 km).`);
  }
  if (totals.waterMax != null) {
    facts.push(`Eau de ${frNum(totals.waterMin, 0)} à ${frNum(totals.waterMax, 0)} °C, régime maximum ${frNum(totals.rpmMax, 0)} tr/min, vitesse maximum ${frNum(totals.speedMax, 0)} km/h.`);
  }
  const ranked = alerts.filter((a) => a.severity !== 'info');
  if (!ranked.length) {
    facts.push('Aucune alerte d’attention ou critique avec les seuils actuels.');
  } else {
    facts.push(`${ranked.length} alerte${ranked.length > 1 ? 's' : ''} à examiner : ${ranked.slice(0, 4).map((a) => a.title.toLowerCase()).join(', ')}.`);
  }
  const lines = [
    'Lecture du moteur de règles local. Ce texte n’est pas une interprétation d’IA : il reformule les seuils et les chiffres mesurés.',
    '',
    `Niveau : ${level}.`,
    '',
    'Faits mesurés',
    ...facts.map((f) => `- ${f}`),
    '',
    'Hypothèses à vérifier, des plus simples aux plus coûteuses',
  ];
  if (!ranked.length) {
    lines.push('- Rien à ouvrir en priorité. Garder les seuils sous la main et les comparer au manuel d’atelier GA14DE.');
  } else {
    for (const alert of ranked.slice(0, 6)) {
      lines.push(`- ${alert.title} (${alert.file}) : ${alert.detail}`);
    }
  }
  lines.push('', 'Ces pistes restent des hypothèses. Elles ne concluent pas à une panne.');
  return lines.join('\n');
}

export function reportModel(input) {
  const alerts = input.files.flatMap((f) => f.analysis.alerts.map((a) => ({ ...a, file: f.name })));
  return {
    ...input,
    alerts,
    level: overallLevel(alerts),
    version: APP_VERSION,
  };
}

function kpiRows(model) {
  const t = model.totals;
  return [
    ['Durée cumulée', frDuration(t.durationMs)],
    ['Distance', `${frNum(t.distanceKm, 1)} km`],
    ['Carburant', `${frNum(t.fuelL, 2)} L`],
    ['Consommation', t.lPer100 == null ? '—' : `${frNum(t.lPer100, 1)} L/100 km`],
    ['Vitesse max', t.speedMax == null ? '—' : `${frNum(t.speedMax, 0)} km/h`],
    ['Régime max', t.rpmMax == null ? '—' : `${frNum(t.rpmMax, 0)} tr/min`],
    ['Eau', t.waterMin == null ? '—' : `${frNum(t.waterMin, 0)}–${frNum(t.waterMax, 0)} °C`],
    ['Tension min', t.batteryMin == null ? '—' : `${frNum(t.batteryMin, 2)} V`],
  ];
}

export function reportMarkdown(model) {
  const dates = [...new Set(model.files.map((f) => frDate(f.date)).filter((d) => d !== '—'))];
  const names = model.files.map((f) => f.name).join(', ');
  const lines = [
    `# ECU Analyse — ${model.scopeLabel}`,
    '',
    `- Véhicule : ${model.vehicle.name}, ${model.vehicle.year}, ${model.vehicle.displacement} ${model.vehicle.engine}, ${model.vehicle.transmission}`,
    `- Dates : ${dates.join(', ') || '—'}`,
    `- Fichiers : ${names || '—'}`,
    `- Durée : ${frDuration(model.totals.durationMs)}`,
    `- Distance : ${frNum(model.totals.distanceKm, 1)} km`,
    `- Application : ECU Analyse ${model.version}`,
    `- Modèle IA : ${model.modelName || 'aucun (lecture locale)'}`,
    '',
    '## Synthèse',
    '',
    `Niveau global : **${model.level}**.`,
    model.summary || '',
    '',
    '## Indicateurs',
    '',
    '| Indicateur | Valeur |',
    '| --- | --- |',
    ...kpiRows(model).map(([k, v]) => `| ${k} | ${v} |`),
    '',
    '## Alertes et événements',
    '',
  ];
  if (!model.alerts.length) lines.push('Aucune alerte.');
  for (const alert of model.alerts) {
    const when = alert.t0 ? `${frClock(alert.t0)}${alert.t1 && alert.t1 !== alert.t0 ? `–${frClock(alert.t1)}` : ''}` : '—';
    lines.push(`- **${SEVERITY_LABEL[alert.severity]}** — ${alert.title} — ${alert.file} — ${when}`);
    lines.push(`  ${alert.detail}`);
  }
  lines.push('', '## Interprétation', '', model.interpretation || '', '', '## Vérifications', '');
  if (!model.checks.length) lines.push('- [ ] Aucun contrôle prioritaire.');
  for (const check of model.checks) lines.push(`- [${check.done ? 'x' : ' '}] ${check.text}`);
  if (model.files.length > 1) {
    lines.push('', '## Comparaison', '', '| Fichier | Distance | Régime max | Eau max | Tension min | Alertes |', '| --- | --- | --- | --- | --- | --- |');
    for (const file of model.files) {
      const s = file.stats;
      const nAlert = file.analysis.alerts.filter((a) => a.severity !== 'info').length;
      lines.push(`| ${file.name} | ${frNum(s.distanceKm, 1)} km | ${frNum(s.channels.rpm.max, 0)} | ${frNum(s.channels.water.max, 0)} °C | ${frNum(s.channels.battery.min, 2)} V | ${nAlert} |`);
    }
  }
  lines.push('', '## Annexe — seuils et limites', '');
  lines.push('Unités supposées, à confirmer avec ECU Talk : AAC et duty cycle en %, injection en ms, A/F Alpha en %, papillon, débitmètre et sonde O2 en V.');
  lines.push('Le contact P/N reste souvent à 0 sur une boîte manuelle.');
  lines.push('Les seuils sont des valeurs de départ, modifiables, et ne remplacent pas le manuel d’atelier du GA14DE.');
  lines.push('L’analyse ne voit que les échantillons enregistrés. Une pause entre deux fichiers n’est pas dans les courbes.');
  const shown = ['idleHotRpmMin', 'idleHotRpmMax', 'idleHotTempC', 'tempWarnC', 'tempCritC', 'fanOnC', 'voltageWarn', 'voltageCritLow', 'crankVoltage', 'afMin', 'afMax', 'mafIdleMin', 'mafIdleMax', 'tpsClosedMin', 'tpsClosedMax'];
  for (const key of shown) lines.push(`- ${key} : ${model.thresholds[key]}`);
  if (model.vehicle.notes) {
    lines.push('', '## Notes du véhicule', '', model.vehicle.notes);
  }
  lines.push('');
  return lines.join('\n');
}

function levelSlug(level) {
  if (level === 'bon') return 'ok';
  if (level === 'à corriger') return 'critique';
  return 'attention';
}

export function reportHtml(model) {
  const dates = [...new Set(model.files.map((f) => frDate(f.date)).filter((d) => d !== '—'))].join(', ') || '—';
  const kpis = kpiRows(model).map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('');
  const alerts = model.alerts.length
    ? model.alerts.map((a) => {
      const when = a.t0 ? frClock(a.t0) : '—';
      return `<article class="alert alert-${esc(a.severity)}"><header><span class="chip chip-${esc(a.severity)}">${esc(SEVERITY_LABEL[a.severity])}</span><strong>${esc(a.title)}</strong><span class="mono">${esc(a.file)} · ${esc(when)}</span></header><p>${esc(a.detail)}</p></article>`;
    }).join('')
    : '<p>Aucune alerte avec les seuils actuels.</p>';
  const checks = model.checks.length
    ? model.checks.map((c, i) => `<label class="check"><input type="checkbox" data-check="${i}" ${c.done ? 'checked' : ''}><span>${esc(c.text)}</span></label>`).join('')
    : '<p>Aucun contrôle prioritaire.</p>';
  let compare = '';
  if (model.files.length > 1) {
    const rows = model.files.map((file) => {
      const s = file.stats;
      const nAlert = file.analysis.alerts.filter((a) => a.severity !== 'info').length;
      return `<tr><td>${esc(file.name)}</td><td class="num">${esc(frNum(s.distanceKm, 1))} km</td><td class="num">${esc(frNum(s.channels.rpm.max, 0))}</td><td class="num">${esc(frNum(s.channels.water.max, 0))} °C</td><td class="num">${esc(frNum(s.channels.battery.min, 2))} V</td><td class="num">${nAlert}</td></tr>`;
    }).join('');
    compare = `<section><h2>Comparaison</h2><table><thead><tr><th>Fichier</th><th>Distance</th><th>Régime max</th><th>Eau max</th><th>Tension min</th><th>Alertes</th></tr></thead><tbody>${rows}</tbody></table></section>`;
  }
  const channelNote = NUMERIC.slice(0, 3).map((c) => c.label).join(', ');
  let chart = '';
  if (model.chart?.print) {
    const alt = `Courbes : ${model.chart.caption || ''}`;
    const images = model.chart.screen && model.chart.screen !== model.chart.print
      ? `<img class="chart-img chart-screen" src="${esc(model.chart.screen)}" alt="${esc(alt)}"><img class="chart-img chart-print" src="${esc(model.chart.print)}" alt="${esc(alt)}">`
      : `<img class="chart-img" src="${esc(model.chart.print)}" alt="${esc(alt)}">`;
    chart = `<section class="report-chart"><h2>Courbes</h2><figure>${images}<figcaption>${esc(model.chart.caption || '')}</figcaption></figure></section>`;
  }
  return `
    <header class="report-head">
      <p class="eyebrow">${esc(model.vehicle.name)} · ${esc(model.vehicle.engine)} · ${esc(String(model.vehicle.year))}</p>
      <h1>${esc(model.scopeLabel)}</h1>
      <p class="meta">${esc(dates)} · ${esc(model.files.map((f) => f.name).join(', ') || '—')} · ${esc(frDuration(model.totals.durationMs))} · ${esc(frNum(model.totals.distanceKm, 1))} km</p>
      <p class="meta">ECU Analyse ${esc(model.version)} · ${esc(model.modelName || 'lecture locale, sans IA')}</p>
    </header>
    <section><h2>Synthèse</h2><p class="level level-${levelSlug(model.level)}">${esc(model.level)}</p><p>${esc(model.summary || '')}</p></section>
    <section><h2>Indicateurs</h2><table class="kv">${kpis}</table></section>
    ${chart}
    <section><h2>Alertes et événements</h2>${alerts}</section>
    <section><h2>Interprétation</h2><p class="hint">${model.modelName ? 'Texte du modèle, modifiable avant export.' : 'Texte local, modifiable. Le bouton IA le remplace s’il est configuré.'}</p><div id="interpretation" class="editable" contenteditable="true" spellcheck="true">${esc(model.interpretation || '')}</div></section>
    <section><h2>Vérifications</h2><div id="checks">${checks}</div></section>
    ${compare}
    <section><h2>Annexe</h2><p>Unités supposées (${esc(channelNote)} et les autres voies du journal). Les seuils sont des valeurs de départ. L’analyse ne couvre que les échantillons enregistrés. Mesures affichées : min, moyenne, max, 5e et 95e centiles dans le dossier envoyé à l’IA.</p></section>
  `;
}
