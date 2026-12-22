// Read-only (swap.mjs does the registering): opens the course finder and reads tables.
// It never clicks Select, Submit Schedule, Drop, Wait-List or a class row.
import { parseAvail } from './lib.mjs';

export const SECTION = /^\d{5}-\w+\*?$/;

export class LoginNeeded extends Error {}

export async function openSchedule(page, url, timeout = 150_000) {
  const host = new URL(url).host;
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout });
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    if (new URL(page.url()).host !== host) {
      // Single sign-on can bounce through by itself; allow it a moment.
      const form = page.locator('input[name="loginfmt"], input[name="passwd"], input[name="otc"], #otherTile, #signInAnotherWay').first();
      await Promise.race([
        page.waitForURL(u => u.host === host, { timeout: 15_000 }).catch(() => {}),
        form.waitFor({ timeout: 15_000 }).catch(() => {}),
      ]);
      if (new URL(page.url()).host !== host) throw new LoginNeeded('signed out');
    }
    const ready = await page.locator('button[aria-label="New Course"]').isVisible().catch(() => false);
    if (ready) {
      const enrolled = await readEnrolled(page);
      if (enrolled.length) return enrolled;
    }
    await page.waitForTimeout(500);
  }
  throw new Error('schedule page did not finish loading');
}

// One entry per visible row, in the same order as root.locator('tr:visible').
// Instructor cells contain their own small tables, so nested rows appear too;
// callers keep only rows with a section number in the right column.
export const visibleRows = root => root.locator('tr:visible').evaluateAll(rows => rows.map(r => ({
  cells: [...r.cells].map(c => c.innerText.trim()),
  gray: r.cells[4]?.classList.contains('text-gray') ?? false, // being removed, in the schedule
  red: r.cells[4]?.classList.contains('text-red') ?? false,   // being removed, in alternatives
})));

export async function readEnrolled(page) {
  const rows = await visibleRows(page.locator('body'));
  return [...new Set(rows.filter(r => !r.gray).map(r => r.cells[4]).filter(t => SECTION.test(t ?? '')))];
}

export async function readSeats(page, course, mustHave, timeout = 30_000) {
  await page.locator('button[aria-label="New Course"]').click();
  const dialog = page.locator('.unitime-CourseFinderDialog');
  try {
    await dialog.waitFor({ timeout });
    const search = dialog.locator('input[aria-label^="Course Finder Filter"]');
    await search.fill(''); // it remembers the previous course
    await search.pressSequentially(course, { delay: 40 });
    // The course must be the one selected before its section list means anything.
    const [subj, num] = course.split(' ');
    await dialog.locator('tr:visible', { hasText: new RegExp(`${subj}\\s*${num}`) }).last().waitFor({ timeout });
    await dialog.locator('[aria-label*="List of classes"]').first().click();
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      const seats = {};
      for (const { cells: c } of await visibleRows(dialog)) {
        if (!SECTION.test(c[2] ?? '')) continue;
        const open = parseAvail(c[3]);
        if (open !== null) seats[c[2]] = open;
      }
      if (mustHave.every(s => s in seats)) return seats;
      await page.waitForTimeout(400);
    }
    throw new Error(`${course}: expected sections did not appear`);
  } finally {
    await dialog.locator('a.close').click({ timeout: 3000 }).catch(() => {});
  }
}
