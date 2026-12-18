import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequestCenterApi,createRequestCenter,statusView,eventLabel} from '../website-builder/panel/request-center.js';

const res=(s,b)=>({ok:s>=200&&s<300,status:s,json:async()=>b}),E=code=>Object.assign(new Error('خطا'),{code});
const AUTH={apiHeaders:()=>({apikey:'anon-key',Authorization:'Bearer test-token'}),authHeaders:()=>({apikey:'anon-key'})};
const NO_AUTH={apiHeaders:()=>null,authHeaders:()=>({apikey:'anon-key'})};
test('contract, site_id, status and redacted history',async()=>{
 const calls=[],tasks=[];
 const fetchImpl=async(url,init)=>{const body=init.body?JSON.parse(init.body):null;calls.push({url,init,body});if(url==='/functions/v1/website-builder-api/sites')return res(200,{ok:true,data:[{id:'siteA',name:'الف'}],page:{has_more:false}});if(url.endsWith('/requests')){const task={id:'task-1',site_id:'siteA',task_type:body.task_type,status:'queued',request_text:body.request_text};tasks.push({id:task.id,site_id:task.site_id,task_type:task.task_type,status:task.status});return res(201,{ok:true,task,event:{event_type:'task.created'}});}if(url.endsWith('/tasks'))return res(200,{ok:true,data:tasks,page:{has_more:false}});if(url.endsWith('/tasks/task-1'))return res(200,{ok:true,task:tasks[0]});return res(200,{ok:true,data:[{event_type:'task.created'},{event_type:'task.status_changed',payload_redacted:{to_status:'ready-for-preview',request_text:'محرمانه'}}],page:{has_more:false}});};
 const api=createRequestCenterApi({fetchImpl,auth:AUTH}),c=createRequestCenter({api,makeKey:()=>'request-key-0001'});
 await c.loadSites();c.newRequest();c.setText('متن آزمون معتبر');c.setType('content');const t=await c.submit();
 assert.equal(t.id,'task-1');assert.equal(c.getState().view,'detail');assert.equal(c.getState().task.request_text,'متن آزمون معتبر');
 const p=calls.find(x=>x.url==='/functions/v1/website-builder-api/sites/siteA/requests');assert.equal(p.init.credentials,'omit');assert.equal(p.init.headers.Authorization,'Bearer test-token');assert.equal(p.init.headers.apikey,'anon-key');assert.equal(p.init.headers['X-CSRF-Token'],undefined);assert.equal(p.init.headers.Cookie,undefined);assert.equal(p.init.headers['Idempotency-Key'],'request-key-0001');assert.deepEqual(p.body,{request_text:'متن آزمون معتبر',task_type:'content',language:'fa'});
 assert.equal(eventLabel(c.getState().events[1]),'آماده پیش‌نمایش');assert.ok(!JSON.stringify(c.getState().events.map(eventLabel)).includes('محرمانه'));assert.equal(statusView('queued').label,'ثبت شد');
});
test('idempotency, validation, ownership, cancel and correction',async()=>{
 let fail=true,n=0,bad=true;const keys=[];
 const api={async listSites(){return [{id:'siteA',name:'الف'},{id:'siteB',name:'ب'}];},async listTasks(){return [];},async getTask(){if(bad)throw E('forbidden');return {id:'task-1',status:'queued',task_type:'site_change',request_text:'م'};},async listEvents(){if(bad)throw E('forbidden');return [];},async submitRequest(sid,body,key){n++;keys.push(key);if(fail){fail=false;throw E('network_error');}if(sid==='siteB')throw E('unauthenticated');return {id:'task-1',status:'queued',task_type:'site_change',request_text:body.request_text};}};
 const c=createRequestCenter({api,makeKey:()=>'retry-key-12345678'});await c.loadSites();c.newRequest();c.setText('کم');assert.ok((await c.submit(),c.getState().errors.request_text));assert.equal(n,0);
 c.setText('متن نمونه برای آزمون');assert.equal(await c.submit(),null);assert.equal(c.getState().error.code,'network_error');await Promise.all([c.submit(),c.submit()]);assert.equal(n,2);assert.deepEqual(keys,['retry-key-12345678','retry-key-12345678']);
 const d=createRequestCenter({api});await d.loadSites();await d.openTask('task-1');assert.equal(d.getState().error.code,'forbidden');assert.equal(d.getState().task,null);assert.equal(d.getState().events.length,0);
 await d.selectSite('siteB');d.newRequest();d.setText('متن نمونه برای ارسال');await d.submit();assert.equal(d.getState().error.code,'unauthenticated');d.cancelDraft();assert.equal(d.getState().view,'list');assert.equal(d.getState().draft.request_text,'');
 await d.selectSite('siteA');bad=false;await d.openTask('task-1');d.newRequest(true);const s=d.getState();assert.equal(s.view,'new');assert.equal(s.siteId,'siteA');assert.equal(s.correcting,true);
});
test('request without a session sends no Authorization and receives 401',async()=>{
 let seen=null;
 const api=createRequestCenterApi({auth:NO_AUTH,fetchImpl:async(_u,i)=>{seen=i;return i.headers.Authorization?res(201,{ok:true,task:{id:'t'}}):res(401,{ok:false,error:{code:'unauthenticated',message:'نشست معتبر نیست.'}});}});
 await assert.rejects(()=>api.submitRequest('siteA',{request_text:'متن آزمون بدون نشست',task_type:'content'},'noauth-request-key-01'),(e)=>e.code==='unauthenticated');
 assert.equal(seen.credentials,'omit');assert.equal(seen.headers.apikey,'anon-key');
 assert.equal(seen.headers.Authorization,undefined);assert.equal(seen.headers['X-CSRF-Token'],undefined);
});
