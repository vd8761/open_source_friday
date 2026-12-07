// node --test test/join.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { joinPage } from '../api/join.js';
import { joinQuote } from '../api/join-quote.js';
import { joinStart } from '../api/join-start.js';
import { joinResult } from '../api/join-result.js';
import { indiaDate, JOIN_MESSAGES, readJoinForm } from '../api/_join.js';

const env = {
  OSF_JOIN_PAY: 'on', OSF_CHECK_KEY: 'osf-key', RAZORPAY_KEY_ID: 'rzp_test_abc123', RAZORPAY_KEY_SECRET: 'rzp-secret',
  JOINING_WEBHOOK_SECRET: 'join-secret', ONE_BASE_URL: 'https://one.test', RAZORPAY_BASE_URL: 'https://rzp.test',
};
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const quiet = t => { const logs = []; t.mock.method(console, 'log', (...a) => logs.push(a.join(' '))); return logs; };
function mock(routes) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    for (const [pattern, reply] of routes) if (String(url).includes(pattern)) return typeof reply === 'function' ? reply(url, init) : reply.clone();
    throw new TypeError('fetch failed');
  };
  return { calls, fetchImpl };
}
const pricing = { studying: 1000, passedUnderOne: 2500, passedOverOne: 5000, gatewayPercent: 3, gatewayEnabled: true };
const quote = { tier: 'STUDYING', price: 1000, gatewayCharge: 30, total: 1030, gatewayPercent: 3 };
const form = { name: '  Asha   Raman ', email: 'Asha@Example.test', memberType: 'STUDENT', status: 'YEAR_2', passOutYear: '2028', adult: true, noRefunds: true, terms: true };

test('page: off unless OSF_JOIN_PAY=on', async t => {
  quiet(t);
  const m = mock([]);
  const r = await joinPage({ headers: {} }, { env: { ...env, OSF_JOIN_PAY: '' }, fetchImpl: m.fetchImpl });
  assert.equal(r.status, 404);
  assert.equal(m.calls.length, 0);
});

test('page: shows the three prices from One, the GST and gateway text, and the form', async t => {
  quiet(t);
  const m = mock([['one.test/api/pricing', json(200, pricing)]]);
  const r = await joinPage({ headers: { 'x-forwarded-for': '203.0.113.9' } }, { env, fetchImpl: m.fetchImpl });
  assert.equal(r.status, 200);
  for (const text of ['Join DOS Club', 'Studying in college', '₹1,000', 'Passed out less than 1 year ago', '₹2,500', 'Passed out more than 1 year ago', '₹5,000',
    'A payment gateway charge of 3% is added at payment.', '52 weeks from the day you join. No refunds.', 'Continue to payment',
    'You cannot change this after you register. It decides your price.', 'noindex, nofollow',
    // board 56
    'Membership', 'Your details', 'Fields marked * are required. This is how your certificate will be named.', 'As on your certificate',
    'Where we send your personal invitation', 'Use the Google, Microsoft or GitHub account you will sign in with.',
    'I am 18 or older.', 'I understand there are no refunds.', 'href="/terms-of-service"', 'href="/privacy-policy"',
    // board 57
    'The secure Razorpay window opens over the form. We never see your card details.', 'Total shown by Razorpay includes the charge',
    // board 58
    'Paid but no email?', 'Check spam first. Then write to', 'info@descienceosclub.com', 'Open sign in', 'Check status', 'Try again',
    'https://one.descienceosclub.com/sign-in', 'Test mode', 'Year you passed out', 'Year you will pass out']) assert.ok(r.html.includes(text), text);
  assert.doesNotMatch(r.html, /WhatsApp|College or organisation/);
  assert.equal(m.calls[0].init.headers['X-OSF-Key'], 'osf-key');
  assert.equal(m.calls[0].init.headers['X-Visitor-IP'], '203.0.113.9');
  assert.doesNotMatch(r.html, /rzp-secret|join-secret|osf-key/);
  const off = await joinPage({ headers: {} }, { env, fetchImpl: mock([['one.test/api/pricing', json(200, { ...pricing, gatewayEnabled: false })]]).fetchImpl });
  assert.ok(off.html.includes('Prices do not include GST.</div>'));
  assert.doesNotMatch(off.html, /gateway charge of/);
});

