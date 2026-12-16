import importlib.util,json,pathlib,unittest,zlib
R=pathlib.Path(__file__).resolve().parents[1]
sp=importlib.util.spec_from_file_location("ha",R/"website-builder/media/http_adapter.py");ha=importlib.util.module_from_spec(sp);sp.loader.exec_module(ha)
NOW=[1000.0]
def ch(k,p): return len(p).to_bytes(4,"big")+k+p+(zlib.crc32(k+p)&0xffffffff).to_bytes(4,"big")
def png(t=b""):
 return b"\x89PNG\r\n\x1a\n"+ch(b"IHDR",b"\0\0\0\x01\0\0\0\x01\x08\x02\0\0\0")+ch(b"tEXt",b"Exif\x00secret")+ch(b"IDAT",zlib.compress(b"\0\xff\0\0"))+ch(b"IEND",b"")+t
def jpeg(): return b"\xff\xd8\xff\xe1\0\x0eExif\0\0secret\xff\xc0\0\x0b\x08\0\x01\0\x01\x01\x01\x11\0\xff\xda\0\x08\x01\x01\0\0\x3f\0\x12\x34\xff\xd9<script>x</script>"
class FakeS3:
 def __init__(s): s.objects={}; s.calls=[]
 def __call__(s,m,u,h,b=b""):
  s.calls.append((m,u,dict(h),b)); path=u.split("/mve-media/",1)[1]; path=path.split("?")[0]
  if m=="PUT": s.objects[path]=b; return 200,b""
  if m=="GET": return (200,s.objects[path]) if path in s.objects else (404,b"")
  if m=="DELETE": s.objects.pop(path,None); return 204,b""
  return 405,b""
class API:
 def __init__(s,roles,store): s.roles=roles;s.records={};s.store=store
 def _r(s,a,x,ok):
  if s.roles.get((a,x)) not in ok: raise ha.AdapterError(403,"forbidden")
 def upload(s,a,x,n,c,d,visibility="private",idem_key=None):
  s._r(a,x,("owner","editor")); i="a%d"%(len(s.records)+1); k="sites/%s/%s/%s"%(x,visibility,i); s.store.put(k,d)
  s.records[i]={"id":i,"site_id":x,"storage_key":k,"mime_type":c.split(";")[0],"visibility":visibility,"status":"active"}; return {k:v for k,v in s.records[i].items() if k!="storage_key"}
 def delete(s,a,x,i,physical=False):
  s._r(a,x,("owner",) if physical else ("owner","editor")); r=s.records[i]
  if physical: s.store.delete(r["storage_key"])
  r["status"]="deleted"; return {"id":i,"status":"deleted"}
 def verify_url(s,sid,i,op,e,g): return op=="get" and g=="ok"
