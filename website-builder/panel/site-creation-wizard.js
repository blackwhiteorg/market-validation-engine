// Site-creation wizard core (#354).
import { MVEAuth } from './supabase-auth.js';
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
export const TEMPLATES=Object.freeze([
 {template_id:'corporate-v1',site_type:'corporate',type_label:'سایت شرکتی',title:'قالب شرکتی',preview:'../../docs/website-builder-ui/05-template-gallery/corporate.svg'},
 {template_id:'catalog-v1',site_type:'catalog',type_label:'کاتالوگ محصولات',title:'قالب کاتالوگ',preview:'../../docs/website-builder-ui/05-template-gallery/catalog.svg'},
 {template_id:'shop-v1',site_type:'shop',type_label:'فروشگاه ساده',title:'قالب فروشگاه',preview:'../../docs/website-builder-ui/05-template-gallery/store.svg'}
]);
const fail=(code,message,retryable=false)=>Object.assign(new Error(message),{code,retryable});
const byId=id=>TEMPLATES.find(t=>t.template_id===id),byType=type=>TEMPLATES.find(t=>t.site_type===type);
export function validateDraft(d={}){
 const name=typeof d.name==='string'?d.name.trim():'',errors={};
 if(!name)errors.name='نام سایت لازم است.';else if(name.length>80)errors.name='نام سایت حداکثر ۸۰ نویسه است.';
 if(!byType(d.site_type))errors.site_type='نوع سایت را انتخاب کنید.';
 const t=byId(d.template_id);
 if(!t)errors.template_id='قالب را انتخاب کنید.';else if(d.site_type&&t.site_type!==d.site_type)errors.template_id='قالب با نوع سایت هم‌خوان نیست.';
 const valid=!Object.keys(errors).length;
 return {valid,errors,value:valid?{name,site_type:d.site_type,template_id:t.template_id}:null};
}
function apiError(status,code){
 if(status===401)return fail('unauthenticated','نشست شما معتبر نیست. دوباره وارد شوید.');
 if(status===403||status===404)return fail('forbidden','این بخش برای شما باز نیست.');
 if(status===409)return fail(code==='idempotency_conflict'?'idempotency_conflict':'conflict','درخواست قبلاً ثبت شده است. صفحه را تازه کنید.');
 if(status===422)return fail('validation_failed','اطلاعات واردشده معتبر نیست.');
 if(status===429)return fail('rate_limited','درخواست زیاد است. کمی بعد تلاش کنید.',true);
 return status>=500?fail('server_error','سرور موقتاً در دسترس نیست. دوباره تلاش کنید.',true):fail('request_failed','درخواست انجام نشد. اطلاعات را بررسی کنید.');
}
const LIVE_API_BASE='/functions/v1/website-builder-api';
function resolveBaseUrl(baseUrl){
 let value=typeof baseUrl==='string'&&baseUrl.trim()?baseUrl.trim():'';
 if(!value){try{const g=globalThis,meta=g.document?.querySelector?.('meta[name="website-builder-api-base"]')?.content;value=String(g.MVE_WEBSITE_BUILDER_API_BASE||meta||'').trim();}catch{value='';}}
 return (value||LIVE_API_BASE).replace(/\/+$/,'');
}
export function createSitesApi({baseUrl,fetchImpl=globalThis.fetch,auth=null,getAccessToken}={}){
 if(typeof fetchImpl!=='function')throw new TypeError('fetchImpl is required');
 const root=resolveBaseUrl(baseUrl);
 return {async createSite(input,key){
  const c=validateDraft(input);
  if(!c.valid)throw fail('validation_failed','اطلاعات واردشده معتبر نیست.');
  if(typeof key!=='string'||key.length<8||key.length>128)throw fail('invalid_idempotency_key','کلید درخواست معتبر نیست. دوباره تلاش کنید.');
  const headers={'Content-Type':'application/json','Accept':'application/json',...authHeaders(auth,await resolveLegacyToken(getAccessToken)),'Idempotency-Key':key};
  let res;try{res=await fetchImpl(root+'/sites',{method:'POST',credentials:'omit',headers,body:JSON.stringify({name:c.value.name,site_type:c.value.site_type})});}catch{throw fail('network_error','ارتباط برقرار نشد. دوباره تلاش کنید.',true);}
  let data=null;try{data=await res.json();}catch{}
  if(!res.ok)throw apiError(res.status,data?.error?.code);
  if(!data?.site?.id)throw fail('invalid_response','پاسخ سرور کامل نبود. دوباره تلاش کنید.',true);
  return {...data.site,template_id:c.value.template_id};
 }};
}
const initial=()=>({step:1,draft:{name:'',site_type:'',template_id:''},errors:{},pending:false,error:null,idempotencyKey:'',created:null});
const cryptoKey=()=>{if(!globalThis.crypto?.randomUUID)throw fail('crypto_unavailable','ساخت کلید امن ممکن نیست.');return globalThis.crypto.randomUUID();};
export function createSiteCreationWizard({api,onChange=()=>{},makeKey=cryptoKey}={}){
 if(typeof api?.createSite!=='function')throw new TypeError('api.createSite is required');
 let state=initial(),inflight=null;
 const snap=()=>({...state,draft:{...state.draft},errors:{...state.errors},error:state.error?{...state.error}:null,created:state.created?{...state.created}:null});
 const emit=()=>onChange(snap());
 const setDraft=(patch,notify=true)=>{if(state.pending||state.created)return;const next={...state.draft,...patch},changed=next.name!==state.draft.name||next.site_type!==state.draft.site_type||next.template_id!==state.draft.template_id;state={...state,draft:next,errors:{},error:null,idempotencyKey:changed?'':state.idempotencyKey};if(notify)emit();};
 return {
  getState:snap,
  setName(name,notify=true){setDraft({name:String(name??'')},notify);},
  selectType(type){const t=byType(type);if(t)setDraft({site_type:type,template_id:t.template_id});},
  selectTemplate(id){const t=byId(id);if(t)setDraft({site_type:t.site_type,template_id:t.template_id});},
  back(){if(state.pending||state.step<=1||state.created)return;state={...state,step:state.step-1,errors:{},error:null};emit();},
  next(){if(state.pending||state.created||state.step!==1)return;const c=validateDraft(state.draft);if(!c.valid){state={...state,errors:c.errors};emit();return;}state={...state,step:2,errors:{},error:null};emit();},
  submit(){if(inflight)return inflight;if(state.created)return Promise.resolve(state.created);const c=validateDraft(state.draft);if(!c.valid){state={...state,step:1,errors:c.errors,error:null};emit();return Promise.resolve(null);}let key=state.idempotencyKey;try{key=key||makeKey();}catch(err){state={...state,error:{code:err.code||'key_error',message:err.message||'کلید درخواست ساخته نشد.',retryable:false}};emit();return Promise.resolve(null);}state={...state,pending:true,errors:{},error:null,idempotencyKey:key};emit();inflight=(async()=>{try{const site=await api.createSite(c.value,key);state={...state,pending:false,step:3,created:site,error:null};emit();return site;}catch(err){state={...state,pending:false,idempotencyKey:err?.code==='idempotency_conflict'?'':key,error:{code:err?.code||'internal_error',message:err?.message||'مشکلی پیش آمد. دوباره تلاش کنید.',retryable:err?.retryable===true}};emit();return null;}finally{inflight=null;}})();return inflight;}
 };
}

