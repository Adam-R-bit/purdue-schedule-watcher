// Signs in to Purdue's Microsoft page with credentials from the environment.
import { createHmac } from 'node:crypto';

export const LOGIN_HOST = 'login.microsoftonline.com';
export class LoginFailed extends Error {}

export function takeCreds(env = process.env) {
  const c = { user: env.PURDUE_USER, password: env.PURDUE_PASSWORD, totp: env.PURDUE_TOTP_SECRET };
  // Remove them so the browser process doesn't inherit them.
  for (const k of ['PURDUE_USER', 'PURDUE_PASSWORD', 'PURDUE_TOTP_SECRET']) delete env[k];
  return c.user && c.password && c.totp ? c : null;
}

export function totp(secret, ms = Date.now()) {
  const clean = secret.replace(/[\s=-]/g, '').toUpperCase();
  let bits = '';
  for (const ch of clean) {
    const v = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(ch);
    if (v < 0) throw new LoginFailed('the MFA key is not valid base32');
    bits += v.toString(2).padStart(5, '0');
  }
  const key = Buffer.from(bits.match(/.{8}/g).map(b => parseInt(b, 2)));
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(Math.floor(ms / 30_000)));
  const h = createHmac('sha1', key).update(msg).digest();
  const n = h.readUInt32BE(h[19] & 15) & 0x7fffffff;
  return String(n % 1e6).padStart(6, '0');
}

const shown = (page, sel) => page.locator(sel).first().isVisible().catch(() => false);
// Microsoft keeps inactive fields on the page, parked off screen.
const field = n => `input[name="${n}"]:not([aria-hidden="true"]):not(.moveOffScreen)`;

export async function login(page, creds, appHost, timeout = 90_000) {
  const done = new Set();
  const step = async (name, act) => {
    if (done.has(name)) return;
    // Playwright errors can quote typed text, so never pass them on.
    try { await act(); } catch { throw new LoginFailed(`could not complete the ${name} step`); }
    done.add(name);
  };
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const host = new URL(page.url()).host;
    if (host === appHost) return;
    if (host === LOGIN_HOST) {
      if (await shown(page, '#usernameError, #passwordError, #i0116Error, #i0118Error')) throw new LoginFailed('username or password was rejected');
      if (await shown(page, '#idSpan_SAOTCC_Error_OTC')) throw new LoginFailed('the MFA code was rejected');
      if (await shown(page, '#KmsiDescription, #KmsiCheckboxField')) {
        await step('stay signed in', () => page.locator('#idSIButton9').click({ timeout: 5000 }));
      } else if (await shown(page, field('otc'))) {
        await step('MFA code', async () => {
          const left = 30_000 - Date.now() % 30_000;
          if (left < 5000) await page.waitForTimeout(left + 500);
          await page.locator(field('otc')).fill(totp(creds.totp), { timeout: 5000 });
          await page.locator('#idSubmit_SAOTCC_Continue').click({ timeout: 5000 });
        });
      } else if (await shown(page, '[data-value="PhoneAppOTP"]')) {
        await step('MFA method', () => page.locator('[data-value="PhoneAppOTP"]').first().click({ timeout: 5000 }));
      } else if (await shown(page, '[data-value^="PhoneApp"], [data-value$="SMS"], [data-value^="TwoWayVoice"]')) {
        throw new LoginFailed('this account does not offer authenticator-app codes, only push or phone');
      } else if (await shown(page, '#signInAnotherWay')) {
        await step('other MFA method', () => page.locator('#signInAnotherWay').click({ timeout: 5000 }));
      } else if (await shown(page, field('passwd'))) {
        await step('password', async () => {
          await page.locator(field('passwd')).fill(creds.password, { timeout: 5000 });
          await page.locator('#idSIButton9').click({ timeout: 5000 });
        });
      } else if (await shown(page, field('loginfmt'))) {
        await step('username', async () => {
          await page.locator(field('loginfmt')).fill(creds.user, { timeout: 5000 });
          await page.locator('#idSIButton9').click({ timeout: 5000 });
        });
      } else if (await shown(page, '#otherTile')) {
        await step('account picker', () => page.locator('#otherTile').click({ timeout: 5000 }));
      }
    }
    await page.waitForTimeout(400);
  }
  throw new LoginFailed(`sign-in timed out after: ${[...done].join(', ') || 'no steps'}`);
}
