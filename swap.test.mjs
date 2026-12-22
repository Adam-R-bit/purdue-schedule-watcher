import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { pickOption, swap } from './swap.mjs';

const row = (n, section, red = false) => ({ cells: [n, 'ECE', '1', 'Lec', section], red });
test('only a clean one-for-one option is picked', () => {
  assert.equal(pickOption([row('1.', '30112-188'), row('', '55491-002'), row('2.', '55491-002')], '55491-002'), 2);
  assert.equal(pickOption([row('1.', '30112-188'), row('', '55491-002')], '55491-002'), -1);
  assert.equal(pickOption([row('1.', '55491-002', true)], '55491-002'), -1);
  assert.equal(pickOption([], '55491-002'), -1);
});

// A small stand-in for UniTime. `srv` is the server's copy of the registration.
const html = (srv, o) => `<body><button aria-label="New Course">New Course</button>
<table id="s"></table><button aria-label="Submit Schedule" onclick="submit()">Submit Schedule</button><div id="m"></div>
<div id="b" class="unitime-SuggestionsBox" style="display:none"><input class="gwt-SuggestBox"><button onclick="search()">Search</button><button onclick="fetch('/drop')">Drop ECE</button><table id="a"></table></div>
<script>let cur=${JSON.stringify(srv.enrolled)}, gone=[];
const mail='<td><table><tr><td>@</td><td>S Uslu</td></tr></table></td>';
const draw=()=>{s.innerHTML=cur.map(x=>'<tr onclick="b.style.display=\\'\\'"><td></td><td>ECE</td><td>1</td><td>Lec</td><td>'+x+'</td>'+mail+'</tr>').join('')+gone.map(x=>'<tr><td></td><td></td><td></td><td></td><td class="text-gray">'+x+'</td></tr>').join('')};draw();
const search=()=>setTimeout(()=>{const t=document.querySelector('.gwt-SuggestBox').value.replace('name:','');
 a.innerHTML=${o.offer === false} ? '' : '<tr onclick="pick(\\''+t+'\\')"><td>1.</td><td>ECE</td><td>1</td><td>Lec</td><td>'+t+'</td>'+mail+'</tr>'},200);
const pick=t=>{b.style.display='none';cur=cur.map(x=>x==='OLD'?t:x);gone=['OLD'];if(${!!o.extra})cur=cur.slice(1);draw()};
const send=()=>fetch('/submit',{method:'POST',body:JSON.stringify(cur)}).then(r=>r.text()).then(t=>m.innerText=t);
const submit=()=>{const c=${JSON.stringify(o.confirm ?? '')};if(!c)return send();
 m.innerHTML='<div class="unitime-CourseRequestsConfirmationDialog"><div class="course-message">'+c+'</div></div>';
 document.onkeydown=e=>{if(e.key==='Enter'){m.innerHTML='';send()}}};
</script></body>`.replaceAll('OLD', '26418-004');

const START = ['25956-809', '26418-004', '16662-023'];
const DONE = ['25956-809', '55491-002', '16662-023'];
async function run(b, o) {
  const srv = { enrolled: START, submits: 0, drops: 0 };
  const page = await (await b.newContext()).newPage();
  await page.route('**/*', r => {
    const u = r.request().url();
    if (u.endsWith('/drop')) srv.drops++;
    if (u.endsWith('/submit')) { srv.submits++; const [next, msg] = o.server(JSON.parse(r.request().postData())); srv.enrolled = next; return r.fulfill({ body: msg }); }
    return r.fulfill({ contentType: 'text/html', body: html(srv, o) });
  });
  let marked = 0;
  const res = await swap(page, 'https://tt.test/s', { from: '26418-004', to: '55491-002' }, () => marked++, 3000);
  assert.equal(srv.drops, 0);
  assert.equal(marked >= srv.submits, true);
  return { ...res, submits: srv.submits };
}
const ok = next => [next, 'Success!'];
const cases = {
  'success': [{ server: ok }, 'swapped', 1, DONE],
  'seat taken first': [{ server: () => [START, 'Registration failed: not available'] }, 'unchanged', 1, START],
  'add rejected but old section lost': [{ server: () => [['25956-809', '16662-023'], 'Success!'] }, 'damaged', 1],
  'false success message': [{ server: () => [START, 'Success!'] }, 'unchanged', 1, START],
  'section not offered': [{ offer: false, server: ok }, 'aborted', 0, START],
  'preview drops another class': [{ extra: true, server: ok }, 'aborted', 0, START],
  'drop warning': [{ confirm: 'Course MA 26100 will be dropped.', server: ok }, 'aborted', 0, START],
  'travel warning': [{ confirm: 'Course ECE 20001 will have a long travel time.', server: ok }, 'swapped', 1, DONE],
};
test('swap', async t => {
  const b = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => b.close());
  await Promise.all(Object.entries(cases).map(([name, [o, status, submits, enrolled]]) => t.test(name, async () => {
    const r = await run(b, o);
    assert.equal(r.status, status, r.reason);
    assert.equal(r.submits, submits);
    if (enrolled) assert.deepEqual(r.enrolled, enrolled);
  })));
});
