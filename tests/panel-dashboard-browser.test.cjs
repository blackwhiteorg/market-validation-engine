const test=require('node:test');
const assert=require('node:assert/strict');
const http=require('node:http'),fs=require('node:fs'),path=require('node:path');
const ROOT=path.resolve(__dirname,'..');
const HTML=path.join(ROOT,'website-builder/panel/dashboard.html');
const JS=path.join(ROOT,'website-builder/panel/dashboard.js');
let chromium=null,sp=null,loadErr='';
try{({chromium}=require('playwright-core'));}catch(e){try{({chromium}=require('playwright'));}catch(e2){loadErr=e2.message;}}
try{const m=require('@sparticuz/chromium');sp=m.default||m;if(typeof sp.executablePath!=='function')sp=null;}catch(e){}
const skip=!fs.existsSync(HTML)||!fs.existsSync(JS)?'dashboard.html/js تا ادغام PR #427 در main نیست':(!chromium?'playwright-core نصب نیست: '+loadErr.slice(0,80):false);

function data(){
 return{
  userA:Array.from({length:25},(_,i)=>({id:'a'+(i+1),name:'سایت الف '+(i+1),site_type:['corporate','catalog','shop'][i%3],status:['draft','active','archived'][i%3],updated_at:'2026-12-15T10:00:00Z'})),
  userB:[{id:'b1',name:'سایت ب یک',site_type:'shop',status:'active',updated_at:'2026-12-14T10:00:00Z'},{id:'b2',name:'سایت ب دو',site_type:'corporate',status:'draft',updated_at:'2026-12-13T10:00:00Z'}],
  userLong:[{id:'l1',name:'سایت '+'ب'.repeat(70),site_type:'corporate',status:'active',updated_at:'2026-12-14T10:00:00Z'}],
  userEmpty:[]
 };
}
function startServer(){
 const users=data(),log=[];let delay=0;
 const server=http.createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost'),ck=req.headers.cookie||'',sess=(/mve_session=([^;]+)/.exec(ck)||[])[1]||'';
  if(['/dashboard.html','/dashboard.js','/index.html'].includes(u.pathname)){
   const js=u.pathname.endsWith('.js'),f=u.pathname==='/index.html'?null:path.join(ROOT,'website-builder/panel',path.basename(u.pathname));
   res.writeHead(200,{'Content-Type':js?'text/javascript; charset=utf-8':'text/html; charset=utf-8'});
   res.end(f?fs.readFileSync(f):'<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8"><title>ورود</title></html>');return;
  }
  if(u.pathname==='/functions/v1/website-builder-api/auth/logout'&&req.method==='POST'){
   let body='';req.on('data',c=>body+=c);req.on('end',()=>{
    log.push({method:'POST',url:u.pathname,headers:{...req.headers},body});
    if(sess&&req.headers['x-csrf-token']==='csrf-token'){res.writeHead(204);res.end();}
    else{res.writeHead(403,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{code:'forbidden'}}));}
   });return;
  }
  if(u.pathname==='/functions/v1/website-builder-api/sites'&&req.method==='GET'){
   log.push({method:'GET',url:u.pathname+u.search,headers:{...req.headers}});
   const send=()=>{
    if(sess==='net'){req.socket.destroy();return;}
    if(!users[sess]){res.writeHead(401,{'Content-Type':'application/json'});res.end(JSON.stringify({error:{code:'unauthenticated'}}));return;}
    const page=Math.max(1,parseInt(u.searchParams.get('page')||'1',10)),per=parseInt(u.searchParams.get('per_page')||'12',10)||12,all=users[sess],total=Math.ceil(all.length/per);
    res.writeHead(200,{'Content-Type':'application/json'});
    res.end(JSON.stringify({data:all.slice((page-1)*per,page*per),page:{page,total_pages:total,has_more:page<total}}));
   };
   if(delay){const d=delay;delay=0;setTimeout(send,d);}else send();return;
  }
  res.writeHead(404);res.end('not found');
 });
 return new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve({server,url:'http://127.0.0.1:'+server.address().port,log,delay:ms=>{delay=ms;}})));
}
const ck=(name,value)=>({name,value,url:'http://127.0.0.1'}),left=new Set();
async function makePage(server,vp,cookies=[]){
 const opts=sp?{executablePath:await sp.executablePath(),args:sp.args,headless:true}:{headless:true,args:['--no-sandbox']};
 const br=await chromium.launch(opts);
 const context=await br.newContext({viewport:vp,locale:'fa-IR'});
 left.add(context);
 const close=context.close.bind(context);
 context.close=async()=>{try{await close();}finally{left.delete(context);await br.close();}};
 if(cookies.length)await context.addCookies(cookies.map(c=>({name:c.name,value:c.value,url:server.url})));
 const page=await context.newPage();
 return{context,page};
}
const noOverflow=page=>page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth&&document.body.scrollWidth<=window.innerWidth);
const visible=loc=>loc.waitFor({state:'visible'});

