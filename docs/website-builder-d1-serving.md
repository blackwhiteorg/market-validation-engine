# Worker + D1 hybrid store (serving)

## Status

- When `env.DB` (D1) is present, `website-builder/src/worker.mjs` composes the serving store with `createD1HybridStore({ db, now })` from `src/d1-hybrid-store.mjs`: core D1 store (`createD1Store`), release pipeline store (`createD1ReleaseStore`), and D1 adapters for preview tokens, preview/public page lookup and assets references.
- `createApp` receives the Worker clock so token lifetime, release timestamps and preview validation use the same time source.
- Supported over real D1 schema (`migrations/0001_init_core_store.sql`, `migrations/0002_release_pipeline.sql`):
  - `/api/v1/sites/:id/releases`, approvals, publish and `POST /api/v1/sites/:id/previews/:rid/token`.
  - `GET /p/{token}` and `GET /p/{token}/{page}` for releases in `preview_ready|needs_review|approved` with active, unexpired, unrevoked tokens (`noindex`, `private, no-store`).
  - `GET /s/{public_slug}` and `GET /s/{public_slug}/{page}` only for an active, non-deleted site whose active deployment points to a `published` release; draft sites and draft pages return the same 404 as unknown slugs. Non-GET returns 405.
- Only the SHA-256 hash of preview tokens is stored in `release_preview_tokens`; raw tokens are returned once and never logged or stored.
- Public slug validation in `host-resolver.mjs` now accepts the store-generated `site-xxxxxxxx` format (lowercase alphanumeric and hyphens, 12–64 chars); short/invalid slugs are still rejected before any store call.

## Evidence

- Offline test `tests/worker-d1-serving.test.mjs` (node:sqlite, migrations 0001+0002) covers the full Worker path: signup, site creation, release build, preview token issuance/hash/scope, `/p` page/noindex/cache headers, 404 for missing page/invalid token/expired token/revoked token/invalid release status/cross-site release, draft and unpublished public 404, approval+publish, `/s` public pages and cache headers, identical 404 bodies, 405, and a published release on a draft site remaining 404.

## Limitations

- Migrations 0001/0002 have no media/asset table or asset endpoint. `assets(siteId, releaseId)` returns normalized references from `snapshot_json.media` (`site_id`, `release_id`, `media_id`, `sha256`); preview asset file requests still fail closed (404).
- There is no HTTP preview revoke route; revocation is applied in the store/migration (`revoked_at`) and checked on every preview request. `revokeRelease` exists in the store and is used by rollback.
- No live deploy or paid service was used; all tests are offline with `node:sqlite`. Production D1 migrations and deployment remain separate owner operations.
- Public serving reads the active `deployments` row and requires `site_releases.status = 'published'`; older releases remain immutable snapshots.
