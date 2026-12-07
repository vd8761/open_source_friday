# Brief for DOS Club One: "I am a" on the OSF Join page, and the College or Company field

From: OSF website (osf.descienceosclub.com/join)
To: DOS Club One (one.descienceosclub.com)
Date: 7 Dec 2026
Related: OSF_JOINING_BRIEF.md (DC-210 to DC-213), ONE_FIRST_SIGNIN_START_YEAR_ISSUE.md

## 1. What changed on OSF (live since 7 Dec 2026, deploy 6223be7)

The Join page asks **"I am a"** with three choices:

| Choice | Meaning (owner) | Year of study sent to One | Year field on OSF |
|---|---|---|---|
| `STUDENT` | studying in college | `YEAR_1` to `YEAR_4` | Year you will pass out |
| `JOBSEEKER` | has just passed out, looking for work | always `PASSED_OUT` | Year you passed out |
| `EMPLOYEE` | already working in a company | always `PASSED_OUT` | Year you passed out |

The price still comes from One's quote (status and passing year). Today the choice is kept only on the Razorpay order notes (`member_type`), so **One cannot see it yet**.

(Corporate supporting membership will be a separate OSF form with its own brief later. It is not part of this one.)

## 2. Owner's decision: no new field, a different label

At One's first sign-in the existing **College** field is reused. Only its label and hint change:

| Member type | Label | Hint |
|---|---|---|
| `STUDENT` | College | Your college |
| `JOBSEEKER` | College | The college you passed out from |
| `EMPLOYEE` | **Company** | The company you work for |
| none (college-chapter students, older members) | College | as today |

The stored value stays in the same column. Only the words on screen change.

## 3. The call change (OSF to One, joining report)

OSF adds one field to the signed joining report (`POST /api/webhooks/joining`):

- `memberType`: `STUDENT`, `JOBSEEKER` or `EMPLOYEE`. Optional, so older payments and the current One still work.

`joiningSchema` is a plain `z.object`, so the key is stripped until One reads it. OSF can send it before One is ready.

Rule check One may add: `STUDENT` goes with `YEAR_1` to `YEAR_4`, and `JOBSEEKER` or `EMPLOYEE` goes with `PASSED_OUT`. Anything else gives `400`.

## 4. What One does

1. Save `memberType` on the member when it is created (new nullable column, or reuse a field if one exists).
2. First-time registration (`/sign-in/first-time`) and the profile page show the College field with the label and hint from section 2.
3. Since `status` arrives in the report, fill in **Year of study** and do not ask it again. This is item 1 in section 4 of ONE_FIRST_SIGNIN_START_YEAR_ISSUE.md. For `EMPLOYEE` and `JOBSEEKER` it is "Passed out".
4. For an OSF joiner, do not pre-fill College with "DOS Club University" or show the hint "Pre-filled when your college invited you". This is item 2 in section 4 of the same brief.

## 5. Questions for the owner

1. Are the hint texts in section 2 right?
2. Should One show the member type anywhere else, such as Super Admin's student list or exports?
3. For a member who later changes from jobseeker to employee: can they change the type and relabel the field themselves, or does a Super Admin do it?

## 6. Order of work

1. OSF: add `memberType` to the joining report. It is additive and safe now.
2. One: sections 4.1 to 4.4.
3. Owner: test /join as Employee. First sign-in shows "Company", Year of study filled in as Passed out, and College not pre-filled.
