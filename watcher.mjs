import { chromium } from 'playwright-core';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { conditionMet, decide, scheduleChange, stillWanted } from './lib.mjs';
import { LoginFailed, login, takeCreds } from './login.mjs';
import { LoginNeeded, openSchedule, readSeats } from './scrape.mjs';
import { swap } from './swap.mjs';

const at = f => fileURLToPath(new URL(f, import.meta.url));
const cfg = JSON.parse(readFileSync(at('config.json'), 'utf8'));
const creds = takeCreds();
const mac = process.platform === 'darwin';
const once = process.argv.includes('--once');
const log = (...a) => console.log(new Date().toLocaleString(), ...a);
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function notify({ title, body, urgent }) {
  log(`ALERT ${title} | ${body}`);
  if (process.platform === 'darwin') {
    execFile('osascript', ['-e', 'on run a', '-e', 'display notification (item 2 of a) with title (item 1 of a) sound name "Glass"', '-e', 'end run', title, body], () => {});
  }
  if (!cfg.ntfyTopic) return true;
  try {
    const r = await fetch('https://ntfy.sh/', {
      method: 'POST',
      body: JSON.stringify({ topic: cfg.ntfyTopic, title, message: body, priority: urgent ? 5 : 3, click: cfg.url }),
      signal: AbortSignal.timeout(15_000),
    });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return true;
  } catch (e) { log('phone alert failed:', e.message); return false; }
}

if (process.argv.includes('--test-alert')) {
  process.exit(await notify({ title: 'Section watcher test', body: 'Alerts are working.', urgent: true }) ? 0 : 1);
}

// Two failed sign-ins in a row stop the watcher for good, even across restarts,
// so it can never lock the account. Exit code 78 tells systemd not to restart it.
const LOCK = at('login-failures');
const loginFailures = () => existsSync(LOCK) ? Number(readFileSync(LOCK, 'utf8')) : 0;
if (loginFailures() >= 2) {
  log('Stopped after 2 failed sign-ins. Fix the credentials, delete login-failures, then start again.');
  process.exit(78);
}
if (!creds && !mac) { log('PURDUE_USER, PURDUE_PASSWORD and PURDUE_TOTP_SECRET must all be set.'); process.exit(78); }

let state = {};
try { state = JSON.parse(readFileSync(at('state.json'), 'utf8')); } catch {}

const save = () => writeFileSync(at('state.json'), JSON.stringify(state));
const DISABLED = at('auto-disabled');
let switching = false; // never stop in the middle of a switch

// Tries the best open section. At most one submission per opening.
async function tryRegister(page, course, wanted, seats, enrolled) {
  if (!conditionMet(course, enrolled)) return enrolled;
  if (!cfg.autoRegister || course.autoRegister === false || existsSync(DISABLED)) return enrolled;
  const mine = [course.current, ...course.wanted.map(w => w.section)].filter(s => enrolled.includes(s));
  if (mine.length !== 1) return enrolled;
  for (const w of wanted) {
    const key = `tried:${w.section}`;
    if (!(seats[w.section] > 0)) { delete state[key]; continue; }
    if (state[key] || (w.blockedBy ?? []).some(s => enrolled.includes(s))) continue;
    log(`${course.course}: trying to switch ${mine[0]} -> ${w.section}`);
    switching = true;
    const r = await swap(page, cfg.url, { from: mine[0], to: w.section }, () => { state[key] = Date.now(); save(); })
      .finally(() => { switching = false; });
    log(`${course.course}: ${r.status} ${r.reason}`);
    if (r.status === 'swapped') {
      await notify({ title: `Registered: ${course.course} ${w.label}`, body: `Switched ${mine[0]} to ${w.section}. Your other classes are unchanged.`, urgent: true });
      return r.enrolled;
    }
    if (r.status === 'damaged') {
      writeFileSync(DISABLED, new Date().toISOString());
      await notify({ title: 'CHECK YOUR SCHEDULE NOW', body: `Switching ${course.course} went wrong. ${r.reason} Automatic registration is off.`, urgent: true });
      return r.enrolled;
    }
    await notify({ title: `Could not switch ${course.course} to ${w.label}`, body: `Your schedule is unchanged. ${r.reason}`, urgent: true });
    enrolled = r.enrolled;
  }
  return enrolled;
}

