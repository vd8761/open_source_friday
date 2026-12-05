// Shared code for the public check pages (/verify/passport/<ID> and /verify/<CERTIFICATE_ID>).
// The page is built here on the server: the browser never calls One, and OSF_CHECK_KEY never leaves the server.
// Never log full IDs or visitor IPs, and never show One's raw errors to visitors.
import { isIP } from 'node:net';

const SITE_HOST = 'osf.descienceosclub.com';
const ONE_BASE_URL = 'https://one.descienceosclub.com';
const TIMEOUT_MS = 5000;
const MAX_ID_LENGTH = 40;

export const MESSAGES = {
  rateLimited: 'Too many lookups. Please try again in a minute.',
  unavailable: "We couldn't check right now. Try again in a minute.",
  noPersonalData: 'This page shows no name and no personal data.',
  certificateNotFound: 'We could not find this certificate. Check the certificate ID printed under the QR code and try again.',
};

export const normalizeId = value => String(Array.isArray(value) ? value[0] ?? '' : value ?? '').trim().toUpperCase();

// First value of OSF's own incoming x-forwarded-for, only when it is a valid IP.
export function visitorIp(headers = {}) {
  const raw = headers['x-forwarded-for'];
  const first = String(Array.isArray(raw) ? raw[0] ?? '' : raw ?? '').split(',')[0].trim();
  return first && isIP(first) ? first : '';
}

