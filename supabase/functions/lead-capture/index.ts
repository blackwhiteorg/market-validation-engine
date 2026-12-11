import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const MAX_BODY_BYTES = 16 * 1024;
const EXPERIMENT_RE = /^[a-z0-9][a-z0-9-]{2,62}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EVENT_TYPES = new Set(["page_view", "cta_click", "lead_form_view"]);
const HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
};

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), { status, headers: HEADERS });
}

function serviceKey(): string {
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (typeof parsed.default === "string") return parsed.default;
    } catch {
      // Fall through to the legacy key variable.
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

function serviceHeaders(key: string): Record<string, string> {
  return {
    apikey: key,
    ...(key.startsWith("sb_secret_") ? {} : { Authorization: "Bearer " + key }),
    "Content-Type": "application/json",
    Accept: "application/json",
  };
}

function clean(value: unknown, max: number, required = false): string | null {
  if (typeof value !== "string") return required ? null : "";
  const result = value.trim().replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, max);
  if (!result && required) return null;
  return result;
}

function optionalCountry(value: unknown): string | null {
  const country = clean(value, 2)?.toUpperCase() ?? "";
  return country && /^[A-Z]{2}$/.test(country) ? country : null;
}

function optionalLanguage(value: unknown): string | null {
  const language = clean(value, 16) ?? "";
  return language && /^[A-Za-z]{2,3}([_-][A-Za-z0-9]{2,8})?$/.test(language) ? language : null;
}

function contextFields(input: Record<string, unknown>) {
  return {
    experiment_id: clean(input.experiment_id, 63, true),
    country_code: optionalCountry(input.country_code),
    language: optionalLanguage(input.language),
    utm_source: clean(input.utm_source, 120),
    utm_medium: clean(input.utm_medium, 120),
    utm_campaign: clean(input.utm_campaign, 160),
    utm_content: clean(input.utm_content, 160),
    utm_term: clean(input.utm_term, 160),
    page_path: clean(input.page_path, 300),
  };
}

async function hash(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function rpc(url: string, key: string, name: string, payload: Record<string, unknown>): Promise<unknown> {
  const response = await fetch(url.replace(/\/$/, "") + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: serviceHeaders(key),
    body: JSON.stringify(payload),
  });
  if (!response.ok) throw new Error("database_rpc_failed_" + response.status);
  return await response.json();
}

async function insertRow(url: string, key: string, table: string, payload: Record<string, unknown>): Promise<any> {
  const response = await fetch(url.replace(/\/$/, "") + "/rest/v1/" + table, {
    method: "POST",
    headers: {
      ...serviceHeaders(key),
      Prefer: "return=representation",
    },
    body: JSON.stringify(payload),
  });
  const body = await response.text();
  if (!response.ok) {
    throw new Error("database_insert_failed_" + response.status + ": " + body.slice(0, 250));
  }
  return body ? JSON.parse(body) : null;
}

async function checkLimit(req: Request, key: string, action: string, limit: number): Promise<boolean> {
  // Forwarded IP headers are only a coarse abuse signal, not verified identity.
  const ip = req.headers.get("cf-connecting-ip")
    ?? req.headers.get("x-real-ip")
    ?? req.headers.get("x-forwarded-for")?.split(",")[0].trim()
    ?? "unknown";
  const bucket = action + ":" + (await hash("mve-lead:" + ip)).slice(0, 40);
  return await rpc(Deno.env.get("SUPABASE_URL")!, key, "agent_check_rate_limit", {
    p_bucket_key: bucket,
    p_limit: limit,
  }) === true;
}

