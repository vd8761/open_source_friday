// POST /api/join-result: how Razorpay Checkout ended on the Join page. A payment is confirmed with Razorpay first;
// then OSF sends One the signed joining report. Nothing is reported for a cancelled or failed payment.
import { sendJson } from './_json.js';
import { indiaDate, JOIN_MESSAGES, joinEnabled, logJoin, reportJoining } from './_join.js';
import { fetchOrder, fetchOrderPayments, razorpayKeys, validPaymentSignature } from './_renewal.js';

export const maxDuration = 30;

const ORDER_ID = /^order_[A-Za-z0-9]{6,40}$/;
const PAYMENT_ID = /^pay_[A-Za-z0-9]{6,40}$/;
const STATUSES = new Set(['YEAR_1', 'YEAR_2', 'YEAR_3', 'YEAR_4', 'PASSED_OUT']);
const TIERS = new Set(['STUDYING', 'UNDER_1Y', 'OVER_1Y']);
const MEMBER_TYPES = new Set(['STUDENT', 'JOBSEEKER', 'EMPLOYEE']);

// result: PAID | ALREADY_MEMBER | PENDING | NOT_PAID | CANCELLED, with the board 58 wording.
const reply = (result, { title, text }, paymentRef) => ({ status: 200, body: { result, title, message: text, ...(paymentRef ? { paymentRef } : {}) } });
const pending = paymentRef => reply('PENDING', JOIN_MESSAGES.pending, paymentRef);

export async function joinResult(req, { env = process.env, fetchImpl = fetch, delayMs, now } = {}) {
  if (!joinEnabled(env)) return { status: 404, body: { error: 'Not found' } };
  if (req.method !== 'POST') return { status: 405, body: { error: 'Method not allowed' } };
  const input = req.body && typeof req.body === 'object' ? req.body : {};
  const orderId = typeof input.orderId === 'string' ? input.orderId : '';
  const outcome = ['paid', 'failed', 'cancelled'].includes(input.outcome) ? input.outcome : '';
  const paymentId = typeof input.paymentId === 'string' && PAYMENT_ID.test(input.paymentId) ? input.paymentId : '';
  if (!ORDER_ID.test(orderId) || !outcome) return { status: 400, body: { error: 'Bad request' } };

  const keys = razorpayKeys(env);
  if (!keys) { logJoin('unconfirmed', 'razorpay keys missing or live'); return pending(paymentId); }
  const ctx = { keys, env, fetchImpl };
  const order = await fetchOrder(orderId, ctx);
  if (!order.ok) { logJoin('unconfirmed', order.reason); return pending(paymentId); }
  const notes = order.body?.notes || {};
  if (notes.kind !== 'join' || !STATUSES.has(notes.status) || typeof notes.name !== 'string' || typeof notes.email !== 'string' || !Number.isInteger(order.body.amount)) {
    logJoin('rejected', 'not a join order');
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
    logJoin('unconfirmed', 'payment signature did not match');
    return pending(paymentId);
  } else {
    logJoin(outcome);
    return reply(outcome === 'failed' ? 'NOT_PAID' : 'CANCELLED', outcome === 'failed' ? JOIN_MESSAGES.notPaid : JOIN_MESSAGES.cancelled);
  }
  if (!paymentRef) { logJoin('unconfirmed', 'no payment id'); return pending(); }

  // passOutYear and tier: the year typed on OSF and the tier One's quote gave when the order was made
  // (ONE_JOINING_PASSOUT_YEAR_ISSUE.md, proposal A). One's schema strips keys it does not know yet.
  const passOutYear = /^\d{4}$/.test(String(notes.pass_out_year)) ? Number(notes.pass_out_year) : undefined;
  const tier = TIERS.has(notes.tier) ? notes.tier : undefined;
  // memberType: the "I am a" choice (ONE_MEMBER_TYPE_COLLEGE_COMPANY.md); optional, older orders have none.
  const memberType = MEMBER_TYPES.has(notes.member_type) ? notes.member_type : undefined;
  const report = await reportJoining({
    paymentRef, name: notes.name, email: notes.email, status: notes.status,
    amountRupees: order.body.amount / 100, paidOn: indiaDate(now),
    ...(passOutYear ? { passOutYear } : {}), ...(tier ? { tier } : {}), ...(memberType ? { memberType } : {}),
  }, { env, fetchImpl, delayMs });
  if (report.ok) { logJoin('reported'); return reply('PAID', JOIN_MESSAGES.paid, paymentRef); }
  if (report.status === 409) { logJoin('already a member'); return reply('ALREADY_MEMBER', JOIN_MESSAGES.alreadyMember, paymentRef); }
  // The brief asks for the payment reference here, so the payment can be matched by hand. No personal data.
  logJoin('unconfirmed', `${report.reason}; payment ${paymentRef}`);
  return pending(paymentRef);
}

export default async function handler(req, res) {
  const { status, body } = await joinResult(req);
  sendJson(res, status, body);
}
