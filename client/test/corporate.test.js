// node --test test/corporate.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { corporatePage } from '../api/join-corporate.js';
import { corporateStart } from '../api/corporate-start.js';
import { corporateResult } from '../api/corporate-result.js';
import { joinPage } from '../api/join.js';
import { corporateQuote, readCorporateForm } from '../api/_corporate.js';

const env = {
  OSF_CORPORATE_PAY: 'on', OSF_JOIN_PAY: 'on', OSF_CHECK_KEY: 'osf-key', JOINING_WEBHOOK_SECRET: 'corp-secret',
  RAZORPAY_KEY_ID: 'rzp_test_abc123', RAZORPAY_KEY_SECRET: 'rzp-secret', ONE_BASE_URL: 'https://one.test', RAZORPAY_BASE_URL: 'https://rzp.test',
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
const pricing = { corporate: 25000, studying: 1000, passedUnderOne: 2500, passedOverOne: 5000, gatewayPercent: 3, gatewayEnabled: true };
const { corporate, ...pricingWithoutCorporate } = pricing;
const form = { company: ' Acme   Tech ', contact: 'Ravi Kumar', email: 'HR@Acme.test', mobile: '+91 98765 43210', gstin: '29abcde1234f1z5', noRefunds: true, terms: true };

test('page: off unless OSF_CORPORATE_PAY=on; no corporate price from One means no payment', async t => {
  quiet(t);
  const m = mock([]);
  assert.equal((await corporatePage({ headers: {} }, { env: { ...env, OSF_CORPORATE_PAY: '' }, fetchImpl: m.fetchImpl })).status, 404);
  assert.equal(m.calls.length, 0);
  for (const body of [pricingWithoutCorporate, { ...pricing, corporate: 0 }, { ...pricing, corporate: '25000' }, { ...pricing, corporate: 25000.5 }, { ...pricing, gatewayEnabled: 'yes' }]) {
    const r = await corporatePage({ headers: {} }, { env, fetchImpl: mock([['pricing', json(200, body)]]).fetchImpl });
    assert.equal(r.status, 503);
    assert.doesNotMatch(r.html, /Continue to payment/);
  }
});

test('page: One corporate price plus the gateway charge, fields and phase 2 note', async t => {
  quiet(t);
  const m = mock([['one.test/api/pricing', json(200, pricing)]]);
  const r = await corporatePage({ headers: {} }, { env, fetchImpl: m.fetchImpl });
  assert.equal(r.status, 200);
  assert.equal(m.calls[0].init.headers['X-OSF-Key'], 'osf-key');
  for (const text of ['Support DOS Club as a company', 'Supporting member', 'Company supporting member', '₹25,000', '₹25,000.00', '+ 3% gateway charge', 'Total ₹25,750.00', 'A payment gateway charge of 3% is added at payment.', 'Total shown by Razorpay includes the charge',
    'Company name', 'Contact person', 'Work email', 'Mobile number', 'GSTIN', 'I understand there are no refunds.', 'Company sign-in, posting internships and jobs, and finding students come in the next phase.',
    'Test mode', 'noindex, nofollow', 'Paid but no email?']) assert.ok(r.html.includes(text), text);
  assert.doesNotMatch(r.html, /rzp-secret|corp-secret|osf-key/);
  const off = await corporatePage({ headers: {} }, { env, fetchImpl: mock([['pricing', json(200, { ...pricing, gatewayEnabled: false })]]).fetchImpl });
  assert.ok(off.html.includes('Total ₹25,000.00'));
  assert.doesNotMatch(off.html, /gateway charge/);
});

test('join page links to the corporate form only when it is on and One gives a corporate price', async t => {
  quiet(t);
  const page = async (e, body) => (await joinPage({ headers: {} }, { env: e, fetchImpl: mock([['one.test/api/pricing', json(200, body)]]).fetchImpl })).html;
  assert.ok((await page(env, pricing)).includes('href="/join/corporate"'));
  assert.ok(!(await page(env, pricingWithoutCorporate)).includes('/join/corporate'));
  assert.ok(!(await page({ ...env, OSF_CORPORATE_PAY: '' }, pricing)).includes('/join/corporate'));
});

test('form: clean-up and errors; quote rounding', () => {
  assert.deepEqual(readCorporateForm(form).value, { company: 'Acme Tech', contact: 'Ravi Kumar', email: 'hr@acme.test', mobile: '9876543210', gstin: '29ABCDE1234F1Z5' });
  assert.equal(readCorporateForm({ ...form, gstin: '' }).value.gstin, '');
  for (const [patch, field] of [[{ company: '' }, 'company'], [{ contact: 'R' }, 'contact'], [{ email: 'x' }, 'email'], [{ mobile: '12345' }, 'mobile'],
    [{ gstin: 'BAD' }, 'gstin'], [{ terms: false }, 'consent'], [{ noRefunds: 'yes' }, 'consent']]) assert.equal(readCorporateForm({ ...form, ...patch }).field, field);
  assert.deepEqual(corporateQuote({ corporate: 25000, gatewayPercent: 3, gatewayEnabled: true }), { price: 25000, gatewayCharge: 750, total: 25750, gatewayPercent: 3 });
  assert.deepEqual(corporateQuote({ corporate: 25000, gatewayPercent: 3, gatewayEnabled: false }), { price: 25000, gatewayCharge: 0, total: 25000, gatewayPercent: 0 });
  assert.deepEqual(corporateQuote({ corporate: 7499, gatewayPercent: 3, gatewayEnabled: true }), { price: 7499, gatewayCharge: 224.97, total: 7723.97, gatewayPercent: 3 });
});

test('start: amount is One corporate price plus the gateway charge, made on the server, details in the order notes', async t => {
  const logs = quiet(t);
  const m = mock([['one.test/api/pricing', json(200, pricing)], ['rzp.test/v1/orders', json(200, { id: 'order_Corp12345' })]]);
  const r = await corporateStart({ method: 'POST', body: { ...form, amount: 1 }, headers: {} }, { env, fetchImpl: m.fetchImpl });
  assert.equal(r.status, 200);
  assert.equal(r.body.amount, 2575000);
  const order = JSON.parse(m.calls[1].init.body);
  assert.equal(order.amount, 2575000);
  assert.deepEqual(order.notes, { kind: 'corporate', company: 'Acme Tech', contact: 'Ravi Kumar', email: 'hr@acme.test', mobile: '9876543210', gstin: '29ABCDE1234F1Z5', price: '25000', gateway_charge: '750' });
  assert.deepEqual(r.body.prefill, { name: 'Ravi Kumar', email: 'hr@acme.test', contact: '9876543210' });
  assert.ok(!logs.join('\n').match(/Acme|Ravi|acme\.test|98765/i));
  assert.equal((await corporateStart({ method: 'POST', body: { ...form, mobile: '1' }, headers: {} }, { env, fetchImpl: mock([]).fetchImpl })).body.field, 'mobile');
  assert.equal((await corporateStart({ method: 'POST', body: form, headers: {} }, { env: { ...env, RAZORPAY_KEY_ID: 'rzp_live_x' }, fetchImpl: mock([['pricing', json(200, pricing)]]).fetchImpl })).status, 503);
  assert.equal((await corporateStart({ method: 'POST', body: form, headers: {} }, { env, fetchImpl: mock([['pricing', json(200, pricingWithoutCorporate)]]).fetchImpl })).status, 503);
});

const ORDER = 'order_Corp12345';
const PAY = 'pay_Corp12345';
const notes = { kind: 'corporate', company: 'Acme Tech', contact: 'Ravi Kumar', email: 'hr@acme.test', mobile: '9876543210', gstin: '', price: '25000', gateway_charge: '750' };
const orderReply = (extra = {}) => json(200, { id: ORDER, status: 'attempted', amount: 2575000, notes, ...extra });
const sig = crypto.createHmac('sha256', 'rzp-secret').update(`${ORDER}|${PAY}`).digest('hex');
const NOW = new Date('2026-12-07T06:00:00Z');
const paid = body => ({ method: 'POST', body: { orderId: ORDER, outcome: 'paid', paymentId: PAY, signature: sig, ...body } });

test('result: verified payment is reported to One, signed; One sends the emails, OSF sends none', async t => {
  const logs = quiet(t);
  const m = mock([['rzp.test/v1/orders/', orderReply()], ['one.test/api/webhooks/corporate', json(200, { ok: true })]]);
  const r = await corporateResult(paid(), { env, fetchImpl: m.fetchImpl, now: NOW, delayMs: 1 });
  assert.equal(r.body.result, 'PAID');
  assert.equal(r.body.message, 'Check your email for your payment confirmation. Keep it for your records.');
  const report = m.calls.find(c => c.url.endsWith('/api/webhooks/corporate'));
  assert.deepEqual(JSON.parse(report.init.body), { paymentRef: PAY, company: 'Acme Tech', contact: 'Ravi Kumar', email: 'hr@acme.test', mobile: '9876543210',
    price: 25000, gatewayCharge: 750, amountRupees: 25750, paidOn: '2026-12-07' });
  assert.equal(report.init.headers['x-corporate-signature'], crypto.createHmac('sha256', 'corp-secret').update(report.init.body).digest('hex'));
  assert.ok(!m.calls.some(c => /sender\.net|amazonaws/.test(c.url)), 'OSF sends no email');
  assert.ok(!logs.join('\n').match(/Acme|Ravi|acme\.test|98765|pay_Corp/i));
  const withGst = mock([['rzp.test/v1/orders/', orderReply({ notes: { ...notes, gstin: '29ABCDE1234F1Z5' } })], ['one.test', json(200, { ok: true })]]);
  await corporateResult(paid(), { env, fetchImpl: withGst.fetchImpl, delayMs: 1 });
  assert.equal(JSON.parse(withGst.calls.at(-1).init.body).gstin, '29ABCDE1234F1Z5');
});

test('result: One down or not built yet gives pending with the reference; Check status reports a paid order', async t => {
  const logs = quiet(t);
  let tries = 0;
  const down = await corporateResult(paid(), { env, fetchImpl: mock([['rzp.test/v1/orders/', orderReply()], ['one.test', () => { tries += 1; return json(503, {}); }]]).fetchImpl, delayMs: 1 });
  assert.equal(tries, 4);
  assert.equal(down.body.result, 'PENDING');
  assert.equal(down.body.paymentRef, PAY);
  assert.ok(logs.some(l => l.includes(PAY)));
  const missing = await corporateResult(paid(), { env, fetchImpl: mock([['rzp.test/v1/orders/', orderReply()], ['one.test', json(404, {})]]).fetchImpl, delayMs: 1 });
  assert.equal(missing.body.result, 'PENDING');
  const noSecret = await corporateResult(paid(), { env: { ...env, JOINING_WEBHOOK_SECRET: '' }, fetchImpl: mock([['rzp.test/v1/orders/', orderReply()]]).fetchImpl, delayMs: 1 });
  assert.equal(noSecret.body.result, 'PENDING');
  const check = mock([['/payments', json(200, { items: [{ id: PAY, status: 'captured' }] })], ['rzp.test/v1/orders/', orderReply({ status: 'paid' })], ['one.test', json(200, { ok: true })]]);
  assert.equal((await corporateResult({ method: 'POST', body: { orderId: ORDER, outcome: 'paid' } }, { env, fetchImpl: check.fetchImpl, delayMs: 1 })).body.result, 'PAID');
});

test('result: cancelled, failed and bad signature are never reported; other orders refused', async t => {
  quiet(t);
  for (const [body, expected] of [[{ outcome: 'cancelled', paymentId: undefined }, 'CANCELLED'], [{ outcome: 'failed', paymentId: undefined }, 'NOT_PAID'], [{ signature: 'f'.repeat(64) }, 'PENDING']]) {
    const m = mock([['rzp.test/v1/orders/', orderReply()], ['one.test', json(200, { ok: true })]]);
    assert.equal((await corporateResult(paid(body), { env, fetchImpl: m.fetchImpl, delayMs: 1 })).body.result, expected);
    assert.ok(!m.calls.some(c => c.url.includes('one.test')));
  }
  const joinOrder = await corporateResult(paid(), { env, fetchImpl: mock([['rzp.test/v1/orders/', json(200, { id: ORDER, amount: 1, notes: { kind: 'join' } })]]).fetchImpl });
  assert.equal(joinOrder.status, 400);
  assert.equal((await corporateResult(paid(), { env: { ...env, OSF_CORPORATE_PAY: '' }, fetchImpl: mock([]).fetchImpl })).status, 404);
});
