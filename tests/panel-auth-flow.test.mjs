import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const ROOT=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const APP=path.join(ROOT,'website-builder/panel/app.js');
const skip=!fs.existsSync(APP)&&'website-builder/panel/app.js تا ادغام PR #393 در main نیست';
const sleep=async()=>{for(let i=0;i<6;i++)await new Promise(r=>setImmediate(r));};

class El{
 constructor(id=''){this.id=id;this.value='';this._text='';this.className='';this.disabled=false;this.required=false;this.children=[];this.attrs={};this.ls={};this.cls=new Set();this.errs=[];}
 get textContent(){return (this._text+' '+this.children.map(c=>c.textContent).join(' ')).trim();}
 set textContent(v){this._text=String(v??'');if(v==='')this.children=[];}
 get classList(){const c=this.cls;return{add:x=>c.add(x),remove:x=>c.delete(x),contains:x=>c.has(x),toggle:(x,on)=>{const y=on===undefined?!c.has(x):!!on;y?c.add(x):c.delete(x);return y;}};}
 setAttribute(k,v){this.attrs[k]=String(v);}
 addEventListener(t,fn){(this.ls[t]??=[]).push(fn);}
 fire(t,d={}){const ev={preventDefault(){},...d};for(const fn of this.ls[t]||[])fn(ev);}
 appendChild(ch){this.children.push(ch);return ch;}
 querySelectorAll(s){return s==='.err'?this.errs:[];}
 querySelector(s){const m=/data-for="([^"]+)"/.exec(s);return m?this.errs.find(e=>e.attrs['data-for']===m[1])||null:null;}
 reset(){for(const e of this.errs)e.textContent='';}
}
const IDS=['v-landing','v-auth','v-onboard','v-sites','v-loading','v-boot','logout','tab-signup','tab-login','name-wrap','a-email','a-pass','a-name','a-submit','a-back','auth-msg','f-auth','o-msg','f-onboard','o-desc','o-name','o-type','o-submit','o-cancel','go-onboard','go-signup','go-login','s-msg','s-list','s-retry','b-msg','b-retry'];
function makeEnv(handler){
 const els={};for(const id of IDS)els[id]=new El(id);
 for(const field of ['email','password']){const e=new El('err-'+field);e.setAttribute('data-for',field);els['f-auth'].errs.push(e);}
 for(const field of ['description','site_type','name']){const e=new El('err-'+field);e.setAttribute('data-for',field);els['f-onboard'].errs.push(e);}
 els['o-type'].value='corporate';
 const calls=[];
 const fetch=async(url,opts={})=>{const method=opts.method||'GET',headers={...(opts.headers||{})},body=opts.body?JSON.parse(opts.body):null;calls.push({url,method,headers,body,credentials:opts.credentials});const r=await handler(method,url,body);if(r instanceof Error)throw r;return{status:r.status,ok:r.status>=200&&r.status<300,text:async()=>r.body==null?'':JSON.stringify(r.body)};};
 const document={getElementById:id=>els[id]||null,createElement:tag=>new El(tag),cookie:'mve_csrf=csrf%2Dtoken'};
 const window={MVE_API_BASE:'/api/v1'};
 const crypto={randomUUID:()=>'11111111-1111-4111-8111-111111111111'};
 vm.runInNewContext(fs.readFileSync(APP,'utf8'),{window,document,fetch,crypto,console,setTimeout,clearTimeout},{filename:'app.js'});
 return {els,calls};
}
const ok=(status,body)=>({status,body});