let server;
test.before(async()=>{if(!skip)server=await startServer();});
test.after(async()=>{for(const c of [...left])await c.close().catch(()=>{});if(server)await new Promise(r=>server.server.close(r));});

test('loading, paginated list, mobile layout and logout CSRF',{skip},async()=>{
 const {context,page}=await makePage(server,{width:360,height:740},[ck('mve_session','userA'),ck('mve_csrf','csrf-token')]);
 server.delay(250);
 await page.goto(server.url+'/dashboard.html');
 await visible(page.locator('#loading'));
 assert.equal(await page.getAttribute('#loading','aria-busy'),'true');
 assert.equal(await page.locator('#logout').isHidden(),true);
 await visible(page.locator('#list-wrap'));
 assert.equal(await page.locator('.site').count(),12);
 assert.equal(await page.locator('#pageinfo').textContent(),'صفحه 1 از 3');
 const firstText=await page.locator('#list').textContent();
 assert.match(firstText,/سایت الف 1/);assert.match(firstText,/سایت شرکتی/);assert.match(firstText,/پیش‌نویس/);
 assert.doesNotMatch(firstText,/corporate|catalog|shop|draft|active|archived|GitHub|Issue|Agent/i);
 assert.equal(await noOverflow(page),true);
 assert.equal(await page.evaluate(()=>localStorage.length+sessionStorage.length),0);
 assert.equal(await page.locator('#loading').isHidden(),true);
 assert.equal(await page.locator('#logout').isVisible(),true);
 await page.click('#next');
 await page.waitForFunction(()=>document.querySelector('#pageinfo')?.textContent==='صفحه 2 از 3');
 assert.equal(await page.locator('.site').count(),12);
 assert.match(await page.locator('#list').textContent(),/سایت الف 13/);
 await page.click('#next');
 await page.waitForFunction(()=>document.querySelector('#pageinfo')?.textContent==='صفحه 3 از 3');
 assert.equal(await page.locator('.site').count(),1);
 assert.equal(await page.locator('#next').isDisabled(),true);
 assert.equal(await page.locator('#prev').isDisabled(),false);
 await page.click('#prev');
 await page.waitForFunction(()=>document.querySelector('#pageinfo')?.textContent==='صفحه 2 از 3');
 const gets=server.log.filter(x=>x.method==='GET');
 assert.deepEqual(gets.slice(0,4).map(x=>x.url),['/functions/v1/website-builder-api/sites?page=1&per_page=12','/functions/v1/website-builder-api/sites?page=2&per_page=12','/functions/v1/website-builder-api/sites?page=3&per_page=12','/functions/v1/website-builder-api/sites?page=2&per_page=12']);
 await page.click('#logout');
 await page.waitForURL('**/index.html');
 const out=server.log.filter(x=>x.method==='POST').pop();
 assert.equal(out.url,'/functions/v1/website-builder-api/auth/logout');
 assert.equal(out.headers['x-csrf-token'],'csrf-token');
 assert.equal(out.body,'{}');
 assert.match(out.headers.cookie||'',/mve_session=userA/);
 await context.close();
});

