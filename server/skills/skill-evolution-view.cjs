'use strict';
/* Paperworld Skills Engine V2, PR 4 — Skill Evolution view (read-only, no AI).
 * POST /skills/evolution {directorId}
 * For the Skill Passport: per skill, the collection progress from the Signal
 * Analyzer, the thresholds and what is still missing, why runs were excluded,
 * the evolution history and the active version with WHERE its active_since
 * comes from. Owner-only: every read uses the OWNER'S token (RLS), never the
 * service role. Read-only: it creates no proposal, writes nothing, calls no
 * model, changes no skill. Pilots come from the reviewed per-Director registry
 * (server/skills/evolution-registry.cjs, L17): Crow (studio-director, always on,
 * unchanged) and Luna (listening-director, only with PAPERWORLD_LUNA_EVOLUTION=on;
 * her runs come from paperworld_luna_evolution_facts_v1 through the Luna evidence
 * adapter, server/luna/luna-evidence.cjs). Dave and Mike are never analysed.
 * Complete or clearly incomplete:
 *  - runs are read with keyset pagination (started_at, run_id), oldest first,
 *    up to MAX_RUN_PAGES pages; history by seq. A read is complete ONLY when a
 *    page comes back EMPTY: a short page is never trusted as the end, because
 *    the server may cap rows below the limit we ask for (PostgREST max-rows).
 *  - If a cap is reached the answer says data.complete=false and every
 *    analysis is shown as outcome "undetermined" (view only, never stored):
 *    absolute counts are lower bounds ("at least"), shares are UNKNOWN (a
 *    share of partial data is not a lower bound), nothing is called missing,
 *    and there is no conclusion (no candidate, no "no change needed").
 * active_since provenance (never guessed), per skill:
 *  1. evolution_history: the latest activation event (baseline / deployed /
 *     rolled_back) when its version AND content sha256 equal the active ones;
 *     if they differ: history_mismatch (unknown);
 *  2. otherwise first_observed_run: the first production run with the active
 *     content sha256 after the last run of any other version ("active at least
 *     since"), only when all runs were read;
 *  3. otherwise unknown. Unknown means: no candidate (the analyzer requires it). */
const {createSupabaseGuard}=require('../supabase-identity-guard.cjs');
const {analyse,THRESHOLDS,EXCLUSIONS,ANALYZER_VERSION}=require('./signal-analyzer.cjs');
const {compareVersions,RULES:MONITOR_RULES}=require('./monitoring/version-monitor.cjs');
const {DIRECTORS}=require('./skill-registry.cjs');
const {PROFILES,profileFor,viewBlocker}=require('./evolution-registry.cjs');
const lunaEvidence=require('../luna/luna-evidence.cjs');
const BASE='https://jrevhzvrgenucuozjowm.supabase.co';
const PUBLISHABLE='sb_publishable_I6J83nHsrxP_URkHATH7zw_t0UEcySL';
const ORIGIN='https://mr-tanq.github.io';
const PILOTS=Object.freeze(Object.keys(PROFILES));
const PRIVATE=Object.freeze(['wellbeing-director','markets-director']);
const PAGE=1000,MAX_RUN_PAGES=20,MAX_HISTORY_PAGES=10;
const RUN_FIELDS='run_id,director_id,surface,engine,started_at,effective_status,usage_status,usage_reconciliation,skills,fallbacks,'+
 'result_link_status,latest_verdict,latest_reasons,run_purpose,brief_fingerprint,request_key_sha256,requested_model,models';
const HISTORY_FIELDS='seq,proposal_id,skill_name,event,version,content_sha256,previous_version,previous_content_sha256,pr_number,reason_code,at';
const ACTIVATION=Object.freeze(['baseline','deployed','rolled_back']);
const UUID=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i,TS=/^\d{4}-\d{2}-\d{2}T[0-9:.]+(?:Z|[+-]\d{2}:?\d{2})?$/,
 SHA=/^[0-9a-f]{64}$/,VERSION=/^\d+\.\d+(?:\.\d+)?$/;
