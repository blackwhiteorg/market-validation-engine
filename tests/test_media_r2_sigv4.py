import importlib.util, json, pathlib, unittest, zlib
R = pathlib.Path(__file__).resolve().parents[1]
def load(name, rel):
 sp = importlib.util.spec_from_file_location(name, R / rel)
 mod = importlib.util.module_from_spec(sp); sp.loader.exec_module(mod); return mod
r2mod = load("r2m", "website-builder/media/r2_sigv4.py")
ma = load("ma", "website-builder/media/media_api.py")
ha = load("ha", "website-builder/media/http_adapter.py")
NOW = [1000.0]

def ch(k, p): return len(p).to_bytes(4, "big") + k + p + (zlib.crc32(k + p) & 0xffffffff).to_bytes(4, "big")
def png():
 return b"\x89PNG\r\n\x1a\n" + ch(b"IHDR", b"\0\0\0\x01\0\0\0\x01\x08\x02\0\0\0") + ch(b"IDAT", zlib.compress(b"\0\xff\0\0")) + ch(b"IEND", b"")

class FakeTransport:
 def __init__(s): s.objects = {}; s.calls = []
 def __call__(s, m, u, h, b=b""):
  s.calls.append((m, u, dict(h), b))
  key = u.split("/mve-media/", 1)[1].split("?")[0]
  if m == "PUT": s.objects[key] = b; return 200, b""
  if m == "GET": return (200, s.objects[key]) if key in s.objects else (404, b"")
  if m == "DELETE": s.objects.pop(key, None); return 204, b""
  return 405, b""

