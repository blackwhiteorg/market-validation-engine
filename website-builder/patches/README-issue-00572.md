# Protected operations fix proposal (#572)

`issue-00572-protected-ops-fixes.patch` is an owner-review artifact for protected
control-plane scripts. It is NOT applied by the agent apply gate and does not
change the allowlist.

Changes:

- `scripts/publish_agent_report.py`: terminal status-label stripping now includes
  `status:ready` and `status:waiting`; reports with a malformed `AGENT_APPLY`
  block (missing END marker or missing `diff --git`) are rejected before they can
  be marked `done`.
- `scripts/apply_agent_change.py`: recovery treats `status:ready` as a duplicate
  only when no stale `status:in-progress`/`status:claimed` label is present, so
  stuck tasks can be requeued with one status label.
- `tests/test_agent_ops_recovery.py`: regression tests for both behaviors.

Verification on a clean archive of HEAD `a9a7c9a`:

```sh
git apply --check website-builder/patches/issue-00572-protected-ops-fixes.patch
git apply website-builder/patches/issue-00572-protected-ops-fixes.patch
python3 -m unittest tests.test_agent_ops_recovery tests.test_agent_apply tests.test_agent_tasks
```

Result: patch applies cleanly; 55 tests pass. Requires an independent
owner-reviewed PR (protected paths). Rollback: `git revert <squash-commit>`.
No allowlist relaxation, secret, deploy, DNS, migration or payment change.
