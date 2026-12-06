// Hidden Join page: /join (rewritten here by vercel.json). Not linked anywhere, noindex, no-store. Off unless OSF_JOIN_PAY=on.
// Prices from One (GET /api/pricing); the visitor's quote, order and report go through the OSF server only.
import { escapeHtml, renderPage, send } from './_verify.js';
import { getFromOne, JOIN_MESSAGES, joinEnabled, logJoin, parsePricing, rupee, STATUSES } from './_join.js';
import { MERCHANT_NAME, razorpayKeys } from './_renewal.js';

const INTRO = 'One payment gives you 52 weeks of Friday sessions, certificates, Skills DNA and hackathons. Your price depends on your study status.';
const base = { title: 'Join DOS Club', pageTitle: 'Join DOS Club', subtitle: INTRO };

const FORM_CSS = `
  .join-form{margin-top:22px;padding-top:20px;border-top:1px solid #E6ECEF;display:grid;gap:16px}
  .field{display:grid;gap:6px}
  .field label{font-size:14px;font-weight:600}
  .field label .req{color:#B42318}
  .field input,.field select{font:inherit;font-size:15px;padding:11px 14px;border:1px solid #CFD9DE;border-radius:12px;background:#F4F7F9;color:#10222B;width:100%}
  .field input:focus,.field select:focus{outline:2px solid #2F8A36;border-color:#2F8A36}
  .hint{margin:0;font-size:13px;color:#5B6F79;line-height:1.45}
  .err{margin:0;font-size:13px;color:#B42318}
  .err:empty{display:none}
  .sheet{border:1px solid #E1E7EA;border-radius:14px;padding:14px 16px;background:#F9FBFC;display:grid;gap:4px}
  .sheet[hidden]{display:none}
  .sheet .line{font-weight:600;font-size:16px}
  .sheet .total{font-size:15px}
  .sheet .small{font-size:13px;color:#5B6F79}
  .pay-btn{font:inherit;font-weight:600;font-size:16px;padding:14px 22px;border:0;border-radius:999px;background:#2F8A36;color:#fff;cursor:pointer;width:100%}
  .pay-btn:hover{background:#236B29}
  .pay-btn[disabled]{background:#9FB1BA;cursor:default}
  .pay-status{margin:0;font-size:15px;line-height:1.5}
  .pay-status:empty{display:none}
  .pay-status.good{color:#236B29}.pay-status.bad{color:#B42318}`;

const inlineJson = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