test('page: One unreachable or odd answer means no form and no payment', async t => {
  quiet(t);
  for (const routes of [[], [['one.test', json(500, {})]], [['one.test', json(200, { ...pricing, studying: '1000' })]]]) {
    const r = await joinPage({ headers: {} }, { env, fetchImpl: mock(routes).fetchImpl });
    assert.equal(r.status, 503);
    assert.ok(r.html.includes('We couldn&#39;t load the price. Try again in a minute.'));
    assert.doesNotMatch(r.html, /checkout\.razorpay\.com|Continue to payment/);
  }
});

test('quote: passes One answers through; a refused year shows One message', async t => {
  quiet(t);
  const ok = await joinQuote({ query: { passOutYear: '2028' }, headers: {} }, { env, fetchImpl: mock([['quote?passOutYear=2028', json(200, quote)]]).fetchImpl });
  assert.deepEqual(ok.body, { tier: 'STUDYING', price: 1000, gatewayCharge: 30, total: 1030, gatewayPercent: 3 });
  const bad = await joinQuote({ query: { passOutYear: '1990' }, headers: {} }, { env, fetchImpl: mock([['quote', json(422, { error: 'Enter a year between 2020 and 2032.' })]]).fetchImpl });
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error, 'Enter a year between 2020 and 2032.');
  const m = mock([]);
  assert.equal((await joinQuote({ query: { passOutYear: '20x8' }, headers: {} }, { env, fetchImpl: m.fetchImpl })).status, 422);
  assert.equal(m.calls.length, 0);
  assert.equal((await joinQuote({ query: { passOutYear: '2028' }, headers: {} }, { env, fetchImpl: mock([]).fetchImpl })).status, 503);
});

test('start: order amount is One total in paise, made on the server, with the form in the order notes', async t => {
  const logs = quiet(t);
  const m = mock([['quote?passOutYear=2028', json(200, quote)], ['rzp.test/v1/orders', json(200, { id: 'order_Join12345' })]]);
  const r = await joinStart({ method: 'POST', body: { ...form, amount: 1 }, headers: {} }, { env, fetchImpl: m.fetchImpl });
  assert.equal(r.status, 200);
  assert.equal(r.body.amount, 103000);
  assert.equal(r.body.orderId, 'order_Join12345');
  assert.equal(r.body.key, 'rzp_test_abc123');
  const order = JSON.parse(m.calls[1].init.body);
  assert.equal(order.amount, 103000);
  assert.deepEqual(order.notes, { kind: 'join', name: 'Asha Raman', email: 'asha@example.test', member_type: 'STUDENT', status: 'YEAR_2', pass_out_year: '2028', tier: 'STUDYING' });
  assert.ok(!logs.join('\n').match(/Asha|asha@/i), 'no name or email in logs');
});

