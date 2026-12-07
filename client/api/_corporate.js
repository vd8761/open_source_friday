// Shared code for the hidden corporate supporting-member page (/join/corporate). Owner, 7 Dec 2026:
// a company pays on OSF through Razorpay. OSF is the front end; DOS Club One is the back end: the price comes from
// One's central rate card (GET /api/pricing, field `corporate`), and after Razorpay confirms the payment OSF sends
// One a signed report. One records it and sends the confirmation emails through Amazon SES
// (docs/v2/ONE_CENTRAL_EMAIL_BRIEF.md, section 4). OSF sends no email.
// Off unless OSF_CORPORATE_PAY=on. Never log names, emails or full references.
import { postSignedToOne, razorpay } from './_renewal.js';

export const corporateEnabled = env => env.OSF_CORPORATE_PAY === 'on';

// One's rate card, with the corporate price. Null when One does not give a usable corporate price yet.
export function parseCorporatePricing(body) {
  if (!body || typeof body !== 'object') return null;
  const { corporate, gatewayPercent, gatewayEnabled } = body;
  if (typeof corporate !== 'number' || !Number.isInteger(corporate) || corporate <= 0) return null;
  if (typeof gatewayPercent !== 'number' || !Number.isFinite(gatewayPercent) || gatewayPercent < 0 || typeof gatewayEnabled !== 'boolean') return null;
  return { corporate, gatewayPercent, gatewayEnabled };
}

// Owner (chat, 7 Dec 2026): the corporate price also carries the gateway charge, like individual payments.
// Same rounding as One's gatewayCharge (price x percent / 100, to the paisa), which One's corporate webhook checks.
export function corporateQuote({ corporate: price, gatewayPercent, gatewayEnabled }) {
  const gatewayCharge = gatewayEnabled ? Math.round(price * gatewayPercent) / 100 : 0;
  return { price, gatewayCharge, total: Math.round((price + gatewayCharge) * 100) / 100, gatewayPercent: gatewayEnabled ? gatewayPercent : 0 };
}

export const CORPORATE_MESSAGES = {
  priceUnavailable: "We couldn't load the price. Try again in a minute.",
  paid: { title: 'Payment received', text: 'Check your email for your payment confirmation. Keep it for your records.' },
  pending: { title: 'We are confirming your payment', text: 'Do not pay again. We will email you within 30 minutes.' },
  notPaid: { title: 'Payment did not go through', text: 'You were not charged. If money left your account it returns in 5 to 7 working days.' },
  cancelled: { title: 'You cancelled the payment.', text: '' },
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MOBILE = /^[6-9]\d{9}$/;
const GSTIN = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const clean = (value, max) => (typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '').slice(0, max + 1);

// The corporate form as typed. Returns { ok, value } or { ok: false, field, error }.
export function readCorporateForm(input) {
  const body = input && typeof input === 'object' ? input : {};
  const company = clean(body.company, 150);
  const contact = clean(body.contact, 100);
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const mobile = (typeof body.mobile === 'string' ? body.mobile : '').replace(/[\s-]/g, '').replace(/^(\+91|0)/, '');
  const gstin = clean(body.gstin, 15).toUpperCase().replace(/\s/g, '');
  if (company.length < 2 || company.length > 150) return { ok: false, field: 'company', error: 'Enter your company name.' };
  if (contact.length < 2 || contact.length > 100) return { ok: false, field: 'contact', error: 'Enter the contact person’s name.' };
  if (!EMAIL.test(email) || email.length > 200) return { ok: false, field: 'email', error: 'Enter a valid work email address.' };
  if (!MOBILE.test(mobile)) return { ok: false, field: 'mobile', error: 'Enter a 10 digit mobile number.' };
  if (gstin && !GSTIN.test(gstin)) return { ok: false, field: 'gstin', error: 'Enter a valid 15 character GSTIN, or leave it empty.' };
  if (body.noRefunds !== true || body.terms !== true) return { ok: false, field: 'consent', error: 'Tick both boxes to continue.' };
  return { ok: true, value: { company, contact, email, mobile, gstin } };
}

// The order keeps what One's report needs, so the result step reads it from Razorpay, not the browser.
export const createCorporateOrder = (form, quote, amountPaise, ctx) => razorpay('/v1/orders', {
  ...ctx, method: 'POST',
  body: {
    amount: amountPaise, currency: 'INR', receipt: `corp-${Date.now().toString(36)}`,
    notes: { kind: 'corporate', company: form.company, contact: form.contact, email: form.email, mobile: form.mobile, gstin: form.gstin,
      price: String(quote.price), gateway_charge: String(quote.gatewayCharge) },
  },
});

// Signed corporate payment report to One (DC-231). One checks it with the joining secret, so OSF signs with it too.
export const reportCorporate = (body, { env, fetchImpl = fetch, delayMs } = {}) =>
  postSignedToOne('/api/webhooks/corporate', body, { secret: env.JOINING_WEBHOOK_SECRET, header: 'x-corporate-signature', env, fetchImpl, ...(delayMs ? { delayMs } : {}) });

export const logCorporate = (outcome, reason) => console.log(`[corporate-pay] ${outcome}${reason ? ` (${reason})` : ''}`);