function formHtml(config) {
  const options = STATUSES.map(([code, label]) => `<option value="${code}">${escapeHtml(label)}</option>`).join('');
  return `<form class="join-form" id="join" novalidate>
      <div class="field"><label for="j-name">Full name <span class="req">*</span></label><input id="j-name" name="name" autocomplete="name" maxlength="100" required placeholder="Your full name"><p class="err" id="e-name"></p></div>
      <div class="field"><label for="j-email">Email <span class="req">*</span></label><input id="j-email" name="email" type="email" autocomplete="email" maxlength="200" required placeholder="you@example.com"><p class="err" id="e-email"></p></div>
      <div class="field"><label for="j-status">Year of study <span class="req">*</span></label><select id="j-status" name="status" required><option value="">Choose</option>${options}</select><p class="err" id="e-status"></p></div>
      <div class="field"><label for="j-year">Year of passing <span class="req">*</span></label><input id="j-year" name="passOutYear" inputmode="numeric" maxlength="4" required placeholder="2026, 2027, 2028 ..."><p class="hint">You cannot change this after you register. It decides your price.</p><p class="err" id="e-passOutYear"></p></div>
      <div class="sheet" id="sheet" hidden><span class="line" id="s-line"></span><span class="total" id="s-total"></span><span class="small">Total shown by Razorpay includes the charge</span></div>
      <p class="hint">The secure Razorpay window opens over the form. We never see your card details.</p>
      <button class="pay-btn" id="pay" type="submit" disabled>Continue to payment</button>
      <p class="pay-status" id="pay-status" role="status"></p>
    </form>
    <script src="https://checkout.razorpay.com/v1/checkout.js"></script>
    <script>(function(){
      var c=${inlineJson(config)};
      var f=document.getElementById('join'),btn=document.getElementById('pay'),out=document.getElementById('pay-status'),sheet=document.getElementById('sheet');
      var quoteOk=false,busy=false,timer=null,seq=0;
      function money(v,d){return '\\u20b9'+Number(v).toLocaleString('en-IN',{minimumFractionDigits:d,maximumFractionDigits:2});}
      function err(field,text){var e=document.getElementById('e-'+field);if(e)e.textContent=text||'';}
      function clearErrs(){['name','email','status','passOutYear'].forEach(function(k){err(k,'');});}
      function show(text,tone){out.textContent=text||'';out.className='pay-status'+(tone?' '+tone:'');}
      function sync(){btn.disabled=busy||!quoteOk;}
      function showQuote(q){
        document.getElementById('s-line').textContent=money(q.price,2)+(q.gatewayCharge>0?' + '+q.gatewayPercent+'% gateway charge':'');
        document.getElementById('s-total').textContent='Total '+money(q.total,2);
        sheet.hidden=false;
      }
      function quote(){
        var y=document.getElementById('j-year').value.trim();quoteOk=false;sheet.hidden=true;sync();err('passOutYear','');
        if(!/^\\d{4}$/.test(y))return;
        var my=++seq;
        fetch('/api/join-quote?passOutYear='+encodeURIComponent(y)).then(function(r){return r.json().then(function(d){return {s:r.status,d:d};});})
          .then(function(x){if(my!==seq)return;if(x.s===200){quoteOk=true;showQuote(x.d);}else{err('passOutYear',x.d.error||c.unavailable);}sync();})
          .catch(function(){if(my===seq){err('passOutYear',c.unavailable);sync();}});
      }
      document.getElementById('j-year').addEventListener('input',function(){clearTimeout(timer);timer=setTimeout(quote,350);});
      function finish(order,outcome,extra){
        var body={orderId:order.orderId,outcome:outcome};
        if(extra){body.paymentId=extra.razorpay_payment_id;body.signature=extra.razorpay_signature;}
        show(outcome==='paid'?'Confirming your payment. Do not close this tab.':'');
        return fetch('/api/join-result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
          .then(function(r){return r.json();})
          .then(function(d){
            var ref=d.paymentRef&&d.result!=='PAID'?' Payment reference: '+d.paymentRef:'';
            if(d.result==='CANCELLED'||d.result==='NOT_PAID'){show(d.message);busy=false;sync();return;}
            show(d.message+ref,d.result==='PAID'?'good':'bad');f.querySelectorAll('input,select,button').forEach(function(el){el.disabled=true;});
          })
          .catch(function(){show(c.unconfirmed+(body.paymentId?' Payment reference: '+body.paymentId:''),'bad');});
      }
      f.addEventListener('submit',function(e){
        e.preventDefault();if(busy||!quoteOk)return;clearErrs();show('');
        if(typeof Razorpay!=='function'){show(c.unavailable,'bad');return;}
        busy=true;sync();
        var data={name:f.name.value,email:f.email.value,status:f.status.value,passOutYear:f.passOutYear.value};
        fetch('/api/join-start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
          .then(function(r){return r.json().then(function(d){return {s:r.status,d:d};});})
          .then(function(x){
            if(x.s!==200){if(x.d.field){err(x.d.field,x.d.error);}else{show(x.d.error||c.unavailable,'bad');}busy=false;sync();return;}
            var o=x.d,done=false,failed=false;showQuote(o.quote);
            var rzp=new Razorpay({key:o.key,order_id:o.orderId,amount:o.amount,currency:o.currency,name:o.merchant,description:'DOS Club membership',
              prefill:o.prefill,theme:{color:'#2F8A36'},
              handler:function(resp){done=true;finish(o,'paid',resp);},
              modal:{ondismiss:function(){if(!done){done=true;finish(o,failed?'failed':'cancelled');}}}});
            rzp.on('payment.failed',function(){failed=true;});
            rzp.open();
          })
          .catch(function(){show(c.unavailable,'bad');busy=false;sync();});
      });
    })();</script>`;
}

export async function joinPage(req, { env = process.env, fetchImpl = fetch } = {}) {
  if (!joinEnabled(env)) return { status: 404, html: renderPage({ title: 'Page not found', heading: 'Page not found', message: 'This page is not available.' }) };
  const result = await getFromOne('/api/pricing', { env, headers: req.headers || {}, fetchImpl });
  const pricing = result.kind === 'ok' ? parsePricing(result.body) : null;
  if (!pricing) {
    logJoin('price unavailable', result.reason || result.kind);
    const heading = result.kind === 'rate_limited' ? JOIN_MESSAGES.rateLimited : JOIN_MESSAGES.priceUnavailable;
    return { status: result.kind === 'rate_limited' ? 429 : 503, html: renderPage({ ...base, heading }) };
  }
  const keys = razorpayKeys(env);
  if (!keys) { logJoin('price unavailable', 'razorpay keys missing or live'); return { status: 503, html: renderPage({ ...base, heading: JOIN_MESSAGES.priceUnavailable }) }; }
  logJoin('shown');
  const gst = pricing.gatewayEnabled
    ? `Prices do not include GST. A payment gateway charge of ${pricing.gatewayPercent}% is added at payment. You see the total before you pay.`
    : 'Prices do not include GST.';
  return {
    status: 200,
    html: renderPage({
      ...base,
      ...(keys.testMode ? { kicker: 'Test mode' } : {}),
      heading: 'Membership price',
      rows: [
        ['Studying in college', rupee(pricing.studying)],
        ['Passed out less than 1 year ago', rupee(pricing.passedUnderOne)],
        ['Passed out more than 1 year ago', rupee(pricing.passedOverOne)],
      ],
      note: `${gst} 52 weeks from the day you join. No refunds.`,
      extraCss: `${FORM_CSS}\n  dl.rows div:first-child dd{font-family:inherit;font-size:15.5px}`,
      extraHtml: formHtml({ merchant: MERCHANT_NAME, unavailable: JOIN_MESSAGES.priceUnavailable, unconfirmed: JOIN_MESSAGES.unconfirmed }),
    }),
  };
}

export default async function handler(req, res) {
  const { status, html } = await joinPage(req);
  send(res, status, html);
}