test('start: form errors, refused year, missing or live keys', async t => {
  quiet(t);
  const none = mock([]);
  for (const [patch, field] of [[{ name: '' }, 'name'], [{ email: 'nope' }, 'email'], [{ status: 'YEAR_9' }, 'status'], [{ status: 'PASSED_OUT' }, 'status'], [{ memberType: '' }, 'memberType'], [{ memberType: 'CORPORATE' }, 'memberType'], [{ passOutYear: '28' }, 'passOutYear'],
    [{ adult: false }, 'consent'], [{ noRefunds: undefined }, 'consent'], [{ terms: 'yes' }, 'consent']]) {
    const r = await joinStart({ method: 'POST', body: { ...form, ...patch }, headers: {} }, { env, fetchImpl: none.fetchImpl });
    assert.equal(r.status, 422);
    assert.equal(r.body.field, field);
  }
  assert.equal(none.calls.length, 0);
  const refused = await joinStart({ method: 'POST', body: form, headers: {} }, { env, fetchImpl: mock([['quote', json(422, { error: 'Year out of range.' })]]).fetchImpl });
  assert.deepEqual(refused.body, { field: 'passOutYear', error: 'Year out of range.' });
  const live = await joinStart({ method: 'POST', body: form, headers: {} }, { env: { ...env, RAZORPAY_KEY_ID: 'rzp_live_x' }, fetchImpl: mock([['quote', json(200, quote)]]).fetchImpl });
  assert.equal(live.status, 503);
  assert.equal((await joinStart({ method: 'GET', body: form }, { env, fetchImpl: none.fetchImpl })).status, 405);
});

const ORDER = 'order_Join12345';
const PAY = 'pay_Join12345';
const notes = { kind: 'join', name: 'Asha Raman', email: 'asha@example.test', member_type: 'STUDENT', status: 'YEAR_2', pass_out_year: '2028', tier: 'STUDYING' };
const orderReply = (extra = {}) => json(200, { id: ORDER, status: 'attempted', amount: 103000, notes, ...extra });
const sig = crypto.createHmac('sha256', 'rzp-secret').update(`${ORDER}|${PAY}`).digest('hex');
const NOW = new Date('2026-12-06T20:00:00Z'); // 7 Dec in India

test('result: verified payment is reported to One with the brief body and a valid signature', async t => {
  const logs = quiet(t);
  const m = mock([['rzp.test/v1/orders/', orderReply()], ['one.test/api/webhooks/joining', json(200, { ok: true })]]);
  const r = await joinResult({ method: 'POST', body: { orderId: ORDER, outcome: 'paid', paymentId: PAY, signature: sig } }, { env, fetchImpl: m.fetchImpl, now: NOW, delayMs: 1 });
  assert.equal(r.body.result, 'PAID');
  assert.equal(r.body.title, 'Payment received');
  assert.equal(r.body.message, 'Check your email for your personal invitation. Open it and sign in with that account.');
  const report = m.calls.find(c => c.url.endsWith('/api/webhooks/joining'));
  assert.deepEqual(JSON.parse(report.init.body), { paymentRef: PAY, name: 'Asha Raman', email: 'asha@example.test', status: 'YEAR_2', amountRupees: 1030, paidOn: '2026-12-07', passOutYear: 2028, tier: 'STUDYING', memberType: 'STUDENT' });
  assert.equal(report.init.headers['x-joining-signature'], crypto.createHmac('sha256', 'join-secret').update(report.init.body).digest('hex'));
  assert.equal(report.init.headers['X-OSF-Key'], undefined);
  assert.ok(!logs.join('\n').match(/Asha|asha@|pay_Join/i));
});

test('result: 409 from One shows the already-a-member message', async t => {
  quiet(t);
  const r = await joinResult({ method: 'POST', body: { orderId: ORDER, outcome: 'paid', paymentId: PAY, signature: sig } },
    { env, fetchImpl: mock([['rzp.test/v1/orders/', orderReply()], ['one.test', json(409, { error: 'exists' })]]).fetchImpl, delayMs: 1 });
  assert.equal(r.body.result, 'ALREADY_MEMBER');
  assert.equal(`${r.body.title} ${r.body.message}`, 'This email already has an account. Sign in to DOS Club One to renew.');
  assert.equal(r.body.paymentRef, PAY);
});

