// POST /api/corporate-result: how Razorpay Checkout ended on the corporate page, and the "Check status" button.
// A payment is confirmed with Razorpay first; then the payer gets the confirmation email (and the club a copy,
// if CORPORATE_NOTIFY_EMAIL is set). Nothing is sent for a cancelled or failed payment, and nothing twice.
import { sendJson } from './_json.js';
import { formatDay } from './_verify.js';
import { fetchOrder, fetchOrderPayments, razorpayKeys, validPaymentSignature } from './_renewal.js';
import { confirmationEmail, CORPORATE_MESSAGES, corporateEnabled, indiaDate, logCorporate, markEmailed, notifyEmail, sendEmail } from './_corporate.js';

export const maxDuration = 30;

const ORDER_ID = /^order_[A-Za-z0-9]{6,40}$/;
const PAYMENT_ID = /^pay_[A-Za-z0-9]{6,40}$/;
const reply = (result, { title, text }, paymentRef) => ({ status: 200, body: { result, title, message: text, ...(paymentRef ? { paymentRef } : {}) } });
const pending = paymentRef => reply('PENDING', CORPORATE_MESSAGES.pending, paymentRef);

export async function corporateResult(req, { env = process.env, fetchImpl = fetch, now } = {}) {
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
  if (notes.kind !== 'corporate' || typeof notes.email !== 'string' || typeof notes.company !== 'string' || !Number.isInteger(order.body.amount)) {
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

  let emailed = notes.emailed === 'yes';
  if (!emailed) {
    const facts = { notes, amountRupees: order.body.amount / 100, paymentRef, paidOn: formatDay(indiaDate(now)) };
    const sent = await sendEmail({ to: notes.email, name: notes.contact, ...confirmationEmail(facts) }, { env, fetchImpl, testMode: keys.testMode });
    if (env.CORPORATE_NOTIFY_EMAIL) {
      const copy = await sendEmail({ to: env.CORPORATE_NOTIFY_EMAIL, ...notifyEmail(facts) }, { env, fetchImpl, testMode: keys.testMode });
      if (!copy.ok) logCorporate('club copy not sent', `${copy.reason}; payment ${paymentRef}`);
    }
    if (sent.ok) {
      emailed = true;
      const marked = await markEmailed(orderId, notes, ctx);
      logCorporate('paid, email sent', marked.ok ? '' : `order not marked: ${marked.reason}`);
    } else {
      // The payment is safe; the reference lets the club send the confirmation by hand. No personal data.
      logCorporate('paid, email not sent', `${sent.reason}; payment ${paymentRef}`);
    }
  } else {
    logCorporate('paid, already emailed');
  }
  return reply('PAID', emailed ? CORPORATE_MESSAGES.paid : CORPORATE_MESSAGES.paidNoEmail, paymentRef);
}

export default async function handler(req, res) {
  const { status, body } = await corporateResult(req);
  sendJson(res, status, body);
}