class R2SigV4Test(unittest.TestCase):
 def setUp(s):
  s.t = FakeTransport()
  s.r2 = r2mod.R2Storage(access_key="AKID", secret_key="super-secret",
                         endpoint="https://acc.r2.cloudflarestorage.com",
                         bucket="mve-media", transport=s.t, now=lambda: NOW[0])
  NOW[0] = 1000.0

 def test_sigv4_presign_replay_and_headers(s):
  key = "sites/a/private/x/1/v1.png"
  out = s.r2.presign_put(key, 300); url = out["url"]
  for q in ("X-Amz-Algorithm=AWS4-HMAC-SHA256", "X-Amz-Credential=AKID%2F", "X-Amz-Date=", "X-Amz-Expires=300", "X-Amz-SignedHeaders=host", "X-Amz-Signature="):
   s.assertIn(q, url)
  s.assertEqual(out["method"], "PUT"); s.assertEqual(out["expires_at"] - 1000, 300)
  s.assertNotIn("super-secret", json.dumps(out)); s.assertNotIn("sig=", url)
  s.assertTrue(s.r2.verify_put(url, key=key))
  s.assertFalse(s.r2.verify_put(url, method="POST", key=key))
  s.assertFalse(s.r2.verify_put(url, key="sites/a/private/y/1/v1.png"))
  s.assertFalse(s.r2.verify_put(url.replace(key, "sites/b/private/x/1/v1.png")))
  s.assertFalse(s.r2.verify_put(url.replace("X-Amz-Signature=", "X-Amz-Signature=0")))
  s.assertFalse(s.r2.verify_put(url.replace("X-Amz-Expires=300", "X-Amz-Expires=301")))
  s.assertFalse(s.r2.verify_put(url.replace("AKID%2F", "OTHER%2F")))
  s.assertFalse(s.r2.verify_put(s.r2.presign_get(key, 300)["url"], key=key))
  NOW[0] = 1301.0; s.assertFalse(s.r2.verify_put(url)); NOW[0] = 1000.0
  r = s.r2.put(key, b"abc"); s.assertEqual((r["size"], r["sha256"]), (3, "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"))
  s.assertEqual(s.t.objects["sites/a/private/x/1/v1.png"], b"abc")
  h = s.t.calls[-1][2]; s.assertTrue(h["authorization"].startswith("AWS4-HMAC-SHA256 Credential=AKID/"))
  s.assertIn("host", h); s.assertIn("x-amz-date", h); s.assertIn("x-amz-content-sha256", h)
  s.assertNotIn("super-secret", json.dumps(h)); s.assertNotIn("super-secret", s.t.calls[-1][1])
  s.assertEqual(s.r2.get(key), b"abc"); s.assertIsNone(s.r2.get("sites/a/private/missing/1/v1.png"))
  s.assertTrue(s.r2.delete(key)); s.assertIsNone(s.r2.get(key))
  for bad in ("../x", "/x", "a//b", "", "x?y"):
   with s.assertRaises(r2mod.R2StorageError) as e: s.r2.presign_put(bad, 300)
   s.assertEqual(e.exception.code, "invalid_key")

 def test_errors_and_ttl_do_not_leak_config(s):
  def boom(m, u, h, b): raise RuntimeError("network super-secret")
  bad = r2mod.R2Storage(secret_key="super-secret", transport=boom, now=lambda: NOW[0])
  with s.assertRaises(r2mod.R2StorageError) as e: bad.put("a/b", b"x")
  s.assertEqual((e.exception.status, e.exception.code), (502, "storage_unavailable"))
  s.assertNotIn("super-secret", str(e.exception)); s.assertNotIn("network", str(e.exception))
  for ttl in (0, 301, -1, True, "x", None):
   with s.assertRaises(r2mod.R2StorageError) as e: s.r2.presign_put("a/b", ttl)
   s.assertEqual(e.exception.code, "invalid_ttl")
  with s.assertRaises(r2mod.R2StorageError) as e: r2mod.R2Storage.from_env()
  s.assertEqual(e.exception.code, "storage_config")

 def test_real_mediaapi_through_handler(s):
  api = ma.MediaAPI(store=s.r2, memberships=lambda u, sid: "owner" if (u, sid) == ("alice", "a") else None,
                    signing_key=b"signing-key", now=lambda: NOW[0])
  origins = {"https://ai.chabooksaz.ir"}
  sessions = {"alice": {"actor_id": "alice", "role": "owner", "csrf_token": "c1"}}
  h = ha.MediaHTTPHandler(api, s.r2, origins, lambda hd: sessions.get(hd.get("x-session")), now=lambda: NOW[0])
  def req(m, p, body=b"", csrf=None, **extra):
   hd = {"origin": "https://ai.chabooksaz.ir", "x-session": "alice", **extra}
   if csrf: hd["x-csrf-token"] = csrf
   return h.handle(m, p, hd, body)
  r = req("POST", "/api/v1/sites/a/media", png(), csrf="c1", **{"content-type": "image/png", "x-file-name": "x.png"})
  s.assertEqual(r["status"], 201); aid = json.loads(r["body"])["asset"]["id"]
  rec = api.records[aid]; s.assertIn(rec["storage_key"], s.t.objects)
  r = req("GET", "/media/private/" + aid); s.assertEqual(r["status"], 404)
  dl = api.download_url("alice", "a", aid, ttl=300)
  r = req("GET", dl["url"]); s.assertEqual((r["status"], r["body"]), (200, s.t.objects[rec["storage_key"]]))
  s.assertEqual((r["headers"]["cache-control"], r["headers"]["x-content-type-options"]), ("private, no-store", "nosniff"))
  pre = req("POST", "/api/v1/sites/a/media/presign", csrf="c1", **{"content-type": "image/png", "x-upload-ttl": "300"})
  s.assertEqual(pre["status"], 200); b = json.loads(pre["body"])
  s.assertIn("X-Amz-Algorithm=AWS4-HMAC-SHA256", b["upload_url"]); s.assertTrue(s.r2.verify_put(b["upload_url"]))
  logs = json.dumps(h.logs); s.assertNotIn("super-secret", logs); s.assertNotIn("X-Amz-", logs); s.assertNotIn("upload_url", logs)
  s.assertNotIn("X-Amz-", json.dumps(api.audit))
  s.assertEqual(req("DELETE", "/api/v1/sites/a/media/" + aid + "?physical=1", csrf="c1")["status"], 200)
  s.assertNotIn(rec["storage_key"], s.t.objects)

if __name__ == "__main__": unittest.main()