test('result: One down after retries gives do-not-pay-again and logs the payment id only', async t => {
  const logs = quiet(t);
  let tries = 0;
  const r = await joinResult({ method: 'POST', body: { orderId: ORDER, outcome: 'paid', paymentId: PAY, signature: sig } },
    { env, fetchImpl: mock([['rzp.test/v1/orders/', orderReply()], ['one.test', () => { tries += 1; return json(503, {}); }]]).fetchImpl, delayMs: 1 });
  assert.equal(tries, 4);
  assert.equal(r.body.result, 'PENDING');
  assert.equal(r.body.title, 'We are confirming your payment');
  assert.equal(r.body.message, 'Do not pay again. We will email you within 30 minutes.');
  assert.equal(r.body.paymentRef, PAY);
  assert.ok(logs.some(l => l.includes(PAY)));
  assert.ok(!logs.join('\n').match(/Asha|asha@/i));
});

test('result: wrong signature, cancelled and failed are never reported', async t => {
  quiet(t);
  for (const [body, expected] of [
    [{ orderId: ORDER, outcome: 'paid', paymentId: PAY, signature: 'f'.repeat(64) }, 'PENDING'],
    [{ orderId: ORDER, outcome: 'cancelled' }, 'CANCELLED'],
    [{ orderId: ORDER, outcome: 'failed' }, 'NOT_PAID'],
  ]) {
    const m = mock([['rzp.test/v1/orders/', orderReply()], ['one.test', json(200, { ok: true })]]);
    const r = await joinResult({ method: 'POST', body }, { env, fetchImpl: m.fetchImpl, delayMs: 1 });
    assert.equal(r.body.result, expected);
    if (expected === 'NOT_PAID') assert.equal(r.body.message, JOIN_MESSAGES.notPaid.text);
    assert.ok(!m.calls.some(c => c.url.includes('one.test')));
  }
});

test('result: a paid order still reports PAID after the window was closed; a non-join order is refused', async t => {
  quiet(t);
  const m = mock([['/payments', json(200, { items: [{ id: 'pay_Captured1234', status: 'captured' }] })], ['rzp.test/v1/orders/', orderReply({ status: 'paid' })], ['one.test', json(200, { ok: true })]]);
  const r = await joinResult({ method: 'POST', body: { orderId: ORDER, outcome: 'cancelled' } }, { env, fetchImpl: m.fetchImpl, delayMs: 1 });
  assert.equal(r.body.result, 'PAID');
  assert.equal(JSON.parse(m.calls.at(-1).init.body).paymentRef, 'pay_Captured1234');
  const renewalOrder = await joinResult({ method: 'POST', body: { orderId: ORDER, outcome: 'cancelled' } },
    { env, fetchImpl: mock([['rzp.test/v1/orders/', json(200, { id: ORDER, amount: 1, notes: { renewal_ref: 'x' } })]]).fetchImpl });
  assert.equal(renewalOrder.status, 400);
});

test('result: Check status (paid, no signature) reports once Razorpay says paid, else stays pending', async t => {
  quiet(t);
  const waiting = mock([['rzp.test/v1/orders/', orderReply()], ['one.test', json(200, { ok: true })]]);
  assert.equal((await joinResult({ method: 'POST', body: { orderId: ORDER, outcome: 'paid' } }, { env, fetchImpl: waiting.fetchImpl, delayMs: 1 })).body.result, 'PENDING');
  assert.ok(!waiting.calls.some(c => c.url.includes('one.test')));
  const paid = mock([['/payments', json(200, { items: [{ id: PAY, status: 'captured' }] })], ['rzp.test/v1/orders/', orderReply({ status: 'paid' })], ['one.test', json(200, { ok: true })]]);
  const r = await joinResult({ method: 'POST', body: { orderId: ORDER, outcome: 'paid' } }, { env, fetchImpl: paid.fetchImpl, delayMs: 1 });
  assert.equal(r.body.result, 'PAID');
  assert.equal(r.body.paymentRef, PAY);
});

