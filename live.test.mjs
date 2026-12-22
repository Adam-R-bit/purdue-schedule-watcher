import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { LoginNeeded, openSchedule } from './scrape.mjs';

test('real logged-out page is detected', async t => {
  const b = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => b.close());
  await assert.rejects(openSchedule(await b.newPage(), 'https://timetable.mypurdue.purdue.edu/Timetabling/sectioning'), LoginNeeded);
});
