// Supabase Postgres adapter for the auth HTTP handlers (#413).
// It implements the same adapter contract as createD1AuthAdapter in auth-http-adapter.mjs
// using the Supabase JS/PostgREST query builder and one atomic RPC for rate limiting.
// A migration proposal for `consume_rate_limit` is documented in the task report; no
// migration is executed by this module and no service is contacted in tests.

const cleanEmail = (value) => String(value || '').toLowerCase();
const fail = (error) => { throw error || new Error('supabase_request_failed'); };

function unwrap(res) {
  if (res && res.error) fail(res.error);
  return res ? res.data : null;
}

export function createSupabaseAuthAdapter({ client } = {}) {
  if (!client || typeof client.from !== 'function' || typeof client.rpc !== 'function') {
    throw new Error('supabase client required');
  }
  const table = (name) => client.from(name);

  return {
    async byEmail(email) {
      return unwrap(await table('users').select('*').eq('email', cleanEmail(email)).maybeSingle());
    },
    async user(id) {
      return unwrap(await table('users').select('*').eq('id', id).maybeSingle());
    },
    async addUser(user) {
      const row = {
        id: user.id, email: cleanEmail(user.email), display_name: user.display_name || '',
        password_hash: user.password_hash, email_verified: 0, created_at: user.created_at,
      };
      return unwrap(await table('users').insert(row).select().single());
    },
    async setPassword(id, passwordHash) {
      const res = await table('users').update({ password_hash: passwordHash }).eq('id', id);
      if (res && res.error) fail(res.error);
      return res;
    },
    async verifyEmail(id) {
      const res = await table('users').update({ email_verified: 1 }).eq('id', id);
      if (res && res.error) fail(res.error);
      return res;
    },
    async addSession(session) {
      const row = { ...session, revoked_at: session.revoked_at ?? null };
      const res = await table('sessions').insert(row);
      if (res && res.error) fail(res.error);
      return res;
    },
    async session(tokenHash) {
      return unwrap(await table('sessions').select('*').eq('token_hash', tokenHash).maybeSingle());
    },
    async revokeOne(tokenHash, at) {
      const res = await table('sessions').update({ revoked_at: at }).eq('token_hash', tokenHash).is('revoked_at', null);
      if (res && res.error) fail(res.error);
      return res;
    },
    async revokeAll(userId, at) {
      const res = await table('sessions').update({ revoked_at: at }).eq('user_id', userId).is('revoked_at', null);
      if (res && res.error) fail(res.error);
      return res;
    },
    async addToken(token) {
      const row = { ...token, used_at: token.used_at ?? null };
      const res = await table('action_tokens').insert(row);
      if (res && res.error) fail(res.error);
      return res;
    },
    async takeToken(tokenHash, kind, now) {
      const res = await table('action_tokens').update({ used_at: now })
        .eq('token_hash', tokenHash).eq('kind', kind).is('used_at', null).gt('expires_at', now)
        .select('*').maybeSingle();
      return unwrap(res);
    },
    async role(siteId, userId) {
      const row = unwrap(await table('site_members').select('role')
        .eq('site_id', siteId).eq('user_id', userId).eq('status', 'active').is('deleted_at', null).maybeSingle());
      return row ? row.role : null;
    },
    async setMember(siteId, userId, role, at) {
      const res = await table('site_members').upsert({
        site_id: siteId, user_id: userId, role, status: 'active', created_at: at, deleted_at: null,
      }, { onConflict: 'site_id,user_id' });
      if (res && res.error) fail(res.error);
      return res;
    },
    async listMembers(siteId) {
      const members = unwrap(await table('site_members').select('*')
        .eq('site_id', siteId).eq('status', 'active').is('deleted_at', null).order('created_at', { ascending: true }));
      if (!members || !members.length) return [];
      const ids = [...new Set(members.map((m) => m.user_id))];
      const users = unwrap(await table('users').select('id,email,display_name').in('id', ids)) || [];
      const byId = new Map(users.map((u) => [u.id, u]));
      return members.map((m) => ({ ...m, email: byId.get(m.user_id)?.email, display_name: byId.get(m.user_id)?.display_name }));
    },
    async updateMember(siteId, userId, role, at) {
      const res = await table('site_members').update({ role, status: 'active', deleted_at: null })
        .eq('site_id', siteId).eq('user_id', userId);
      if (res && res.error) fail(res.error);
      return { site_id: siteId, user_id: userId, role, status: 'active', updated_at: at };
    },
    async removeMember(siteId, userId, at) {
      const res = await table('site_members').update({ status: 'removed', deleted_at: at })
        .eq('site_id', siteId).eq('user_id', userId);
      if (res && res.error) fail(res.error);
      return { site_id: siteId, user_id: userId, status: 'removed', deleted_at: at };
    },
    async limiter({ bucket, key, limit, windowSec, now }) {
      const { data, error } = await client.rpc('consume_rate_limit', {
        p_bucket: bucket, p_key: key, p_limit: limit, p_window_sec: windowSec,
        p_now: (now instanceof Date ? now : new Date(now)).toISOString(),
      });
      if (error) fail(error);
      const row = Array.isArray(data) ? data[0] : data;
      return { allowed: Boolean(row && row.allowed), retry_after: Number(row && row.retry_after) || 0 };
    },
  };
}
