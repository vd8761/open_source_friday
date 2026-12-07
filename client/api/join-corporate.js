// Hidden corporate supporting-member page: /join/corporate (rewritten here by vercel.json). Not linked except from
// /join, noindex, no-store. Off unless OSF_CORPORATE_PAY=on. Uses the Join page's look (boards 56 to 58).
import { escapeHtml, renderPage, send } from './_verify.js';
import { getFromOne, rupee, rupee2 } from './_join.js';
import { MERCHANT_NAME, razorpayKeys } from './_renewal.js';
import { CORPORATE_MESSAGES, corporateEnabled, corporateQuote, logCorporate, parseCorporatePricing } from './_corporate.js';
import { JOIN_CSS } from './join.js';

const TITLE = 'Support DOS Club as a company';
const INTRO = 'Companies can support the Descience Open Source Club community with a supporting membership. Company sign-in, posting internships and jobs, and finding students come in the next phase.';
const HELP_EMAIL = 'info@descienceosclub.com';
const inlineJson = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

function pageHtml({ quote, testMode, config }) {
  const gst = quote.gatewayCharge > 0
    ? `Price does not include GST. A payment gateway charge of ${quote.gatewayPercent}% is added at payment. You see the total before you pay.`
    : 'Price does not include GST.';
  return `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${TITLE} · Open Source Fridays</title>
<link rel="icon" href="/favicon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>${JOIN_CSS}</style>
</head>
<body>
<header><div class="bar"><a href="/" aria-label="Open Source Fridays home"><img src="/Open_Source_Fridays_logo.png" alt="Open Source Fridays"></a><a class="pill" href="/join">Join as a person</a></div></header>
<main>
  <section>
    <span class="tag">Supporting member</span>${testMode ? '<span class="tag test">Test mode</span>' : ''}
    <h1>${escapeHtml(TITLE)}</h1>
    <p class="lead">${escapeHtml(INTRO)}</p>
    <div class="card">
      <div class="label">Supporting membership price</div>
      <div style="margin-top:8px"><div class="price on"><span>Company supporting member</span><b>${escapeHtml(rupee(quote.price))}</b></div></div>
      <div class="box">${escapeHtml(gst)}</div>
      <div class="small" style="margin-top:10px">No refunds.</div>
    </div>
  </section>
  <section class="card form" aria-live="polite">
    <div id="details">
      <div class="h2">Company details</div>
      <div class="small" style="margin-top:2px">Fields marked * are required.</div>
      <form id="corp" novalidate>
        <div class="field"><label for="c-company">Company name<span class="req"> *</span></label><input id="c-company" name="company" autocomplete="organization" maxlength="150" required><div class="err" id="e-company"></div></div>
        <div class="field"><label for="c-contact">Contact person<span class="req"> *</span></label><input id="c-contact" name="contact" autocomplete="name" maxlength="100" required placeholder="Full name"><div class="err" id="e-contact"></div></div>
        <div class="field"><label for="c-email">Work email<span class="req"> *</span></label><input id="c-email" name="email" type="email" autocomplete="email" maxlength="200" required placeholder="name@company.com"><div class="hint">We send the payment confirmation here.</div><div class="err" id="e-email"></div></div>
        <div class="field"><label for="c-mobile">Mobile number<span class="req"> *</span></label><input id="c-mobile" name="mobile" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="14" required placeholder="10 digits"><div class="err" id="e-mobile"></div></div>
        <div class="field"><label for="c-gstin">GSTIN</label><input id="c-gstin" name="gstin" maxlength="15" autocapitalize="characters" placeholder="Optional"><div class="hint">Shown on your payment confirmation.</div><div class="err" id="e-gstin"></div></div>
        <label class="tick"><input type="checkbox" name="noRefunds"><span>I understand there are no refunds. <span class="req">*</span></span></label>
        <label class="tick"><input type="checkbox" name="terms"><span>I agree to the <a href="/terms-of-service" target="_blank" rel="noopener">Terms</a> and <a href="/privacy-policy" target="_blank" rel="noopener">Privacy Policy</a>. <span class="req">*</span></span></label>
        <div class="err" id="e-consent"></div>
        <div class="sheet"><div class="top"><div class="who">${escapeHtml(MERCHANT_NAME)}</div><div class="amt"><span>${escapeHtml(rupee2(quote.price))}</span> <span>${quote.gatewayCharge > 0 ? `+ ${escapeHtml(quote.gatewayPercent)}% gateway charge` : ''}</span></div>${quote.gatewayCharge > 0 ? '<div class="sub">Total shown by Razorpay includes the charge</div>' : ''}</div><div class="total">Total ${escapeHtml(rupee2(quote.total))}</div></div>
        <div class="small">The secure Razorpay window opens over the form. We never see your card details.</div>
        <button class="pill go" id="pay" type="submit">Continue to payment</button>
        <p class="status" id="pay-status" role="status"></p>
      </form>
    </div>
    <div class="result" id="result" hidden>
      <span class="state" id="r-state"></span>
      <div class="title" id="r-title"></div>
      <div class="small" id="r-text"></div>
      <div class="actions"><a class="pill go" id="r-home" href="/" hidden>Back to site</a><button class="pill" id="r-check" type="button" hidden>Check status</button><button class="pill go" id="r-again" type="button" hidden>Try again</button></div>
    </div>
    <div class="help" id="help" hidden><div class="bang" aria-hidden="true">!</div><div><b>Paid but no email?</b><div class="small" style="margin-top:2px">Check spam first. Then write to <a href="mailto:${HELP_EMAIL}">${HELP_EMAIL}</a> with your payment reference.</div><div class="small mono" id="r-ref" style="margin-top:6px"></div></div></div>
  </section>
</main>
<footer><div class="in"><span>&copy; 2026 Descience Open Source Club &middot; An initiative of Touchmark Descience Pvt Ltd</span><span class="mono"><a href="/privacy-policy">Privacy</a> &middot; <a href="/terms-of-service">Terms</a> &middot; <a href="/code-of-conduct">Code of Conduct</a></span></div></footer>
<script src="https://checkout.razorpay.com/v1/checkout.js"></script>
<script>(function(){
  var c=${inlineJson(config)};
  var f=document.getElementById('corp'),btn=document.getElementById('pay'),out=document.getElementById('pay-status');
  var busy=false,lastOrder=null;
  function $(id){return document.getElementById(id);}
  function err(field,text){var e=$('e-'+field);if(e)e.textContent=text||'';}
  function clearErrs(){['company','contact','email','mobile','gstin','consent'].forEach(function(k){err(k,'');});}
  function show(text,tone){out.textContent=text||'';out.className='status'+(tone?' '+tone:'');}
  function sync(){btn.disabled=busy;}
  var STATES={PAID:['Success','good',['r-home']],PENDING:['Pending','wait',['r-check']],NOT_PAID:['Failed','bad',['r-again']]};
  function showResult(d){
    var s=STATES[d.result]||STATES.PENDING;
    $('r-state').textContent=s[0];$('r-state').className='state '+s[1];
    $('r-title').textContent=d.title||'';$('r-text').textContent=d.message||'';
    ['r-home','r-check','r-again'].forEach(function(id){$(id).hidden=s[2].indexOf(id)<0;});
    $('r-check').disabled=false;
    $('help').hidden=d.result==='NOT_PAID';
    $('r-ref').textContent=d.paymentRef?'Payment reference: '+d.paymentRef:'';
    $('details').hidden=true;$('result').hidden=false;
    $('result').scrollIntoView({block:'nearest'});
  }
  function finish(order,outcome,extra){
    var body={orderId:order.orderId,outcome:outcome};
    if(extra){body.paymentId=extra.razorpay_payment_id;body.signature=extra.razorpay_signature;}
    if(outcome==='paid')show('Confirming your payment. Do not close this tab.');
    return fetch('/api/corporate-result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      .then(function(r){return r.json();})
      .then(function(d){
        if(d.result==='CANCELLED'){show(d.title);busy=false;sync();return;}
        show('');showResult(d);
      })
      .catch(function(){show('');showResult({result:'PENDING',title:c.pending.title,message:c.pending.text,paymentRef:body.paymentId});});
  }
  $('r-check').addEventListener('click',function(){if(!lastOrder)return;this.disabled=true;finish(lastOrder,'paid',null);});
  $('r-again').addEventListener('click',function(){$('result').hidden=true;$('help').hidden=true;$('details').hidden=false;busy=false;sync();});
  f.addEventListener('submit',function(e){
    e.preventDefault();if(busy)return;clearErrs();show('');
    if(typeof Razorpay!=='function'){show(c.unavailable,'bad');return;}
    busy=true;sync();
    var data={company:f.company.value,contact:f.contact.value,email:f.email.value,mobile:f.mobile.value,gstin:f.gstin.value,noRefunds:f.noRefunds.checked,terms:f.terms.checked};
    fetch('/api/corporate-start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
      .then(function(r){return r.json().then(function(d){return {s:r.status,d:d};});})
      .then(function(x){
        if(x.s!==200){if(x.d.field){err(x.d.field,x.d.error);}else{show(x.d.error||c.unavailable,'bad');}busy=false;sync();return;}
        var o=x.d,done=false,failed=false;lastOrder=o;
        var rzp=new Razorpay({key:o.key,order_id:o.orderId,amount:o.amount,currency:o.currency,name:o.merchant,description:'DOS Club supporting membership',
          prefill:o.prefill,theme:{color:'#2F8A36'},
          handler:function(resp){done=true;finish(o,'paid',resp);},
          modal:{ondismiss:function(){if(!done){done=true;finish(o,failed?'failed':'cancelled');}}}});
        rzp.on('payment.failed',function(){failed=true;});
        rzp.open();
      })
      .catch(function(){show(c.unavailable,'bad');busy=false;sync();});
  });
})();</script>
</body>
</html>`;
}

