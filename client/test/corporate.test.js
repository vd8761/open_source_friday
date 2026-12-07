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
  OSF_CORPORATE_PAY: 'on', CORPORATE_PRICE_RUPEES: '10000', OSF_JOIN_PAY: 'on', OSF_CHECK_KEY: 'osf-key',
  RAZORPAY_KEY_ID: 'rzp_test_abc123', RAZORPAY_KEY_SECRET: 'rzp-secret', ONE_BASE_URL: 'https://one.test', RAZORPAY_BASE_URL: 'https://rzp.test',
  SENDER_API_TOKEN: 'sender-token', SENDER_FROM_EMAIL: 'info@club.test', TEST_EMAIL_ALLOWLIST: 'hr@acme.test, club@club.test',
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
const form = { company: ' Acme   Tech ', contact: 'Ravi Kumar', email: 'HR@Acme.test', mobile: '+91 98765 43210', gstin: '29abcde1234f1z5', noRefunds: true, terms: true };

test('page: off unless OSF_CORPORATE_PAY=on; no price setting means no payment', async t => {
  quiet(t);
  const m = mock([]);
  assert.equal((await corporatePage({ headers: {} }, { env: { ...env, OSF_CORPORATE_PAY: '' }, fetchImpl: m.fetchImpl })).status, 404);
  assert.equal(m.calls.length, 0);
  for (const price of ['', '0', 'abc', '-5']) {
    const r = await corporatePage({ headers: {} }, { env: { ...env, CORPORATE_PRICE_RUPEES: price }, fetchImpl: mock([['pricing', json(200, pricing)]]).fetchImpl });
    assert.equal(r.status, 503);
    assert.doesNotMatch(r.html, /Continue to payment/);
  }
});

test('page: owner price, One gateway percent, total, fields and phase 2 note', async t => {
  quiet(t);
  const r = await corporatePage({ headers: {} }, { env, fetchImpl: mock([['one.test/api/pricing', json(200, pricing)]]).fetchImpl });
  assert.equal(r.status, 200);
  for (const text of ['Support DOS Club as a company', 'Supporting member', 'Company supporting member', '₹10,000', '₹10,000.00', '+ 3% gateway charge', 'Total ₹10,300.00',
    'Company name', 'Contact person', 'Work email', 'Mobile number', 'GSTIN', 'I understand there are no refunds.', 'Company sign-in, posting internships and jobs, and finding students come in the next phase.',
    'Test mode', 'noindex, nofollow', 'Paid but no email?']) assert.ok(r.html.includes(text), text);
  assert.doesNotMatch(r.html, /rzp-secret|sender-token|osf-key/);
});

test('join page links to the corporate form only when it is on and priced', async t => {
  quiet(t);
  const f = () => mock([['one.test/api/pricing', json(200, pricing)]]).fetchImpl;
  assert.ok((await joinPage({ headers: {} }, { env, fetchImpl: f() })).html.includes('href="/join/corporate"'));
  assert.ok(!(await joinPage({ headers: {} }, { env: { ...env, OSF_CORPORATE_PAY: '' }, fetchImpl: f() })).html.includes('/join/corporate'));
});

test('form: clean-up and errors', () => {
  assert.deepEqual(readCorporateForm(form).value, { company: 'Acme Tech', contact: 'Ravi Kumar', email: 'hr@acme.test', mobile: '9876543210', gstin: '29ABCDE1234F1Z5' });
  assert.equal(readCorporateForm({ ...form, gstin: '' }).value.gstin, '');
  for (const [patch, field] of [[{ company: '' }, 'company'], [{ contact: 'R' }, 'contact'], [{ email: 'x' }, 'email'], [{ mobile: '12345' }, 'mobile'],
    [{ gstin: 'BAD' }, 'gstin'], [{ terms: false }, 'consent'], [{ noRefunds: 'yes' }, 'consent']]) assert.equal(readCorporateForm({ ...form, ...patch }).field, field);
  assert.deepEqual(corporateQuote(10000, { gatewayPercent: 3, gatewayEnabled: false }), { price: 10000, gatewayCharge: 0, total: 10000, gatewayPercent: 0 });
});

test('start: amount from the owner price and One percent, made on the server, details in the order notes', async t => {
  const logs = quiet(t);
  const m = mock([['one.test/api/pricing', json(200, pricing)], ['rzp.test/v1/orders', json(200, { id: 'order_Corp12345' })]]);
  const r = await corporateStart({ method: 'POST', body: { ...form, amount: 1 }, headers: {} }, { env, fetchImpl: m.fetchImpl });
  assert.equal(r.status, 200);
  assert.equal(r.body.amount, 1030000);
  const order = JSON.parse(m.calls[1].init.body);
  assert.equal(order.amount, 1030000);
  assert.deepEqual(order.notes, { kind: 'corporate', company: 'Acme Tech', contact: 'Ravi Kumar', email: 'hr@acme.test', mobile: '9876543210', gstin: '29ABCDE1234F1Z5', price: '10000' });
  assert.deepEqual(r.body.prefill, { name: 'Ravi Kumar', email: 'hr@acme.test', contact: '9876543210' });
  assert.ok(!logs.join('\n').match(/Acme|Ravi|acme\.test|98765/i));
  const bad = await corporateStart({ method: 'POST', body: { ...form, mobile: '1' }, headers: {} }, { env, fetchImpl: mock([]).fetchImpl });
  assert.deepEqual(bad.body.field, 'mobile');
  assert.equal((await corporateStart({ method: 'POST', body: form, headers: {} }, { env: { ...env, RAZORPAY_KEY_ID: 'rzp_live_x' }, fetchImpl: mock([['pricing', json(200, pricing)]]).fetchImpl })).status, 503);
});

