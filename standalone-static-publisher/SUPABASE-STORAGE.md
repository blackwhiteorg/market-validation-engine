# Supabase Storage Migration Report — ChatGPT Static Publisher

Date: 2026-12-22
Branch: agent/static-publisher-supabase-private-storage (from `experiment/chatgpt-static-publisher`)
Status: **blocked** (code and local mock tests are complete; real Supabase Storage is not verified or ready; no live publish/deploy done)

## 1. Owner decision (overrides older R2 instructions)

Cloudflare R2 is no longer used (activation error and credit-card requirement). New architecture:

- Keep the Cloudflare Worker for API, publishing, and HTML serving on a content origin separate from the panel/API origin.
- Store published HTML in **Supabase Storage** in the **existing** project `market-agent-gateway`.
- Do not create a new Supabase project.
- Use one dedicated bucket: `chatgpt-static-publisher-sites`.
- The bucket must be **private**. Files are read only through the Worker. No public bucket policy and no browser access.
- `SUPABASE_SERVICE_ROLE_KEY` stays only in the Worker secure environment (Cloudflare Worker secrets). It never goes to the browser, HTML, repository, logs, or chat.
- No changes to existing tables, migrations, policies, buckets, data, Workers, DNS, domains, nameservers, Cloudflare settings, or widgets. No cost, plan upgrade, or payment.

This owner decision overrides older R2 instructions in Issues #939–#942 and the previous Skill.

## 2. Official Supabase documentation reviewed (2026-12-22)

Sources:

- Pricing / Free plan limits: https://supabase.com/pricing
- Storage buckets (private by default, file size limit, MIME types): https://supabase.com/docs/guides/storage/buckets/fundamentals
- Storage access control / service role: https://supabase.com/docs/guides/storage/security/access-control
- Storage API / upload, update, download, delete, info: https://supabase.com/docs/guides/storage/quickstart and https://supabase.com/docs/reference/javascript/storage-from-upload
- Storage schema / object metadata: https://supabase.com/docs/guides/storage/schema/design

Key facts used:

- Free plan: 1 GB Storage, 5 GB Egress per month, 50 MB max upload size, up to 2 active projects, no credit card needed for Free.
- Buckets are private by default. A private bucket returns objects only through authenticated/signed access, not through public URLs.
- The service-role key bypasses RLS and must be used only in a trusted server environment. Never expose it in a browser.
- Storage REST endpoints used by the Worker:
  - Upload: `POST {SUPABASE_URL}/storage/v1/object/{bucket}/{key}` with `apikey` and `Authorization: Bearer <service-role>` headers, `x-upsert: false`.
  - Existence check: `HEAD {SUPABASE_URL}/storage/v1/object/authenticated/{bucket}/{key}`. HTTP 200 means exists; HTTP 400/404 means missing.
  - Read: `GET {SUPABASE_URL}/storage/v1/object/authenticated/{bucket}/{key}`.
  - Delete (deploy cleanup only): `DELETE {SUPABASE_URL}/storage/v1/object/{bucket}/{key}`.
- Duplicate upload without overwrite: newer Supabase responds with HTTP 409 or HTTP 400/422 with `statusCode: "409"` / Duplicate error. The Worker handles all of these as duplicate.
- Recommended bucket settings for this product (not applied yet):
  - Public: off (private).
  - Max file size: at least 512 KiB, matching the Worker HTML limit (or the project default if larger).
  - Allowed MIME types: include `text/html` (or unrestricted with Worker validation).

## 3. What changed in code

- `src/worker.mjs`:
  - Removed `env.SITES` R2 binding usage.
  - Added `SUPABASE_URL`, `SUPABASE_BUCKET` (default `chatgpt-static-publisher-sites`), `SUPABASE_SERVICE_ROLE_KEY` config; HTTPS URL and bucket-name validation.
  - Added Storage REST helpers (`storageHead`, `storageGet`, `storagePut`) with a 10-second timeout and injectable `storageFetchImpl` for tests.
  - Publish: server-side no-overwrite upload (`x-upsert: false`); maps duplicate responses to `409 slug_taken` for custom slugs and retries a new random slug for generated slugs.
  - Missing/invalid Supabase config: publish returns JSON `503 storage_not_configured`; content GET/HEAD returns `404`.
  - Content GET/HEAD reads only through the authenticated endpoint. Supabase error bodies/headers are never forwarded.
  - Existing security behavior is kept: Turnstile/token fail-closed, no CORS on publish, rate limit, 512 KiB HTML / 528 KiB body limits, 12-char random slug, CSP sandbox without `allow-same-origin`.
