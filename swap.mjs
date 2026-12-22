// Swaps one section for another. This is the only file that can change your registration.
import { SECTION, openSchedule, readEnrolled, visibleRows } from './scrape.mjs';

const same = (a, b) => [...a].sort().join() === [...b].sort().join();
const TRAVEL_ONLY = /^\s*(-\s*)?Course .+ will have a long travel time\.?\s*$/;

// Groups the alternatives table into numbered options and finds the one that
// changes nothing except moving into `target`.
export function pickOption(rows, target) {
  const groups = [];
  rows.forEach((r, i) => {
    if (!SECTION.test(r.cells[4] ?? '')) return;
    if (/^\d+\./.test(r.cells[0]) || !groups.length) groups.push([]);
    groups.at(-1).push({ i, section: r.cells[4], removed: r.red });
  });
  const g = groups.find(g => g.length === 1 && g[0].section === target && !g[0].removed);
  return g ? g[0].i : -1;
}

// Result: { status: 'swapped' | 'unchanged' | 'damaged' | 'aborted', enrolled, reason }
// 'aborted' means nothing was submitted.
export async function swap(page, url, { from, to }, onSubmit = () => {}, timeout = 30_000) {
  const before = await openSchedule(page, url);
  const goal = before.map(s => (s === from ? to : s));
  const abort = async reason => ({ status: 'aborted', reason, enrolled: await openSchedule(page, url) });
  if (!before.includes(from) || before.includes(to)) return abort('your schedule is not what was expected');

  const list = page.locator('tr:visible');
  const clickSection = async (root, i) => root.nth(i).locator(':scope > td').nth(4).click();
  const schedule = await visibleRows(page.locator('body'));
  await clickSection(list, schedule.findIndex(r => r.cells[4] === from && !r.gray));

  const box = page.locator('.unitime-SuggestionsBox');
  try {
    await box.waitFor({ timeout });
    await box.locator('input.gwt-SuggestBox').fill(`name:${to}`);
    await box.getByRole('button', { name: 'Search' }).click();
  } catch { return abort('the alternatives window did not open'); }

  let pick = -1;
  for (const end = Date.now() + timeout; pick < 0 && Date.now() < end;) {
    await page.waitForTimeout(700);
    pick = pickOption(await visibleRows(box), to);
  }
  if (pick < 0) return abort('UniTime did not offer it as a clean one-for-one swap');
  await clickSection(box.locator('tr:visible'), pick);
  await box.waitFor({ state: 'hidden', timeout }).catch(() => {});

  // Last gate: the previewed schedule must be today's schedule with only this change.
  let preview = [];
  for (let n = 0; n < 10 && !same(preview, goal); n++) { await page.waitForTimeout(300); preview = await readEnrolled(page); }
  if (!same(preview, goal)) return abort('the preview changed more than this one section');

  onSubmit();
  await page.locator('button[aria-label="Submit Schedule"]:visible').first().click();
  const confirm = page.locator('.unitime-CourseRequestsConfirmationDialog:visible');
  let answered = false;
  let message = '';
  for (const end = Date.now() + 120_000; Date.now() < end;) {
    if (!answered && await confirm.count()) {
      const notes = await confirm.locator('.course-message').allInnerTexts();
      if (!notes.length || !notes.every(t => TRAVEL_ONLY.test(t))) {
        return abort(`UniTime asked to confirm: ${notes.join(' ').slice(0, 200) || 'something unexpected'}`);
      }
      answered = true;
      await page.keyboard.press('Enter');
    }
    const text = await page.locator('body').innerText();
    message = /Registration failed:[^\n]*/.exec(text)?.[0] ?? '';
    if (message || /Success!/.test(text)) break;
    await page.waitForTimeout(500);
  }

  // Trust only a fresh copy of the schedule, not the on-screen message.
  let after = await openSchedule(page, url);
  if (!same(after, goal)) { await page.waitForTimeout(5000); after = await openSchedule(page, url); }
  if (same(after, goal)) return { status: 'swapped', enrolled: after, reason: '' };
  if (same(after, before)) return { status: 'unchanged', enrolled: after, reason: message || 'no reason given' };
  const missing = before.filter(s => s !== from && !after.includes(s));
  if (!after.includes(from) && !after.includes(to)) missing.push(from);
  return { status: 'damaged', enrolled: after, reason: `missing: ${missing.join(', ') || 'none'}. ${message}` };
}
