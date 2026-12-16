"""Offline complement for R2 backup/drill PRs #459/#465 (no network or secrets)."""
import hashlib as H,hmac,json as J,os,pathlib as P,time as T,urllib.parse as U,urllib.request as Q
from datetime import datetime as D,timezone as Z
FORMAT,VERSION,PREFIX="mve.backup",1,"backups/"
SEN=("secret","token","password","passwd","api_key","apikey","private_key","credential","authorization","cookie")
ENV=("R2_ENDPOINT","R2_BUCKET","R2_ACCESS_KEY_ID","R2_SECRET_ACCESS_KEY")
SENS=("secret","token","password","api_key","private_key","authorization","cookie","access_key","bearer ")
REQ=("status","backup_id","restored_sites","files","restored_bytes","checksum_matches","tenant_isolated","restore_ms","rpo_seconds")
class Err(Exception):
 def __init__(s,c):super().__init__(c);s.code=c
StorageError=DrillError=Err
def sha(b):return H.sha256(b).hexdigest()
def canon(o):return J.dumps(o,sort_keys=True,separators=(",",":"),ensure_ascii=False).encode()
def _key(k):
 if not isinstance(k,str) or not k or k[0]=="/" or "\\" in k or ".." in k.split("/"):raise StorageError("S-KEY")
 return k
class LocalBucket:
 def __init__(s,root):s.root=P.Path(root)
 def _p(s,k):return s.root/_key(k)
 def put(s,k,d):
  p=s._p(k);p.parent.mkdir(parents=True,exist_ok=True);t=p.with_name(p.name+".tmp");t.write_bytes(bytes(d));t.replace(p)
 def get(s,k):
  p=s._p(k)
  if not p.is_file():raise StorageError("S-NOTFOUND")
  return p.read_bytes()
 def delete(s,k):
  p=s._p(k)
  if p.is_file():p.unlink();return True
  return False
class R2Bucket:
 def __init__(s,ep,b,ak,sk,region="auto",http=None,now=None):
  u=U.urlparse(ep)
  if u.scheme not in ("http","https") or not u.netloc or u.query or u.fragment or not isinstance(b,str) or not b or "/" in b or "\\" in b:raise StorageError("S-CONFIG")
  s.scheme,s.host,s.base,s.bucket=u.scheme,u.netloc,u.path.rstrip("/"),b;s.ak,s.sk,s.region=ak,sk,region;s.http=http or s._url;s.now=now or (lambda:D.now(Z.utc))
 @classmethod
 def from_env(c,env=None):
  e=os.environ if env is None else env;v=[e.get(n,"") for n in ENV]
  if not all(v):raise StorageError("S-CONFIG")
  return c(*v,region=e.get("R2_REGION") or "auto")
 @staticmethod
 def _url(m,u,h,b):
  try:
   with Q.urlopen(Q.Request(u,data=b if m=="PUT" else None,headers=h,method=m),timeout=15) as r:return r.status,r.read()
  except Exception:raise StorageError("S-HTTP")
 def _req(s,m,k,body=b""):
  path=s.base+"/"+U.quote(s.bucket,safe="-_.~")+"/"+U.quote(_key(k),safe="/-_.~");body=bytes(body);ph=sha(body);dt=s.now().strftime("%Y%m%dT%H%M%SZ");day=dt[:8]
  hs={"host":s.host,"x-amz-content-sha256":ph,"x-amz-date":dt}
  if m=="PUT":hs["content-type"]="application/octet-stream"
  sh=";".join(sorted(hs));ch="".join(x+":"+hs[x]+"\n" for x in sorted(hs));cr="\n".join([m,path,"",ch,sh,ph]);scope="%s/%s/s3/aws4_request"%(day,s.region);sts="\n".join(["AWS4-HMAC-SHA256",dt,scope,sha(cr.encode())]);key=("AWS4"+s.sk).encode()
  for part in (day,s.region,"s3","aws4_request"):key=hmac.new(key,part.encode(),H.sha256).digest()
  h={x:y for x,y in hs.items() if x!="host"};h["Host"]=s.host;h["Authorization"]="AWS4-HMAC-SHA256 Credential=%s/%s, SignedHeaders=%s, Signature=%s"%(s.ak,scope,sh,hmac.new(key,sts.encode(),H.sha256).hexdigest())
  st,resp=s.http(m,s.scheme+"://"+s.host+path,h,body)
  if st>=300:raise StorageError("S-NOTFOUND" if st==404 and m=="GET" else "S-HTTP")
  return resp
 def put(s,k,d):s._req("PUT",k,d)
 def get(s,k):return s._req("GET",k)
 def delete(s,k):s._req("DELETE",k);return True
def _sec(v):
 if isinstance(v,dict):return any(any(x in str(k).lower() for x in SEN) or _sec(y) for k,y in v.items())
 if isinstance(v,list):return any(_sec(x) for x in v)
 return isinstance(v,str) and any(x in v.lower() for x in ("x-amz-signature=","x-amz-credential="))
def _get(b,k):
 try:return b.get(k)
 except Exception:raise DrillError("D-MISSING")