- Tests:
  - `test/worker.test.mjs`, `test/qa.test.mjs`: switched from R2 mock to Supabase Storage mocks with an independent mock in QA tests.
  - `test/storage.test.mjs` (new, 9 tests): request shape/path/`x-upsert:false`, config/default bucket, HEAD 400/404, two-isolate race returning one 201 and one 409, duplicate variants, random-slug retry, storage failures without key/upstream leak, non-duplicate 400 safe error, invalid/oversized input never calls Storage.
  - `test/preflight.test.mjs`: R2 checks removed; preflight requires token + Workers read only.
- Scripts/config:
  - `scripts/deploy-cloudflare.mjs`: removed R2 bucket list/create and R2 cleanup; sets `SUPABASE_URL` and `SUPABASE_BUCKET` vars, writes `SUPABASE_SERVICE_ROLE_KEY` only via `wrangler secret put` to both Workers, deletes QA objects via Supabase DELETE, never prints the key. It does not create or modify any Supabase bucket.
  - `scripts/cloudflare-preflight.mjs`: removed R2 check and `r2_read` requirement.
  - `scripts/deploy-helpers.mjs`: redaction now includes `SUPABASE_SERVICE_ROLE_KEY`.
  - `wrangler.toml`, `.dev.vars.example`, `package.json`: placeholders/vars/docs updated; no R2 binding; test script includes new tests.
- Docs:
  - `README.md`, `DEPLOYMENT.md`, `SKILL.md` updated to the Supabase Storage architecture (Skill version 1.1.0).
  - `REPORT-940.md`, `QA-941.md`, `CLOUDFLARE-PREFLIGHT.md`: old R2-era results kept intact; dated addenda added at the end.

## 4. Tests actually run (local, mock only)

Command (from `standalone-static-publisher/`, Node v24.22.1):

```bash
node --test test/worker.test.mjs test/qa.test.mjs test/storage.test.mjs test/preflight.test.mjs
```

Result: **43 tests, 43 pass, 0 fail** (exit code 0).

- `test/worker.test.mjs`: 13 pass
- `test/qa.test.mjs`: 12 pass
- `test/storage.test.mjs`: 9 pass
- `test/preflight.test.mjs`: 9 pass

Not run (no real credentials and no owner approval):

- Any request to the real Supabase project or bucket.
- `wrangler dev`, `wrangler deploy`, live Turnstile, live Worker checks.
- Browser test of the panel on a deployed Worker.

## 5. Real Supabase Storage readiness

**Not ready / blocked.**

- This environment has no Supabase credentials or Supabase account access for project `market-agent-gateway`.
- Therefore the read-only checks were **not** done: bucket absence, Free quota/plan, bucket privacy/settings.
- No bucket was created. No existing bucket, table, policy, migration, or data was touched.
- No Worker secret or real credential was set or changed.
- `SUPABASE_SERVICE_ROLE_KEY` was never printed or stored in the repository; tests use a fake key and assert it never appears in client responses or logs.

Before this can be called ready, the owner must do the read-only check and, if safe, create the private bucket, then set the Worker secret and run the post-deploy checks in `DEPLOYMENT.md`.

## 6. Live publish

**Not done / blocked.** No live deploy, no real publish, no real secrets changed. Owner approval is also required for any live deploy.

## 7. Prior projects unchanged

- No changes to `main`, `gh-pages`, `website-builder/`, `sites/`, `supabase/`, the previous Gateway, existing Supabase tables/migrations/policies/buckets/data, existing Workers, DNS, domains, nameservers, Cloudflare account settings, or widgets.
- `.github/workflows/cloudflare-token-preflight.yml` was restored exactly to the current `main` version and `.github/workflows/static-publisher-deploy.yml` was deleted on the working branch only. `git diff origin/main -- .github` is empty.
- Out-of-scope diff vs `origin/main` is limited to `standalone-static-publisher/**`.

## 8. PR

See the final response for the PR link (base: `experiment/chatgpt-static-publisher`; not merged).
