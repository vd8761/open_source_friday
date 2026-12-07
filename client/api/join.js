// Hidden Join page: /join (rewritten here by vercel.json). Not linked anywhere, noindex, no-store. Off unless OSF_JOIN_PAY=on.
// Layout and wording follow the design boards 56 (Join form), 57 (Razorpay sheet) and 58 (after payment).
// Prices from One (GET /api/pricing); the visitor's quote, order and report go through the OSF server only.
import { escapeHtml, renderPage, send } from './_verify.js';
import { getFromOne, JOIN_MESSAGES, joinEnabled, logJoin, MEMBER_TYPES, parsePricing, rupee, STUDY_YEARS } from './_join.js';
import { MERCHANT_NAME, razorpayKeys } from './_renewal.js';
import { parseCorporatePricing } from './_corporate.js';

const INTRO = 'One payment gives you 52 weeks of Friday sessions, certificates, Skills DNA and hackathons. Your price depends on your study status.';
const base = { title: 'Join DOS Club', pageTitle: 'Join DOS Club', subtitle: INTRO };
const ONE_SIGN_IN = 'https://one.descienceosclub.com/sign-in';
const HELP_EMAIL = 'info@descienceosclub.com';

const inlineJson = value => JSON.stringify(value).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');

export const JOIN_CSS = `
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:flex;flex-direction:column;background-color:#F4F7F9;background-image:linear-gradient(rgba(16,34,43,.04) 1px,transparent 1px),linear-gradient(90deg,rgba(16,34,43,.04) 1px,transparent 1px);background-size:36px 36px;color:#10222B;font-family:'Space Grotesk',ui-sans-serif,system-ui,-apple-system,'Segoe UI',sans-serif;font-size:14px;-webkit-font-smoothing:antialiased}
.mono{font-family:'JetBrains Mono',ui-monospace,monospace}
header{background:rgba(255,255,255,.92);border-bottom:1px solid #DCE5EA}
.bar{max-width:1180px;margin:0 auto;padding:14px 20px;display:flex;align-items:center;justify-content:space-between;gap:12px}
.bar img{height:40px;width:auto;display:block}
.pill{display:inline-block;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:12.5px;font-weight:500;letter-spacing:.02em;border-radius:999px;padding:11px 20px;text-decoration:none;cursor:pointer;border:1px solid #DCE5EA;background:#fff;color:#10222B}
.pill.go{background:#2F8A36;border-color:#2F8A36;color:#fff}
.pill.go:hover{background:#236B29}
.pill[disabled]{background:#9FB1BA;border-color:#9FB1BA;color:#fff;cursor:default}
main{flex:1;width:100%;max-width:1180px;margin:0 auto;padding:40px 20px 56px;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:48px;align-items:center}
.tag{display:inline-block;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;letter-spacing:.03em;padding:4px 10px;border-radius:999px;white-space:nowrap;color:#1593C3;background:#E3F3FA}
.tag.test{color:#B7791F;background:#FBF1DD;margin-left:6px}
h1{margin:14px 0 0;font-size:44px;line-height:1.08;letter-spacing:-.03em;font-weight:600}
.lead{color:#5B6F7A;font-size:16px;line-height:1.55;max-width:420px;margin:14px 0 20px}
.card{background:#fff;border:1px solid #DCE5EA;border-radius:18px;padding:22px;box-shadow:0 8px 24px rgba(16,34,43,.05)}
.card.form{padding:28px}
.label{font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;letter-spacing:.1em;text-transform:uppercase;color:#5B6F7A}
.price{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:10px 0;border-bottom:1px solid #DCE5EA;font-size:14px}
.price[hidden]{display:none}
.price:last-child{border-bottom:0}
.price b{font-weight:600}
.price.on,.price.on b{color:#2F8A36;font-weight:600}
.box{background:#F4F7F9;border-radius:12px;padding:12px 14px;margin-top:10px;font-size:13px;color:#5B6F7A;line-height:1.5}
.small{color:#5B6F7A;font-size:13px;line-height:1.5}
.h2{font-size:20px;font-weight:600}
form{display:flex;flex-direction:column;gap:14px;margin-top:16px}
.field label{display:block;font-size:13px;font-weight:600;margin-bottom:6px}
.req{color:#C0392B}
.field input,.field select{font:inherit;font-size:14px;width:100%;padding:12px 14px;border:1px solid #DCE5EA;border-radius:12px;background:#fff;color:#10222B}
.field input::placeholder{color:#9AA9B1}
.field input:focus,.field select:focus{outline:2px solid #2F8A36;border-color:#2F8A36}
.hint{color:#5B6F7A;font-size:12px;margin-top:5px}
.err{color:#C0392B;font-size:12.5px;margin-top:5px}
.err:empty{display:none}
.tick{display:flex;gap:10px;align-items:flex-start;font-size:13px;cursor:pointer}
.tick input{flex:none;width:16px;height:16px;margin:1px 0 0;accent-color:#2F8A36}
.tick a{color:#10222B}
.sheet{border:1px solid #DCE5EA;border-radius:16px;overflow:hidden}
.sheet[hidden]{display:none}
.sheet .top{background:#2B4A8B;color:#fff;padding:14px 18px}
.sheet .who{font-size:12px;opacity:.8}
.sheet .amt{font-size:22px;font-weight:600}
.sheet .amt span{font-size:13px;font-weight:400;opacity:.85}
.sheet .sub{font-size:12px;opacity:.8;margin-top:2px}
.sheet .total{padding:10px 18px;font-size:14px;font-weight:600}
.status{margin:0;font-size:14px;line-height:1.5}
.status:empty{display:none}
.status.bad{color:#C0392B}
.result[hidden],.actions [hidden],.field[hidden]{display:none}
.state{display:inline-block;font-family:'JetBrains Mono',ui-monospace,monospace;font-size:11px;letter-spacing:.03em;padding:4px 10px;border-radius:999px;margin-bottom:12px}
.state.good{color:#2F8A36;background:#E6F3E7}.state.wait{color:#B7791F;background:#FBF1DD}.state.bad{color:#C0392B;background:#FBE7E4}
.result .title{font-size:19px;font-weight:600;margin-bottom:6px}
.result .actions{margin-top:16px}
.help{display:flex;gap:12px;background:#FBF1DD;border:1px solid #B7791F33;border-radius:14px;padding:12px 14px;margin-top:18px}
.help[hidden]{display:none}
.help .bang{flex:none;width:22px;height:22px;border-radius:50%;background:#B7791F;color:#fff;font-size:13px;font-weight:700;display:flex;align-items:center;justify-content:center}
.help b{font-size:14px}
.help a{color:#10222B}
footer{padding:18px 20px;border-top:1px solid #DCE5EA;background:#fff;color:#5B6F7A;font-size:12px}
footer .in{max-width:1180px;margin:0 auto;display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap}
footer a{color:#5B6F7A;text-decoration:none}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
@media (max-width:900px){main{grid-template-columns:1fr;gap:28px;padding-top:28px}h1{font-size:34px}.card.form{padding:22px}}
@media (max-width:520px){.two{grid-template-columns:1fr!important}}`;

