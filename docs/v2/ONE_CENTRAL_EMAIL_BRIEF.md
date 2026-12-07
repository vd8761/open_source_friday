# Brief for DOS Club One: One sends every email; OSF stops using Sender.net

From: OSF website (osf.descienceosclub.com)
To: DOS Club One (one.descienceosclub.com)
Date: 7 Dec 2026
Owner's plan (chat, 7 Dec 2026): **OSF is the front end. One is the back end and sends every email, through Amazon SES.** All OSF email moves off Sender.net.

## 1. Where things stand

- **One** already sends through Amazon SES over SMTP (`src/server/email/send.ts`: `SES_SMTP_*`, `SES_FROM_EMAIL`, ap-south-1). It receives SES bounce and complaint notices from an SNS topic (`sns.ts`, `bounces.ts`, `SES_SNS_TOPIC_ARN`) and keeps a suppression list (`EmailSuppression`). One already sends the joining and renewal emails (for example `paidWelcome`).
- **OSF** sends its own email through Sender.net, from its Render server (`server/`) with `SENDER_API_TOKEN`. The new corporate page (not live) was built to send through Sender.net too. That changes with this brief.

## 2. Every email OSF sends today, and where it goes

| # | Email | OSF code today | Sent when | To | Move to One as |
|---|---|---|---|---|---|
| 1 | Lounge sign-in code | `server/lounge.js` | a registered student asks to unlock an episode lounge | the student | template `osf_lounge_code` |
| 2 | Speaker pitch received | `server/speaker-receipts.js`, `server/speaker-thank-you.js` | someone sends a speaker pitch | the speaker | template `osf_speaker_pitch_received` |
| 3 | New speaker pitch alert | `server/admin-alerts.js` | same as 2 | OSF admins | template `osf_speaker_pitch_alert` |
| 4 | Outreach invitations (campaigns) | `server/invite-service.js`, `server/outreach-routes.js` (Sender.net groups, campaigns, reports, unsubscribe) | an admin sends an invitation campaign in batches | many students | separate step, see section 5 |
| 5 | Corporate payment confirmation, plus a club copy | `client/api/corporate-result.js` (new, not live) | a company pays on /join/corporate | the company and the club | event webhook, see section 4 |
| — | Sender.net diagnostic | `server/sender-diagnostic.js` | admin tool | — | removed after the move |

Joining and renewal emails are already One's. Nothing changes there.

## 3. The call for single emails (rows 1 to 3)

`POST https://one.descienceosclub.com/api/osf/email`

