'use strict';
/* Luna 2.0, L2 — Listening Mirror Data Health (deterministic; no AI, no network).
 * evaluateHealth(snapshot) turns what was READ (data files, recent workflow runs,
 * the inventory drift result) into checks with one of five states:
 *   ok       checked, and fine;
 *   warning  checked: partly degraded, or one failed run (not a breakdown);
 *   fail     checked: a verified failure (consecutive failed runs, a failed run status...);
 *   stale    checked: data or a schedule older than two of its own intervals;
 *   unknown  NOT checked: unreadable, malformed, or no trustworthy evidence.
 * Rules:
 *  - A read problem or malformed data is `unknown`, never `fail` and never `ok`.
 *  - The data producers are an explicit, reviewed REGISTRY (not inferred from
 *    workflow permissions). Their schedules come from the L1 inventory of the
 *    checkouts; a schedule taken from the stored inventory is NOT verified, and
 *    nothing is concluded from it (`unknown`, `scheduleVerified:false`).
 *  - A schedule is judged on SCHEDULED runs only: a manual or push run proves
 *    nothing about the schedule. Failures are judged separately, so a stale
 *    schedule never hides consecutive failures.
 *  - Evidence uses a strict ALLOWLIST of fields, each with its own validator
 *    and enum values (fail-closed): counts, hours, booleans, ISO times, workflow
 *    paths from the registry, run ids, commit SHAs and fixed codes. Never a name,
 *    an artist, a venue, a note, a user, a token or raw output.
 * The L1 workflow reader is an inventory parser; nothing here judges security. */
const REPORT_SCHEMA='paperworld-listening-health-v2';
const STATES=Object.freeze(['ok','warning','fail','stale','unknown']);
const HOUR=3600000,MIN=60000,DAY_MS=24*HOUR;
const GRACE_MIN=30,HIGH_FREQUENCY_MIN=60,FUTURE_TOLERANCE_MS=10*MIN,EARLIEST=Date.parse('2000-01-01T00:00:00Z');
// ---------- the data producers (reviewed registry; changed only by PR) ----------
const PRODUCERS=Object.freeze({
 concerts:Object.freeze({
  'discover-concerts.yml':{scheduled:true},'discover-concerts-full.yml':{scheduled:true},
  'fetch-identity.yml':{scheduled:true},'fetch-listening-history.yml':{scheduled:true},'fetch-artist-origins.yml':{scheduled:true},
  'fetch-setlists.yml':{scheduled:true},'fetch-warmup-setlists.yml':{scheduled:true},
  'enrich-artist-images.yml':{scheduled:true},'enrich-concert-schedules.yml':{scheduled:true},'cache-share-photos.yml':{scheduled:true},
  // Event-driven producers (the app writes a request file; there is no schedule to judge).
  'refresh-ticketswap.yml':{scheduled:false},'refresh-official-tickets.yml':{scheduled:false},'search-concerts.yml':{scheduled:false}}),
 friends:Object.freeze({'update-events.yml':{scheduled:true}})
});
const FRESHNESS=Object.freeze([
 {id:'freshness.discovery',area:'discovery',repo:'concerts',file:'data/recommendations.json',field:'meta.lastUpdated',workflows:['discover-concerts.yml','discover-concerts-full.yml']},
 {id:'freshness.identity',area:'lastfm',repo:'concerts',file:'data/identity.json',field:'meta.lastUpdated',workflows:['fetch-identity.yml']},
 {id:'freshness.listening_history',area:'lastfm',repo:'concerts',file:'data/listening-timeseries.json',field:'meta.lastUpdated',workflows:['fetch-listening-history.yml']},
 {id:'freshness.setlists',area:'setlists',repo:'concerts',file:'data/setlists.json',field:'meta.lastUpdated',workflows:['fetch-setlists.yml']},
 {id:'freshness.warmup_setlists',area:'setlists',repo:'concerts',file:'data/warmup-setlists.json',field:'meta.updatedAt',workflows:['fetch-warmup-setlists.yml']},
 {id:'freshness.friends_events',area:'friends',repo:'friends',file:'data/events.json',field:'updatedAt',workflows:['update-events.yml']}
]);
const FAILED=new Set(['failure','timed_out','startup_failure','action_required']);
const CONCLUSIONS=Object.freeze(['success','failure','timed_out','startup_failure','action_required','cancelled','skipped','neutral','stale','other']);
// ---------- cron (5 fields, UTC) ----------
function field(spec,lo,hi){
 const out=new Set();
 for(const part of String(spec).split(',')){
  const m=part.match(/^(\*|\d+(?:-\d+)?)(?:\/(\d+))?$/);if(!m)return null;
  let a=lo,b=hi;if(m[1]!=='*'){const r=m[1].split('-').map(Number);a=r[0];b=r.length>1?r[1]:(m[2]?hi:r[0])}
  const step=m[2]?Number(m[2]):1;if(a<lo||b>hi||a>b||step<1)return null;
  for(let x=a;x<=b;x+=step)out.add(x);
 }
 return out;
}
function parseCron(expr){
 const f=String(expr||'').trim().split(/\s+/);if(f.length!==5)return null;
 // Only weekly-periodic schedules are measured; a day-of-month or month rule is not (unknown).
 if(f[2]!=='*'||f[3]!=='*')return null;
 const minute=field(f[0],0,59),hour=field(f[1],0,23),dowRaw=field(f[4],0,7);
 if(!minute||!hour||!dowRaw)return null;
 return {minute,hour,dow:new Set([...dowRaw].map(d=>d%7))};
}
/* The longest gap (minutes) between two consecutive fire times over one week,
 * for the union of the given crons; null when any cron cannot be measured. */
