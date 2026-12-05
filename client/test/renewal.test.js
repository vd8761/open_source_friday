// node --test test/renewal.test.js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { renewalPage } from '../api/renewal-pay.js';
import { renewalResult } from '../api/renewal-pay-result.js';
import { formatRupees, parseRenewal, reportToOne, RENEWAL_MESSAGES, signBody, toPaise } from '../api/_renewal.js';

const REF = '3f1c2a9e-8b7d-4c6e-9a1b-2c3d4e5f6a7b';
const ORDER = 'order_TestOrder123';
const PAY = 'pay_TestPayment123';
const env = {
  OSF_RENEWAL_PAY: 'on', OSF_CHECK_KEY: 'osf-key', RAZORPAY_KEY_ID: 'rzp_test_abc123', RAZORPAY_KEY_SECRET: 'rzp-secret',
  RENEWAL_WEBHOOK_SECRET: 'hook-secret', ONE_BASE_URL: 'https://one.test', RAZORPAY_BASE_URL: 'https://rzp.test',
};
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const quietLogs = t => { const logs = []; t.mock.method(console, 'log', (...a) => logs.push(a.join(' '))); return logs; };
const confirming = { status: 'CONFIRMING', price: 1000, gatewayCharge: 30, total: 1030, gatewayPercent: 3 };

// Routes calls by URL; records every call.
function mock(routes) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    for (const [pattern, reply] of routes) if (String(url).includes(pattern)) return typeof reply === 'function' ? reply(url, init, calls) : reply.clone();
    throw new TypeError('fetch failed');
  };
  return { calls, fetchImpl };
}
const page = (ref, routes, e = env) => { const m = mock(routes); return renewalPage({ query: { ref }, headers: { 'x-forwarded-for': '203.0.113.7' } }, { env: e, fetchImpl: m.fetchImpl }).then(r => ({ ...r, calls: m.calls })); };

test('page: off unless OSF_RENEWAL_PAY=on, and calls nothing', async t => {
  quietLogs(t);
  const r = await page(REF, [], { ...env, OSF_RENEWAL_PAY: '' });
  assert.equal(r.status, 404);
  assert.match(r.html, /Page not found/);
  assert.equal(r.calls.length, 0);
});

test('page: CONFIRMING shows price, charge, total and opens Razorpay for the total in paise from One', async t => {
  quietLogs(t);
  const r = await page(REF.toUpperCase(), [['one.test/api/renewal/pay/', json(200, confirming)], ['rzp.test/v1/orders', json(200, { id: ORDER })]]);
  assert.equal(r.status, 200);
  assert.match(r.html, /Rs 1,000 \+ 3% gateway charge/);
  assert.match(r.html, /Rs 30/);
  assert.match(r.html, /Pay Rs 1,030/);
  assert.match(r.html, /noindex, nofollow/);
  assert.match(r.html, /Test mode/);
  const [one, order] = r.calls;
  assert.equal(one.url, `https://one.test/api/renewal/pay/${REF}`, 'ref is lower-cased');
  assert.equal(one.init.headers['X-OSF-Key'], 'osf-key');
  assert.equal(one.init.headers['X-Visitor-IP'], '203.0.113.7');
  const body = JSON.parse(order.init.body);
  assert.equal(body.amount, 103000);
  assert.equal(body.currency, 'INR');
  assert.equal(body.notes.renewal_ref, REF);
  assert.match(r.html, /"amount":103000/);
  assert.match(r.html, /"orderId":"order_TestOrder123"/);
  assert.match(r.html, /Descience Open Source Club/);
  assert.doesNotMatch(r.html, /rzp-secret|hook-secret|osf-key/, 'no secret in the page');
});

test('page: bad or unknown ref shows the not-valid message without opening Razorpay', async t => {
  quietLogs(t);
  for (const ref of ['', 'abc', `${REF}x`]) {
    const r = await page(ref, []);
    assert.equal(r.status, 404);
    assert.ok(r.html.includes(RENEWAL_MESSAGES.invalid));
    assert.equal(r.calls.length, 0);
  }
  const r = await page(REF, [['one.test', json(404, { error: 'Not found' })]]);
  assert.equal(r.status, 404);
  assert.ok(r.html.includes(RENEWAL_MESSAGES.invalid));
  assert.doesNotMatch(r.html, /checkout\.razorpay\.com/);
});

