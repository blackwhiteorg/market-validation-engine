import datetime,hashlib,hmac,importlib.util,json,pathlib,tempfile,unittest,urllib.parse
R=pathlib.Path(__file__).resolve().parents[1]
s=importlib.util.spec_from_file_location("r2_offline",R/"website-builder/backup/r2_offline.py")
m=importlib.util.module_from_spec(s);s.loader.exec_module(m)
class Fake:
 def __init__(s):s.d,s.calls,s.fail={},[],False
 def __call__(s,method,url,headers,body):
  s.calls.append((method,url,dict(headers),body));p=urllib.parse.urlparse(url)
  assert headers["Host"]==p.netloc and p.path.startswith("/base/bkt/")
  auth=headers["Authorization"];signed=auth.split("SignedHeaders=")[1].split(",")[0];hl={k.lower():v for k,v in headers.items()}
  ch="".join(k+":"+hl[k]+"\n" for k in signed.split(";"));cr="\n".join([method,p.path,"",ch,signed,m.sha(body)])
  scope=auth.split("Credential=")[1].split(",")[0].split("/",1)[1];day,region=scope.split("/")[:2];dt=headers["x-amz-date"]
  sts="\n".join(["AWS4-HMAC-SHA256",dt,scope,m.sha(cr.encode())]);k=("AWS4S3CR3T").encode()
  for part in (day,region,"s3","aws4_request"):k=hmac.new(k,part.encode(),hashlib.sha256).digest()
  assert auth.endswith("Signature="+hmac.new(k,sts.encode(),hashlib.sha256).hexdigest()) and "S3CR3T" not in json.dumps(headers)
  if s.fail:return 500,b""
  key=urllib.parse.unquote(p.path.split("/bkt/",1)[1])
  if method=="PUT":s.d[key]=body;return 200,b""
  if method=="GET":return (200,s.d[key]) if key in s.d else (404,b"")
  if method=="DELETE":s.d.pop(key,None);return 204,b""
  return 400,b""
def seal(b,id,man):
 man["manifest_sha256"]=m.sha(m.canon({k:v for k,v in man.items() if k!="manifest_sha256"}));b.put("backups/%s/manifest.json"%id,m.canon(man))
def write_backup(b,id="b1",secret=None,signed=False):
 fs={}
 for sid in ("site-a","site-b"):
  site={"site_id":sid,"name":"Synthetic","pages":[{"site_id":sid,"id":"p-"+sid,"content_json":{"media_ids":["m-"+sid]}}]}
  if secret:site["api_key"]=secret
  if signed:site["cover"]="https://x.invalid/?X-Amz-Signature=abc"
  fs["tenant/%s/site.json"%sid]=m.canon(site);fs["tenant/%s/media.json"%sid]=m.canon(["m-"+sid]);fs["tenant/%s/media/m-%s"%(sid,sid)]=("PNG-"+sid[-1]).encode()
 ls=[{"path":p,"site_id":p.split("/")[1],"sha256":m.sha(fs[p]),"bytes":len(fs[p])} for p in sorted(fs)]
 man={"format":m.FORMAT,"schema_version":m.VERSION,"backup_id":id,"created_at":1000.0,"site_ids":["site-a","site-b"],"files":ls};man["manifest_sha256"]=m.sha(m.canon(man));base="backups/"+id+"/"
 for p in sorted(fs):b.put(base+p,fs[p])
 b.put(base+"manifest.json",m.canon(man));return man,fs
