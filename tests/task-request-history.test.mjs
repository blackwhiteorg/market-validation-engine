import test from 'node:test';
import assert from 'node:assert/strict';
import {createTaskRequestService,createTaskHistoryHandler,PANEL_STATUS,publicTaskSummary} from '../website-builder/api/task-request-history.js';

function setup(){
 let n=0;const members=new Map([['siteA:ownerA','owner'],['siteA:viewerA','viewer'],['siteB:ownerB','owner']]);
 const service=createTaskRequestService({getMembership:(site,user)=>members.get(site+':'+user)||null,now:()=>'2026-01-01T00:00:0'+(++n)+'Z',newId:()=>'id-'+(++n),newRef:()=>'task_ref_'+(++n)});
 return {service,handle:createTaskHistoryHandler(service)};
}
const body={request_text:'متن نمونه غیرواقعی برای تغییر صفحه اصلی',task_type:'site_change',language:'fa'};
const post=(user,site,key,data)=>({method:'POST',path:'/api/v1/sites/'+site+'/requests',headers:{'Idempotency-Key':key},body:data,session:user?{user_id:user}:null});
const get=(user,path)=>({method:'GET',path,session:user?{user_id:user}:null});

test('request creation, private detail, public reference and ownership',()=>{
 const {handle}=setup();
 assert.equal(handle(post(null,'siteA','request-key-001',body)).status,401);
 assert.equal(handle(post('viewerA','siteA','request-key-001',body)).status,403);
 assert.equal(handle(post('ownerB','siteA','request-key-001',body)).status,404);
 const r=handle(post('ownerA','siteA','request-key-001',body));
 assert.equal(r.status,202);assert.equal(r.body.task.status,'queued');assert.equal(r.body.task.status_view.label,'ثبت شد');assert.equal(r.body.task.request_text,undefined);
 const list=handle(get('viewerA','/api/v1/sites/siteA/tasks')),id=list.body.data[0].id;
 const detail=handle(get('ownerA','/api/v1/sites/siteA/tasks/'+id));
 assert.equal(detail.body.task.request_text,body.request_text);
 assert.equal(handle(get('ownerB','/api/v1/sites/siteA/tasks/'+id)).status,404);
 const safe=publicTaskSummary(detail.body.task),raw=JSON.stringify(safe);
 assert.deepEqual(Object.keys(safe).sort(),['created_at','status','task_ref','task_type','updated_at']);
 assert.ok(!raw.includes(body.request_text)&&!raw.includes('siteA')&&!raw.includes('ownerA')&&!raw.includes('request-key-001'));
});

test('idempotency replay/conflict and validation errors',()=>{
 const {handle}=setup(),a=handle(post('ownerA','siteA','request-key-001',body)),b=handle(post('ownerA','siteA','request-key-001',body));
 assert.equal(b.status,202);assert.equal(a.body.task.id,b.body.task.id);
 const c=handle(post('ownerA','siteA','request-key-001',{...body,request_text:'متن متفاوت غیرواقعی برای آزمون'}));
 assert.equal(c.status,409);assert.equal(c.body.error.code,'idempotency_conflict');
 assert.equal(handle(get('ownerA','/api/v1/sites/siteA/tasks')).body.data.length,1);
 const extra=handle(post('ownerA','siteA','request-key-001',{...body,site_id:'siteB'}));
 assert.equal(extra.status,422);assert.ok(extra.body.error.fields.site_id);
 assert.equal(handle(post('ownerA','siteA','short',body)).status,400);
});

test('state machine validates transitions and event history is stable and redacted',()=>{
 const {service,handle}=setup(),created=service.createRequest({user_id:'ownerA'},'siteA',{body,idempotencyKey:'request-key-001'}),id=created.body.task.id;
 service.recordEvent('siteA',id,{event_type:'task.claimed',status:'claimed',payload:{request_text:'محرمانه نباید ذخیره شود',code:'claimed'}});
 assert.throws(()=>service.recordEvent('siteA',id,{status:'done'}),e=>e.status===409&&e.code==='invalid_transition');
 service.recordEvent('siteA',id,{event_type:'task.started',status:'in_progress'});
 service.recordEvent('siteA',id,{event_type:'preview.ready',status:'ready-for-preview'});
 const r=handle(get('viewerA','/api/v1/sites/siteA/tasks/'+id+'/events?limit=2'));
 assert.deepEqual(r.body.data.map(x=>x.seq),[1,2]);assert.equal(r.body.page.has_more,true);
 const r2=handle(get('viewerA','/api/v1/sites/siteA/tasks/'+id+'/events?limit=2&cursor='+encodeURIComponent(r.body.page.next_cursor)));
 assert.deepEqual(r2.body.data.map(x=>x.seq),[3,4]);assert.equal(r2.body.page.has_more,false);
 const all=handle(get('viewerA','/api/v1/sites/siteA/tasks/'+id+'/events')).body.data;
 assert.ok(!JSON.stringify(all).includes('محرمانه'));assert.equal(all[3].payload_redacted.to_status,'ready-for-preview');
 const task=handle(get('ownerA','/api/v1/sites/siteA/tasks/'+id)).body.task;
 assert.equal(task.status_view.label,'آماده پیش‌نمایش');assert.equal(task.status_view.action,'مشاهده پیش‌نمایش');assert.equal(PANEL_STATUS.published.label,'منتشر شد');
});
