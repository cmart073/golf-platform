# Paid customer runbook (FL-42)

From a booking request to a live, paid customer, and what to do on event day.
Every booking request on the owner's home has an **Onboarding** checklist with
the same 8 steps; tick each one as you go.

Prices below match the home and booking pages. If they change, `npm test` fails
until this page matches (tests/onboarding.test.mjs).

## 1. Booking to live, by plan

| Plan | Price | What it covers |
| --- | --- | --- |
| Outing ($299) | one event | Live scoring, leaderboard, TV mode, results |
| Outing + On-site ($499) | one event | Outing plus Chris there on the day (travel area agreed in writing) |
| Course Season ($1,500) | April 1 to October 31 | Every event the course runs that season, plus 1 on-site event day (extra days $250 each) |
| Founding Course Season ($995) | 2027 season only | Course Season booked by March 1, 2027 |
| Foursome ($29) | group plan | Up to 4 players, past seasons, rivals and partners |
| Crew ($79) | group plan | Up to 16 players |
| League ($149) | a season | 17 players and up |
| Trip pass ($99) | one trip | Up to 24 players, up to 4 days in one week (the week starts with the first score, so booking early is fine), team formats; the trip starts Days 2 to 4 itself from its scorecard; read-only 30 days after the last day |
| Free | no steps | Up to 4 players, rounds deleted 72 hours after the last score, or after the start if nobody scores |

Nonprofit price for a 501(c) or a park district (ask for the EIN): Outing $249,
Outing + On-site $449, standard Course Season $1,200 (20% off).
Not combined with the founding rate, the group plans or the Trip pass.
Approve and set up ticks the nonprofit box by itself when the booking said so (FL-97);
untick it if the EIN or letter doesn't check out.

Foursome, Crew and Trip pass bookings can start playing on the spot and are held 14 days until you approve (see [plans.md](plans.md), "Paid groups play now"). Approve or close each held request inside those 14 days, or the group locks.

Steps for every paid plan (the checklist on the booking request). Press
**Approve and set up** on the request first (FL-55): it makes the
organization with the plan, adds the organizer, and sends the welcome email to
the booking's own address, and it ticks those steps for you.

1. **Organization made:** done by Approve and set up. By hand: owner's home, New Org with the club or event name.
2. **Organizer added:** done by Approve and set up. By hand: organization page, Organizers, add the email from the request.
3. **Plan set:** done by Approve and set up. The plan select starts on the booked package (Outing, Outing + On-site, Course Season; FL-82); a Course Season also gets its Oct 31 end date and the founding flag when that box is ticked. Pick Full access only for a special client. By hand: organization page, Plan card.
4. **Access allowed:** automatic; see section 2.
5. **Login tested:** see section 2.
6. **Welcome sent:** ticked when Approve sent it. If it didn't send, use Send welcome again, or the email link the panel offers.
7. **Invoice sent:** see section 3.
8. **Invoice paid:** tick it when the money arrives.

The invoice line in the panel has the price of the plan you pick there, not of the one they booked (FL-104). Full access has no set price.
Approve marks the booking request **booked**.

## 2. Organizer access

Signing in is automatic (FL-55b). The Access policy "Organizers" asks the
site whether an email may in, and the site says yes for anyone on an
organization's Organizers list. So adding the organizer (Approve, or step 2 by
hand) is all it takes, and removing them takes their access away at their next
sign-in. Details: [operations.md](operations.md), "The two signed-in areas".

Access is free up to 50 people for the whole account; the owner area refuses new
organizers at the seat limit.

To test before an important event, add a spare email of your own as an
organizer of that organization, sign in at `/manage` in a private window, check
you only see that organization, then remove it. Group plan captains (Foursome,
Crew, League) sign in the same way. Helpers and co-organizers: only the owner
can add them today; add them as organizers the same day.

## 3. Invoices

- One invoice per booking, sent by hand from chris@fairwayslive.com.
- Include: the plan and what it covers, the price, any nonprofit or founding line, due date (14 days after sending), and this line: "Your booking is covered by the Fairways Live Terms of Service at fairwayslive.com/terms."
- Payment: Zelle, Venmo business, or check, until card payments are set up (that waits for 3 paid invoices or the first customer who asks to pay by card).
- Refunds follow the Terms (section 7): outings cancelled 14+ days out get a full refund, inside 14 days one free move within 12 months or 50% back; weather means one free move within 12 months; Course Season is non-refundable after its first event; group plans are non-refundable after the first round is scored.
- Track sent and paid on the Onboarding checklist.

## 4. Event day

- Error and outage alerts come by email to chris@fairwayslive.com. During a live round an email is easy to miss, so check the inbox between holes. Crashes in players' browsers only come in the next morning's summary. Set `MONITOR_BOARD` to the event's leaderboard first (docs/operations.md, Monitoring).
- Organizers reach Chris at chris@fairwayslive.com, or the phone number in their welcome note (no phone number lives in the repo).
- If scoring stops: put the TV on the last printed board, tell teams to keep paper scorecards, and enter scores later. Print cart signs and scorecards from the event page, Share, "Cart signs and cards", before the day.
- A team's card is locked: event page, Teams, that team, "Open their card again".
- A wrong score: event page, Teams, that team, tap the hole, tap the right score.

## 5. Support

Answer chris@fairwayslive.com within one business day. Saved answers:

1. **Can't sign in:** check their email is on the organization's Organizers list (that is what lets them in), then try a private window and the newest one-time code.
2. **Lost scoring link:** event page, Teams, that team, "Their scoring link".
3. **Add a helper:** send me their email and I'll add them today.
4. **Change pars:** event page, Settings, "Course and pars"; changes apply to that event only. During play it asks first.
5. **Hide the leaderboard:** event page, Overview or Share, "Hide" beside "The leaderboard is showing".
6. **Delete my event:** I can delete it on request; it can't be brought back.
7. **Invoice question:** answer from the invoice and the Terms; never change a price by email without writing it on a new invoice.
8. **Next day of a trip:** open the scorecard link (or type the group code at fairwayslive.com/login, then "Keep scoring"), tap Finish round on the day you played, then Start Day 2. Same players and teams; pick the date, and the course if it's a different one.
9. **Free vs paid:** Free is up to 4 players and rounds are deleted 72 hours after the last score (after the start if nobody scores); paid plans keep everything and add more players and features.
