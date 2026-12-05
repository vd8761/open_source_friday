// POST /api/renewal-pay-result: the renewal page tells OSF how Razorpay Checkout ended.
// OSF checks it with Razorpay first, then sends the signed report to One from here. The browser never reports to One.
import { fetchOrder, fetchOrderPayments, isRef, logRenewal, razorpayKeys, readRef, renewalEnabled, RENEWAL_MESSAGES, reportToOne, validPaymentSignature } from './_renewal.js';

export const maxDuration = 30;

const ORDER_ID = /^order_[A-Za-z0-9]{6,40}$/;
const PAYMENT_ID = /^pay_[A-Za-z0-9]{6,40}$/;
const OUTCOMES = { paid: 'PAID', failed: 'NOT_PAID', cancelled: 'CANCELLED' };

const unconfirmed = paymentRef => ({ status: 200, body: { result: null, message: RENEWAL_MESSAGES.unconfirmed, ...(paymentRef ? { paymentRef } : {}) } });

export async function renewalResult(req, { env = process.env, fetchImpl = fetch, delayMs } = {}) {
  if (!renewalEnabled(env)) return { status: 404, body: { error: 'Not found' } };
  if (req.method !== 'POST') return { status: 405, body: { error: 'Method not allowed' } };
  const input = req.body && typeof req.body === 'object' ? req.body : {};
  const ref = readRef(input.ref);
  const orderId = typeof input.orderId === 'string' ? input.orderId : '';
  const outcome = OUTCOMES[input.outcome];
  const paymentId = typeof input.paymentId === 'string' && PAYMENT_ID.test(input.paymentId) ? input.paymentId : '';
  if (!isRef(ref) || !ORDER_ID.test(orderId) || !outcome) return { status: 400, body: { error: 'Bad request' } };

  const keys = razorpayKeys(env);
  if (!keys) { logRenewal('unconfirmed', 'razorpay keys missing or live'); return unconfirmed(paymentId); }
  const ctx = { keys, env, fetchImpl };

  // The order must be the one OSF made for this ref.
  const order = await fetchOrder(orderId, ctx);
  if (!order.ok) { logRenewal('unconfirmed', order.reason); return unconfirmed(paymentId); }
  if (order.body?.notes?.renewal_ref !== ref) { logRenewal('rejected', 'order does not match ref'); return { status: 400, body: { error: 'Bad request' } }; }

  // Decide the result from Razorpay, not from the browser.
  let result = null;
  let paymentRef = '';
  if (outcome === 'PAID' && paymentId && validPaymentSignature(orderId, paymentId, input.signature, keys.keySecret)) {
    result = 'PAID'; paymentRef = paymentId;
  } else if (order.body.status === 'paid') {
    const payments = await fetchOrderPayments(orderId, ctx);
    const captured = payments.ok && Array.isArray(payments.body?.items) ? payments.body.items.find(p => p?.status === 'captured') : null;
    result = 'PAID'; paymentRef = typeof captured?.id === 'string' ? captured.id : paymentId;
  } else if (outcome === 'PAID') {
    logRenewal('unconfirmed', 'payment signature did not match');
    return unconfirmed(paymentId);
  } else {
    result = outcome;
  }

  const report = await reportToOne({ ref, result, ...(paymentRef ? { paymentRef } : {}) }, { env, fetchImpl, delayMs });
  if (!report.ok) {
    // The brief asks for the ref here so the payment can be matched by hand. No personal data.
    logRenewal('unconfirmed', `${report.reason}; ref ${ref}`);
    return unconfirmed(paymentRef);
  }
  logRenewal(`reported ${result}`);
  return { status: 200, body: { result, message: RENEWAL_MESSAGES[result], ...(paymentRef ? { paymentRef } : {}) } };
}

export default async function handler(req, res) {
  const { status, body } = await renewalResult(req);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.end(JSON.stringify(body));
}
