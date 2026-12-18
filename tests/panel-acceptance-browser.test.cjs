const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const ROOT=path.resolve(__dirname,'..');
let chromium=null,sp=null,loadErr='';
try{({chromium}=require('playwright-core'));}catch(e){try{({chromium}=require('playwright'));}catch(e2){loadErr=e2.message;}}
try{const m=require('@sparticuz/chromium');sp=m.default||m;if(typeof sp.executablePath!=='function')sp=null;}catch(e){}
const skip=!chromium?'playwright-core نصب نیست: '+loadErr.slice(0,80):false;
const LONG_FA='گ'.repeat(72),LONG_EN='S'.repeat(72),LONG_TEXT='https://example.test/'+'x'.repeat(320);
const VPS=[{width:360,height:740},{width:1024,height:768}];
const JARGON=/\b(GitHub|Issue|Agent|Bot|PR|Branch|Repository|Workflow|Supabase|API|JSON|HTTP|CSRF|Token|UUID|localhost|undefined|null|NaN|queued|waiting|claimed|in_progress|in-progress|awaiting_review|ready-for-preview|needs-customer|no-agent-available|usage-limit|unverified|published|draft|active|archived|corporate|catalog|shop|site_change|publish_request|preview_ready|needs_review|approved|superseded|delivery|task|slug|payload)\b/i;
const FAKE=/(سایت نمونه|فروشگاه نمونه|داده(?:ٔ|‌)? آزمایشی|محتوای نمونه|Lorem ipsum|لورم ایپسوم|\bdemo\b|\bsample\b|\bmock\b)/i;
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};