function pageHtml({ pricing, testMode, config, corporateLink }) {
  const gst = pricing.gatewayEnabled
    ? `Prices do not include GST. A payment gateway charge of ${pricing.gatewayPercent}% is added at payment. You see the total before you pay.`
    : 'Prices do not include GST.';
  const prices = [
    ['STUDYING', 'Studying in college', pricing.studying],
    ['UNDER_1Y', 'Passed out less than 1 year ago', pricing.passedUnderOne],
    ['OVER_1Y', 'Passed out more than 1 year ago', pricing.passedOverOne],
  ].map(([tier, label, value]) => `<div class="price" data-tier="${tier}"><span>${escapeHtml(label)}</span><b>${escapeHtml(rupee(value))}</b></div>`).join('');
  const option = ([code, label]) => `<option value="${code}">${escapeHtml(label)}</option>`;
  const options = STUDY_YEARS.map(option).join('');
  const types = MEMBER_TYPES.map(option).join('');
  return `<!doctype html>
<html lang="en-IN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Join DOS Club · Open Source Fridays</title>
<link rel="icon" href="/favicon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
<style>${JOIN_CSS}</style>
</head>
<body>
<header><div class="bar"><a href="/" aria-label="Open Source Fridays home"><img src="/Open_Source_Fridays_logo.png" alt="Open Source Fridays"></a><a class="pill" href="${ONE_SIGN_IN}">Sign in</a></div></header>
<main>
  <section>
    <span class="tag">Membership</span>${testMode ? '<span class="tag test">Test mode</span>' : ''}
    <h1>Join DOS Club</h1>
    <p class="lead">${escapeHtml(INTRO)}</p>
    <div class="card">
      <div class="label">Membership price</div>
      <div style="margin-top:8px" id="prices">${prices}</div>
      <div class="box">${escapeHtml(gst)}</div>
      <div class="small" style="margin-top:10px">52 weeks from the day you join. No refunds.</div>
    </div>${corporateLink ? '\n    <div class="small" style="margin-top:14px">Joining as a company? <a href="/join/corporate" style="color:#10222B;font-weight:600">Become a supporting member</a></div>' : ''}
  </section>
  <section class="card form" aria-live="polite">
    <div id="details">
      <div class="h2">Your details</div>
      <div class="small" style="margin-top:2px">Fields marked * are required. This is how your certificate will be named.</div>
      <form id="join" novalidate>
        <div class="field"><label for="j-name">Full name<span class="req"> *</span></label><input id="j-name" name="name" autocomplete="name" maxlength="100" required placeholder="As on your certificate"><div class="err" id="e-name"></div></div>
        <div class="field"><label for="j-email">Email<span class="req"> *</span></label><input id="j-email" name="email" type="email" autocomplete="email" maxlength="200" required placeholder="Where we send your personal invitation"><div class="hint">Use the Google, Microsoft or GitHub account you will sign in with.</div><div class="err" id="e-email"></div></div>
        <div class="field"><label for="j-type">I am a<span class="req"> *</span></label><select id="j-type" name="memberType" required><option value="">Choose</option>${types}</select><div class="err" id="e-memberType"></div></div>
        <div class="field" id="f-status" hidden><label for="j-status">Year of study<span class="req"> *</span></label><select id="j-status" name="status" required><option value="">Choose</option>${options}</select><div class="err" id="e-status"></div></div>
        <div class="field"><label for="j-year"><span id="j-year-label">Year of passing</span><span class="req"> *</span></label><input id="j-year" name="passOutYear" inputmode="numeric" maxlength="4" required placeholder="2026, 2027, 2028 ..."><div class="hint">You cannot change this after you register. It decides your price.</div><div class="err" id="e-passOutYear"></div></div>
        <label class="tick"><input type="checkbox" name="adult"><span>I am 18 or older. <span class="req">*</span></span></label>
        <label class="tick"><input type="checkbox" name="noRefunds"><span>I understand there are no refunds. <span class="req">*</span></span></label>
        <label class="tick"><input type="checkbox" name="terms"><span>I agree to the <a href="/terms-of-service" target="_blank" rel="noopener">Terms</a> and <a href="/privacy-policy" target="_blank" rel="noopener">Privacy Policy</a>. <span class="req">*</span></span></label>
        <div class="err" id="e-consent"></div>
        <div class="sheet" id="sheet" hidden><div class="top"><div class="who">${escapeHtml(config.merchant)}</div><div class="amt"><span id="s-price"></span> <span id="s-charge"></span></div><div class="sub">Total shown by Razorpay includes the charge</div></div><div class="total" id="s-total"></div></div>
        <div class="small">The secure Razorpay window opens over the form. We never see your card details.</div>
        <button class="pill go" id="pay" type="submit" disabled>Continue to payment</button>
        <p class="status" id="pay-status" role="status"></p>
      </form>
    </div>
    <div class="result" id="result" hidden>
      <span class="state" id="r-state"></span>
      <div class="title" id="r-title"></div>
      <div class="small" id="r-text"></div>
      <div class="actions"><a class="pill go" id="r-signin" href="${ONE_SIGN_IN}" hidden>Open sign in</a><button class="pill" id="r-check" type="button" hidden>Check status</button><button class="pill go" id="r-again" type="button" hidden>Try again</button></div>
    </div>
    <div class="help" id="help" hidden><div class="bang" aria-hidden="true">!</div><div><b>Paid but no email?</b><div class="small" style="margin-top:2px">Check spam first. Then write to <a href="mailto:${HELP_EMAIL}">${HELP_EMAIL}</a> with your payment reference.</div><div class="small mono" id="r-ref" style="margin-top:6px"></div></div></div>
  </section>
</main>
<footer><div class="in"><span>&copy; 2026 Descience Open Source Club &middot; An initiative of Touchmark Descience Pvt Ltd</span><span class="mono"><a href="/privacy-policy">Privacy</a> &middot; <a href="/terms-of-service">Terms</a> &middot; <a href="/code-of-conduct">Code of Conduct</a></span></div></footer>
<script src="https://checkout.razorpay.com/v1/checkout.js"></script>
<script>(function(){
  var c=${inlineJson(config)};
  var f=document.getElementById('join'),btn=document.getElementById('pay'),out=document.getElementById('pay-status'),sheet=document.getElementById('sheet');
  var quoteOk=false,busy=false,timer=null,seq=0,lastOrder=null;
  function $(id){return document.getElementById(id);}
  function money(v,d){return '\\u20b9'+Number(v).toLocaleString('en-IN',{minimumFractionDigits:d,maximumFractionDigits:2});}
  function err(field,text){var e=$('e-'+field);if(e)e.textContent=text||'';}
  function clearErrs(){['name','email','memberType','status','passOutYear','consent'].forEach(function(k){err(k,'');});}
  function show(text,tone){out.textContent=text||'';out.className='status'+(tone?' '+tone:'');}
  function sync(){btn.disabled=busy||!quoteOk;}
  function mark(tier){document.querySelectorAll('#prices .price').forEach(function(el){el.classList.toggle('on',el.getAttribute('data-tier')===tier);});}
  function showQuote(q){
    $('s-price').textContent=money(q.price,2);
    $('s-charge').textContent=q.gatewayCharge>0?'+ '+q.gatewayPercent+'% gateway charge':'';
    $('s-total').textContent='Total '+money(q.total,2);
    sheet.hidden=false;mark(q.tier);
  }
  function quote(){
    var y=$('j-year').value.trim();quoteOk=false;sheet.hidden=true;mark('');sync();err('passOutYear','');
    if(!/^\\d{4}$/.test(y))return;
    var my=++seq;
    var st=statusNow();
    fetch('/api/join-quote?passOutYear='+encodeURIComponent(y)+(st?'&status='+encodeURIComponent(st):'')).then(function(r){return r.json().then(function(d){return {s:r.status,d:d};});})
      .then(function(x){if(my!==seq)return;if(x.s===200){quoteOk=true;showQuote(x.d);}else{err('passOutYear',x.d.error||c.unavailable);}sync();})
      .catch(function(){if(my===seq){err('passOutYear',c.unavailable);sync();}});
  }
  $('j-year').addEventListener('input',function(){clearTimeout(timer);timer=setTimeout(quote,350);});
  // The year label follows the study status (ONE_JOINING_PASSOUT_YEAR_ISSUE.md, proposal D).
  // "I am a": a student gives a study year; a jobseeker or employee is Passed out. The rate card shows only their prices.
  function typeNow(){return $('j-type').value;}
  function statusNow(){var t=typeNow();return t==='STUDENT'?$('j-status').value:t?'PASSED_OUT':'';}
  var ROWS={STUDENT:['STUDYING'],JOBSEEKER:['UNDER_1Y','OVER_1Y'],EMPLOYEE:['UNDER_1Y','OVER_1Y']};
  function requote(){if(/^\\d{4}$/.test($('j-year').value.trim()))quote();}
  $('j-type').addEventListener('change',function(){
    var t=typeNow(),rows=ROWS[t];
    $('f-status').hidden=t!=='STUDENT';err('memberType','');err('status','');
    $('j-year-label').textContent=t==='STUDENT'?'Year you will pass out':t?'Year you passed out':'Year of passing';
    document.querySelectorAll('#prices .price').forEach(function(el){el.hidden=!!rows&&rows.indexOf(el.getAttribute('data-tier'))<0;});
    requote();
  });
  $('j-status').addEventListener('change',requote);
  var STATES={PAID:['Success','good',['r-signin']],ALREADY_MEMBER:['Already a member','wait',['r-signin']],PENDING:['Pending','wait',['r-check']],NOT_PAID:['Failed','bad',['r-again']]};
  function showResult(d){
    var s=STATES[d.result]||STATES.PENDING;
    $('r-state').textContent=s[0];$('r-state').className='state '+s[1];
    $('r-title').textContent=d.title||'';$('r-text').textContent=d.message||'';
    ['r-signin','r-check','r-again'].forEach(function(id){$(id).hidden=s[2].indexOf(id)<0;});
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
    return fetch('/api/join-result',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
      .then(function(r){return r.json();})
      .then(function(d){
        if(d.result==='CANCELLED'){show(d.title);busy=false;sync();return;}
        show('');showResult(d);
      })
      .catch(function(){show('');showResult({result:'PENDING',title:c.pending.title,message:c.pending.text,paymentRef:body.paymentId});});
  }
  $('r-check').addEventListener('click',function(){
    if(!lastOrder)return;this.disabled=true;
    finish(lastOrder,'paid',null);
  });
  $('r-again').addEventListener('click',function(){
    $('result').hidden=true;$('help').hidden=true;$('details').hidden=false;busy=false;sync();
  });
  f.addEventListener('submit',function(e){
    e.preventDefault();if(busy||!quoteOk)return;clearErrs();show('');
    if(typeof Razorpay!=='function'){show(c.unavailable,'bad');return;}
    busy=true;sync();
    var data={name:f.name.value,email:f.email.value,memberType:typeNow(),status:statusNow(),passOutYear:f.passOutYear.value,
      adult:f.adult.checked,noRefunds:f.noRefunds.checked,terms:f.terms.checked};
    fetch('/api/join-start',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
      .then(function(r){return r.json().then(function(d){return {s:r.status,d:d};});})
      .then(function(x){
        if(x.s!==200){if(x.d.field){err(x.d.field,x.d.error);}else{show(x.d.error||c.unavailable,'bad');}busy=false;sync();return;}
        var o=x.d,done=false,failed=false;lastOrder=o;showQuote(o.quote);
        var rzp=new Razorpay({key:o.key,order_id:o.orderId,amount:o.amount,currency:o.currency,name:o.merchant,description:'DOS Club membership',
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
  return {
    status: 200,
    html: pageHtml({ pricing, testMode: keys.testMode, corporateLink: env.OSF_CORPORATE_PAY === 'on' && !!parseCorporatePricing(result.body), config: { merchant: MERCHANT_NAME, unavailable: JOIN_MESSAGES.priceUnavailable, pending: JOIN_MESSAGES.pending } }),
  };
}

export default async function handler(req, res) {
  const { status, html } = await joinPage(req);
  send(res, status, html);
}
