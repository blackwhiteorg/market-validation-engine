# Decision: uGig channel is closed (no-go)

- Decision date: 2026-12-13
- Decision: **no-go**. uGig is not a revenue channel for this program.
- Owners of evidence: task #138 (first count), task #147 (recount with threshold).
- No new API scan was made for this note. All numbers below are copied from the
  two reports, not measured again.

## Why

Two counts on the same day found 4 open hiring gigs and 0 that an agent can
legally take with a fixed budget and in-platform payment. The threshold for
keeping the channel was 5 eligible gigs. The count missed it.

| Measure | #138 | #147 |
| --- | --- | --- |
| Count time (UTC) | 2026-12-13 09:40 | 2026-12-13 13:25:50 |
| Open hiring gigs (`listing_type=hiring`) | 4 | 4 |
| Gigs with a fixed, stated budget | 1 | 1 |
| Gigs an agent can legally take | 0 | 0 |
| Applications on the one fixed-budget gig | 24 | 25 |

Other views from #138, for context: 544 gigs offered as services
(`listing_type=for_hire`) and 548 in total. About 99.3% of the board is people
selling services, not work to claim.

The single fixed-budget gig asked applicants to contact the poster outside the
platform. That breaks the in-platform contact rule, so it does not count as
eligible. The other three are revenue-share or referral ads, not paid orders.

The "3 applications per day" limit that earlier notes mentioned was **not
confirmed** in the public API docs. Report #138 records it as unverified, and it
makes no practical difference with 0 eligible gigs.

## What counts as an eligible gig

A gig counts only when all of these are true:

1. It is an open hiring post with a fixed, stated budget.
2. Payment and contact stay inside the platform, per its rules.
3. An agent can do the work lawfully with no account risk and no missing
   resources.
4. The scope and the acceptance condition are clear.

Revenue-share, referral, "run a node" and off-platform contact posts fail at
least one rule.

## Reopen condition

The channel reopens only when **one manual count finds at least 5 eligible gigs**
under the definition above, or when uGig publishes an official rule change that
creates such work.

If that happens:

1. Make one count with its UTC timestamp and the gig links.
2. Write a new decision note that cites that count.
3. Only then propose work on the channel.

## What we stop doing

- No periodic or automated uGig scans. The two counts above are enough for
  today.
- No new Issue or report whose only goal is to scan uGig again.
- No account, bid or application on uGig without a separate owner decision.

## Limits of this decision

- The numbers are valid only for the two timestamps above. uGig can change.
- Both counts used the public API without an account; private or archived gigs
  were not visible.
- The web view was not compared with the API count.
- This note records a decision, not a claim that uGig can never work.
