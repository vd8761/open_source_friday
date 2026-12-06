# Issue for DOS Club One: joining payment and profile disagree on the passing-out year

From: OSF website (osf.descienceosclub.com/join)
To: DOS Club One (one.descienceosclub.com)
Date: 6 Dec 2026
Related: OSF_JOINING_BRIEF.md (DC-210, DC-211, DC-212), OSF_RENEWAL_BRIEF.md (DC-199), DC-070, DC-071, DC-165

## 1. What happened (owner's test, test-mode Razorpay)

1. On the OSF Join page the owner chose **Year of study: Passed out** and entered a **Year of passing**. One's quote (`GET /api/pricing/quote`) priced that year as **OVER_1Y**, so the owner paid **Rs 5000 + 3% gateway charge**.
2. OSF sent the signed joining report. One created the member and sent the `paidWelcome` email.
3. The owner opened the invitation. At first sign-in One's profile form asked for the passing-out year **again**. The owner chose **2025**.
4. Billing in One now shows:
   - Payment history: 6 Dec 2026, **"Renewal, 52 weeks"**, Rs 5000, Paid (correct amount, wrong label).
   - Your membership: **Renewal price Rs 2500**. That is UNDER_1Y, because `priceTier` puts passing year 2025 with today 2026 in UNDER_1Y.

The member paid the "passed out more than 1 year ago" price but is now on record as "passed out less than 1 year ago". The same person has two different passing-out years.

## 2. Why

- **The passing-out year never reaches One.** The joining report (`joiningSchema`, src/lib/validation/joining.ts) carries `paymentRef, name, email, status, amountRupees, paidOn`. It has no passing-out year. One guesses the tier from the amount (src/server/joining.ts), then asks for the year again at first sign-in (DC-070 profile gate), with nothing prefilled and nothing locked.
- **OSF says the year is final.** The Join page tells the visitor *"You cannot change this after you register. It decides your price."* One then lets them enter a different year.
- **Small side issues:**
  - The first payment of a new member is labelled "Renewal, 52 weeks".
  - "Renewal price" is worked out from today's date. For the renewal due 6 Dec 2027, `priceTier` with passing year 2025 gives OVER_1Y (Rs 5000), not the Rs 2500 shown.

## 3. Proposal (each needs the owner's OK)

**A. OSF sends the year it priced (OSF side, small).** Two fields are added to the joining report body:
- `passOutYear` (4-digit year, as typed on OSF)
- `tier` (`STUDYING` / `UNDER_1Y` / `OVER_1Y`, the tier One's quote returned when the order was made)

OSF already keeps both on the Razorpay order (notes `pass_out_year`, `tier`). `joiningSchema` is a plain `z.object`, so unknown keys are stripped, not refused. OSF can start sending them before One reads them, without breaking anything.

**B. One stores the year and does not ask again (One side).**
- On `200`, save `passOutYear` on the member (the DC-070 column). Use the reported `tier` for the joining payment instead of guessing it from the amount. Keep the amount check and the flag.
- At first sign-in, show the passing-out year **filled in and locked** for members who joined through OSF. Ask only for the other DC-070 field (course start year).
- If the member says the year is wrong, a Super Admin changes it (audited). This matches the OSF wording "You cannot change this after you register".

**C. Labels on Billing (One side).**
- The first payment of a member who joined through OSF reads **"Joining, 52 weeks"**, not "Renewal, 52 weeks".
- "Renewal price" uses the tier on the **renewal due date**, not today, or says "price on 6 Dec 2027". Owner to choose.

**D. Status and year must agree (both sides).** "Passed out" with a future year, or "1st year" with a past year, is accepted today. Proposal:
- One's quote takes an optional `status` and answers `422` with a message when the two disagree.
- OSF shows that message under Year of passing, as it already does for other `422`s.
- The OSF label also changes with the choice: **"Year you passed out"** for Passed out, **"Year you will pass out"** for a study year. This is an OSF-only text change.

**E. The test member created today (One side).** Fix by hand. The payment's Razorpay order has `pass_out_year` and `tier` in its notes. Either correct the member's passing-out year, or delete the test member (test mode) so the owner can test again with the fix.

## 4. Questions for the owner

1. Approve A (OSF sends `passOutYear` and `tier`)?
2. Approve B (One saves the year and locks it at first sign-in, with Super Admin change only)?
3. C: renewal price shown from the due date, or "price on <due date>"?
4. Approve D (status and year check in One's quote, and the OSF label text)?
5. E: correct the test member, or delete it and test again?

## 5. Order of work

1. OSF: A and the label text in D. These are additive and safe before One changes, because One strips unknown keys.
2. One: B, C, the quote check in D, then E.
3. Owner: test again on /join in test mode. Choose Passed out with a year; the year must show locked at first sign-in, and Billing must show "Joining" and the right renewal price.