class T(unittest.TestCase):
 def setUp(self):
  self.backend=FakeS3()
  self.r2=ha.R2Storage(secret_key="super-secret",now=lambda:NOW[0],transport=self.backend)
  self.api=API({("alice","a"):"owner",("eva","a"):"editor",("val","a"):"viewer",("agent","a"):"editor",("agent","b"):"editor"},self.r2)
  self.s={"alice":{"actor_id":"alice","role":"owner","csrf_token":"c1"},"eva":{"actor_id":"eva","role":"editor","csrf_token":"c3"},"val":{"actor_id":"val","role":"viewer","csrf_token":"c4"},"agent":{"actor_id":"agent","role":"agent","csrf_token":"c5","scopes":["media:upload:a","media:delete:a"]}}
  self.url="https://ai.chabooksaz.ir"
  self.h=ha.MediaHTTPHandler(self.api,self.r2,{self.url},lambda hd:self.s.get(hd.get("x-session")),now=lambda:NOW[0])
 def req(self,m,p,tok=None,o=None,csrf=None,**hd):
  h=dict(hd); h["origin"]=self.url if o is None else o
  if tok: h["x-session"]=tok
  if csrf is not None: h["x-csrf-token"]=csrf
  return self.h.handle(m,p,h,png(b"<?php x ?>") if m=="POST" else b"")
 def test_r2(self):
  r=self.r2; key="sites/a/private/x/1/v1.png"; o=r.presign_put(key,300); u=o["url"]
  self.assertNotIn("super-secret",u); self.assertTrue(r.verify_put(u,key=key))
  self.assertFalse(r.verify_put(u,method="POST",key=key)); self.assertFalse(r.verify_put(u,key="sites/b/private/x/1/v1.png"))
  self.assertIn("X-Amz-Algorithm=AWS4-HMAC-SHA256",u); self.assertIn("X-Amz-Expires=300",u)
  self.assertFalse(r.verify_put(u.replace("X-Amz-Signature=","X-Amz-Signature=0")))
  self.assertFalse(r.verify_put(r.presign_get(key,300)["url"],key=key))
  NOW[0]+=301; self.assertFalse(r.verify_put(u)); NOW[0]=1000.0
  r.put(key,b"abc"); self.assertEqual(r.get(key),b"abc"); r.delete(key); self.assertIsNone(r.get(key))
 def test_images(self):
  p=ha.sanitize_image(png(b"<?php x ?>"),"image/png"); self.assertNotIn(b"tEXt",p); self.assertNotIn(b"Exif",p); self.assertNotIn(b"<?php",p)
  if ha._RECO.mime_supported("image/jpeg"):
   j=ha.sanitize_image(jpeg(),"image/jpeg"); self.assertNotIn(b"Exif",j); self.assertNotIn(b"<script>",j); self.assertTrue(j.endswith(b"\xff\xd9"))
  else:
   with self.assertRaises(ha.AdapterError) as e: ha.sanitize_image(jpeg(),"image/jpeg")
   self.assertEqual((e.exception.status,e.exception.code),(415,"image_reencode_unavailable"))
 def test_http(self):
  r=self.req("OPTIONS","/api/v1/sites/a/media"); self.assertEqual(r["headers"]["access-control-allow-origin"],self.url); self.assertNotEqual(r["headers"]["access-control-allow-origin"],"*")
  self.assertEqual(json.loads(self.req("POST","/api/v1/sites/a/media","eva",csrf="bad")["body"])["error"]["code"],"csrf_invalid")
  self.assertEqual(self.req("POST","/api/v1/sites/a/media","eva",o="https://evil.example",csrf="c3")["status"],403)
  self.assertEqual(self.req("POST","/api/v1/sites/a/media","val",csrf="c4")["status"],403)
  r=self.req("POST","/api/v1/sites/a/media","eva",csrf="c3",**{"content-type":"image/png","x-file-name":"x.png"}); self.assertEqual(r["status"],201)
  a=json.loads(r["body"])["asset"]; self.assertNotIn("storage_key",a); aid=a["id"]
  stored=self.api.records[aid]["storage_key"]; d=self.api.store.get(stored)
  self.assertEqual(self.req("DELETE","/api/v1/sites/a/media/"+aid,"val",csrf="c4")["status"],403)
  self.assertEqual(self.req("GET","/media/private/"+aid)["status"],404)
  r=self.req("GET","/media/private/"+aid+"?exp=9999&sig=ok"); self.assertEqual((r["status"],r["headers"]["cache-control"],r["headers"]["x-content-type-options"]),(200,"private, no-store","nosniff"))
  self.assertEqual(self.req("DELETE","/api/v1/sites/a/media/"+aid+"?physical=1","eva",csrf="c3")["status"],403)
  self.assertEqual(self.req("DELETE","/api/v1/sites/a/media/"+aid+"?physical=1","alice",csrf="c1")["status"],200); self.assertIsNone(self.api.store.get(stored))
 def test_presign_scope(self):
  def post(sid,tok="eva",csrf="c3",ttl=None):
   h={"content-type":"image/png"}
   if ttl is not None: h["x-upload-ttl"]=str(ttl)
   return self.req("POST","/api/v1/sites/%s/media/presign"%sid,tok,csrf=csrf,**h)
  r=post("a"); b=json.loads(r["body"]); self.assertEqual((r["status"],b["expires_at"]-int(NOW[0])),(200,300)); self.assertNotIn("super-secret",r["body"].decode())
  key=b["upload_url"].split("/mve-media/")[1].split("?")[0]; self.assertTrue(self.r2.verify_put(b["upload_url"],key=key))
  self.assertFalse(self.r2.verify_put(b["upload_url"],key="sites/b/private/x/1/v1.png"))
  for t in ("0","301"): self.assertEqual(post("a",ttl=t)["status"],422)
  self.assertEqual(post("a","val","c4")["status"],403); self.assertEqual(post("a","agent","c5")["status"],200); self.assertEqual(post("b","agent","c5")["status"],403)
  logs=json.dumps(self.h.logs); self.assertNotIn("X-Amz-",logs); self.assertNotIn("super-secret",logs); self.assertNotIn("upload_url",logs)
if __name__=="__main__": unittest.main()