test('two users own isolation, empty, 401 and network states at 360px and desktop',{skip},async()=>{
 const a=await makePage(server,{width:360,height:740},[ck('mve_session','userA')]);
 await a.page.goto(server.url+'/dashboard.html');
 await visible(a.page.locator('#list-wrap'));
 assert.equal(await a.page.locator('.site').count(),12);
 assert.match(await a.page.locator('#list').textContent(),/سایت الف/);
 assert.doesNotMatch(await a.page.locator('#list').textContent(),/سایت ب/);
 assert.equal(await noOverflow(a.page),true);
 await a.context.close();
 const b=await makePage(server,{width:1280,height:900},[ck('mve_session','userB')]);
 await b.page.goto(server.url+'/dashboard.html');
 await visible(b.page.locator('#list-wrap'));
 assert.equal(await b.page.locator('.site').count(),2);
 assert.match(await b.page.locator('#list').textContent(),/سایت ب یک/);
 assert.doesNotMatch(await b.page.locator('#list').textContent(),/سایت الف/);
 assert.equal(await noOverflow(b.page),true);
 await b.context.close();

 const empty=await makePage(server,{width:360,height:740},[ck('mve_session','userEmpty')]);
 await empty.page.goto(server.url+'/dashboard.html');
 await visible(empty.page.locator('#empty'));
 assert.match(await empty.page.locator('#empty').textContent(),/هنوز سایتی نساخته‌اید/);
 assert.equal(await empty.page.locator('.site').count(),0);
 assert.equal(await empty.page.locator('#list-wrap').isHidden(),true);
 assert.equal(await empty.page.locator('#logout').isHidden(),true);
 assert.equal(await noOverflow(empty.page),true);
 await empty.context.close();

 const anon=await makePage(server,{width:360,height:740});
 await anon.page.goto(server.url+'/dashboard.html');
 await visible(anon.page.locator('#cd'));
 assert.equal(await anon.page.locator('#cd-msg').textContent(),'برای دیدن سایت‌ها وارد حساب خود شوید.');
 assert.equal(await anon.page.locator('#logout').isHidden(),true);
 assert.equal(await noOverflow(anon.page),true);
 await anon.context.addCookies([{name:'mve_session',value:'userB',url:server.url}]);
 await anon.page.click('#cd-retry');
 await visible(anon.page.locator('#list-wrap'));
 assert.equal(await anon.page.locator('#logout').isVisible(),true);
 assert.equal(await anon.page.locator('.site').count(),2);
 assert.doesNotMatch(await anon.page.locator('#list').textContent(),/سایت الف/);
 await anon.context.close();

 const net=await makePage(server,{width:360,height:740},[ck('mve_session','net')]);
 await net.page.goto(server.url+'/dashboard.html');
 await visible(net.page.locator('#cd'));
 assert.equal(await net.page.locator('#cd-msg').textContent(),'ارتباط برقرار نشد. اتصال خود را بررسی کنید.');
 assert.equal(await net.page.locator('#cd-retry').isVisible(),true);
 await net.context.addCookies([{name:'mve_session',value:'userB',url:server.url}]);
 await net.page.click('#cd-retry');
 await visible(net.page.locator('#list-wrap'));
 assert.equal(await net.page.locator('.site').count(),2);
 await net.context.close();
});

test('long valid site name does not cause horizontal overflow at 360px',{skip},async()=>{
 const {context,page}=await makePage(server,{width:360,height:740},[ck('mve_session','userLong')]);
 await page.goto(server.url+'/dashboard.html');
 await visible(page.locator('#list-wrap'));
 assert.equal(await page.locator('.site').count(),1);
 assert.equal(await noOverflow(page),true);
 await context.close();
});
