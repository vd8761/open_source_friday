const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { sendViaOne, emailKey } = require('../one-email');
const { createCodeMailer } = require('../lounge');
const { createPitchAlert } = require('../admin-alerts');
const { createSpeakerReceiptWorker } = require('../speaker-receipts');

const SECRET = 'test-secret';
const env = { OSF_EMAIL_VIA_ONE: 'on', JOINING_WEBHOOK_SECRET: SECRET, SENDER_API_TOKEN: 'sender-token' };
// A pretend One: records each call and answers with the next reply (default 202 ok).
function fakeOne(replies = []) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init.headers, raw: init.body, body: JSON.parse(init.body) });
    const r = replies.length ? replies.shift() : { status: 202, body: { ok: true, id: 'em_1' } };
    if (r === 'network') throw new Error('socket hang up');
    return { ok: r.status < 300, status: r.status, json: async () => r.body || {} };
  };
  return { calls, fetchImpl };
}
const sig = raw => crypto.createHmac('sha256', SECRET).update(raw).digest('hex');

test('sendViaOne signs the exact raw body and posts to One', async () => {
  const one = fakeOne();
  const r = await sendViaOne({ template: 'osf_lounge_code', to: 'a@example.com', toName: ' Asha ', data: { code: '012345', episode: 4, expiresInMinutes: 10 }, idempotencyKey: 'osf-lounge-abcdefgh' }, { env, fetchImpl: one.fetchImpl });
  assert.deepEqual(r, { outcome: 'sent', status: 202, id: 'em_1' });
  assert.equal(one.calls[0].url, 'https://one.descienceosclub.com/api/osf/email');
  assert.equal(one.calls[0].headers['x-osf-email-signature'], sig(one.calls[0].raw));
  assert.equal(one.calls[0].body.toName, 'Asha');
});

test('sendViaOne retries network errors and 5xx, not 4xx; 422 is suppressed', async () => {
  let one = fakeOne(['network', { status: 503 }, { status: 202, body: { ok: true, id: 'x' } }]);
  assert.equal((await sendViaOne({ template: 't', to: 'a@b.co', data: {}, idempotencyKey: 'k'.repeat(8) }, { env, fetchImpl: one.fetchImpl, delayMs: 0 })).outcome, 'sent');
  assert.equal(one.calls.length, 3);
  assert.ok(one.calls.every(c => c.raw === one.calls[0].raw), 'retries reuse the same body and key');
  one = fakeOne([{ status: 502 }, { status: 502 }, { status: 502 }]);
  assert.equal((await sendViaOne({ template: 't', to: 'a@b.co', data: {}, idempotencyKey: 'k'.repeat(8) }, { env, fetchImpl: one.fetchImpl, delayMs: 0 })).outcome, 'unknown');
  one = fakeOne([{ status: 400 }]);
  assert.equal((await sendViaOne({ template: 't', to: 'a@b.co', data: {}, idempotencyKey: 'k'.repeat(8) }, { env, fetchImpl: one.fetchImpl, delayMs: 0 })).outcome, 'rejected');
  assert.equal(one.calls.length, 1);
  one = fakeOne([{ status: 422, body: { ok: false, error: 'suppressed' } }]);
  assert.equal((await sendViaOne({ template: 't', to: 'a@b.co', data: {}, idempotencyKey: 'k'.repeat(8) }, { env, fetchImpl: one.fetchImpl, delayMs: 0 })).outcome, 'suppressed');
  await assert.rejects(sendViaOne({ template: 't', to: 'a@b.co', data: {}, idempotencyKey: 'k'.repeat(8) }, { env: { OSF_EMAIL_VIA_ONE: 'on' }, fetchImpl: one.fetchImpl }));
});

test('emailKey is stable, hides its inputs and fits One (8 to 120 characters)', () => {
  const k = emailKey('lounge', 'a@example.com', 4, '012345');
  assert.equal(k, emailKey('lounge', 'a@example.com', 4, '012345'));
  assert.notEqual(k, emailKey('lounge', 'a@example.com', 4, '012346'));
  assert.ok(k.length >= 8 && k.length <= 120 && !k.includes('example'));
});

