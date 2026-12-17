# D1 release pipeline

- Migration `0002_release_pipeline.sql` is additive: `site_releases`, `release_approvals`, `deployments`, `release_preview_tokens`, `release_events`.
- Store: `{...createD1Store({db}),...createD1ReleaseStore({db})}`. Publish/rollback use one `db.batch` with token CAS guards; audit is redacted; rollback revokes preview-token hashes.
- Routes: releases (POST, GET id), approvals (POST), publish, live, rollback.
- Unverified: production D1 limits, Worker wiring, preview HTTP.