const ORDER = 'order_Corp12345';
const PAY = 'pay_Corp12345';
const notes = { kind: 'corporate', company: 'Acme Tech', contact: 'Ravi Kumar', email: 'hr@acme.test', mobile: '9876543210', gstin: '', price: '10000' };
const orderReply = (extra = {}) => json(200, { id: ORDER, status: 'attempted', amount: 1030000, notes, ...extra });
const sig = crypto.createHmac('sha256', 'rzp-secret').update(`${ORDER}|${PAY}`).digest('hex');
const NOW = new Date('2026-12-07T06:00:00Z');
const paid = body => ({ method: 'POST', body: { orderId: ORDER, outcome: 'paid', paymentId: PAY, signature: sig, ...body } });

test('result: verified payment emails the payer and the club copy, then marks the order', async t => {
  const logs = quiet(t);
  const m = mock([['api.sender.net', json(200, { success: true, emailId: 'e1' })], ['rzp.test/v1/orders/', (url, init) => init.method === 'PATCH' ? json(200, {}) : orderReply()]]);
  const r = await corporateResult(paid(), { env: { ...env, CORPORATE_NOTIFY_EMAIL: 'club@club.test' }, fetchImpl: m.fetchImpl, now: NOW });
  assert.equal(r.body.result, 'PAID');
  assert.equal(r.body.paymentRef, PAY);
  const mails = m.calls.filter(c => c.url.includes('api.sender.net')).map(c => JSON.parse(c.init.body));
  assert.deepEqual(mails.map(x => x.to.email), ['hr@acme.test', 'club@club.test']);
  assert.equal(mails[0].subject, 'Payment received: DOS Club supporting membership');
  for (const text of ['Acme Tech', '₹10,000.00', '₹300.00', '₹10,300.00', '7 Dec 2026', PAY, 'next phase']) assert.ok(mails[0].text.includes(text), text);
  assert.equal(m.calls.find(c => c.url.includes('api.sender.net')).init.headers.Authorization, 'Bearer sender-token');
  const patch = m.calls.find(c => c.init.method === 'PATCH');
  assert.equal(JSON.parse(patch.init.body).notes.emailed, 'yes');
  assert.ok(!logs.join('\n').match(/Acme|Ravi|acme\.test|98765|pay_Corp/i));
});

test('result: already emailed sends nothing again; test mode only emails the allowlist', async t => {
  quiet(t);
  const again = mock([['api.sender.net', json(200, { success: true })], ['/payments', json(200, { items: [{ id: PAY, status: 'captured' }] })], ['rzp.test/v1/orders/', orderReply({ status: 'paid', notes: { ...notes, emailed: 'yes' } })]]);
  assert.equal((await corporateResult({ method: 'POST', body: { orderId: ORDER, outcome: 'paid' } }, { env, fetchImpl: again.fetchImpl })).body.result, 'PAID');
  assert.ok(!again.calls.some(c => c.url.includes('api.sender.net')));
  const outsider = mock([['api.sender.net', json(200, { success: true })], ['rzp.test/v1/orders/', orderReply({ notes: { ...notes, email: 'someone@else.test' } })]]);
  const logs = quiet(t);
  assert.equal((await corporateResult(paid(), { env, fetchImpl: outsider.fetchImpl })).body.result, 'PAID');
  assert.ok(!outsider.calls.some(c => c.url.includes('api.sender.net')));
  assert.ok(logs.some(l => l.includes('test mode dry run') && l.includes(PAY)));
});

test('result: email failure still shows PAID with the reference; cancelled, failed, bad signature and other orders', async t => {
  quiet(t);
  const down = mock([['api.sender.net', json(500, {})], ['rzp.test/v1/orders/', orderReply()]]);
  const r = await corporateResult(paid(), { env, fetchImpl: down.fetchImpl });
  assert.equal(r.body.result, 'PAID');
  assert.match(r.body.message, /could not send your confirmation email/);
  assert.ok(!down.calls.some(c => c.init.method === 'PATCH'), 'not marked, so Check status retries the email');
  for (const [body, expected] of [[{ outcome: 'cancelled', paymentId: undefined }, 'CANCELLED'], [{ outcome: 'failed', paymentId: undefined }, 'NOT_PAID'], [{ signature: 'f'.repeat(64) }, 'PENDING']]) {
    const m = mock([['rzp.test/v1/orders/', orderReply()], ['api.sender.net', json(200, { success: true })]]);
    assert.equal((await corporateResult(paid(body), { env, fetchImpl: m.fetchImpl })).body.result, expected);
    assert.ok(!m.calls.some(c => c.url.includes('api.sender.net')));
  }
  const joinOrder = await corporateResult(paid(), { env, fetchImpl: mock([['rzp.test/v1/orders/', json(200, { id: ORDER, amount: 1, notes: { kind: 'join' } })]]).fetchImpl });
  assert.equal(joinOrder.status, 400);
  assert.equal((await corporateResult(paid(), { env: { ...env, OSF_CORPORATE_PAY: '' }, fetchImpl: mock([]).fetchImpl })).status, 404);
});