function maxGapMinutes(crons){
 if(!Array.isArray(crons)||!crons.length)return null;
 const parsed=crons.map(parseCron);if(parsed.some(p=>!p))return null;
 const fires=[];
 for(let t=0;t<7*24*60;t++){const dow=Math.floor(t/1440),h=Math.floor((t%1440)/60),m=t%60;// t=0 is a Sunday 00:00 UTC
  if(parsed.some(p=>p.dow.has(dow)&&p.hour.has(h)&&p.minute.has(m)))fires.push(t)}
 if(!fires.length)return null;
 let gap=fires[0]+7*1440-fires[fires.length-1];
 for(let i=1;i<fires.length;i++)gap=Math.max(gap,fires[i]-fires[i-1]);
 return gap;
}
// ---------- strict evidence allowlist ----------
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const isCount=v=>Number.isSafeInteger(v)&&v>=0,isHours=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0,isBool=v=>typeof v==='boolean';
const nullable=f=>v=>v===null||f(v);
const isIso=v=>typeof v==='string'&&ISO.test(v)&&Number.isFinite(Date.parse(v));
const isWorkflow=v=>typeof v==='string'&&/^\.github\/workflows\/[a-z0-9-]+\.yml$/.test(v)&&Object.values(PRODUCERS).some(p=>Object.hasOwn(p,v.slice('.github/workflows/'.length)));
const oneOf=list=>v=>list.includes(v);
const READ_PROBLEMS=Object.freeze(['not_read','missing','unreadable','symlink','not_a_file','too_large','invalid_json','checkout_unproven',
 'network_error','invalid_response','host_not_allowed','not_a_directory',...[400,401,403,404,408,409,410,422,429,500,502,503,504,0].map(c=>'http_'+c),'http_other']);
