// GET /api/join-quote?passOutYear=YYYY[&status=YEAR_1..PASSED_OUT]: the price for this visitor, asked of One by the OSF server (board 56/57).
import { sendJson } from './_json.js';
import { fetchQuote, JOIN_MESSAGES, joinEnabled, logJoin, parseQuote } from './_join.js';

const YEAR = /^\d{4}$/;

export async function joinQuote(req, { env = process.env, fetchImpl = fetch } = {}) {
  if (!joinEnabled(env)) return { status: 404, body: { error: 'Not found' } };
  const year = String(Array.isArray(req.query?.passOutYear) ? req.query.passOutYear[0] : req.query?.passOutYear ?? '').trim();
  if (!YEAR.test(year)) return { status: 422, body: { error: 'Enter your year of passing, for example 2027.' } };
  const status = String(Array.isArray(req.query?.status) ? req.query.status[0] : req.query?.status ?? '');
  const result = await fetchQuote(year, { env, headers: req.headers || {}, fetchImpl }, status);
  if (result.kind === 'invalid') return { status: 422, body: { error: result.error } };
  if (result.kind === 'rate_limited') return { status: 429, body: { error: JOIN_MESSAGES.rateLimited } };
  const quote = result.kind === 'ok' ? parseQuote(result.body) : null;
  if (!quote) { logJoin('quote unavailable', result.reason || 'unexpected body'); return { status: 503, body: { error: JOIN_MESSAGES.priceUnavailable } }; }
  return { status: 200, body: { tier: quote.tier, price: quote.price, gatewayCharge: quote.gatewayCharge, total: quote.total, gatewayPercent: quote.gatewayPercent } };
}

export default async function handler(req, res) {
  const { status, body } = await joinQuote(req);
  sendJson(res, status, body);
}
