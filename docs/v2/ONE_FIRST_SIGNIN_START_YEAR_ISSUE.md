# Issue for DOS Club One: first sign-in refuses a real course start year for passed-out members

From: OSF website (osf.descienceosclub.com/join)
To: DOS Club One (one.descienceosclub.com)
Date: 6 Dec 2026
Related: DC-070, DC-071, DC-213, OQ-199 (5)

## 1. What happened (owner's test after DC-213)

1. OSF Join form: **Year of study = Passed out**, **Year of passing = 2024**. Paid in test mode.
2. One, `/sign-in/first-time`: Passing-out year shows **2024**, filled in and locked. DC-213 works.
3. **Year you started your course = 2020** (a normal 4-year course, 2020 to 2024) is refused with **"Enter a year between 2021 and 2031"**. The member cannot finish registering and so cannot reach any student page.

## 2. Why

`yearWindow()` in src/lib/validation/member.ts allows **five years back to five years ahead of today** (DC-071) for **both** years. That window was set for college-chapter students who are still studying. A passed-out member's course start is earlier than their passing year, which can itself be five years back:

| Passed out | Typical start (4-year course) | Allowed today | Result |
|---|---|---|---|
| 2024 | 2020 | 2021 to 2031 | refused |
| 2022 | 2018 | 2021 to 2031 | refused |
| 2021 (oldest OSF can sell) | 2017 | 2021 to 2031 | refused |

So almost every passed-out joiner who did a course of 4 years or more is stuck.

## 3. Proposal

**A. Start-year rule follows the passing-out year.**
- Allow a course start from **passing-out year minus 6** up to **the passing-out year**. Six years covers 5-year integrated courses plus a year out. Owner to confirm the number.
- Keep the five-years-either-side window (DC-071) for the **passing-out** year only.
- Keep "Passing-out year cannot be before the start year".
- Error text: "Enter a year between <passOut - 6> and <passOut>".

**B. Use the India date for the window.** `yearWindow` uses `new Date().getFullYear()` (server clock, UTC on Vercel). Between 00:00 and 05:30 IST on 1 January it gives last year. The quote already uses the India date (DC-165).

## 4. Seen on the same screen (owner to decide)

1. **Year of study** asks again ("Select year"), but OSF already sends `status` (here `PASSED_OUT`) in the joining report. Proposal: save it when the member is created and show it filled in, like the passing-out year.
2. **College** is filled in as "DOS Club University" with the hint "Pre-filled when your college invited you". This member joined on their own, with no college. Proposal: for OSF joiners, leave College empty with the hint "Your college or organisation". Or confirm that "DOS Club University" is the intended common chapter, and change the hint.
3. **Mobile number** and the WhatsApp reminder box are on this form. That is fine: OSF does not collect the number (owner's choice, 6 Dec).

## 5. Questions for the owner

1. Approve A, with the start year from passing-out year minus 6 to the passing-out year (or another number)?
2. Approve B (India date for the year window)?
3. Section 4, item 1: fill in Year of study from the OSF report?
4. Section 4, item 2: what should College show for an OSF joiner?

No OSF change is needed for any of these.
