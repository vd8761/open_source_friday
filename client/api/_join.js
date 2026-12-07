// Shared code for the hidden Join page (/join): an individual pays on OSF through Razorpay and OSF reports the
// joining to DOS Club One (OSF_JOINING_BRIEF.md). Prices come only from One. Off unless OSF_JOIN_PAY=on.
// Never log names, emails or full references.
import { visitorIp } from './_verify.js';
import { formatRupees, postSignedToOne, razorpay } from './_renewal.js';

const ONE_BASE_URL = 'https://one.descienceosclub.com';
const TIMEOUT_MS = 5000;

export const joinEnabled = env => env.OSF_JOIN_PAY === 'on';

// The five study-status values One accepts (OSF_JOINING_BRIEF section 2).
export const STATUSES = [
  ['YEAR_1', '1st year'], ['YEAR_2', '2nd year'], ['YEAR_3', '3rd year'], ['YEAR_4', '4th year'], ['PASSED_OUT', 'Passed out'],
];
const STATUS_CODES = new Set(STATUSES.map(([code]) => code));
// "I am a" on the Join form (owner, 7 Dec 2026). A student picks a study year; a jobseeker (just passed out)
// or an employee (already working) is sent to One as PASSED_OUT. The choice itself stays on the Razorpay order.
export const MEMBER_TYPES = [['STUDENT', 'Student'], ['JOBSEEKER', 'Jobseeker'], ['EMPLOYEE', 'Employee']];
const MEMBER_TYPE_CODES = new Set(MEMBER_TYPES.map(([code]) => code));
export const STUDY_YEARS = STATUSES.filter(([code]) => code !== 'PASSED_OUT');

