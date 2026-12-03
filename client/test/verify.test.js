// Run: node --test client/test/verify.test.js
import test from 'node:test';
import assert from 'node:assert/strict';
import { passportPage } from '../api/verify-passport.js';
import { certificatePage } from '../api/verify-certificate.js';
import handler from '../api/verify-passport.js';
import { MESSAGES, visitorIp, formatIssued, formatDay } from '../api/_verify.js';

const KEY = 'test-check-key-123';
const env = { OSF_CHECK_KEY: KEY };
const certEnv = { ...env, OSF_CERTIFICATE_CHECK: 'on' };
const json = (status, body, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

function oneMock(reply) {
  const calls = [];
  const fetchImpl = async (url, init) => { calls.push({ url, init }); return typeof reply === 'function' ? reply(url, init) : reply; };
  return { calls, fetchImpl };
}
const req = (id, headers = { 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }) => ({ query: { id }, headers });
const passport = status => ({ status, passportId: 'DOSCLUB-PASS-7K4Q-9M2X', issuedAt: '2026-12-03T10:00:00.000Z' });
const certificate = (extra = {}) => ({ state: 'valid', kind: 'PARTICIPATION', certificateId: 'OSF-7K4Q-9M2X-TD6B', recipientName: 'ASHA RAMAKRISHNAN', certificateTitle: 'Docs as Code', episodeNumber: 21, sessionTitle: null, sessionDate: '2026-12-04', issuedAt: '2026-12-04T10:00:00.000Z', speaker: null, ...extra });

function quietLogs(t) {
  const lines = [];
  t.mock.method(console, 'log', (...args) => lines.push(args.join(' ')));
  t.mock.method(console, 'error', (...args) => lines.push(args.join(' ')));
  return lines;
}

test('passport: active shows status, ID, issue date and the no-personal-data line', async t => {
  quietLogs(t);
  const { fetchImpl } = oneMock(json(200, passport('active')));
  const page = await passportPage(req('dosclub-pass-7k4q-9m2x'), { env, fetchImpl });
  assert.equal(page.status, 200);
  assert.match(page.html, />Active</);
  assert.match(page.html, /This passport is valid/);
  assert.match(page.html, /The student is a current member of DOS Club\./);
  assert.match(page.html, /DOSCLUB-PASS-7K4Q-9M2X/);
  assert.match(page.html, /3 Dec 2026/);
  assert.match(page.html, new RegExp(MESSAGES.noPersonalData));
  assert.match(page.html, /osf\.descienceosclub\.com\/verify\/passport\/DOSCLUB-PASS-7K4Q-9M2X/);
});

test('passport: deactivated and expired states', async t => {
  quietLogs(t);
  for (const [status, badge, heading] of [['deactivated', 'Deactivated', 'This passport is no longer valid'], ['expired', 'Expired', 'This passport has expired']]) {
    const { fetchImpl } = oneMock(json(200, passport(status)));
    const page = await passportPage(req('DOSCLUB-PASS-7K4Q-9M2X'), { env, fetchImpl });
    assert.equal(page.status, 200);
    assert.match(page.html, new RegExp(`>${badge}<`));
    assert.match(page.html, new RegExp(heading));
    assert.match(page.html, new RegExp(MESSAGES.noPersonalData));
  }
});

test('passport: 404 shows Not found with a try-another form that uses the path, not a query string', async t => {
  quietLogs(t);
  const { fetchImpl } = oneMock(json(404, { error: 'Not found' }));
  const page = await passportPage(req('DOSCLUB-PASS-2222-2222'), { env, fetchImpl });
  assert.equal(page.status, 404);
  assert.match(page.html, /Not found/);
  assert.match(page.html, /We could not find this passport/);
  assert.match(page.html, /scan the QR code again\. If you think this is a mistake, write to info@descienceosclub\.com\./);
  assert.match(page.html, /Try another ID/);
  assert.match(page.html, /location\.href="\/verify\/passport\/"\+encodeURIComponent/);
  assert.doesNotMatch(page.html, /<input[^>]*name=/, 'the input has no name, so a no-JS submit cannot add ?id=');
  assert.doesNotMatch(page.html, new RegExp(MESSAGES.noPersonalData));
});

test('passport: 429 shows the same rate-limit text, with no retry', async t => {
  quietLogs(t);
  const { calls, fetchImpl } = oneMock(json(429, { error: 'Too many lookups. Try again in a minute.' }, { 'retry-after': '60' }));
  const page = await passportPage(req('DOSCLUB-PASS-7K4Q-9M2X'), { env, fetchImpl });
  assert.equal(page.status, 429);
  assert.match(page.html, /Too many lookups\. Please try again in a minute\./);
  assert.doesNotMatch(page.html, /15 min|quarter/i);
  assert.equal(calls.length, 1);
});

test('passport: any other status, network error, timeout or odd body shows "couldn\'t check" and never Active', async t => {
  quietLogs(t);
  const cases = [
    () => json(500, { error: 'db down' }),
    () => json(200, { status: 'ACTIVE', passportId: 'X', issuedAt: '2026-12-03T10:00:00Z' }),
    () => json(200, { status: 'unknown', passportId: 'X', issuedAt: '2026-12-03T10:00:00Z' }),
    () => json(200, { status: 'active' }),
    () => new Response('<html>oops</html>', { status: 200 }),
    () => { throw new TypeError('fetch failed'); },
    () => { const e = new Error('timed out'); e.name = 'TimeoutError'; throw e; },
  ];
  for (const reply of cases) {
    const { calls, fetchImpl } = oneMock(reply);
    const page = await passportPage(req('DOSCLUB-PASS-7K4Q-9M2X'), { env, fetchImpl });
    assert.ok([502, 503].includes(page.status));
    assert.match(page.html, /We couldn&#39;t check right now\. Try again in a minute\./);
    assert.doesNotMatch(page.html, /db down|oops|fetch failed/, 'raw errors are never shown');
    assert.doesNotMatch(page.html, />Active</);
    assert.equal(calls.length, 1, 'no retries');
  }
});

test('passport: empty or over-40-character IDs show Not found without calling One', async t => {
  quietLogs(t);
  for (const id of ['', '   ', undefined, 'A'.repeat(41)]) {
    const { calls, fetchImpl } = oneMock(json(200, passport('active')));
    const page = await passportPage(req(id), { env, fetchImpl });
    assert.equal(page.status, 404);
    assert.equal(calls.length, 0);
  }
});

test('call to One: trims and uppercases, URL-encodes, sends key and visitor IP, 5 s timeout, no caching', async t => {
  quietLogs(t);
  const { calls, fetchImpl } = oneMock(json(404, { error: 'Not found' }));
  await passportPage(req('  dosclub-pass-a/b?c  '), { env, fetchImpl });
  assert.equal(calls[0].url, 'https://one.descienceosclub.com/api/passport/check/DOSCLUB-PASS-A%2FB%3FC');
  assert.equal(calls[0].init.headers['X-OSF-Key'], KEY);
  assert.equal(calls[0].init.headers['X-Visitor-IP'], '203.0.113.7');
  assert.equal(calls[0].init.cache, 'no-store');
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test('call to One: an invalid or missing x-forwarded-for omits X-Visitor-IP; a missing key omits X-OSF-Key', async t => {
  quietLogs(t);
  for (const headers of [{}, { 'x-forwarded-for': 'not-an-ip' }, { 'x-forwarded-for': '' }]) {
    const { calls, fetchImpl } = oneMock(json(404, { error: 'Not found' }));
    await passportPage(req('DOSCLUB-PASS-2222-2222', headers), { env: {}, fetchImpl });
    assert.equal('X-Visitor-IP' in calls[0].init.headers, false);
    assert.equal('X-OSF-Key' in calls[0].init.headers, false);
  }
  assert.equal(visitorIp({ 'x-forwarded-for': '2001:db8::1, 10.0.0.2' }), '2001:db8::1');
});

test('ONE_BASE_URL can point at another host (for the unreachable-host preview test)', async t => {
  quietLogs(t);
  const { calls, fetchImpl } = oneMock(json(404, { error: 'Not found' }));
  await passportPage(req('X1'), { env: { ...env, ONE_BASE_URL: 'https://unreachable.invalid/' }, fetchImpl });
  assert.equal(calls[0].url, 'https://unreachable.invalid/api/passport/check/X1');
});

test('logs never contain the ID, the visitor IP or the key; HTML escapes the ID', async t => {
  const lines = quietLogs(t);
  const { fetchImpl } = oneMock(json(404, { error: 'Not found' }));
  const page = await passportPage(req('<SCRIPT>X'), { env, fetchImpl });
  assert.doesNotMatch(page.html, /<SCRIPT>X/);
  assert.match(page.html, /&lt;SCRIPT&gt;X/);
  const { fetchImpl: f2 } = oneMock(json(500, {}));
  await passportPage(req('DOSCLUB-PASS-7K4Q-9M2X'), { env, fetchImpl: f2 });
  const all = lines.join('\n');
  assert.doesNotMatch(all, /SCRIPT|DOSCLUB|203\.0\.113\.7|test-check-key/);
  assert.ok(lines.length >= 2);
});

test('handler sets no-store, noindex and HTML content type', async t => {
  quietLogs(t);
  const headers = {};
  const res = { statusCode: 0, setHeader: (k, v) => { headers[k.toLowerCase()] = v; }, end(body) { this.body = body; } };
  // Empty ID: Not found without any network call.
  await handler({ query: { id: '' }, headers: {} }, res);
  assert.equal(res.statusCode, 404);
  assert.equal(headers['cache-control'], 'no-store');
  assert.equal(headers['x-robots-tag'], 'noindex, nofollow');
  assert.match(headers['content-type'], /text\/html/);
  assert.match(res.body, /<meta name="robots" content="noindex, nofollow">/);
});

test('certificate: off unless OSF_CERTIFICATE_CHECK=on, and never calls One while off', async t => {
  quietLogs(t);
  const { calls, fetchImpl } = oneMock(json(200, certificate()));
  const page = await certificatePage(req('OSF-7K4Q-9M2X-TD6B'), { env, fetchImpl });
  assert.equal(page.status, 404);
  assert.match(page.html, /Page not found/);
  assert.equal(calls.length, 0);
});

test('certificate: valid shows the agreed fields; speaker and session only when present; no minutes, download or LinkedIn', async t => {
  quietLogs(t);
  const { calls, fetchImpl } = oneMock(json(200, certificate()));
  const page = await certificatePage(req('osf-7k4q-9m2x-td6b'), { env: certEnv, fetchImpl });
  assert.equal(calls[0].url, 'https://one.descienceosclub.com/api/certificate/check/OSF-7K4Q-9M2X-TD6B');
  assert.equal(page.status, 200);
  for (const text of ['>Valid<', 'OSF-7K4Q-9M2X-TD6B', 'ASHA RAMAKRISHNAN', 'Docs as Code', 'Participation', 'Episode 21', '4 Dec 2026']) assert.ok(page.html.includes(text), text);
  assert.doesNotMatch(page.html, /Speaker|>Session</);
  assert.doesNotMatch(page.html, /minute|download|linkedin/i);
  const { fetchImpl: f2 } = oneMock(json(200, certificate({ state: 'revoked', kind: 'RECOGNITION', speaker: 'Priya N', sessionTitle: 'Writing docs' })));
  const revoked = await certificatePage(req('OSF-7K4Q-9M2X-TD6B'), { env: certEnv, fetchImpl: f2 });
  for (const text of ['>Revoked<', 'Recognition', 'Speaker', 'Priya N', 'Writing docs']) assert.ok(revoked.html.includes(text), text);
});

test('certificate: not found, rate limited, unexpected state and errors', async t => {
  quietLogs(t);
  const run = async reply => certificatePage(req('OSF-7K4Q-9M2X-TD6B'), { env: certEnv, fetchImpl: oneMock(reply).fetchImpl });
  const nf = await run(json(404, { error: 'Not found' }));
  assert.equal(nf.status, 404);
  assert.ok(nf.html.includes('We could not find this certificate. Check the certificate ID printed under the QR code and try again.'));
  const rl = await run(json(429, { error: 'x' }));
  assert.match(rl.html, /Too many lookups\. Please try again in a minute\./);
  for (const reply of [json(200, certificate({ state: 'VALID' })), json(200, certificate({ kind: 'OTHER' })), json(200, certificate({ episodeNumber: '21' })), json(503, {})]) {
    const page = await run(reply);
    assert.match(page.html, /We couldn&#39;t check right now/);
    assert.doesNotMatch(page.html, />Valid</);
  }
});

test('date formats use India time for timestamps and keep calendar days as-is', () => {
  assert.equal(formatIssued('2026-12-03T20:00:00.000Z'), '4 Dec 2026');
  assert.equal(formatDay('2026-12-04'), '4 Dec 2026');
});
