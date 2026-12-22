import test from 'node:test';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { LoginFailed, login } from './login.mjs';

const KEY = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
const mock = methods => `<body><script>
const show = h => document.body.innerHTML = h; window.seen = {};
const user = () => { show('<input name="loginfmt"><input name="passwd" class="moveOffScreen" aria-hidden="true"><button id="idSIButton9">Next</button>');
  idSIButton9.onclick = () => { seen.user = document.querySelector('[name=loginfmt]').value; pass(); }; };
const pass = () => { show('<input name="passwd" type="password"><button id="idSIButton9">Sign in</button>');
  idSIButton9.onclick = () => document.querySelector('[name=passwd]').value === 'right' ? push() : document.body.insertAdjacentHTML('beforeend','<div id="passwordError">no</div>'); };
const push = () => { show('Approve 42 <a id="signInAnotherWay">other</a>'); signInAnotherWay.onclick = pick; };
const pick = () => { show('${methods}'); const o = document.querySelector('[data-value=PhoneAppOTP]'); if (o) o.onclick = code; };
const code = () => { show('<input name="otc"><button id="idSubmit_SAOTCC_Continue">Verify</button>');
  idSubmit_SAOTCC_Continue.onclick = () => { if (/^\\d{6}$/.test(document.querySelector('[name=otc]').value)) kmsi(); }; };
const kmsi = () => { show('<div id="KmsiDescription">Stay signed in?</div><button id="idSIButton9">Yes</button>');
  idSIButton9.onclick = () => location.href = 'https://tt.test/done'; };
user();
</script></body>`;

const PUSH = '<div data-value="PhoneAppNotification">push</div>';
async function attempt(t, password, methods) {
  const b = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => b.close());
  const page = await b.newPage();
  await page.route('**/*', r => r.fulfill({ contentType: 'text/html', body: r.request().url().includes('tt.test') ? 'ok' : mock(methods) }));
  await page.goto('https://login.microsoftonline.com/x');
  await login(page, { user: 'u@example.test', password, totp: KEY }, 'tt.test', 20_000);
  return page.url();
}
const opts = { concurrency: true };
test('login', opts, async t => {
  await Promise.all([
    t.test('password, code, stay signed in', async t => assert.equal(await attempt(t, 'right', PUSH + '<div data-value="PhoneAppOTP">code</div>'), 'https://tt.test/done')),
    t.test('wrong password fails once, without retrying', t => assert.rejects(attempt(t, 'wrong', PUSH), e => e instanceof LoginFailed && /rejected/.test(e.message))),
    t.test('push-only account is reported', t => assert.rejects(attempt(t, 'right', PUSH), /does not offer/)),
  ]);
});