// Page-level messages, and the after-payment states from board 58 ("19 OSF website: After payment").
export const JOIN_MESSAGES = {
  priceUnavailable: "We couldn't load the price. Try again in a minute.",
  rateLimited: 'Too many lookups. Please try again in a minute.',
  paid: { title: 'Payment received', text: 'Check your email for your personal invitation. Open it and sign in with that account.' },
  pending: { title: 'We are confirming your payment', text: 'Do not pay again. We will email you within 30 minutes.' },
  notPaid: { title: 'Payment did not go through', text: 'You were not charged. If money left your account it returns in 5 to 7 working days.' },
  // OSF_JOINING_BRIEF 4A (approved): One answers 409.
  alreadyMember: { title: 'This email already has an account.', text: 'Sign in to DOS Club One to renew.' },
  cancelled: { title: 'You cancelled the payment.', text: '' },
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const YEAR = /^\d{4}$/;

// The Join form as typed. Returns { ok, value } or { ok: false, field, error }.
export function readJoinForm(input) {
  const body = input && typeof input === 'object' ? input : {};
  const name = typeof body.name === 'string' ? body.name.trim().replace(/\s+/g, ' ') : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const memberType = typeof body.memberType === 'string' ? body.memberType : '';
  // Only a student's study year is taken from the browser; the other two are always PASSED_OUT.
  const status = memberType === 'STUDENT' ? (typeof body.status === 'string' ? body.status : '') : 'PASSED_OUT';
  const passOutYear = typeof body.passOutYear === 'string' || typeof body.passOutYear === 'number' ? String(body.passOutYear).trim() : '';
  if (!name || name.length > 100) return { ok: false, field: 'name', error: 'Enter your full name.' };
  if (!EMAIL.test(email) || email.length > 200) return { ok: false, field: 'email', error: 'Enter a valid email address.' };
  if (!MEMBER_TYPE_CODES.has(memberType)) return { ok: false, field: 'memberType', error: 'Choose student, jobseeker or employee.' };
  if (memberType === 'STUDENT' && !STUDY_YEARS.some(([code]) => code === status)) return { ok: false, field: 'status', error: 'Choose your year of study.' };
  if (!YEAR.test(passOutYear)) return { ok: false, field: 'passOutYear', error: 'Enter your year of passing, for example 2027.' };
  // The three required boxes on board 56.
  if (body.adult !== true || body.noRefunds !== true || body.terms !== true) return { ok: false, field: 'consent', error: 'Tick all three boxes to continue.' };
  return { ok: true, value: { name, email, memberType, status, passOutYear } };
}

// Server-side GET to One with the OSF key and visitor IP. { kind: 'ok' | 'invalid' | 'rate_limited' | 'error', body }.
export async function getFromOne(pathAndQuery, { env, headers = {}, fetchImpl = fetch }) {
  const requestHeaders = { Accept: 'application/json' };
  if (env.OSF_CHECK_KEY) requestHeaders['X-OSF-Key'] = env.OSF_CHECK_KEY;
  const ip = visitorIp(headers);
  if (ip) requestHeaders['X-Visitor-IP'] = ip;
  const base = String(env.ONE_BASE_URL || ONE_BASE_URL).replace(/\/+$/, '');
  try {
    const res = await fetchImpl(`${base}${pathAndQuery}`, { headers: requestHeaders, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 429) return { kind: 'rate_limited' };
    if (res.status === 422) {
      let error = '';
      try { error = (await res.json())?.error; } catch { /* fall through */ }
      return typeof error === 'string' && error.trim() && error.length <= 200 ? { kind: 'invalid', error } : { kind: 'error', reason: 'status 422 without message' };
    }
    if (res.status !== 200) return { kind: 'error', reason: `status ${res.status}` };
    try { return { kind: 'ok', body: await res.json() }; } catch { return { kind: 'error', reason: 'invalid json' }; }
  } catch (error) {
    return { kind: 'error', reason: error?.name === 'TimeoutError' ? 'timeout' : 'network' };
  }
}

const isAmount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;

export function parsePricing(body) {
  if (!body || typeof body !== 'object') return null;
  const { studying, passedUnderOne, passedOverOne, gatewayPercent, gatewayEnabled } = body;
  if (![studying, passedUnderOne, passedOverOne, gatewayPercent].every(isAmount) || typeof gatewayEnabled !== 'boolean') return null;
  return { studying, passedUnderOne, passedOverOne, gatewayPercent, gatewayEnabled };
}

export function parseQuote(body) {
  if (!body || typeof body !== 'object') return null;
  const { tier, price, gatewayCharge, total, gatewayPercent } = body;
  if (!['STUDYING', 'UNDER_1Y', 'OVER_1Y'].includes(tier)) return null;
  if (![price, gatewayCharge, total, gatewayPercent].every(isAmount) || total <= 0) return null;
  return { tier, price, gatewayCharge, total, gatewayPercent };
}

// Optional status (DC-213): One answers 422 with a message when the year cannot go with the Year of study.
export const fetchQuote = (passOutYear, ctx, status) => getFromOne(
  `/api/pricing/quote?passOutYear=${encodeURIComponent(passOutYear)}${STATUS_CODES.has(status) ? `&status=${status}` : ''}`, ctx);

// "₹1,000" on the price card; "₹1,000.00" on the pay sheet (board 57).
export const rupee = value => `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 }).format(value)}`;
export const rupee2 = value => `₹${new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;
export { formatRupees };

// The order keeps what One needs later, so the result step reads it from Razorpay, not from the browser.
export const createJoinOrder = (form, quote, amountPaise, ctx) => razorpay('/v1/orders', {
  ...ctx, method: 'POST',
  body: {
    amount: amountPaise, currency: 'INR', receipt: `join-${Date.now().toString(36)}`,
    notes: { kind: 'join', name: form.name, email: form.email, member_type: form.memberType, status: form.status, pass_out_year: form.passOutYear, tier: quote.tier },
  },
});

// India date, YYYY-MM-DD.
export const indiaDate = (now = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

// Signed joining report (OSF_JOINING_BRIEF section 2).
export const reportJoining = (body, { env, fetchImpl = fetch, delayMs } = {}) =>
  postSignedToOne('/api/webhooks/joining', body, { secret: env.JOINING_WEBHOOK_SECRET, header: 'x-joining-signature', env, fetchImpl, ...(delayMs ? { delayMs } : {}) });

export const logJoin = (outcome, reason) => console.log(`[join-pay] ${outcome}${reason ? ` (${reason})` : ''}`);
