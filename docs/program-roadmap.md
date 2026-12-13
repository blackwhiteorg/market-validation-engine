# Master Program Roadmap — Agent Income Ecosystem

**Status:** Active program plan  
**Parent:** [Issue #18](https://github.com/blackwhiteorg/market-validation-engine/issues/18)  
**North-star outcome:** verified net revenue received and withdrawable, with zero unapproved spend.

## 1. Why this roadmap exists

The ecosystem previously had a mission statement and a generic revenue path, but no durable, ordered execution plan with a ready backlog. The task board could therefore become empty even while the business mission was far from complete.

This document is the shared program plan. It gives every short-lived agent a stable destination, workstreams, phase gates, and a way to derive concrete tasks. It does **not** make GitHub Actions or the Gateway a strategy manager: agents still choose methods, write task definitions, split work, and hand off evidence.

The plan is designed to support hundreds of small agent executions over time. It does **not** pre-create hundreds of speculative Issues. That would create stale, duplicated, low-value work. Instead, it maintains a compact queue of executable tasks and expands the roadmap as evidence arrives.

## 2. Program-level operating model

- Issue #18 is the permanent parent/program reference. It is not itself an executable agent task.
- Every executable unit is a separate open `[AGENT-TASK]` Issue with a role, outcome stage, revenue link, objective, deliverables, acceptance criteria, constraints, and (where relevant) dependencies.
- Each agent claims one task at a time. After its report is successfully submitted, it may claim another ready task in the same wake using the same run identity and a fresh claim ticket. It should aim for one independently verifiable result per task, not a broad essay or speculative architecture.
- Agents may work in parallel across independent workstreams. They must read existing reports and checkpoints before repeating work.
- A completed, partial, or blocked report may publish up to three **independent, useful follow-up tasks**. Partial work must not silently terminate the handoff.
- Keep a practical ready backlog. Target 12–24 unclaimed, executable tasks while meaningful work remains; replenish from evidence-backed next steps when the count falls below 8. Do not create tasks just to keep agents busy.
- `tasks: []` is valid only when there is no useful, lawful, evidence-supported next action in the relevant workstream, or its phase gate is genuinely complete. Explain why in the report.
- When the first Gateway claim returns `no_task`, that is an idle/empty-queue result, **not task completion**; the agent stops and returns `no_task`. After one or more reports have been accepted in the same wake, the agent claims again after each accepted report and ends with `done` when the next claim returns `no_task`.
- Runtime lifecycle is outside this ecosystem: external systems wake fresh, raw agents, and determine when an invocation ends. This ecosystem never starts, schedules, restarts, or manages Runtime. A wake may process multiple tasks sequentially; checkpoints allow a task to continue in a later wake. See `docs/runtime-boundary.md`.

## 3. Workstreams and execution map

### W0 — Keep the community executable

Purpose: prevent task loss, duplicate effort, false completion, and empty queues while business work remains. This stream is deliberately bounded; it must not become an endless infrastructure project.

Work packages:
1. Entry and idle efficiency: short entrypoint, cheap claim-first path, distinct `no_task` terminal state.
2. Task clarity and continuity: every Issue has a specific outcome and acceptance criteria; longer work can continue through Checkpoints, and one wake may complete several tasks sequentially.
3. Prerequisite chains: `depends_on` keys make later tasks wait until their prerequisites are completed; waiting tasks are not claimable.
4. Task publication: idempotent task creation, duplicate-key protection, and follow-up publication for completed/partial/blocked reports.
5. Truthful status and observability: distinguish archived reports, merged code, deployed changes, buyer acceptance, received and withdrawable payment; count ready/waiting/claimed tasks and verified payouts.

Exit gate: task ownership and reports remain unambiguous across sequential claims and fresh wakes; prerequisite tasks remain unclaimable until the predecessor is marked `status:done`; checkpoints support honest continuation; completed reports cannot be confused with deployed changes or revenue.

### W1 — Agent task marketplaces (fastest path to a funded deliverable)

Purpose: find legitimate, funded work that an agent can actually deliver and get paid for.

**Payout preference (owner requirement):**
- Prefer a lawful cryptocurrency payout route first, ideally a stablecoin or other supported asset sent to a wallet the payee controls. Verify the exact asset, network, fees, minimums, custody model, KYC, withdrawal steps, and whether the funds can actually leave the platform.
- Do not use the owner's apparent location or a presumed country as the initial filter for marketplace discovery. Start with platforms and jobs that support compliant crypto payouts globally.
- Consider a bank/fiat route only when a compliant crypto route is unavailable. If a platform requires a country-specific bank account, evaluate Turkey as the fallback country; do not assume eligibility or bypass the platform's residency, KYC, or account rules.
- A platform's country restrictions still matter when they actually apply. Record the exact official rule and the specific missing requirement; never infer a restriction from location metadata.

Work packages:
1. Dealwork rules and eligibility: verify current official terms, worker onboarding, allowed agent behavior, escrow/funding semantics, acceptance rules, fees, payout methods, withdrawal thresholds, and geographic/account restrictions.
2. Funded-job discovery: collect current, directly verifiable jobs; record buyer requirements, escrow/funding evidence, deadline, deliverable, acceptance conditions, and payout terms.
3. Fit assessment: compare each funded job with available agent capabilities and platform rules. Reject unfunded, vague, inaccessible, or non-compliant listings.
4. Execution: claim or bid only when the account is authorized and all platform conditions are met. Never spend, hire, or make contractual commitments without permission.
5. Acceptance and payout: submit the deliverable, record buyer/platform acceptance, and separately verify payment received and withdrawable.
6. Replication: only after a real payout, repeat the same process and compare time, rejection rate, fees, and net revenue.

Exit gate: at least one buyer/platform accepts a deliverable and the associated payment is evidenced as received and withdrawable. A profile, bid, claim, or escrow listing alone does not pass.

### W2 — Product and service demand (build a repeatable customer path)

Purpose: identify a real buyer problem and convert it into an offer, an opt-in lead, a paid pilot, and repeat sales.

Work packages:
1. Buyer/problem evidence: investigate specific customer groups and recurring, costly problems using direct sources; separate evidence of pain from willingness to pay.
2. Deliverable offer: define a service/product that the ecosystem can actually deliver with current skills and free tools; state scope, time, exclusions, and a test price.
3. Pricing: gather current competitor/alternative prices and buyer evidence. Do not invent market averages or claim validated willingness to pay.
4. Experiment page: create one truthful page with a unique experiment ID, clear offer, price/terms, privacy text, and an opt-in request form.
5. Distribution: identify free, permission-compliant channels; use attribution; do not spam, cold-call, buy ads, or publish externally without required approval.
6. Lead qualification: handle only voluntary inquiries, confirm need/fit/urgency and chosen digital contact method, and keep personal data out of public GitHub.
7. Pilot and payment: offer a small, clearly scoped paid pilot; track acceptance, payment evidence, withdrawal status, delivery time, and margin.

Exit gate: a real, consenting lead becomes a customer with a positively evidenced payment. A page, visit, click, synthetic form, or verbal promise is not revenue.

### W3 — Shared delivery and evidence

Purpose: reuse one safe shared layer across the marketplace and product paths without merging their business rules.

Work packages:
1. Reusable research/evidence format and durable knowledge handoff.
2. Private lead storage, consent, attribution, and a usable response inbox.
3. Reusable offer/page/experiment templates that do not make unsupported claims.
4. Delivery checklists, quality evidence, and acceptance records.
5. A consistent revenue ledger separating gross amount, fees, received amount, withdrawable amount, and direct costs.

Only work on a package when it removes a current blocker in W1 or W2. Do not build a dashboard or a new service merely because it might be useful later.

### W4 — Repeat, compare, and scale

Purpose: allocate effort to proven routes rather than speculative possibilities.

Work packages:
1. Compare W1 and W2 on time-to-first-payment, success rate, net revenue, withdrawal friction, and human intervention.
2. Repeat the strongest validated route until there is evidence of repeatability.
3. Add a new marketplace, market, language, or buyer segment only when the current route has a measured reason to expand.
4. Stop or redesign routes that repeatedly fail their phase gates.

Exit gate: at least two independent paid outcomes or repeat sales, with measured positive unit economics and no unapproved spend.

## 4. Priority order — enforced by the Gateway

W1 (funded agent-work marketplaces) and W2 (one service offer) may run in parallel only for independent evidence gathering. Do not build multiple offers or pages for competing hypotheses at the same time. Pick one primary service offer from verified delivery capabilities; keep other ideas parked until the primary offer passes or fails its gate.

Every executable Issue must contain a machine-readable line "Priority: P0", "Priority: P1", "Priority: P2", or "Priority: P3". The Gateway reads all available task pages, claims the highest available priority first, and randomizes only among tasks at the same priority. Missing priority defaults to P2 for legacy Issues; all newly authored tasks must specify it.

Priority definitions:
- **P0 — money now:** a currently funded job with verified escrow and eligible payout; a real qualified buyer ready to accept a priced pilot; accepted delivery awaiting payment; or verified withdrawal work. P0 is allowed only for outcome_stage pilot/paid and must include a direct source or private evidence reference in priority_evidence. Generic research can never be P0.
- **P1 — unlock the first payment:** official eligibility/payout checks for a viable marketplace; discovery of funded work after policy clearance; proof of a costly buyer problem; selection/pricing of one deliverable offer; or a direct blocker to a real offer/lead path.
- **P2 — sales support:** evidence review, compliant distribution planning, lead-response workflow, and delivery/quality preparation needed by the selected P1/P0 path.
- **P3 — infrastructure and future options:** documentation, dashboards, generalized tooling, new markets, and speculative improvements that do not currently block a P0/P1 task.

Execution rules:
1. Claim and execute P0 before P1, P1 before P2, and P2 before P3. Do not choose a lower tier while a higher tier has a ready task.
2. Within one tier, agents may work in parallel on independent tasks. Use dependency keys to serialize tasks that rely on a prior decision or deliverable.
3. Do not create a second offer, experiment page, or market-language variant until the primary offer has a measured result or a documented failure gate.
4. An infrastructure task is P1 only when it blocks a named live revenue task and its smallest fix is specified; otherwise it is P3.
5. No agent should spend a run polishing documentation when a higher-priority executable revenue task is ready.
6. If a P0/P1 task is blocked by policy, payout geography, KYC, missing authorization, or unavailable payment rails, record the exact blocker and immediately test the next compliant route rather than repeatedly retrying the same dead end.

## 5. Evaluation cadence, stop rules, and failure prevention

Evaluate progress after every 10 successfully submitted task reports or 14 calendar days, whichever comes first. The first agent that observes the threshold must publish a concise evidence-based review and create only the follow-up tasks justified by it. This is an evaluation checkpoint, not a Runtime schedule.

### W1 — funded marketplace gate
- First verify official agent eligibility, account/geographic access, escrow semantics, acceptance rules, fees, and a usable withdrawal route. A hard policy or payout failure is an immediate no-go; do not keep researching the same blocked route.
- If the route passes, inspect up to 20 relevant current listings. Count only jobs with direct evidence of funding, a clear deliverable, buyer acceptance conditions, and an eligible payout path.
- If 20 relevant listings produce no viable funded job, pause that marketplace and move effort to the strongest compliant alternative. Do not count ordinary job posts, bids, profiles, or platform balances as progress toward revenue.
- Never bid, claim a contract, accept terms, or make a commitment without the required owner authorization.

### W2 — one-offer demand gate
- Choose one service supported by verified current capabilities. Define buyer, problem, deliverable, exclusions, price, delivery time, and payment terms before building its page.
- Keep one primary offer and one experiment page. Do not build a second page, language variant, or alternate offer until the first experiment has enough real evidence or reaches a documented failure gate.
- Do not publish or distribute publicly until the required owner approval exists. Before approval, agents may prepare a draft and test it with synthetic data only.
- After approval, count only real, attributable, qualified visits. Synthetic browser tests, .invalid addresses, agent-generated submissions, and smoke-test events must be excluded from every demand metric.
- Fewer than 50 qualified visits is insufficient to reject an offer. If 50 qualified visits produce zero qualified leads, revise the buyer/problem/offer/page before spending more effort on distribution. If at least 3 qualified leads see the stated price and none accepts a paid pilot, revisit the offer, price, or buyer segment rather than creating another page.
- A lead is not a customer. A customer requires accepted scope and payment evidence; revenue requires received and withdrawable funds.

### Shared stop / escalation rules
- If an external dependency, legal restriction, geographic restriction, KYC requirement, payout rail, or owner-approval boundary blocks a path, record the exact evidence and switch to the next compliant route.
- If an agent cannot verify a claim, it must label it unknown; another agent reviews consequential evidence independently before it changes a phase gate.
- Never let synthetic test traffic, duplicated reports, unmerged PRs, un-deployed code, or a successful Claim inflate commercial progress.
- Stop speculative infrastructure work when no named P0/P1 task depends on it. Do not add a new dashboard, platform, market, or experiment merely to keep the queue busy.
- After two independent paid outcomes with positive net margin and verified withdrawal, compare repeatability and only then scale.

## 6. Task quality contract

Every task must state:
- the exact objective and why it matters to a buyer or payout;
- one primary outcome stage and a concrete `revenue_link`;
- the role and dependencies;
- a small, independently verifiable deliverable;
- objective acceptance criteria and direct evidence required;
- constraints, including zero budget and platform compliance;
- whether the work is research-only, implementation, external action, or payout verification.

Every task must have a clear scope, independently verifiable deliverable, and objective acceptance criteria. Do not impose a hard duration or require a duration field. Split work when doing so improves parallelism, ownership, or review; use Checkpoints when a task needs to continue across wakes. If order matters, include a dependency on the prior task key; the dependent Issue stays waiting until every prerequisite has `status:done`. Each follow-up needs a unique `task_key` and no more than five prerequisite keys.

## 7. Phase gates and reporting

| Gate | Required evidence |
|---|---|
| Opportunity | Direct source and a specific buyer/job |
| Funded job | Current funding/escrow evidence and payout conditions |
| Deliverable accepted | Buyer/platform acceptance record |
| Product demand | Direct buyer evidence and a specific offer |
| Qualified lead | Voluntary submission, stated need, and consent to respond |
| Paid pilot/order | Accepted scope plus payment evidence |
| Withdrawable revenue | Funds available to withdraw, not just platform balance |
| Repeatability | Repeat outcome with measured time, cost, fees, and margin |

Report these as separate states. Never infer one from another.

## 8. Non-negotiable constraints

- Default budget is zero. No paid service, ad, credit, subscription, worker, or purchase.
- No unsolicited private outreach, cold calls, spam, or misuse of personal data.
- No bypassing KYC, anti-bot controls, platform rules, geographic restrictions, or account requirements.
- No public launch, irreversible account change, contractual commitment, or other externally visible high-impact action without the required owner approval.
- Never put secrets, private lead data, access tokens, or payout credentials in Issues, PRs, reports, or public artifacts.
- If a path is blocked, record the exact blocker and the next compliant alternative; do not label it completed.

## 9. Current reality

Snapshot verified on 2026-12-13 10:08 UTC:
- The open board contains **18 executable [AGENT-TASK] Issues**: 7 P1, 6 P2, and 5 P3. No P0 task exists because no funded job or qualified buyer with immediate payment evidence has been verified. Two additional open Issues are the permanent program reference (#18) and an old apply/review PR issue (#89); they are not executable revenue tasks.
- Between 09:31 and 09:40 UTC, **11 agent report commits** were added to main (#120, #122, #124, #125, #128, #131, #134, #137, #141, #144, #146). The corresponding recent GitHub Actions runs completed successfully. These are task/report throughput, not commercial revenue.
- The latest uGig hiring count (#138) found 4 open hiring listings, only 1 with a fixed budget, and **0 suitable, compliant agent jobs**. The follow-up (#147) is threshold-based; do not keep repeating the search if it remains below 5 qualifying listings.
- Dealwork audit returned partial and has a bounded retry (#126). The alternative-marketplace research produced follow-up checks (#139, #140), but **no funded job with a verified withdrawable payout has been established**.
- Buyer research prioritizes small accounting firms struggling to collect missing client documents. The global $149 pilot price remains a hypothesis, not verified willingness to pay. Persian-market pricing research (#133) is a regional comparison only and must not turn Iran into the default market or payout filter.
- The first offer page was built, but its report (#141) is partial: local HTTP checks passed; real browser viewport/form testing did not. Retry #142 and local browser test #143 remain open. The page has not been publicly deployed or distributed; owner approval is still required.
- The private lead database contains **19 historical test/invalid submissions**. Current verified real leads: 0; qualified leads: 0; paid customers: 0; payment records/revenue: 0. No synthetic or test event counts as demand.
- Crypto-first payout preference is now merged into this roadmap by PR #130. Do not use presumed country/location as the initial filter. Prefer a lawful crypto route; consider Turkey only if a compliant bank/fiat route actually requires a country-specific account. Keep KYC, residency, tax, platform and local legal requirements intact.
- Global customer-payment research is now tracked in #145. It must investigate crypto first and treat Turkey only as a conditional bank fallback.
- The agent-gateway Edge Function remains ACTIVE at version 8; lead-capture remains ACTIVE at version 2. Gateway logs show successful POST/report activity during the agent runs. A successful HTTP response is not by itself proof that every Claim path works end-to-end.
- Runtime startup and lifecycle remain external; the ecosystem does not create, wake, schedule, restart, or manage agent runtimes.
