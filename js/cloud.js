/* PAPERWORLD dedicated cloud project. Browser-only Supabase Auth + PostgREST.
   Publishable API key is intentionally public; RLS authorizes every row. */
(function(root,factory){
 'use strict';const node=typeof module==='object'&&module.exports;
 // A1.R4: Director membership comes from the generated registry view (js/director-registry.js), never a copy here.
 const api=factory(node?require('./director-registry.js'):root.PaperworldDirectorRegistry);
 if(node)module.exports=api;else root.PaperworldCloud=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(registry){
 'use strict';
 // A missing or malformed registry fails closed: every Director list is empty, so every Director call is refused.
 // A1.R4 membership check (identical in every consumer; tests/a1-r4-browser-registry.test.cjs): a list is used only if it
 // is an array of distinct registered Director ids; anything malformed or unknown empties it (fail closed).
 const directorMembers=(registry,key,extra=[])=>{try{const roster=registry?.directors,list=registry?.[key],none=Object.freeze([]);if(!Array.isArray(roster)||!Array.isArray(list))return none;const known=new Set(),out=[];for(const d of roster){if(!d||typeof d!=='object'||typeof d.id!=='string'||!/^[a-z][a-z0-9-]{1,40}$/.test(d.id)||known.has(d.id))return none;known.add(d.id)}for(const id of list){if(typeof id!=='string'||!(known.has(id)||extra.includes(id))||out.includes(id))return none;out.push(id)}return Object.freeze(out)}catch(_){return Object.freeze([])}};
 const PROPOSAL_DIRECTORS=new Set(directorMembers(registry,'proposalDirectorIds'));
 const DIRECTOR_CHATS=new Set(directorMembers(registry,'directChatIds'));
 // Matt's targets and the consent rule are ONE surface, validated together: every private target must require consent,
 // every consent entry must be a private target, and the consent list must be present and well formed (an empty list
 // is valid only when no target is private). When consent requirements cannot be established, Matt delegates to nobody.
 const MATT=(()=>{const none=Object.freeze({targets:Object.freeze([]),consent:new Set()});try{
  const targets=directorMembers(registry,'mattTargets',['auto']),consent=directorMembers(registry,'mattConsentIds');
  const raw=registry.mattConsentIds;
  if(!targets.length||!Array.isArray(raw)||raw.length!==consent.length)return none;
  const roster=new Map(registry.directors.map(d=>[d.id,d]));
  for(const id of targets){
   if(id==='auto')continue;
   const isPrivate=roster.get(id)?.private;
   if(typeof isPrivate!=='boolean'||isPrivate!==consent.includes(id))return none;
  }
  if(!consent.every(id=>targets.includes(id)))return none;
  return Object.freeze({targets,consent:new Set(consent)});
 }catch(_){return none}})();
 const MATT_TARGETS=MATT.targets,MATT_CONSENT=MATT.consent;
 const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
 const KEY='sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL';
 const TOKEN_STORAGE='paperworld-cloud-session-v1';
 const ROOMS=new Set(['town','workshop','pokemon','wellbeing','studio','shop','markets']);
 function createClient({fetcher=typeof fetch==='function'?fetch.bind(globalThis):null,storage=typeof localStorage!=='undefined'?localStorage:null}={}){
  if(!fetcher)throw Error('Network API unavailable');
  let session=null;
  try{const saved=storage?.getItem(TOKEN_STORAGE);if(saved){const v=JSON.parse(saved);if(v&&typeof v.access_token==='string'&&typeof v.refresh_token==='string')session=v}}catch(_){}
  const save=v=>{session=v;if(!storage)return;try{if(v)storage.setItem(TOKEN_STORAGE,JSON.stringify(v));else storage.removeItem(TOKEN_STORAGE)}catch(_){}};
  async function request(path,{method='GET',data,auth=false,extra={}}={}){
   const headers={'apikey':KEY,...extra};if(data!==undefined)headers['Content-Type']='application/json';
   if(auth){if(!session?.access_token)throw Error('Sign in to use cloud tasks');
    headers.Authorization='Bearer '+session.access_token}
   let response;
   try{response=await fetcher(BASE+path,{method,headers,body:data===undefined?undefined:JSON.stringify(data)})}
   catch(_){throw Error('Network unavailable. Your local tasks have not been changed.')}
   if(!response.ok){let detail='';try{const e=await response.json();detail=e.msg||e.message||e.error_description||e.error||''}catch(_){}
    throw Error((detail||'Cloud request failed')+' (HTTP '+response.status+')')}
   if(response.status===204)return null;
   const text=await response.text();return text?JSON.parse(text):null;
  }
  function accept(result){if(!result?.access_token||!result?.refresh_token)throw Error('No session returned; check your email to confirm this account');save({...result,expires_at:Date.now()+Number(result.expires_in||3600)*1000});return session}
  async function refresh(){
   if(!session?.refresh_token)throw Error('Sign in to use cloud tasks');
   try{const r=await request('/auth/v1/token?grant_type=refresh_token',{method:'POST',data:{refresh_token:session.refresh_token}});return accept(r)}
   catch(e){save(null);throw new Error('Your session expired. Please sign in again.')}
  }
  async function ensureAuth(){if(!session?.access_token)throw Error('Sign in first');if(!session.expires_at||session.expires_at<Date.now()+90000)await refresh()}
  async function login(email,password){const r=await request('/auth/v1/token?grant_type=password',{method:'POST',data:{email,password}});return accept(r)}
  async function signup(email,password){
   const r=await request('/auth/v1/signup',{method:'POST',data:{email,password},extra:{'Accept':'application/json'}});
   if(r?.access_token)accept(r);
   return !!session;
  }
  async function signout(){if(session?.access_token){try{await request('/auth/v1/logout',{method:'POST',auth:true})}catch(_){}}save(null)}
  const identity=()=>session?.user?.email||'Signed-in user';
  // Owner ID only; never expose an OAuth access token through the UI.
  const ownerId=()=>session?.user?.id||null;
  const signedIn=()=>!!session?.access_token;
  async function withAuth(path,opts={}){
   await ensureAuth();
   try{return await request(path,{...opts,auth:true})}
   catch(e){if(/HTTP 401/.test(e.message)){await refresh();return request(path,{...opts,auth:true})}throw e}
  }
  // Private writes bind the exact current session before starting a request.
  // Never silently retry a write with a different session after HTTP 401.
  async function daveOwnerWrite(owner,path,opts){
   await ensureAuth();
   if(ownerId()!==owner)throw Error('Owner changed');
   return request(path,{...opts,auth:true});
  }
  async function daveOwnerRows(table,fields,suffix=''){
   const owner=ownerId();if(!owner)throw Error('Sign in first');
   const rows=await withAuth('/rest/v1/'+table+'?select='+fields+'&owner_id=eq.'+encodeURIComponent(owner)+suffix);
   if(ownerId()!==owner||!Array.isArray(rows))throw Error('Private data unavailable');
   return rows;
  }
  async function daveCalendarDetails(){
   const [plans,settings]=await Promise.all([
    daveOwnerRows('paperworld_dave_calendar_v1','anchor_date,anchor_day,timezone,days,paused','&limit=2'),
    daveOwnerRows('paperworld_dave_reminder_settings_v1','enabled,lead_minutes','&limit=2').catch(()=>null)
   ]);
   if(plans.length>1||settings?.length>1)throw Error('Invalid calendar response');
   return {plan:plans[0]||null,reminder:settings===null?null:settings[0]||{enabled:false}};
  }
  const strengthFields='measured_on,muscle,method,left_n,right_n,target_left_n,notes,updated_at';
  const strengthPath='/rest/v1/paperworld_dave_strength_v1';
  async function listDaveStrength(){
   return daveOwnerRows('paperworld_dave_strength_v1',strengthFields,'&order=measured_on.desc,muscle.asc&limit=180');
  }
  async function saveDaveStrength(entry,{existing=false,expectedUpdatedAt=null}={}){
   const owner=ownerId();
   if(!owner||!/^\d{4}-\d{2}-\d{2}$/.test(entry?.measured_on||'')||!['quadriceps','hamstrings','hip_abductors'].includes(entry.muscle)||!['vald_dynamo_isometric_peak','other_isometric_peak'].includes(entry.method))throw Error('Invalid assessment');
   if(existing&&typeof expectedUpdatedAt!=='string')throw Error('Reload assessment first');
   const key={measured_on:entry.measured_on,muscle:entry.muscle,method:entry.method};
   const data=Object.fromEntries(['left_n','right_n','target_left_n','notes'].map(k=>[k,entry[k]]));
   const filter=Object.entries({...key,owner_id:owner,updated_at:expectedUpdatedAt}).map(([k,v])=>'&'+k+'=eq.'+encodeURIComponent(v)).join('');
   const rows=await daveOwnerWrite(owner,strengthPath+'?select='+strengthFields+(existing?filter:''),{method:existing?'PATCH':'POST',data:existing?data:{...key,...data},extra:{Prefer:'return=representation'}});
   if(ownerId()!==owner||!Array.isArray(rows)||rows.length!==1||Object.keys(key).some(k=>rows[0][k]!==key[k]))throw Error('Save not verified');
   return rows[0];
  }
  const daveLogFields='session_date,status,exercises,pain_before,pain_after,pain_next_day,swelling_next_day,notes,updated_at';
  const daveLogPath='/rest/v1/paperworld_dave_training_log_v1';
  async function listDaveTraining(){
   const owner=ownerId();if(!owner)throw Error('Sign in first');
   const rows=await withAuth(daveLogPath+'?select='+daveLogFields+'&owner_id=eq.'+encodeURIComponent(owner)+'&order=session_date.desc&limit=90');
   if(ownerId()!==owner||!Array.isArray(rows))throw Error('Training log unavailable');
   return rows;
  }
  async function getDaveTraining(date){
   if(!/^\d{4}-\d{2}-\d{2}$/.test(date||''))throw Error('Invalid session date');
   const rows=await daveOwnerRows('paperworld_dave_training_log_v1',daveLogFields,'&session_date=eq.'+encodeURIComponent(date)+'&limit=2');
   if(rows.length>1||rows.some(r=>r.session_date!==date))throw Error('Invalid training response');
   return rows[0]||null;
  }
  // A chat follow-up cannot change exercises, status, date, or original pain.
  async function updateDaveFollowup(draft,expectedUpdatedAt){
   const owner=ownerId(),date=draft?.session_date;
   if(!owner||!/^\d{4}-\d{2}-\d{2}$/.test(date||'')||typeof expectedUpdatedAt!=='string'||!expectedUpdatedAt)throw Error('Reload session first');
   const data={};
   if(Object.hasOwn(draft,'pain_next_day')){
    if(!Number.isInteger(draft.pain_next_day)||draft.pain_next_day<0||draft.pain_next_day>10)throw Error('Invalid pain');
    data.pain_next_day=draft.pain_next_day;
   }
   if(Object.hasOwn(draft,'swelling_next_day')){
    if(typeof draft.swelling_next_day!=='boolean')throw Error('Invalid swelling');
    data.swelling_next_day=draft.swelling_next_day;
   }
   if(!Object.keys(data).length)throw Error('No follow-up fields');
   const filter='&owner_id=eq.'+encodeURIComponent(owner)+'&session_date=eq.'+encodeURIComponent(date)+'&updated_at=eq.'+encodeURIComponent(expectedUpdatedAt)+'&status=neq.skipped';
   const rows=await daveOwnerWrite(owner,daveLogPath+'?select='+daveLogFields+filter,{method:'PATCH',data,extra:{Prefer:'return=representation'}});
   if(ownerId()!==owner||!Array.isArray(rows)||rows.length!==1||rows[0].session_date!==date||Object.keys(data).some(k=>rows[0][k]!==data[k]))throw Error('Follow-up not verified');
   return rows[0];
  }
  async function saveDaveTraining(entry,{existing=false,expectedUpdatedAt=null}={}){
   const owner=ownerId();if(!owner||!/^\d{4}-\d{2}-\d{2}$/.test(entry?.session_date||''))throw Error('Invalid session');
   const date=entry.session_date;
   const data=Object.fromEntries(['status','exercises','pain_before','pain_after','pain_next_day','swelling_next_day','notes'].map(k=>[k,entry[k]]));
   if(existing&&typeof expectedUpdatedAt!=='string')throw Error('Reload session first');
   const filter='&owner_id=eq.'+encodeURIComponent(owner)+'&session_date=eq.'+encodeURIComponent(date)+'&updated_at=eq.'+encodeURIComponent(expectedUpdatedAt||'');
   const rows=await daveOwnerWrite(owner,daveLogPath+'?select='+daveLogFields+(existing?filter:''),{method:existing?'PATCH':'POST',data:existing?data:{session_date:date,...data},extra:{Prefer:'return=representation'}});
   if(ownerId()!==owner||!Array.isArray(rows)||rows.length!==1||rows[0].session_date!==date)throw Error('Save not verified; reload first');
   return rows[0];
  }
  const fields='id,owner_id,room,title,notes,status,created_at,local_task_id';
  async function list(room){
   if(room&&!ROOMS.has(room))throw Error('Invalid room');
   const filter=room?'&room=eq.'+encodeURIComponent(room):'';
   return withAuth('/rest/v1/paperworld_tasks?select='+fields+filter+'&order=created_at.desc&limit=2000');
  }
  async function add(room,title,notes='',local_task_id=null){
   title=String(title||'').trim().slice(0,160);notes=String(notes||'').slice(0,1500);
   if(!ROOMS.has(room)||!title)throw Error('Project and title required');
   const payload={room,title,notes,status:'todo'};
   if(local_task_id!==null){const source=String(local_task_id);if(!source||source.length>120)throw Error('Invalid local task ID');payload.local_task_id=source}
   const rows=await withAuth('/rest/v1/paperworld_tasks?select='+fields,{method:'POST',data:payload,extra:{Prefer:'return=representation'}});
   return rows[0];
  }
  async function update(id,patch){
   if(!/^[0-9a-f-]{36}$/i.test(id))throw Error('Invalid task ID');
   const permitted={};
   if(Object.prototype.hasOwnProperty.call(patch,'title')){const t=String(patch.title||'').trim().slice(0,160);if(!t)throw Error('Title required');permitted.title=t}
   if(Object.prototype.hasOwnProperty.call(patch,'notes'))permitted.notes=String(patch.notes||'').slice(0,1500);
   if(Object.prototype.hasOwnProperty.call(patch,'status')){if(!['todo','doing','done'].includes(patch.status))throw Error('Invalid status');permitted.status=patch.status}
   if(!Object.keys(permitted).length)throw Error('No changes');
   const rows=await withAuth('/rest/v1/paperworld_tasks?id=eq.'+encodeURIComponent(id)+'&select='+fields,{method:'PATCH',data:permitted,extra:{Prefer:'return=representation'}});
   if(!rows.length)throw Error('Task not found or not accessible');return rows[0];
  }
  // Owner-removed work items: hidden from the owner's lists only (RLS, own rows).
  const ITEM_KEY=/^[a-z-]{2,24}:[A-Za-z0-9_.:-]{1,120}$/;
  async function listDismissed(){
   const rows=await withAuth('/rest/v1/paperworld_dismissed_items_v1?select=item_key&limit=1000');
   return Array.isArray(rows)?rows.map(r=>r.item_key).filter(k=>ITEM_KEY.test(k)):[];
  }
  async function dismissItem(key){
   if(!ITEM_KEY.test(key||''))throw Error('Invalid item');
   await withAuth('/rest/v1/paperworld_dismissed_items_v1',{method:'POST',data:{item_key:key},
    extra:{Prefer:'resolution=ignore-duplicates,return=minimal'}});
   return true;
  }
  // Phone notifications: this device's Web Push subscription (own row, RLS).
  async function savePushSubscription({endpoint,p256dh,auth}={}){
   if(!/^https:\/\/[A-Za-z0-9.-]+\//.test(endpoint||'')||String(endpoint).length>1000||
    !/^[A-Za-z0-9_-]{80,100}$/.test(p256dh||'')||!/^[A-Za-z0-9_-]{16,30}$/.test(auth||''))throw Error('Invalid subscription');
   await withAuth('/rest/v1/paperworld_push_subscriptions_v1',{method:'POST',data:{endpoint,p256dh,auth},
    extra:{Prefer:'resolution=ignore-duplicates,return=minimal'}});
   return true;
  }
  async function deletePushSubscription(endpoint){
   if(!/^https:\/\//.test(endpoint||''))throw Error('Invalid subscription');
   await withAuth('/rest/v1/paperworld_push_subscriptions_v1?endpoint=eq.'+encodeURIComponent(endpoint),{method:'DELETE'});
   return true;
  }
  // Directors' weekly ideas (own rows only) and the owner's one-time answer.
  async function listProposals(){
   const rows=await withAuth('/rest/v1/paperworld_proposals_v1?select=id,director_id,title,why,task,created_at&status=eq.proposed&order=created_at.desc&limit=10');
   return (Array.isArray(rows)?rows:[]).filter(r=>/^[0-9a-f-]{36}$/i.test(r.id)&&
    PROPOSAL_DIRECTORS.has(r.director_id))
    .map(r=>({id:r.id,directorId:r.director_id,title:String(r.title).slice(0,80),why:String(r.why).slice(0,200),task:String(r.task).slice(0,400)}));
  }
  // James's shop: his research journal and products (owner's own rows, read-only).
  async function listShopResearch(){
   const rows=await withAuth('/rest/v1/paperworld_shop_research_v1?select=day,note,confidence&order=day.desc&limit=7');
   return (Array.isArray(rows)?rows:[]).filter(r=>/^\d{4}-\d{2}-\d{2}$/.test(r.day)&&r.note&&typeof r.note==='object').map(r=>({day:r.day,
    confidence:Math.max(1,Math.min(5,Number(r.confidence)||1)),niche:String(r.note.niche||'').slice(0,80),product:String(r.note.product||'').slice(0,120),
    channel:['etsy','own_shop','other'].includes(r.note.channel)?r.note.channel:'etsy',why:String(r.note.why||'').slice(0,300),
    evidence:(Array.isArray(r.note.evidence)?r.note.evidence:[]).map(e=>String(e).slice(0,160)).slice(0,4)}));
  }
  async function listShopProducts(){
   const rows=await withAuth('/rest/v1/paperworld_shop_products_v1?select=slug,status,spec,created_at&order=created_at.desc&limit=12');
   return (Array.isArray(rows)?rows:[]).filter(r=>/^[a-z0-9-]{3,60}$/.test(r.slug||'')).map(r=>({slug:r.slug,
    status:['spec','listing','listed','live','failed'].includes(r.status)?r.status:'spec',title:String(r.spec?.title||r.slug).slice(0,60),
    price:Number(r.spec?.price_eur)||null,template:String(r.spec?.template||'')}));
  }
  // Mike: the owner's holdings and his daily notes (owner's own rows, private).
  async function listMikeHoldings(){
   const rows=await withAuth('/rest/v1/paperworld_mike_holdings_v1?select=symbol,name,quantity,avg_price,currency&order=name.asc&limit=40');
   return (Array.isArray(rows)?rows:[]).filter(r=>/^[A-Z0-9][A-Z0-9.=^-]{0,19}$/.test(r.symbol||'')).map(r=>({symbol:r.symbol,
    name:String(r.name||r.symbol).slice(0,60),quantity:Number(r.quantity)||0,avgPrice:Number(r.avg_price)||null,
    currency:['EUR','USD','GBP'].includes(r.currency)?r.currency:'EUR'}));
  }
  async function listMikeDays(){
   const rows=await withAuth('/rest/v1/paperworld_mike_daily_v1?select=day,total_eur,change_eur,change_pct,lines&order=day.desc&limit=7');
   return (Array.isArray(rows)?rows:[]).filter(r=>/^\d{4}-\d{2}-\d{2}$/.test(r.day)).map(r=>({day:r.day,total:Number(r.total_eur)||0,
    change:Number(r.change_eur)||0,pct:Number(r.change_pct)||0,lines:(Array.isArray(r.lines)?r.lines:[]).slice(0,40).map(l=>({
     symbol:String(l?.symbol||'').slice(0,20),name:String(l?.name||'').slice(0,60),pct:Number(l?.pct)||0,value:Number(l?.value)||0,
     sinceBuy:Number.isFinite(Number(l?.sinceBuy))&&l?.sinceBuy!==null?Number(l.sinceBuy):null}))}));
  }
  // Mike live: the owner's holdings at the latest public prices (read-only).
  async function mikeLive(){
   await ensureAuth();
   const r=await fetcher(BASE+'/functions/v1/mike-watch',{method:'POST',redirect:'error',
    headers:{apikey:KEY,Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:'{"live":true}'});
   const d=await r.json().catch(()=>null);
   if(!r.ok||!d||d.state!=='live')return d?.state==='no_holdings'?{state:'no_holdings'}:null;
   return {at:String(d.at||''),total:Number(d.total)||0,change:Number(d.change)||0,changePct:Number(d.changePct)||0,open:d.open===true,
    lines:(Array.isArray(d.lines)?d.lines:[]).slice(0,40).map(l=>({name:String(l?.name||'').slice(0,60),symbol:String(l?.symbol||'').slice(0,20),
     price:Number(l?.price)||0,currency:['EUR','USD','GBP'].includes(l?.currency)?l.currency:'EUR',pct:Number(l?.pct)||0,value:Number(l?.value)||0,
     sinceBuy:l?.sinceBuy==null?null:Number(l.sinceBuy)}))};
  }
  // Luna (L5): the owner's own verified health records (RLS: owner read only).
  const LUNA_UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const LUNA_PAGE=500,LUNA_MAX_PAGES=30;
  // Bounded pagination over a TOTAL order. The server may cap a page below what was asked
  // (max rows), so the end is only proven by an empty page; hitting the bound is "incomplete".
  async function lunaPaged(owner,table,fields,filter,order,max){
   const rows=[];let offset=0;
   for(let page=0;page<LUNA_MAX_PAGES;page++){
    const want=Math.max(1,Math.min(LUNA_PAGE,max-rows.length));
    const got=await daveOwnerRows(table,fields,filter+'&order='+order+'&limit='+want+'&offset='+offset);
    if(ownerId()!==owner)throw Error('Owner changed');
    if(!got.length)return {rows,complete:true};
    if(rows.length>=max)return {rows,complete:false};   // the probe found more rows than the bound
    rows.push(...got.slice(0,max-rows.length));offset+=got.length;
   }
   return {rows,complete:false};
  }
  async function lunaHealth(){
   const owner=ownerId();if(!owner)throw Error('Sign in first');
   const failed=[],complete={};
   // Each section fails on its own and is reported; an owner change aborts everything.
   const part=async(name,table,fields,filter,order,max)=>{
    try{const r=await lunaPaged(owner,table,fields,filter,order,max);complete[name]=r.complete;return r.rows}
    catch(e){if(ownerId()!==owner)throw Error('Owner changed');failed.push(name);complete[name]=false;return null}};
   const INS='id,kind,workflow,run_id,run_attempt,head_sha,generated_at,sources,summary,derived_summary,checks_count,applied,skip_reason,artifact_digest_verified,ingested_at';
   const [inspections,watermarks,findings,transitions,causes,snapshots]=await Promise.all([
    part('inspections','paperworld_luna_inspections_v1',INS,'','generated_at.desc,id.asc',60),
    part('watermarks','paperworld_luna_watermarks_v1','kind,generated_at,run_id,run_attempt,inspection_id','','kind.asc',4),
    part('findings','paperworld_luna_findings_v1','id,kind,check_id,area,repo,status,state,reason,is_current_cause,coverage,occurrences,first_seen_at,last_seen_at,last_evaluated_at,resolved_at,last_inspection_id','','last_seen_at.desc,id.asc',2000),
    part('transitions','paperworld_luna_finding_transitions_v1','id,finding_id,from_status,to_status,cause,reason,inspection_id,observed_at','','observed_at.desc,id.desc',120),
    part('causes','paperworld_luna_cause_changes_v1','id,kind,check_id,from_reason,to_reason,observed_at','','observed_at.desc,id.desc',40),
    part('snapshots','paperworld_luna_snapshots_v1','id,generated_at,events,countries,countries_without_events,audit_published,baseline_events,history','','generated_at.desc,id.asc',60)]);
   const uuid=x=>typeof x==='string'&&LUNA_UUID.test(x);
   // The CURRENT reports are fetched by their exact watermark ids, never guessed from history.
   const currentIds=[...new Set((watermarks||[]).map(w=>w.inspection_id).filter(uuid))];
   const current=currentIds.length?await part('current','paperworld_luna_inspections_v1',INS,'&id=in.('+currentIds.join(',')+')','id.asc',4):[];
   const ids=[...new Set([...currentIds,...(findings||[]).filter(f=>f.status!=='resolved').map(f=>f.last_inspection_id).filter(uuid)])].slice(0,12);
   const in_='&inspection_id=in.('+ids.join(',')+')';
   const [checks,derived]=ids.length?await Promise.all([
    part('checks','paperworld_luna_checks_v1','inspection_id,check_id,area,repo,status,state,reason,evidence,finding_use,finding_use_reason',in_,'inspection_id.asc,check_id.asc',ids.length*400),
    part('derived','paperworld_luna_derived_checks_v1','inspection_id,check_id,state,reason,evidence',in_,'inspection_id.asc,check_id.asc',ids.length*4)]):[[],[]];
   if(!ids.length){complete.checks=true;complete.derived=true}
   if(ownerId()!==owner)throw Error('Owner changed');
   return {inspections,watermarks,current,findings,transitions,causes,snapshots,checks,derived,complete,failed};
  }
  // Manual sync only: the server verifies the owner, the artifacts and its own rate limit.
  // Bound to the owner who pressed the button; never retried with another session.
  const LUNA_SYNC_STATES=new Set(['applied','duplicate','stored_not_applied','already_stored','deferred','rejected']);
  const lunaCode=v=>typeof v==='string'&&/^[a-z0-9_.:-]{1,60}$/i.test(v)?v:null;
  async function lunaSync(owner){
   try{await ensureAuth()}catch(_){return {state:'session'}}
   if(!owner||ownerId()!==owner)return {state:'owner_changed'};
   const token=session.access_token;
   let r;
   try{r=await fetcher(BASE+'/functions/v1/paperworld-luna-health',{method:'POST',redirect:'error',
    headers:{apikey:KEY,Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{"action":"ingest"}'})}
   catch(_){return {state:'network'}}
   const d=await r.json().catch(()=>null);
   if(r.status===429)return {state:'rate_limited'};
   if(r.status===401)return {state:'session'};
   if(r.status===403)return {state:'forbidden'};
   if(r.status===503)return {state:'unavailable',error:lunaCode(d?.error)};
   if(!r.ok||!d||d.state!=='done'||!Array.isArray(d.results))return {state:'failed'};
   return {state:'done',results:d.results.slice(0,40).map(x=>({workflow:lunaCode(x?.workflow)||'unknown',
    runId:Number.isSafeInteger(x?.runId)?x.runId:null,state:LUNA_SYNC_STATES.has(x?.state)?x.state:'rejected',
    error:lunaCode(x?.error)||(LUNA_SYNC_STATES.has(x?.state)?null:'unknown_state')}))};
  }
  // Owner triage only: acknowledged / in_progress, through the owner-bound write helper (no retry).
  async function lunaSetFindingStatus(owner,id,status){
   if(!owner||!LUNA_UUID.test(id||'')||!['acknowledged','in_progress'].includes(status))throw Error('Invalid request');
   return daveOwnerWrite(owner,'/rest/v1/rpc/paperworld_luna_set_finding_status_v1',{method:'POST',data:{p_finding:id,p_status:status}});
  }
  // Luna L8: a verified, active finding -> ONE Developer task in the V5 engine, stopped at `planned`.
  // Preview first (read-only); create only with the digest of the exact preview the owner confirmed.
  // Owner-bound, never retried; the database decides eligibility, dedupe and staleness.
  const LUNA_DIGEST=/^[0-9a-f]{64}$/;
  const lunaTaskError=e=>{const m=String(e?.message||'').match(/luna_[a-z_]+(?::[a-z_]+)?/);return {state:'error',code:m?m[0]:'unavailable'}};
  async function lunaFindingTasks(){
   const owner=ownerId();if(!owner)throw Error('Sign in first');
   const links=await daveOwnerRows('paperworld_luna_finding_tasks_v1','finding_id,mission_id,created_at','&order=created_at.desc,id.desc&limit=200');
   const ids=[...new Set(links.map(l=>l.mission_id).filter(x=>LUNA_UUID.test(x||'')))].slice(0,200);
   const missions=ids.length?await daveOwnerRows('paperworld_autonomous_missions_v5','id,status','&id=in.('+ids.join(',')+')&limit=200'):[];
   if(ownerId()!==owner)throw Error('Owner changed');
   const status=new Map(missions.map(m=>[m.id,m.status]));
   return links.filter(l=>status.has(l.mission_id)).map(l=>({findingId:l.finding_id,missionId:l.mission_id,status:status.get(l.mission_id),createdAt:l.created_at}));
  }
  // Exact, uncapped answer for ONE finding (used to settle an uncertain create): is there an active
  // Luna task for it right now? Filtered in the database by the finding id the mission carries —
  // never inferred from the absence of a row in a bounded list.
  async function lunaFindingTaskFor(findingId){
   const owner=ownerId();if(!owner)throw Error('Sign in first');
   if(!LUNA_UUID.test(findingId||''))throw Error('Invalid request');
   const rows=await daveOwnerRows('paperworld_autonomous_missions_v5','id,status',
    '&policy->>source=eq.luna_finding&policy->>findingId=eq.'+findingId.toLowerCase()+'&status=not.in.(completed,failed,cancelled)&order=created_at.desc&limit=1');
   if(ownerId()!==owner)throw Error('Owner changed');
   const row=rows[0];
   if(row!==undefined&&(!LUNA_UUID.test(row?.id||'')||typeof row.status!=='string'))throw Error('Invalid response');
   return row?{state:'found',task:{findingId:findingId.toLowerCase(),missionId:row.id,status:row.status}}:{state:'none'};
  }
  async function lunaTaskPreview(owner,id){
   if(!owner||!LUNA_UUID.test(id||''))throw Error('Invalid request');
   try{return await daveOwnerWrite(owner,'/rest/v1/rpc/paperworld_luna_finding_task_preview_v1',{method:'POST',data:{p_finding:id}})}
   catch(e){if(e?.message==='Owner changed')throw e;return lunaTaskError(e)}
  }
  async function lunaCreateTask(owner,id,digest){
   if(!owner||!LUNA_UUID.test(id||'')||!LUNA_DIGEST.test(digest||''))throw Error('Invalid request');
   try{return await daveOwnerWrite(owner,'/rest/v1/rpc/paperworld_luna_create_finding_task_v1',{method:'POST',data:{p_finding:id,p_digest:digest}})}
   catch(e){
    if(e?.message==='Owner changed')throw e;
    // Only an explicit refusal from the database proves nothing was created. A network error, a
    // timeout, a 5xx or any other failure may have happened AFTER the commit: the caller must
    // reconcile against the database (lunaFindingTaskFor, an exact lookup) before offering another attempt.
    const r=lunaTaskError(e);return r.code==='unavailable'?{state:'uncertain'}:r;
   }
  }
  // Luna L9: the finding's chain (task -> PR -> merge -> deployed commit -> resolution), read only.
  const LUNA_STAGES=new Set(['pr_unverified','merged_verified','source_verified','deployed_verified','resolved_verified','resolved_candidate','resolved_unattributed','regressed']);
  async function lunaFindingChain(owner,id){
   if(!owner||!LUNA_UUID.test(id||''))throw Error('Invalid request');
   try{return await daveOwnerWrite(owner,'/rest/v1/rpc/paperworld_luna_finding_chain_v1',{method:'POST',data:{p_finding:id}})}
   catch(e){if(e?.message==='Owner changed')throw e;return lunaTaskError(e)}
  }
  // Luna L9: the owner asks the verifier to check ONE pull request for ONE finding. The server reads
  // GitHub (GET only) and the database records a stage; it never resolves a finding. Owner-bound, never retried.
  async function lunaVerifyFix(owner,id,prNumber){
   if(!owner||!LUNA_UUID.test(id||'')||!Number.isSafeInteger(prNumber)||prNumber<1||prNumber>100000000)throw Error('Invalid request');
   try{await ensureAuth()}catch(_){return {state:'session'}}
   if(ownerId()!==owner)return {state:'owner_changed'};
   let r;
   try{r=await fetcher(BASE+'/functions/v1/paperworld-luna-verify',{method:'POST',redirect:'error',
    headers:{apikey:KEY,Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({action:'verify',findingId:id.toLowerCase(),prNumber})})}
   catch(_){return {state:'network'}}
   const d=await r.json().catch(()=>null);
   if(r.status===429)return {state:'rate_limited'};
   if(r.status===401)return {state:'session'};
   if(r.status===403)return {state:'forbidden'};
   if(r.status===404)return {state:'not_found'};
   if(r.status===409)return {state:'refused',code:lunaCode(d?.error)||'refused'};
   if(!r.ok||!d||d.state!=='recorded'||!LUNA_STAGES.has(d.stage))return {state:'unavailable'};
   return {state:'recorded',stage:d.stage,reason:lunaCode(d.reason)||'unknown',
    attribution:d.attribution==='task_produced'?'task_produced':'owner_linked',
    evidenceKind:['deployed_commit','source_checkout'].includes(d.evidenceKind)?d.evidenceKind:null};
  }
  // Luna L6: the owner's monitoring status (read-only) and the SAFETY controls only.
  // Activation approvals (dry run / live) are deliberately not callable from the app.
  async function lunaMonitor(){
   const owner=ownerId();if(!owner)throw Error('Sign in first');
   const [settings,notifications,pending,runs,evaluations]=await Promise.all([
    daveOwnerRows('paperworld_luna_monitor_settings_v1','mode,paused,killed,epoch,baseline_at,dry_run_approved_at,dry_run_until,live_approved_at','&limit=1'),
    daveOwnerRows('paperworld_luna_monitor_notifications_v1','id,mode,day,text,event_count,created_at','&order=created_at.desc,id.desc&limit=10'),
    daveOwnerRows('paperworld_luna_monitor_events_v1','id,epoch,evidence_status','&delivery=eq.pending&limit=50'),
    daveOwnerRows('paperworld_luna_monitor_runs_v1','outcome,mode,detected,delivered,held,started_at','&order=started_at.desc,id.desc&limit=14'),
    daveOwnerRows('paperworld_luna_monitor_evaluations_v1','epoch,inspection_id,kind,generated_at,evaluated_at','&order=evaluated_at.desc,inspection_id.asc&limit=50')]);
   if(ownerId()!==owner)throw Error('Owner changed');
   return {settings:settings[0]||null,notifications,pending,runs,evaluations};
  }
  // Luna L6.1: the automatic report pipeline (read-only status) and its kill switch only.
  // Enabling it is the owner's separate approval and is deliberately not callable from the app.
  async function lunaPipeline(){
   const owner=ownerId();if(!owner)throw Error('Sign in first');
   const [settings,days,scheduled]=await Promise.all([
    daveOwnerRows('paperworld_luna_pipeline_settings_v1','mode,killed,enabled_at','&limit=1'),
    daveOwnerRows('paperworld_luna_pipeline_days_v1','day,state,attempts,last_attempt_at,data_health,app_inspection,data_health_usable,app_inspection_usable,last_error,finished_at','&order=day.desc&limit=7'),
    daveOwnerRows('paperworld_luna_inspections_v1','kind,run_id,run_attempt,generated_at,ingested_at,applied,artifact_digest_verified','&event=eq.schedule&order=generated_at.desc,id.asc&limit=10')]);
   if(ownerId()!==owner)throw Error('Owner changed');
   return {settings:settings[0]||null,days,scheduled};
  }
  async function lunaPipelineControl(owner,action){
   if(!owner||action!=='kill')throw Error('Invalid request');
   return daveOwnerWrite(owner,'/rest/v1/rpc/paperworld_luna_pipeline_control_v1',{method:'POST',data:{p_action:'kill'}});
  }
  async function lunaMonitorControl(owner,action){
   if(!owner||!['pause','resume','kill'].includes(action))throw Error('Invalid request');
   return daveOwnerWrite(owner,'/rest/v1/rpc/paperworld_luna_monitor_control_v1',{method:'POST',data:{p_action:action}});
  }
  // James's shop: turn an approved idea into a product (server checks it all).
  async function shopBuild(proposalId){
   if(!/^[0-9a-f-]{36}$/i.test(proposalId||''))throw Error('Invalid proposal');
   await ensureAuth();
   const r=await fetcher(MATT_ORIGIN+'/shop/build',{method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify({proposalId})});
   let data={};try{data=await r.json()}catch(_){}
   if(!r.ok)throw Error(data.error||'shop_build_failed');
   return data;
  }
  async function decideProposal(id,accept){
   if(!/^[0-9a-f-]{36}$/i.test(id||''))throw Error('Invalid proposal');
   return withAuth('/rest/v1/rpc/paperworld_decide_proposal',{method:'POST',data:{p_id:id,p_accept:accept===true}});
  }
  async function restoreItem(key){
   if(!ITEM_KEY.test(key||''))throw Error('Invalid item');
   await withAuth('/rest/v1/paperworld_dismissed_items_v1?item_key=eq.'+encodeURIComponent(key),{method:'DELETE'});
   return true;
  }
  async function remove(id){if(!/^[0-9a-f-]{36}$/i.test(id))throw Error('Invalid task ID');await withAuth('/rest/v1/paperworld_tasks?id=eq.'+encodeURIComponent(id),{method:'DELETE'})}
  function prepareImport(localTasks,remoteTasks){
   if(!Array.isArray(localTasks)||!Array.isArray(remoteTasks))throw Error('Invalid task lists');
   const known=new Set(remoteTasks.map(t=>t.local_task_id).filter(Boolean));
   const incoming=[];let duplicates=0;
   for(const t of localTasks){if(!t||!ROOMS.has(t.room)||typeof t.id!=='string'||t.id.length>120)continue;
    if(known.has(t.id)){duplicates++;continue}
    if(typeof t.title!=='string'||!t.title.trim())continue;
    incoming.push(t);known.add(t.id);
   }
   return {incoming,duplicates};
  }
  async function importTasks(localTasks){
   const current=await list();
   const {incoming,duplicates}=prepareImport(localTasks,current);
   if(incoming.length>2000)throw Error('Too many tasks to import');
   let imported=0,skipped=duplicates;
   // Fail safely on partial imports: existing local_task_id uniques prevent duplicates on retry.
   for(const t of incoming){
    try{const made=await add(t.room,t.title,t.notes||'',t.id);
     if(t.status==='doing'||t.status==='done')await update(made.id,{status:t.status});imported++;
    }catch(e){if(/duplicate key|unique constraint|HTTP 409/i.test(e.message)){skipped++;continue}
     throw Error('Import stopped after '+imported+' tasks; originals untouched. '+e.message)}
   }
   return {imported,skipped};
  }

  // Owner-only Director Memory review, read-only. RLS is enforced in
  // Supabase; agents cannot gain additional permissions from this method.
  const directorMemoryFields='id,project_id,kind,status,title,body,source_type,source_ref,observed_at,version,sensitivity';
  async function listDirectorMemory(projectId){
   if(!ROOMS.has(projectId))throw Error('Invalid Director Memory project');
   const query='/rest/v1/paperworld_director_memory?select='+directorMemoryFields+
    '&project_id=eq.'+encodeURIComponent(projectId)+
    '&order=observed_at.desc,id.asc&limit=100';
   const rows=await withAuth(query);
   if(!Array.isArray(rows)||rows.length>100||
    rows.some(row=>row?.project_id!==projectId))
    throw Error('Invalid private Director Memory response');
   return rows;
  }

  // Auth API re-check before enabling any owner decision: the bearer token
  // must represent an actual Supabase Auth user, not just a cached UI session.
  // PostgREST owner RLS remains the authoritative per-row permission check.
  async function verifiedMemoryReviewer(){
   const user=await withAuth('/auth/v1/user');
   const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
   if(!user||!uuid.test(user.id||'')||
    (session?.user?.id&&user.id!==session.user.id))
    throw Error('Supabase Auth identity could not be verified; sign in again');
   return user.id;
  }

  // Owner-selected ChatGPT export excerpts are always proposed, never approved.
  // The browser cannot impersonate an owner or grant itself review status.
  async function proposeDirectorHistory({projectId,records}={}){
   if(!['workshop','pokemon','studio','wellbeing'].includes(projectId)||
      !Array.isArray(records)||records.length<1||records.length>40)
    throw Error('Invalid private history import');
   await verifiedMemoryReviewer();
   const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
   let imported=0,skipped=0;
   for(const item of records){
    if(item?.project_id!==projectId||item.status!=='proposed'||
     item.kind!=='work_history'||item.source_type!=='conversation'||
     item.sensitivity!=='private'||item.version!==1||
     typeof item.source_ref!=='string'||
     !/^chatgpt-export:[0-9a-f-]{36}:[0-9]{1,6}$/i.test(item.source_ref)||
     !UUID.test(item.source_ref.split(':')[1])||
     typeof item.title!=='string'||!item.title.trim()||item.title.length>140||
     typeof item.body!=='string'||!item.body.trim()||item.body.length>4000||
     typeof item.observed_at!=='string'||!Number.isFinite(Date.parse(item.observed_at)))
     throw Error('Malformed private history excerpt');
    const exists=await withAuth('/rest/v1/paperworld_director_memory?select=id'+
     '&project_id=eq.'+encodeURIComponent(projectId)+
     '&source_ref=eq.'+encodeURIComponent(item.source_ref)+'&limit=1');
    if(!Array.isArray(exists)||exists.length>1)
     throw Error('History duplication check failed');
    if(exists.length){skipped++;continue}
    // Explicitly whitelist columns; never accept owner_id/status=approved.
    const data={project_id:projectId,kind:'work_history',status:'proposed',
     title:item.title,body:item.body,source_type:'conversation',
     source_ref:item.source_ref,observed_at:item.observed_at,
     version:1,sensitivity:'private'};
    await withAuth('/rest/v1/paperworld_director_memory',{
     method:'POST',data,extra:{Prefer:'return=minimal'}});
    imported++;
   }
   return {imported,skipped};
  }

  // Explicit user-directed decision for exactly one proposed memory.
  // Requires installed audited migration; each call verifies live Auth identity.
  // The browser sends only the status column. PostgreSQL RLS and an append-
  // only trigger log become the authority when the migration is applied.
  async function reviewDirectorMemory({projectId,entryId,decision}={}){
   if(!ROOMS.has(projectId)||!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(entryId||'')||
    !['approved','rejected'].includes(decision))
    throw Error('Invalid Director Memory review');
   await verifiedMemoryReviewer();
   const query='/rest/v1/paperworld_director_memory?select=id,project_id,status,reviewed_at'+
    '&id=eq.'+encodeURIComponent(entryId)+'&project_id=eq.'+encodeURIComponent(projectId)+
    '&status=eq.proposed';
   const result=await withAuth(query,{method:'PATCH',data:{status:decision},
    extra:{Prefer:'return=representation'}});
   if(!Array.isArray(result)||result.length!==1||result[0]?.id!==entryId||
    result[0]?.project_id!==projectId||result[0]?.status!==decision)
    throw Error('Review not applied; refresh to confirm current status');
   return Object.freeze({id:entryId,projectId,status:decision});
  }

  // Exactly the owner-reviewed, private 2026-11-16 import; no unrelated proposals.
  // Preview and approval are separate deliberate UI actions.
  const IMPORT_SOURCE='chat-summary:2026-11-16';
  const IMPORT_PROJECTS=['workshop','pokemon','studio','wellbeing'];
  async function previewImportedDirectorMemory(){
   await verifiedMemoryReviewer();
   const groups=[];const ids=new Set();
   for(const projectId of IMPORT_PROJECTS){
    const rows=await listDirectorMemory(projectId);
    const selected=rows.filter(row=>row.status==='proposed'&&
     row.source_type==='conversation'&&row.source_ref===IMPORT_SOURCE);
    for(const item of selected){
     if(typeof item.id!=='string'||ids.has(item.id)||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(item.id)||
      typeof item.title!=='string'||!item.title.trim())
      throw Error('Invalid memory import preview');
     ids.add(item.id);
    }
    groups.push({projectId,items:selected.map(item=>({id:item.id,title:item.title,
     sensitivity:item.sensitivity}))});
   }
   if(ids.size>40)throw Error('Import batch exceeds allowed size');
   return {groups,total:ids.size,ids:[...ids]};
  }
  async function approveImportedDirectorMemory(preview){
   if(!preview||!Array.isArray(preview.ids)||preview.total!==preview.ids.length||
      preview.total<1||preview.total>40||new Set(preview.ids).size!==preview.ids.length)
    throw Error('Invalid owner batch selection');
   await verifiedMemoryReviewer();
   // Reload the exact owner-visible preview before committing. Any change aborts.
   const current=await previewImportedDirectorMemory();
   if(current.total!==preview.total||
    current.ids.some(id=>!preview.ids.includes(id)))
    throw Error('Memory preview changed. Inspect the new selection.');
   const result=await withAuth('/rest/v1/rpc/paperworld_approve_imported_director_memories',{
    method:'POST',data:{p_ids:preview.ids}});
   if(result!==preview.total)
    throw Error('Approval count not verified; refresh owner memory');
   return {approved:result};
  }

  const missionFields='id,source_task_id,project_room,repository,title,brief,mode,status,created_at,updated_at';
  async function listMissions(){
   return withAuth('/rest/v1/paperworld_missions?select='+missionFields+'&order=created_at.desc&limit=500');
  }
  async function createMission(data){
   if(!data||!['town','workshop'].includes(data.project_room))throw Error('Unsupported mission room');
   const expected=data.project_room==='workshop'?'mr-tanq/concerts':'mr-tanq/paperworld';
   if(data.repository!==expected||data.mode!=='analysis_only')throw Error('Invalid mission permissions');
   const title=String(data.title||'').trim().slice(0,160),brief=String(data.brief||'').trim();
   if(!title||!brief||brief.length>6000)throw Error('Invalid mission brief');
   const source_task_id=String(data.source_task_id||'');
   if(!/^[0-9a-f-]{36}$/i.test(source_task_id))throw Error('Source task required');
   const rows=await withAuth('/rest/v1/paperworld_missions?select='+missionFields,{
    method:'POST',data:{source_task_id,project_room:data.project_room,repository:expected,title,brief,mode:'analysis_only',status:'draft'},
    extra:{Prefer:'return=representation'}
   });
   return rows[0];
  }
  async function setMissionStatus(id,status){
   if(!/^[0-9a-f-]{36}$/i.test(id)||!['draft','ready_for_review','cancelled'].includes(status))throw Error('Invalid mission');
   const rows=await withAuth('/rest/v1/paperworld_missions?id=eq.'+encodeURIComponent(id)+'&select='+missionFields,{
    method:'PATCH',data:{status},extra:{Prefer:'return=representation'}
   });
   if(!rows.length)throw Error('Mission not found');return rows[0];
  }
  async function deleteMission(id){
   if(!/^[0-9a-f-]{36}$/i.test(id))throw Error('Invalid mission ID');
   await withAuth('/rest/v1/paperworld_missions?id=eq.'+encodeURIComponent(id),{method:'DELETE'});
  }
  const agentStore=()=>{const module=typeof globalThis!=='undefined'?globalThis.PaperworldAgentStore:null;if(!module)throw Error('Agent store not loaded');return module.create({transport:withAuth})};
  async function getAgentThread(agentId,createIfMissing=false){
   const store=agentStore();
   const previous=await store.threads();
   let thread=previous.find(t=>t.agent_id===agentId);
   if(!thread&&createIfMissing){
    try{thread=(await store.start(agentId))[0]}
    catch(e){if(!/409|duplicate|unique/i.test(e.message))throw e;thread=(await store.threads()).find(t=>t.agent_id===agentId)}
   }
   if(!thread&&createIfMissing)throw Error('Could not find your private conversation thread');
   return thread;
  }
  async function agentMessages(agentId){
   const thread=await getAgentThread(agentId);
   return thread?agentStore().history(thread.id):[];
  }
  async function sendAgentNote(agentId,text){
   const thread=await getAgentThread(agentId,true);
   return agentStore().say(thread.id,text);
  }
  async function askDirector(agentId,message,{saveNote=true}={}){
   if(!DIRECTOR_CHATS.has(agentId))throw Error('Unsupported Director');
   const text=String(message||'').trim();
   if(!text||text.length>1200)throw Error('Message must be 1–1200 characters');
   await ensureAuth();
   const thread=await getAgentThread(agentId,true);
   if(saveNote)await agentStore().say(thread.id,text);
   const payload={agentId,threadId:thread.id,requestId:crypto.randomUUID(),
    message:text,replyLanguage:window.PaperworldI18n?.chat?.()||'auto',consent:'ONE_DIRECTOR_COPILOT_TURN_INCLUDED_ALLOWANCE'};
   try{
    const response=await fetcher(MATT_ORIGIN+'/chat/director',{
     method:'POST',redirect:'error',headers:{Authorization:'Bearer '+session.access_token,
      'Content-Type':'application/json'},body:JSON.stringify(payload)
    });
    let result={};
    try{result=await response.json()}catch(_){}
    if(!response.ok)throw Error((result.error||'Director unavailable')+
     (typeof result.stage==='string'&&/^[a-z_]{3,40}$/.test(result.stage)?' · '+result.stage:'')+
     ' (HTTP '+response.status+')');
    // Two AI turns only when the Director handed real work to the Developer.
    if(result.agentId!==agentId||result.executed!==true||
     !(result.aiTurns===1||(result.aiTurns===2&&result.execution==='task_queued'))||
     typeof result.content!=='string'||!result.content.trim())
     throw Error('Director response not verified');
    return result;
   }catch(e){e.noteSaved=saveNote;throw e}
  }
  // Owner explicitly selects a saved human Director message for private memory review.
  // The server reloads the original message and never accepts its text from the browser.
  async function proposeDirectorCorrection(agentId,messageId,{title}={}){
   if(!DIRECTOR_CHATS.has(agentId))throw Error('Unsupported Director');
   if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(messageId||''))
    throw Error('Invalid saved message');
   if(typeof title!=='string'||!title.trim()||title.length>140)
    throw Error('A short memory title is required');
   await ensureAuth();
   const thread=await getAgentThread(agentId,false);
   if(!thread)throw Error('Director conversation not found');
   const payload={actor:agentId,threadId:thread.id,messageId,
    title:title.trim(),kind:'preference',sensitivity:'private'};
   const response=await fetcher(MATT_ORIGIN+'/director/memory/propose-correction',{
    method:'POST',redirect:'error',headers:{
     Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
    body:JSON.stringify(payload)});
   let result={};try{result=await response.json()}catch(_){}
   if(!response.ok)throw Error((result.error||'Memory proposal not saved')+
    ' (HTTP '+response.status+')');
   if(result.id!==messageId||result.status!=='proposed'||
    result.approved!==false)throw Error('Memory proposal not verified');
   return result;
  }
  // GitHub OAuth linking uses the current Supabase user, never a browser GitHub token.
  const MATT_ORIGIN='https://paperworld-matt-test-6hmd.onrender.com';
  async function mattOAuth(path){
   await ensureAuth();
   // The GitHub provider status is read-only; renew an expired Supabase JWT
   // rather than silently treating an expired Cloud token as unknown GitHub.
   const send=()=>fetcher(MATT_ORIGIN+path,{
    method:'POST',headers:{Authorization:'Bearer '+session.access_token,
     'Content-Type':'application/json'},body:'{}',redirect:'error'
   });
   let response=await send();
   if(response.status===401){
    await refresh();
    response=await send();
   }
   let result={};
   try{result=await response.json()}catch(_){}
   if(!response.ok)throw Error((result.error||'GitHub connection unavailable')+
     ' (HTTP '+response.status+')');
   return result;
  }
  async function beginGithubLink(){
   const result=await mattOAuth('/auth/github/start');
   const u=new URL(result.authorizationUrl);
   if(u.origin!=='https://github.com'||u.pathname!=='/login/oauth/authorize')
    throw Error('Invalid GitHub authorization URL');
   return u.href;
  }
  async function githubLinkStatus(){return mattOAuth('/auth/github/status')}
  // Tests GitHub Copilot session.create without sending any message or
  // storing an additional chat note. Does not perform AI inference.
  async function diagnoseMattSession(){
   await ensureAuth();
   const thread=await getAgentThread('matt',true);
   const payload={threadId:thread.id,requestId:crypto.randomUUID(),
    consent:'SESSION_ONLY_NO_MODEL_CALL'};
   const response=await fetcher(MATT_ORIGIN+'/diagnostic/matt-session',{
    method:'POST',headers:{Authorization:'Bearer '+session.access_token,
     'Content-Type':'application/json'},
    body:JSON.stringify(payload),redirect:'error'
   });
   let result={};
   try{result=await response.json()}catch(_){}
   if(!response.ok)throw Error((result.error||'Diagnostic failed')+
     (result.stage?' · '+result.stage:'')+
     (result.reason&&result.reason!=='unclassified'?' · '+result.reason:'')+
     ' (HTTP '+response.status+')');
   if(result.sessionCreated!==true||result.aiMessagesSent!==0)
    throw Error('Diagnostic result not verified');
   return result;
  }
  // Reload read-only job summaries and recorded stages; no AI request or credits.
  async function mattJobHistory(){
   await ensureAuth();
   const thread=await getAgentThread('matt',false);
   if(!thread)return {jobs:[],authority:'owner_editable_history_not_execution_proof'};
   const response=await fetcher(MATT_ORIGIN+'/history/matt/jobs',{
    method:'POST',redirect:'error',headers:{Authorization:'Bearer '+session.access_token,
     'Content-Type':'application/json'},
    body:JSON.stringify({threadId:thread.id})
   });
   let result={};
   try{result=await response.json()}catch(_){}
   if(!response.ok)throw Error((result.error||'History unavailable')+' (HTTP '+response.status+')');
   if(!Array.isArray(result.jobs)||result.authority!=='owner_editable_history_not_execution_proof')
    throw Error('Unverified history reply');
   return result;
  }
  // Owner-authenticated V5 Matt/Director handoffs; no model call or execution.
  async function teamHandoffHistory(){
   await ensureAuth();
   const thread=await getAgentThread('matt',false);
   if(!thread)return {jobs:[],authority:'recorded_handoffs_not_worker_execution'};
   const response=await fetcher(MATT_ORIGIN+'/history/matt/team',{
    method:'POST',redirect:'error',headers:{Authorization:'Bearer '+session.access_token,
     'Content-Type':'application/json'},
    body:JSON.stringify({threadId:thread.id})
   });
   let result={};try{result=await response.json()}catch(_){}
   if(!response.ok)throw Error((result.error||'Team history unavailable')+
    ' (HTTP '+response.status+')');
   if(!Array.isArray(result.jobs)||
    result.authority!=='recorded_handoffs_not_worker_execution')
    throw Error('Unverified team handoff history');
   return result;
  }
  // Owner-only, read-only system health. No AI calls, no writes.
  async function systemHealth(){
   await ensureAuth();
   const response=await fetcher(MATT_ORIGIN+'/health/system',{method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:'{}'});
   let data={};try{data=await response.json()}catch(_){}
   if(!response.ok)throw Error((data.error||'Health unavailable')+' (HTTP '+response.status+')');
   if(data.aiCalls!==0||!['ok','attention','problem'].includes(data.overall))throw Error('Unverified health report');
   return data;
  }
  // Skills Engine step 5: native skills PROBE only. Uses the signed-in session
  // (no token copying); this client never asks for the paid single-call mode.
  // The server answers 404 unless the owner switched the probe on.
  async function nativeSkillsProbe(){
   await ensureAuth();
   const requestId=crypto.randomUUID();
   const response=await fetcher(MATT_ORIGIN+'/skills/native-spike',{method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({mode:'probe',consent:'NATIVE_SKILLS_PROBE_NO_MODEL_CALL',requestId})});
   let data={};try{data=await response.json()}catch(_){}
   if(response.status===404)return {state:'off'};
   const short=(v,n)=>typeof v==='string'?v.slice(0,n):null;
   if(!response.ok)return {state:'error',error:short(data.error,60)||'http_'+response.status,
    stage:short(data.stage,40),failedStep:short(data.failedStep,40),hint:short(data.hint,40),option:short(data.option,40),
    ladder:Array.isArray(data.ladder)?data.ladder.slice(0,6).map(x=>({step:short(x?.step,40),ok:x?.ok===true,hint:short(x?.hint,40)})):[]};
   if(data.mode!=='probe'||data.aiMessagesSent!==0)throw Error('Unverified probe report');
   return {state:'done',report:data};
  }
  // Skills Engine V1.1: Skill Passport (read-only, no AI). The server reads the
  // ledger with this same signed-in session, so RLS decides what is visible.
  async function skillPassport(directorId,window){
   if(!['7d','30d','all'].includes(window))throw Error('Bad window');
   await ensureAuth();
   const response=await fetcher(MATT_ORIGIN+'/skills/passport',{method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify({directorId,window})});
   let data={};try{data=await response.json()}catch(_){}
   if(!response.ok)throw Error((data.error||'Passport unavailable')+' (HTTP '+response.status+')');
   if(data.directorId!==directorId||data.rules?.noScores!==true||data.rules?.unknownIsNull!==true)throw Error('Unverified passport');
   return data;
  }
  // Skills Engine V2: Skill Evolution view (read-only, no AI, no proposals).
  // All-time per skill: collection progress, exclusions, history, active_since.
  async function skillEvolution(directorId){
   await ensureAuth();
   const response=await fetcher(MATT_ORIGIN+'/skills/evolution',{method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify({directorId})});
   let data={};try{data=await response.json()}catch(_){}
   if(!response.ok)throw Error((data.error||'Evolution unavailable')+' (HTTP '+response.status+')');
   if(data.directorId!==directorId||data.rules?.noScores!==true||data.rules?.noProposals!==true||data.rules?.ownerOnly!==true)throw Error('Unverified evolution view');
   return data;
  }
  // Skills Engine V2 PR 6: skill proposals for the Town Hall (owner-only, RLS).
  // Disabled by default: when the database flag is off nothing else is read.
  const SKILL_PROPOSAL_FIELDS='id,skill_name,week,status,revision,from_version,from_content_sha256,to_version,to_content_sha256,evidence,'+
   'owner_category,cooldown_until,created_at,paperworld_skill_proposal_details_v1(diff,private_document,'+
   'evaluation,expected,risks,rollback,ab_requested_at,apply_status),'+
   'paperworld_skill_public_text_versions_v1(version,public_text,public_text_sha256,status),'+
   // V2 PR 7: the blind A/B (sides a/b only; which one is new is revealed in `result` when done).
   'paperworld_skill_evaluations_v1(id,status,model,cost_max_calls,cost_approved_at,calls_started,calls_succeeded,calls_failed,result,accepted,'+
   'usage_known_calls,usage_nano_aiu,usage_unknown_calls,created_at,'+
   'paperworld_skill_evaluation_items_v1(id,case_ref,brief,owner_choice,paperworld_skill_eval_outputs_v1(side,reply)))';
  async function skillProposals(directorId){
   if(directorId!=='studio-director')return {enabled:false,proposals:[]};
   const s=await withAuth('/rest/v1/paperworld_skill_evolution_settings_v1?select=proposals_enabled&limit=1');
   if(!Array.isArray(s)||s[0]?.proposals_enabled!==true)return {enabled:false,proposals:[]};
   const rows=await withAuth('/rest/v1/paperworld_skill_proposals_v1?select='+SKILL_PROPOSAL_FIELDS+'&director_id=eq.'+encodeURIComponent(directorId)+
    '&order=created_at.desc&limit=20');
   // V2 PR 8: rollback proposals (owner-only), newest first.
   let rollbacks=[];
   try{rollbacks=await withAuth('/rest/v1/paperworld_skill_rollbacks_v1?select=id,proposal_id,skill_name,from_version,from_content_sha256,to_version,to_content_sha256,'+
    'evidence,status,created_at&director_id=eq.'+encodeURIComponent(directorId)+'&order=created_at.desc&limit=20')}catch(_){rollbacks=[]}
   return {enabled:true,proposals:Array.isArray(rows)?rows.filter(r=>SKILL_UUID.test(r?.id||'')):[],
    rollbacks:Array.isArray(rollbacks)?rollbacks.filter(r=>SKILL_UUID.test(r?.id||'')):[]};
  }
  const rev=v=>{if(!Number.isSafeInteger(v)||v<0)throw Error('Bad revision');return v};
  // Owner decisions: database RPCs only (ownership, integrity, revision and the append-only history are checked there).
  async function skillProposalDecide({id,decision,revision,category=null}={}){
   if(!SKILL_UUID.test(id||'')||!['approve','reject','reclassify','request_ab','withdraw'].includes(decision))throw Error('Bad decision');
   const r=await withAuth('/rest/v1/rpc/paperworld_skill_proposal_decide_v2',{method:'POST',
    data:{p_id:id,p_decision:decision,p_expected_revision:rev(revision),p_category:decision==='reclassify'?category:null}});
   return {state:String(r?.state||'error').slice(0,40),revision:Number.isSafeInteger(r?.revision)?r.revision:null};
  }
  async function skillProposalPublicText({id,decision,sha256,revision}={}){
   if(!SKILL_UUID.test(id||'')||!['approve','changes'].includes(decision)||!/^[0-9a-f]{64}$/.test(sha256||''))throw Error('Bad review');
   const r=await withAuth('/rest/v1/rpc/paperworld_skill_public_text_decide_v1',{method:'POST',
    data:{p_id:id,p_decision:decision,p_text_sha256:sha256,p_expected_revision:rev(revision)}});
   return {state:String(r?.state||'error').slice(0,40),revision:Number.isSafeInteger(r?.revision)?r.revision:null};
  }
  // V2 PR 7: blind A/B. Prepare and each model call go through the server (one call per request,
  // never retried); the cost approval, choices, finish and cancel are owner RPCs.
  async function skillAbServer(pathName,payload){
   await ensureAuth();
   const response=await fetcher(MATT_ORIGIN+pathName,{method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},body:JSON.stringify(payload)});
   let data={};try{data=await response.json()}catch(_){}
   return response.ok?{state:String(data.state||'error').slice(0,40),done:data.done??null,of:data.of??null}:{state:String(data.error||'error').slice(0,40)};
  }
  async function skillAbPrepare(proposalId){if(!SKILL_UUID.test(proposalId||''))throw Error('Bad proposal');return skillAbServer('/skills/ab/prepare',{proposalId})}
  async function skillAbNext(evaluationId){if(!SKILL_UUID.test(evaluationId||''))throw Error('Bad evaluation');return skillAbServer('/skills/ab/next',{evaluationId})}
  const abRpc=async(name,data)=>{const r=await withAuth('/rest/v1/rpc/'+name,{method:'POST',data});return {state:String(r?.state||'error').slice(0,40)}};
  async function skillAbApproveCost(id){if(!SKILL_UUID.test(id||''))throw Error('Bad evaluation');return abRpc('paperworld_skill_ab_cost_approve_v1',{p_eval:id,p_max_calls:8})}
  async function skillAbChoose(itemId,choice){
   if(!SKILL_UUID.test(itemId||'')||!['a','b','tie','both_insufficient'].includes(choice))throw Error('Bad choice');
   return abRpc('paperworld_skill_ab_choose',{p_item:itemId,p_choice:choice});
  }
  async function skillAbFinalize(id){if(!SKILL_UUID.test(id||''))throw Error('Bad evaluation');return abRpc('paperworld_skill_ab_finalize_v1',{p_eval:id})}
  async function skillAbCancel(id){if(!SKILL_UUID.test(id||''))throw Error('Bad evaluation');return abRpc('paperworld_skill_ab_cancel_v1',{p_eval:id})}
  // V2 PR 8: observe the running versions (server), and the owner's rollback decision (RPC; records only).
  async function skillMonitorObserve(directorId){return skillAbServer('/skills/monitor/observe',{directorId})}
  async function skillRollbackDecide({id,decision}={}){
   if(!SKILL_UUID.test(id||'')||!['approve','reject'].includes(decision))throw Error('Bad decision');
   return abRpc('paperworld_skill_rollback_decide_v1',{p_id:id,p_decision:decision});
  }
  // Approval to apply names ONE evaluation; the database verifies its frozen records and the acceptance rule.
  async function skillProposalApply({id,revision,evaluationId}={}){
   if(!SKILL_UUID.test(id||'')||!SKILL_UUID.test(evaluationId||''))throw Error('Bad proposal');
   const r=await withAuth('/rest/v1/rpc/paperworld_skill_apply_approve_v1',{method:'POST',data:{p_id:id,p_expected_revision:rev(revision),p_evaluation:evaluationId}});
   return {state:String(r?.state||'error').slice(0,40),revision:Number.isSafeInteger(r?.revision)?r.revision:null};
  }

  // Skills Engine V1.1: which of these messages have a linked, finished run
  // (RLS: only the owner's own). Ids + latest choice only, never notes.
  const SKILL_UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
  async function skillRunsForMessages(messageIds){
   const ids=[...new Set((messageIds||[]).filter(id=>SKILL_UUID.test(id)))].slice(0,50);
   if(!ids.length)return [];
   const rows=await withAuth('/rest/v1/paperworld_skill_run_facts_v1?select=run_id,result_message_id,latest_verdict,latest_reasons,feedback_changes'+
    '&result_link_status=eq.linked&effective_status=in.(succeeded,failed)&result_message_id=in.('+ids.join(',')+')');
   return (Array.isArray(rows)?rows:[]).filter(r=>SKILL_UUID.test(r?.run_id||'')&&ids.includes(r.result_message_id));
  }
  // L17: Luna's OWN results that can take her optional feedback: a chat reply (by message id), or a daily idea, a
  // task specification or an investigation review (by the row it produced). Never Matt's summary (result_author
  // 'matt'), never the investigation's scope step. Owner token (RLS); ids, turn kind and the latest choice only.
  const LUNA_TURNS=['reply','idea','task_spec','investigation_review'];
  async function lunaRunsForResults({messageIds=[],refIds=[]}={}){
   const m=[...new Set((messageIds||[]).filter(id=>SKILL_UUID.test(id)))].slice(0,50);
   const r=[...new Set((refIds||[]).filter(id=>SKILL_UUID.test(id)))].slice(0,50);
   if(!m.length&&!r.length)return [];
   const or=[m.length?'result_message_id.in.('+m.join(',')+')':null,r.length?'result_ref_id.in.('+r.join(',')+')':null].filter(Boolean).join(',');
   const rows=await withAuth('/rest/v1/paperworld_luna_outcomes_v1?select=run_id,turn_kind,result_message_id,result_ref_kind,result_ref_id,owner_satisfaction,owner_reasons'+
    '&director_id=eq.listening-director&result_author=eq.director&result_link_status=eq.linked&technical_status=in.(succeeded,failed)'+
    '&turn_kind=in.('+LUNA_TURNS.join(',')+')&or=('+or+')');
   return (Array.isArray(rows)?rows:[]).filter(x=>SKILL_UUID.test(x?.run_id||'')&&LUNA_TURNS.includes(x.turn_kind)&&
    (m.includes(x.result_message_id)||r.includes(x.result_ref_id)));
  }
  // Owner feedback on one result: recorded through the database RPC only.
  async function skillRunFeedback({runId,verdict,reasons=[],note=null}={}){
   if(!SKILL_UUID.test(runId||'')||!['useful','needs_work'].includes(verdict))throw Error('Bad feedback');
   if(note!==null&&(typeof note!=='string'||note.length>280))throw Error('Bad note');
   const r=await withAuth('/rest/v1/rpc/paperworld_skill_run_feedback',{method:'POST',
    data:{p_run:runId,p_verdict:verdict,p_reasons:Array.isArray(reasons)?reasons:[],p_note:note}});
   if(r?.state!==verdict)throw Error(String(r?.state||'feedback_failed'));
   return r;
  }
  // Matt Routine Loop: owner-authorized preview and explicit zero-spend controls.
  async function routineAction(action,details={}){
   if(!['preview','create','list','enable','pause','update'].includes(action))
    throw Error('Unknown routine action');
   await ensureAuth();
   const thread=await getAgentThread('matt',false);
   if(!thread)throw Error('Open a private Matt conversation first');
   const response=await fetcher(MATT_ORIGIN+'/routines/'+action,{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({threadId:thread.id,...details})
   });
   let data={};try{data=await response.json()}catch(_){}
   if(!response.ok)throw Error((data.error||'Routine unavailable')+
    ' (HTTP '+response.status+')');
   return data;
  }
  async function previewRoutine(details){
   const result=await routineAction('preview',details);
   if(result.reviewOnly!==true||result.enabled!==false||
    result.aiCalls!==0||result.additionalSpendUsd!==0||
    result.projectId!==details.projectId||result.goal!==details.goal||
    !Number.isFinite(Date.parse(result.nextReviewAt||'')))
    throw Error('Unverified routine preview');
   return result;
  }
  async function listRoutines(){
   const result=await routineAction('list');
   if(!Array.isArray(result.routines)||result.routines.length>30||
    result.routines.some(r=>typeof r.goal!=='string'||r.goal.length>1200||
     typeof r.enabled!=='boolean'||!['listening','pokemon','studio','wellbeing'].includes(r.projectId)||
     !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(r.id||'')))
    throw Error('Unverified routine list');
   return result.routines;
  }
  async function createRoutine(details){
   const result=await routineAction('create',{...details,confirmed:true});
   if(result.enabled!==false||result.requiresActivation!==true||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(result.routineId||''))
    throw Error('Routine not verified as disabled');
   return result;
  }
  async function changeRoutine(routineId,enable){
   const result=await routineAction(enable?'enable':'pause',{routineId,confirmed:true});
   if(result.routineId!==routineId||result.enabled!==enable||
    result.aiCalls!==0||result.execution!=='review_drafts_only')
    throw Error('Routine state not verified');
   return result;
  }
  // Edit goal/day/time of one routine; the database recomputes the next slot.
  async function updateRoutine(routineId,changes){
   const allowed=['goal','dayOfWeek','hour','minute'];
   const patch=Object.fromEntries(Object.entries(changes||{}).filter(([k])=>allowed.includes(k)));
   if(!Object.keys(patch).length)throw Error('Nothing to update');
   const result=await routineAction('update',{routineId,confirmed:true,...patch});
   if(result.routineId!==routineId||result.aiCalls!==0||result.execution!=='review_drafts_only')
    throw Error('Routine update not verified');
   return result;
  }
  async function autonomousMissionAction(action,details={}){
   if(!['create','list','status','simulate','pilot','redo'].includes(action))throw Error('Invalid mission action');
   await ensureAuth();
   const thread=await getAgentThread('matt',action==='create');
   if(!thread){
    if(action==='list')return {missions:[]};
    throw Error('Matt conversation unavailable');
   }
   const result=await fetcher(MATT_ORIGIN+'/autonomous/missions/'+action,{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({threadId:thread.id,...details})
   });
   let data={};try{data=await result.json()}catch(_){}
   if(!result.ok)throw Error((data.error||'Mission action unavailable')+
    ' (HTTP '+result.status+')');
   return data;
  }
  async function createAutonomousMission(projectId,goal){
   if(!['listening','pokemon','studio','wellbeing'].includes(projectId)||
    typeof goal!=='string'||!goal.trim()||goal.length>1200)
    throw Error('Invalid mission');
   const data=await autonomousMissionAction('create',{projectId,goal:goal.trim()});
   if(data?.mission?.status!=='draft'||data?.mission?.projectId!==projectId||
    data?.mission?.spendingAllowed!==false||data?.mission?.execution!=='not_started')
    throw Error('Unverified mission draft');
   return data.mission;
  }
  // "Ξαναδοκίμασε": the same stopped task goes back to the Developer (owner's tap).
  async function redoAutonomousMission(missionId){
   if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(missionId||''))throw Error('Invalid mission');
   const data=await autonomousMissionAction('redo',{missionId});
   if(data?.queued!==true)throw Error('Redo not confirmed');
   return data;
  }
  async function autonomousControllerStatus(){
   const result=await autonomousMissionAction('status');
   if(!result?.controller||
    !['active','not_verified'].includes(result.controller.supervisor)||
    result.controller.autonomousExecution!==false||
    result.controller.modelCallsEnabled!==false)
    throw Error('Unverified autonomous supervisor');
   return result.controller;
  }
  async function launchCopilotPilot(missionId){
   if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(missionId||''))
    throw Error('Invalid pilot mission');
   const result=await autonomousMissionAction('pilot',{missionId,consent:true});
   if(result?.queued!==true||result.missionId!==missionId||
    result.execution!=='real_copilot_pilot'||
    result.sessionBudget!==1||result.autoMerge!==false||
    result.autoDeploy!==false)
    throw Error('Pilot authorization not confirmed');
   return result;
  }
  async function simulateAutonomousMission(missionId){
   if(!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(missionId||''))
    throw Error('Invalid mission id');
   const result=await autonomousMissionAction('simulate',{missionId});
   if(result?.queued!==true||result.missionId!==missionId||
    result.execution!=='simulation_only'||result.aiCalls!==0||
    result.realWork!==false)
    throw Error('Simulation was not verified');
   return result;
  }
  async function listAutonomousMissions(){
   const data=await autonomousMissionAction('list');
   if(!Array.isArray(data.missions))throw Error('Invalid mission history');
   return data.missions;
  }
  async function listeningProposalAction(action,details={}){
   if(!['list','reject','publish'].includes(action))throw Error('Invalid proposal action');
   await ensureAuth();
   const thread=await getAgentThread('matt',false);
   if(!thread){
    if(action==='list')return {proposals:[]};
    throw Error('Matt thread unavailable');
   }
   const payload={threadId:thread.id,...details};
   const response=await fetcher(MATT_ORIGIN+'/listening/proposals/'+action,{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,
     'Content-Type':'application/json'},
    body:JSON.stringify(payload)
   });
   let result={};
   try{result=await response.json()}catch(_){}
   if(!response.ok)throw Error((result.error||'Proposal action unavailable')+
    ' (HTTP '+response.status+')');
   return result;
  }
  async function listListeningProposals(){
   const result=await listeningProposalAction('list');
   if(!Array.isArray(result.proposals))throw Error('Unverified proposal response');
   return result.proposals;
  }
  async function rejectListeningProposal(jobId,digest){
   const result=await listeningProposalAction('reject',{jobId,digest});
   if(result.rejected!==true)throw Error('Rejection unverified');
   return true;
  }
  async function publishListeningProposal(jobId,digest){
   const result=await listeningProposalAction('publish',{
    jobId,digest,confirm:'CREATE_LISTENING_DRAFT_PR'
   });
   if(result.created!==true||result.draft!==true||
    !/^https:\/\/github\.com\/mr-tanq\/concerts\/pull\/[0-9]+$/.test(result.url||''))
    throw Error('Draft PR creation unverified');
   return result;
  }
  async function pokemonProposalAction(action,details={}){
   if(!['list','reject','publish'].includes(action))throw Error('Invalid Pokémon proposal action');
   await ensureAuth();
   const thread=await getAgentThread('matt',false);
   if(!thread){
    if(action==='list')return {proposals:[]};
    throw Error('Matt conversation required');
   }
   const response=await fetcher(MATT_ORIGIN+'/pokemon/proposals/'+action,{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,
     'Content-Type':'application/json'},
    body:JSON.stringify({threadId:thread.id,...details})
   });
   let body={};try{body=await response.json()}catch(_){}
   if(!response.ok)throw Error((body.error||'Pokémon proposal unavailable')+
    ' (HTTP '+response.status+')');
   return body;
  }
  async function listPokemonProposals(){
   const data=await pokemonProposalAction('list');
   if(!Array.isArray(data.proposals)||data.authority!=='owner_review_only')
    throw Error('Unverified private Pokémon proposals');
   return data.proposals;
  }
  async function rejectPokemonProposal(jobId,digest){
   const data=await pokemonProposalAction('reject',{jobId,digest});
   if(data.rejected!==true)throw Error('Unverified Pokémon rejection');
   return true;
  }
  async function publishPokemonProposal(jobId,digest){
   const data=await pokemonProposalAction('publish',{
    jobId,digest,confirm:'CREATE_POKEMON_DRAFT_PR'
   });
   if(data.created!==true||data.draft!==true||data.merged!==false||
    !/^https:\/\/github\.com\/mr-tanq\/pokemon-echoes\/pull\/[1-9][0-9]*$/.test(data.url||''))
    throw Error('Pokémon Draft PR unverified');
   return data;
  }
  // Private Crow production preview. This NEVER invokes Suno or uses credits.
  async function crowSunoPreview(brief){
   await ensureAuth();
   const thread=await getAgentThread('studio-director',true);
   const response=await fetcher(MATT_ORIGIN+'/suno/crow/propose',{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,
     'Content-Type':'application/json'},
    body:JSON.stringify({agentId:'studio-director',threadId:thread.id,
     brief,expectedCredits:null})
   });
   let result={};try{result=await response.json()}catch(_){}
   if(!response.ok)throw Error((result.error||'Crow preview unavailable')+
    ' (HTTP '+response.status+')');
   if(typeof result.proposalId!=='string'||result.requiresExplicitApproval!==true||
    result.expectedCredits!==null)throw Error('Unverified Crow preview');
   return result;
  }
  // Suno PKCE connection belongs to the authenticated Crow thread.
  async function sunoOauthRequest(action){
   if(!['start','status'].includes(action))throw Error('Invalid Suno OAuth action');
   await ensureAuth();
   const thread=await getAgentThread('studio-director',true);
   const response=await fetcher(MATT_ORIGIN+'/auth/suno/'+action,{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,
     'Content-Type':'application/json'},
    body:JSON.stringify({agentId:'studio-director',threadId:thread.id})
   });
   let result={};try{result=await response.json()}catch(_){}
   if(!response.ok)throw Error((result.error||'Suno connection unavailable')+
    ' (HTTP '+response.status+')');
   if(result.canGenerate!==false)throw Error('Unverified Suno OAuth state');
   return result;
  }
  async function beginSunoLink(){
   const result=await sunoOauthRequest('start');
   if(typeof result.authorizationUrl!=='string')
    throw Error('Suno OAuth not ready');
   const u=new URL(result.authorizationUrl);
   if(u.protocol!=='https:'||
     !(u.hostname==='suno.com'||u.hostname.endsWith('.suno.com')))
    throw Error('Unexpected Suno authorization host');
   return u.href;
  }
  async function diagnoseSunoConnection(){
   await ensureAuth();
   const thread=await getAgentThread('studio-director',true);
   const response=await fetcher(MATT_ORIGIN+'/auth/suno/diagnose',{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,
     'Content-Type':'application/json'},
    body:JSON.stringify({agentId:'studio-director',threadId:thread.id})
   });
   let result={};try{result=await response.json()}catch(_){}
   if(!response.ok)throw Error((result.error||'Suno diagnosis unavailable')+
    ' (HTTP '+response.status+')');
   if(result.service!=='suno_mcp'||result.canGenerate!==false||
      !['resourceAvailable','clientRegistrationSupported',
       'oauthAuthorized','toolsListed'].every(x=>typeof result[x]==='boolean')||
      !Number.isSafeInteger(result.toolCount)||result.toolCount<0||
      result.toolCount>100||typeof result.nextStep!=='string')
    throw Error('Unverified Suno diagnostic reply');
   return result;
  }
  async function inspectSunoTools(){
   await ensureAuth();
   const thread=await getAgentThread('studio-director');
   if(!thread)throw Error('Crow thread required for Suno diagnostics');
   const response=await fetcher(MATT_ORIGIN+'/auth/suno/inspect-tools',{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,
     'Content-Type':'application/json'},
    body:JSON.stringify({agentId:'studio-director',threadId:thread.id})
   });
   let result={};try{result=await response.json()}catch(_){}
   if(!response.ok)throw Error((result.error||'Suno MCP tools unavailable')+
    ' (HTTP '+response.status+')');
   if(result.service!=='suno_mcp'||result.oauthAuthorized!==true||
      typeof result.toolsListed!=='boolean'||result.canGenerate!==false||
      !Number.isSafeInteger(result.toolCount)||result.toolCount<0||
      result.toolCount>100)throw Error('Unverified Suno MCP status');
   return result;
  }
  async function listSunoVoices(){
   await ensureAuth();
   const thread=await getAgentThread('studio-director',true);
   const response=await fetcher(MATT_ORIGIN+'/auth/suno/voices',{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,
     'Content-Type':'application/json'},
    body:JSON.stringify({agentId:'studio-director',threadId:thread.id})
   });
   let result={};try{result=await response.json()}catch(_){}
   if(!response.ok||result.service!=='suno_mcp'||result.canGenerate!==false||
      !Array.isArray(result.voices)||result.voices.length>100||
      result.voices.some(v=>typeof v?.name!=='string'||v.name.length>120||
       typeof v.id!=='string'||!/^[A-Za-z0-9_-]{8,128}$/.test(v.id)))
    throw Error('Suno saved voices could not be verified');
   return result.voices;
  }
  async function createSunoSong(brief,idempotencyKey,voiceId=null){
   await ensureAuth();
   const thread=await getAgentThread('studio-director',true);
   const response=await fetcher(MATT_ORIGIN+'/auth/suno/create-song',{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,
     'Content-Type':'application/json'},
    body:JSON.stringify({agentId:'studio-director',threadId:thread.id,
     brief,idempotencyKey,voiceId})
   });
   let result={};try{result=await response.json()}catch(_){}
   // Known pre-provider validation/auth denials are safe to describe without
   // implying a credit-spending audio-create happened.
   // These are all decided on the Paperworld server BEFORE any request is
   // sent to Suno, so no credits can have been used.
   const safePreflight=new Set(['invalid_body','invalid_json',
    'invalid_audio_create_request','unauthorized','origin_denied',
    'suno_oauth_required','audio_create_not_verified',
    'audio_create_session_limit','request_too_large',
    'suno_claim_unavailable','suno_claim_storage_missing','suno_monthly_limit_reached',
    'audio_create_already_submitted','audio_create_transport_unsupported',
    'audio_create_schema_unverified','audio_create_schema_mismatch',
    'audio_create_field_too_long','audio_create_required_field_unsupported',
    'audio_create_voice_invalid','audio_create_voice_unsupported',
    'audio_create_voice_unavailable']);
   if(!response.ok&&safePreflight.has(result.error))
    return {service:'suno_mcp',accepted:false,status:'blocked_before_submission',
     reason:result.error,
     ...(typeof result.field==='string'&&/^[a-z_]{1,40}$/.test(result.field)?
      {field:result.field}:{}),
     ...(Number.isSafeInteger(result.limit)?{limit:result.limit}:{})};
   if(result.service!=='suno_mcp'||typeof result.accepted!=='boolean')
    throw Error('Suno submission unconfirmed');
   return result;
  }
  async function sunoLinkStatus(){
   const result=await sunoOauthRequest('status');
   if(typeof result.oauthAuthorized!=='boolean'||typeof result.ephemeral!=='boolean')
    throw Error('Unverified Suno link status');
   return result;
  }
  // OAuth discovery reads provider metadata only. Never connects or generates.
  async function crowSunoConnectionStatus(){
   await ensureAuth();
   const thread=await getAgentThread('studio-director',true);
   const response=await fetcher(MATT_ORIGIN+'/suno/crow/connection-status',{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({agentId:'studio-director',threadId:thread.id})
   });
   let result={};try{result=await response.json()}catch(_){}
   if(!response.ok)throw Error((result.error||'Suno status unavailable')+
    ' (HTTP '+response.status+')');
   if(result.service!=='suno_mcp'||typeof result.metadataAvailable!=='boolean'||
      result.oauthConnected!==false||result.canGenerate!==false)
    throw Error('Unverified Suno status');
   return result;
  }
  async function cancelCrowSunoPreview(proposalId){
   if(!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(proposalId||''))
    throw Error('Invalid Crow preview ID');
   await ensureAuth();
   const response=await fetcher(MATT_ORIGIN+'/suno/crow/cancel',{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,
     'Content-Type':'application/json'},
    body:JSON.stringify({proposalId})
   });
   let result={};try{result=await response.json()}catch(_){}
   if(!response.ok||result.cancelled!==true)
    throw Error((result.error||'Unable to cancel Crow preview')+
     ' (HTTP '+response.status+')');
   return true;
  }
  // Delegation is explicitly a separate, up-to-three Copilot-turn operation.
  // Do not silently send multiple model calls from the ordinary chat button.
  // Separate user-authorized five-call path for evidence-based Worker analysis.
  async function sourceFactWorker(message,{project,requestId}={}){
   const text=String(message||'').trim();
   if(!['listening','pokemon'].includes(project)||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestId||'')||
    !text||text.length>1200)throw Error('Invalid source fact request');
   await ensureAuth();
   const thread=await getAgentThread('matt',false);
   if(!thread)throw Error('Verified Matt conversation required');
   const response=await fetcher(MATT_ORIGIN+'/delegate/matt/source-facts',{
    method:'POST',redirect:'error',
    headers:{Authorization:'Bearer '+session.access_token,'Content-Type':'application/json'},
    body:JSON.stringify({threadId:thread.id,requestId,project,
     message:text,consent:'V5_ONE_READ_ONLY_SOURCE_CHECK_NO_AI'})
   });
   let result={};try{result=await response.json()}catch(_){}
   if(!response.ok)throw Error((result.error||'Source facts unavailable')+
    ' (HTTP '+response.status+')');
   if(result.executed!==true||result.execution!=='read_only_source_facts'||
    result.modelCalls!==0||result.changedFiles!==0||result.createdPR!==false||
    result.requestId!==requestId||
    result.project!==project||!Array.isArray(result.evidence?.files))
    throw Error('Unverified source facts result');
   return result;
  }
  async function delegatePokemonWorker(message,{onStart,saveNote=true,requestId=null}={}){
   const text=String(message||'').trim();
   if(!text||text.length>1200)throw Error('Message must be 1–1200 characters');
   await ensureAuth();
   const thread=await getAgentThread('matt',true);
   if(saveNote)await agentStore().say(thread.id,text);
   if(requestId!==null&&!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestId))
    throw Error('Invalid approved request ID');
   const payload={threadId:thread.id,requestId:requestId||crypto.randomUUID(),message:text,
    projectDirector:'pokemon-director',
    consent:'MATT_POKEMON_WORKER_READONLY_UP_TO_FIVE_AI_TURNS'};
   if(typeof onStart==='function')onStart(payload.requestId);
   try{
    const response=await fetcher(MATT_ORIGIN+'/delegate/matt/pokemon/worker',{
     method:'POST',headers:{Authorization:'Bearer '+session.access_token,
      'Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'error'
    });
    let result={};
    try{result=await response.json()}catch(_){}
    if(!response.ok)throw Error((result.error||'Pokémon Worker failed')+
     (result.stage?' · '+result.stage:'')+' (HTTP '+response.status+')');
    if(result.executed!==true||typeof result.content!=='string')
     throw Error('No verified Pokémon Worker response');
    return result;
   }catch(error){error.noteSaved=true;throw error}
  }
  async function delegateMattWorker(message,{onStart,saveNote=true,requestId=null}={}){
   const text=String(message||'').trim();
   if(!text||text.length>1200)throw Error('Message must be 1–1200 characters');
   await ensureAuth();
   const thread=await getAgentThread('matt',true);
   if(saveNote)await agentStore().say(thread.id,text);
   if(requestId!==null&&!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestId))
    throw Error('Invalid approved request ID');
   const payload={threadId:thread.id,requestId:requestId||crypto.randomUUID(),message:text,
    consent:'MATT_DIRECTOR_WORKER_UP_TO_FIVE_AI_TURNS'};
   if(typeof onStart==='function')onStart(payload.requestId);
   try{
    const response=await fetcher(MATT_ORIGIN+'/delegate/matt/worker',{
     method:'POST',headers:{Authorization:'Bearer '+session.access_token,
      'Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'error'
    });
    let result={};
    try{result=await response.json()}catch(_){}
    if(!response.ok)throw Error((result.error||'Worker delegation failed')+
     (result.stage?' · '+result.stage:'')+' (HTTP '+response.status+')');
    if(result.executed!==true||typeof result.content!=='string')
     throw Error('No verified Worker response');
    return result;
   }catch(error){error.noteSaved=true;throw error}
  }
  async function delegateMatt(message,{targetDirector='auto',wellbeingConsent=false,conversation=null,onStart=null,onProgress=null}={}){
   // a private target (Dave) needs the owner's explicit consent, and consent is refused for any other target
   const consentTarget=MATT_CONSENT.has(targetDirector);
   if(!MATT_TARGETS.includes(targetDirector)||
    (consentTarget&&wellbeingConsent!==true)||
    (!consentTarget&&wellbeingConsent===true))
    throw Error('Explicit project selection and wellbeing consent required');
   const text=String(message||'').trim();
   if(!text||text.length>1200)throw Error('Message must be 1–1200 characters');
   await ensureAuth();
   const thread=await getAgentThread('matt',true);
   await agentStore().say(thread.id,text);
   const payload={threadId:thread.id,requestId:crypto.randomUUID(),message:text,
    replyLanguage:window.PaperworldI18n?.chat?.()||'auto',
    consent:'MATT_DIRECTOR_UP_TO_THREE_AI_TURNS',targetDirector,
     ...(conversation?{conversation}:{}),
    ...(consentTarget&&wellbeingConsent===true?{
     wellbeingConsent:'SHARE_APPROVED_WELLBEING_MEMORY_FOR_THIS_TURN'
    }:{})};
   if(typeof onStart==='function')onStart(payload.requestId);
   try{
    const response=await fetcher(MATT_ORIGIN+'/delegate/matt',{
     method:'POST',headers:{Authorization:'Bearer '+session.access_token,
      'Content-Type':'application/json',
      ...(typeof onProgress==='function'?{Accept:'application/x-ndjson'}:{})},
     body:JSON.stringify(payload),redirect:'error'
    });
    let result={},reportedStatus=response.status;
    if(response.headers?.get?.('content-type')?.includes('application/x-ndjson')){
     if(!response.body?.getReader)throw Error('Progress stream unavailable');
     const reader=response.body.getReader(),decoder=new TextDecoder();
     let buffer='',size=0,gotResult=false;
     while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>65000)throw Error('Progress stream exceeded safe limit');
      buffer+=decoder.decode(value,{stream:true});
      let end;
      while((end=buffer.indexOf('\n'))>=0){
       const line=buffer.slice(0,end);buffer=buffer.slice(end+1);
       if(!line.trim())continue;
       const event=JSON.parse(line);
       if(event.type==='progress'&&typeof onProgress==='function'){
        try{onProgress(event)}catch(_){}
       }else if(event.type==='result'&&!gotResult){
        gotResult=true;reportedStatus=event.status;result=event.body||{};
       }
      }
     }
     if(!gotResult)throw Error('Incomplete Matt progress stream');
    }else{
     try{result=await response.json()}catch(_){}
    }
    if(!response.ok||reportedStatus!==200)throw Error((result.error||'Delegation failed')+
     (result.stage?' · '+result.stage:'')+' (HTTP '+reportedStatus+')');
    if(result.executed!==true||typeof result.content!=='string')
     throw Error('No verified Matt delegation response');
    return result;
   }catch(error){
    error.noteSaved=true;
    throw error;
   }
  }
  async function askMatt(message){
   const text=String(message||'').trim();
   if(!text||text.length>1200)throw Error('Message must be 1–1200 characters');
   await ensureAuth();
   const thread=await getAgentThread('matt',true);
   // Human text is stored privately before making the separately confirmed call.
   await agentStore().say(thread.id,text);
   const payload={threadId:thread.id,requestId:crypto.randomUUID(),message:text,
     replyLanguage:window.PaperworldI18n?.chat?.()||'auto',consent:'ONE_COPILOT_TURN_INCLUDED_ALLOWANCE'};
   let response;
   try{
    response=await fetcher(MATT_ORIGIN+'/chat/matt',{method:'POST',
     headers:{Authorization:'Bearer '+session.access_token,
      'Content-Type':'application/json'},
     body:JSON.stringify(payload),redirect:'error'});
    const result=await response.json();
    if(!response.ok)throw Error((result.error||'Copilot failed')+' (HTTP '+response.status+')');
    if(!result.executed||result.agentId!=='matt'||typeof result.content!=='string')
     throw Error('No real Matt reply returned');
    return result;
   }catch(error){
    error.noteSaved=true; // Do not resend the human note automatically.
    throw error;
   }
  }
  return {BASE,identity,ownerId,signedIn,login,signup,signout,list,add,update,remove,listDaveTraining,getDaveTraining,saveDaveTraining,updateDaveFollowup,daveCalendarDetails,listDaveStrength,saveDaveStrength,
   listDismissed,dismissItem,restoreItem,listProposals,decideProposal,shopBuild,listShopResearch,listShopProducts,listMikeHoldings,listMikeDays,mikeLive,lunaHealth,lunaSync,lunaSetFindingStatus,lunaFindingTasks,lunaFindingTaskFor,lunaTaskPreview,lunaCreateTask,lunaFindingChain,lunaVerifyFix,lunaMonitor,lunaMonitorControl,lunaPipeline,lunaPipelineControl,savePushSubscription,deletePushSubscription,prepareImport,importTasks,
   listMissions,createMission,setMissionStatus,deleteMission,
   createAutonomousMission,listAutonomousMissions,redoAutonomousMission,autonomousControllerStatus,simulateAutonomousMission,launchCopilotPilot,
   previewRoutine,listRoutines,createRoutine,changeRoutine,updateRoutine,systemHealth,nativeSkillsProbe,skillPassport,skillEvolution,skillProposals,skillProposalDecide,skillProposalPublicText,skillProposalApply,skillAbPrepare,skillAbNext,skillAbApproveCost,skillAbChoose,skillAbFinalize,skillAbCancel,skillMonitorObserve,skillRollbackDecide,skillRunsForMessages,lunaRunsForResults,skillRunFeedback,
   listDirectorMemory,verifiedMemoryReviewer,reviewDirectorMemory,proposeDirectorHistory,previewImportedDirectorMemory,approveImportedDirectorMemory,agentMessages,sendAgentNote,askDirector,proposeDirectorCorrection,beginGithubLink,githubLinkStatus,askMatt,delegateMatt,delegateMattWorker,delegatePokemonWorker,sourceFactWorker,mattJobHistory,teamHandoffHistory,diagnoseMattSession,
   listListeningProposals,rejectListeningProposal,publishListeningProposal,
   listPokemonProposals,rejectPokemonProposal,publishPokemonProposal,
   crowSunoPreview,cancelCrowSunoPreview,crowSunoConnectionStatus,
   beginSunoLink,sunoLinkStatus,inspectSunoTools,diagnoseSunoConnection,
   createSunoSong,listSunoVoices};
 }
 return {BASE,KEY,TOKEN_STORAGE,createClient};
});
