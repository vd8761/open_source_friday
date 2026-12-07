// Shared code for the hidden corporate supporting-member page (/join/corporate). Owner, 7 Dec 2026:
// a company pays on OSF through Razorpay and gets a payment confirmation email. Nothing is sent to DOS Club One
// yet: company sign-in, posting internships and jobs, and finding students come in phase 2.
// Off unless OSF_CORPORATE_PAY=on. The price is the owner's setting CORPORATE_PRICE_RUPEES; the gateway percent
// comes from One's rate card (GET /api/pricing). Never log names, emails or full references.
import { escapeHtml } from './_verify.js';
import { razorpay } from './_renewal.js';
import { indiaDate, rupee2 } from './_join.js';

export const corporateEnabled = env => env.OSF_CORPORATE_PAY === 'on';

// Owner's price in rupees, without GST and without the gateway charge. Missing or odd means no payment.
export function corporatePrice(env) {
  const value = Number(String(env.CORPORATE_PRICE_RUPEES ?? '').trim());
  return Number.isFinite(value) && value > 0 && value <= 1_000_000 ? value : null;
}

// Same rounding as One's gatewayCharge (price x percent / 100, to the paisa).
export function corporateQuote(price, { gatewayPercent, gatewayEnabled }) {
  const gatewayCharge = gatewayEnabled ? Math.round(price * gatewayPercent) / 100 : 0;
  return { price, gatewayCharge, total: Math.round((price + gatewayCharge) * 100) / 100, gatewayPercent: gatewayEnabled ? gatewayPercent : 0 };
}

export const CORPORATE_MESSAGES = {
  priceUnavailable: "We couldn't load the price. Try again in a minute.",
  paid: { title: 'Payment received', text: 'We have emailed your payment confirmation. Keep it for your records.' },
  paidNoEmail: { title: 'Payment received', text: 'We could not send your confirmation email just now. Keep the payment reference below and write to us if you need the confirmation.' },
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

// The order keeps what the confirmation email needs, so the result step reads it from Razorpay, not the browser.
// Razorpay notes values are limited to 256 characters, which the form limits respect.
export const createCorporateOrder = (form, quote, amountPaise, ctx) => razorpay('/v1/orders', {
  ...ctx, method: 'POST',
  body: {
    amount: amountPaise, currency: 'INR', receipt: `corp-${Date.now().toString(36)}`,
    notes: { kind: 'corporate', company: form.company, contact: form.contact, email: form.email, mobile: form.mobile, gstin: form.gstin, price: String(quote.price) },
  },
});

// After the emails are sent the order is marked, so "Check status" or a second result call does not email again.
export const markEmailed = (orderId, notes, ctx) => razorpay(`/v1/orders/${encodeURIComponent(orderId)}`, {
  ...ctx, method: 'PATCH', body: { notes: { ...notes, emailed: 'yes' } },
});

// ---- Email (Sender.net, the provider OSF already uses: docs/v2/email-delivery-setup.md) ----

const SENDER_URL = 'https://api.sender.net/v2/message/send';
const allowlist = env => String(env.TEST_EMAIL_ALLOWLIST || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);

// Test-mode payments only email the test allowlist; everything else is a logged dry run.
export async function sendEmail({ to, name, subject, text, html }, { env, fetchImpl = fetch, testMode }) {
  if (!env.SENDER_API_TOKEN || !env.SENDER_FROM_EMAIL) return { ok: false, reason: 'email not configured' };
  if (testMode && !allowlist(env).includes(String(to).toLowerCase())) return { ok: false, reason: 'test mode dry run' };
  try {
    const res = await fetchImpl(SENDER_URL, {
      method: 'POST', signal: AbortSignal.timeout(15000), cache: 'no-store',
      headers: { Authorization: `Bearer ${env.SENDER_API_TOKEN}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ from: { email: env.SENDER_FROM_EMAIL, name: env.SENDER_FROM_NAME || 'Descience Open Source Club' }, to: { email: to, name: name || undefined }, subject, text, html }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.success === false) return { ok: false, reason: `sender status ${res.status}` };
    return { ok: true, emailId: body.emailId };
  } catch (error) {
    return { ok: false, reason: error?.name === 'TimeoutError' ? 'sender timeout' : 'sender network' };
  }
}

const HELP_EMAIL = 'info@descienceosclub.com';

// The payer's confirmation. Only facts from the order and the payment.
export function confirmationEmail({ notes, amountRupees, paymentRef, paidOn }) {
  const price = Number(notes.price);
  const charge = Math.round((amountRupees - price) * 100) / 100;
  const lines = [
    ['Company', notes.company],
    ...(notes.gstin ? [['GSTIN', notes.gstin]] : []),
    ['Membership', 'DOS Club supporting member (company)'],
    ['Price', rupee2(price)],
    ...(charge > 0 ? [['Payment gateway charge', rupee2(charge)]] : []),
    ['Total paid', rupee2(amountRupees)],
    ['Paid on', paidOn],
    ['Payment reference', paymentRef],
  ];
  const first = String(notes.contact || '').split(' ')[0] || 'there';
  const next = 'Company sign-in, posting internships and jobs, and finding students come in the next phase. We will write to you when they open.';
  const text = [`Hello ${first},`, '', 'Thank you for supporting the Descience Open Source Club community. We have received your payment.', '',
    ...lines.map(([k, v]) => `${k}: ${v}`), '', next, '', `Questions? Write to ${HELP_EMAIL} with your payment reference.`, '', 'Descience Open Source Club'].join('\n');
  const rows = lines.map(([k, v]) => `<tr><td style="padding:6px 12px 6px 0;color:#5B6F7A">${escapeHtml(k)}</td><td style="padding:6px 0;font-weight:600">${escapeHtml(v)}</td></tr>`).join('');
  const html = `<div style="font-family:Arial,sans-serif;color:#10222B;font-size:15px;line-height:1.5">
<p>Hello ${escapeHtml(first)},</p>
<p>Thank you for supporting the Descience Open Source Club community. We have received your payment.</p>
<table style="border-collapse:collapse;margin:12px 0">${rows}</table>
<p>${escapeHtml(next)}</p>
<p>Questions? Write to <a href="mailto:${HELP_EMAIL}">${HELP_EMAIL}</a> with your payment reference.</p>
<p>Descience Open Source Club</p></div>`;
  return { subject: 'Payment received: DOS Club supporting membership', text, html };
}

// Optional copy for the club (owner sets CORPORATE_NOTIFY_EMAIL).
export function notifyEmail({ notes, amountRupees, paymentRef, paidOn }) {
  const lines = [['Company', notes.company], ['Contact', notes.contact], ['Email', notes.email], ['Mobile', notes.mobile], ...(notes.gstin ? [['GSTIN', notes.gstin]] : []),
    ['Total paid', rupee2(amountRupees)], ['Paid on', paidOn], ['Payment reference', paymentRef]];
  const text = ['A company paid for a supporting membership on the OSF website.', '', ...lines.map(([k, v]) => `${k}: ${v}`)].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px"><p>A company paid for a supporting membership on the OSF website.</p><table>${lines.map(([k, v]) => `<tr><td style="padding:4px 12px 4px 0;color:#5B6F7A">${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`).join('')}</table></div>`;
  return { subject: `New supporting member: ${notes.company}`, text, html };
}

export { indiaDate };
export const logCorporate = (outcome, reason) => console.log(`[corporate-pay] ${outcome}${reason ? ` (${reason})` : ''}`);