function startMockApi(){
 const state={
  sites:[
   {id:'site-a',name:'فروشگاه گل‌های بهار',site_type:'shop',status:'active',public_slug:'golha',updated_at:'2026-12-15T10:00:00Z'},
   {id:'site-b',name:LONG_FA,site_type:'corporate',status:'draft',updated_at:'2026-12-14T10:00:00Z'},
   {id:'site-u',name:LONG_EN,site_type:'catalog',status:'draft',updated_at:'2026-12-13T10:00:00Z'}
  ],
  tasks:[{id:'task-1',site_id:'site-b',task_type:'content',status:'claimed',request_text:'عنوان صفحه اصلی را عوض کن',created_at:'2026-12-16T10:00:00Z'}],
  events:new Map([['task-1',[{event_type:'task.created',payload_redacted:{}},{event_type:'task.status_changed',payload_redacted:{to_status:'claimed'}}]]]),
  settings:new Map(),calls:[],seq:0
 };
 const send=(res,s,d)=>{res.writeHead(s,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(d));};
 const server=http.createServer(async(req,res)=>{
  try{
   const u=new URL(req.url,'http://localhost'),chunks=[];
   for await(const c of req)chunks.push(c);
   const raw=Buffer.concat(chunks).toString('utf8'),body=raw?JSON.parse(raw):null;
   if(u.pathname.startsWith('/functions/v1/website-builder-api/'))state.calls.push(req.method+' '+u.pathname);
   let m;
   if(u.pathname==='/functions/v1/website-builder-api/sites'){
    if(req.method==='GET')return send(res,200,{data:state.sites,page:{page:1,total_pages:1,has_more:false}});
    if(req.method==='POST'){const site={id:'site-new-'+(++state.seq),name:body.name,site_type:body.site_type,status:'draft',updated_at:'2026-12-17T10:00:00Z'};state.sites.push(site);return send(res,201,{site});}
   }
   if(u.pathname==='/functions/v1/website-builder-api/auth/logout'&&req.method==='POST'){res.writeHead(204);return res.end();}
   if((m=/^\/api\/v1\/sites\/([^/]+)$/.exec(u.pathname))&&req.method==='GET'){const s=state.sites.find(x=>x.id===m[1]);return s?send(res,200,{site:s}):send(res,404,{error:{code:'not_found'}});}
   if(m=/^\/api\/v1\/sites\/([^/]+)\/settings$/.exec(u.pathname)){
    const s=state.sites.find(x=>x.id===m[1]);if(!s)return send(res,404,{error:{code:'not_found'}});
    let cur=state.settings.get(s.id);
    if(req.method==='GET'){if(!cur){cur={settings_json:{template_id:s.site_type+'-v1'},version:1};state.settings.set(s.id,cur);}return send(res,200,{settings:cur});}
    if(req.method==='PUT'){const next={settings_json:body.settings_json,version:(cur?.version||1)+1};state.settings.set(s.id,next);return send(res,200,{settings:next});}
   }
   if((m=/^\/api\/v1\/sites\/([^/]+)\/pages$/.exec(u.pathname))&&req.method==='GET')return send(res,200,{data:[{id:'p1',slug:'home',title:'صفحه اصلی',status:'published',order:1},{id:'p2',slug:'about',title:'درباره ما',status:'draft',order:2}]});
   if((m=/^\/api\/v1\/sites\/([^/]+)\/tasks$/.exec(u.pathname))&&req.method==='GET')return send(res,200,{data:state.tasks.filter(t=>t.site_id===m[1])});
   if((m=/^\/api\/v1\/sites\/([^/]+)\/tasks\/([^/]+)$/.exec(u.pathname))&&req.method==='GET'){const t=state.tasks.find(x=>x.site_id===m[1]&&x.id===m[2]);return t?send(res,200,{task:t}):send(res,404,{error:{code:'not_found'}});}
   if((m=/^\/api\/v1\/sites\/([^/]+)\/tasks\/([^/]+)\/events$/.exec(u.pathname))&&req.method==='GET')return send(res,200,{data:state.events.get(m[2])||[]});
   if((m=/^\/api\/v1\/sites\/([^/]+)\/requests$/.exec(u.pathname))&&req.method==='POST'){
    const t={id:'task-new-'+(++state.seq),site_id:m[1],task_type:body.task_type||'site_change',status:'queued',request_text:body.request_text,created_at:'2026-12-17T10:00:00Z'};
    state.tasks.push(t);state.events.set(t.id,[{event_type:'task.created',payload_redacted:{}},{event_type:'task.status_changed',payload_redacted:{to_status:'queued'}}]);
    return send(res,201,{task:t});
   }
   if((m=/^\/api\/v1\/sites\/([^/]+)\/previews\/([^/]+)$/.exec(u.pathname))&&req.method==='GET')return send(res,200,{preview:{release_id:m[2],version_no:3,status:'preview_ready'}});
   if((m=/^\/api\/v1\/sites\/([^/]+)\/previews\/([^/]+)\/token$/.exec(u.pathname))&&req.method==='POST')return send(res,201,{preview:{release_id:m[2],version_no:3,status:'preview_ready',preview_url:'https://sites.chabooksaz.ir/p/'+('a'.repeat(64)),expires_at:'2026-12-19T10:00:00Z',noindex:true}});
   if(u.pathname.startsWith('/functions/v1/website-builder-api/'))return send(res,404,{error:{code:'not_found'}});
   const file=path.join(ROOT,u.pathname);
   if(!file.startsWith(ROOT+path.sep)||!fs.existsSync(file)||!fs.statSync(file).isFile()){res.writeHead(404);return res.end('not found');}
   res.writeHead(200,{'Content-Type':MIME[path.extname(file)]||'application/octet-stream'});res.end(fs.readFileSync(file));
  }catch(e){res.writeHead(500);res.end('server error');}
 });
 return new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve({server,url:'http://127.0.0.1:'+server.address().port,state})));
}
async function assertPanel(page,label,width,errors){
 const meta=await page.locator('meta[name="viewport"]').getAttribute('content');
 assert.match(meta||'',/width=device-width/,label+': viewport meta');
 const r=await page.evaluate(()=>{
  const vw=window.innerWidth,bad=[];
  for(const el of document.querySelectorAll('body *')){
   const b=el.getBoundingClientRect(),cs=getComputedStyle(el);
   if(b.width>0&&b.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'&&(b.left<-1||b.right>vw+1))bad.push(el.tagName.toLowerCase()+'.'+String(el.className||'').slice(0,30)+' ['+Math.round(b.left)+','+Math.round(b.right)+']');
  }
  return{vw,sw:document.documentElement.scrollWidth,bw:document.body.scrollWidth,bad:bad.slice(0,5),text:document.body.innerText};
 });
 assert.equal(r.vw,width,label+': viewport width');
 assert.ok(r.sw<=r.vw&&r.bw<=r.vw,`${label}: horizontal overflow ${r.sw}/${r.bw} > ${r.vw} (${r.bad.join(' | ')})`);
 const j=JARGON.exec(r.text);assert.equal(j,null,`${label}: technical word "${j&&j[0]}"`);
 const f=FAKE.exec(r.text);assert.equal(f,null,`${label}: fake data "${f&&f[0]}"`);
 assert.ok(r.text.trim().length>0,label+': visible text');
 assert.deepEqual(errors,[],label+': page errors');
 return r.text;
}
test('panel browser acceptance with local mock API at 360 and 1024',{skip},async()=>{
 for(const vp of VPS){
  const srv=await startMockApi();
  const opts=sp?{executablePath:await sp.executablePath(),args:sp.args,headless:true}:{headless:true,args:['--no-sandbox']};
  const br=await chromium.launch(opts),errors=[],httpErrors=[];
  try{
   const page=await(await br.newContext({viewport:vp,locale:'fa-IR'})).newPage();
   page.on('pageerror',e=>errors.push(e.message));
   page.on('response',r=>{if(r.status()>=400&&!r.url().endsWith('/favicon.ico')&&!r.url().includes('/sites/bad%20id!'))httpErrors.push(r.status()+' '+r.url());});
   const base=srv.url+'/website-builder/panel/',check=label=>assertPanel(page,label+'@'+vp.width,vp.width,errors);
   // داشبورد
   await page.goto(base+'dashboard.html');await page.waitForSelector('#list-wrap:not(.hide)');
   let text=await check('dashboard');
   for(const s of srv.state.sites)assert.ok(text.includes(s.name),'dashboard shows '+s.id);
   assert.equal(await page.locator('.site').count(),srv.state.sites.length);
   assert.equal(await page.locator('a[href="./site-workspace.html?id=site-b"]').count(),1);
   // ساخت سایت (onboarding)
   await page.goto(base+'onboarding.html');await page.waitForSelector('#name');
   await check('onboarding-step1');
   await page.click('#n1');await page.waitForSelector('#ne');
   assert.match(await page.locator('#ne').innerText(),/نام سایت لازم است/);
   await check('onboarding-validation');
   const longNew='ن'.repeat(72);
   await page.fill('#name',longNew);await page.click('[data-type="shop"]');await page.click('#n1');await page.waitForSelector('#b2');
   await check('onboarding-step2');
   assert.ok((await page.locator('#app').innerText()).includes(longNew));
   await page.click('#go');await page.waitForSelector('#again');
   await check('onboarding-step3');
   const created=srv.state.sites.at(-1);
   assert.equal(created.name,longNew);
   assert.equal(await page.locator('#app a.primary').getAttribute('href'),'./site-workspace.html?id='+created.id);
   // ساخت سایت (wizard + ذخیره قالب)
   await page.goto(base+'site-creation-wizard.html');await page.waitForSelector('#name');
   await check('wizard-step1');
   await page.fill('#name',LONG_EN);await page.click('[data-type="corporate"]');await page.click('#n1');await page.waitForSelector('#b2');
   await check('wizard-step2');
   await page.click('#go');await page.waitForSelector('#again');
   await page.waitForFunction(()=>document.body.innerText.includes('در تنظیمات سایت ذخیره شد'));
   await check('wizard-step3');
   assert.ok(srv.state.calls.some(c=>c.startsWith('PUT /functions/v1/website-builder-api/sites/site-new-')),'settings saved via mock API');
   // فضای سایت و لینک درخواست با شناسه
   await page.goto(base+'site-workspace.html?id=site-b');await page.waitForSelector('h1.nm');
   text=await check('workspace');
   assert.ok(text.includes(LONG_FA));
   const reqLink=page.locator('a.btn.primary',{hasText:'ثبت درخواست تغییر'});
   assert.equal(await reqLink.getAttribute('href'),'./request-center.html?id=site-b');
   await reqLink.click();await page.waitForURL(/request-center\.html\?id=site-b$/);await page.waitForSelector('#site');
   assert.equal(await page.locator('#site').inputValue(),'site-b');
   await check('request-center-from-workspace');
   assert.ok(srv.state.calls.includes('GET /functions/v1/website-builder-api/sites/site-b/tasks'));
   // مرکز درخواست: انتخاب از ?id=، نام بلند، ثبت درخواست با متن بلند
   await page.goto(base+'request-center.html?id=site-a');await page.waitForSelector('#site');
   assert.equal(await page.locator('#site').inputValue(),'site-a');
   await check('request-center-id-a');
   await page.goto(base+'request-center.html?id=site-u');await page.waitForSelector('#site');
   assert.equal(await page.locator('#site').inputValue(),'site-u');
   await check('request-center-long-ascii-site');
   await page.selectOption('#site','site-b');await page.waitForTimeout(150);
   await page.click('[data-act="new"]');await page.fill('#text',LONG_TEXT);await page.click('[data-act="submit"]');
   await page.waitForSelector('[data-act="correct"]');
   text=await check('request-center-detail');
   assert.ok(text.includes(LONG_TEXT));
   assert.match(text,/درخواست ثبت شد/);
   assert.ok(srv.state.calls.includes('POST /functions/v1/website-builder-api/sites/site-b/requests'));
   // فضای سایت: پیش‌نمایش آماده
   await page.goto(base+'site-workspace.html?id=site-b&release=r1');await page.waitForSelector('#preview-btn');
   await page.click('#preview-btn');await page.waitForSelector('a[href*="/p/"]');
   await check('workspace-preview');
   // خطای فارسی برای شناسه نامعتبر
   await page.goto(base+'site-workspace.html?id=bad%20id!');await page.waitForSelector('#error-view');
   assert.match(await page.locator('#error-view').innerText(),/این سایت پیدا نشد/);
   await check('workspace-invalid-id');
   assert.deepEqual(httpErrors,[],'HTTP errors in panel@'+vp.width);
  }finally{
   await br.close().catch(()=>{});
   await new Promise(r=>srv.server.close(r));
  }
 }
});
