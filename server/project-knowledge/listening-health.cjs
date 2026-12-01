'use strict';
/* Luna 2.0, L2 — Listening Mirror Data Health (deterministic; no AI, no network).
 * evaluateHealth(snapshot) turns what was READ (data files, recent workflow runs,
 * the inventory drift result) into checks with one of five states:
 *   ok       checked, and fine;
 *   warning  checked: partly degraded, or one failed run (not a breakdown);
 *   fail     checked: a verified failure (e.g. consecutive failed runs, a failed run status);
 *   stale    checked: data or a schedule older than two of its own intervals;
 *   unknown  NOT checked: the source could not be read or has no usable evidence.
 * A read problem is always `unknown`, never `fail`: not being able to look is not
 * a fault of the app. Every check carries evidence made of safe aggregates only
 * (counts, booleans, ISO times, workflow paths, fixed reason codes): never a name,
 * an artist, a venue, a note, a user, a token or raw output (enforced by
 * safeEvidence, fail-closed). Thresholds come from the workflows' own cron
 * schedules (from the L1 inventory), never from guesses.
 * The workflow reader of L1 is an inventory parser; nothing here judges security. */
const REPORT_SCHEMA='paperworld-listening-health-v1';
const STATES=Object.freeze(['ok','warning','fail','stale','unknown']);
const HOUR=3600000,MIN=60000;
const GRACE_MIN=30;// a run may start late
const HIGH_FREQUENCY_MIN=60,DAY_MS=24*HOUR;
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
 const dow=new Set([...dowRaw].map(d=>d%7));
 return {minute,hour,dow};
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
// ---------- safe evidence ----------
const ISO=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/,WF=/^\.github\/workflows\/[a-z0-9-]+\.ya?ml$/,
 TOKEN=/^[a-z][a-z0-9_]{0,40}$/,ENUM=/^[A-Z][A-Z_]{0,19}$/,KEY=/^[a-z][A-Za-z0-9]{0,40}$/;
