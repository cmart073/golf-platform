# Paid customer runbook (FL-42)

From a booking request to a live, paid customer, and what to do on event day.
Every booking request on the admin home has an **Onboarding** checklist with
the same 8 steps; tick each one as you go.

Prices below match the home page. If the home page changes, `npm test` fails
until this page matches (tests/onboarding.test.mjs).

## 1. Booking to live, by plan

| Plan | Price | What it covers |
| --- | --- | --- |
| Outing ($249) | one event | Live scoring, leaderboard, TV mode, results |
| Outing + On-site ($399) | one event | Outing plus Chris there on the day (travel area agreed in writing) |
| Course Season ($1,500) | April 1 to October 31 | Every event the course runs that season |
| Founding Course Season ($995) | 2027 season only | Course Season booked by March 1, 2027 |
| Foursome ($29) | group plan | Up to 4 players, past seasons, rivals and partners |
| Crew ($79) | group plan | Up to 16 players |
| League ($149) | a season | 17 players and up |
| Free | no steps | 2 players, rounds deleted 72 hours after the last score |

Nonprofit discount: 20% for a 501(c) or a park district (ask for the EIN).
Not combined with the founding rate or the group plans.

Steps for every paid plan (the checklist on the booking request):

1. **Organization made:** read the request, then on the admin home use Create Organization with the club or event name.
2. **Organizer added:** on the organization page, Organizers, add the email from the request.
3. **Plan set:** on the organization page, Plan card, pick the plan they booked.
4. **Access allowed:** see section 2.
5. **Login tested:** see section 2.
6. **Welcome sent:** short note from chris@fairwayslive.com with the login link (`/login`), what is included, and how to reach you on event day.
7. **Invoice sent:** see section 3.
8. **Invoice paid:** tick it when the money arrives.

Set the booking request to **booked** once the invoice is sent.

## 2. Organizer access

An organizer needs two things, the same day:

- Their email in the **Organizers** Access group: Cloudflare dashboard, Zero Trust, Access, Access groups, Organizers, add the email, save.
- Their email in the organization's **Organizers** list in the admin (step 2 above).

Access is free up to 50 people for the whole account; the admin refuses new
organizers at the seat limit.

Before sending the welcome note, test with a spare email of your own (add it
the same way, sign in at `/admin` in a private window, check you only see that
organization, then remove it). Group plan captains (Foursome, Crew, League)
need the same steps before their first round. Helpers and co-organizers: only
the owner can add them today; same steps, same day.

## 3. Invoices

- One invoice per booking, sent by hand from chris@fairwayslive.com.
- Include: the plan and what it covers, the price, any nonprofit or founding line, due date (14 days after sending), and this line: "Your booking is covered by the Fairways Live Terms of Service at fairwayslive.com/terms."
- Payment: Zelle, Venmo business, or check, until card payments are set up (that waits for 3 paid invoices or the first customer who asks to pay by card).
- Refunds follow the Terms (section 7): outings cancelled 14+ days out get a full refund, inside 14 days one free move within 12 months or 50% back; weather means one free move within 12 months; Course Season is non-refundable after its first event; group plans are non-refundable after the first round is scored.
- Track sent and paid on the Onboarding checklist.

## 4. Event day

- Error alerts go to Chris's phone through ntfy. The day-of monitor (FL-38) adds checks when it is live.
- Organizers reach Chris at chris@fairwayslive.com, or the phone number in their welcome note (no phone number lives in the repo).
- If scoring stops: put the TV on the last printed board, tell teams to keep paper scorecards, and enter scores later. Print cart signs and scorecards from the QR pack (event page, QR signs) before the day.
- A team's card is locked: event page, that team's card, Unlock.
- A wrong score: the organizer edits the scorecard from the event page.

## 5. Support

Answer chris@fairwayslive.com within one business day. Saved answers:

1. **Can't sign in:** check their email is in the Access group and the organization's Organizers list; try a private window.
2. **Lost scoring link:** event page, Teams, copy the team's scoring link again.
3. **Add a helper:** send me their email and I'll add them today.
4. **Change pars:** event page, holes; changes apply to that event only.
5. **Hide the leaderboard:** event page, Hide Leaderboard button.
6. **Delete my event:** I can delete it on request; it can't be brought back.
7. **Invoice question:** answer from the invoice and the Terms; never change a price by email without writing it on a new invoice.
8. **Free vs paid:** Free is 2 players and rounds are deleted 72 hours after the last score; paid plans keep everything and add more players and features.