export async function corporatePage(req, { env = process.env, fetchImpl = fetch } = {}) {
  if (!corporateEnabled(env)) return { status: 404, html: renderPage({ title: 'Page not found', heading: 'Page not found', message: 'This page is not available.' }) };
  const unavailable = reason => { logCorporate('price unavailable', reason); return { status: 503, html: renderPage({ title: TITLE, pageTitle: TITLE, subtitle: INTRO, heading: CORPORATE_MESSAGES.priceUnavailable }) }; };
  const result = await getFromOne('/api/pricing', { env, headers: req.headers || {}, fetchImpl });
  const pricing = result.kind === 'ok' ? parseCorporatePricing(result.body) : null;
  if (!pricing) return unavailable(result.reason || (result.kind === 'ok' ? 'no corporate price from One' : result.kind));
  const keys = razorpayKeys(env);
  if (!keys) return unavailable('razorpay keys missing or live');
  logCorporate('shown');
  return { status: 200, html: pageHtml({ quote: corporateQuote(pricing), testMode: keys.testMode, config: { unavailable: CORPORATE_MESSAGES.priceUnavailable, pending: CORPORATE_MESSAGES.pending } }) };
}

export default async function handler(req, res) {
  const { status, html } = await corporatePage(req);
  send(res, status, html);
}