test('lounge code goes through One with the template facts; Sender is not called', async () => {
  const one = fakeOne();
  assert.equal(await createCodeMailer({ env: { ...env, ENABLE_EMAIL_CODES: 'true' }, flags: { production: true }, fetchImpl: one.fetchImpl })('A@Example.com', 'Asha', '012345', 7), true);
  assert.equal(one.calls.length, 1);
  assert.equal(one.calls[0].body.template, 'osf_lounge_code');
  assert.deepEqual(one.calls[0].body.data, { code: '012345', episode: 7, expiresInMinutes: 10 });
  assert.match(one.calls[0].body.idempotencyKey, /^osf-lounge-[0-9a-f]{32}$/);
  const bad = fakeOne([{ status: 422 }]);
  await assert.rejects(createCodeMailer({ env: { ...env, ENABLE_EMAIL_CODES: 'true' }, flags: { production: true }, fetchImpl: bad.fetchImpl, delayMs: 0 })('a@example.com', 'Asha', '012345', 7), /One did not accept/);
});

test('flag off keeps Sender.net for the lounge code (rollback)', async () => {
  const one = fakeOne([{ status: 200, body: { success: true } }]);
  await createCodeMailer({ env: { ...env, OSF_EMAIL_VIA_ONE: '', ENABLE_EMAIL_CODES: 'true' }, flags: { production: true }, fetchImpl: one.fetchImpl })('a@example.com', 'Asha', '012345', 7);
  assert.equal(one.calls[0].url, 'https://api.sender.net/v2/message/send');
});

test('pitch alert: one One call per admin, https admin link, stable key per pitch and admin', async () => {
  const one = fakeOne();
  const alert = createPitchAlert({ env: { ...env, PITCH_ALERT_EMAIL: 'team@example.com, other@example.com', PUBLIC_APP_URL: 'https://osf.example' }, flags: { production: true }, fetchImpl: one.fetchImpl, delayMs: 0 });
  assert.equal(await alert({ id: 12, title: ' On-call ', name: 'Asha', email: 'asha@example.com' }), 2);
  assert.deepEqual(one.calls.map(c => c.body.to), ['team@example.com', 'other@example.com']);
  assert.deepEqual(one.calls[0].body.data, { pitchTitle: 'On-call', speakerName: 'Asha', adminUrl: 'https://osf.example/admin/speaker-applications/12' });
  assert.notEqual(one.calls[0].body.idempotencyKey, one.calls[1].body.idempotencyKey);
  assert.equal(one.calls[0].body.template, 'osf_speaker_pitch_alert');
  const none = fakeOne();
  assert.equal(await createPitchAlert({ env: { ...env, PITCH_ALERT_EMAIL: 'team@example.com', PUBLIC_APP_URL: 'http://localhost:3000' }, flags: { production: true }, fetchImpl: none.fetchImpl })({ id: 1, title: 'x', name: 'y' }), 0);
  assert.equal(none.calls.length, 0, 'One needs an https admin link');
});

// A tiny pretend database for the receipt worker: one pending pitch.
function fakePool(pitch) {
  const updates = [];
  let claimed = false;
  return { updates, query: async (sql, params) => {
    if (/SET thank_you_status='sending'/.test(sql)) { if (claimed) return { rows: [] }; claimed = true; return { rows: [pitch] }; }
    if (/SET thank_you_status=\$2/.test(sql)) updates.push(params);
    return { rows: [] };
  } };
}

test('speaker pitch receipt goes through One, keyed by pitch id; outcomes map to the admin status', async () => {
  const pitch = { id: 41, email: ' asha@example.com ', name: 'Asha', title: 'On-call' };
  for (const [reply, status] of [[undefined, 'sent'], [{ status: 422 }, 'failed'], [{ status: 400 }, 'failed'], [{ status: 502 }, 'unknown']]) {
    const pool = fakePool(pitch);
    const one = fakeOne(reply ? [reply, reply, reply] : []);
    await createSpeakerReceiptWorker({ pool, env: { ...env, ENABLE_SPEAKER_THANK_YOU: 'true' }, flags: { production: true }, fetchImpl: one.fetchImpl, delayMs: 0 })();
    assert.equal(pool.updates[0][1], status);
    assert.equal(one.calls[0].body.template, 'osf_speaker_pitch_received');
    assert.equal(one.calls[0].body.to, 'asha@example.com');
    assert.deepEqual(one.calls[0].body.data, { name: 'Asha', pitchTitle: 'On-call' });
    assert.equal(one.calls[0].body.idempotencyKey, emailKey('pitch-received', 41));
  }
});
