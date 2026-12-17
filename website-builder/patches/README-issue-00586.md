# Patch #586 status hunk rebase (#574 -> #586)

Patch #586's `IMPLEMENTATION-STATUS.md` hunk was generated after the #584 status
section, so applying only #574 then #586 on clean HEAD fails at line 202.
`issue-00586-status-hunk.patch` rebases that hunk onto the clean HEAD EOF context
(`@@ -180,3 +180,11 @@`), matching the #578-compatible base context.

Rebuild the fixed #586 patch from the original patch:

```sh
node website-builder/scripts/rebase-release-preview-patch.mjs p586.patch \
  website-builder/patches/issue-00586-status-hunk.patch p586-fixed.patch
```

Verified sequence on a clean archive of HEAD `44de9eb`:

```sh
git apply p574.patch
git apply p586-fixed.patch
node --test website-builder/tests/d1-release-preview-http.test.mjs \
  website-builder/tests/d1-release-pipeline.test.mjs
```

Result: both patches exit 0 without failed hunks; 7/7 tests pass.
Only the status documentation hunk changed; no runtime behavior, migration, deploy,
DNS or secret changed.