test('boot session, signup contract and CSRF',{skip},async()=>{
 const {els,calls}=makeEnv((m,url)=>{
  if(url==='/api/v1/auth/session'&&m==='GET')return ok(200,{authenticated:false});
  if(url==='/api/v1/auth/signup'&&m==='POST')return ok(201,{user:{id:'u1',email:'user@example.test'}});
  throw new Error('unexpected '+m+' '+url);
 });
 await sleep();
 assert.deepEqual(calls.map(c=>c.method+' '+c.url),['GET /api/v1/auth/session']);
 assert.equal(els['v-landing'].cls.has('hide'),false);
 assert.equal(els['logout'].cls.has('hide'),true);
 els['go-signup'].fire('click');
 assert.equal(els['v-auth'].cls.has('hide'),false);
 els['a-email'].value='user@example.test';els['a-pass'].value='longpassword123';els['a-name'].value='نام نمونه';
 els['f-auth'].fire('submit');await sleep();
 const signup=calls.find(c=>c.url==='/api/v1/auth/signup');
 assert.equal(signup.credentials,'same-origin');
 assert.equal(signup.headers['X-CSRF-Token'],'csrf-token');
 assert.equal(signup.headers['Content-Type'],'application/json; charset=utf-8');
 assert.deepEqual(signup.body,{email:'user@example.test',password:'longpassword123',display_name:'نام نمونه'});
 assert.equal(els['a-pass'].value,'');
 assert.match(els['auth-msg'].textContent,/حساب ساخته شد/);
 assert.match(els['a-submit'].textContent,/ورود/);
 assert.equal(els['v-auth'].cls.has('hide'),false);
});

test('login, authenticated session sites rendering and logout',{skip},async()=>{
 const {els,calls}=makeEnv((m,url)=>{
  if(url==='/api/v1/auth/session'&&m==='GET')return ok(200,{authenticated:false});
  if(url==='/api/v1/auth/login'&&m==='POST')return ok(200,{user:{id:'u1',email:'user@example.test'}});
  if(url==='/api/v1/sites'&&m==='GET')return ok(200,{data:[{id:'s1',name:'فروشگاه نمونه',site_type:'shop',status:'draft'}],page:{has_more:false}});
  if(url==='/api/v1/auth/logout'&&m==='POST')return ok(204,null);
  throw new Error('unexpected '+m+' '+url);
 });
 await sleep();els['go-login'].fire('click');
 els['a-email'].value='user@example.test';els['a-pass'].value='secret-pass';
 els['f-auth'].fire('submit');await sleep();
 const login=calls.find(c=>c.url==='/api/v1/auth/login');
 assert.equal(login.credentials,'same-origin');
 assert.equal(login.headers['X-CSRF-Token'],'csrf-token');
 assert.deepEqual(login.body,{email:'user@example.test',password:'secret-pass'});
 assert.equal(els['a-pass'].value,'');
 assert.equal(els['v-sites'].cls.has('hide'),false);
 assert.equal(els['logout'].cls.has('hide'),false);
 const listText=els['s-list'].textContent;
 assert.match(listText,/فروشگاه نمونه/);assert.match(listText,/فروشگاه ساده/);assert.match(listText,/پیش‌نویس/);
 assert.doesNotMatch(listText,/shop|draft|GitHub|Issue|Agent|Bot/i);
 els['logout'].fire('click');await sleep();
 const logout=calls.find(c=>c.url==='/api/v1/auth/logout');
 assert.equal(logout.headers['X-CSRF-Token'],'csrf-token');
 assert.deepEqual(logout.body,{});
 assert.equal(els['v-landing'].cls.has('hide'),false);
 assert.equal(els['logout'].cls.has('hide'),true);
});