async function check(page) {
  let enrolled = await openSchedule(page, cfg.url);
  const change = scheduleChange(state.enrolled, enrolled, cfg.courses);
  if (!change || await notify(change)) { state.enrolled = enrolled; save(); } // unsent alerts are retried
  const problems = [];
  for (const course of cfg.courses) {
    try {
      const wanted = stillWanted(course, enrolled);
      if (!wanted.length) { log(`${course.course}: already in a section you wanted`); continue; }
      if (![course.current, ...course.wanted.map(w => w.section)].some(s => enrolled.includes(s))) {
        throw new Error(`${course.course}: none of its configured sections are on your schedule`);
      }
      const seats = await readSeats(page, course.course, wanted.map(w => w.section));
      const ready = conditionMet(course, enrolled);
      log(`${course.course}: ` + wanted.map(w => `${w.label} ${seats[w.section]} open`).join(', ') + (ready ? '' : ` (on hold until you have ${course.onlyIf.join(', ')})`));
      if (!ready) continue;
      const now = await tryRegister(page, course, wanted, seats, enrolled);
      if (now !== enrolled) { enrolled = now; state.enrolled = now; save(); } // already alerted
      const r = decide({ course, enrolled, seats, state, now: Date.now(), remindMs: cfg.remindMinutes * 60_000 });
      const delivered = [];
      for (const a of r.alerts) delivered.push(await notify(a));
      // If a phone alert failed, leave state alone so the next check retries it.
      if (delivered.every(Boolean)) { state = r.state; save(); }
    } catch (e) { problems.push(e.message.split('\n')[0]); }
  }
  if (problems.length) throw new Error(problems.join('; '));
}

// Wait for the user to sign in by hand. Never reloads while they are typing.
async function waitForLogin(page) {
  const host = new URL(cfg.url).host;
  while (new URL(page.url()).host !== host) await sleep(3000);
  log('Signed in.');
}

const ctx = await chromium.launchPersistentContext(at('profile'), {
  ...(mac ? { channel: 'chrome' } : {}), headless: Boolean(creds), viewport: { width: 1400, height: 1000 },
});
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, async () => { while (switching) await sleep(500); await ctx.close().catch(() => {}); process.exit(0); });
const page = ctx.pages()[0] ?? await ctx.newPage();
// Allow leaving a page with an unsaved preview; refuse every other pop-up.
page.on('dialog', d => (d.type() === 'beforeunload' ? d.accept() : d.dismiss()).catch(() => {}));

let failures = 0;
let first = true;
for (;;) {
  try {
    await check(page);
    failures = 0;
    first = false;
    if (once) break;
  } catch (e) {
    if (page.isClosed()) { await notify({ title: 'Section watcher stopped', body: 'Its browser window was closed.' }); process.exit(1); }
    if (e instanceof LoginNeeded && creds) {
      try {
        await login(page, creds, new URL(cfg.url).host);
        rmSync(LOCK, { force: true });
        log('Signed in.');
        continue;
      } catch (err) {
        const n = loginFailures() + 1;
        writeFileSync(LOCK, String(n));
        const why = err instanceof LoginFailed ? err.message : 'unexpected error';
        log(`sign-in failed (${n} of 2): ${why}`);
        if (n >= 2) {
          await notify({ title: 'Section watcher stopped', body: `Sign-in failed twice: ${why}.`, urgent: true });
          await ctx.close().catch(() => {});
          process.exit(78);
        }
      }
    } else if (e instanceof LoginNeeded) {
      if (first) log('Sign in to Purdue in the Chrome window that just opened.');
      else await notify({ title: 'Section watcher needs you to sign in', body: 'It is not checking seats until you do.', urgent: true });
      try { await waitForLogin(page); } catch { process.exit(1); }
      continue;
    }
    failures++;
    log(`check failed (${failures}):`, e.message);
    if (failures === 3) await notify({ title: 'Section watcher is failing', body: 'Three checks in a row failed. Look at its log.', urgent: true });
    if (once) { process.exitCode = 1; break; }
  }
  const base = cfg.pollMinutes * 60_000 * Math.min(2 ** Math.max(0, failures - 1), 6);
  await sleep(base * (0.85 + Math.random() * 0.3));
}
await ctx.close();
