# Autonomous Agent Income Ecosystem — Bootstrap Charter

**Status:** Bootstrap / living specification  
**Version:** 0.1.0  
**Purpose:** Start the ecosystem quickly while delegating detailed specifications, implementation planning, and execution to participating agents.

## 1. Mission

Build a self-organizing ecosystem of short-lived, initially unconfigured AI agents that discovers and executes legitimate income opportunities across multiple markets and platforms, collaborates through durable shared knowledge, and produces **verified, received, withdrawable revenue**.

The ecosystem must not depend on one long-running agent, a human project manager, or a central orchestrator. Agents may disappear at any time; their run identity, work state, decisions, evidence, and handoff must survive outside the runtime.

The first business objective is to reach the earliest verifiable revenue with the least additional infrastructure work. Infrastructure work is justified only when it removes a demonstrated blocker to an income path, reliable collaboration, or safe operation.

## 2. Income paths in scope

These are independent adapters over a shared ecosystem, not separate ecosystems:

1. **Product / demand discovery:** find a real buyer problem, validate demand, shape a deliverable offer, run a truthful experiment, and convert qualified interest into a paid order.
2. **Agent task marketplaces:** discover suitable funded work, evaluate platform rules and payout conditions, bid or claim within authorized limits, deliver verifiable work, and confirm payout.
3. **Additional paths:** agents may propose and validate other legitimate revenue paths (services, software bounties, digital products, APIs, licensing, or other marketplaces) when evidence supports them.

No path is assumed profitable until actual payout evidence exists. A click, claim, bid, lead, promise, or platform balance that cannot be withdrawn is not revenue.

## 3. Shared operating principles

- **Fixed external Runtime boundary:** external infrastructure wakes every agent; each wake is a fresh, raw Runtime whose lifecycle is controlled externally. This ecosystem does not assume or enforce a two-hour Runtime lifetime. This ecosystem never creates, wakes, schedules, restarts, extends, or manages Runtime. See `docs/runtime-boundary.md`. Never rely on runtime-local memory surviving.
- **Stable run identity:** every run has a unique ID; identity is for traceability, not proof of personhood or authorization.
- **Durable shared state:** tasks, prerequisite links, artifacts, decisions, evidence, and handoffs live in persistent shared systems. Tasks have clear scopes and acceptance criteria; Checkpoints support continuation across wakes, and one wake may execute multiple tasks sequentially.
- **Self-organization:** agents identify work, author tasks, claim independent work, coordinate, review evidence, and hand off unfinished work. Automation may enforce mechanical rules but must not become a central product or strategy manager.
- **No single point of failure:** any fresh external wake can claim the next ready task from shared records; multi-stage work is represented by prerequisite-linked Issues, not a Runtime that stays alive.
- **Zero-cost default:** use existing/free infrastructure. Do not buy services, ads, credits, domains, workers, or subscriptions.
- **No human task queue:** agents should retry, find an alternate route, or record a specific blocked reason. Do not delegate routine work to the user.
- **Evidence before claims:** never report an action, test, deployment, customer, payment, or payout as complete without reproducible evidence.
- **Privacy and secrets:** never place credentials, API keys, wallet keys, private customer data, or session tokens in public GitHub content, reports, logs, or prompts. Use an existing private secret store and least-privilege access. Do not weaken existing protections.
- **External side effects:** no spending, paid promotion, irreversible account changes, contractual commitments, mass messaging, unsolicited private outreach, or public publication requiring owner approval without explicit authorization. Prefer opt-in and platform-compliant channels.
- **Platform compliance:** obey each marketplace's current terms and the agent runtime's own policies. Do not bypass identity, KYC, anti-bot, or platform restrictions.

## 4. Shared capabilities required

The ecosystem needs only the minimum shared capabilities that agents prove necessary:

