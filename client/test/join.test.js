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
const form = { name: '  Asha   Raman ', email: 'Asha@Example.test', status: 'YEAR_2', passOutYear: '2028' };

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
    'You cannot change this after you register. It decides your price.', 'noindex, nofollow']) assert.ok(r.html.includes(text), text);
  assert.equal(m.calls[0].init.headers['X-OSF-Key'], 'osf-key');
  assert.equal(m.calls[0].init.headers['X-Visitor-IP'], '203.0.113.9');
  assert.doesNotMatch(r.html, /rzp-secret|join-secret|osf-key/);
  const off = await joinPage({ headers: {} }, { env, fetchImpl: mock([['one.test/api/pricing', json(200, { ...pricing, gatewayEnabled: false })]]).fetchImpl });
  assert.ok(off.html.includes('Prices do not include GST. 52 weeks'));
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
  assert.deepEqual(ok.body, { price: 1000, gatewayCharge: 30, total: 1030, gatewayPercent: 3 });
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
  assert.deepEqual(order.notes, { kind: 'join', name: 'Asha Raman', email: 'asha@example.test', status: 'YEAR_2', pass_out_year: '2028', tier: 'STUDYING' });
  assert.ok(!logs.join('\n').match(/Asha|asha@/i), 'no name or email in logs');
});

test('start: form errors, refused year, missing or live keys', async t => {
  quiet(t);
  const none = mock([]);
  for (const [patch, field] of [[{ name: '' }, 'name'], [{ email: 'nope' }, 'email'], [{ status: 'YEAR_9' }, 'status'], [{ passOutYear: '28' }, 'passOutYear']]) {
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
const notes = { kind: 'join', name: 'Asha Raman', email: 'asha@example.test', status: 'YEAR_2', pass_out_year: '2028', tier: 'STUDYING' };
const orderReply = (extra = {}) => json(200, { id: ORDER, status: 'attempted', amount: 103000, notes, ...extra });
const sig = crypto.createHmac('sha256', 'rzp-secret').update(`${ORDER}|${PAY}`).digest('hex');
const NOW = new Date('2026-12-06T20:00:00Z'); // 7 Dec in India

test('result: verified payment is reported to One with the brief body and a valid signature', async t => {
  const logs = quiet(t);
  const m = mock([['rzp.test/v1/orders/', orderReply()], ['one.test/api/webhooks/joining', json(200, { ok: true })]]);
  const r = await joinResult({ method: 'POST', body: { orderId: ORDER, outcome: 'paid', paymentId: PAY, signature: sig } }, { env, fetchImpl: m.fetchImpl, now: NOW, delayMs: 1 });
  assert.equal(r.body.result, 'PAID');
  assert.equal(r.body.message, JOIN_MESSAGES.paid);
  const report = m.calls.find(c => c.url.endsWith('/api/webhooks/joining'));
  assert.deepEqual(JSON.parse(report.init.body), { paymentRef: PAY, name: 'Asha Raman', email: 'asha@example.test', status: 'YEAR_2', amountRupees: 1030, paidOn: '2026-12-07' });
  assert.equal(report.init.headers['x-joining-signature'], crypto.createHmac('sha256', 'join-secret').update(report.init.body).digest('hex'));
  assert.equal(report.init.headers['X-OSF-Key'], undefined);
  assert.ok(!logs.join('\n').match(/Asha|asha@|pay_Join/i));
});

test('result: 409 from One shows the already-a-member message', async t => {
  quiet(t);
  const r = await joinResult({ method: 'POST', body: { orderId: ORDER, outcome: 'paid', paymentId: PAY, signature: sig } },
    { env, fetchImpl: mock([['rzp.test/v1/orders/', orderReply()], ['one.test', json(409, { error: 'exists' })]]).fetchImpl, delayMs: 1 });
  assert.equal(r.body.result, 'ALREADY_MEMBER');
  assert.equal(r.body.message, 'This email already has an account. Sign in to DOS Club One to renew.');
  assert.equal(r.body.paymentRef, PAY);
});

test('result: One down after retries gives do-not-pay-again and logs the payment id only', async t => {
  const logs = quiet(t);
  let tries = 0;
  const r = await joinResult({ method: 'POST', body: { orderId: ORDER, outcome: 'paid', paymentId: PAY, signature: sig } },
    { env, fetchImpl: mock([['rzp.test/v1/orders/', orderReply()], ['one.test', () => { tries += 1; return json(503, {}); }]]).fetchImpl, delayMs: 1 });
  assert.equal(tries, 4);
  assert.equal(r.body.result, null);
  assert.equal(r.body.message, JOIN_MESSAGES.unconfirmed);
  assert.ok(logs.some(l => l.includes(PAY)));
  assert.ok(!logs.join('\n').match(/Asha|asha@/i));
});

test('result: wrong signature, cancelled and failed are never reported', async t => {
  quiet(t);
  for (const [body, expected] of [
    [{ orderId: ORDER, outcome: 'paid', paymentId: PAY, signature: 'f'.repeat(64) }, null],
    [{ orderId: ORDER, outcome: 'cancelled' }, 'CANCELLED'],
    [{ orderId: ORDER, outcome: 'failed' }, 'NOT_PAID'],
  ]) {
    const m = mock([['rzp.test/v1/orders/', orderReply()], ['one.test', json(200, { ok: true })]]);
    const r = await joinResult({ method: 'POST', body }, { env, fetchImpl: m.fetchImpl, delayMs: 1 });
    assert.equal(r.body.result, expected);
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

test('helpers: form clean-up and India date', () => {
  assert.deepEqual(readJoinForm(form).value, { name: 'Asha Raman', email: 'asha@example.test', status: 'YEAR_2', passOutYear: '2028' });
  assert.equal(indiaDate(new Date('2026-12-06T18:29:00Z')), '2026-12-06');
  assert.equal(indiaDate(new Date('2026-12-06T18:31:00Z')), '2026-12-07');
});
