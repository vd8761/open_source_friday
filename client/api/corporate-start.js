// POST /api/corporate-start: checks the corporate form and makes the Razorpay order on the server.
// The amount never comes from the browser: the owner's price plus One's gateway percent.
import { sendJson } from './_json.js';
import { getFromOne, parsePricing } from './_join.js';
import { MERCHANT_NAME, razorpayKeys, toPaise } from './_renewal.js';
import { CORPORATE_MESSAGES, corporateEnabled, corporatePrice, corporateQuote, createCorporateOrder, logCorporate, readCorporateForm } from './_corporate.js';

export async function corporateStart(req, { env = process.env, fetchImpl = fetch } = {}) {
  if (!corporateEnabled(env)) return { status: 404, body: { error: 'Not found' } };
  if (req.method !== 'POST') return { status: 405, body: { error: 'Method not allowed' } };
  const form = readCorporateForm(req.body);
  if (!form.ok) return { status: 422, body: { field: form.field, error: form.error } };

  const price = corporatePrice(env);
  const result = price ? await getFromOne('/api/pricing', { env, headers: req.headers || {}, fetchImpl }) : { kind: 'error', reason: 'price not set' };
  const pricing = result.kind === 'ok' ? parsePricing(result.body) : null;
  const keys = razorpayKeys(env);
  if (!pricing || !keys) { logCorporate('price unavailable', !pricing ? result.reason || result.kind : 'razorpay keys missing or live'); return { status: 503, body: { error: CORPORATE_MESSAGES.priceUnavailable } }; }

  const quote = corporateQuote(price, pricing);
  const amount = toPaise(quote.total);
  const order = await createCorporateOrder(form.value, quote, amount, { keys, env, fetchImpl });
  if (!order.ok || typeof order.body?.id !== 'string') { logCorporate('price unavailable', order.reason || 'no order id'); return { status: 503, body: { error: CORPORATE_MESSAGES.priceUnavailable } }; }
  logCorporate('order created');
  return {
    status: 200,
    body: { key: keys.keyId, orderId: order.body.id, amount, currency: 'INR', merchant: MERCHANT_NAME,
      prefill: { name: form.value.contact, email: form.value.email, contact: form.value.mobile }, quote },
  };
}

export default async function handler(req, res) {
  const { status, body } = await corporateStart(req);
  sendJson(res, status, body);
}
