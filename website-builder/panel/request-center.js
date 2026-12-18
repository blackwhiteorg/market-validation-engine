import { MVEAuth } from './supabase-auth.js';
import { resolveApiBase } from './live-api-base.js';
import { assertPanelConfigured, panelConfigError, readPanelConfig } from './config.js';
const authHeaders = (auth, legacyToken = '') => {
  const a = auth || (typeof globalThis !== 'undefined' && globalThis.MVEAuth) || MVEAuth;
  let h = {};
  try { h = { ...((a?.apiHeaders?.() || a?.authHeaders?.()) || {}) }; } catch { h = {}; }
  if (legacyToken && !h.Authorization) h.Authorization = `Bearer ${legacyToken}`;
  return h;
};
async function resolveLegacyToken(getAccessToken) {
  try {
    if (typeof getAccessToken === 'function') return String((await getAccessToken()) || '').trim();
    const g = globalThis;
    if (typeof g.MVE_GET_ACCESS_TOKEN === 'function') return String((await g.MVE_GET_ACCESS_TOKEN()) || '').trim();
  } catch {}
  return '';
}
export const STATUS_VIEW={queued:'ثبت شد',waiting:'در انتظار',claimed:'در حال ساخت',in_progress:'در حال ساخت',awaiting_review:'در حال بررسی','ready-for-preview':'آماده پیش‌نمایش','needs-customer':'نیاز به پاسخ شما',published:'منتشر شد',partial:'ناقص انجام شد',blocked:'متوقف شد',failed:'متوقف شد',done:'انجام شد','no-agent-available':'تیم ساخت در دسترس نیست','usage-limit':'سقف استفاده این دوره پر شد',unverified:'در انتظار تأیید نهایی'};
export const TASK_TYPES=[['site_change','اصلاح یا تغییر سایت'],['content','تغییر محتوا'],['publish_request','درخواست انتشار']];
const EVENTS={'task.created':'درخواست ثبت شد','task.claimed':'کار آغاز شد','task.started':'کار در حال انجام است','preview.ready':'پیش‌نمایش آماده شد','task.published':'سایت منتشر شد'};
export const statusView=s=>({label:STATUS_VIEW[s]||'در حال بررسی'});
export const eventLabel=e=>e.event_type==='task.status_changed'&&e.payload_redacted?.to_status?statusView(e.payload_redacted.to_status).label:EVENTS[e.event_type]||'وضعیت درخواست به‌روز شد';
const perr=(code,message,retryable=false,fields=null)=>Object.assign(new Error(message),{code,retryable,fields});
export function validateRequest(d={}){
 const e={},t=typeof d.request_text==='string'?d.request_text.trim():'',k=d.task_type??'site_change';
 if(!t)e.request_text='متن درخواست لازم است.';else if(t.length<5)e.request_text='متن درخواست کوتاه است.';else if(t.length>8000)e.request_text='متن حداکثر ۸۰۰۰ نویسه است.';
 if(!TASK_TYPES.some(([x])=>x===k))e.task_type='نوع درخواست معتبر نیست.';
 return Object.keys(e).length?{valid:false,errors:e,value:null}:{valid:true,errors:e,value:{request_text:t,task_type:k,language:'fa'}};
}
function mapError(s,code){
 if(s===401)return perr('unauthenticated','نشست معتبر نیست. دوباره وارد شوید.');
 if(s===403)return perr('forbidden','دسترسی به این بخش ندارید.');
 if(s===404)return perr('not_found','درخواست مورد نظر پیدا نشد.');
 if(s===409)return perr(code==='idempotency_conflict'?'idempotency_conflict':'conflict','درخواست قبلاً ثبت شده است.');
 if(s===422)return perr('validation_failed','اطلاعات معتبر نیست.');
 if(s===429)return perr('rate_limited','درخواست زیاد است. کمی بعد تلاش کنید.',true);
 return s>=500?perr('server_error','سرور در دسترس نیست. دوباره تلاش کنید.',true):perr('request_failed','درخواست انجام نشد.');
}
export function createRequestCenterApi(options={}){
 const {fetchImpl=globalThis.fetch,auth=null}=options;
 if(typeof fetchImpl!=='function')throw new TypeError('fetchImpl is required');
 const root=String(options.baseUrl||resolveApiBase()||readPanelConfig().apiBase).replace(/\/$/,''),enc=encodeURIComponent,bad=()=>perr('invalid_response','پاسخ سرور کامل نبود. دوباره تلاش کنید.',true);
 async function call(path,{method='GET',body,headers={}}={}){
  try{assertPanelConfigured({auth,fetchImpl:options.fetchImpl});}catch{throw panelConfigError();}
  const h={Accept:'application/json',...authHeaders(auth),...headers};
  if(body!==undefined)h['Content-Type']='application/json';
  let r;try{r=await fetchImpl(root+path,{method,credentials:'omit',headers:h,body:body===undefined?undefined:JSON.stringify(body)});}catch{throw perr('network_error','ارتباط برقرار نشد. اتصال خود را بررسی کنید و دوباره تلاش کنید.',true);}
  let d=null;try{d=await r.json();}catch{}
  if(!r.ok)throw mapError(r.status,d?.error?.code);return d;
 }
 const arr=d=>{if(!Array.isArray(d?.data))throw bad();return d.data;};
 return {
  async listSites(){return arr(await call('/sites'));},
  async submitRequest(siteId,input,key){if(!siteId)throw perr('invalid_site','ابتدا یک سایت انتخاب کنید.');const c=validateRequest(input);if(!c.valid)throw perr('validation_failed',Object.values(c.errors)[0]||'اطلاعات معتبر نیست.',false,c.errors);if(typeof key!=='string'||key.length<8||key.length>128)throw perr('invalid_idempotency_key','کلید درخواست معتبر نیست.');const d=await call('/sites/'+enc(siteId)+'/requests',{method:'POST',headers:{'Idempotency-Key':key},body:c.value});if(!d?.task?.id)throw bad();return d.task;},
  async listTasks(siteId){return arr(await call('/sites/'+enc(siteId)+'/tasks'));},
  async getTask(siteId,id){const d=await call('/sites/'+enc(siteId)+'/tasks/'+enc(id));if(!d?.task?.id)throw bad();return d.task;},
  async listEvents(siteId,id){return arr(await call('/sites/'+enc(siteId)+'/tasks/'+enc(id)+'/events'));}
 };
}
const cryptoKey=()=>{if(!globalThis.crypto?.randomUUID)throw perr('crypto_unavailable','ساخت کلید امن ممکن نیست.');return globalThis.crypto.randomUUID();};
export function createRequestCenter({api,onChange=()=>{},makeKey=cryptoKey}={}){
 if(!api)throw new TypeError('api is required');
 let state={sites:[],siteId:'',view:'list',tasks:[],task:null,events:[],loading:false,error:null,draft:{request_text:'',task_type:'site_change'},errors:{},pending:false,key:'',correcting:false},inflight=null;const requestTexts=new Map();
 const fresh=()=>({request_text:'',task_type:'site_change'}),clean=()=>({draft:fresh(),errors:{},error:null,key:''}),emit=()=>onChange(snap());
 const snap=()=>({...state});
 async function loadTasks(){const sid=state.siteId;if(!sid){state={...state,tasks:[],loading:false,error:null};emit();return;}state={...state,loading:true,error:null};emit();try{const tasks=await api.listTasks(sid);if(state.siteId!==sid)return;state={...state,tasks,loading:false};}catch(e){if(state.siteId!==sid)return;state={...state,loading:false,error:e};}emit();}
 async function loadDetail(id){const sid=state.siteId;state={...state,view:'detail',task:null,events:[],loading:true,error:null};emit();try{const [fetched,events]=await Promise.all([api.getTask(sid,id),api.listEvents(sid,id)]);if(state.siteId!==sid)return;const saved=requestTexts.get(sid+':'+id)||'';const task=fetched&&!fetched.request_text&&saved?{...fetched,request_text:saved}:fetched;state={...state,task,events,loading:false};}catch(e){if(state.siteId!==sid)return;state={...state,task:null,events:[],loading:false,error:e};}emit();}
 return {
  getState:snap,
  async loadSites(){state={...state,loading:true,error:null};emit();try{const sites=await api.listSites();state={...state,sites,loading:false};if(!sites.some(x=>x.id===state.siteId)){state.siteId=sites[0]?.id||'';state.tasks=[];state.task=null;state.events=[];}}catch(e){state={...state,loading:false,error:e};}emit();if(state.siteId)await loadTasks();},
  async selectSite(siteId){if(state.pending||siteId===state.siteId)return;state={...state,siteId,view:'list',tasks:[],task:null,events:[],...clean(),correcting:false};emit();await loadTasks();},
  async openTask(id){await loadDetail(id);},
  newRequest(correcting=false){if(state.pending)return;state={...state,view:'new',...clean(),correcting};emit();},
  cancelDraft(){if(state.pending)return;state={...state,view:'list',...clean(),correcting:false};emit();},
  setText(text,notify=true){if(state.pending)return;const v=String(text??''),changed=v!==state.draft.request_text;state={...state,draft:{...state.draft,request_text:v},errors:{},error:null,key:changed?'':state.key};if(notify)emit();},
  setType(task_type){if(state.pending||!TASK_TYPES.some(([k])=>k===task_type))return;const changed=task_type!==state.draft.task_type;state={...state,draft:{...state.draft,task_type},errors:{},error:null,key:changed?'':state.key};emit();},
  submit(){if(inflight)return inflight;if(state.pending)return Promise.resolve(null);if(!state.siteId){state={...state,error:perr('invalid_site','ابتدا یک سایت انتخاب کنید.')};emit();return Promise.resolve(null);}const c=validateRequest(state.draft);if(!c.valid){state={...state,errors:c.errors,error:null};emit();return Promise.resolve(null);}let key=state.key;try{key=key||makeKey();}catch(e){state={...state,error:e};emit();return Promise.resolve(null);}const sid=state.siteId;state={...state,pending:true,error:null,key,errors:{}};emit();inflight=(async()=>{try{const task=await api.submitRequest(sid,c.value,key);if(state.siteId!==sid)return null;if(task&&task.id&&task.request_text)requestTexts.set(sid+':'+task.id,task.request_text);if(task&&task.id&&!task.request_text)requestTexts.set(sid+':'+task.id,c.value.request_text);state={...state,pending:false,view:'detail',task,events:[],draft:fresh(),errors:{},error:null,key:'',correcting:false};emit();await loadDetail(task.id);return task;}catch(e){state={...state,pending:false,key:e?.code==='idempotency_conflict'?'':key,error:e};emit();return null;}finally{inflight=null;}})();return inflight;}
 };
}
