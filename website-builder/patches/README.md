# Stacked patch status hunk fix (#578 -> #581 -> #584)

`IMPLEMENTATION-STATUS.md` status updates in the historical patches were generated
from the same base EOF context. After #578 appends its 7-line section, #581 still
expects the base file's last 3 lines as EOF context, so its status hunk fails at
line 180 (and #584 fails as a consequence).

`issue-00581-status-hunk.patch` is the rebased #581 status hunk. Its context is the
last 3 lines of the #578 section (`@@ -187,3 +187,10 @@`), so it appends #581's
section at EOF after #578. #584's existing hunk then applies because its context
already matches the end of #581.

To rebuild the fixed #581 patch from the original patch file:

```sh
node website-builder/scripts/rebase-stacked-patch.mjs p581.patch \
  website-builder/patches/issue-00581-status-hunk.patch p581-fixed.patch
```

Verified sequence on a clean archive of HEAD `44de9eb`:

```sh
git apply p578.patch
git apply p581-fixed.patch
git apply p584.patch
node --test website-builder/tests/worker-entrypoint.test.mjs \
  website-builder/tests/d1-routing-preview.test.mjs \
  website-builder/tests/public-seo-endpoints.test.mjs
```

Result: all three patches exit 0 without failed hunks; 11/11 tests pass.
No runtime code behavior, migration, deploy, DNS or secret changed.