def verify_bucket_backup(b,id):
 base=PREFIX+id+"/"
 try:m=J.loads(_get(b,base+"manifest.json").decode())
 except DrillError:raise
 except Exception:raise DrillError("D-MANIFEST")
 if not isinstance(m,dict) or m.get("format")!=FORMAT or m.get("backup_id")!=id:raise DrillError("D-MANIFEST")
 if m.get("schema_version")!=VERSION:raise DrillError("D-VERSION")
 if m.get("manifest_sha256")!=sha(canon({k:v for k,v in m.items() if k!="manifest_sha256"})):raise DrillError("D-MANIFEST")
 sids,ls=m.get("site_ids") or [],m.get("files") or [];ps=[f.get("path") for f in ls if isinstance(f,dict)]
 if len(ps)!=len(ls) or len(set(ps))!=len(ps):raise DrillError("D-MANIFEST")
 fs={}
 for f in ls:
  p=f.get("path","");parts=p.split("/") if isinstance(p,str) else []
  if ".." in parts or p.startswith("/") or len(parts)<3 or parts[0]!="tenant" or f.get("site_id")!=parts[1] or parts[1] not in sids:raise DrillError("D-SCOPE")
  blob=_get(b,base+p)
  if f.get("sha256")!=sha(blob) or f.get("bytes")!=len(blob):raise DrillError("D-CHECKSUM")
  if p.endswith(".json"):
   try:parsed=J.loads(blob.decode())
   except Exception:raise DrillError("D-MANIFEST")
   if _sec(parsed):raise DrillError("D-SECRET")
  fs[p]=blob
 return m,fs
def run_drill(b,id,sites=None,now=None):
 t0=T.perf_counter();m,fs=verify_bucket_backup(b,id);wanted=sorted(sites) if sites else sorted(m["site_ids"]);restored,used={},0
 for sid in wanted:
  if not isinstance(sid,str) or sid not in m["site_ids"] or "/" in sid or "\\" in sid or ".." in sid:raise DrillError("D-SCOPE")
  pre="tenant/%s/"%sid;sr,mr=fs.get(pre+"site.json"),fs.get(pre+"media.json")
  if sr is None or mr is None:raise DrillError("D-SCOPE")
  site,media=J.loads(sr.decode()),{};mids=J.loads(mr.decode())
  if not isinstance(mids,list):raise DrillError("D-MANIFEST")
  for mid in mids:
   blob=fs.get(pre+"media/"+mid)
   if blob is None:raise DrillError("D-SCOPE")
   media[mid]=blob
  for kind in ("pages","products","categories","orders","order_items","releases"):
   for row in site.get(kind,[]) or []:
    if not isinstance(row,dict) or row.get("site_id")!=sid:raise DrillError("D-SCOPE")
    refs=list(row.get("media_ids") or [])+list((row.get("content_json") or {}).get("media_ids") or [])
    if any(r not in media for r in refs):raise DrillError("D-SCOPE")
  restored[sid]={"site":site,"media":media};used+=len(sr)+len(mr)+sum(len(x) for x in media.values())
 ts=T.time() if now is None else float(now)
 ev={"backup_id":id,"target_sites":wanted,"restored_sites":sorted(restored),"files":len(fs),"restored_bytes":used,"checksum_matches":True,"tenant_isolated":True,"restore_ms":round((T.perf_counter()-t0)*1000,3),"rpo_seconds":max(0,round(ts-float(m.get("created_at",ts)),3)),"status":"passed"}
 return {"restored":restored,"evidence":ev}
def config_status(env=None):
 e=os.environ if env is None else env;present={n:bool(e.get(n)) for n in ENV}
 return {"ready":all(present.values()),"present":present}
def probe_bucket(b,nonce=None):
 nonce=nonce or sha(os.urandom(16))[:16];key=PREFIX+"_preflight/probe-"+nonce;payload=("preflight:"+nonce).encode();out={"write":False,"read":False,"checksum":False,"delete":False}
 try:
  b.put(key,payload);out["write"]=True;got=b.get(key);out["read"]=True;out["checksum"]=sha(got)==sha(payload);b.delete(key);out["delete"]=True
 except Exception as e:out["error_code"]=getattr(e,"code","E-PROBE")
 out["ok"]=all(out[k] for k in ("write","read","checksum","delete"));return out
def upload_backup(b,backup,id=None):
 m=backup["manifest"];id=id or m["backup_id"];base=PREFIX+id+"/";n=0
 for p in sorted(backup["files"]):
  blob=backup["files"][p]
  if not isinstance(blob,(bytes,bytearray)):raise ValueError("E-BACKUP")
  b.put(base+p,bytes(blob));n+=1
 b.put(base+"manifest.json",canon(m));return n+1
def preflight(b,id=None,env=None,nonce=None):
 cfg=config_status(env) if env is not None else None;probe=probe_bucket(b,nonce);backup=None
 if id:
  try:
   m=J.loads(b.get(PREFIX+id+"/manifest.json").decode("utf-8"));ok=isinstance(m,dict) and m.get("format")==FORMAT and m.get("backup_id")==id and m.get("manifest_sha256")==sha(canon({k:v for k,v in m.items() if k!="manifest_sha256"}))
   backup={"found":True,"backup_id":id,"format":m.get("format") if isinstance(m,dict) else None,"manifest_sha256_ok":bool(ok)}
  except Exception as e:backup={"found":False,"backup_id":id,"error_code":getattr(e,"code","E-BACKUP")}
 ready=probe["ok"] and (cfg is None or cfg["ready"]) and (backup is None or (backup["found"] and backup["manifest_sha256_ok"]))
 return {"ready":bool(ready),"config_env":cfg,"probe":probe,"backup":backup}
def validate_evidence(ev):
 if not isinstance(ev,dict):return {"valid":False,"problems":["not_object"]}
 p=["missing:"+k for k in REQ if k not in ev]
 if ev.get("status")!="passed":p.append("status")
 if ev.get("checksum_matches") is not True:p.append("checksum")
 if ev.get("tenant_isolated") is not True:p.append("isolation")
 txt=J.dumps(ev,ensure_ascii=False).lower();p+=["secret_like:"+x.strip() for x in SENS if x in txt]
 return {"valid":not p,"problems":p,"checked_keys":len(REQ)}
