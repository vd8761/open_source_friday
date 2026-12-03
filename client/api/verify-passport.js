// Public Passport check: /verify/passport/<ID> (rewritten here by vercel.json). Server-rendered; no sign-in.
import { callOne, formatIssued, logOutcome, MESSAGES, normalizeId, parsePassport, renderPage, send, SITE_HOST } from './_verify.js';

const STATES = {
  active: { tone: 'good', badge: 'Active', heading: 'This Passport is active' },
  deactivated: { tone: 'bad', badge: 'Deactivated', heading: 'This Passport has been deactivated' },
  expired: { tone: 'warn', badge: 'Expired', heading: 'This Passport has expired' },
};
const tryAgain = { action: '/verify/passport/', label: 'Try another ID', placeholder: 'DOSCLUB-PASS-XXXX-XXXX' };

export async function passportPage(req, { env = process.env, fetchImpl = fetch } = {}) {
  const id = normalizeId(req.query?.id);
  const base = { title: 'Passport check', address: `${SITE_HOST}/verify/passport/${id}` };
  const result = await callOne('/api/passport/check', id, { env, headers: req.headers || {}, fetchImpl });

  if (result.kind === 'ok') {
    const passport = parsePassport(result.body);
    if (passport) {
      logOutcome('passport', passport.status);
      const state = STATES[passport.status];
      return { status: 200, html: renderPage({ ...base, ...state, rows: [['Passport ID', passport.passportId], ['Issued', formatIssued(passport.issuedAt)]], note: MESSAGES.noPersonalData }) };
    }
    logOutcome('passport', 'unavailable', 'unexpected body');
    return { status: 502, html: renderPage({ ...base, tone: 'muted', heading: MESSAGES.unavailable }) };
  }
  if (result.kind === 'not_found') {
    logOutcome('passport', 'not_found');
    return { status: 404, html: renderPage({ ...base, tone: 'muted', badge: 'Not found', heading: 'We could not find this Passport', message: 'Check the ID and try again.', form: tryAgain }) };
  }
  if (result.kind === 'rate_limited') {
    logOutcome('passport', 'rate_limited');
    return { status: 429, html: renderPage({ ...base, tone: 'muted', heading: MESSAGES.rateLimited }) };
  }
  logOutcome('passport', 'unavailable', result.reason);
  return { status: 503, html: renderPage({ ...base, tone: 'muted', heading: MESSAGES.unavailable }) };
}

export default async function handler(req, res) {
  const { status, html } = await passportPage(req);
  send(res, status, html);
}