function validContact(method: string, value: string): boolean {
  if (method === "email") return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254;
  if (method === "telegram") return /^@?[A-Za-z0-9_]{5,32}$/.test(value) || /^https:\/\/t\.me\/[A-Za-z0-9_]{5,32}\/?$/.test(value);
  if (method === "phone") return /^\+?[0-9][0-9()\s.-]{5,22}[0-9]$/.test(value) && value.replace(/\D/g, "").length >= 7;
  return false;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { status: 204, headers: HEADERS });
  if (req.method !== "POST") return reply(405, { ok: false, error: "method_not_allowed" });

  try {
    const raw = await req.text();
    if (new TextEncoder().encode(raw).byteLength > MAX_BODY_BYTES) {
      return reply(413, { ok: false, error: "request_too_large" });
    }
    const input: unknown = JSON.parse(raw);
    if (!input || typeof input !== "object" || Array.isArray(input)) {
      return reply(400, { ok: false, error: "invalid_json" });
    }
    const data = input as Record<string, unknown>;
    const action = data.action;
    if (action !== "event" && action !== "lead") {
      return reply(400, { ok: false, error: "invalid_action" });
    }

    const url = Deno.env.get("SUPABASE_URL");
    const key = serviceKey();
    if (!url || !key) return reply(503, { ok: false, error: "lead_capture_not_configured" });

    const limit = action === "lead" ? 8 : 45;
    if (!await checkLimit(req, key, action, limit)) {
      return reply(429, { ok: false, error: "rate_limited" });
    }

    const context = contextFields(data);
    if (!context.experiment_id || !EXPERIMENT_RE.test(context.experiment_id)) {
      return reply(400, { ok: false, error: "invalid_experiment_id" });
    }

    if (action === "event") {
      const eventType = clean(data.event_type, 40, true);
      if (!eventType || !EVENT_TYPES.has(eventType)) {
        return reply(400, { ok: false, error: "unsupported_event_type" });
      }
      const sessionId = clean(data.session_id, 36);
      if (sessionId && !UUID_RE.test(sessionId)) {
        return reply(400, { ok: false, error: "invalid_session_id" });
      }
      await insertRow(url, key, "experiment_events", {
        ...context,
        event_type: eventType,
        session_id: sessionId || null,
      });
      return reply(200, { ok: true, status: "recorded" });
    }

    // Honeypot: silently acknowledge bots without storing a lead.
    if (clean(data.website, 200)) return reply(200, { ok: true, status: "received" });

    const method = clean(data.contact_method, 20, true);
    const contact = clean(data.contact_value, 320, true);
    const intent = clean(data.intent, 20, true);
    const consent = data.consent === true;
    const idempotencyKey = clean(data.idempotency_key, 36, true);
    const name = clean(data.contact_name, 100);
    const need = clean(data.need_description, 2000);
    if (!method || !contact || !intent || !idempotencyKey || !UUID_RE.test(idempotencyKey)) {
      return reply(400, { ok: false, error: "missing_or_invalid_lead_fields" });
    }
    if (!["email", "telegram", "phone"].includes(method) || !validContact(method, contact)) {
      return reply(400, { ok: false, error: "invalid_contact" });
    }
    if (!["contact", "demo", "pilot"].includes(intent) || !consent) {
      return reply(400, { ok: false, error: "consent_and_valid_intent_required" });
    }

    let inserted: any;
    let alreadyStored = false;
    try {
      const rows = await insertRow(url, key, "experiment_leads", {
        ...context,
        idempotency_key: idempotencyKey,
        contact_method: method,
        contact_value: contact,
        contact_name: name || null,
        need_description: need || null,
        intent,
        consent: true,
        consent_version: "lead-contact-v1",
        status: intent === "demo" ? "demo_requested" : intent === "pilot" ? "pilot_requested" : "new",
      });
      inserted = Array.isArray(rows) ? rows[0] : rows;
    } catch (error) {
      // A retry with the same idempotency key is treated as the original success.
      const message = error instanceof Error ? error.message : "";
      if (!message.includes("database_insert_failed_409")) throw error;
      const lookup = await fetch(
        url.replace(/\/$/, "") + "/rest/v1/experiment_leads?idempotency_key=eq." +
          encodeURIComponent(idempotencyKey) + "&select=id&limit=1",
        { headers: serviceHeaders(key) },
      );
      if (!lookup.ok) throw new Error("idempotency_lookup_failed");
      const rows = await lookup.json();
      inserted = Array.isArray(rows) ? rows[0] : null;
      alreadyStored = true;
    }

    if (!inserted?.id) throw new Error("lead_insert_missing_id");

    // Event counters never block a successfully stored lead; retries are idempotent.
    const eventTypes = ["lead_submit"];
    if (intent === "demo") eventTypes.push("demo_requested");
    if (intent === "pilot") eventTypes.push("pilot_requested");
    if (!alreadyStored) for (const eventType of eventTypes) {
      try {
        await insertRow(url, key, "experiment_events", {
          ...context,
          event_type: eventType,
          session_id: clean(data.session_id, 36),
        });
      } catch {
        // The private lead row remains the source of truth.
      }
    }

    return reply(200, { ok: true, status: "received", lead_id: inserted.id });
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown_error";
    console.error("lead-capture:", message.slice(0, 200));
    return reply(500, { ok: false, error: "lead_capture_failed" });
  }
});