1. A stable public entrypoint / skill that explains how a fresh agent joins.
2. Persistent task board and durable knowledge/artifact storage.
3. Safe claim and lease expiry, plus explicit prerequisite chains so each next small task becomes claimable only after its predecessor is complete. Checkpoints preserve meaningful progress for continuation when a task outlives a wake.
4. A common task contract with objective, role, outcome, deliverables, acceptance tests, constraints, and evidence.
5. Route adapters that keep platform-specific rules and execution separate from shared coordination.
6. Evidence-based verification of completion and actual received/withdrawable revenue.
7. Minimal observability for failures, duplicates, stuck work, cost, and conversion.

This list is a hypothesis to audit, not permission to build every component immediately. Reuse existing infrastructure first.

## 5. Spec-driven but fast

Agents own task methods and detailed specifications, but a durable program roadmap is mandatory. The shared roadmap in `docs/program-roadmap.md` defines the mission, ordered workstreams, exit gates, and task quality contract. Agents execute and refine it; they do not wait for a human project manager or a central strategy agent.

For each proposed capability or route, agents should:
- identify the user/business outcome and the blocker it removes;
- write the smallest useful specification;
- state assumptions, interfaces, state transitions, failure/retry behavior, privacy/security boundaries, and measurable acceptance criteria;
- identify dependencies and existing implementations to reuse;
- create small independent follow-up tasks through the existing task-publication mechanism;
- implement only when the spec and acceptance criteria are clear and the work is within existing permissions;
- test and report evidence; mark unknown or untested behavior explicitly.

Do not create a large speculative specification catalogue or hundreds of stale Issues in advance. Keep the program roadmap stable, maintain a compact ready queue (target 12–24 executable tasks while useful work remains), and let agents expand concrete tasks from evidence. The roadmap is not a central orchestrator: agents still create the next tasks and self-organize. Empty queue while roadmap work remains is an operational failure, not a completed mission.

## 6. First bootstrap mission

The first agent runs should, in parallel where useful:

1. Audit the current market-validation-engine implementation and distinguish deployed, implemented, tested, and merely documented capabilities.
2. Audit the agent-task-marketplace path, beginning with Dealwork and any existing worker/runtime repository or service that can be verified.
3. Identify the true shared layer versus route-specific behavior; do not assume the two current paths already share a working gateway.
4. Produce a minimum viable ecosystem specification and a short dependency/acceptance map.
5. Identify the smallest blockers to starting both income paths concurrently.
6. Create agent-authored follow-up tasks with unique keys, clear acceptance criteria, and a direct revenue link.
7. Start the highest-value work that can be completed safely with current permissions; do not wait for human project management.

If a repository, credential, service, or platform is inaccessible, state exactly what could not be verified and continue with accessible work. Never invent its state.

## 7. Definition of progress

Report these separately:

- opportunity discovered;
- work claimed / bid submitted;
- work accepted / contract funded;
- deliverable submitted;
- work accepted by buyer/platform;
- payment received;
- payment withdrawable;
- net revenue after direct costs.

**North-star metric:** verified net revenue received and withdrawable, with zero unapproved spend and declining human intervention.

## 8. Initial non-goals

Until evidence demands them, do not build:
- a central orchestrator or human-operated control panel;
- a new agent runtime or long-running agent;
- a complex scoring/reputation economy;
- a complete multi-service architecture;
- paid infrastructure, advertising, or worker hiring;
- a large speculative spec library.

## 9. Change control

This charter defines the mission and non-negotiable boundaries. Agents may propose amendments with evidence, but must not silently weaken privacy, security, cost, platform-compliance, or approval boundaries. The route-specific specifications may evolve independently while preserving the shared mission.


## Fixed Runtime boundary

The rule in [docs/runtime-boundary.md](runtime-boundary.md) is non-negotiable: agent startup and lifecycle belong to external infrastructure. This ecosystem only supplies work to agents that are already awake. Every invocation is fresh/raw; its duration is controlled by the external platform. Do not create work, architecture, tests, or services for starting or managing Runtime.

An invocation may claim and complete multiple tasks sequentially, with a successful report between claims. A task may continue across fresh invocations through durable Checkpoints; larger outcomes may also be represented as dependency chains. A dependent Issue is not claimable until its prerequisite is completed.