- **Signed** like the joining report: header `x-osf-email-signature` = hex HMAC-SHA256 of the exact raw body, key `JOINING_WEBHOOK_SECRET` (One reuses the joining secret; the owner sets the same value on OSF's Render server). Server to server only, never from a browser.
- **Body:**
  ```json
  { "template": "osf_lounge_code", "to": "student@example.com", "toName": "Asha", "data": { "code": "482913", "episode": 42 }, "idempotencyKey": "lounge-<uuid>" }
  ```
- **Only templates One knows** are accepted, each with a fixed list of `data` fields. OSF never sends a subject or HTML. One owns the wording and the look (`docs/email-templates`, `templates.ts`). One more template can be added later, never a free-form "send anything" endpoint.
- **Answers:**
  - `202 {"ok":true,"id":"..."}`: accepted.
  - The same `idempotencyKey` again gives `202` with the same `id`, and nothing is sent twice.
  - `400`: unknown template or bad data.
  - `401`: bad signature.
  - `422 {"error":"suppressed"}`: the address bounced or complained before (One's suppression list).
  - `429`: too many.
  - `503`: SES not set.
- **OSF retries** up to 3 times, 2 seconds apart, on a network error or 5xx. It logs the template and the id only, never the address.
- **One sends** through SES with the shared configuration set, so bounces and complaints from OSF email land in the same suppression list.

**Data each template needs** (One writes the text; these are only the facts):

| Template | `data` |
|---|---|
| `osf_lounge_code` | `code` (6 digits), `episode` (number), `expiresInMinutes` (10) |
| `osf_speaker_pitch_received` | `name`, `pitchTitle` |
| `osf_speaker_pitch_alert` | `pitchTitle`, `speakerName`, `adminUrl` (link to the OSF admin page). `to` is each OSF admin address |

## 4. Corporate supporting members (row 5): payment report, not an email request

Same pattern as joining. The OSF server sends One a signed report after Razorpay confirms the payment. **One records the payment and sends both emails.**

`POST https://one.descienceosclub.com/api/webhooks/corporate`

- Header `x-corporate-signature` = hex HMAC-SHA256 of the raw body, key `JOINING_WEBHOOK_SECRET` (One reuses the joining secret; already on OSF's Vercel project).
- **Body:**
  ```json
  { "paymentRef": "pay_...", "company": "Acme Tech", "contact": "Ravi Kumar", "email": "hr@acme.com", "mobile": "9876543210",
    "gstin": "29ABCDE1234F1Z5", "price": 10000, "gatewayCharge": 300, "amountRupees": 10300, "paidOn": "2026-12-07" }
  ```
  `gstin` is optional. `paymentRef` is the idempotency key: a repeat changes nothing and sends nothing.
- **One does:**
  1. Saves the corporate payment. Billing settings say "Corporate payments have no record yet (OQ-182)"; this is that record, for phase 2.
  2. Sends the payer a confirmation: company, GSTIN, price, gateway charge, total, paid on, payment reference. It also says company sign-in, posting internships and jobs, and finding students come in the next phase.
  3. Sends a copy to the club address the owner sets in One.
- **Answers:** `200 {"ok":true}`, `400`, `401`, `503`. On `200` the OSF page says "Check your email for your payment confirmation". On anything else it shows "We are confirming your payment" with the payment reference.

**Price:** One's Billing settings already hold `corporatePrice`, but `GET /api/pricing` does not return it (src/server/osf-pricing.ts returns `studying`, `passedUnderOne`, `passedOverOne`, `gatewayPercent`, `gatewayEnabled`). Please add `corporate` to that answer. OSF then shows One's price and charges `corporate` plus the gateway percent. If it is missing, the corporate page shows "We couldn't load the price" and takes no payment.

## 5. Outreach invitations (row 4): the biggest piece, its own step

Today these use Sender.net's campaign features: contact groups, a campaign per batch, paced sending, delivery and open reports pulled back into OSF, and Sender's unsubscribe link. SES has none of that built in, so One needs:

- **A batch call:** `POST /api/osf/email/batch`, signed. It carries `template: "osf_outreach_invite"`, a campaign id, the admin's subject and plain-text body (One turns them into its HTML layout and escapes them), and up to N recipients each with an `idempotencyKey`.
- **Sending:** One queues and sends within the SES sending rate. It adds a one-click unsubscribe link and the `List-Unsubscribe` header, and skips suppressed addresses.
- **A status call:** `GET /api/osf/email/status?campaign=<id>` returns per-recipient sent, delivered, bounced, complained or unsubscribed (from SES events through SNS). OSF's invitations admin then reads its report from One instead of Sender.net.
- **Unsubscribes** are kept in One's suppression list and apply to all club email.

Until this step is built, OSF keeps Sender.net **for outreach campaigns only**.

## 6. Order of work and rollback

1. **One:**
   - Add `corporate` to `GET /api/pricing`.
   - Build `POST /api/webhooks/corporate`.
   - Build `POST /api/osf/email` with the three templates from section 3.
   - Set up SES for the OSF sender address (section 7).
2. **OSF corporate page:** report to One instead of sending email. This is already built in the OSF branch and waits for step 1. OSF has no Sender.net code for corporate.
3. **OSF server, rows 1 to 3:** behind a flag `OSF_EMAIL_VIA_ONE=on` per email kind. With the flag off, Sender.net is used as today, which is the one-click rollback.
4. **One:** the outreach batch and status calls (section 5). Then OSF moves the invitations.
5. **Owner:** after a week with no problems, remove `SENDER_API_TOKEN` from Render and close the Sender.net account.

## 7. SES set-up the owner or One must confirm

- **Production access** (out of the SES sandbox) in ap-south-1, and a daily quota and send rate high enough for outreach batches.
- **Domain:** `descienceosclub.com` verified in SES with DKIM, plus SPF and DMARC. OSF email today comes from `info@descienceosclub.com`.
  - Which From address should OSF email use through One: the same `info@`, or One's `SES_FROM_EMAIL`?
- **Configuration set** with the SNS topic for bounces and complaints, already used by One, also applied to OSF templates.
- **Before go-live:** test emails only to the owner's test addresses.

## 8. Questions for the owner

1. Approve sections 3 and 4 (single-email call with fixed templates, and the corporate webhook)?
2. The From address for OSF email (section 7)?
3. The club address for corporate copies (set in One)?
4. Outreach (section 5): build it now, or keep Sender.net for campaigns a while longer?
5. Approve adding `corporate` to `GET /api/pricing`?
