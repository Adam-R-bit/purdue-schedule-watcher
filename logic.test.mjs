import test from 'node:test';
import assert from 'node:assert/strict';
import { conditionMet, decide, parseAvail, scheduleChange, stillWanted } from './lib.mjs';
import { takeCreds, totp } from './login.mjs';

const ece = { course: 'ECE 20001', wanted: [
  { section: '13868-006', label: '12:30', blockedBy: ['26418-004'], blockedNote: 'move 264' },
  { section: '24561-025', label: '8:30' }] };
const run = (seats, enrolled = ['16662-023'], state = {}, now = 1e6) =>
  decide({ course: ece, enrolled, seats, state, now, remindMs: 1000 });

test('parseAvail', () => {
  assert.equal(parseAvail('0 / 458'), 0);
  assert.equal(parseAvail('132 / 459'), 132);
  assert.equal(parseAvail(''), null);
});
test('full means silent, open means alert', () => {
  assert.equal(run({ '13868-006': 0, '24561-025': 0 }).alerts.length, 0);
  assert.equal(run({ '13868-006': 0, '24561-025': 2 }).alerts.length, 1);
});
test('missing data throws', () => assert.throws(() => run({ '24561-025': 0 })));
test('reminders are throttled and reset once full', () => {
  const s = { '13868-006': 0, '24561-025': 1 };
  const a = run(s);
  assert.equal(run(s, undefined, a.state, 1e6 + 500).alerts.length, 0);
  assert.equal(run(s, undefined, a.state, 1e6 + 1500).alerts.length, 1);
  assert.deepEqual(run({ '13868-006': 0, '24561-025': 0 }, undefined, a.state).state, {});
});
test('clash is noted', () => {
  const s = { '13868-006': 1, '24561-025': 0 };
  assert.match(run(s, ['16662-023', '26418-004']).alerts[0].body, /move 264/);
  assert.doesNotMatch(run(s).alerts[0].body, /move 264/);
});
test('only better sections remain wanted', () => {
  assert.deepEqual(stillWanted(ece, ['24561-025']).map(w => w.section), ['13868-006']);
  assert.equal(stillWanted(ece, ['13868-006']).length, 0);
});

test('totp matches the RFC 6238 vector', () => assert.equal(totp('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 59_000), '287082'));
test('credentials are removed from the environment', () => {
  const env = { PURDUE_USER: 'a', PURDUE_PASSWORD: 'b', PURDUE_TOTP_SECRET: 'c' };
  assert.equal(takeCreds(env).password, 'b');
  assert.deepEqual(env, {});
});
test('anyIsFine stops at the first match', () => {
  const any = { ...ece, anyIsFine: true };
  assert.equal(stillWanted(any, ['24561-025']).length, 0);
  assert.equal(stillWanted(any, ['16662-023']).length, 2);
});
test('schedule changes are reported', () => {
  const old = ['16662-023', '25956-809'];
  assert.equal(scheduleChange(undefined, old, [ece]), null);
  assert.equal(scheduleChange(old, [...old].reverse(), [ece]), null);
  assert.match(scheduleChange(old, ['24561-025', '25956-809'], [ece]).title, /You got ECE 20001 8:30/);
  assert.match(scheduleChange(old, ['25956-809'], [ece]).title, /LEFT/);
});
test('onlyIf holds a course back', () => {
  const c = { ...ece, onlyIf: ['55491-002'] };
  assert.equal(conditionMet(c, ['26418-004']), false);
  assert.equal(conditionMet(c, ['55491-002']), true);
  assert.equal(conditionMet(ece, []), true);
});