function safeEvidence(e){
 const out={};
 for(const [k,v] of Object.entries(e||{})){
  if(!KEY.test(k))throw Error('unsafe_evidence_key');
  if(v===null||typeof v==='boolean'||(typeof v==='number'&&Number.isFinite(v)))out[k]=v;
  else if(typeof v==='string'&&(ISO.test(v)||WF.test(v)||TOKEN.test(v)||ENUM.test(v)))out[k]=v;
  else if(Array.isArray(v)&&v.length<=20&&v.every(x=>typeof x==='string'&&(WF.test(x)||TOKEN.test(x))))out[k]=[...v];
  else throw Error('unsafe_evidence_value:'+k);
 }
 return out;
}
const iso=t=>new Date(t).toISOString();
const ts=v=>{const t=typeof v==='string'?Date.parse(v):typeof v==='number'?v:NaN;return Number.isFinite(t)?t:null};
const hours=ms=>Math.round(ms/HOUR*10)/10;
const pick=(o,p)=>p.split('.').reduce((a,k)=>a&&typeof a==='object'?a[k]:undefined,o);
const int=v=>Number.isSafeInteger(v)&&v>=0;
const list=v=>Array.isArray(v)?v:v&&typeof v==='object'?Object.values(v):null;
// ---------- what each check reads (reviewed table) ----------
const FRESHNESS=Object.freeze([
 {id:'freshness.discovery',area:'discovery',repo:'concerts',file:'data/recommendations.json',field:'meta.lastUpdated',workflows:['discover-concerts.yml','discover-concerts-full.yml']},
 {id:'freshness.identity',area:'lastfm',repo:'concerts',file:'data/identity.json',field:'meta.lastUpdated',workflows:['fetch-identity.yml']},
 {id:'freshness.listening_history',area:'lastfm',repo:'concerts',file:'data/listening-timeseries.json',field:'meta.lastUpdated',workflows:['fetch-listening-history.yml']},
 {id:'freshness.setlists',area:'setlists',repo:'concerts',file:'data/setlists.json',field:'meta.lastUpdated',workflows:['fetch-setlists.yml']},
 {id:'freshness.warmup_setlists',area:'setlists',repo:'concerts',file:'data/warmup-setlists.json',field:'meta.updatedAt',workflows:['fetch-warmup-setlists.yml']},
 {id:'freshness.friends_events',area:'friends',repo:'friends',file:'data/events.json',field:'updatedAt',workflows:['update-events.yml']}
]);
const FAILED=new Set(['failure','timed_out','startup_failure','action_required']);
// ---------- the checks ----------
function evaluateHealth({now,inventory,files={},runs={},drift=null,previous=null}={}){
 const NOW=ts(now);if(NOW===null)throw Error('now_required');
 const checks=[];
 const add=(id,area,repo,status,reason,evidence={})=>{
  if(!STATES.includes(status))throw Error('bad_state');if(!TOKEN.test(reason))throw Error('bad_reason');
  checks.push({id,area,repo,status,reason,evidence:safeEvidence(evidence)});
 };
 const file=(repo,f)=>files[repo+':'+f]||{ok:false,reason:'not_read'};
 const wfInv=repo=>(inventory&&inventory[repo]&&Array.isArray(inventory[repo].workflows))?inventory[repo].workflows:null;
 const wfRuns=(repo,wf)=>runs[repo+':.github/workflows/'+wf]||{ok:false,reason:'not_read'};
 const lastSuccess=(repo,wfs)=>{let best=null;for(const wf of wfs){const r=wfRuns(repo,wf);if(!r.ok)continue;
  for(const x of r.runs)if(x.conclusion==='success'){const t=ts(x.createdAt);if(t!==null&&(best===null||t>best))best=t}}return best};
 // 1. Freshness against the real schedules.
 for(const f of FRESHNESS){
  const inv=wfInv(f.repo);
  const crons=inv?inv.filter(w=>f.workflows.includes(w.file.split('/').pop())).flatMap(w=>w.schedules||[]):null;
  const gap=crons&&crons.length?maxGapMinutes(crons):null;
  const src=file(f.repo,f.file);
  if(!src.ok){add(f.id,f.area,f.repo,'unknown','source_unreadable',{readProblem:src.reason});continue}
  const t=ts(pick(src.json,f.field));
  if(t===null){add(f.id,f.area,f.repo,'unknown','timestamp_missing');continue}
  if(gap===null){add(f.id,f.area,f.repo,'unknown','no_measurable_schedule',{updatedAt:iso(t)});continue}
  const age=NOW-t,limit=(2*gap+GRACE_MIN)*MIN;
  const ev={updatedAt:iso(t),ageHours:hours(age),scheduleGapHours:hours(gap*MIN),staleAfterHours:hours(limit)};
  if(age<=limit){add(f.id,f.area,f.repo,'ok','fresh',ev);continue}
  // Old data, but the producer ran successfully lately: nothing new to commit is possible (warning, not stale).
  const ok=lastSuccess(f.repo,f.workflows);
  if(ok!==null&&NOW-ok<=limit)add(f.id,f.area,f.repo,'warning','producer_ran_data_not_updated',{...ev,lastSuccessfulRunAt:iso(ok)});
  else add(f.id,f.area,f.repo,'stale','data_older_than_two_intervals',{...ev,...(ok!==null?{lastSuccessfulRunAt:iso(ok)}:{})});
 }
 // 2. GitHub Actions: scheduled workflows and data writers on push.
 for(const repo of ['concerts','friends']){
  const inv=wfInv(repo);
  if(!inv){add('actions.'+repo,'actions',repo,'unknown','inventory_missing');continue}
  const watched=inv.filter(w=>(w.schedules||[]).length||((w.triggers||[]).includes('push')&&w.declaredPermissions&&w.declaredPermissions.contents==='write'));
  for(const w of watched){
   const id='actions.'+repo+'.'+w.file.split('/').pop().replace(/\.ya?ml$/,'').replace(/-/g,'_');
   const scheduled=(w.schedules||[]).length>0,gap=scheduled?maxGapMinutes(w.schedules):null;
   const r=runs[repo+':'+w.file]||{ok:false,reason:'not_read'};
   if(!r.ok){add(id,'actions',repo,'unknown','runs_unreadable',{workflow:w.file,readProblem:r.reason});continue}
   const done=r.runs.filter(x=>x.status==='completed').sort((a,b)=>ts(b.createdAt)-ts(a.createdAt));
   if(!done.length){add(id,'actions',repo,scheduled?'stale':'unknown',scheduled?'no_recent_runs':'no_runs_to_judge',{workflow:w.file,runsConsidered:0});continue}
   const latest=done[0],lt=ts(latest.createdAt);
   let consecutive=0;for(const x of done){if(FAILED.has(x.conclusion))consecutive++;else break}
   const success=done.find(x=>x.conclusion==='success');
   const ev={workflow:w.file,latestConclusion:TOKEN.test(latest.conclusion||'')?latest.conclusion:'other',latestAt:iso(lt),
    consecutiveFailures:consecutive,runsConsidered:done.length,...(success?{lastSuccessAt:iso(ts(success.createdAt))}:{})};
   if(scheduled&&gap!==null&&NOW-lt>(2*gap+GRACE_MIN)*MIN){
    // GitHub delays or drops very frequent schedules: under an hour, missing runs are a
    // warning ("runs less often than declared") until a whole day passes without any run.
    const sched={...ev,scheduleGapHours:hours(gap*MIN),sinceLatestRunHours:hours(NOW-lt)};
    if(gap<HIGH_FREQUENCY_MIN&&NOW-lt<=DAY_MS)add(id,'actions',repo,'warning','schedule_runs_less_often_than_declared',sched);
    else add(id,'actions',repo,'stale','schedule_not_running',sched);
    continue;
   }
   if(consecutive>=2)add(id,'actions',repo,'fail','consecutive_failed_runs',ev);
   else if(consecutive===1)add(id,'actions',repo,'warning','latest_run_failed_once',ev);
   else if(latest.conclusion==='success')add(id,'actions',repo,'ok','latest_run_succeeded',ev);
   else add(id,'actions',repo,'warning','latest_run_not_successful',ev);
  }
 }
 // 3. Concert discovery (the run's own report).
 {
  const src=file('concerts','data/recommendations.json');
  if(!src.ok)add('discovery.run','discovery','concerts','unknown','source_unreadable',{readProblem:src.reason});
  else{
   const m=src.json&&src.json.meta||{},c=m.crawl||{},f=m.festivals||{};
   const status=typeof m.runStatus==='string'?m.runStatus:null;
   const n=list(src.json.concerts);
   const ev={runStatus:status&&/^(SUCCESS|PARTIAL|DEGRADED|FAILED|ERROR)$/.test(status)?status:status===null?null:'OTHER',
    daysTotal:int(c.daysTotal)?c.daysTotal:null,daysMissing:int(c.daysMissing)?c.daysMissing:null,daysStale:int(c.daysStale)?c.daysStale:null,
    concertsFailed:int(c.concertsFailed)?c.concertsFailed:null,festivalMonthsMissing:int(f.monthsMissing)?f.monthsMissing:null,
    festivalEditionsFailed:int(f.editionsFailed)?f.editionsFailed:null,recommendations:n?n.length:null};
   if(status===null||!int(c.daysTotal))add('discovery.run','discovery','concerts','unknown','run_report_missing',ev);
   else if(/^(FAILED|ERROR)$/.test(status))add('discovery.run','discovery','concerts','fail','run_status_failed',ev);
   else if(c.daysTotal>0&&int(c.daysMissing)&&c.daysMissing*2>=c.daysTotal)add('discovery.run','discovery','concerts','fail','most_days_missing',ev);
   else if(status!=='SUCCESS'||c.daysMissing>0||c.daysStale>0||c.concertsFailed>0||f.monthsMissing>0||f.editionsFailed>0)
    add('discovery.run','discovery','concerts','warning','partial_run',ev);
   else if(n&&n.length===0)add('discovery.run','discovery','concerts','warning','no_recommendations',ev);
   else add('discovery.run','discovery','concerts','ok','run_complete',ev);
  }
 }
 // 4. Last.fm and Self.
 {
  const id=file('concerts','data/identity.json'),hist=file('concerts','data/listening-timeseries.json');
  if(!id.ok)add('lastfm.identity','lastfm','concerts','unknown','source_unreadable',{readProblem:id.reason});
  else{
   const top=list(id.json.topArtistsOverall),complete=id.json.meta&&id.json.meta.artistCountsComplete;
   const ev={topArtists:top?top.length:null,artistCountsComplete:typeof complete==='boolean'?complete:null};
   if(!top)add('lastfm.identity','lastfm','concerts','unknown','profile_missing',ev);
   else if(top.length===0)add('lastfm.identity','lastfm','concerts','fail','empty_profile',ev);
   else if(complete===false)add('lastfm.identity','lastfm','concerts','warning','artist_counts_incomplete',ev);
   else add('lastfm.identity','lastfm','concerts','ok','profile_present',ev);
  }
  if(!hist.ok)add('lastfm.history','lastfm','concerts','unknown','source_unreadable',{readProblem:hist.reason});
  else{
   const m=hist.json.meta||{};const ev={weeksFetched:int(m.weeksFetched)?m.weeksFetched:null,weeksAvailable:int(m.weeksAvailable)?m.weeksAvailable:null,
    backfillComplete:typeof m.backfillComplete==='boolean'?m.backfillComplete:null};
   if(ev.weeksFetched===null||ev.weeksAvailable===null)add('lastfm.history','lastfm','concerts','unknown','history_report_missing',ev);
   else if(ev.weeksFetched<ev.weeksAvailable||ev.backfillComplete===false)add('lastfm.history','lastfm','concerts','warning','history_incomplete',ev);
   else add('lastfm.history','lastfm','concerts','ok','history_complete',ev);
  }
 }
 // 5. TicketSwap and official ticket offers (a paused budget is not a fault).
 {
  const cr=file('concerts','data/ticketswap-credits.json'),tw=file('concerts','data/ticketswap.json');
  if(!cr.ok||!tw.ok)add('tickets.ticketswap','tickets','concerts','unknown','source_unreadable',{readProblem:(!cr.ok?cr:tw).reason});
  else{
   const blocked=ts(cr.json.blockedUntil),remaining=cr.json.remaining,entries=list(tw.json.entries);
   const ev={creditsRemaining:int(remaining)?remaining:null,budgetPausedUntil:blocked&&blocked>NOW?iso(blocked):null,entries:entries?entries.length:null};
   if(!int(remaining)||!entries)add('tickets.ticketswap','tickets','concerts','unknown','ticketswap_report_missing',ev);
   else if(blocked&&blocked>NOW)add('tickets.ticketswap','tickets','concerts','warning','budget_paused',ev);
   else if(remaining===0)add('tickets.ticketswap','tickets','concerts','warning','credits_exhausted',ev);
   else add('tickets.ticketswap','tickets','concerts','ok','ticketswap_available',ev);
  }
  const of=file('concerts','data/official-ticket-offers.json');
  if(!of.ok)add('tickets.official','tickets','concerts','unknown','source_unreadable',{readProblem:of.reason});
  else{
   const b=of.json.providerBackoff,entries=list(of.json.entries);
   const active=b&&typeof b==='object'?Object.values(b).filter(v=>{const t=ts(v);return t!==null&&t>NOW}).length:null;
   const ev={entries:entries?entries.length:null,providersBackingOff:active};
   if(!entries||active===null)add('tickets.official','tickets','concerts','unknown','offers_report_missing',ev);
   else if(active>0)add('tickets.official','tickets','concerts','warning','providers_backing_off',ev);
   else add('tickets.official','tickets','concerts','ok','offers_available',ev);
  }
 }
 // 6. Setlists and warm-up setlists (a few errors are partial, not a breakdown).
 {
  const s=file('concerts','data/setlists.json');
  if(!s.ok)add('setlists.archive','setlists','concerts','unknown','source_unreadable',{readProblem:s.reason});
  else{
   const m=s.json.meta||{};const ev={checked:int(m.checked)?m.checked:null,withSetlist:int(m.withSetlist)?m.withSetlist:null,
    errors:int(m.errors)?m.errors:null,remaining:int(m.remaining)?m.remaining:null,stopped:m.stoppedReason!=null&&m.stoppedReason!==''};
   if(ev.checked===null||ev.errors===null)add('setlists.archive','setlists','concerts','unknown','setlist_report_missing',ev);
   else if(ev.checked>0&&ev.errors*2>=ev.checked)add('setlists.archive','setlists','concerts','fail','most_lookups_failed',ev);
   else if(ev.errors>0||ev.stopped)add('setlists.archive','setlists','concerts','warning','some_lookups_failed',ev);
   else add('setlists.archive','setlists','concerts','ok','setlists_complete',ev);
  }
  const w=file('concerts','data/warmup-setlists.json');
  if(!w.ok)add('setlists.warmup','setlists','concerts','unknown','source_unreadable',{readProblem:w.reason});
  else{
   const m=w.json.meta||{};const ev={checked:int(m.checked)?m.checked:null,errors:int(m.errors)?m.errors:null,pending:int(m.pending)?m.pending:null};
   if(ev.checked===null||ev.errors===null)add('setlists.warmup','setlists','concerts','unknown','warmup_report_missing',ev);
   else if(ev.checked>0&&ev.errors*2>=ev.checked)add('setlists.warmup','setlists','concerts','fail','most_lookups_failed',ev);
   else if(ev.errors>0)add('setlists.warmup','setlists','concerts','warning','some_lookups_failed',ev);
   else add('setlists.warmup','setlists','concerts','ok','warmup_complete',ev);
  }
 }
 // 7. Duplicates and completeness (counts only; ids and names never leave this function).
 const norm=v=>String(v==null?'':v).trim().toLowerCase().replace(/\s+/g,' ');
 const dupCount=(items,key)=>{const seen=new Set();let d=0;for(const x of items){const k=key(x);if(!k)continue;if(seen.has(k))d++;else seen.add(k)}return d};
 const dataset=(id,repo,f,path_,required,extra)=>{
  const src=file(repo,f);
  if(!src.ok){add(id,'data',repo,'unknown','source_unreadable',{readProblem:src.reason});return}
  const items=Array.isArray(pick(src.json,path_))?pick(src.json,path_):null;
  if(!items){add(id,'data',repo,'unknown','records_missing');return}
  const ev={records:items.length,duplicateIds:dupCount(items,x=>x&&x.id!=null?String(x.id):null),
   duplicateEvents:dupCount(items,x=>x&&x.date&&x.venue?norm(x.date)+'|'+norm(x.venue)+'|'+norm(x.artist):null),
   missingRequired:items.filter(x=>!x||required.some(k=>x[k]==null||x[k]==='')).length,...(extra?extra(src.json,items):{})};
  const share=(n)=>items.length?n/items.length:0;
  if(ev.duplicateIds>0||share(ev.duplicateEvents)>0.02||share(ev.missingRequired)>0.02||ev.countMismatch)add(id,'data',repo,'warning','data_quality_issues',ev);
  else add(id,'data',repo,'ok','data_consistent',ev);
 };
 dataset('data.archive','concerts','data/archive.json','concerts',['id','date','artist'],(j,items)=>{
  const total=j.meta&&int(j.meta.totalConcerts)?j.meta.totalConcerts:null;return {declaredTotal:total,countMismatch:total!==null&&total!==items.length}});
 dataset('data.planned','concerts','data/planned.json','concerts',['id','date','artist']);
 dataset('data.recommendations','concerts','data/recommendations.json','concerts',['id','date','artist']);
 dataset('data.friends_events','friends','data/events.json','events',['id','date','artist','venue']);
 // 8. Friends Edition source coverage.
 {
  const ev_=file('friends','data/events.json'),au=file('friends','data/source-audit.json');
  if(!ev_.ok||!au.ok)add('friends.coverage','friends','friends','unknown','source_unreadable',{readProblem:(!ev_.ok?ev_:au).reason});
  else{
   const events=list(ev_.json.events),cov=ev_.json.coverage||{},countries=Array.isArray(cov.countries)?cov.countries.filter(c=>/^[A-Z]{2}$/.test(c)):[];
   const byCountry=au.json.imageCoverageByCountry&&typeof au.json.imageCoverageByCountry==='object'?au.json.imageCoverageByCountry:{};
   const published=int(au.json.totalPublished)?au.json.totalPublished:null;
   const empty=countries.filter(c=>!(byCountry[c]&&int(byCountry[c].events)&&byCountry[c].events>0));
   const sources=au.json.sources&&typeof au.json.sources==='object'?Object.keys(au.json.sources).length:null;
   const ev={events:events?events.length:null,auditPublished:published,countries:countries.length,countriesWithoutEvents:empty.length,
    sources,feedError:typeof cov.greeceFeedError==='string'&&cov.greeceFeedError!=='',
    auditMatchesCatalog:ts(au.json.catalogUpdatedAt)!==null&&ts(au.json.catalogUpdatedAt)===ts(ev_.json.updatedAt)};
   const prev=previous&&previous.friendsEvents;
   if(int(prev))ev.previousEvents=prev;
   if(!events||published===null)add('friends.coverage','friends','friends','unknown','coverage_report_missing',ev);
   else if(events.length===0)add('friends.coverage','friends','friends','fail','catalog_empty',ev);
   else if(empty.length||ev.feedError||!ev.auditMatchesCatalog||Math.abs(events.length-published)>0.05*published||(int(prev)&&events.length<0.8*prev))
    add('friends.coverage','friends','friends','warning','coverage_degraded',ev);
   else add('friends.coverage','friends','friends','ok','coverage_complete',ev);
  }
 }
 // 9. Inventory drift (L1): Luna's knowledge vs the app.
 if(!drift||drift.valid!==true)add('knowledge.drift','knowledge','*','unknown','drift_not_comparable',{why:drift&&TOKEN.test(drift.reason||'')?drift.reason:'not_run'});
 else if(drift.drift.length)add('knowledge.drift','knowledge','*','warning','knowledge_out_of_date',{changes:drift.drift.length,
  areas:[...new Set(drift.drift.map(d=>String(d.area).replace(/\./g,'_')))].sort().filter(a=>TOKEN.test(a))});
 else add('knowledge.drift','knowledge','*','ok','knowledge_current',{changes:0});
 checks.sort((a,b)=>a.id.localeCompare(b.id));
 const summary=Object.fromEntries(STATES.map(s=>[s,checks.filter(c=>c.status===s).length]));
 return {schema:REPORT_SCHEMA,generatedAt:iso(NOW),summary,checks};
}
module.exports=Object.freeze({evaluateHealth,maxGapMinutes,parseCron,safeEvidence,FRESHNESS,STATES,REPORT_SCHEMA});