const DRIFT_AREAS=Object.freeze(['android','dataFiles','hosts_client','hosts_scripts','modules','paperworld','repository','settings','views','workflows']);
// Every reason code an L2 check may carry (the report contract accepts no other).
const REASONS=Object.freeze(['artist_counts_incomplete','budget_paused','catalog_empty','consecutive_failed_runs','consecutive_failed_scheduled_runs','coverage_complete','coverage_degraded','credits_exhausted','data_consistent','data_older_than_two_intervals','data_quality_issues','drift_not_comparable','empty_profile','evaluation_error','fresh','history_complete','history_incomplete','inventory_missing','knowledge_current','knowledge_out_of_date','latest_run_failed_once','latest_run_not_successful','latest_run_succeeded','latest_scheduled_run_failed','malformed_data','most_days_missing','most_lookups_failed','no_measurable_schedule','no_recommendations','no_runs_to_judge','no_scheduled_runs','offers_available','partial_run','producer_not_in_inventory','producer_ran_data_not_updated','profile_present','providers_backing_off','run_complete','run_status_failed','runs_unreadable','schedule_not_running','schedule_not_verified','schedule_running','schedule_runs_less_often_than_declared','setlists_complete','some_lookups_failed','source_unreadable','ticketswap_available','warmup_complete']);
const EVIDENCE=Object.freeze({
 readProblem:oneOf(READ_PROBLEMS),problem:oneOf(['unexpected_shape','wrong_type','timestamp_missing','timestamp_invalid','timestamp_in_future','metadata_missing']),
 updatedAt:isIso,ageHours:isHours,scheduleGapHours:isHours,staleAfterHours:isHours,sinceLatestRunHours:isHours,
 scheduleVerified:isBool,scheduleFrom:oneOf(['checkouts','stored_inventory','none']),
 lastSuccessfulRunAt:isIso,workflow:isWorkflow,runsConsidered:isCount,scheduledRunsConsidered:isCount,consecutiveFailures:isCount,
 latestConclusion:oneOf(CONCLUSIONS),latestEvent:oneOf(['schedule','push','workflow_dispatch']),latestAt:isIso,latestRunId:v=>Number.isSafeInteger(v)&&v>0,
 latestHeadSha:v=>typeof v==='string'&&/^[0-9a-f]{40}$/.test(v),lastSuccessAt:isIso,
 runStatus:nullable(oneOf(['SUCCESS','PARTIAL','DEGRADED','FAILED','ERROR','OTHER'])),
 daysTotal:isCount,daysMissing:isCount,daysStale:isCount,concertsFailed:isCount,festivalMonthsMissing:isCount,festivalEditionsFailed:isCount,recommendations:isCount,
 topArtists:isCount,artistCountsComplete:isBool,weeksFetched:isCount,weeksAvailable:isCount,backfillComplete:isBool,
 creditsRemaining:isCount,budgetPausedUntil:nullable(isIso),entries:isCount,providersBackingOff:isCount,
 checked:isCount,withSetlist:isCount,errors:isCount,remaining:isCount,stopped:isBool,pending:isCount,
 records:isCount,duplicateIds:isCount,duplicateEvents:isCount,missingRequired:isCount,declaredTotal:isCount,countMismatch:isBool,
 events:isCount,auditPublished:isCount,countries:isCount,countriesWithoutEvents:isCount,sources:isCount,feedError:isBool,auditMatchesCatalog:isBool,
 coverageHistory:oneOf(['not_tested','compared']),previousEvents:isCount,
 changes:isCount,areas:v=>Array.isArray(v)&&v.length<=DRIFT_AREAS.length&&v.every(x=>DRIFT_AREAS.includes(x)),
 why:oneOf(['not_run','current_incomplete','stored_incomplete','checkout_unproven','stored_inventory_unreadable'])
});
function safeEvidence(e){
 const out={};
 for(const [k,v] of Object.entries(e||{})){
  if(!Object.hasOwn(EVIDENCE,k))throw Error('unsafe_evidence_key:'+k);
  if(!EVIDENCE[k](v))throw Error('unsafe_evidence_value:'+k);
  out[k]=Array.isArray(v)?[...v]:v;
 }
 return out;
}
// ---------- strict readers (malformed data is unknown, never a crash) ----------
class Malformed extends Error{constructor(problem){super(problem);this.problem=problem}}
const isObj=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const iso=t=>new Date(t).toISOString();
const hours=ms=>Math.round(ms/HOUR*10)/10;
function obj(v){if(!isObj(v))throw new Malformed(v===undefined||v===null?'metadata_missing':'wrong_type');return v}
function count(v,{optional=false}={}){if(v===undefined&&optional)return null;if(!isCount(v))throw new Malformed(v===undefined||v===null?'metadata_missing':'wrong_type');return v}
function bool(v,{optional=false}={}){if(v===undefined&&optional)return null;if(!isBool(v))throw new Malformed(v===undefined||v===null?'metadata_missing':'wrong_type');return v}
function arr(v){if(Array.isArray(v))return v;if(isObj(v))return Object.values(v);throw new Malformed(v===undefined||v===null?'metadata_missing':'wrong_type')}
// A time: an ISO-8601 string (with a zone) or epoch milliseconds, after 2000 and not in the future.
function time(v,now,{optional=false,future=false}={}){
 if((v===undefined||v===null||v===0)&&optional)return null;
 if(v===undefined||v===null||v==='')throw new Malformed('timestamp_missing');
 let t;
 if(typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/.test(v))t=Date.parse(v);
 else if(typeof v==='number'&&Number.isSafeInteger(v))t=v;
 else throw new Malformed('timestamp_invalid');
 if(!Number.isFinite(t)||t<EARLIEST)throw new Malformed('timestamp_invalid');
 if(!future&&t>now+FUTURE_TOLERANCE_MS)throw new Malformed('timestamp_in_future');
 return t;
}
// ---------- the checks ----------
function evaluateHealth({now,inventory,scheduleSource='checkouts',files={},runs={},drift=null,previous=null}={}){
 const NOW=typeof now==='string'&&ISO.test(now)?Date.parse(now):NaN;if(!Number.isFinite(NOW))throw Error('now_required');
 const checks=[];
 const add=(id,area,repo,status,reason,evidence={})=>{
  if(!STATES.includes(status))throw Error('bad_state');if(!REASONS.includes(reason))throw Error('bad_reason');
  // `state` = the shared Luna vocabulary (luna-report-contract.cjs); for L2 it equals the status.
  checks.push({id,area,repo,status,state:status,reason,evidence:safeEvidence(evidence)});
 };
 // Run one check; malformed input becomes `unknown` with the problem, never a crash.
 const guard=(id,area,repo,fn)=>{
  try{fn()}catch(e){
   if(e instanceof Malformed)add(id,area,repo,'unknown','malformed_data',{problem:e.problem});
   else if(/^unsafe_evidence|^bad_/.test(e.message))throw e;
   else add(id,area,repo,'unknown','evaluation_error');
  }
 };
 const file=(repo,f)=>files[repo+':'+f]||{ok:false,reason:'not_read'};
 const unreadable=(id,area,repo,src)=>add(id,area,repo,'unknown','source_unreadable',{readProblem:READ_PROBLEMS.includes(src.reason)?src.reason:'not_read'});
 const verified=scheduleSource==='checkouts';
 const invWf=(repo,wf)=>{const l=inventory&&inventory[repo]&&Array.isArray(inventory[repo].workflows)?inventory[repo].workflows:null;
  return l?l.find(w=>w&&w.file==='.github/workflows/'+wf)||null:undefined};
 // Completed runs of a workflow on main, newest first; malformed rows are dropped.
 const runList=(repo,wf)=>{
  const r=runs[repo+':.github/workflows/'+wf];
  if(!r||!r.ok)return {ok:false,reason:r&&READ_PROBLEMS.includes(r.reason)?r.reason:'not_read'};
  const rows=(Array.isArray(r.runs)?r.runs:[]).filter(x=>isObj(x)&&x.status==='completed'&&['schedule','push','workflow_dispatch'].includes(x.event))
   .map(x=>{let t=null;try{t=time(x.createdAt,NOW)}catch(_){t=null}return t===null?null:{...x,t}}).filter(Boolean).sort((a,b)=>b.t-a.t);
  return {ok:true,rows};
 };
 const runEvidence=x=>({latestConclusion:CONCLUSIONS.includes(x.conclusion)?x.conclusion:'other',latestEvent:x.event,latestAt:iso(x.t),
  ...(Number.isSafeInteger(x.id)&&x.id>0?{latestRunId:x.id}:{}),...(typeof x.headSha==='string'&&/^[0-9a-f]{40}$/.test(x.headSha)?{latestHeadSha:x.headSha}:{})});
 const streak=rows=>{let n=0;for(const x of rows){if(FAILED.has(x.conclusion))n++;else break}return n};
 const gapOf=(repo,wfs)=>{
  const crons=[];
  for(const wf of wfs){const w=invWf(repo,wf);if(!w||!Array.isArray(w.schedules)||!w.schedules.length)return null;crons.push(...w.schedules)}
  return maxGapMinutes(crons);
 };
 const lastSuccess=(repo,wfs)=>{let best=null;for(const wf of wfs){const r=runList(repo,wf);if(!r.ok)continue;
  for(const x of r.rows)if(x.conclusion==='success'&&(best===null||x.t>best))best=x.t}return best};
 const schedEv={scheduleVerified:verified,scheduleFrom:verified?'checkouts':(inventory?'stored_inventory':'none')};
 // 1. Freshness against the real (verified) schedules.
 for(const f of FRESHNESS)guard(f.id,f.area,f.repo,()=>{
  const src=file(f.repo,f.file);if(!src.ok)return unreadable(f.id,f.area,f.repo,src);
  if(!isObj(src.json))throw new Malformed('unexpected_shape');
  const parts=f.field.split('.');let holder=src.json;for(const p of parts.slice(0,-1))holder=obj(holder[p]);
  const t=time(holder[parts[parts.length-1]],NOW);
  const gap=gapOf(f.repo,f.workflows);
  if(gap===null)return add(f.id,f.area,f.repo,'unknown','no_measurable_schedule',{updatedAt:iso(t),...schedEv});
  const age=NOW-t,limit=(2*gap+GRACE_MIN)*MIN;
  const ev={updatedAt:iso(t),ageHours:hours(age),scheduleGapHours:hours(gap*MIN),staleAfterHours:hours(limit),...schedEv};
  // A schedule read from the stored inventory may be out of date: nothing is concluded from it.
  if(!verified)return add(f.id,f.area,f.repo,'unknown','schedule_not_verified',ev);
  if(age<=limit)return add(f.id,f.area,f.repo,'ok','fresh',ev);
  const ok=lastSuccess(f.repo,f.workflows);
  if(ok!==null&&NOW-ok<=limit)return add(f.id,f.area,f.repo,'warning','producer_ran_data_not_updated',{...ev,lastSuccessfulRunAt:iso(ok)});
  add(f.id,f.area,f.repo,'stale','data_older_than_two_intervals',{...ev,...(ok!==null?{lastSuccessfulRunAt:iso(ok)}:{})});
 });
 // 2. GitHub Actions, per registered producer: RUNS (any event) and SCHEDULE (scheduled runs only), separately.
 for(const repo of Object.keys(PRODUCERS))for(const [wf,meta] of Object.entries(PRODUCERS[repo])){
  const base='actions.'+repo+'.'+wf.replace(/\.yml$/,'').replace(/-/g,'_'),path='.github/workflows/'+wf;
  const r=runList(repo,wf);
  guard(base+'.runs','actions',repo,()=>{
   if(!r.ok)return add(base+'.runs','actions',repo,'unknown','runs_unreadable',{workflow:path,readProblem:r.reason});
   if(!r.rows.length)return add(base+'.runs','actions',repo,'unknown','no_runs_to_judge',{workflow:path,runsConsidered:0});
   const n=streak(r.rows),latest=r.rows[0],success=r.rows.find(x=>x.conclusion==='success');
   const ev={workflow:path,runsConsidered:r.rows.length,consecutiveFailures:n,...runEvidence(latest),...(success?{lastSuccessAt:iso(success.t)}:{})};
   if(n>=2)add(base+'.runs','actions',repo,'fail','consecutive_failed_runs',ev);
   else if(n===1)add(base+'.runs','actions',repo,'warning','latest_run_failed_once',ev);
   else if(latest.conclusion==='success')add(base+'.runs','actions',repo,'ok','latest_run_succeeded',ev);
   else add(base+'.runs','actions',repo,'warning','latest_run_not_successful',ev);
  });
  if(!meta.scheduled)continue;
  guard(base+'.schedule','actions',repo,()=>{
   // An unverified (stored) inventory is not consulted for schedules at all.
   if(!verified)return add(base+'.schedule','actions',repo,'unknown','schedule_not_verified',{workflow:path,...schedEv});
   const w=invWf(repo,wf);
   if(w===undefined)return add(base+'.schedule','actions',repo,'unknown','inventory_missing',{workflow:path,...schedEv});
   if(w===null)return add(base+'.schedule','actions',repo,'unknown','producer_not_in_inventory',{workflow:path,...schedEv});
   const gap=Array.isArray(w.schedules)&&w.schedules.length?maxGapMinutes(w.schedules):null;
   if(gap===null)return add(base+'.schedule','actions',repo,'unknown','no_measurable_schedule',{workflow:path,...schedEv});
   if(!r.ok)return add(base+'.schedule','actions',repo,'unknown','runs_unreadable',{workflow:path,readProblem:r.reason,...schedEv});
   const sched=r.rows.filter(x=>x.event==='schedule');
   const ev={workflow:path,scheduleGapHours:hours(gap*MIN),scheduledRunsConsidered:sched.length,...schedEv};
   if(!sched.length)return add(base+'.schedule','actions',repo,'stale','no_scheduled_runs',ev);
   const latest=sched[0],n=streak(sched);
   const full={...ev,consecutiveFailures:n,sinceLatestRunHours:hours(NOW-latest.t),...runEvidence(latest)};
   // Consecutive SCHEDULED failures first: a late schedule never hides them.
   if(n>=2)return add(base+'.schedule','actions',repo,'fail','consecutive_failed_scheduled_runs',full);
   if(NOW-latest.t>(2*gap+GRACE_MIN)*MIN){
    // GitHub delays or drops very frequent schedules: under an hour, a warning until a day passes.
    if(gap<HIGH_FREQUENCY_MIN&&NOW-latest.t<=DAY_MS)return add(base+'.schedule','actions',repo,'warning','schedule_runs_less_often_than_declared',full);
    return add(base+'.schedule','actions',repo,'stale','schedule_not_running',full);
   }
   if(n===1)return add(base+'.schedule','actions',repo,'warning','latest_scheduled_run_failed',full);
   add(base+'.schedule','actions',repo,'ok','schedule_running',full);
  });
 }
 // 3. Concert discovery (the run's own report).
 guard('discovery.run','discovery','concerts',()=>{
  const src=file('concerts','data/recommendations.json');if(!src.ok)return unreadable('discovery.run','discovery','concerts',src);
  const j=obj(src.json),m=obj(j.meta),c=obj(m.crawl),f=m.festivals===undefined?{}:obj(m.festivals);
  if(typeof m.runStatus!=='string')throw new Malformed(m.runStatus===undefined?'metadata_missing':'wrong_type');
  const status=m.runStatus,rec=arr(j.concerts);
  const ev={runStatus:/^(SUCCESS|PARTIAL|DEGRADED|FAILED|ERROR)$/.test(status)?status:'OTHER',daysTotal:count(c.daysTotal),daysMissing:count(c.daysMissing),
   daysStale:count(c.daysStale),concertsFailed:count(c.concertsFailed),festivalMonthsMissing:count(f.monthsMissing,{optional:true})??0,
   festivalEditionsFailed:count(f.editionsFailed,{optional:true})??0,recommendations:rec.length};
  if(ev.daysMissing>ev.daysTotal||ev.daysStale>ev.daysTotal)throw new Malformed('wrong_type');
  if(/^(FAILED|ERROR)$/.test(status))add('discovery.run','discovery','concerts','fail','run_status_failed',ev);
  else if(ev.daysTotal>0&&ev.daysMissing*2>=ev.daysTotal)add('discovery.run','discovery','concerts','fail','most_days_missing',ev);
  else if(status!=='SUCCESS'||ev.daysMissing||ev.daysStale||ev.concertsFailed||ev.festivalMonthsMissing||ev.festivalEditionsFailed)
   add('discovery.run','discovery','concerts','warning','partial_run',ev);
  else if(ev.recommendations===0)add('discovery.run','discovery','concerts','warning','no_recommendations',ev);
  else add('discovery.run','discovery','concerts','ok','run_complete',ev);
 });
 // 4. Last.fm and Self.
 guard('lastfm.identity','lastfm','concerts',()=>{
  const src=file('concerts','data/identity.json');if(!src.ok)return unreadable('lastfm.identity','lastfm','concerts',src);
  const j=obj(src.json),m=obj(j.meta),top=arr(j.topArtistsOverall);
  const ev={topArtists:top.length,artistCountsComplete:bool(m.artistCountsComplete)};
  if(top.length===0)add('lastfm.identity','lastfm','concerts','fail','empty_profile',ev);
  else if(!ev.artistCountsComplete)add('lastfm.identity','lastfm','concerts','warning','artist_counts_incomplete',ev);
  else add('lastfm.identity','lastfm','concerts','ok','profile_present',ev);
 });
 guard('lastfm.history','lastfm','concerts',()=>{
  const src=file('concerts','data/listening-timeseries.json');if(!src.ok)return unreadable('lastfm.history','lastfm','concerts',src);
  const m=obj(obj(src.json).meta);
  const ev={weeksFetched:count(m.weeksFetched),weeksAvailable:count(m.weeksAvailable),backfillComplete:bool(m.backfillComplete)};
  if(ev.weeksFetched>ev.weeksAvailable)throw new Malformed('wrong_type');
  if(ev.weeksFetched<ev.weeksAvailable||!ev.backfillComplete)add('lastfm.history','lastfm','concerts','warning','history_incomplete',ev);
  else add('lastfm.history','lastfm','concerts','ok','history_complete',ev);
 });
 // 5. TicketSwap and official ticket offers (a paused budget is not a fault).
 guard('tickets.ticketswap','tickets','concerts',()=>{
  const cr=file('concerts','data/ticketswap-credits.json'),tw=file('concerts','data/ticketswap.json');
  if(!cr.ok)return unreadable('tickets.ticketswap','tickets','concerts',cr);if(!tw.ok)return unreadable('tickets.ticketswap','tickets','concerts',tw);
  const c=obj(cr.json),blocked=time(c.blockedUntil,NOW,{optional:true,future:true}),remaining=count(c.remaining),entries=arr(obj(tw.json).entries);
  const ev={creditsRemaining:remaining,budgetPausedUntil:blocked!==null&&blocked>NOW?iso(blocked):null,entries:entries.length};
  if(ev.budgetPausedUntil)add('tickets.ticketswap','tickets','concerts','warning','budget_paused',ev);
  else if(remaining===0)add('tickets.ticketswap','tickets','concerts','warning','credits_exhausted',ev);
  else add('tickets.ticketswap','tickets','concerts','ok','ticketswap_available',ev);
 });
 guard('tickets.official','tickets','concerts',()=>{
  const of=file('concerts','data/official-ticket-offers.json');if(!of.ok)return unreadable('tickets.official','tickets','concerts',of);
  const j=obj(of.json),b=j.providerBackoff===undefined?{}:obj(j.providerBackoff),entries=arr(j.entries);
  let active=0;for(const v of Object.values(b)){const t=time(v,NOW,{future:true});if(t>NOW)active++}
  const ev={entries:entries.length,providersBackingOff:active};
  if(active>0)add('tickets.official','tickets','concerts','warning','providers_backing_off',ev);
  else add('tickets.official','tickets','concerts','ok','offers_available',ev);
 });
 // 6. Setlists and warm-up setlists (a few errors are partial, not a breakdown).
 guard('setlists.archive','setlists','concerts',()=>{
  const s=file('concerts','data/setlists.json');if(!s.ok)return unreadable('setlists.archive','setlists','concerts',s);
  const m=obj(obj(s.json).meta);
  if(!(m.stoppedReason===undefined||m.stoppedReason===null||typeof m.stoppedReason==='string'))throw new Malformed('wrong_type');
  const ev={checked:count(m.checked),withSetlist:count(m.withSetlist,{optional:true})??0,errors:count(m.errors),remaining:count(m.remaining,{optional:true})??0,
   stopped:typeof m.stoppedReason==='string'&&m.stoppedReason!==''};
  if(ev.errors>ev.checked)throw new Malformed('wrong_type');
  if(ev.checked>0&&ev.errors*2>=ev.checked)add('setlists.archive','setlists','concerts','fail','most_lookups_failed',ev);
  else if(ev.errors>0||ev.stopped)add('setlists.archive','setlists','concerts','warning','some_lookups_failed',ev);
  else add('setlists.archive','setlists','concerts','ok','setlists_complete',ev);
 });
 guard('setlists.warmup','setlists','concerts',()=>{
  const w=file('concerts','data/warmup-setlists.json');if(!w.ok)return unreadable('setlists.warmup','setlists','concerts',w);
  const m=obj(obj(w.json).meta);
  const ev={checked:count(m.checked),errors:count(m.errors),pending:count(m.pending,{optional:true})??0};
  if(ev.errors>ev.checked)throw new Malformed('wrong_type');
  if(ev.checked>0&&ev.errors*2>=ev.checked)add('setlists.warmup','setlists','concerts','fail','most_lookups_failed',ev);
  else if(ev.errors>0)add('setlists.warmup','setlists','concerts','warning','some_lookups_failed',ev);
  else add('setlists.warmup','setlists','concerts','ok','warmup_complete',ev);
 });
 // 7. Duplicates and completeness (counts only; ids and names never leave this function).
 const norm=v=>typeof v==='string'||typeof v==='number'?String(v).trim().toLowerCase().replace(/\s+/g,' '):'';
 const dupCount=(items,key)=>{const seen=new Set();let d=0;for(const x of items){const k=key(x);if(!k)continue;if(seen.has(k))d++;else seen.add(k)}return d};
 const dataset=(id,repo,f,key,required,extra)=>guard(id,'data',repo,()=>{
  const src=file(repo,f);if(!src.ok)return unreadable(id,'data',repo,src);
  const j=obj(src.json);if(!Array.isArray(j[key]))throw new Malformed(j[key]===undefined||j[key]===null?'metadata_missing':'wrong_type');
  const items=j[key];
  const ev={records:items.length,duplicateIds:dupCount(items,x=>isObj(x)&&(typeof x.id==='string'||typeof x.id==='number')?String(x.id):null),
   duplicateEvents:dupCount(items,x=>isObj(x)&&norm(x.date)&&norm(x.venue)?norm(x.date)+'|'+norm(x.venue)+'|'+norm(x.artist):null),
   missingRequired:items.filter(x=>!isObj(x)||required.some(k=>x[k]==null||x[k]==='')).length,...(extra?extra(j,items):{})};
  const share=n=>items.length?n/items.length:0;
  if(ev.duplicateIds>0||share(ev.duplicateEvents)>0.02||share(ev.missingRequired)>0.02||ev.countMismatch)add(id,'data',repo,'warning','data_quality_issues',ev);
  else add(id,'data',repo,'ok','data_consistent',ev);
 });
 dataset('data.archive','concerts','data/archive.json','concerts',['id','date','artist'],(j,items)=>{
  const total=count(obj(j.meta).totalConcerts);return {declaredTotal:total,countMismatch:total!==items.length}});
 dataset('data.planned','concerts','data/planned.json','concerts',['id','date','artist']);
 dataset('data.recommendations','concerts','data/recommendations.json','concerts',['id','date','artist']);
 dataset('data.friends_events','friends','data/events.json','events',['id','date','artist','venue']);
 // 8. Friends Edition source coverage. History is compared ONLY with a trusted previous snapshot (L4).
 guard('friends.coverage','friends','friends',()=>{
  const e=file('friends','data/events.json'),a=file('friends','data/source-audit.json');
  if(!e.ok)return unreadable('friends.coverage','friends','friends',e);if(!a.ok)return unreadable('friends.coverage','friends','friends',a);
  const ej=obj(e.json),aj=obj(a.json),events=arr(ej.events),cov=obj(ej.coverage),byCountry=obj(aj.imageCoverageByCountry);
  if(!Array.isArray(cov.countries)||!cov.countries.every(c=>typeof c==='string'&&/^[A-Z]{2}$/.test(c)))throw new Malformed('wrong_type');
  if(!(cov.greeceFeedError===undefined||typeof cov.greeceFeedError==='string'))throw new Malformed('wrong_type');
  const empty=cov.countries.filter(c=>!(isObj(byCountry[c])&&isCount(byCountry[c].events)&&byCountry[c].events>0));
  const updated=time(ej.updatedAt,NOW),audited=time(aj.catalogUpdatedAt,NOW);
  const prev=previous&&isCount(previous.friendsEvents)?previous.friendsEvents:null;
  const ev={events:events.length,auditPublished:count(aj.totalPublished),countries:cov.countries.length,countriesWithoutEvents:empty.length,
   sources:Object.keys(obj(aj.sources)).length,feedError:typeof cov.greeceFeedError==='string'&&cov.greeceFeedError!=='',auditMatchesCatalog:updated===audited,
   coverageHistory:prev===null?'not_tested':'compared',...(prev!==null?{previousEvents:prev}:{})};
  if(events.length===0)add('friends.coverage','friends','friends','fail','catalog_empty',ev);
  else if(empty.length||ev.feedError||!ev.auditMatchesCatalog||Math.abs(events.length-ev.auditPublished)>0.05*ev.auditPublished||(prev!==null&&events.length<0.8*prev))
   add('friends.coverage','friends','friends','warning','coverage_degraded',ev);
  else add('friends.coverage','friends','friends','ok','coverage_complete',ev);
 });
 // 9. Inventory drift (L1): Luna's knowledge vs the app.
 guard('knowledge.drift','knowledge','*',()=>{
  if(!drift||drift.valid!==true)return add('knowledge.drift','knowledge','*','unknown','drift_not_comparable',
   {why:drift&&EVIDENCE.why(drift.reason)?drift.reason:'not_run'});
  if(!Array.isArray(drift.drift))throw new Malformed('wrong_type');
  if(drift.drift.length)add('knowledge.drift','knowledge','*','warning','knowledge_out_of_date',{changes:drift.drift.length,
   areas:[...new Set(drift.drift.map(d=>String(d&&d.area).replace(/\./g,'_')))].filter(x=>DRIFT_AREAS.includes(x)).sort()});
  else add('knowledge.drift','knowledge','*','ok','knowledge_current',{changes:0});
 });
 checks.sort((a,b)=>a.id.localeCompare(b.id));
 const summary=Object.fromEntries(STATES.map(s=>[s,checks.filter(c=>c.status===s).length]));
 return {schema:REPORT_SCHEMA,kind:'data_health',generatedAt:iso(NOW),scheduleSource:schedEv.scheduleFrom,summary,checks};
}
module.exports=Object.freeze({REASONS,evaluateHealth,maxGapMinutes,parseCron,safeEvidence,PRODUCERS,FRESHNESS,EVIDENCE,STATES,REPORT_SCHEMA});
