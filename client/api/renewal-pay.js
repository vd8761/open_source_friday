// Hidden renewal payment page: /pay/renewal?ref=<uuid> (rewritten here by vercel.json). Opened by DOS Club One in a new tab.
// Not linked anywhere, noindex, no-store. Off unless OSF_RENEWAL_PAY=on.
import { callOne, escapeHtml, renderPage, send } from './_verify.js';
import { createOrder, formatRupees, isRef, logRenewal, MERCHANT_NAME, parseRenewal, razorpayKeys, readRef, renewalEnabled, RENEWAL_MESSAGES, toPaise } from './_renewal.js';

const base = { title: 'Renewal payment', pageTitle: 'Renewal payment', subtitle: 'DOS Club membership, 52 weeks.' };
const message = (status, heading, tone = 'muted') => ({ status, html: renderPage({ ...base, tone, heading }) });

const PAY_CSS = `
  .pay-btn{margin-top:20px;width:100%;font:inherit;font-weight:600;font-size:16px;padding:14px 22px;border:0;border-radius:999px;background:#2F8A36;color:#fff;cursor:pointer}
  .pay-btn:hover{background:#236B29}
  .pay-btn[disabled]{background:#9FB1BA;cursor:default}
  .pay-status{margin:16px 0 0;font-size:15px;line-height:1.5;color:#10222B}
  .pay-status[hidden]{display:none}
  .pay-status.good{color:#236B29}.pay-status.bad{color:#B42318}
  dl.rows div:first-child dd{font-family:inherit;font-size:15.5px}
  dl.rows div:last-child dd{font-weight:600;font-size:17px}`;

// JSON for an inline <script>: no way to close the tag early.
const inlineJson = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

function payHtml(checkout, total) {
  return `<button class="pay-btn" id="pay" type="button">Pay ${escapeHtml(formatRupees(total))}</button>
    <p class="pay-status" id="pay-status" role="status" hidden></p>
    <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
    <script>(function(){
      var c=${inlineJson(checkout)};
      var btn=document.getElementById('pay'),out=document.getElementById('pay-status'),finished=false,failed=false;
      function show(text,tone){out.textContent=text;out.className='pay-status'+(tone?' '+tone:'');out.hidden=false;}
      function finish(outcome,extra){
        if(finished)return;finished=true;btn.hidden=true;show('Confirming your payment. Do not close this tab.');
        var body={ref:c.ref,orderId:c.orderId,outcome:outcome};
        if(extra){body.paymentId=extra.razorpay_payment_id;body.signature=extra.razorpay_signature;}
        fetch('/api/renewal-pay-result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
          .then(function(r){return r.json();})
          .then(function(d){show(d.message+(d.paymentRef&&d.result!=='PAID'?' Payment reference: '+d.paymentRef:''),d.result==='PAID'?'good':(d.result?'':'bad'));})
          .catch(function(){show(c.unconfirmed+(body.paymentId?' Payment reference: '+body.paymentId:''),'bad');});
      }
      btn.addEventListener('click',function(){
        if(typeof Razorpay!=='function'){show(c.unavailable,'bad');return;}
        var rzp=new Razorpay({key:c.key,order_id:c.orderId,amount:c.amount,currency:'INR',name:c.merchant,description:'DOS Club membership renewal',
          theme:{color:'#2F8A36'},handler:function(resp){finish('paid',resp);},modal:{ondismiss:function(){finish(failed?'failed':'cancelled');}}});
        rzp.on('payment.failed',function(){failed=true;});
        rzp.open();
      });
    })();</script>`;
}

export async function renewalPage(req, { env = process.env, fetchImpl = fetch } = {}) {
  if (!renewalEnabled(env)) return { status: 404, html: renderPage({ title: 'Page not found', heading: 'Page not found', message: 'This page is not available.' }) };
  const ref = readRef(req.query?.ref);
  if (!isRef(ref)) { logRenewal('invalid ref'); return message(404, RENEWAL_MESSAGES.invalid); }

  const result = await callOne('/api/renewal/pay', ref, { env, headers: req.headers || {}, fetchImpl });
  if (result.kind === 'not_found') { logRenewal('unknown ref'); return message(404, RENEWAL_MESSAGES.invalid); }
  if (result.kind === 'rate_limited') { logRenewal('rate limited'); return message(429, RENEWAL_MESSAGES.rateLimited); }
  const renewal = result.kind === 'ok' ? parseRenewal(result.body) : null;
  if (!renewal) { logRenewal('price unavailable', result.reason || 'unexpected body'); return message(503, RENEWAL_MESSAGES.priceUnavailable); }
  if (renewal.status !== 'CONFIRMING') { logRenewal('settled'); return message(200, RENEWAL_MESSAGES.settled); }

  const keys = razorpayKeys(env);
  if (!keys) { logRenewal('price unavailable', 'razorpay keys missing or live'); return message(503, RENEWAL_MESSAGES.priceUnavailable); }
  const amount = toPaise(renewal.total);
  const order = await createOrder(ref, amount, { keys, env, fetchImpl });
  if (!order.ok || typeof order.body?.id !== 'string') { logRenewal('price unavailable', order.reason || 'no order id'); return message(503, RENEWAL_MESSAGES.priceUnavailable); }
  logRenewal('shown');

  const checkout = {
    key: keys.keyId, orderId: order.body.id, amount, ref, merchant: MERCHANT_NAME,
    unconfirmed: RENEWAL_MESSAGES.unconfirmed, unavailable: RENEWAL_MESSAGES.priceUnavailable,
  };
  return {
    status: 200,
    html: renderPage({
      ...base,
      ...(keys.testMode ? { kicker: 'Test mode' } : {}),
      heading: `${formatRupees(renewal.price)} + ${renewal.gatewayPercent}% gateway charge`,
      rows: [
        ['Price', formatRupees(renewal.price)],
        [`Gateway charge (${renewal.gatewayPercent}%)`, formatRupees(renewal.gatewayCharge)],
        ['Total', formatRupees(renewal.total)],
      ],
      note: 'Total shown by Razorpay includes the charge. The secure Razorpay window opens over this page. We never see your card details.',
      extraCss: PAY_CSS,
      extraHtml: payHtml(checkout, renewal.total),
    }),
  };
}

export default async function handler(req, res) {
  const { status, html } = await renewalPage(req);
  send(res, status, html);
}