// The active version of each skill, from what the Director's composition really uses.
function crowActive(){
 const {crowContext}=require('../crow/crow-context.cjs');
 const out=new Map();
 for(const surface of ['chat','delegation','thursday-song'])
  for(const m of crowContext(surface).manifest){
   if(out.has(m.name))continue;
   out.set(m.name,{skill_name:m.name,skill_version:m.version,content_sha256:m.contentSha256,source:m.source});
  }
 return [...out.values()];
}
// Luna: the version her selector would load; every skill reads as not active while Luna Skills are OFF.
const lunaActive=env=>require('../luna/luna-skills.cjs').lunaActive(env);
const ACTIVE=Object.freeze({'studio-director':crowActive,'listening-director':lunaActive});
// Where each profile's runs come from (owner token, RLS).
const SOURCE=Object.freeze({skill_run_facts:{view:'paperworld_skill_run_facts_v1',fields:RUN_FIELDS},
 luna_outcomes:{view:'paperworld_luna_evolution_facts_v1',fields:lunaEvidence.FIELDS}});
/* activeSince(skill, active, history, rows, runsComplete) -> {at, source, ...} */
function activeSince({skill,version,contentSha256,history,historyComplete,rows,runsComplete}){
 if(!historyComplete)return {at:null,source:'history_unavailable'};
 const acts=history.filter(h=>h.skill_name===skill&&ACTIVATION.includes(h.event)).sort((a,b)=>a.seq-b.seq);
 if(acts.length){const last=acts[acts.length-1];
  return last.version===version&&last.content_sha256===contentSha256
   ?{at:last.at,source:'evolution_history',event:last.event,seq:last.seq}
   :{at:null,source:'history_mismatch'}}
 if(!runsComplete)return {at:null,source:'runs_incomplete'};
 let since=null;// first run of the active sha after the latest run of another version
 for(const r of rows){// oldest first
  const e=Array.isArray(r.skills)?r.skills.find(x=>x?.name===skill):null;
  if(!e||r.run_purpose!=='production')continue;
  if(e.contentSha256===contentSha256&&e.version===version){if(!since)since=r.started_at}
  else since=null;
 }
 return since?{at:since,source:'first_observed_run',lowerBound:true}:{at:null,source:'unknown'};
}
// Partial data: absolute counts are lower bounds; shares and conclusions are unknown.
function partial(x){
 const P=x.progress||{};
 const lb=p=>({have:p?.have??null,need:p?.need??null,lowerBound:true,met:Number.isFinite(p?.have)&&p.have>=p.need});
 const progress={independentRequests:lb(P.independentRequests),rated:lb(P.rated),weeks:lb(P.weeks),
  ratedShare:{have:null,rated:null,of:null,need:P.ratedShare?.need??null,unknown:true}};
 const reasonCounts=Object.fromEntries(Object.entries(x.reasonCounts||{}).map(([k,c])=>[k,{...c,distinctBriefs:null,lowerBound:true}]));
 return {...x,dataComplete:false,outcome:'undetermined',why:['data_incomplete'],candidateReasons:[],progress,missing:[],
  undetermined:Object.keys(progress).filter(k=>!progress[k].met),distinctBriefs:null,reasonCounts};
}
function makeSkillEvolution({fetcher=globalThis.fetch,guard,clock=Date.now,activeFor=ACTIVE,pageSize=PAGE,maxRunPages=MAX_RUN_PAGES,env=process.env,warn=(...a)=>console.warn(...a)}={}){
 guard=guard||createSupabaseGuard({baseUrl:BASE,publicKey:PUBLISHABLE,fetcher});
 const deny=(status,error,stage)=>{if(status>=500)try{warn('[skill-evolution]',stage||'-',error)}catch(_){}
  return {status,body:{error,...(stage?{stage}:{})}}};
 async function get(bearer,path){
  const r=await fetcher(BASE+'/rest/v1/'+path,{method:'GET',redirect:'error',signal:AbortSignal.timeout(8000),
   // The OWNER'S token: RLS decides what is visible (never the service role).
   headers:{apikey:PUBLISHABLE,Authorization:bearer,Accept:'application/json'}});
  if(!r?.ok){const e=Error('read_failed');e.status=r?.status;throw e}
  const rows=await r.json();if(!Array.isArray(rows))throw Error('read_failed');
  return rows;
 }
 // Keyset pagination, oldest first; complete=false when the page cap is reached.
 async function readRuns(bearer,directorId,source=SOURCE.skill_run_facts){
  const rows=[];let cursor=null;
  for(let page=0;page<maxRunPages;page++){
   let q=source.view+'?select='+source.fields+'&director_id=eq.'+encodeURIComponent(directorId)+
    '&order=started_at.asc,run_id.asc&limit='+pageSize;
   if(cursor)q+='&or='+encodeURIComponent('(started_at.gt."'+cursor.t+'",and(started_at.eq."'+cursor.t+'",run_id.gt.'+cursor.id+'))');
   const got=await get(bearer,q);
   if(got.length>pageSize)throw Error('page_over_limit');
   if(!got.length)return {rows,complete:true,pages:page+1};// only an empty page proves the end
   rows.push(...got);
   const last=got[got.length-1];
   if(!TS.test(last?.started_at||'')||!UUID.test(last?.run_id||''))throw Error('bad_cursor');
   cursor={t:last.started_at,id:last.run_id};
  }
  return {rows,complete:false,pages:maxRunPages};
 }
 async function readHistory(bearer,directorId){
  const rows=[];let after=0;
  for(let page=0;page<MAX_HISTORY_PAGES;page++){
   const got=await get(bearer,'paperworld_skill_evolution_v1?select='+HISTORY_FIELDS+'&director_id=eq.'+encodeURIComponent(directorId)+
    '&seq=gt.'+after+'&order=seq.asc&limit='+PAGE);
   if(got.length>PAGE)throw Error('page_over_limit');
   if(!got.length)return {rows,complete:true};// only an empty page proves the end
   rows.push(...got);
   after=Number(got[got.length-1].seq);if(!Number.isSafeInteger(after))throw Error('bad_cursor');
  }
  return {rows,complete:false};
 }
 async function handle(input){try{return await run(input)}catch(_){return deny(503,'evolution_failed','unexpected')}}
 async function run({headers={},body}={}){
  if(headers.origin!==ORIGIN)return deny(403,'origin_denied');
  const bearer=headers.authorization||'';
  if(!/^Bearer [A-Za-z0-9_.-]{12,4096}$/.test(bearer))return deny(401,'unauthorized');
  if(typeof body!=='string'||Buffer.byteLength(body)>128)return deny(413,'invalid_body');
  let data;try{data=JSON.parse(body)}catch(_){return deny(400,'invalid_json')}
  if(!data||Object.keys(data).join(',')!=='directorId'||!Object.hasOwn(DIRECTORS,data.directorId))return deny(400,'bad_request');
  try{await guard.authenticate(bearer.slice(7))}catch(_){return deny(401,'unauthorized','identity')}
  const directorId=data.directorId;
  const rules={noScores:true,ownerOnly:true,noProposals:true,readOnly:true};
  if(PRIVATE.includes(directorId))return {status:200,body:{directorId,enabled:false,reason:'private_excluded',rules}};
  const blocker=viewBlocker(directorId,env);
  if(blocker==='not_in_v2_pilot'||!activeFor[directorId])return {status:200,body:{directorId,enabled:false,reason:'not_in_v2_pilot',rules}};
  if(blocker)return {status:200,body:{directorId,enabled:false,reason:blocker,rules}};
  const profile=profileFor(directorId),isLuna=profile.evidence==='luna_outcomes';
  let active;try{active=activeFor[directorId](env)}catch(_){return deny(503,'skills_catalog_failed','skills_catalog')}
  let runs,history;
  try{runs=await readRuns(bearer,directorId,SOURCE[profile.evidence])}catch(_){return deny(503,'ledger_unavailable','ledger_read')}
  // Luna: the evidence adapter turns her outcome records into analyzer rows (ratings = explicit owner feedback on
  // her OWN result only; hints, validator passes and Matt's summaries never count).
  const adapted=isLuna?lunaEvidence.adapt(runs.rows):null;
  if(adapted)runs={...runs,rows:adapted.rows,rawRows:runs.rows.length};
  try{history=await readHistory(bearer,directorId)}catch(_){history={rows:[],complete:false,unavailable:true}}
  const now=clock();
  const fromSkill=active.filter(a=>a.source==='skill'&&VERSION.test(a.skill_version||'')&&SHA.test(a.content_sha256||''));
  const since=Object.fromEntries(fromSkill.map(a=>[a.skill_name,activeSince({skill:a.skill_name,version:a.skill_version,contentSha256:a.content_sha256,
   history:history.rows,historyComplete:history.complete,rows:runs.rows,runsComplete:runs.complete})]));
  // Every active version is passed: "active" and "since when" are separate facts.
  const res=analyse({rows:runs.rows,now,active:fromSkill.map(a=>({director_id:directorId,skill_name:a.skill_name,
   skill_version:a.skill_version,content_sha256:a.content_sha256,active_since:since[a.skill_name].at})),profile});
  const analyses=res.analyses.map(x=>runs.complete?{...x,dataComplete:true}:partial(x));
  // V2 PR 8: monitoring of a deployed version against the previous one (read-only; comparable data only).
  // Per EPOCH, never a lifetime total per hash: the new version only from its deployment (its first real
  // production use) on; the previous version only during its own last activation, up to that deployment.
  // Fail-closed: incomplete history or runs, a history that does not match, or an unknown targeted reason
  // -> no comparison is decided (and so no rollback can be proposed).
  const ACT=['deployed','rolled_back','baseline'];
  const acts=n=>history.rows.filter(h=>h.skill_name===n&&ACT.includes(h.event)).sort((x,y)=>x.seq-y.seq);
  const deployedFor=a=>{const last=acts(a.skill_name).pop();return last&&last.event==='deployed'&&last.content_sha256===a.content_sha256?last:null};
  const deployed=active.map(deployedFor).filter(Boolean);
  let reasons={},reasonsRead=true;
  if(deployed.length){try{const ids=[...new Set(deployed.map(d=>d.proposal_id).filter(id=>UUID.test(id||'')))];
   if(ids.length)for(const p of await get(bearer,'paperworld_skill_proposals_v1?select=id,evidence&id=in.('+ids.join(',')+')'))reasons[p.id]=p?.evidence?.reason||null}catch(_){reasons={};reasonsRead=false}}
  const inWindow=(r,from,to)=>{const t=Date.parse(r.started_at);return Number.isFinite(t)&&t>=Date.parse(from)&&(to==null||t<Date.parse(to))};
  const epochAnalyses=(name,sha,from,to)=>analyse({rows:runs.rows.filter(r=>inWindow(r,from,to)),now,profile})
   .analyses.filter(x=>x.skill_name===name&&x.content_sha256===sha).map(x=>({...x,dataComplete:true}));
  const monitorFor=a=>{
   // Without the full history no epoch is known: nothing is concluded for any skill file.
   if(history.unavailable||!history.complete)return a.source==='skill'?{state:'history_incomplete',comparisons:[]}:null;
   const d=deployedFor(a);if(!d)return null;
   const reason=reasons[d.proposal_id]||null;
   const prev=acts(a.skill_name).filter(h=>h.seq<d.seq).pop();
   const head={proposalId:d.proposal_id||null,deployedSeq:d.seq,deployedAt:d.at,reason,rules:MONITOR_RULES,
    current:{version:d.version,contentSha256:d.content_sha256},previous:{version:d.previous_version,contentSha256:d.previous_content_sha256}};
   if(!prev)return {...head,state:'history_incomplete',comparisons:[]};
   if(prev.content_sha256!==d.previous_content_sha256||prev.version!==d.previous_version)return {...head,state:'history_mismatch',comparisons:[]};
   const epochs={current:{from:d.at,to:null},previous:{from:prev.at,to:d.at}};
   if(!runs.complete)return {...head,epochs,state:'runs_incomplete',comparisons:[]};
   if(!reasonsRead||!reason||!d.proposal_id)return {...head,epochs,state:'reason_unknown',comparisons:[]};
   const list=[...epochAnalyses(a.skill_name,d.content_sha256,d.at,null),...epochAnalyses(a.skill_name,prev.content_sha256,prev.at,d.at)];
   return {...head,epochs,state:'ok',
    comparisons:compareVersions({analyses:list,current:{sha:d.content_sha256},previous:{sha:prev.content_sha256},reason})}};
  const skills=active.map(a=>({name:a.skill_name,monitoring:monitorFor(a),active:{version:a.skill_version||null,contentSha256:a.content_sha256||null,source:a.source,
    since:since[a.skill_name]||{at:null,source:a.source==='skill'?'unknown':'not_from_skill_file'}},
   analyses:analyses.filter(x=>x.skill_name===a.skill_name).map(({director_id,skill_name,...x})=>x),
   history:history.rows.filter(h=>h.skill_name===a.skill_name).map(h=>({seq:h.seq,event:h.event,version:h.version,contentSha256:h.content_sha256,
    previousVersion:h.previous_version,previousContentSha256:h.previous_content_sha256,prNumber:h.pr_number,reasonCode:h.reason_code,at:h.at}))}));
  const out={directorId,enabled:true,analyzerVersion:ANALYZER_VERSION,thresholds:THRESHOLDS,exclusionReasons:EXCLUSIONS,
   data:{runsRead:runs.rows.length,complete:runs.complete,pages:runs.pages,historyComplete:history.complete,historyUnavailable:!!history.unavailable},
   eligibleRuns:res.eligibleRuns,excludedRuns:res.excludedRuns,excluded:res.excluded,skills,rules};
  if(!isLuna)return {status:200,body:out};
  // Luna (L17): adapter exclusions join the analyzer's; side facts are shown apart, never blended into a score.
  const adapterExcluded=Object.values(adapted.excluded).reduce((t,n)=>t+n,0);
  const lunaAnalyses=skills.flatMap(s=>s.analyses.map(x=>({...x,skill_name:s.name})));
  return {status:200,body:{...out,data:{...out.data,runsRead:runs.rawRows},excludedRuns:res.excludedRuns+adapterExcluded,
   excluded:{...res.excluded,...adapted.excluded},exclusionReasons:[...EXCLUSIONS,...lunaEvidence.ADAPTER_EXCLUSIONS],
   luna:{evidence:'paperworld_luna_evolution_facts_v1',reasons:profile.reasons,side:adapted.side,naturalFeedback:lunaEvidence.NATURAL_FEEDBACK,
    collection:lunaEvidence.collection(lunaAnalyses,active.map(a=>a.skill_name),adapted.side.coverage),objectiveBasis:lunaEvidence.OBJECTIVE_BASIS,
    categories:Object.fromEntries(lunaAnalyses.map(x=>[x.skill_name+'|'+x.model+'|'+x.surface+'|'+x.content_sha256,lunaEvidence.classify(x,profile)])),
    report:runs.complete?lunaEvidence.report({adapted,analyses:lunaAnalyses,profile}):{items:[],notifications:false,published:false,undetermined:true},
    skillsActive:active.every(a=>a.source==='skill')}}};
 }
 return Object.freeze({handle});
}
module.exports=Object.freeze({makeSkillEvolution,activeSince,RUN_FIELDS,PAGE,MAX_RUN_PAGES,PILOTS});
