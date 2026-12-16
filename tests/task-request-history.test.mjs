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

test('request creation, private detail, public reference and ownership',async()=>{
 const {handle}=setup();
 assert.equal((await handle(post(null,'siteA','request-key-001',body))).status,401);
 assert.equal((await handle(post('viewerA','siteA','request-key-001',body))).status,403);
 assert.equal((await handle(post('ownerB','siteA','request-key-001',body))).status,404);
 const r=await handle(post('ownerA','siteA','request-key-001',body));
 assert.equal(r.status,202);assert.equal(r.body.task.status,'queued');assert.equal(r.body.task.status_view.label,'ثبت شد');assert.equal(r.body.task.request_text,undefined);
 const list=await handle(get('viewerA','/api/v1/sites/siteA/tasks')),id=list.body.data[0].id;
 const detail=await handle(get('ownerA','/api/v1/sites/siteA/tasks/'+id));
 assert.equal(detail.body.task.request_text,body.request_text);
 assert.equal((await handle(get('ownerB','/api/v1/sites/siteA/tasks/'+id))).status,404);
 const safe=publicTaskSummary(detail.body.task),raw=JSON.stringify(safe);
 assert.deepEqual(Object.keys(safe).sort(),['created_at','status','task_ref','task_type','updated_at']);
 assert.ok(!raw.includes(body.request_text)&&!raw.includes('siteA')&&!raw.includes('ownerA')&&!raw.includes('request-key-001'));
});

test('idempotency replay/conflict and validation errors',async()=>{
 const {handle}=setup(),a=await handle(post('ownerA','siteA','request-key-001',body)),b=await handle(post('ownerA','siteA','request-key-001',body));
 assert.equal(b.status,202);assert.equal(a.body.task.id,b.body.task.id);
 const c=await handle(post('ownerA','siteA','request-key-001',{...body,request_text:'متن متفاوت غیرواقعی برای آزمون'}));
 assert.equal(c.status,409);assert.equal(c.body.error.code,'idempotency_conflict');
 assert.equal((await handle(get('ownerA','/api/v1/sites/siteA/tasks'))).body.data.length,1);
 const extra=await handle(post('ownerA','siteA','request-key-001',{...body,site_id:'siteB'}));
 assert.equal(extra.status,422);assert.ok(extra.body.error.fields.site_id);
 assert.equal((await handle(post('ownerA','siteA','short',body))).status,400);
});

test('state machine validates transitions and event history is stable and redacted',async()=>{
 const {service,handle}=setup(),created=await service.createRequest({user_id:'ownerA'},'siteA',{body,idempotencyKey:'request-key-001'}),id=created.body.task.id;
 await service.recordEvent('siteA',id,{event_type:'task.claimed',status:'claimed',payload:{request_text:'محرمانه نباید ذخیره شود',code:'claimed'}});
 await assert.rejects(()=>service.recordEvent('siteA',id,{status:'done'}),e=>e.status===409&&e.code==='invalid_transition');
 await service.recordEvent('siteA',id,{event_type:'task.started',status:'in_progress'});
 await service.recordEvent('siteA',id,{event_type:'preview.ready',status:'ready-for-preview'});
 const r=await handle(get('viewerA','/api/v1/sites/siteA/tasks/'+id+'/events?limit=2'));
 assert.deepEqual(r.body.data.map(x=>x.seq),[1,2]);assert.equal(r.body.page.has_more,true);
 const r2=await handle(get('viewerA','/api/v1/sites/siteA/tasks/'+id+'/events?limit=2&cursor='+encodeURIComponent(r.body.page.next_cursor)));
 assert.deepEqual(r2.body.data.map(x=>x.seq),[3,4]);assert.equal(r2.body.page.has_more,false);
 const all=(await handle(get('viewerA','/api/v1/sites/siteA/tasks/'+id+'/events'))).body.data;
 assert.ok(!JSON.stringify(all).includes('محرمانه'));assert.equal(all[3].payload_redacted.to_status,'ready-for-preview');
 const task=(await handle(get('ownerA','/api/v1/sites/siteA/tasks/'+id))).body.task;
 assert.equal(task.status_view.label,'آماده پیش‌نمایش');assert.equal(task.status_view.action,'مشاهده پیش‌نمایش');assert.equal(PANEL_STATUS.published.label,'منتشر شد');
});