test('page: a settled renewal shows the settled message and makes no order', async t => {
  quietLogs(t);
  for (const status of ['PAID', 'NOT_PAID', 'CANCELLED']) {
    const r = await page(REF, [['one.test', json(200, { status })]]);
    assert.ok(r.html.includes(RENEWAL_MESSAGES.settled));
    assert.equal(r.calls.length, 1);
  }
});

test('page: One down, odd answer, missing or live keys, or order failure means no payment', async t => {
  quietLogs(t);
  const cases = [
    [[], env],
    [[['one.test', json(500, {})]], env],
    [[['one.test', json(200, { ...confirming, total: '1030' })]], env],
    [[['one.test', json(200, confirming)]], { ...env, RAZORPAY_KEY_SECRET: '' }],
    [[['one.test', json(200, confirming)]], { ...env, RAZORPAY_KEY_ID: 'rzp_live_abc' }],
    [[['one.test', json(200, confirming)], ['rzp.test', json(401, {})]], env],
  ];
  for (const [routes, e] of cases) {
    const r = await page(REF, routes, e);
    assert.equal(r.status, 503);
    assert.ok(r.html.includes("We couldn&#39;t load the price. Try again in a minute."));
    assert.doesNotMatch(r.html, /checkout\.razorpay\.com/);
  }
  const limited = await page(REF, [['one.test', json(429, {})]]);
  assert.equal(limited.status, 429);
});

const orderReply = (status = 'attempted', ref = REF) => json(200, { id: ORDER, status, notes: { renewal_ref: ref } });
const goodSignature = crypto.createHmac('sha256', 'rzp-secret').update(`${ORDER}|${PAY}`).digest('hex');
const result = (body, routes, e = env) => { const m = mock(routes); return renewalResult({ method: 'POST', body }, { env: e, fetchImpl: m.fetchImpl, delayMs: 1 }).then(r => ({ ...r, calls: m.calls })); };

test('result: a verified payment is reported PAID to One with a valid signature over the exact body', async t => {
  const logs = quietLogs(t);
  const r = await result({ ref: REF, orderId: ORDER, outcome: 'paid', paymentId: PAY, signature: goodSignature },
    [['rzp.test/v1/orders/', orderReply()], ['one.test/api/webhooks/renewal', json(200, { ok: true })]]);
  assert.equal(r.status, 200);
  assert.equal(r.body.result, 'PAID');
  assert.equal(r.body.message, RENEWAL_MESSAGES.PAID);
  const report = r.calls.find(c => c.url.endsWith('/api/webhooks/renewal'));
  assert.equal(report.init.body, JSON.stringify({ ref: REF, result: 'PAID', paymentRef: PAY }));
  assert.equal(report.init.headers['x-renewal-signature'], crypto.createHmac('sha256', 'hook-secret').update(report.init.body).digest('hex'));
  assert.equal(report.init.headers['X-OSF-Key'], undefined);
  assert.ok(!logs.join('\n').includes(REF), 'the ref is not logged on success');
});

test('result: a wrong Razorpay signature is not reported as PAID', async t => {
  quietLogs(t);
  const r = await result({ ref: REF, orderId: ORDER, outcome: 'paid', paymentId: PAY, signature: 'f'.repeat(64) },
    [['rzp.test/v1/orders/', orderReply()], ['one.test', json(200, { ok: true })]]);
  assert.equal(r.body.result, null);
  assert.equal(r.body.message, RENEWAL_MESSAGES.unconfirmed);
  assert.ok(!r.calls.some(c => c.url.includes('one.test')));
});

test('result: cancelled and failed are reported as CANCELLED and NOT_PAID', async t => {
  quietLogs(t);
  for (const [outcome, expected] of [['cancelled', 'CANCELLED'], ['failed', 'NOT_PAID']]) {
    const r = await result({ ref: REF, orderId: ORDER, outcome }, [['rzp.test/v1/orders/', orderReply()], ['one.test', json(200, { ok: true })]]);
    assert.equal(r.body.result, expected);
    assert.equal(r.body.message, RENEWAL_MESSAGES[expected]);
    assert.equal(JSON.parse(r.calls.at(-1).init.body).result, expected);
  }
});

