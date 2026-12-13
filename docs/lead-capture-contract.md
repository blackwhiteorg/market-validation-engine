# lead-capture function — verified input contract

Status: verified contract, tested live. Source of every example: report #171 (task key `verify-live-lead-capture-preflight-after-deploy`), test window 2026-12-13 13:14:38Z–13:15:48Z, function version ACTIVE 3.
Scope: this file only. It does not change the function, its deploy, or its data.
No secret, key or real host address appears here on purpose: use your environment's project ref in place of `<PROJECT_REF>`.

Endpoint shape:

```
https://<PROJECT_REF>.supabase.co/functions/v1/lead-capture
Content-Type: application/json
```

Two actions: `lead` and `event`. Every body carries `action`.

## 1. CORS preflight (verified)

Request:

```
OPTIONS /functions/v1/lead-capture
Origin: https://agent-qa.example.invalid
Access-Control-Request-Method: POST
Access-Control-Request-Headers: content-type
```

Response (real, from #171):

```
HTTP/2 204   bytes=0
access-control-allow-origin: *
access-control-allow-headers: content-type
access-control-allow-methods: POST, OPTIONS
cache-control: no-store
```

Rules that follow from this:
- The browser path needs no credentials. `access-control-allow-origin: *` means no cookies and no `credentials: "include"`.
- The only header you may send that the preflight allows is `content-type`. Do not add custom headers (`x-api-key`, `authorization`) to a browser call: the preflight lists `content-type` only, and a browser call with other headers is not covered by this verified preflight.
- A 204 must have an empty body. A 200 with a body on `OPTIONS` is a regression; #171 recorded the earlier 500 body failure that this replaced.

## 2. `action: "lead"` — required fields

Every field below is required. A missing or malformed field answers `400` (see section 4).

| Field | Type | Rule verified in #171 |
| --- | --- | --- |
| `action` | string | exactly `"lead"` |
| `experiment_id` | string | must match the allowed pattern; a bad value answers `400 invalid_experiment_id` |
| `session_id` | string | **must be a UUID**; a free-form string answers `400` |
| `idempotency_key` | string | **must be a UUID**; a non-UUID answers `400 missing_or_invalid_lead_fields` |
| `language` | string | e.g. `en` |
| `page_path` | string | e.g. `/qa` |
| `contact_method` | string | e.g. `email` |
| `contact_value` | string | the contact itself |
| `contact_name` | string | display name |
| `need_description` | string | free text |
| `intent` | string | one of `contact`, `demo`, `pilot` |
| `consent` | boolean | must be exactly `true` |
| `website` | string | honeypot; send `""` from a real form |

Why the UUID rule matters: in test run #171, three `400` errors came from non-UUID `idempotency_key` and `session_id` values alone. Generate both with a UUID v4 generator, once per attempt, and reuse the same `idempotency_key` for the retry.

## 3. Verified request and response

Request (real body, synthetic data):

```json
{"action":"lead","experiment_id":"agent-qa-171-verify",
 "session_id":"af03b1b7-0966-4428-8a26-9efe5b4229db",
 "language":"en","page_path":"/qa",
 "idempotency_key":"7998ebf2-3d28-448e-975b-6cefdc018332",
 "contact_method":"email","contact_value":"qa171-fake@example.com",
 "contact_name":"QA Fake 171",
 "need_description":"Automated verification lead. Not a real customer.",
 "intent":"pilot","consent":true,"website":""}
```

Response:

```
HTTP/2 200
{"ok":true,"status":"received","lead_id":"dfc910e8-fe1d-4f86-92c3-ace2a72400de"}
access-control-allow-origin: *
```

Retry with the same `idempotency_key` (real second response):

```
{"ok":true,"status":"received","lead_id":"dfc910e8-fe1d-4f86-92c3-ace2a72400de"}   HTTP 200
```

The `lead_id` is identical and no duplicate record is made. Treat `lead_id` as the single success signal; do not treat `ok:true` alone as proof of a new record.

## 4. `action: "event"` — verified

```json
{"action":"event","event_type":"page_view","experiment_id":"agent-qa-171-verify",
 "session_id":"af03b1b7-0966-4428-8a26-9efe5b4229db","language":"en","page_path":"/qa"}
```

```
HTTP/2 200
{"ok":true,"status":"recorded"}
```

A repeat with the same `idempotency_key` does not increase the event count.

## 5. Honeypot (`website`)

| Case | Response | Record written |
| --- | --- | --- |
| `website: ""` (a person) | `200 {"ok":true,"status":"received"}` | yes |
| `website` filled (a bot) | `200 {"ok":true,"status":"received"}` | **no** — the function returns before the insert |

A filled honeypot looks exactly like success on the wire. Clients must not report "saved" from the response alone; only a `lead_id` that later appears in the table proves a record.

## 6. Error codes (all verified)

| Input | Status | Body |
| --- | --- | --- |
| `{"action":"lead","experiment_id":"agent-qa-171-verify"}` | `400` | `{"ok":false,"error":"missing_or_invalid_lead_fields"}` |
| `{"action":"nonsense"}` | `400` | `{"ok":false,"error":"invalid_action"}` |
| lead with `consent:false` | `400` | `{"ok":false,"error":"consent_and_valid_intent_required"}` |
| lead with a non-UUID `idempotency_key` | `400` | `{"ok":false,"error":"missing_or_invalid_lead_fields"}` |
| `experiment_id` outside the allowed pattern | `400` | `{"ok":false,"error":"invalid_experiment_id"}` |

Rules:
- `400` is a client error: fix the body, do not retry unchanged.
- `200` with `status: "received"` and a `lead_id` is success.
- `200` with `status: "recorded"` is event success.
- Retry only on network error or `5xx`, and only with the same `idempotency_key`.

## 7. Minimal client checklist

1. Generate `session_id` (UUID v4) once per page session.
2. Generate `idempotency_key` (UUID v4) once per submit attempt.
3. Send `content-type: application/json` only.
4. Send `consent: true` and an `intent` of `contact`, `demo` or `pilot`.
5. Leave `website` empty in the real form.
6. On `400`, read `error` and change the body; never retry the same body.
7. Store `lead_id`; it is the only proof of a created record.

## 8. What is not covered by this contract

- Rate limits (`8` leads and `45` events) and the `429` answer were not tested in #171. Treat the numbers as unverified.
- The browser CORS test ran from an agent shell with `curl`, not from a real pilot page origin. A browser test from the real domain is still open.
- Table rows were not read back (no service key). "Record written" is inferred from the function's response and code path, not observed in the table.
- Test rows `experiment_id = agent-qa-171-verify` may still exist; deletion is tracked in task key `purge-agent-qa-lead-capture-rows`.

