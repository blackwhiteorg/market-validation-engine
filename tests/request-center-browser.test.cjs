const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const ROOT=path.resolve(__dirname,'..');
let chromium=null,sp=null,loadErr='';
try{({chromium}=require('playwright-core'));}catch(e){try{({chromium}=require('playwright'));}catch(e2){loadErr=e2.message;}}
try{const m=require('@sparticuz/chromium');sp=m.default||m;if(typeof sp.executablePath!=='function')sp=null;}catch(e){}
const skip=!chromium?'playwright-core نصب نیست: '+loadErr.slice(0,80):false;

async function seed(app){
 const call=async(method,p,o={})=>{
  const h={};if(o.body!==undefined)h['content-type']='application/json';
  if(o.cookie)h.cookie='mve_session='+o.cookie;if(o.csrf)h['x-csrf-token']=o.csrf;if(o.idem)h['idempotency-key']=o.idem;
  const r=await app.fetch(new Request('http://localhost/api/v1'+p,{method,headers:h,body:o.body===undefined?undefined:JSON.stringify(o.body)}));
  const t=await r.text();return{status:r.status,headers:r.headers,body:t?JSON.parse(t):null};
 };
 const signup=async email=>{
  const r=await call('POST','/auth/signup',{body:{email,password:'passw0rd-123'}});assert.equal(r.status,201);
  const sc=r.headers.getSetCookie();return{cookie:sc.find(x=>x.startsWith('mve_session=')).match(/mve_session=([^;]+)/)[1],csrf:r.headers.get('x-csrf-token')};
 };
 const site=async(u,name,idem)=>{const r=await call('POST','/sites',{cookie:u.cookie,csrf:u.csrf,idem,body:{name,site_type:'corporate'}});assert.equal(r.status,201);return r.body.site;};
 const a=await signup('browser-a@example.test'),b=await signup('browser-b@example.test');
 return{a,b,siteA:await site(a,'سایت مرورگر الف','browser-site-a-01'),siteB:await site(b,'سایت مرورگر ب','browser-site-b-01')};
}
function startServer(app){
 const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8'};
 const server=http.createServer(async(req,res)=>{
  try{
   const u=new URL(req.url,'http://localhost');
   if(u.pathname.startsWith('/api/v1/')){
    const chunks=[];for await(const c of req)chunks.push(c);
    const headers={};for(const [k,v] of Object.entries(req.headers))headers[k]=Array.isArray(v)?v.join(', '):String(v);
    const r=await app.fetch(new Request('http://localhost'+req.url,{method:req.method,headers,body:['GET','HEAD'].includes(req.method)?undefined:Buffer.concat(chunks)}));
    res.statusCode=r.status;
    for(const [k,v] of r.headers){if(k!=='set-cookie')res.setHeader(k,v);}
    const sc=r.headers.getSetCookie();if(sc.length)res.setHeader('set-cookie',sc);
    res.end(Buffer.from(await r.arrayBuffer()));return;
   }
   const file=path.join(ROOT,u.pathname);
   if(!file.startsWith(ROOT)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);res.end('not found');return;}
   res.writeHead(200,{'Content-Type':mime[path.extname(file)]||'application/octet-stream'});res.end(fs.readFileSync(file));
  }catch(e){res.writeHead(500);res.end('server error');}
 });
 return new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve({server,url:'http://localhost:'+server.address().port})));
}
async function openPage(base,email,password,viewport){
 const opts=sp?{executablePath:await sp.executablePath(),args:sp.args,headless:true}:{headless:true,args:['--no-sandbox']};
 const br=await chromium.launch(opts),context=await br.newContext({viewport,locale:'fa-IR'}),page=await context.newPage();
 await page.goto(base+'/website-builder/panel/request-center.html');
 const login=await page.evaluate(async({email,password})=>{
  const r=await fetch('/api/v1/auth/login',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({email,password})});
  return r.status;
 },{email,password});
 assert.equal(login,200,'browser login');
 await page.reload();
 return{br,context,page};
}
test('browser request center: login session, create/list/detail/history, isolation and privacy',{skip},async()=>{
 const {createApp}=await import('../website-builder/src/api.mjs');
 const app=createApp(),seeded=await seed(app),srv=await startServer(app);
 const privateText='متن آزمایشی غیرواقعی برای تغییر عنوان صفحه اصلی';
 const noOverflow=page=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth&&document.body.scrollWidth<=window.innerWidth);
 let brA=null,brB=null;
 try{
  const a=await openPage(srv.url,'browser-a@example.test','passw0rd-123',{width:360,height:740});brA=a.br;
  const {page}=a;
  await page.waitForSelector('#site');
  assert.match(await page.locator('#site').textContent(),/سایت مرورگر الف/);
  assert.doesNotMatch(await page.locator('#site').textContent(),/سایت مرورگر ب/);
  assert.match(await page.locator('#app').textContent(),/درخواستی ثبت نشده است/);
  assert.equal(await noOverflow(page),true);
  await page.click('[data-act="new"]');
  await page.fill('#text',privateText);
  await page.click('[data-type="content"]');
  await page.click('[data-act="submit"]');
  await page.waitForSelector('[data-act="correct"]');
  const detail=await page.locator('#app').textContent();
  assert.match(detail,/تغییر محتوا/);assert.match(detail,/ثبت شد/);assert.match(detail,/تاریخچه وضعیت/);assert.match(detail,/درخواست ثبت شد/);
  assert.ok(detail.includes(privateText));
  const historyText=await page.locator('.card.pad').last().textContent();
  assert.ok(!historyText.includes(privateText),'event history must not expose private request text');
  assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
  assert.equal(await noOverflow(page),true);
  const listed=await page.evaluate(async sid=>{const r=await fetch('/api/v1/sites/'+sid+'/tasks');return r.json();},seeded.siteA.id);
  const id=listed.data[0].id;
  await app.taskService.recordEvent(seeded.siteA.id,id,{status:'claimed',payload:{request_text:privateText,code:'claimed'}});
  await page.reload();
  await page.waitForSelector('[data-open]');
  const listText=await page.locator('#app').textContent();
  assert.match(listText,/تغییر محتوا/);assert.match(listText,/در حال ساخت/);assert.ok(!listText.includes(privateText));
  await page.click('[data-open]');
  await page.waitForSelector('[data-act="correct"]');
  const updated=await page.locator('#app').textContent();
  assert.match(updated,/در حال ساخت/);assert.ok(!await page.locator('.card.pad').last().textContent().then(t=>t.includes(privateText)));
  assert.equal(await noOverflow(page),true);
  const b=await openPage(srv.url,'browser-b@example.test','passw0rd-123',{width:1280,height:900});brB=b.br;
  await b.page.waitForSelector('#site');
  const bText=await b.page.locator('#app').textContent();
  assert.match(bText,/سایت مرورگر ب/);assert.doesNotMatch(bText,/سایت مرورگر الف/);assert.ok(!bText.includes(privateText));
  const probe=await b.page.evaluate(async({sid,text})=>{
   const csrf=decodeURIComponent((document.cookie.match(/(?:^|;\s*)mve_csrf=([^;]+)/)||[])[1]||'');
   const g=await fetch('/api/v1/sites/'+sid+'/tasks');const gb=await g.text();
   const p=await fetch('/api/v1/sites/'+sid+'/requests',{method:'POST',credentials:'include',headers:{'content-type':'application/json','x-csrf-token':csrf,'idempotency-key':'browser-b-key-01'},body:JSON.stringify({request_text:text,task_type:'content',language:'fa'})});
   return{getStatus:g.status,getBody:gb,postStatus:p.status,postBody:await p.text()};
  },{sid:seeded.siteA.id,text:'متن غیرواقعی تلاش کاربر دوم برای سایت دیگر'});
  assert.equal(probe.getStatus,404);assert.equal(probe.postStatus,404);
  assert.ok(!probe.getBody.includes(privateText)&&!probe.postBody.includes(privateText)&&!probe.postBody.includes(seeded.siteA.name));
  const stored=await app.fetch(new Request('http://localhost/api/v1/sites/'+seeded.siteA.id+'/tasks',{headers:{cookie:'mve_session='+seeded.a.cookie}}));
  assert.equal(stored.status,200);assert.equal((await stored.json()).data.length,1);
 }finally{
  for(const br of [brA,brB])if(br)await br.close().catch(()=>{});
  if(srv&&srv.server)await new Promise(r=>srv.server.close(r));
 }
});