test('401, 422, 429 and network errors map to Persian messages with retry',{skip},async()=>{
 let sitesMode='401',signupMode='422',onboardMode='network';
 const {els,calls}=makeEnv((m,url)=>{
  if(url==='/api/v1/auth/session'&&m==='GET')return ok(200,{authenticated:false});
  if(url==='/api/v1/auth/signup'&&m==='POST')return signupMode==='422'?ok(422,{error:{code:'validation_failed',fields:{email:'ایمیل نامعتبر است.'}}}):new Error('network');
  if(url==='/api/v1/auth/login'&&m==='POST')return ok(200,{user:{id:'u1',email:'user@example.test'}});
  if(url==='/api/v1/sites'&&m==='GET')return sitesMode==='401'?ok(401,{error:{code:'unauthenticated'}}):ok(429,{error:{code:'rate_limited'}});
  if(url==='/api/v1/auth/logout'&&m==='POST')return ok(204,null);
  if(url==='/api/v1/sites'&&m==='POST')return onboardMode==='network'?new Error('network'):ok(201,{site:{id:'s2'}});
  throw new Error('unexpected '+m+' '+url);
 });
 await sleep();els['go-signup'].fire('click');
 els['a-email'].value='user@example.test';els['a-pass'].value='longpassword123';
 els['f-auth'].fire('submit');await sleep();
 assert.equal(els['f-auth'].errs.find(e=>e.attrs['data-for']==='email').textContent,'ایمیل نامعتبر است.');
 assert.match(els['auth-msg'].textContent,/خطا رخ داد/);
 els['go-login'].fire('click');els['a-email'].value='user@example.test';els['a-pass'].value='secret-pass';
 els['f-auth'].fire('submit');await sleep();
 assert.equal(els['v-auth'].cls.has('hide'),false);
 assert.equal(els['auth-msg'].textContent,'دوباره وارد شوید.');
 assert.equal(els['logout'].cls.has('hide'),true);
 sitesMode='429';
 els['go-login'].fire('click');els['a-email'].value='user@example.test';els['a-pass'].value='secret-pass';
 els['f-auth'].fire('submit');await sleep();
 assert.equal(els['v-sites'].cls.has('hide'),false);
 assert.equal(els['s-msg'].textContent,'کمی بعد دوباره تلاش کنید.');
 assert.equal(els['s-retry'].cls.has('hide'),false);
 els['go-onboard'].fire('click');
 els['o-desc'].value='توضیح نمونه';els['o-name'].value='سایت نمونه';els['o-type'].value='corporate';
 els['f-onboard'].fire('submit');await sleep();
 assert.equal(els['o-msg'].textContent,'ارتباط برقرار نشد.');
 assert.equal(els['o-submit'].disabled,false);
 assert.ok(calls.some(c=>c.method==='POST'&&c.url==='/api/v1/sites'&&c.headers['Idempotency-Key']==='11111111-1111-4111-8111-111111111111'));
});

test('create site sends Idempotency-Key and CSRF, then lists site in Persian',{skip},async()=>{
 let sites=[];
 const {els,calls}=makeEnv((m,url,body)=>{
  if(url==='/api/v1/auth/session'&&m==='GET')return ok(200,{authenticated:true,user:{email:'user@example.test'}});
  if(url==='/api/v1/sites'&&m==='GET')return ok(200,{data:sites.map(s=>({...s})),page:{has_more:false}});
  if(url==='/api/v1/sites'&&m==='POST'){
   if(body.name==='تکراری')return ok(422,{error:{code:'validation_failed',fields:{name:'نام سایت تکراری است.'}}});
   sites.push({id:'s1',name:body.name,site_type:body.site_type,status:'draft'});
   return ok(201,{site:sites[0]});
  }
  throw new Error('unexpected '+m+' '+url);
 });
 await sleep();
 assert.equal(els['v-sites'].cls.has('hide'),false);
 assert.match(els['s-list'].textContent,/هنوز سایتی نساخته‌اید/);
 els['go-onboard'].fire('click');
 els['o-desc'].value='توضیح نمونه برای کسب‌وکار';els['o-name'].value='سایت نمونه';els['o-type'].value='catalog';
 els['f-onboard'].fire('submit');await sleep();
 const post=calls.find(c=>c.method==='POST'&&c.url==='/api/v1/sites');
 assert.equal(post.credentials,'same-origin');
 assert.equal(post.headers['X-CSRF-Token'],'csrf-token');
 assert.equal(post.headers['Idempotency-Key'],'11111111-1111-4111-8111-111111111111');
 assert.deepEqual(post.body,{name:'سایت نمونه',site_type:'catalog'});
 assert.equal(calls.filter(c=>c.method==='GET'&&c.url==='/api/v1/sites').length,2);
 assert.match(els['s-list'].textContent,/سایت نمونه/);
 assert.match(els['s-list'].textContent,/کاتالوگ محصولات/);
 assert.match(els['s-list'].textContent,/پیش‌نویس/);
 assert.doesNotMatch(els['s-list'].textContent,/catalog|draft/);
 els['go-onboard'].fire('click');
 els['o-desc'].value='توضیح نمونه برای کسب‌وکار';els['o-name'].value='تکراری';els['o-type'].value='corporate';
 els['f-onboard'].fire('submit');await sleep();
 assert.equal(els['f-onboard'].errs.find(e=>e.attrs['data-for']==='name').textContent,'نام سایت تکراری است.');
 assert.notEqual(els['o-msg'].textContent,'');
 assert.equal(els['o-submit'].disabled,false);
});