class T(unittest.TestCase):
 def test_r2_sigv4_and_path_style(s):
  f=Fake();r=m.R2Bucket("https://acc.r2.cloudflarestorage.com/base/","bkt","AKID","S3CR3T",http=f,now=lambda:datetime.datetime(2026,1,2,3,4,5,tzinfo=datetime.timezone.utc))
  r.put("dir/a b#?%.bin",b'{"x":1}');method,url,h,body=f.calls[-1]
  s.assertEqual(url,"https://acc.r2.cloudflarestorage.com/base/bkt/dir/a%20b%23%3F%25.bin")
  s.assertEqual((method,h["content-type"],h["x-amz-date"],h["x-amz-content-sha256"]),("PUT","application/octet-stream","20260102T030405Z",m.sha(body)))
  s.assertTrue(h["Authorization"].startswith("AWS4-HMAC-SHA256 Credential=AKID/20260102/auto/s3/aws4_request, SignedHeaders="))
  s.assertNotIn("S3CR3T",json.dumps(h));s.assertEqual(r.get("dir/a b#?%.bin"),b'{"x":1}');s.assertTrue(r.delete("dir/a b#?%.bin"));s.assertEqual(f.d,{})
  for op,code in ((lambda:r.get("missing"),"S-NOTFOUND"),(lambda:r.put("../x",b"1"),"S-KEY"),(lambda:m.R2Bucket.from_env({}),"S-CONFIG")):
   with s.assertRaises(m.StorageError) as e:op()
   s.assertEqual(e.exception.code,code)
  f.fail=True
  with s.assertRaises(m.StorageError) as e:r.put("x",b"1")
  s.assertEqual(e.exception.code,"S-HTTP")
  for bad in ("","ftp://x","https://x?q=1"):
   with s.assertRaises(m.StorageError) as e:m.R2Bucket(bad,"bkt","a","b")
   s.assertEqual(e.exception.code,"S-CONFIG")
 def test_preflight_upload_and_evidence(s):
  with tempfile.TemporaryDirectory() as d:
   b=m.LocalBucket(d);env={n:"dummy" for n in m.ENV};res=m.preflight(b,"b1",env=env,nonce="n1")
   s.assertEqual((res["ready"],res["probe"]["ok"],res["backup"]["found"]),(False,True,False))
   man,fs=write_backup(b);s.assertEqual(m.upload_backup(b,{"manifest":man,"files":fs}),7)
   res=m.preflight(b,"b1",env=env,nonce="n2");s.assertEqual((res["ready"],res["backup"]["manifest_sha256_ok"]),(True,True))
   res=m.preflight(b,"b1",env={},nonce="n3");s.assertEqual((res["ready"],res["config_env"]["ready"]),(False,False));s.assertIsNone(m.preflight(b,nonce="n4")["backup"])
   ev={"status":"passed","backup_id":"b1","restored_sites":["site-a"],"files":6,"restored_bytes":1,"checksum_matches":True,"tenant_isolated":True,"restore_ms":1.2,"rpo_seconds":10.0}
   s.assertEqual(m.validate_evidence(ev),{"valid":True,"problems":[],"checked_keys":9})
   out=m.validate_evidence(dict(ev,status="failed",checksum_matches=False,api_key="k"));s.assertFalse(out["valid"])
   for p in ("status","checksum","secret_like:api_key"):s.assertIn(p,out["problems"])
   s.assertFalse(m.validate_evidence("x")["valid"])
 def test_drill_isolation_checksum_no_leak(s):
  with tempfile.TemporaryDirectory() as d:
   b=m.LocalBucket(d);man,_=write_backup(b);out=m.run_drill(b,"b1",["site-a"],now=3600.0);ev=out["evidence"]
   s.assertEqual((ev["status"],ev["restored_sites"],ev["target_sites"],ev["files"],ev["rpo_seconds"]),("passed",["site-a"],["site-a"],6,2600.0))
   s.assertTrue(ev["checksum_matches"] and ev["tenant_isolated"] and m.validate_evidence(ev)["valid"])
   s.assertEqual((list(out["restored"]),list(out["restored"]["site-a"]["media"])),(["site-a"],["m-site-a"]))
   full=m.run_drill(b,"b1");s.assertEqual(full["evidence"]["restored_sites"],["site-a","site-b"]);s.assertTrue(ev["restored_bytes"]<full["evidence"]["restored_bytes"])
   s.assertFalse(any(x in json.dumps(ev).lower() for x in ("secret","x-amz","authorization","http")))
   p="backups/b1/tenant/site-a/media/m-site-a";good=b.get(p);b.put(p,good+b"x")
   with s.assertRaises(m.DrillError) as e:m.run_drill(b,"b1",["site-a"])
   s.assertEqual(e.exception.code,"D-CHECKSUM")
   b.put(p,good)
   for target,code in ((["site-x"],"D-SCOPE"),(["nope-b"],"D-SCOPE")):
    with s.assertRaises(m.DrillError) as e:m.run_drill(b,"b1",target)
    s.assertEqual(e.exception.code,code)
   with s.assertRaises(m.DrillError) as e:m.run_drill(b,"nope")
   s.assertEqual(e.exception.code,"D-MISSING")
   with s.assertRaises(m.StorageError) as e:b.put("../x",b"1")
   s.assertEqual(e.exception.code,"S-KEY")
   man["schema_version"]=2;seal(b,"b1",man)
   with s.assertRaises(m.DrillError) as e:m.run_drill(b,"b1",["site-a"])
   s.assertEqual(e.exception.code,"D-VERSION")
   man["schema_version"]=1;man["site_ids"].append("site-c");seal(b,"b1",man)
   with s.assertRaises(m.DrillError) as e:m.run_drill(b,"b1",["site-c"])
   s.assertEqual(e.exception.code,"D-SCOPE")
   man["site_ids"].remove("site-c");seal(b,"b1",man);s.assertEqual(m.run_drill(b,"b1",["site-a"])["evidence"]["status"],"passed")
   b.delete("backups/b1/tenant/site-b/site.json")
   with s.assertRaises(m.DrillError) as e:m.run_drill(b,"b1",["site-b"])
   s.assertEqual(e.exception.code,"D-MISSING")
 def test_drill_secret_and_signed_url(s):
  for kw in ({"secret":"raw-secret"},{"signed":True}):
   with tempfile.TemporaryDirectory() as d:
    b=m.LocalBucket(d);write_backup(b,**kw)
    with s.assertRaises(m.DrillError) as e:m.run_drill(b,"b1",["site-a"])
    s.assertEqual(e.exception.code,"D-SECRET")
if __name__=="__main__":unittest.main()
