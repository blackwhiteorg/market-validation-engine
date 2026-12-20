import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const root = new URL("..", import.meta.url);
const migration = fs.readFileSync(new URL("../supabase/migrations/20261220120000_website_builder_create_site_rpc.sql", import.meta.url), "utf8");
const api = fs.readFileSync(new URL("../supabase/functions/website-builder-api/index.ts", import.meta.url), "utf8");

test("site-creation migration defines a restricted SECURITY DEFINER RPC", () => {
  assert.match(migration, /create or replace function public\.wb_create_site\(/);
  assert.match(migration, /security definer/);
  assert.match(migration, /v_uid uuid := auth\.uid\(\)/);
  assert.match(migration, /revoke all on function public\.wb_create_site\(text, text, text\) from public, anon;/);
  assert.match(migration, /grant execute on function public\.wb_create_site\(text, text, text\) to authenticated, service_role;/);
  assert.match(migration, /validation_failed: name/);
  assert.match(migration, /validation_failed: site_type/);
  assert.match(migration, /validation_failed: public_slug/);
  assert.match(migration, /insert into public\.sites \(owner_id, public_slug, name, site_type, status\)/);
});

test("Edge POST /sites calls the RPC and maps its validation errors", () => {
  assert.match(api, /rest\("rpc\/wb_create_site", \{/);
  assert.match(api, /p_name: name, p_site_type: siteType, p_public_slug: slugFor\(\)/);
  assert.match(api, /function mapCreateSiteError/);
  assert.match(api, /msg\.startsWith\("validation_failed:"\)/);
  assert.match(api, /return err\(req, 422, "validation_failed", "invalid site", \{ \[field\]: "invalid" \}\)/);
  assert.doesNotMatch(api, /body: JSON\.stringify\(\{ owner_id: user\.id, public_slug: slugFor\(\)/);
});
