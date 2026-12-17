import test from 'node:test';
import assert from 'node:assert/strict';
import {TEMPLATES,createSitesApi,createSiteCreationWizard,validateDraft} from '../website-builder/panel/site-creation-wizard.js';

const res=(status,body)=>({ok:status>=200&&status<300,status,json:async()=>body});
const LIVE='/functions/v1/website-builder-api';
const AUTH={apiHeaders:()=>({apikey:'anon-key',Authorization:'Bearer jwt-demo'}),authHeaders:()=>({apikey:'anon-key'})};
const build=(fetchImpl,key='wizard-test-key-0001')=>createSiteCreationWizard({api:createSitesApi({fetchImpl,auth:AUTH}),makeKey:()=>key});

test('types, templates and validation',()=>{
 assert.deepEqual(TEMPLATES.map(t=>t.site_type),['corporate','catalog','shop']);
 const w=build(async()=>res(201,{site:{}}));
 w.setName('فروشگاه نمونه');w.selectType('catalog');
 assert.equal(w.getState().draft.template_id,'catalog-v1');
 w.selectTemplate('shop-v1');
 assert.equal(w.getState().draft.site_type,'shop');
 assert.equal(validateDraft({name:'',site_type:'shop',template_id:'shop-v1'}).valid,false);
 assert.equal(validateDraft({name:'x'.repeat(81),site_type:'shop',template_id:'shop-v1'}).valid,false);
 assert.ok(validateDraft({name:'سایت',site_type:'corporate',template_id:'shop-v1'}).errors.template_id);
});

test('success posts contract payload with Supabase Bearer and idempotency headers, without CSRF or cookies',async()=>{
 const calls=[];
 const w=build(async(url,init)=>{calls.push({url,init,body:JSON.parse(init.body)});return res(201,{site:{id:'site-1',name:'سایت نمونه',site_type:'shop',status:'draft'}});});
 w.setName('  سایت نمونه  ');w.selectType('shop');w.next();
 const site=await w.submit();
 assert.equal(site.id,'site-1');assert.equal(site.template_id,'shop-v1');assert.equal(w.getState().step,3);assert.equal(calls.length,1);
 assert.equal(calls[0].url,LIVE+'/sites');assert.equal(calls[0].init.method,'POST');assert.equal(calls[0].init.credentials,'omit');
 assert.equal(calls[0].init.headers.Authorization,'Bearer jwt-demo');assert.equal(calls[0].init.headers.apikey,'anon-key');assert.equal(calls[0].init.headers['X-CSRF-Token'],undefined);assert.equal(calls[0].init.headers.Cookie,undefined);assert.equal(calls[0].init.headers['Idempotency-Key'],'wizard-test-key-0001');
 assert.deepEqual(calls[0].body,{name:'سایت نمونه',site_type:'shop'});
});

test('retry reuses key, duplicate submit ignored, one site created',async()=>{
 const backend=new Map(),keys=[];let mode='fail';
 const fetchImpl=async(_u,init)=>{const key=init.headers['Idempotency-Key'];keys.push(key);if(mode==='fail'){mode='wait';backend.set(key,{id:'site-once',name:'سایت یکتا',site_type:'corporate',status:'draft'});throw new TypeError('network lost');}if(mode==='wait'){mode='ok';return res(201,{site:backend.get(key)});}return res(201,{site:backend.get(key)});};
 const w=build(fetchImpl,'retry-key-12345678');
 w.setName('سایت یکتا');w.selectType('corporate');w.next();
 assert.equal(await w.submit(),null);assert.equal(w.getState().error.code,'network_error');assert.equal(w.getState().idempotencyKey,'retry-key-12345678');
 const a=w.submit(),b=w.submit();const [first,second]=await Promise.all([a,b]);
 assert.equal(first.id,'site-once');assert.equal(second.id,'site-once');assert.deepEqual(keys,['retry-key-12345678','retry-key-12345678']);assert.equal(backend.size,1);assert.equal(w.getState().step,3);
});

test('unauthorized account gets error and no site is created',async()=>{
 let count=0;const w=build(async()=>{count++;return res(401,{error:{code:'unauthenticated'}});});
 w.setName('سایت غیرمجاز');w.selectType('corporate');w.next();
 assert.equal(await w.submit(),null);assert.equal(count,1);
 assert.equal(w.getState().error.code,'unauthenticated');assert.match(w.getState().error.message,/نشست شما معتبر نیست/);assert.equal(w.getState().error.retryable,false);
});