test('result: if Razorpay says the order is paid, a dismissed window still reports PAID', async t => {
  quietLogs(t);
  const r = await result({ ref: REF, orderId: ORDER, outcome: 'cancelled' }, [
    ['/payments', json(200, { items: [{ id: 'pay_Captured12345', status: 'captured' }] })],
    ['rzp.test/v1/orders/', orderReply('paid')], ['one.test', json(200, { ok: true })],
  ]);
  assert.equal(r.body.result, 'PAID');
  assert.equal(JSON.parse(r.calls.at(-1).init.body).paymentRef, 'pay_Captured12345');
});

test('result: an order made for another ref is refused', async t => {
  quietLogs(t);
  const r = await result({ ref: REF, orderId: ORDER, outcome: 'cancelled' }, [['rzp.test/v1/orders/', orderReply('attempted', '00000000-0000-4000-8000-000000000000')]]);
  assert.equal(r.status, 400);
  assert.ok(!r.calls.some(c => c.url.includes('one.test')));
});

test('result: bad input, wrong method or flag off', async t => {
  quietLogs(t);
  assert.equal((await result({ ref: 'x', orderId: ORDER, outcome: 'paid' }, [])).status, 400);
  assert.equal((await result({ ref: REF, orderId: 'nope', outcome: 'paid' }, [])).status, 400);
  assert.equal((await result({ ref: REF, orderId: ORDER, outcome: 'PAID' }, [])).status, 400);
  const m = mock([]);
  assert.equal((await renewalResult({ method: 'GET', body: {} }, { env, fetchImpl: m.fetchImpl })).status, 405);
  assert.equal((await renewalResult({ method: 'POST', body: {} }, { env: { ...env, OSF_RENEWAL_PAY: '' }, fetchImpl: m.fetchImpl })).status, 404);
});

test('report: retries network errors and 5xx 3 times, then gives the do-not-pay-again message and logs the ref only', async t => {
  const logs = quietLogs(t);
  let tries = 0;
  const r = await result({ ref: REF, orderId: ORDER, outcome: 'paid', paymentId: PAY, signature: goodSignature },
    [['rzp.test/v1/orders/', orderReply()], ['one.test', () => { tries += 1; return tries === 1 ? Promise.reject(new TypeError('fetch failed')) : json(502, {}); }]]);
  assert.equal(tries, 4, 'one try plus 3 retries');
  assert.equal(r.body.result, null);
  assert.equal(r.body.message, RENEWAL_MESSAGES.unconfirmed);
  assert.equal(r.body.paymentRef, PAY);
  assert.ok(logs.some(l => l.includes(REF)));
  assert.ok(!logs.join('\n').match(/hook-secret|rzp-secret|osf-key/));
});

test('report: 4xx is not retried; a repeat after success is fine', async t => {
  quietLogs(t);
  let tries = 0;
  const failing = mock([['one.test', () => { tries += 1; return json(401, {}); }]]);
  assert.equal((await reportToOne({ ref: REF, result: 'PAID' }, { env, fetchImpl: failing.fetchImpl, delayMs: 1 })).ok, false);
  assert.equal(tries, 1);
  const ok = mock([['one.test', json(200, { ok: true })]]);
  assert.equal((await reportToOne({ ref: REF, result: 'PAID', paymentRef: PAY }, { env, fetchImpl: ok.fetchImpl })).ok, true);
  assert.equal((await reportToOne({ ref: REF, result: 'PAID', paymentRef: PAY }, { env, fetchImpl: ok.fetchImpl })).ok, true);
  assert.equal((await reportToOne({ ref: REF, result: 'PAID' }, { env: { ...env, RENEWAL_WEBHOOK_SECRET: '' }, fetchImpl: ok.fetchImpl })).ok, false);
});

test('helpers: parse, paise and money format', () => {
  assert.equal(parseRenewal({ ...confirming, price: -1 }), null);
  assert.deepEqual(parseRenewal({ status: 'PAID' }), { status: 'PAID' });
  assert.equal(toPaise(1030.5), 103050);
  assert.equal(formatRupees(1030), 'Rs 1,030');
  assert.equal(formatRupees(30.9), 'Rs 30.90');
  assert.equal(signBody('{"a":1}', 'k'), crypto.createHmac('sha256', 'k').update('{"a":1}').digest('hex'));
});
