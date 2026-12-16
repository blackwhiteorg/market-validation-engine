export const PANEL_STATUS=Object.freeze({
 queued:{label:'ثبت شد',hint:'در صف ساخت است',action:'صبر کنید'},
 waiting:{label:'در انتظار',hint:'منتظر انجام کارهای قبلی است',action:'صبر کنید'},
 claimed:{label:'در حال ساخت',hint:'تیم ساخت مشغول این کار است',action:'صبر کنید'},in_progress:{label:'در حال ساخت',hint:'تیم ساخت مشغول این کار است',action:'صبر کنید'},
 awaiting_review:{label:'در حال بررسی',hint:'پیش از نمایش، نتیجه بررسی می‌شود',action:'صبر کنید'},
 'ready-for-preview':{label:'آماده پیش‌نمایش',hint:'می‌توانید نتیجه را ببینید',action:'مشاهده پیش‌نمایش'},
 'needs-customer':{label:'نیاز به پاسخ شما',hint:'یک پرسش یا تأیید داریم',action:'پاسخ دادن'},
 published:{label:'منتشر شد',hint:'روی نشانی عمومی سایت دیده می‌شود',action:'مشاهده سایت'},
 partial:{label:'ناقص انجام شد',hint:'بخشی از کار کامل نشد',action:'مشاهده جزئیات'},
 blocked:{label:'متوقف شد',hint:'دلیل مشخص در جزئیات آمده',action:'مشاهده دلیل'},failed:{label:'متوقف شد',hint:'دلیل مشخص در جزئیات آمده',action:'مشاهده دلیل'},
 done:{label:'انجام شد',hint:'کار این درخواست کامل شد',action:'مشاهده نتیجه'},
 'no-agent-available':{label:'تیم ساخت در دسترس نیست',hint:'الان ظرفیت آزاد نیست',action:'تلاش دوباره'},
 'usage-limit':{label:'سقف استفاده این دوره پر شد',hint:'تا شروع دوره بعد یا ارتقا',action:'مشاهده سقف'},
 unverified:{label:'در انتظار تأیید نهایی',hint:'نتیجه باید دوباره بررسی شود',action:'صبر کنید'}
});
export const TRANSITIONS=Object.freeze({
 queued:['waiting','claimed','no-agent-available','usage-limit'],waiting:['queued','claimed','no-agent-available'],
 claimed:['in_progress','waiting','failed'],in_progress:['awaiting_review','ready-for-preview','needs-customer','partial','blocked','failed'],
 awaiting_review:['ready-for-preview','needs-customer','partial','blocked','done','failed'],'ready-for-preview':['needs-customer','in_progress','published','failed'],
 'needs-customer':['in_progress','awaiting_review','partial','blocked'],partial:['in_progress','done','blocked'],blocked:['queued','in_progress','failed'],
 published:['done'],done:[],failed:['queued'],'no-agent-available':['queued','waiting'],'usage-limit':['queued','waiting'],unverified:['awaiting_review','in_progress','done','failed']
});
export class ApiError extends Error{constructor(status,code,message,fields=null){super(message);this.status=status;this.code=code;this.fields=fields;}}
const fieldError=(field,message)=>new ApiError(422,'validation_failed',message,{[field]:message});
function cleanText(value){
 if(typeof value!=='string')throw fieldError('request_text','متن درخواست لازم است.');
 const text=value.replace(/\r\n?/g,'\n').trim();
 if(text.length<5||text.length>8000)throw fieldError('request_text','متن درخواست باید بین ۵ تا ۸۰۰۰ نویسه باشد.');
 if(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(text))throw fieldError('request_text','متن درخواست نویسه کنترلی ندارد.');
 return text;
}
const SAFE_KEYS=/^(reason_code|result|code|label|status|from_status|to_status)$/;
function redactPayload(p){
 const s={};if(!p||typeof p!=='object'||Array.isArray(p))return s;
 for(const [k,v] of Object.entries(p))if(SAFE_KEYS.test(k)&&(typeof v==='string'||typeof v==='number'||typeof v==='boolean'))s[k]=typeof v==='string'?v.slice(0,120):v;
 return s;
}
const pageOf=(items,{limit,cursor}={})=>{
 const n=Math.min(50,Math.max(1,Number.isFinite(Number(limit))?Math.trunc(Number(limit)):20));let start=0;
 if(cursor){const m=/^c:(\d+)$/.exec(String(cursor));if(!m)throw new ApiError(400,'invalid_request','cursor نامعتبر است.');start=Number(m[1]);}
 const data=items.slice(start,start+n),next=start+n<items.length?'c:'+(start+n):null;
 return {data,page:{next_cursor:next,has_more:next!==null}};
};
const eventView=e=>({id:e.id,event_type:e.event_type,actor_type:e.actor_type,payload_redacted:e.payload_redacted,created_at:e.created_at,seq:e.seq});
const taskView=(t,detail=false)=>({id:t.id,public_ref:t.public_ref,task_type:t.task_type,status:t.status,status_view:PANEL_STATUS[t.status],created_at:t.created_at,updated_at:t.updated_at,...(detail?{request_text:t.source_text}:{})});
export function publicTaskSummary(view){return {task_ref:view.public_ref,task_type:view.task_type,status:view.status,created_at:view.created_at,updated_at:view.updated_at};}
export function createTaskRequestService({getMembership,now=()=>new Date().toISOString(),newId=()=>globalThis.crypto.randomUUID(),newRef=()=>'task_'+globalThis.crypto.randomUUID().replace(/-/g,'').slice(0,16)}={}){
 if(typeof getMembership!=='function')throw new TypeError('getMembership is required');
 const tasks=new Map(),events=new Map(),idempotency=new Map(),key=(siteId,id)=>siteId+'\0'+id;
 const findTask=(siteId,ref)=>{for(const t of tasks.values())if(t.site_id===siteId&&(t.id===ref||t.public_ref===ref))return t;return null;};
 const actor=async(ctx,siteId,write)=>{
  if(!ctx||typeof ctx.user_id!=='string'||!ctx.user_id)throw new ApiError(401,'unauthenticated','نشست شما معتبر نیست.');
  const role=await getMembership(siteId,ctx.user_id);if(!role)throw new ApiError(404,'not_found','منبع یافت نشد.');
  if(write&&!['owner','editor'].includes(role))throw new ApiError(403,'forbidden','این عملیات برای نقش شما مجاز نیست.');return role;
 };
 const addEvent=(task,{event_type,actor_type='system',actor_id=null,payload={},from=null,to=null,created_at})=>{
  const list=events.get(key(task.site_id,task.id))||[],seq=list.length+1;
  const ev={id:newId(),site_id:task.site_id,task_id:task.id,event_type,actor_type,actor_id,seq,payload_redacted:{...redactPayload(payload),...(to?{from_status:from,to_status:to}:{})},created_at};
  list.push(ev);events.set(key(task.site_id,task.id),list);return ev;
 };
 return {
  async createRequest(ctx,siteId,{body,idempotencyKey}={}){
   await actor(ctx,siteId,true);
   if(typeof idempotencyKey!=='string'||idempotencyKey.length<8||idempotencyKey.length>128)throw new ApiError(400,'invalid_request','Idempotency-Key باید بین ۸ تا 128 نویسه باشد.');
   if(!body||typeof body!=='object'||Array.isArray(body))throw new ApiError(400,'invalid_request','بدنه درخواست معتبر نیست.');
   const extra=Object.keys(body).filter(k=>!['request_text','task_type','language'].includes(k));
   if(extra.length)throw new ApiError(422,'validation_failed','فیلد ناشناخته مجاز نیست.',Object.fromEntries(extra.map(k=>[k,'مجاز نیست'])));
   const text=cleanText(body.request_text),taskType=body.task_type??'site_change',language=body.language??'fa';
   if(!['site_change','content','publish_request'].includes(taskType))throw fieldError('task_type','نوع درخواست معتبر نیست.');
   if(language!=='fa')throw fieldError('language','زبان پشتیبانی‌شده fa است.');
   const hash=JSON.stringify([text,taskType,language]),ik=key(siteId,idempotencyKey),prev=idempotency.get(ik);
   if(prev){if(prev.hash!==hash)throw new ApiError(409,'idempotency_conflict','این کلید قبلاً با بدنه متفاوت استفاده شده است.');return {status:202,body:{task:taskView(findTask(siteId,prev.task_id))}};}
   const ts=now(),task={id:newId(),public_ref:newRef(),site_id:siteId,requested_by:ctx.user_id,task_type:taskType,status:'queued',source_text:text,github_issue_number:null,idempotency_key:idempotencyKey,created_at:ts,updated_at:ts};
   tasks.set(key(siteId,task.id),task);idempotency.set(ik,{hash,task_id:task.id});
   addEvent(task,{event_type:'task.created',actor_type:'user',actor_id:ctx.user_id,payload:{status:'queued'},created_at:ts});
   return {status:202,body:{task:taskView(task)}};
  },
  async listTasks(ctx,siteId,opts={}){await actor(ctx,siteId,false);const items=[...tasks.values()].filter(t=>t.site_id===siteId).sort((a,b)=>b.created_at.localeCompare(a.created_at)||b.id.localeCompare(a.id)).map(t=>taskView(t));return {status:200,body:pageOf(items,opts)};},
  async getTask(ctx,siteId,taskId){await actor(ctx,siteId,false);const task=findTask(siteId,taskId);if(!task)throw new ApiError(404,'not_found','درخواست یافت نشد.');return {status:200,body:{task:taskView(task,true)}};},
  async listEvents(ctx,siteId,taskId,opts={}){await actor(ctx,siteId,false);const task=findTask(siteId,taskId);if(!task)throw new ApiError(404,'not_found','درخواست یافت نشد.');const items=(events.get(key(siteId,task.id))||[]).slice().sort((a,b)=>a.seq-b.seq).map(eventView);return {status:200,body:pageOf(items,opts)};},
  async recordEvent(siteId,taskId,{event_type='task.status_changed',status=null,actor_type='agent',actor_id=null,payload={}}={}){
   const task=findTask(siteId,taskId);if(!task)throw new ApiError(404,'not_found','درخواست یافت نشد.');
   if(status!==null){if(!PANEL_STATUS[status])throw fieldError('status','وضعیت معتبر نیست.');if(status!==task.status&&!(TRANSITIONS[task.status]||[]).includes(status))throw new ApiError(409,'invalid_transition','تغییر وضعیت مجاز نیست.');}
   const ts=now(),from=task.status;if(status&&status!==task.status){task.status=status;task.updated_at=ts;}
   const ev=addEvent(task,{event_type,actor_type,actor_id,payload,from,to:task.status,created_at:ts});
   return {status:201,body:{event:eventView(ev),task:taskView(task)}};
  }
 };
}
export function createTaskHistoryHandler(service){
 return async function handle({method='GET',path='',headers={},body,session}={}){
  const h=Object.fromEntries(Object.entries(headers||{}).map(([k,v])=>[k.toLowerCase(),String(v)])),reqId=h['x-request-id']||'req-local';
  try{
   const url=new URL(String(path),'https://local'),m=/^\/api\/v1\/sites\/([^/]+)\/(requests|tasks)(?:\/([^/]+)(?:\/(events))?)?$/.exec(url.pathname);
   if(!m)throw new ApiError(404,'not_found','مسیر یافت نشد.');
   const siteId=decodeURIComponent(m[1]),resource=m[2],taskId=m[3]?decodeURIComponent(m[3]):'',sub=m[4]||'',q={limit:url.searchParams.get('limit')||undefined,cursor:url.searchParams.get('cursor')||''};
   if(method==='POST'&&resource==='requests'&&!taskId){let parsed=body;if(typeof parsed==='string'){try{parsed=JSON.parse(parsed);}catch{throw new ApiError(400,'invalid_request','بدنه JSON معتبر نیست.');}}return await service.createRequest(session,siteId,{body:parsed,idempotencyKey:h['idempotency-key']});}
   if(method==='GET'&&resource==='tasks'&&!taskId)return await service.listTasks(session,siteId,q);
   if(method==='GET'&&resource==='tasks'&&taskId&&!sub)return await service.getTask(session,siteId,taskId);
   if(method==='GET'&&resource==='tasks'&&taskId&&sub==='events')return await service.listEvents(session,siteId,taskId,q);
   throw new ApiError(404,'not_found','مسیر یافت نشد.');
  }catch(err){
   if(err instanceof ApiError)return {status:err.status,body:{error:{code:err.code,message:err.message,request_id:reqId,...(err.fields?{fields:err.fields}:{})}}};
   return {status:500,body:{error:{code:'internal_error',message:'خطای داخلی رخ داد.',request_id:reqId}}};
  }
 };
}
