import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { openSchedule, readSeats } from './scrape.mjs';

const mock = `<button aria-label="New Course" onclick="d.style.display='block'">New Course</button>
<button onclick="window.bad=1">Submit Schedule</button>
<table><tr><td></td><td>ECE</td><td>20001</td><td>Lec</td><td>16662-023</td><td>133 / 459</td><td><table><tr><td>mail</td><td>K Kim</td></tr></table></td></tr><tr><td></td><td></td><td></td><td>Rec</td><td class="text-gray">28889-020</td></tr></table>
<div id="d" class="gwt-DialogBox unitime-CourseFinderDialog" style="display:none"><a class="close" onclick="d.style.display='none'">x</a>
<input aria-label="Course Finder Filter. Enter" oninput="const ok=this.value==='ECE 20001';l.style.display='none';setTimeout(()=>c.style.display=ok?'':'none',200)">
<button onclick="window.bad=1">Select</button>
<table id="c" style="display:none"><tr><td>ECE</td><td>20001</td><td>133 / 1372</td></tr></table>
<div aria-label="Tab 2 of 2: List of classes, press enter to select" onclick="setTimeout(()=>l.style.display='',200)">List of classes</div>
<table id="l" style="display:none"><tr><td></td><td>Lec</td><td>13868-006</td><td>0 / 458</td></tr><tr><td></td><td>Lec</td><td>24561-025</td><td>3 / 455</td></tr></table></div>`;

test('browser flow', async t => {
  const b = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => b.close());
  const page = await b.newPage();
  await page.route('**/*', r => r.fulfill({ contentType: 'text/html', body: mock }));
  assert.deepEqual(await openSchedule(page, 'https://tt.test/s'), ['16662-023']);
  assert.deepEqual(await readSeats(page, 'ECE 20001', ['13868-006', '24561-025']), { '13868-006': 0, '24561-025': 3 });
  assert.equal((await readSeats(page, 'ECE 20001', ['24561-025'], 5000))['24561-025'], 3); // again, with old text in the box
  assert.equal(await page.evaluate(() => window.bad), undefined);
  await assert.rejects(readSeats(page, 'ECE 20001', ['99999-001'], 1500), /did not appear/);
});
