// POST /api/join-start: checks the Join form, asks One for the quote again, and makes the Razorpay order for One's total.
// The amount never comes from the browser.
import { sendJson } from './_json.js';
import { createJoinOrder, fetchQuote, JOIN_MESSAGES, joinEnabled, logJoin, parseQuote, readJoinForm } from './_join.js';
import { MERCHANT_NAME, razorpayKeys, toPaise } from './_renewal.js';

export async function joinStart(req, { env = process.env, fetchImpl = fetch } = {}) {
  if (!joinEnabled(env)) return { status: 404, body: { error: 'Not found' } };
  if (req.method !== 'POST') return { status: 405, body: { error: 'Method not allowed' } };
  const form = readJoinForm(req.body);
  if (!form.ok) return { status: 422, body: { field: form.field, error: form.error } };

  const result = await fetchQuote(form.value.passOutYear, { env, headers: req.headers || {}, fetchImpl }, form.value.status);
  if (result.kind === 'invalid') return { status: 422, body: { field: 'passOutYear', error: result.error } };
  if (result.kind === 'rate_limited') return { status: 429, body: { error: JOIN_MESSAGES.rateLimited } };
  const quote = result.kind === 'ok' ? parseQuote(result.body) : null;
  if (!quote) { logJoin('price unavailable', result.reason || 'unexpected body'); return { status: 503, body: { error: JOIN_MESSAGES.priceUnavailable } }; }

  const keys = razorpayKeys(env);
  if (!keys) { logJoin('price unavailable', 'razorpay keys missing or live'); return { status: 503, body: { error: JOIN_MESSAGES.priceUnavailable } }; }
  const amount = toPaise(quote.total);
  const order = await createJoinOrder(form.value, quote, amount, { keys, env, fetchImpl });
  if (!order.ok || typeof order.body?.id !== 'string') { logJoin('price unavailable', order.reason || 'no order id'); return { status: 503, body: { error: JOIN_MESSAGES.priceUnavailable } }; }
  logJoin('order created');
  return {
    status: 200,
    body: {
      key: keys.keyId, orderId: order.body.id, amount, currency: 'INR', merchant: MERCHANT_NAME,
      prefill: { name: form.value.name, email: form.value.email },
      quote: { tier: quote.tier, price: quote.price, gatewayCharge: quote.gatewayCharge, total: quote.total, gatewayPercent: quote.gatewayPercent },
    },
  };
}

export default async function handler(req, res) {
  const { status, body } = await joinStart(req);
  sendJson(res, status, body);
}
