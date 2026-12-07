// POST /api/corporate-result: how Razorpay Checkout ended on the corporate page, and the "Check status" button.
// A payment is confirmed with Razorpay first; then OSF sends One the signed corporate report. One records the
// payment and sends the confirmation emails (ONE_CENTRAL_EMAIL_BRIEF section 4). Nothing is reported for a
// cancelled or failed payment; One treats a repeated paymentRef as already done.
import { sendJson } from './_json.js';
import { indiaDate } from './_join.js';
import { fetchOrder, fetchOrderPayments, razorpayKeys, validPaymentSignature } from './_renewal.js';
import { CORPORATE_MESSAGES, corporateEnabled, logCorporate, reportCorporate } from './_corporate.js';

export const maxDuration = 30;

const ORDER_ID = /^order_[A-Za-z0-9]{6,40}$/;
const PAYMENT_ID = /^pay_[A-Za-z0-9]{6,40}$/;
const reply = (result, { title, text }, paymentRef) => ({ status: 200, body: { result, title, message: text, ...(paymentRef ? { paymentRef } : {}) } });
const pending = paymentRef => reply('PENDING', CORPORATE_MESSAGES.pending, paymentRef);
const number = value => (value === '' || value == null ? NaN : Number(value));

export async function corporateResult(req, { env = process.env, fetchImpl = fetch, delayMs, now } = {}) {
  if (!corporateEnabled(env)) return { status: 404, body: { error: 'Not found' } };
  if (req.method !== 'POST') return { status: 405, body: { error: 'Method not allowed' } };
  const input = req.body && typeof req.body === 'object' ? req.body : {};
  const orderId = typeof input.orderId === 'string' ? input.orderId : '';
  const outcome = ['paid', 'failed', 'cancelled'].includes(input.outcome) ? input.outcome : '';
  const paymentId = typeof input.paymentId === 'string' && PAYMENT_ID.test(input.paymentId) ? input.paymentId : '';
  if (!ORDER_ID.test(orderId) || !outcome) return { status: 400, body: { error: 'Bad request' } };

  const keys = razorpayKeys(env);
  if (!keys) { logCorporate('unconfirmed', 'razorpay keys missing or live'); return pending(paymentId); }
  const ctx = { keys, env, fetchImpl };
  const order = await fetchOrder(orderId, ctx);
  if (!order.ok) { logCorporate('unconfirmed', order.reason); return pending(paymentId); }
  const notes = order.body?.notes || {};
  const price = number(notes.price);
  const gatewayCharge = number(notes.gateway_charge);
  if (notes.kind !== 'corporate' || typeof notes.email !== 'string' || typeof notes.company !== 'string' || !Number.isInteger(order.body.amount)
    || !Number.isFinite(price) || !Number.isFinite(gatewayCharge)) {
    logCorporate('rejected', 'not a corporate order');
    return { status: 400, body: { error: 'Bad request' } };
  }

  // Decide from Razorpay, not from the browser.
  let paymentRef = '';
  if (outcome === 'paid' && paymentId && validPaymentSignature(orderId, paymentId, input.signature, keys.keySecret)) {
    paymentRef = paymentId;
  } else if (order.body.status === 'paid') {
    const payments = await fetchOrderPayments(orderId, ctx);
    const captured = payments.ok && Array.isArray(payments.body?.items) ? payments.body.items.find(p => p?.status === 'captured') : null;
    paymentRef = typeof captured?.id === 'string' ? captured.id : paymentId;
  } else if (outcome === 'paid') {
    logCorporate('unconfirmed', 'payment signature did not match');
    return pending(paymentId);
  } else {
    logCorporate(outcome);
    return reply(outcome === 'failed' ? 'NOT_PAID' : 'CANCELLED', outcome === 'failed' ? CORPORATE_MESSAGES.notPaid : CORPORATE_MESSAGES.cancelled);
  }
  if (!paymentRef) { logCorporate('unconfirmed', 'no payment id'); return pending(); }

  const report = await reportCorporate({
    paymentRef, company: notes.company, contact: notes.contact, email: notes.email, mobile: notes.mobile,
    ...(notes.gstin ? { gstin: notes.gstin } : {}),
    price, gatewayCharge, amountRupees: order.body.amount / 100, paidOn: indiaDate(now),
  }, { env, fetchImpl, delayMs });
  if (report.ok) { logCorporate('reported'); return reply('PAID', CORPORATE_MESSAGES.paid, paymentRef); }
  // The payment reference lets the club match the payment by hand. No personal data.
  logCorporate('unconfirmed', `${report.reason}; payment ${paymentRef}`);
  return pending(paymentRef);
}

export default async function handler(req, res) {
  const { status, body } = await corporateResult(req);
  sendJson(res, status, body);
}
