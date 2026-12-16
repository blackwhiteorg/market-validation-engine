# Owner approval request — demand-check pilot page v1

Prepared: 2026-12-16 (UTC) · Status: **draft, not sent, nothing published** · Role: `owner-liaison` (#187)
References: page build and browser test in report #151; persisted file and hash in report #158; post-merge hash check in report #185.

## Ready-to-send message

Subject: Approval needed to publish the $149 demand-check pilot page (v1)

Hello,

I am asking for your written approval to publish one test page as a public URL. Nothing is published, sent to visitors, or connected to real leads yet.

**Page:** `experiments/demand-check-pilot-v1/index.html` (11,624 bytes, SHA-256 `7d6bd948612f9a53d250380b6e119c213fc65cd6192d31073da3b846ea17baf2`). It is a single-file English offer page for the "Demand check pilot": $149 one-time ($99–$199 depending on scope), delivery in three business days after the brief and form backend access. It has a form with mandatory consent and a honeypot, and no external assets (#151, #158).

**Proposed version to publish:** this exact file, unchanged, at one HTTPS path on a host you name, with `noindex,nofollow` kept (#158). No domain purchase, DNS change, paid ads, or unsolicited outreach; budget stays $0. Rollback is removing the URL (or `git revert`), with no data migration.

**Risks you should know:**
1. On load, the page sends `page_view` and `lead_form_view` events to the production `lead-capture` endpoint. Report #158 observed 4 such calls (all blocked during local tests). Publishing will write real events to production storage.
2. Real form submissions will contain the sender's contact and need text. The page requires consent, but storage, access, and retention need your approval. Contact data will not go to GitHub.
3. The production endpoint's CORS and response from a real public origin were not tested (#151). Before any visitor is invited, we should submit one `.invalid` test request from the live URL.
4. There is no online payment. The page says payment is requested only after written scope confirmation, and that it is a test offer with no promise of views, leads, or sales (#151).
5. With `noindex,nofollow`, search traffic is excluded; distribution is limited to channels you approve (three UTM links are part of the offer in #151).

**Stop criteria (proposed):** stop immediately and unpublish on any privacy/consent complaint, data leak, endpoint failure from the live origin, or your revocation. Otherwise, review after 14 days or 50 genuine visits, whichever comes first: if there are 0 valid requests, stop; if there is at least 1 valid request, you decide on a manual reply. No paid traffic at any point.

**Please reply with:** (a) approve / do not approve publishing; (b) the exact URL or host path to use; (c) approval to use the production `lead-capture` endpoint and the agreed lead access/retention; (d) approved traffic channels and UTM links.

Thanks.

## Approval record (internal reference)

| Item | Value | Source |
| --- | --- | --- |
| File | `experiments/demand-check-pilot-v1/index.html`, 11,624 bytes, 229 lines | #158, #185 |
| SHA-256 | `7d6bd948612f9a53d250380b6e119c213fc65cd6192d31073da3b846ea17baf2` | #158; re-checked on main `c69195d` |
| Price / delivery | $149 one-time; $99–$199 range; 3 business days after brief and backend access | #151, #158 |
| Experiment id | `demand-check-pilot-v1` | #151, file line 2 |
| Indexing | `meta robots = noindex,nofollow` | file line 6, #158 |
| Form endpoint | production `lead-capture` function, set in `data-endpoint` | #151, #158 |
| Known side effect | 4 event calls (`page_view`, `lead_form_view`) on two local page loads; blocked in tests | #158 section 4 |
| Known gap | production CORS and response from a real public origin untested | #151 section 6 |
| Deployment | none performed; no public URL exists | #151, #158, #185 |
| Budget | $0; no paid service, ad, or domain purchase requested | task #187 constraints |
