// Pure logic: no browser, no network.

export function parseAvail(text) {
  const m = /^\s*(\d+)\s*\/\s*(\d+|∞)\s*$/.exec(text ?? '');
  return m ? Number(m[1]) : null;
}

// Which wanted sections still beat what you're enrolled in? `wanted` is best-first.
export function stillWanted(course, enrolled) {
  const have = course.wanted.findIndex(w => enrolled.includes(w.section));
  if (have === -1) return course.wanted;
  return course.anyIsFine ? [] : course.wanted.slice(0, have); // anyIsFine: stop once in any of them
}

// seats: { 'CRN-sec': openSeats }. Returns alerts plus the next state.
// Throws if a wanted section is missing, so bad data never looks like "full".
export function decide({ course, enrolled, seats, state, now, remindMs }) {
  const alerts = [];
  const next = { ...state };
  for (const w of stillWanted(course, enrolled)) {
    const open = seats[w.section];
    if (typeof open !== 'number') throw new Error(`${course.course} ${w.section}: no seat count found`);
    if (open <= 0) { delete next[w.section]; continue; }
    const last = next[w.section];
    if (last && now - last < remindMs) continue;
    next[w.section] = now;
    const blocked = (w.blockedBy ?? []).some(s => enrolled.includes(s));
    alerts.push({
      title: `${course.course} ${w.label} is OPEN`,
      body: `${w.section}: ${open} seat(s).` + (blocked ? ` Note: ${w.blockedNote}.` : ''),
      urgent: !blocked,
    });
  }
  return { alerts, state: next };
}

// Alert for a schedule change the watcher didn't make itself (waitlist, you, or Purdue).
export function scheduleChange(before, after, courses) {
  if (!before) return null;
  const added = after.filter(s => !before.includes(s));
  const removed = before.filter(s => !after.includes(s));
  if (!added.length && !removed.length) return null;
  const won = courses.flatMap(c => c.wanted.map(w => ({ ...w, course: c.course }))).find(w => added.includes(w.section));
  const title = won ? `You got ${won.course} ${won.label}` : added.length ? 'Your schedule changed' : 'A CLASS LEFT YOUR SCHEDULE';
  return { title, body: `Added: ${added.join(', ') || 'none'}. Removed: ${removed.join(', ') || 'none'}.`, urgent: true };
}

// `onlyIf` lists sections you must already be registered in before this course is touched.
export const conditionMet = (course, enrolled) => (course.onlyIf ?? []).every(s => enrolled.includes(s));
