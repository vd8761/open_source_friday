// Public Certificate check: /verify/<CERTIFICATE_ID> (rewritten here by vercel.json). Server-rendered; no sign-in.
// Off until One confirms its certificate endpoint is deployed: set OSF_CERTIFICATE_CHECK=on in Vercel to switch it on.
import { callOne, formatDay, formatIssued, logOutcome, MESSAGES, normalizeId, parseCertificate, renderPage, send, SITE_HOST } from './_verify.js';

const KIND = { PARTICIPATION: 'Participation', RECOGNITION: 'Recognition' };
const STATES = {
  valid: { tone: 'good', badge: 'Valid', heading: 'This certificate is valid' },
  revoked: { tone: 'bad', badge: 'Revoked', heading: 'This certificate has been revoked' },
};

export async function certificatePage(req, { env = process.env, fetchImpl = fetch } = {}) {
  const id = normalizeId(req.query?.id);
  const base = { title: 'Certificate check', address: `${SITE_HOST}/verify/${id}` };
  if (env.OSF_CERTIFICATE_CHECK !== 'on') {
    return { status: 404, html: renderPage({ ...base, title: 'Page not found', address: SITE_HOST, heading: 'Page not found', message: 'This page is not available.' }) };
  }
  const result = await callOne('/api/certificate/check', id, { env, headers: req.headers || {}, fetchImpl });

  if (result.kind === 'ok') {
    const c = parseCertificate(result.body);
    if (c) {
      logOutcome('certificate', c.state);
      const rows = [
        ['Certificate ID', c.certificateId],
        ['Awarded to', c.recipientName],
        ['Certificate', c.certificateTitle],
        ['Type', KIND[c.kind]],
        ['Episode', `Episode ${c.episodeNumber}`],
        ...(c.sessionTitle ? [['Session', c.sessionTitle]] : []),
        ['Session date', formatDay(c.sessionDate)],
        ...(c.speaker ? [['Speaker', c.speaker]] : []),
        ['Issued', formatIssued(c.issuedAt)],
      ];
      return { status: 200, html: renderPage({ ...base, ...STATES[c.state], rows }) };
    }
    logOutcome('certificate', 'unavailable', 'unexpected body');
    return { status: 502, html: renderPage({ ...base, tone: 'muted', heading: MESSAGES.unavailable }) };
  }
  if (result.kind === 'not_found') {
    logOutcome('certificate', 'not_found');
    return { status: 404, html: renderPage({ ...base, tone: 'muted', badge: 'Not found', heading: MESSAGES.certificateNotFound }) };
  }
  if (result.kind === 'rate_limited') {
    logOutcome('certificate', 'rate_limited');
    return { status: 429, html: renderPage({ ...base, tone: 'muted', heading: MESSAGES.rateLimited }) };
  }
  logOutcome('certificate', 'unavailable', result.reason);
  return { status: 503, html: renderPage({ ...base, tone: 'muted', heading: MESSAGES.unavailable }) };
}

export default async function handler(req, res) {
  const { status, html } = await certificatePage(req);
  send(res, status, html);
}
