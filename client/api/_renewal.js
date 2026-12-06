// Shared code for the hidden renewal payment page (/pay/renewal?ref=<uuid>), opened by DOS Club One in a new tab.
// Amounts come only from One; the Razorpay amount is set here on the server. Secrets never reach the browser or the logs.
// Off unless OSF_RENEWAL_PAY=on. Test-mode Razorpay keys only, unless OSF_RENEWAL_PAY_LIVE=on.
import crypto from 'node:crypto';

const ONE_BASE_URL = 'https://one.descienceosclub.com';
const RAZORPAY_BASE_URL = 'https://api.razorpay.com';
const RAZORPAY_TIMEOUT_MS = 10000;
const REPORT_TIMEOUT_MS = 5000;
const REPORT_RETRIES = 3;
const REPORT_RETRY_DELAY_MS = 2000;

export const MERCHANT_NAME = 'Descience Open Source Club';

export const RENEWAL_MESSAGES = {
  invalid: 'This payment link is not valid. Go back to DOS Club One and press Continue to payment again.',
  settled: 'This payment is already settled. You can close this tab.',
  priceUnavailable: "We couldn't load the price. Try again in a minute.",
  rateLimited: 'Too many lookups. Please try again in a minute.',
  PAID: 'Payment received. You can close this tab. The DOS Club One page updates by itself.',
  NOT_PAID: 'The payment did not go through. You can close this tab and try again from DOS Club One.',
  CANCELLED: 'You cancelled the payment. You can close this tab.',
  unconfirmed: 'We could not confirm your payment with DOS Club One. Do not pay again. Write to us with your payment reference.',
};

export const renewalEnabled = env => env.OSF_RENEWAL_PAY === 'on';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isRef = value => typeof value === 'string' && UUID.test(value);
export const readRef = value => String(Array.isArray(value) ? value[0] ?? '' : value ?? '').trim().toLowerCase();

const isAmount = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;

// One's answer for a ref. Anything outside the agreed shape is "couldn't load", never payable.
export function parseRenewal(body) {
  if (!body || typeof body !== 'object' || typeof body.status !== 'string') return null;
  if (body.status !== 'CONFIRMING') return { status: body.status };
  const { price, gatewayCharge, total, gatewayPercent } = body;
  if (![price, gatewayCharge, total, gatewayPercent].every(isAmount) || total <= 0) return null;
  return { status: 'CONFIRMING', price, gatewayCharge, total, gatewayPercent };
}

export const toPaise = rupees => Math.round(rupees * 100);
export const formatRupees = value => `Rs ${new Intl.NumberFormat('en-IN', { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 }).format(value)}`;

// Razorpay keys: present, and test mode unless live is switched on on purpose.
export function razorpayKeys(env) {
  const keyId = env.RAZORPAY_KEY_ID || '';
  const keySecret = env.RAZORPAY_KEY_SECRET || '';
  if (!keyId || !keySecret) return null;
  const testMode = keyId.startsWith('rzp_test_');
  if (!testMode && env.OSF_RENEWAL_PAY_LIVE !== 'on') return null;
  return { keyId, keySecret, testMode };
}

export async function razorpay(path, { keys, env, fetchImpl, method = 'GET', body }) {
  const base = String(env.RAZORPAY_BASE_URL || RAZORPAY_BASE_URL).replace(/\/+$/, '');
  const auth = Buffer.from(`${keys.keyId}:${keys.keySecret}`).toString('base64');
  try {
    const res = await fetchImpl(`${base}${path}`, {
      method, cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(RAZORPAY_TIMEOUT_MS),
      headers: { Authorization: `Basic ${auth}`, Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (!res.ok) return { ok: false, reason: `razorpay status ${res.status}` };
    return { ok: true, body: await res.json() };
  } catch (error) {
    return { ok: false, reason: error?.name === 'TimeoutError' ? 'razorpay timeout' : 'razorpay network' };
  }
}

// The order carries the amount from One's answer and the ref, so the result step can check both.
export const createOrder = (ref, amountPaise, ctx) => razorpay('/v1/orders', {
  ...ctx, method: 'POST', body: { amount: amountPaise, currency: 'INR', receipt: `renewal-${ref.slice(0, 8)}`, notes: { renewal_ref: ref } },
});
export const fetchOrder = (orderId, ctx) => razorpay(`/v1/orders/${encodeURIComponent(orderId)}`, ctx);
export const fetchOrderPayments = (orderId, ctx) => razorpay(`/v1/orders/${encodeURIComponent(orderId)}/payments`, ctx);

const safeEqualHex = (a, b) => {
  const x = Buffer.from(String(a), 'utf8');
  const y = Buffer.from(String(b), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// Razorpay Checkout's own confirmation: HMAC-SHA256 of "<order_id>|<payment_id>" with the key secret.
export const validPaymentSignature = (orderId, paymentId, signature, keySecret) =>
  typeof signature === 'string' && safeEqualHex(crypto.createHmac('sha256', keySecret).update(`${orderId}|${paymentId}`).digest('hex'), signature);

export const signBody = (raw, secret) => crypto.createHmac('sha256', secret).update(raw).digest('hex');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

// Signed POST from the OSF server to One: hex HMAC-SHA256 of the exact raw body in `header`.
// Retries network errors and 5xx up to 3 times, 2 s apart. Returns { ok, status, reason }; ok only on 200.
export async function postSignedToOne(path, payload, { secret, header, env, fetchImpl = fetch, delayMs = REPORT_RETRY_DELAY_MS }) {
  if (!secret) return { ok: false, reason: 'no webhook secret' };
  const raw = JSON.stringify(payload);
  const signature = signBody(raw, secret);
  const base = String(env.ONE_BASE_URL || ONE_BASE_URL).replace(/\/+$/, '');
  let reason = '';
  let status = 0;
  for (let attempt = 0; attempt <= REPORT_RETRIES; attempt += 1) {
    if (attempt) await sleep(delayMs);
    try {
      const res = await fetchImpl(`${base}${path}`, {
        method: 'POST', cache: 'no-store', redirect: 'manual', signal: AbortSignal.timeout(REPORT_TIMEOUT_MS),
        headers: { 'Content-Type': 'application/json', [header]: signature }, body: raw,
      });
      status = res.status;
      if (res.status === 200) return { ok: true, status };
      reason = `one status ${res.status}`;
      if (res.status < 500) return { ok: false, status, reason };
    } catch (error) {
      status = 0;
      reason = error?.name === 'TimeoutError' ? 'one timeout' : 'one network';
    }
  }
  return { ok: false, status, reason };
}

// Signed renewal report to One (OSF_RENEWAL_BRIEF Part D).
export const reportToOne = ({ ref, result, paymentRef }, { env, fetchImpl = fetch, delayMs = REPORT_RETRY_DELAY_MS } = {}) =>
  postSignedToOne('/api/webhooks/renewal', paymentRef ? { ref, result, paymentRef } : { ref, result },
    { secret: env.RENEWAL_WEBHOOK_SECRET, header: 'x-renewal-signature', env, fetchImpl, delayMs });

export const logRenewal = (outcome, reason) => console.log(`[renewal-pay] ${outcome}${reason ? ` (${reason})` : ''}`);
