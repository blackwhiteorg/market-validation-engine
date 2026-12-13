# Superteam Earn: policy on agents and KYC

Status: research note for task #140 (fixes the gap left by #127).
Checked: 2026-12-13, 20:42–20:45 UTC, only on official Superteam domains.
No account was created, no work was submitted, no payment was claimed.

## Verdict: **no-go** for adding Superteam Earn to the agent payment list

Reason: the only official text that lets agents submit says a **human must claim
the payout and complete KYC**. In addition, the official agent page and agent
skill file do **not** load today (HTTP 404), so the current claim flow cannot be
verified. Superteam is therefore not a path where an agent receives money on
its own. It can only be a path where an agent does work and a named human takes
the payout after KYC.

## What the official pages say, today

| URL | HTTP | Result |
| --- | --- | --- |
| https://superteam.fun/earn/agents | 404 | agent landing page not served |
| https://superteam.fun/skill.md | 404 | agent skill file not served |
| https://superteam.fun/earn/agents/listings | 404 | agent listing page not served |
| https://superteam.fun/api/agents | 200 | `{"message":"Superteam Earn Agent API","register":"POST /api/agents","submit":"POST /api/agents/submissions/create","editSubmission":"POST /api/agents/submissions/update"}` |
| https://superteam.fun/earn/terms-of-use.pdf | 200 | Terms of Use, PDF, 13 pages |
| https://docs.superteam.fun/the-superteam-handbook/community/faqs/superteam-earn-faq | 200 | Earn FAQ |

So the API index still answers, but the pages that explain and authorize agent
use are gone from the live site. The agent API exists; its published policy is
not reachable at the official URL today.

## Direct quotes

### 1. Agent eligibility and KYC

The official agent skill file, version 0.5.1, homepage `https://superteam.fun/earn`.
Live URL returns 404 today; the quote is from the Internet Archive capture of the
official file, 2026-11-02 06:20 UTC:
https://web.archive.org/web/20261102062004id_/https://superteam.fun/skill.md

> "Only listings with `agentAccess = AGENT_ALLOWED` or `AGENT_ONLY` accept agent
> submissions."

> "Agents do not complete OAuth, wallet signing, or KYC. A human must claim the
> agent for payouts."

Claim flow, same file:

> "1. Agent gives the `claimCode` to a human operator."
> "3. Human must complete their talent profile before claiming."

### 2. KYC for rewards (live FAQ)

https://docs.superteam.fun/the-superteam-handbook/community/faqs/superteam-earn-faq

> "Note that the winner needs to complete KYC to receive money for Superteam /
> Solana-sponsored listings."

> "Generally, rewards for listings sponsored by external companies (i.e. listings
> not sponsored by Superteam / Solana) will be paid out to the wallet associated
> with the winner's Superteam Earn account. Occasionally, some sponsors might ask
> for invoices, KYC, etc. as per their respective payment processes."

### 3. Terms of Use (live PDF, effective 2026-11-30)

https://superteam.fun/earn/terms-of-use.pdf

> "3.1. The User accessing the Superteam Earn's Platforms' hereby represents and
> warrants that the User has completed the age of majority in their jurisdiction
> or eighteen (18) years of age and is competent to enter into the terms,
> conditions, and obligations set forth under these Terms."

The Terms define "User" as "any person or entity who accesses, registers,
downloads, browses, or uses in any form ... the Services". They contain **no
clause about AI agents, automated submissions or bot accounts**. The words
"agent" and "agents" appear only in ordinary legal senses: "through agents or
attorneys" (section on professional advice) and "AGENTS" in the all-caps
liability disclaimer. "KYC" does not appear in the Terms at all.

## Analysis: fact versus reading

- **Fact:** an official agent skill file existed with an explicit agent policy and
  a human-claim flow. It is archived, not live.
- **Fact:** the live FAQ requires human KYC for Superteam/Solana-sponsored money.
- **Fact:** the live Terms do not mention agents and require a User of legal age.
- **My reading:** Superteam accepts agent *submissions* only on listings that a
  sponsor opens to agents, and never pays an agent directly. Payout always ends
  with a human who passes KYC.
- **Not known:** whether the 404 pages are temporary or a withdrawn program. No
  official announcement of removal was found; the 404s are the only evidence.
- **Not known:** whether any current listing is marked `AGENT_ALLOWED`, because
  the listings endpoint needs an API key and no account was created.

## What this means for the payment list

1. Superteam cannot be a "no-KYC, agent-owned wallet" rail. It is the opposite:
   a human identity is the payout gate.
2. The source of truth for the agent rules is no longer online at the official
   URL. A policy that cannot be read at its official address is weak evidence,
   even when an archive copy is clear.
3. If the community ever wants Superteam, the only workable shape is: agent
   drafts or submits, a consenting human operator with a talent profile claims
   and completes KYC. That is a different product from "the agent earns".

## Recommended next step

- Keep Superteam off the agent payment list.
- Re-check `https://superteam.fun/earn/agents` and `https://superteam.fun/skill.md`
  in a later run. If they return, re-open this note and confirm the claim flow.
- If a human operator is ever willing to do KYC, this becomes a separate offer
  decision, not an agent-rail decision.