test('quote and start pass the Year of study to One; One 422 message is shown (DC-213)', async t => {
  quiet(t);
  const m = mock([['quote', json(422, { error: 'Passed out cannot be a year after this year.' })]]);
  const r = await joinQuote({ query: { passOutYear: '2030', status: 'PASSED_OUT' }, headers: {} }, { env, fetchImpl: m.fetchImpl });
  assert.equal(r.status, 422);
  assert.equal(r.body.error, 'Passed out cannot be a year after this year.');
  assert.ok(m.calls[0].url.endsWith('/api/pricing/quote?passOutYear=2030&status=PASSED_OUT'));
  const junk = mock([['quote', json(200, quote)]]);
  await joinQuote({ query: { passOutYear: '2028', status: 'x&y=1' }, headers: {} }, { env, fetchImpl: junk.fetchImpl });
  assert.ok(junk.calls[0].url.endsWith('/api/pricing/quote?passOutYear=2028'), 'unknown status is not sent');
  const s = mock([['quote', json(200, quote)], ['rzp.test/v1/orders', json(200, { id: 'order_Join12345' })]]);
  await joinStart({ method: 'POST', body: form, headers: {} }, { env, fetchImpl: s.fetchImpl });
  assert.ok(s.calls[0].url.endsWith('passOutYear=2028&status=YEAR_2'));
});

test('result: older order without year or tier notes still reports, without those keys', async t => {
  quiet(t);
  const { pass_out_year, tier, member_type, ...older } = notes;
  const m = mock([['rzp.test/v1/orders/', orderReply({ notes: older })], ['one.test', json(200, { ok: true })]]);
  await joinResult({ method: 'POST', body: { orderId: ORDER, outcome: 'paid', paymentId: PAY, signature: sig } }, { env, fetchImpl: m.fetchImpl, delayMs: 1 });
  const body = JSON.parse(m.calls.find(c => c.url.includes('one.test')).init.body);
  assert.equal('passOutYear' in body || 'tier' in body || 'memberType' in body, false);
});

test('form: jobseeker and employee are always Passed out; the choice goes on the order only', async t => {
  quiet(t);
  for (const memberType of ['JOBSEEKER', 'EMPLOYEE']) {
    const v = readJoinForm({ ...form, memberType, status: 'YEAR_1' });
    assert.equal(v.value.status, 'PASSED_OUT', 'browser status ignored');
    const m = mock([['quote', json(200, { ...quote, tier: 'UNDER_1Y', price: 2500, gatewayCharge: 75, total: 2575 })], ['rzp.test/v1/orders', json(200, { id: 'order_Join12345' })]]);
    const r = await joinStart({ method: 'POST', body: { ...form, memberType, passOutYear: '2025' }, headers: {} }, { env, fetchImpl: m.fetchImpl });
    assert.equal(r.status, 200);
    assert.ok(m.calls[0].url.endsWith('passOutYear=2025&status=PASSED_OUT'));
    const notes = JSON.parse(m.calls[1].init.body).notes;
    assert.equal(notes.member_type, memberType);
    assert.equal(notes.status, 'PASSED_OUT');
  }
});

test('page: I am a choice with student, jobseeker, employee; study years without Passed out', async t => {
  quiet(t);
  const r = await joinPage({ headers: {} }, { env, fetchImpl: mock([['one.test/api/pricing', json(200, pricing)]]).fetchImpl });
  for (const text of ['I am a', '<option value="STUDENT">Student</option>', '<option value="JOBSEEKER">Jobseeker</option>', '<option value="EMPLOYEE">Employee</option>', 'id="f-status" hidden']) assert.ok(r.html.includes(text), text);
  assert.doesNotMatch(r.html, /<option value="PASSED_OUT">/);
});

test('helpers: form clean-up and India date', () => {
  assert.deepEqual(readJoinForm(form).value, { name: 'Asha Raman', email: 'asha@example.test', memberType: 'STUDENT', status: 'YEAR_2', passOutYear: '2028' });
  assert.equal(indiaDate(new Date('2026-12-06T18:29:00Z')), '2026-12-06');
  assert.equal(indiaDate(new Date('2026-12-06T18:31:00Z')), '2026-12-07');
});
