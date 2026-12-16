import test from 'node:test';
import assert from 'node:assert/strict';
import {createApp} from '../website-builder/src/api.mjs';

function client(app){
 const call=async(method,path,o={})=>{
  const h={};if(o.body!==undefined)h['content-type']='application/json';
  if(o.cookie)h.cookie='mve_session='+o.cookie;if(o.csrf)h['x-csrf-token']=o.csrf;
  if(o.idem)h['idempotency-key']=o.idem;
  const r=await app.fetch(new Request('http://local.test/api/v1'+path,{method,headers:h,body:o.body===undefined?undefined:JSON.stringify(o.body)}));
  const t=await r.text();return{status:r.status,headers:r.headers,body:t?JSON.parse(t):null};
 };
 const signup=async(email)=>{
  const r=await call('POST','/auth/signup',{body:{email,password:'passw0rd-123'}});
  assert.equal(r.status,201);const sc=r.headers.getSetCookie?r.headers.getSetCookie():[r.headers.get('set-cookie')];
  return{cookie:sc.find(x=>x.startsWith('mve_session=')).match(/mve_session=([^;]+)/)[1],csrf:r.headers.get('x-csrf-token'),user:r.body.user,cookies:sc};
 };
 const site=async(u,name)=>{
  const r=await call('POST','/sites',{cookie:u.cookie,csrf:u.csrf,idem:'site-key-'+name.replace(/\W/g,''),body:{name,site_type:'corporate'}});
  assert.equal(r.status,201);return r.body.site;
 };
 return{call,signup,site};
}

test('live API request center: session, CSRF cookie, ownership, privacy and history',async()=>{
 const app=createApp(),c=client(app);
 const ownerA=await c.signup('live-owner-a@example.test'),ownerB=await c.signup('live-owner-b@example.test'),viewer=await c.signup('live-viewer@example.test');
 const siteA=await c.site(ownerA,'سایت الف'),siteB=await c.site(ownerB,'سایت ب');
 app.store.addMember(siteA.id,viewer.user.id,'viewer');
 assert.ok(ownerA.cookies.some(x=>x.startsWith('mve_csrf='+ownerA.csrf+';')),'login must set mve_csrf cookie for the panel');
 const privateText='متن آزمایشی غیرواقعی و خصوصی برای تغییر صفحه اصلی';
 const body={request_text:privateText,task_type:'site_change',language:'fa'};
 assert.equal((await c.call('GET','/sites/'+siteA.id+'/tasks')).status,401);
 assert.equal((await c.call('POST','/sites/'+siteA.id+'/requests',{cookie:ownerA.cookie,idem:'req-key-0001',body})).status,403);
 assert.equal((await c.call('POST','/sites/'+siteA.id+'/requests',{cookie:ownerB.cookie,csrf:ownerB.csrf,idem:'req-key-0001',body})).status,404);
 assert.equal((await c.call('POST','/sites/'+siteA.id+'/requests',{cookie:viewer.cookie,csrf:viewer.csrf,idem:'req-key-0001',body})).status,403);
 const extra=await c.call('POST','/sites/'+siteA.id+'/requests',{cookie:ownerA.cookie,csrf:ownerA.csrf,idem:'req-key-0001',body:{...body,site_id:siteB.id}});
 assert.equal(extra.status,422);assert.ok(extra.body.error.fields.site_id);
 const created=await c.call('POST','/sites/'+siteA.id+'/requests',{cookie:ownerA.cookie,csrf:ownerA.csrf,idem:'req-key-0001',body});
 assert.equal(created.status,202);assert.equal(created.body.task.status,'queued');assert.equal(created.body.task.status_view.label,'ثبت شد');
 assert.equal(created.body.task.request_text,undefined);const id=created.body.task.id;
 const replay=await c.call('POST','/sites/'+siteA.id+'/requests',{cookie:ownerA.cookie,csrf:ownerA.csrf,idem:'req-key-0001',body});
 assert.equal(replay.status,202);assert.equal(replay.body.task.id,id);
 const conflict=await c.call('POST','/sites/'+siteA.id+'/requests',{cookie:ownerA.cookie,csrf:ownerA.csrf,idem:'req-key-0001',body:{...body,request_text:'متن متفاوت غیرواقعی برای آزمون'}});
 assert.equal(conflict.status,409);assert.equal(conflict.body.error.code,'idempotency_conflict');
 const list=await c.call('GET','/sites/'+siteA.id+'/tasks',{cookie:viewer.cookie});
 assert.equal(list.status,200);assert.equal(list.body.data.length,1);assert.equal(list.body.data[0].id,id);
 const listRaw=JSON.stringify(list.body);assert.ok(!listRaw.includes(privateText)&&!listRaw.includes(siteB.id)&&!listRaw.includes('req-key-0001'));
 for(const p of ['/tasks','/tasks/'+id,'/tasks/'+id+'/events']){
  assert.equal((await c.call('GET','/sites/'+siteA.id+p,{cookie:ownerB.cookie})).status,404,'cross-tenant '+p);
  assert.equal((await c.call('GET','/sites/'+siteB.id+p,{cookie:ownerA.cookie})).status,404,'wrong site '+p);
 }
 const detail=await c.call('GET','/sites/'+siteA.id+'/tasks/'+id,{cookie:viewer.cookie});
 assert.equal(detail.status,200);assert.equal(detail.body.task.request_text,privateText);
 await app.taskService.recordEvent(siteA.id,id,{status:'claimed',payload:{request_text:privateText,code:'claimed'}});
 await app.taskService.recordEvent(siteA.id,id,{event_type:'task.started',status:'in_progress'});
 const events=await c.call('GET','/sites/'+siteA.id+'/tasks/'+id+'/events',{cookie:ownerA.cookie});
 assert.deepEqual(events.body.data.map(e=>e.seq),[1,2,3]);assert.ok(!JSON.stringify(events.body).includes(privateText));
 const after=await c.call('GET','/sites/'+siteA.id+'/tasks/'+id,{cookie:ownerA.cookie});
 assert.equal(after.body.task.status_view.label,'در حال ساخت');
 assert.equal((await c.call('GET','/sites/'+siteA.id+'/chat',{cookie:ownerA.cookie})).status,404);
 assert.equal((await c.call('GET','/sites/'+siteA.id+'/messages',{cookie:ownerA.cookie})).status,404);
});

test('logout clears both panel cookies and invalidates the session',async()=>{
 const app=createApp(),c=client(app),u=await c.signup('live-logout@example.test');
 const out=await c.call('POST','/auth/logout',{cookie:u.cookie,csrf:u.csrf});
 assert.equal(out.status,204);const sc=out.headers.getSetCookie();
 assert.ok(sc.some(x=>x.startsWith('mve_session=;'))&&sc.some(x=>x.startsWith('mve_csrf=;')));
 assert.equal((await c.call('GET','/sites',{cookie:u.cookie})).status,401);
});
