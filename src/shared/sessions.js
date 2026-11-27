/** Plus grand écart circulaire : la séquence commence juste après. Gère le passage de minuit. */
export function orderByClock(items, clockOf) {
  if (items.length <= 1) return items.slice();
  const sorted = items.slice().sort((a, b) => clockOf(a) - clockOf(b));
  let maxGap = -1;
  let startAt = 0;
  for (let i = 0; i < sorted.length; i++) {
    const prev = sorted[(i - 1 + sorted.length) % sorted.length];
    let gap = clockOf(sorted[i]) - clockOf(prev);
    if (i === 0) gap = clockOf(sorted[0]) + 86400000 - clockOf(sorted[sorted.length - 1]);
    if (gap > maxGap) {
      maxGap = gap;
      startAt = i;
    }
  }
  const ordered = [];
  for (let k = 0; k < sorted.length; k++) ordered.push(sorted[(startAt + k) % sorted.length]);
  return ordered;
}

function attachTimeline(ordered, date) {
  const base = new Date(date.y, date.m - 1, date.d).getTime();
  let day = 0;
  let prevEnd = null;
  return ordered.map((file) => {
    if (prevEnd != null && file.startClock + 2000 < (prevEnd % 86400000)) day++;
    const startAbs = day * 86400000 + file.startClock;
    const endDay = file.crossesMidnight ? day + 1 : day;
    const endAbs = endDay * 86400000 + file.endClock;
    prevEnd = endAbs;
    return { ...file, timelineStart: base + startAbs, timelineEnd: base + endAbs };
  });
}

function splitByGap(timed, gapMs) {
  const groups = [];
  let current = [];
  for (const file of timed) {
    if (!current.length) {
      current.push(file);
      continue;
    }
    const gap = file.timelineStart - current[current.length - 1].timelineEnd;
    if (gap <= gapMs && gap >= -5000) current.push(file);
    else {
      groups.push(current);
      current = [file];
    }
  }
  if (current.length) groups.push(current);
  return groups;
}

/**
 * Regroupe les fichiers de même date dont l'écart est inférieur au seuil.
 * `mergedKeys` force un seul trajet pour une date (choix de l'utilisateur).
 */
export function buildSessions(files, { gapMinutes = 10, mergedKeys = [] } = {}) {
  const gapMs = gapMinutes * 60 * 1000;
  const merged = new Set(mergedKeys);
  const byDate = new Map();
  const undated = [];
  for (const file of files) {
    if (!file.date || file.n === 0) {
      undated.push(file);
      continue;
    }
    const key = `${file.date.y}-${file.date.m}-${file.date.d}`;
    if (!byDate.has(key)) byDate.set(key, []);
    byDate.get(key).push(file);
  }

  const sessions = [];
  const proposals = [];
  const keys = [...byDate.keys()].sort((a, b) => {
    const [af] = byDate.get(a);
    const [bf] = byDate.get(b);
    return new Date(af.date.y, af.date.m - 1, af.date.d) - new Date(bf.date.y, bf.date.m - 1, bf.date.d);
  });

  for (const key of keys) {
    const dated = byDate.get(key);
    const ordered = orderByClock(dated, (f) => f.startClock);
    const timed = attachTimeline(ordered, ordered[0].date);
    const groups = merged.has(key) ? [timed] : splitByGap(timed, gapMs);
    const ids = [];
    groups.forEach((group, index) => {
      const id = `session-${key}-${index}`;
      ids.push(id);
      let largestGap = 0;
      for (let i = 1; i < group.length; i++) {
        largestGap = Math.max(largestGap, group[i].timelineStart - group[i - 1].timelineEnd);
      }
      sessions.push({
        id,
        dateKey: key,
        date: group[0].date,
        fileIds: group.map((f) => f.id),
        start: group[0].timelineStart,
        end: group[group.length - 1].timelineEnd,
        largestGapMs: largestGap,
        forced: merged.has(key),
      });
    });
    if (groups.length > 1) {
      let between = 0;
      for (let i = 1; i < timed.length; i++) {
        between = Math.max(between, timed[i].timelineStart - timed[i - 1].timelineEnd);
      }
      proposals.push({
        dateKey: key,
        date: timed[0].date,
        sessionIds: ids,
        fileCount: timed.length,
        largestGapMs: between,
      });
    }
  }

  for (const file of undated) {
    sessions.push({
      id: `session-sans-date-${file.id}`,
      dateKey: '',
      date: null,
      fileIds: [file.id],
      start: file.abs?.[0] ?? null,
      end: file.abs?.[file.n - 1] ?? null,
      largestGapMs: 0,
      forced: false,
      undated: true,
    });
  }

  return { sessions, proposals };
}