// One call: server side, 5 s timeout, no retries, no caching. Returns { kind: 'ok' | 'not_found' | 'rate_limited' | 'error', body }.
export async function callOne(path, id, { env = process.env, headers = {}, fetchImpl = fetch } = {}) {
  if (!id || id.length > MAX_ID_LENGTH) return { kind: 'not_found' };
  const requestHeaders = { Accept: 'application/json' };
  if (env.OSF_CHECK_KEY) requestHeaders['X-OSF-Key'] = env.OSF_CHECK_KEY;
  const ip = visitorIp(headers);
  if (ip) requestHeaders['X-Visitor-IP'] = ip;
  const base = String(env.ONE_BASE_URL || ONE_BASE_URL).replace(/\/+$/, '');
  try {
    const res = await fetchImpl(`${base}${path}/${encodeURIComponent(id)}`, {
      headers: requestHeaders, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 404) return { kind: 'not_found' };
    if (res.status === 429) return { kind: 'rate_limited' };
    if (res.status !== 200) return { kind: 'error', reason: `status ${res.status}` };
    try { return { kind: 'ok', body: await res.json() }; } catch { return { kind: 'error', reason: 'invalid json' }; }
  } catch (error) {
    return { kind: 'error', reason: error?.name === 'TimeoutError' ? 'timeout' : 'network' };
  }
}

const isString = value => typeof value === 'string' && value.trim() !== '';
const isTimestamp = value => isString(value) && !Number.isNaN(Date.parse(value));
const isDay = value => isString(value) && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

// Anything outside the agreed shape is "couldn't check", never Active or Valid.
export function parsePassport(body) {
  if (!body || typeof body !== 'object') return null;
  if (!['active', 'deactivated', 'expired'].includes(body.status)) return null;
  if (!isString(body.passportId) || !isTimestamp(body.issuedAt)) return null;
  return { status: body.status, passportId: body.passportId, issuedAt: body.issuedAt };
}

export function parseCertificate(body) {
  if (!body || typeof body !== 'object') return null;
  if (!['valid', 'revoked'].includes(body.state) || !['PARTICIPATION', 'RECOGNITION'].includes(body.kind)) return null;
  if (!isString(body.certificateId) || !isString(body.recipientName) || !isString(body.certificateTitle)) return null;
  if (!Number.isInteger(body.episodeNumber) || !isDay(body.sessionDate) || !isTimestamp(body.issuedAt)) return null;
  if (body.sessionTitle !== null && body.sessionTitle !== undefined && typeof body.sessionTitle !== 'string') return null;
  if (body.speaker !== null && body.speaker !== undefined && typeof body.speaker !== 'string') return null;
  return {
    state: body.state, kind: body.kind, certificateId: body.certificateId, recipientName: body.recipientName,
    certificateTitle: body.certificateTitle, episodeNumber: body.episodeNumber, sessionTitle: isString(body.sessionTitle) ? body.sessionTitle : null,
    sessionDate: body.sessionDate, issuedAt: body.issuedAt, speaker: isString(body.speaker) ? body.speaker : null,
  };
}

// 3 Dec 2026, India time.
export const formatIssued = iso => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(new Date(iso));
// A calendar day (2026-12-04) stays that day.
export const formatDay = day => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

export const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

const TONES = {
  good: { bg: '#E7F3E8', edge: '#CFE6D1', ink: '#236B29' },
  bad: { bg: '#FDECEA', edge: '#F6D3CF', ink: '#B42318' },
  muted: { bg: '#EEF2F4', edge: '#DCE3E7', ink: '#3A5562' },
  warn: { bg: '#FEF4E6', edge: '#F5E0BC', ink: '#8A5300' },
};
const ICONS = { check: '&#10003;', cross: '&#10005;', bang: '!' };

// One full HTML page in the live site's look (board 88). `rows` are [label, value] pairs, already plain text.
// heading/subtitle: the title above the address chip. icon + badge: status pill. kicker: small uppercase label instead of a pill.
export function renderPage({ title, pageTitle, subtitle, address, tone = 'muted', icon, badge, kicker, heading, message, rows = [], inlineRows = false, note, form, extraHtml = '', extraCss = '' }) {
  const t = TONES[tone] || TONES.muted;
  const list = rows.length ? `<dl class="rows${inlineRows ? ' inline' : ''}">${rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join('')}</dl>` : '';
  const status = icon || badge ? `<div class="status">${icon ? `<span class="icon" aria-hidden="true">${ICONS[icon] || ''}</span>` : ''}${badge ? `<span class="badge">${escapeHtml(badge)}</span>` : ''}</div>` : '';
  const formHtml = form ? `<details class="again"${form.open ? ' open' : ''}>
      <summary>${escapeHtml(form.label)}</summary>
      <form id="again" action="${escapeHtml(form.action)}" method="get" novalidate>
        <label class="sr" for="again-id">${escapeHtml(form.label)}</label>
        <div class="again-row"><input id="again-id" type="text" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="${escapeHtml(form.placeholder)}"><button type="submit">Check</button></div>
      </form>
    </details>
    <script>document.getElementById('again').addEventListener('submit',function(e){e.preventDefault();var v=document.getElementById('again-id').value.trim().toUpperCase();location.href=${JSON.stringify(form.action)}+encodeURIComponent(v);});document.querySelector('details.again').addEventListener('toggle',function(e){if(e.target.open)document.getElementById('again-id').focus();});</script>` : '';
  return `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${escapeHtml(title)} · Open Source Fridays</title>
<link rel="icon" href="/favicon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;background-color:#F4F7F9;background-image:linear-gradient(#E9EEF1 1px,transparent 1px),linear-gradient(90deg,#E9EEF1 1px,transparent 1px);background-size:36px 36px;color:#10222B;font-family:'Space Grotesk',ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;-webkit-font-smoothing:antialiased}
  header{background:#fff;border-bottom:1px solid #DCE3E7}
  .bar{max-width:960px;margin:0 auto;padding:14px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px}
  .bar img{height:40px;width:auto;display:block}
  .bar a.home{color:#10222B;font-family:'JetBrains Mono',ui-monospace,monospace;font-weight:500;font-size:13px;text-decoration:none;border:1px solid #DCE3E7;border-radius:999px;padding:9px 18px;background:#fff}
  .bar a.home:hover{border-color:#B9C6CD}
  main{max-width:760px;margin:0 auto;padding:40px 16px 56px;text-align:center}
  .page-title{margin:0;font-size:30px;line-height:1.2;font-weight:600}
  .subtitle{margin:8px 0 0;color:#5B6F79;font-size:15px}
  .chip{display:inline-block;margin-top:12px;max-width:100%;overflow-wrap:anywhere;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:12.5px;color:#3A5562;background:#fff;border:1px solid #DCE3E7;border-radius:999px;padding:7px 14px}
  .card{max-width:480px;margin:24px auto 0;text-align:left;background:#fff;border:1px solid #E1E7EA;border-radius:18px;padding:26px;box-shadow:0 1px 2px rgba(16,34,43,.04),0 8px 24px rgba(16,34,43,.05)}
  .status{display:flex;align-items:center;gap:10px;margin-bottom:16px}
  .icon{width:34px;height:34px;border-radius:50%;display:inline-flex;align-items:center;justify-content:center;font-weight:700;font-size:16px;background:${t.bg};color:${t.ink}}
  .badge{display:inline-block;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:13px;border-radius:999px;padding:5px 12px;background:${t.bg};border:1px solid ${t.edge};color:${t.ink}}
  .kicker{margin:0 0 10px;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11.5px;letter-spacing:.08em;text-transform:uppercase;color:#3A5562}
  h1{margin:0;font-size:21px;line-height:1.25;font-weight:600}
  p.msg{margin:6px 0 0;color:#4A5E68;font-size:14.5px;line-height:1.5}
  dl.rows{margin:18px 0 0;padding-top:16px;border-top:1px solid #E6ECEF;display:grid;gap:14px}
  dl.rows.inline{grid-template-columns:repeat(2,minmax(0,1fr))}
  dl.rows div{display:grid;gap:4px;align-content:start}
  dt{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#5B6F79}
  dd{margin:0;font-size:15.5px;overflow-wrap:anywhere}
  dl.rows div:first-child dd{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:14.5px}
  p.note{margin:16px 0 0;font-size:13px;color:#5B6F79;line-height:1.5}
  details.again{margin-top:18px}
  details.again summary{display:inline-block;list-style:none;cursor:pointer;font-family:'JetBrains Mono',ui-monospace,monospace;font-weight:500;font-size:13.5px;border:1px solid #CFD9DE;border-radius:999px;padding:10px 20px;background:#fff;color:#10222B}
  details.again summary::-webkit-details-marker{display:none}
  details.again summary:hover{border-color:#9FB1BA}
  details.again[open] summary{display:none}
  .again-row{display:flex;gap:8px;flex-wrap:wrap}
  .again-row input{flex:1 1 200px;min-width:0;font:inherit;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:14.5px;padding:11px 14px;border:1px solid #CFD9DE;border-radius:12px;background:#F4F7F9;color:#10222B}
  .again-row input:focus{outline:2px solid #2F8A36;border-color:#2F8A36}
  .again-row button{font:inherit;font-weight:600;padding:11px 22px;border:0;border-radius:999px;background:#2F8A36;color:#fff;cursor:pointer}
  .again-row button:hover{background:#236B29}
  ${extraCss}
  .sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
</style>
</head>
<body>
<header><div class="bar"><a href="/" aria-label="Open Source Fridays home"><img src="/Open_Source_Fridays_logo.png" alt="Open Source Fridays"></a><a class="home" href="/">Back to site</a></div></header>
<main>
  ${pageTitle ? `<p class="page-title">${escapeHtml(pageTitle)}</p>` : ''}
  ${subtitle ? `<p class="subtitle">${escapeHtml(subtitle)}</p>` : ''}
  ${address ? `<span class="chip">${escapeHtml(address)}</span>` : ''}
  <section class="card" aria-live="polite">
    ${kicker ? `<p class="kicker">${escapeHtml(kicker)}</p>` : status}
    <h1>${escapeHtml(heading)}</h1>
    ${message ? `<p class="msg">${escapeHtml(message)}</p>` : ''}
    ${list}
    ${note ? `<p class="note">${escapeHtml(note)}</p>` : ''}
    ${formHtml}
    ${extraHtml}
  </section>
</main>
</body>
</html>`;
}

export function send(res, status, html) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.end(html);
}

// Log the outcome only: never the ID, the IP or the key.
export const logOutcome = (page, outcome, reason) => console.log(`[verify-${page}] ${outcome}${reason ? ` (${reason})` : ''}`);

export { SITE_HOST };
