// Public Passport check: /verify/passport/<ID> (rewritten here by vercel.json). Server-rendered; no sign-in.
import { callOne, formatIssued, logOutcome, MESSAGES, normalizeId, parsePassport, renderPage, send, SITE_HOST } from './_verify.js';

// Wording from board 88.
const STATES = {
  active: { tone: 'good', icon: 'check', badge: 'Active', heading: 'This passport is valid', message: 'The student is a current member of DOS Club.' },
  deactivated: { tone: 'bad', icon: 'cross', badge: 'Deactivated', heading: 'This passport is no longer valid', message: 'The membership behind it has ended.' },
  expired: { tone: 'warn', icon: 'bang', badge: 'Expired', heading: 'This passport has expired', message: 'The chapter term has ended.' },
};
const NOT_FOUND = {
  tone: 'muted', kicker: 'Not found', heading: 'We could not find this passport',
  message: 'Check the ID or scan the QR code again. If you think this is a mistake, write to info@descienceosclub.com.',
  form: { action: '/verify/passport/', label: 'Try another ID', placeholder: 'DOSCLUB-PASS-XXXX-XXXX' },
};

export async function passportPage(req, { env = process.env, fetchImpl = fetch } = {}) {
  const id = normalizeId(req.query?.id);
  const base = { title: 'Passport check', pageTitle: 'Passport check', subtitle: 'Shows whether a DOS Club passport is still valid.', address: `${SITE_HOST}/verify/passport/${id}` };
  const result = await callOne('/api/passport/check', id, { env, headers: req.headers || {}, fetchImpl });

  if (result.kind === 'ok') {
    const passport = parsePassport(result.body);
    if (passport) {
      logOutcome('passport', passport.status);
      const state = STATES[passport.status];
      return { status: 200, html: renderPage({ ...base, ...state, rows: [['Passport ID', passport.passportId], ['Issued', formatIssued(passport.issuedAt)]], inlineRows: true, note: MESSAGES.noPersonalData }) };
    }
    logOutcome('passport', 'unavailable', 'unexpected body');
    return { status: 502, html: renderPage({ ...base, tone: 'muted', heading: MESSAGES.unavailable }) };
  }
  if (result.kind === 'not_found') {
    logOutcome('passport', 'not_found');
    return { status: 404, html: renderPage({ ...base, ...NOT_FOUND }) };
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
