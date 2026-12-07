const crypto = require('node:crypto');

// OSF email through DOS Club One (owner, 7 Dec 2026: "OSF will be front end - ONE will be the backend, which will send
// emails", through Amazon SES). One's contract: POST /api/osf/email, a fixed template plus its facts, signed with
// hex HMAC-SHA256 of the raw body in x-osf-email-signature, key JOINING_WEBHOOK_SECRET (docs/v2/ONE_CENTRAL_EMAIL_BRIEF.md).
// Off unless OSF_EMAIL_VIA_ONE=on; with it off each email goes through Sender.net as before (one-click rollback).
// Logs the template and One's id only, never an address or a name.
const ONE_BASE_URL = 'https://one.descienceosclub.com';
const ATTEMPTS = 3, RETRY_DELAY_MS = 2000, TIMEOUT_MS = 15000;

const emailViaOne = env => env.OSF_EMAIL_VIA_ONE === 'on';
const oneEmailReady = env => emailViaOne(env) && !!env.JOINING_WEBHOOK_SECRET;
// A stable key for one email, so a retry or a resend never sends it twice (One allows 8 to 120 characters).
const emailKey = (kind, ...parts) => `osf-${kind}-${crypto.createHash('sha256').update(parts.map(String).join('|')).digest('hex').slice(0, 32)}`;
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Returns { outcome, status, id }:
//   sent        One accepted it (202), or already had this key.
//   suppressed  the address bounced or complained before (422); One sends nothing.
//   rejected    any other 4xx (bad data 400, bad signature 401, too many 429). Not retried.
//   unknown     network errors or 5xx after every attempt. One may or may not have sent it.
async function sendViaOne({ template, to, toName, data, idempotencyKey }, { env = process.env, fetchImpl = fetch, delayMs = RETRY_DELAY_MS } = {}) {
  if (!env.JOINING_WEBHOOK_SECRET) throw new Error('JOINING_WEBHOOK_SECRET is not configured.');
  const name = String(toName || '').trim().slice(0, 120);
  const raw = JSON.stringify({ template, to, ...(name ? { toName: name } : {}), data, idempotencyKey });
  const signature = crypto.createHmac('sha256', env.JOINING_WEBHOOK_SECRET).update(raw).digest('hex');
  const url = `${String(env.ONE_BASE_URL || ONE_BASE_URL).replace(/\/+$/, '')}/api/osf/email`;
  let status = 0;
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    try {
      const res = await fetchImpl(url, {
        method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'x-osf-email-signature': signature },
        body: raw,
      });
      status = res.status;
      const body = await res.json().catch(() => ({}));
      if (res.status === 202 && body.ok === true) { console.log(`[One email] ${template} accepted (id ${body.id || 'unknown'})`); return { outcome: 'sent', status, id: body.id ? String(body.id).slice(0, 200) : null }; }
      if (res.status === 422) { console.log(`[One email] ${template} not sent: address is on One's suppression list`); return { outcome: 'suppressed', status, id: null }; }
      if (res.status >= 400 && res.status < 500) { console.error(`[One email] ${template} rejected (HTTP ${res.status})`); return { outcome: 'rejected', status, id: null }; }
    } catch { status = 0; }
    if (attempt < ATTEMPTS) await wait(delayMs);
  }
  console.error(`[One email] ${template} outcome unknown after ${ATTEMPTS} attempts (${status ? `HTTP ${status}` : 'network error'})`);
  return { outcome: 'unknown', status, id: null };
}

module.exports = { emailViaOne, oneEmailReady, emailKey, sendViaOne };
