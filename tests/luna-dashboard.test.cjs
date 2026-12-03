'use strict';
// L5 Luna dashboard model: synthetic fixtures only, no network.
const test=require('node:test'),assert=require('node:assert/strict');
const L=require('../js/luna-dashboard.js');
const {populated,empty,SHAS,IDS}=require('./fixtures/luna-dashboard/synthetic.cjs');
const app=(m,a)=>m.apps.find(x=>x.app===a);
const cell=(m,a,view,vp)=>app(m,a).views.find(v=>v.id===view).cells.find(c=>c.viewport===vp);

test('no reports yet: an explicit empty state, never a success',()=>{
 const m=L.model(empty());
 assert.equal(m.empty,true);
 for(const a of m.apps){assert.equal(a.verdict,'none');assert.equal(a.version.verified,null)}
 assert.ok(m.areas.every(a=>a.verdict==='none'));
 assert.equal(m.problems.length,0);
});
test('overall status: open findings or a current confirmed failure first; any gap blocks green',()=>{
 const m=L.model(populated());
 assert.equal(app(m,'concerts').verdict,'fail');
 assert.equal(app(m,'concerts').openCount,3);
 // Friends: both reports current and complete, every tab passed, coverage compared -> ok.
 assert.equal(app(m,'friends').verdict,'ok');
 assert.deepEqual(app(m,'friends').gaps,[]);
 // A current confirmed failure is a failure even if its finding is not loaded.
 const d=populated();d.findings=d.findings.filter(f=>f.repo!=='concerts');
 assert.equal(app(L.model(d),'concerts').verdict,'fail');
 // No problems at all, but untested tabs and Inspector limits -> partial, not ok.
 d.checks=d.checks.filter(c=>!(c.repo==='concerts'&&c.finding_use==='open_or_resolve'&&c.state!=='ok'));
 for(const i of d.inspections)i.checks_count=d.checks.filter(c=>c.inspection_id===i.id).length;
 const q=app(L.model(d),'concerts');
 assert.equal(q.verdict,'partial');
 assert.ok(q.gaps.includes('views_untested')&&q.gaps.includes('inspector_limits'));
});
test('unknown, blocked, not tested and Inspector errors are neither success nor failure',()=>{
 const m=L.model(populated());
 assert.equal(cell(m,'concerts','concerts','mobile').tone,'ok');
 assert.equal(cell(m,'concerts','concerts','desktop').tone,'fail');
 assert.equal(cell(m,'concerts','archive','mobile').tone,'not_tested');
 assert.equal(cell(m,'concerts','archive','desktop').tone,'blocked');
 assert.equal(cell(m,'concerts','mirror','mobile').tone,'inspector');
 // A raw "fail" that may not open a finding (unverified version) is a limitation, not a bug.
 assert.equal(cell(m,'concerts','mirror','desktop').tone,'limit');
 assert.equal(cell(m,'concerts','realm','mobile').tone,'none');
 assert.equal(L.tone({status:'pass',state:'ok',finding_use:'none',finding_use_reason:'version_unverified'}),'limit');
 assert.equal(L.tone({status:'unknown',state:'unknown',finding_use:'none'}),'unknown');
 const limits=m.limitations.map(c=>c.check_id).sort();
 assert.deepEqual(limits,['inspect.concerts.desktop.view.archive','inspect.concerts.desktop.view.mirror','inspect.concerts.mobile.view.archive','inspect.concerts.mobile.view.mirror','lastfm.reachable']);
 // App problems and Inspector limits never overlap.
 assert.ok(!m.problems.some(p=>limits.includes(p.check_id)));
});
test('every known tab appears for both viewports, plus tabs seen in reports',()=>{
 const m=L.model(populated());
 assert.deepEqual(app(m,'concerts').views.map(v=>v.id),['concerts','archive','mirror','identity','realm']);
 assert.deepEqual(app(m,'friends').views.map(v=>v.id),['tonight','archive']);
 for(const a of m.apps)for(const v of a.views)assert.deepEqual(v.cells.map(c=>c.viewport),['mobile','desktop']);
 const d=populated();d.checks.push({inspection_id:IDS.APP_NOW,check_id:'inspect.friends.mobile.view.later',area:'views',repo:'friends',status:'pass',state:'ok',reason:'view_rendered',evidence:{},finding_use:'open_or_resolve',finding_use_reason:null});
 assert.ok(app(L.model(d),'friends').views.some(v=>v.id==='later'));
});
test('data health is grouped by area with a worst-first verdict',()=>{
 const m=L.model(populated()),area=a=>m.areas.find(x=>x.area===a);
 assert.equal(area('tickets').verdict,'fail');
 assert.equal(area('discovery').verdict,'warning');
 assert.equal(area('setlists').verdict,'ok');
 assert.equal(area('lastfm').verdict,'unknown');
 assert.equal(area('actions').verdict,'none');
 assert.equal(area('tickets').counts.fail,1);
});
test('findings: severity first, each status separate, evidence from the report that saw it',()=>{
 const m=L.model(populated());
 assert.deepEqual(m.problems.map(p=>p.state),['fail','fail','stale']);
 assert.equal(m.byStatus.regressed.length,1);
 assert.equal(m.byStatus.acknowledged.length,1);
 assert.equal(m.byStatus.in_progress.length,1);
 assert.equal(m.byStatus.open.length,0);
 assert.equal(m.resolved.length,1);
 assert.deepEqual(m.byStatus.regressed[0].evidence,{viewport:'desktop',overflowPx:42});
 assert.equal(m.byStatus.regressed[0].label,'Listening Mirror · Καρτέλα Live · Υπολογιστής');
 const d=populated();d.checks=d.checks.filter(c=>c.check_id!=='tickets.links');
 assert.equal(L.model(d).byStatus.acknowledged[0].evidence,null);
});
test('last verified version needs inspected = latest main = inventory; current version is judged separately',()=>{
 const m=L.model(populated());
 // Concerts: the newest report was mid-deployment, so the verified one is the older report.
 assert.deepEqual(app(m,'concerts').version.verified,{sha:SHAS.A,at:'2030-05-01T10:00:00Z',runId:103});
 assert.equal(app(m,'concerts').version.now.state,'limit');
 assert.equal(app(m,'friends').version.verified.sha,SHAS.C);
 assert.equal(app(m,'friends').version.now.state,'ok');
 assert.equal(L.verifiedVersion([{kind:'app_inspection',generated_at:'x',sources:{concerts:{inspectedSha:SHAS.A,latestMainSha:SHAS.B,inventorySha:SHAS.A}}}],'concerts'),null);
});
test('history: inspections newest first, transitions labelled, coverage oldest first',()=>{
 const m=L.model(populated());
 assert.equal(m.inspections[0].id,IDS.APP_NOW);
 assert.equal(m.inspections.find(i=>i.id===IDS.APP_STORED).applied,false);
 assert.equal(m.transitions[0].cause,'owner');
 assert.match(m.transitions[0].label,/Εισιτήρια/);
 assert.deepEqual(m.snapshots.map(s=>s.history),['not_tested','dropped','recovered']);
 assert.equal(m.coverageNow.reason,'coverage_recovered');
});
test('the current report is exactly the watermark one; never a fallback to an older report',()=>{
 const d=populated();d.watermarks=[{kind:'app_inspection',inspection_id:IDS.APP_OLD},{kind:'data_health',inspection_id:IDS.HEALTH_NOW}];
 assert.equal(L.model(d).current.app_inspection.id,IDS.APP_OLD);
 // Watermark present but its report not loaded / deleted -> unavailable, NOT the newest stored row.
 const gone=populated();gone.current=gone.current.filter(i=>i.id!==IDS.APP_NOW);gone.inspections=gone.inspections.filter(i=>i.id!==IDS.APP_NOW);
 const m=L.model(gone);
 assert.equal(m.current.app_inspection,null);
 assert.equal(m.currentState.app_inspection,'unavailable');
 assert.ok(app(m,'friends').gaps.includes('app_report_unavailable'));
 assert.notEqual(app(m,'friends').verdict,'ok');
 assert.equal(app(m,'friends').version.now.state,'limit');
 assert.ok(app(m,'concerts').views.every(v=>v.cells.every(c=>c.tone==='none')));
 // Watermarks unreadable -> both unavailable.
 const nw=populated();nw.watermarks=null;nw.failed=['watermarks'];
 assert.deepEqual(L.model(nw).currentState,{data_health:'unavailable',app_inspection:'unavailable'});
 // No watermark -> no current report, even if applied rows exist.
 const none=populated();none.watermarks=[];
 assert.deepEqual(L.model(none).currentState,{data_health:'none',app_inspection:'none'});
 assert.equal(L.model(none).empty,false);
});
test('truncated checks (fewer loaded than checks_count) are partial, never a full OK',()=>{
 const d=populated();d.inspections.find(i=>i.id===IDS.APP_NOW).checks_count+=5;
 const m=L.model(d);
 assert.equal(m.incomplete.app_inspection,true);
 assert.ok(app(m,'friends').gaps.includes('app_checks_incomplete'));
 assert.equal(app(m,'friends').verdict,'partial');
 const h=populated();h.inspections.find(i=>i.id===IDS.HEALTH_NOW).checks_count+=1;
 const mh=L.model(h);
 assert.equal(mh.areas.find(a=>a.area==='setlists').verdict,'partial');
 assert.equal(app(mh,'friends').verdict,'partial');
 const f=populated();f.failed=['checks'];
 assert.equal(app(L.model(f),'friends').verdict,'partial');
});
test('missing reports and failed / incomplete findings never give green',()=>{
 const noHealth=populated();noHealth.watermarks=noHealth.watermarks.filter(w=>w.kind!=='data_health');
 assert.ok(app(L.model(noHealth),'friends').gaps.includes('health_report_none'));
 assert.notEqual(app(L.model(noHealth),'friends').verdict,'ok');
 const ff=populated();ff.findings=null;ff.failed=['findings'];
 const m=L.model(ff);
 assert.equal(app(m,'friends').verdict,'unknown');
 assert.equal(m.incomplete.findings,true);
 const fi=populated();fi.complete.findings=false;
 assert.ok(app(L.model(fi),'friends').gaps.includes('findings_incomplete'));
 assert.equal(app(L.model(fi),'friends').verdict,'partial');
 // A tab with no check in the current report blocks green.
 const tab=populated();tab.checks=tab.checks.filter(c=>c.check_id!=='inspect.friends.desktop.view.archive');
 for(const i of tab.inspections)i.checks_count=tab.checks.filter(c=>c.inspection_id===i.id).length;
 assert.equal(app(L.model(tab),'friends').verdict,'partial');
 assert.ok(app(L.model(tab),'friends').gaps.includes('views_untested'));
});
test('derived Friends coverage checks count in the overall status',()=>{
 const drop=populated();drop.derived=[{...drop.derived[0],state:'warning',reason:'coverage_dropped'}];drop.inspections.find(i=>i.id===IDS.HEALTH_NOW).derived_summary={warning:1};
 assert.equal(app(L.model(drop),'friends').verdict,'warning');
 const none=populated();none.derived=[];none.inspections.find(i=>i.id===IDS.HEALTH_NOW).derived_summary={};
 assert.ok(app(L.model(none),'friends').gaps.includes('coverage_not_compared'));
 assert.equal(app(L.model(none),'friends').verdict,'partial');
 const lost=populated();lost.derived=[];   // summary still says one derived check exists
 assert.ok(app(L.model(lost),'friends').gaps.includes('coverage_unavailable'));
 const failed=populated();failed.failed=['derived'];
 assert.ok(app(L.model(failed),'friends').gaps.includes('coverage_unavailable'));
});
test('sync diagnostics: each server reason separately, every run with its id and code',()=>{
 assert.match(L.syncSummary({state:'rate_limited'}),/1 ανά λεπτό/);
 assert.match(L.syncSummary({state:'unavailable',error:'owner_not_configured'}),/PAPERWORLD_OWNER_ID/);
 assert.match(L.syncSummary({state:'unavailable',error:'credentials_unavailable'}),/διαπιστευτήρια/);
 assert.match(L.syncSummary({state:'unavailable',error:'ingest_unavailable'}),/διακόπηκε/);
 assert.match(L.syncSummary({state:'unavailable',error:'other_code'}),/other_code/);
 assert.match(L.syncSummary({state:'session'}),/έληξε/);
 assert.match(L.syncSummary({state:'owner_changed'}),/δεν στάλθηκε/);
 assert.match(L.syncSummary({state:'done',results:[]}),/Δεν βρέθηκαν νέα/);
 const r={state:'done',results:[{workflow:'luna-data-health.yml',runId:11,state:'applied',error:null},
  {workflow:'luna-app-inspector.yml',runId:12,state:'deferred',error:'time_budget_exhausted'},
  {workflow:'luna-app-inspector.yml',runId:13,state:'rejected',error:'artifact_digest_mismatch'},
  {workflow:'luna-data-health.yml',runId:null,state:'rejected',error:'runs_unreadable'}]};
 assert.equal(L.syncSummary(r),'Συγχρονισμός: Εφαρμόστηκαν 1 · Αναβλήθηκαν (όριο χρόνου) 1 · Απορρίφθηκαν 2.');
 assert.deepEqual(L.syncDetails(r).map(x=>[x.state,x.text]),[
  ['rejected','Απορρίφθηκαν · App Inspector · run 13 · artifact_digest_mismatch'],
  ['rejected','Απορρίφθηκαν · Data Health · run — · runs_unreadable'],
  ['deferred','Αναβλήθηκαν (όριο χρόνου) · App Inspector · run 12 · time_budget_exhausted'],
  ['applied','Εφαρμόστηκαν · Data Health · run 11']]);
 assert.deepEqual(L.syncDetails({state:'rate_limited'}),[]);
 assert.match(L.syncSummary(null),/απέτυχε/);
});
test('evidence rendering keeps only flat values and shortens SHAs',()=>{
 assert.deepEqual(L.evidenceLines({a:1,b:true,c:null,d:SHAS.A,e:{x:1},f:['x','y'],g:[{}]}),[['a','1'],['b','ναι'],['c','—'],['d','aaaaaaa'],['f','x, y']]);
 assert.equal(L.when('2030-05-10T10:00:00Z'),'10/05/2030 12:00');
 assert.equal(L.when('nope'),'—');
});

// ---- cloud client: owner-scoped reads, manual sync, triage (fake fetch, no network) ----
const {createClient}=require('../js/cloud.js');
const OWNER='11111111-1111-4111-8111-111111111111';
function client(handler){
 const calls=[],store=new Map([['paperworld-cloud-session-v1',JSON.stringify({access_token:'synthetic',refresh_token:'r',expires_at:Date.now()+3600e3,user:{id:OWNER}})]]);
 const storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
 const fetcher=async(url,opts={})=>{calls.push({url:String(url),opts});const [status,body]=await handler(String(url),opts);
  return {ok:status>=200&&status<300,status,json:async()=>body,text:async()=>JSON.stringify(body)}};
 return {c:createClient({fetcher,storage}),calls};
}
// A fake PostgREST that honours limit/offset but caps every page at `cap` rows (server max rows).
function rest(tables,{cap=1000,fail=[]}={}){
 return url=>{
  const u=new URL(url),t=u.pathname.split('/').pop();
  if(fail.includes(t))return [500,{message:'synthetic'}];
  let rows=(tables[t]||[]).slice();
  const ins=u.searchParams.get('inspection_id')||u.searchParams.get('id');
  if(ins&&ins.startsWith('in.(')){const set=new Set(ins.slice(4,-1).split(','));const k=u.searchParams.get('inspection_id')?'inspection_id':'id';rows=rows.filter(r=>set.has(r[k]))}
  const off=Number(u.searchParams.get('offset')||0),lim=Number(u.searchParams.get('limit')||1e9);
  return [200,rows.slice(off,off+Math.min(lim,cap))];
 };
}
test('lunaHealth reads only the owner\'s rows, pages past the server cap, and fetches the current reports by exact id',async()=>{
 const checks=Array.from({length:23},(_,i)=>({inspection_id:IDS.APP_NOW,check_id:'c'+String(i).padStart(2,'0')}));
 const {c,calls}=client(rest({paperworld_luna_watermarks_v1:[{kind:'app_inspection',inspection_id:IDS.APP_NOW},{kind:'data_health',inspection_id:'not-a-uuid'}],
  paperworld_luna_inspections_v1:[{id:IDS.APP_NOW,kind:'app_inspection',checks_count:23}],
  paperworld_luna_findings_v1:[{status:'open',last_inspection_id:IDS.HEALTH_NOW},{status:'resolved',last_inspection_id:IDS.APP_OLD}],
  paperworld_luna_checks_v1:checks},{cap:7}));
 const d=await c.lunaHealth();
 assert.equal(d.checks.length,23,'all pages read despite the 7-row cap');
 assert.equal(d.complete.checks,true);
 assert.deepEqual(d.failed,[]);
 assert.deepEqual(d.current.map(i=>i.id),[IDS.APP_NOW]);
 const restCalls=calls.filter(x=>x.url.includes('/rest/v1/'));
 for(const x of restCalls){assert.match(x.url,/owner_id=eq\.11111111-1111-4111-8111-111111111111/);assert.match(x.url,/[?&]limit=\d+&offset=\d+/);assert.match(x.url,/order=/);assert.equal(x.opts.method,'GET')}
 const cur=restCalls.find(x=>x.url.includes('paperworld_luna_inspections_v1')&&x.url.includes('id=in.'));
 assert.ok(cur.url.includes('id=in.('+IDS.APP_NOW+')'),'current report fetched by its watermark id');
 const ck=restCalls.find(x=>x.url.includes('paperworld_luna_checks_v1')).url;
 assert.ok(ck.includes('inspection_id=in.('+IDS.APP_NOW+','+IDS.HEALTH_NOW+')'),ck);
 assert.ok(!ck.includes('not-a-uuid')&&!ck.includes(IDS.APP_OLD));
 assert.match(ck,/order=inspection_id\.asc,check_id\.asc/,'a total order for stable pages');
});
test('pagination is bounded: more rows than the bound -> incomplete; a failed section is reported, not hidden',async()=>{
 const findings=Array.from({length:2005},(_,i)=>({id:String(i),status:'resolved',last_inspection_id:null}));
 const {c}=client(rest({paperworld_luna_findings_v1:findings},{fail:['paperworld_luna_snapshots_v1']}));
 const d=await c.lunaHealth();
 assert.equal(d.findings.length,2000);
 assert.equal(d.complete.findings,false);
 assert.deepEqual(d.failed,['snapshots']);
 assert.equal(d.snapshots,null);
 const m=L.model(d);
 assert.equal(m.incomplete.findings,true);
 assert.ok(m.apps.every(a=>a.verdict!=='ok'));
});
test('lunaHealth with no reports skips the checks queries',async()=>{
 const {c,calls}=client(()=>[200,[]]);
 const d=await c.lunaHealth();
 assert.ok(!calls.some(x=>x.url.includes('paperworld_luna_checks_v1')));
 assert.equal(L.model(d).empty,true);
});
test('lunaSync is bound to the owner who pressed it and maps every server answer',async()=>{
 const answers=[[429,{error:'rate_limited'}],[503,{error:'owner_not_configured'}],[503,{error:'credentials_unavailable'}],[503,{error:'<script>'}],[403,{error:'owner_only'}],[500,{}],
  [200,{state:'done',results:[{workflow:'luna-data-health.yml',runId:9,state:'applied'},{workflow:'luna-app-inspector.yml',runId:8,state:'deferred',error:'time_budget_exhausted'},
   {workflow:'luna-app-inspector.yml',runId:7,state:'rejected',error:'artifact_digest_mismatch'},{workflow:'luna-app-inspector.yml',runId:6,state:'weird'}]}]];
 const {c,calls}=client(()=>answers.shift());
 assert.deepEqual(await c.lunaSync(OWNER),{state:'rate_limited'});
 assert.deepEqual(await c.lunaSync(OWNER),{state:'unavailable',error:'owner_not_configured'});
 assert.deepEqual(await c.lunaSync(OWNER),{state:'unavailable',error:'credentials_unavailable'});
 assert.deepEqual(await c.lunaSync(OWNER),{state:'unavailable',error:null},'unsafe codes are dropped');
 assert.deepEqual(await c.lunaSync(OWNER),{state:'forbidden'});
 assert.deepEqual(await c.lunaSync(OWNER),{state:'failed'});
 const done=await c.lunaSync(OWNER);
 assert.deepEqual(done.results,[{workflow:'luna-data-health.yml',runId:9,state:'applied',error:null},
  {workflow:'luna-app-inspector.yml',runId:8,state:'deferred',error:'time_budget_exhausted'},
  {workflow:'luna-app-inspector.yml',runId:7,state:'rejected',error:'artifact_digest_mismatch'},
  {workflow:'luna-app-inspector.yml',runId:6,state:'rejected',error:'unknown_state'}]);
 for(const x of calls){assert.equal(x.url,'https://jrevhzvrgenucuozjowm.supabase.co/functions/v1/paperworld-luna-health');assert.equal(x.opts.method,'POST');assert.equal(x.opts.body,'{"action":"ingest"}');assert.equal(x.opts.redirect,'error');assert.equal(x.opts.headers.Authorization,'Bearer synthetic')}
 // Another owner: nothing is sent.
 const n=calls.length;
 assert.deepEqual(await c.lunaSync('22222222-2222-4222-8222-222222222222'),{state:'owner_changed'});
 assert.equal(calls.length,n);
 // 401: reported, never retried with a refreshed / different session.
 const {c:c401,calls:k401}=client(()=>[401,{error:'unauthorized'}]);
 assert.deepEqual(await c401.lunaSync(OWNER),{state:'session'});
 assert.equal(k401.length,1);
 const {c:offline}=client(()=>{throw Error('offline')});
 assert.deepEqual(await offline.lunaSync(OWNER),{state:'network'});
});
test('triage goes through the owner-bound write: no call for another owner, no retry after 401',async()=>{
 const {c,calls}=client(()=>[200,'acknowledged']);
 await c.lunaSetFindingStatus(OWNER,IDS.APP_NOW,'acknowledged');
 assert.match(calls[0].url,/rpc\/paperworld_luna_set_finding_status_v1$/);
 assert.deepEqual(JSON.parse(calls[0].opts.body),{p_finding:IDS.APP_NOW,p_status:'acknowledged'});
 await assert.rejects(c.lunaSetFindingStatus(OWNER,IDS.APP_NOW,'resolved'));
 await assert.rejects(c.lunaSetFindingStatus(OWNER,'x','in_progress'));
 await assert.rejects(c.lunaSetFindingStatus('22222222-2222-4222-8222-222222222222',IDS.APP_NOW,'in_progress'),/Owner changed/);
 assert.equal(calls.length,1);
 const {c:c401,calls:k}=client(()=>[401,{message:'JWT expired'}]);
 await assert.rejects(c401.lunaSetFindingStatus(OWNER,IDS.APP_NOW,'in_progress'),/401/);
 assert.equal(k.length,1,'no automatic retry');
});

// ---- L6 monitoring card: read-only status + safety controls only ----
test('monitor model: modes, dry-run countdown, today count; unavailable when not loaded',()=>{
 assert.deepEqual(L.monitorModel(null),{state:'unavailable'});
 const now=new Date('2030-05-10T10:00:00Z');
 const v=L.monitorModel({settings:{mode:'dry_run',paused:false,killed:false,epoch:1,dry_run_until:'2030-05-13T09:00:00Z'},
  notifications:[{mode:'dry_run',day:'2030-05-10',text:'a'},{mode:'dry_run',day:'2030-05-09',text:'b'}],pending:[{id:'x',epoch:1,evidence_status:'complete'}],runs:[]},now);
 assert.equal(v.mode,'dry_run');assert.equal(v.daysLeft,3);assert.equal(v.dryRunComplete,false);assert.equal(v.today,1);assert.equal(v.pending,1);assert.equal(v.limit,3);
 assert.equal(L.monitorModel({settings:{mode:'dry_run',dry_run_until:'2030-05-01T00:00:00Z'}},now).dryRunComplete,true);
 assert.equal(L.monitorModel({settings:{mode:'off',killed:true}},now).mode,'killed');
 assert.equal(L.monitorModel({settings:null},now).mode,'off');
});
test('monitor model (L6 fixes): new verified reports per kind on distinct days, current-epoch pending only, unproven count',()=>{
 const now=new Date('2030-05-10T10:00:00Z'),appr='2030-05-03T10:00:00Z';
 const ev=(kind,day,ep=2,id=kind+day)=>({epoch:ep,kind,inspection_id:id,generated_at:'2030-05-0'+day+'T12:00:00Z',evaluated_at:'2030-05-0'+day+'T13:00:00Z'});
 const base={settings:{mode:'dry_run',epoch:2,dry_run_approved_at:appr,dry_run_until:'2030-05-10T10:00:00Z'},runs:[{outcome:'stale_reports'}]};
 const v=L.monitorModel({...base,evaluations:[ev('data_health',4),ev('data_health',5),ev('data_health',6),
  ev('app_inspection',4),ev('app_inspection',4,2,'second-same-day'),ev('app_inspection',5),
  ev('app_inspection',7,1),                                   // another epoch: never counts
  {...ev('app_inspection',2),generated_at:'2030-05-02T12:00:00Z'}], // generated before the approval: old report
  pending:[{id:'a',epoch:2,evidence_status:'complete'},{id:'b',epoch:2,evidence_status:'unavailable'},{id:'c',epoch:2},{id:'old',epoch:1,evidence_status:'missing'}]},now);
 assert.deepEqual(v.newReports.map(r=>[r.kind,r.reports,r.days,r.ok]),[['data_health',3,3,true],['app_inspection',3,2,false]]);
 assert.equal(v.pending,3,'pending of an earlier epoch is not shown as waiting');
 assert.equal(v.unproven,2,'missing status counts as unproven');
 assert.equal(v.lastOutcome,'stale_reports');
 assert.equal(v.dryRunComplete,true);
 const none=L.monitorModel({settings:{mode:'dry_run',epoch:1,dry_run_approved_at:appr},evaluations:[]},now);
 assert.ok(none.newReports.every(r=>r.reports===0&&!r.ok));
});
test('lunaMonitor reads only the owner\'s rows; controls are pause / resume / kill only, owner-bound, no retry',async()=>{
 const {c,calls}=client(url=>[200,url.includes('settings')?[{mode:'off',paused:false,killed:false}]:[]]);
 const m=await c.lunaMonitor();
 assert.equal(m.settings.mode,'off');assert.deepEqual(m.evaluations,[]);
 assert.ok(calls.some(x=>/paperworld_luna_monitor_evaluations_v1\?/.test(x.url)),'reads the judged reports');
 assert.ok(calls.some(x=>/paperworld_luna_monitor_events_v1\?select=id,epoch,evidence_status&/.test(x.url)));
 for(const x of calls){assert.match(x.url,/owner_id=eq\.11111111-1111-4111-8111-111111111111/);assert.match(x.url,/limit=\d+/);assert.equal(x.opts.method,'GET')}
 const {c:w,calls:k}=client(()=>[200,{mode:'off'}]);
 await w.lunaMonitorControl(OWNER,'pause');
 assert.match(k[0].url,/rpc\/paperworld_luna_monitor_control_v1$/);assert.deepEqual(JSON.parse(k[0].opts.body),{p_action:'pause'});
 for(const a of ['approve_dry_run','approve_live','clear_kill','off','activate'])await assert.rejects(w.lunaMonitorControl(OWNER,a),/Invalid/,a);
 await assert.rejects(w.lunaMonitorControl('22222222-2222-4222-8222-222222222222','kill'),/Owner changed/);
 assert.equal(k.length,1);
 const {c:c401,calls:k401}=client(()=>[401,{message:'JWT expired'}]);
 await assert.rejects(c401.lunaMonitorControl(OWNER,'kill'),/401/);assert.equal(k401.length,1,'no automatic retry');
});
// ---------- L6.1: automatic report pipeline card ----------
test('pipeline model: off by default, last automatic success per kind, next run only when on',()=>{
 assert.deepEqual(L.pipelineModel(null),{state:'unavailable'});
 const now=new Date('2030-05-10T08:00:00Z');
 let v=L.pipelineModel({settings:null,days:[],scheduled:[]},now);
 assert.equal(v.mode,'off');assert.deepEqual(v.next,[],'no next run while off');assert.deepEqual(v.delays,[],'no delay warnings while off');
 assert.deepEqual(v.last.map(l=>[l.kind,l.at]),[['data_health',null],['app_inspection',null]]);
 assert.equal(L.pipelineModel({settings:{mode:'off',killed:true}},now).mode,'killed');
 const sched=[{applied:true,artifact_digest_verified:true,kind:'data_health',run_id:5,generated_at:'2030-05-09T05:20:00Z'},{applied:true,artifact_digest_verified:true,kind:'data_health',run_id:7,generated_at:'2030-05-10T05:20:00Z'},
  {applied:true,artifact_digest_verified:true,kind:'app_inspection',run_id:6,generated_at:'2030-05-10T05:52:00Z'}];
 v=L.pipelineModel({settings:{mode:'on',killed:false,enabled_at:'2030-05-01T00:00:00Z'},days:[{day:'2030-05-10',state:'done',attempts:1,data_health:'stored',app_inspection:'stored',data_health_usable:true,app_inspection_usable:true}],scheduled:sched},now);
 assert.equal(v.mode,'on');
 assert.deepEqual(v.last.map(l=>[l.kind,l.runId,l.at]),[['data_health',7,'2030-05-10T05:20:00Z'],['app_inspection',6,'2030-05-10T05:52:00Z']],'newest per kind');
 assert.deepEqual(v.next.map(n=>n.at),['2030-05-11T05:17:00.000Z','2030-05-11T05:47:00.000Z'],'next scheduled (tomorrow, already past today)');
 assert.deepEqual(v.delays,[]);assert.equal(v.today.state,'done');
 // before 05:17 UTC the next run is today
 assert.equal(L.pipelineModel({settings:{mode:'on',enabled_at:'2030-05-01T00:00:00Z'},scheduled:sched},new Date('2030-05-10T05:00:00Z')).next[0].at,'2030-05-10T05:17:00.000Z');
});
test('pipeline model: delays — late day, failed/skipped/rejected kinds, no attempt by 10:00 UTC, no success for 26 hours',()=>{
 const on={mode:'on',killed:false,enabled_at:'2030-05-01T00:00:00Z'};
 const fresh=[{applied:true,artifact_digest_verified:true,kind:'data_health',run_id:1,generated_at:'2030-05-10T05:20:00Z'},{applied:true,artifact_digest_verified:true,kind:'app_inspection',run_id:2,generated_at:'2030-05-10T05:50:00Z'}];
 let v=L.pipelineModel({settings:on,days:[{day:'2030-05-10',state:'late',attempts:6,data_health:'stored',app_inspection:'running',data_health_usable:true}],scheduled:fresh},new Date('2030-05-10T11:00:00Z'));
 assert.deepEqual(v.delays.map(d=>d.code),['day_late']);
 v=L.pipelineModel({settings:on,days:[{day:'2030-05-10',state:'failed',attempts:1,data_health:'skipped',app_inspection:'failed'}],scheduled:fresh},new Date('2030-05-10T07:00:00Z'));
 assert.deepEqual(v.delays.map(d=>[d.code,d.tone]),[['data_health_skipped','limit'],['app_inspection_failed','fail']]);
 v=L.pipelineModel({settings:on,days:[{day:'2030-05-10',state:'waiting',attempts:2,data_health:'rejected',app_inspection:'running'}],scheduled:fresh},new Date('2030-05-10T07:00:00Z'));
 assert.deepEqual(v.delays.map(d=>d.code),['data_health_rejected']);
 // no day row at all by 10:00 UTC (wake-up not running) -> delay; before 10:00 -> not yet
 v=L.pipelineModel({settings:on,days:[],scheduled:fresh},new Date('2030-05-10T10:05:00Z'));assert.deepEqual(v.delays.map(d=>d.code),['no_attempt']);
 v=L.pipelineModel({settings:on,days:[],scheduled:fresh},new Date('2030-05-10T09:55:00Z'));assert.deepEqual(v.delays,[]);
 // enabled today: no 'no attempt' or 26-hour warning yet
 v=L.pipelineModel({settings:{...on,enabled_at:'2030-05-10T07:00:00Z'},days:[],scheduled:[]},new Date('2030-05-10T11:00:00Z'));assert.deepEqual(v.delays,[]);
 // last automatic success older than 26 h
 v=L.pipelineModel({settings:on,days:[{day:'2030-05-12',state:'waiting',attempts:1,data_health:'running',app_inspection:'running'}],scheduled:fresh},new Date('2030-05-12T08:00:00Z'));
 assert.deepEqual(v.delays.map(d=>d.code),['data_health_stale','app_inspection_stale']);
 // never a delay while off or killed
 for(const settings of [{mode:'off'},{mode:'off',killed:true}])
  assert.deepEqual(L.pipelineModel({settings,days:[{day:'2030-05-12',state:'late',attempts:6,data_health:'failed',app_inspection:'failed'}],scheduled:[]},new Date('2030-05-12T11:00:00Z')).delays,[]);
});
test('L11.1 pipeline model: a late day with not_started says only that no run was OBSERVED during the attempts',()=>{
 const on={mode:'on',killed:false,enabled_at:'2026-12-02T16:50:00Z'};
 // 3 December 2026: the Supabase wake-up ran, six attempts, both kinds still not_started -> late
 const dec3={day:'2026-12-03',state:'late',attempts:6,data_health:'not_started',app_inspection:'not_started'};
 let v=L.pipelineModel({settings:on,days:[dec3],scheduled:[]},new Date('2026-12-03T11:00:00Z'));
 assert.deepEqual(v.delays.map(d=>[d.code,d.tone]),[['day_late','warning'],['data_health_not_observed','warning'],['app_inspection_not_observed','warning']]);
 for(const d of v.delays.slice(1)){
  assert.match(d.text,/σε καμία από τις προσπάθειες συγχρονισμού σήμερα δεν βρέθηκε προγραμματισμένο run/);
  assert.match(d.text,/Αυτό δεν αποδεικνύει ότι το GitHub δεν το δημιούργησε αργότερα/);
  // never claims GitHub did not create it, nor blames or clears the variable
  assert.doesNotMatch(d.text,/δεν δημιούργησε σήμερα|ούτε παραλειπόμενο|Δεν οφείλεται|LUNA_SCHEDULED_REPORTS/);
 }
 assert.equal(v.days[0].data_health,'not_observed');assert.equal(v.days[0].app_inspection,'not_observed');
 assert.ok(!Object.values(v.days[0]).includes('not_created'));
 // still waiting (attempts left): no diagnosis yet; a skipped run stays the variable; running stays running
 v=L.pipelineModel({settings:on,days:[{...dec3,state:'waiting',attempts:2}]},new Date('2026-12-03T07:00:00Z'));
 assert.deepEqual(v.delays,[]);assert.equal(v.days[0].data_health,'not_started');
 v=L.pipelineModel({settings:on,days:[{...dec3,data_health:'skipped',app_inspection:'running'}]},new Date('2026-12-03T11:00:00Z'));
 assert.deepEqual(v.delays.map(d=>d.code),['day_late','data_health_skipped']);
 assert.deepEqual(L.pipelineModel({settings:{mode:'off'},days:[dec3]},new Date('2026-12-03T11:00:00Z')).delays,[]);
});
test('lunaPipeline reads only the owner\'s rows (scheduled reports only); the app can only KILL, owner-bound, no retry',async()=>{
 const {c,calls}=client(url=>[200,url.includes('settings')?[{mode:'off',killed:false,enabled_at:null}]:[]]);
 const p=await c.lunaPipeline();
 assert.equal(p.settings.mode,'off');assert.deepEqual(p.days,[]);assert.deepEqual(p.scheduled,[]);
 assert.ok(calls.some(x=>/paperworld_luna_pipeline_days_v1\?/.test(x.url)&&/order=day\.desc/.test(x.url)));
 assert.ok(calls.some(x=>/paperworld_luna_inspections_v1\?select=kind,run_id,run_attempt,generated_at,ingested_at,applied,artifact_digest_verified&/.test(x.url)&&/event=eq\.schedule/.test(x.url)),'automatic successes = scheduled reports');
 for(const x of calls){assert.match(x.url,/owner_id=eq\.11111111-1111-4111-8111-111111111111/);assert.match(x.url,/limit=\d+/);assert.equal(x.opts.method,'GET')}
 const {c:w,calls:k}=client(()=>[200,{mode:'off',killed:true}]);
 await w.lunaPipelineControl(OWNER,'kill');
 assert.match(k[0].url,/rpc\/paperworld_luna_pipeline_control_v1$/);assert.deepEqual(JSON.parse(k[0].opts.body),{p_action:'kill'});
 for(const a of ['enable','disable','clear_kill','on',''])await assert.rejects(w.lunaPipelineControl(OWNER,a),/Invalid/,a);
 await assert.rejects(w.lunaPipelineControl('22222222-2222-4222-8222-222222222222','kill'),/Owner changed/);
 assert.equal(k.length,1);
 const {c:c401,calls:k401}=client(()=>[401,{message:'JWT expired'}]);
 await assert.rejects(c401.lunaPipelineControl(OWNER,'kill'),/401/);assert.equal(k401.length,1,'no automatic retry');
 const src=require('node:fs').readFileSync(require('node:path').join(__dirname,'..','js','luna-dashboard.js'),'utf8');
 assert.doesNotMatch(src,/lunaPipelineControl\(owner,'(enable|disable|clear_kill)'/,'the app never enables the pipeline');
});
test('pipeline model (review fix 3): only applied + digest-verified scheduled reports count; stored-but-not-usable is a warning',()=>{
 const on={mode:'on',killed:false,enabled_at:'2030-05-01T00:00:00Z'},now=new Date('2030-05-10T08:00:00Z');
 const r=(kind,id,at,o={})=>({kind,run_id:id,generated_at:at,applied:true,artifact_digest_verified:true,...o});
 let v=L.pipelineModel({settings:on,days:[],scheduled:[r('data_health',1,'2030-05-09T05:20:00Z'),r('data_health',2,'2030-05-10T05:20:00Z',{applied:false}),
  r('app_inspection',3,'2030-05-10T05:50:00Z',{artifact_digest_verified:false})]},now);
 assert.deepEqual(v.last.map(l=>[l.kind,l.runId]),[['data_health',1],['app_inspection',null]],'a stored but not applied / not verified report is not a success');
 v=L.pipelineModel({settings:on,days:[{day:'2030-05-10',state:'done',attempts:1,data_health:'stored',app_inspection:'stored',data_health_usable:false,app_inspection_usable:true}],
  scheduled:[r('data_health',1,'2030-05-10T05:20:00Z'),r('app_inspection',3,'2030-05-10T05:50:00Z')]},now);
 assert.deepEqual(v.delays.map(d=>[d.code,d.tone]),[['data_health_not_usable','limit']]);
 assert.equal(v.days[0].data_health_usable,false);
 // a late day says why (finalized deterministically)
 v=L.pipelineModel({settings:on,days:[{day:'2030-05-10',state:'late',attempts:2,data_health:'running',app_inspection:'running',last_error:'window_expired'}],
  scheduled:[r('data_health',1,'2030-05-10T05:20:00Z'),r('app_inspection',3,'2030-05-10T05:50:00Z')]},new Date('2030-05-10T10:10:00Z'));
 assert.match(v.delays.find(d=>d.code==='day_late').text,/έληξε το παράθυρο 10:00 UTC/);
});

// ---- L8: finding -> Developer task (the database decides; the client only shapes and never widens) ----
const L8_SPEC={projectId:'listening',directorId:'listening-director',repository:'mr-tanq/concerts',title:'Luna: a.b — r',
 summary:'Verified.\nScope: x.\nReproduce: y.',acceptance:['a'],requiredTests:['festival_revisit'],allowedPaths:['js/'],maxFiles:6,noAutoMerge:true,noAutoDeploy:true};
test('L8 task offer: only active, current Listening Mirror findings; Friends monitor-only; one active task',()=>{
 const f=o=>({id:'f1',status:'open',repo:'concerts',is_current_cause:true,...o});
 for(const s of ['open','acknowledged','in_progress','regressed'])assert.equal(L.taskOffer(f({status:s})).state,'offer',s);
 assert.equal(L.taskOffer(f({status:'resolved'})).state,'none');
 assert.equal(L.taskOffer(f({repo:'friends'})).state,'monitor_only');
 assert.equal(L.taskOffer(f({repo:'*'})).state,'none');
 assert.equal(L.taskOffer(f({is_current_cause:false})).state,'none');
 const ex=L.taskOffer(f(),{findingId:'f1',missionId:'m',status:'planned'});
 assert.equal(ex.state,'exists');assert.match(ex.label,/δεν έχει ανατεθεί/);
 for(const s of ['completed','failed','cancelled'])assert.equal(L.taskOffer(f(),{status:s}).state,'offer',s+' frees the finding');
 const map=L.tasksByFinding([{findingId:'f1',missionId:'new',status:'planned'},{findingId:'f1',missionId:'old',status:'queued'},{findingId:'f2',missionId:'x',status:'cancelled'},null]);
 assert.equal(map.get('f1').missionId,'new');assert.equal(map.has('f2'),false);
 assert.equal(L.tasksByFinding(null).size,0);
});
test('L8 preview model: strict spec shape, no merge/deploy, a digest; refusals in plain Greek',()=>{
 const ok=L.taskPreviewModel({eligible:true,mode:'fix',spec:L8_SPEC,digest:'a'.repeat(64)});
 assert.equal(ok.state,'ready');assert.equal(ok.digest,'a'.repeat(64));assert.deepEqual(ok.summary,['Verified.','Scope: x.','Reproduce: y.']);
 assert.match(ok.guard,/καμία ανάθεση και καμία κλήση AI/);assert.match(ok.scope,/mr-tanq\/concerts/);
 for(const bad of [{...L8_SPEC,noAutoMerge:false},{...L8_SPEC,noAutoDeploy:'true'},{...L8_SPEC,repository:'mr-tanq/listening-mirror-friends'},
  {...L8_SPEC,extra:1},{...L8_SPEC,acceptance:[]},{...L8_SPEC,maxFiles:11},{...L8_SPEC,projectId:'pokemon'}])
  assert.equal(L.taskPreviewModel({eligible:true,mode:'fix',spec:bad,digest:'a'.repeat(64)}).state,'refused',JSON.stringify(bad));
 assert.equal(L.taskPreviewModel({eligible:true,mode:'fix',spec:L8_SPEC,digest:'nope'}).state,'refused');
 assert.equal(L.taskPreviewModel({eligible:true,spec:L8_SPEC,digest:'a'.repeat(64)}).state,'refused','the mode is required');
 // investigation-only: one read-only check under tests/ or scripts/, never a wider scope
 const inv={...L8_SPEC,allowedPaths:['tests/','scripts/'],maxFiles:1};
 const iv=L.taskPreviewModel({eligible:true,mode:'investigate',spec:inv,digest:'a'.repeat(64)});
 assert.equal(iv.state,'ready');assert.match(iv.modeLabel,/Μόνο διερεύνηση/);
 assert.match(ok.modeLabel,/Διόρθωση κώδικα/);
 assert.equal(L.taskPreviewModel({eligible:true,mode:'investigate',spec:{...inv,maxFiles:6},digest:'a'.repeat(64)}).state,'refused');
 assert.equal(L.taskPreviewModel({eligible:true,mode:'investigate',spec:{...inv,allowedPaths:['js/']},digest:'a'.repeat(64)}).state,'refused');
 assert.equal(L.taskPreviewModel(null).reason,'invalid');
 assert.match(L.taskPreviewModel({eligible:false,refusal:'friends_monitor_only'}).label,/μόνο παρακολούθηση/);
 assert.match(L.taskPreviewModel({eligible:false,refusal:'provenance_unverified'}).label,/προέλευση/);
 assert.equal(L.taskPreviewModel({eligible:false,refusal:'task_exists',task:{missionId:'m',status:'planned'}}).task.missionId,'m');
 assert.match(L.taskPreviewModel({state:'error',code:'luna_task_refused:finding_superseded'}).label,/αντικαταστάθηκε/);
});
test('L8 create model: only an explicit database refusal is a definite "not created"; anything else is uncertain',()=>{
 assert.equal(L.taskCreateModel({state:'planned',missionId:'m'}).state,'planned');
 assert.equal(L.taskCreateModel({state:'task_exists',missionId:'m'}).state,'exists');
 assert.match(L.taskCreateModel({state:'error',code:'luna_task_preview_stale'}).label,/άλλαξε μετά την προεπισκόπηση/);
 for(const r of [{state:'queued'},undefined,null,{state:'uncertain'},{state:'error',code:'unavailable'},{state:'error'},{state:'planned'}])
  assert.equal(L.taskCreateModel(r).state,'uncertain',JSON.stringify(r));
});
test('L8 reconcile: only an exact per-finding database answer settles an uncertain create',()=>{
 const c=L.reconcileModel({state:'found',task:{findingId:'f1',missionId:'m1',status:'planned'}},'f1');
 assert.equal(c.state,'created');assert.equal(c.task.missionId,'m1');
 assert.equal(L.reconcileModel({state:'none'},'f1').state,'not_created');
 // anything else is unknown: no answer, an error, an answer about another finding, a finished task, or a LIST
 for(const r of [null,undefined,{state:'error'},{state:'found',task:{findingId:'f2',missionId:'m',status:'planned'}},
  {state:'found',task:{findingId:'f1',missionId:'m',status:'cancelled'}},[],[{findingId:'f1',missionId:'m',status:'planned'}]])
  assert.equal(L.reconcileModel(r,'f1').state,'unknown',JSON.stringify(r));
 assert.match(L.reconcileModel(null,'f1').label,/Δεν προσφέρεται νέα προσπάθεια/);
});
test('L8 client: owner-bound preview/create RPCs, digest required, errors mapped, no retry; task links read per owner',async()=>{
 const {c,calls}=client(()=>[200,{eligible:true,spec:L8_SPEC,digest:'b'.repeat(64)}]);
 await c.lunaTaskPreview(OWNER,IDS.APP_NOW);
 assert.match(calls[0].url,/rpc\/paperworld_luna_finding_task_preview_v1$/);
 assert.deepEqual(JSON.parse(calls[0].opts.body),{p_finding:IDS.APP_NOW});
 await c.lunaCreateTask(OWNER,IDS.APP_NOW,'b'.repeat(64));
 assert.match(calls[1].url,/rpc\/paperworld_luna_create_finding_task_v1$/);
 assert.deepEqual(JSON.parse(calls[1].opts.body),{p_finding:IDS.APP_NOW,p_digest:'b'.repeat(64)});
 await assert.rejects(c.lunaCreateTask(OWNER,IDS.APP_NOW,'short'));
 await assert.rejects(c.lunaTaskPreview(OWNER,'x'));
 await assert.rejects(c.lunaCreateTask('22222222-2222-4222-8222-222222222222',IDS.APP_NOW,'b'.repeat(64)),/Owner changed/);
 assert.equal(calls.length,2);
 assert.ok(!calls.some(x=>/queue_task|plan_task/.test(x.url)),'the client never reaches the engine directly');
 const {c:stale,calls:k}=client(()=>[400,{message:'luna_task_preview_stale'}]);
 assert.deepEqual(await stale.lunaCreateTask(OWNER,IDS.APP_NOW,'b'.repeat(64)),{state:'error',code:'luna_task_preview_stale'});
 assert.equal(k.length,1,'no automatic retry');
 const {c:refused}=client(()=>[400,{message:'luna_task_refused:friends_monitor_only'}]);
 assert.deepEqual(await refused.lunaCreateTask(OWNER,IDS.APP_NOW,'b'.repeat(64)),{state:'error',code:'luna_task_refused:friends_monitor_only'});
 const {c:off}=client(()=>[500,{message:'<b>boom</b>'}]);
 assert.deepEqual(await off.lunaTaskPreview(OWNER,IDS.APP_NOW),{state:'error',code:'unavailable'});
 // a failed create WITHOUT an explicit database refusal does not prove nothing was created
 assert.deepEqual(await off.lunaCreateTask(OWNER,IDS.APP_NOW,'b'.repeat(64)),{state:'uncertain'});
 const {c:net,calls:kn}=client(()=>{throw Error('offline')});
 assert.deepEqual(await net.lunaCreateTask(OWNER,IDS.APP_NOW,'b'.repeat(64)),{state:'uncertain'});
 assert.equal(kn.length,1,'never retried blindly');
 const {c:gw}=client(()=>[504,{}]);
 assert.deepEqual(await gw.lunaCreateTask(OWNER,IDS.APP_NOW,'b'.repeat(64)),{state:'uncertain'});
 // the exact lookup asks the database about ONE finding (no bounded list, no inference from absence)
 const {c:ex,calls:ke}=client(()=>[200,[{id:'44444444-4444-4444-8444-444444444444',status:'planned'}]]);
 assert.deepEqual(await ex.lunaFindingTaskFor(IDS.APP_NOW),{state:'found',task:{findingId:IDS.APP_NOW.toLowerCase(),missionId:'44444444-4444-4444-8444-444444444444',status:'planned'}});
 const u=decodeURIComponent(ke[0].url);
 assert.match(u,/paperworld_autonomous_missions_v5\?select=id,status&owner_id=eq\./);
 assert.ok(u.includes('&policy->>source=eq.luna_finding&policy->>findingId=eq.'+IDS.APP_NOW.toLowerCase()+'&status=not.in.(completed,failed,cancelled)'),u);
 assert.ok(!/paperworld_luna_finding_tasks_v1|limit=200/.test(u),'never the bounded list');
 const {c:none}=client(()=>[200,[]]);
 assert.deepEqual(await none.lunaFindingTaskFor(IDS.APP_NOW),{state:'none'});
 const {c:bad}=client(()=>[200,[{id:'x'}]]);
 await assert.rejects(bad.lunaFindingTaskFor(IDS.APP_NOW),/Invalid response/,'a malformed answer is not "none"');
 const {c:down}=client(()=>[503,{}]);
 await assert.rejects(down.lunaFindingTaskFor(IDS.APP_NOW));
 await assert.rejects(none.lunaFindingTaskFor('x'));
 const M='33333333-3333-4333-8333-333333333333';
 const {c:r,calls:q}=client(rest({paperworld_luna_finding_tasks_v1:[{finding_id:IDS.APP_NOW,mission_id:M,created_at:'2030-05-10T10:00:00Z'}],
  paperworld_autonomous_missions_v5:[{id:M,status:'planned'}]}));
 assert.deepEqual(await r.lunaFindingTasks(),[{findingId:IDS.APP_NOW,missionId:M,status:'planned',createdAt:'2030-05-10T10:00:00Z'}]);
 assert.ok(q.every(x=>x.url.includes('owner_id=eq.')),'every read is scoped to the owner');
});

// ---------- L9: trusted verification chain ----------
const F9='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const V9=(stage,reason,o={})=>({id:1,missionId:'m',stage,reason,findingStatus:'open',attribution:'owner_linked',prNumber:17,prState:'merged',prHeadSha:'1'.repeat(40),
 mergeCommitSha:'2'.repeat(40),mergedAt:'2030-05-10T10:00:00Z',evidenceKind:null,evidenceSha:null,evidenceAt:null,resolutionAt:null,recordedAt:'2030-05-10T11:00:00Z',...o});
const DEP={evidenceKind:'deployed_commit',evidenceSha:'3'.repeat(40),evidenceAt:'2030-05-10T10:30:00Z'};
const SRC={evidenceKind:'source_checkout',evidenceSha:'4'.repeat(40),evidenceAt:'2030-05-10T10:30:00Z'};
const chain9=(status,verifications,kind='app_inspection')=>({finding:{id:F9,status,kind,repo:'concerts'},tasks:[{missionId:'m',status:'planned'}],verifications,transitions:[],refusals:[]});
const done9=m=>Object.fromEntries(m.steps.map(s=>[s.key,s.done]));
test('L9 chain: a merge with trusted CI, or a deployment, is never shown as fixed',()=>{
 let m=L.chainModel(chain9('open',[V9('merged_verified','deploy_not_proven')]),F9);
 assert.deepEqual(done9(m),{finding:true,task:true,pr:false,merge:true,deploy:false,resolved:false});
 assert.equal(m.latest.tone,'limit');assert.match(m.latest.label,/δεν έχει αποδειχθεί/);
 assert.match(m.steps[3].label,/paperworld-verify/);
 m=L.chainModel(chain9('open',[V9('deployed_verified','still_failing_after_merge',DEP)]),F9);
 assert.deepEqual(done9(m),{finding:true,task:true,pr:false,merge:true,deploy:true,resolved:false});
 assert.match(m.latest.label,/ΔΕΝ έχει αποδειχθεί λυμένο/);assert.match(m.steps[4].label,/^Παραγωγή: 3333333 περιέχει/);
 m=L.chainModel(chain9('open',[V9('pr_unverified','ci_failed',{mergeCommitSha:null})]),F9);
 assert.equal(done9(m).merge,false);assert.equal(m.latest.reason,'ο έμπιστος έλεγχος απέτυχε στο ακριβές head');
 for(const r of ['ci_missing','ci_incomplete','ci_ambiguous','ci_untrusted_workflow','ci_untrusted_run','ci_not_exact_head','ci_pending','ci_unknown','ci_unattested','ci_mission_unknown'])
  assert.doesNotMatch(L.chainModel(chain9('open',[V9('pr_unverified',r)]),F9).latest.reason,/^ci_/,r);
 m=L.chainModel(chain9('open',[]),F9);
 assert.deepEqual(done9(m),{finding:true,task:true,pr:false,merge:false,deploy:false,resolved:false});assert.equal(m.latest,null);
});
test('L9 chain: a Data Health checkout is the SOURCE, never labelled as production',()=>{
 let m=L.chainModel(chain9('open',[V9('source_verified','still_failing_after_merge',SRC)],'data_health'),F9);
 assert.deepEqual(done9(m),{finding:true,task:true,pr:false,merge:true,source:true,resolved:false});
 assert.match(m.steps[4].label,/^Κώδικας \(checkout, όχι παραγωγή\): 4444444/);
 assert.match(m.latest.label,/ΟΧΙ παραγωγή/);
 for(const x of [m.latest.label,...m.steps.map(s=>s.label)])assert.doesNotMatch(x,/^Στην παραγωγή|^Παραγωγή:/);
 m=L.chainModel(chain9('open',[V9('merged_verified','source_not_proven')],'data_health'),F9);
 assert.equal(m.steps[4].key,'source');assert.equal(m.steps[4].label,'Δεν έχει αποδειχθεί στον κώδικα');
 assert.match(m.latest.reason,/checkout/);
 m=L.chainModel(chain9('resolved',[V9('resolved_candidate','resolved_by_newer_report_on_source',SRC)],'data_health'),F9);
 assert.match(m.latest.reason,/checkout, όχι παραγωγή/);assert.equal(done9(m).resolved,false);
 assert.equal(L.chainModel(chain9('open',[V9('source_verified','x',{evidenceKind:'production'})]),F9).state,'unavailable');
});
test('L9 chain: an owner-linked PR is a candidate; only a task-produced PR is shown as resolved by the PR; regressions are called out',()=>{
 let m=L.chainModel(chain9('resolved',[V9('resolved_candidate','resolved_by_newer_trusted_report',DEP)]),F9);
 assert.equal(done9(m).resolved,false);assert.equal(done9(m).pr,false);
 assert.match(m.steps[2].label,/υποψήφιο: το συνέδεσε ο ιδιοκτήτης/);assert.match(m.steps.at(-1).label,/μόνο υποψήφιο/);
 assert.match(m.latest.label,/υποψήφιο/);assert.equal(m.latest.attribution,'owner_linked');
 m=L.chainModel(chain9('resolved',[V9('resolved_verified','resolved_by_newer_trusted_report',{...DEP,attribution:'task_produced'})]),F9);
 assert.equal(done9(m).resolved,true);assert.equal(done9(m).pr,true);assert.equal(m.latest.tone,'ok');assert.equal(m.regressed,false);
 assert.match(m.steps[2].label,/το παρήγαγε η εργασία/);
 m=L.chainModel(chain9('resolved',[V9('resolved_unattributed','resolved_before_merge')]),F9);
 assert.equal(done9(m).resolved,false);assert.match(m.steps.at(-1).label,/χωρίς απόδειξη/);
 // resolved earlier, open again now: a regression, even if the latest record is older-style
 for(const st of ['resolved_verified','resolved_candidate']){
  m=L.chainModel(chain9('regressed',[V9('merged_verified','deploy_not_proven',{id:2}),V9(st,'resolved_by_newer_trusted_report',{...DEP,attribution:st==='resolved_verified'?'task_produced':'owner_linked'})]),F9);
  assert.equal(m.regressed,true,st);assert.equal(done9(m).resolved,false);assert.equal(m.history.length,2);
 }
 m=L.chainModel(chain9('regressed',[V9('regressed','problem_seen_again_after_merge')]),F9);
 assert.equal(m.regressed,true);assert.equal(m.latest.tone,'fail');
});
test('L9 chain: anything unexpected is unavailable, never a guess',()=>{
 for(const c of [null,{state:'error',code:'luna_finding_not_found'},{...chain9('open',[]),finding:{id:'other'}},
  {...chain9('open',[]),verifications:null},chain9('open',[V9('fixed','x')]),chain9('open',[V9('merged_verified','x',{prNumber:'17'})]),
  chain9('open',[V9('merged_verified','x',{attribution:'trusted'})]),chain9('open',[V9('merged_verified','x',{attribution:undefined})])]){
  const m=L.chainModel(c,F9);assert.equal(m.state,'unavailable');assert.match(m.label,/Δεν σημαίνει ότι το πρόβλημα λύθηκε/);
 }
});
test('L9 verify model: every answer is shown honestly; nothing claims a fix',()=>{
 assert.match(L.verifyModel({state:'recorded',stage:'merged_verified',reason:'deploy_not_proven'}).label,/^Καταγράφηκε: Συγχωνεύτηκε.*δεν έχει αποδειχθεί/);
 assert.match(L.verifyModel({state:'recorded',stage:'resolved_candidate',reason:'resolved_by_newer_trusted_report'}).label,/υποψήφιο/);
 assert.match(L.verifyModel({state:'recorded',stage:'source_verified',reason:'still_failing_after_merge'}).label,/ΟΧΙ παραγωγή/);
 assert.equal(L.verifyModel({state:'recorded',stage:'invented'}).state,'unavailable');
 assert.match(L.verifyModel({state:'refused',code:'luna_friends_monitor_only'}).label,/Friends Edition/);
 assert.match(L.verifyModel({state:'network'}).label,/Δες το ιστορικό/);
 assert.match(L.verifyModel(null).label,/Τίποτα δεν άλλαξε/);
 for(const s of ['session','owner_changed','rate_limited','forbidden','not_found'])assert.equal(L.verifyModel({state:s}).state,s);
});
test('L9 emergency stop: named plainly; the warning says exactly what it stops and what it does NOT',()=>{
 assert.equal(L.EMERGENCY.label,'Διακοπή έκτακτης ανάγκης');
 const w=L.EMERGENCY.warning;
 assert.match(w,/^Προειδοποίηση: σταματά αμέσως ΜΟΝΟ τον προγραμματισμένο αυτόματο συγχρονισμό \(εισαγωγή\) των reports/);
 assert.match(w,/ΔΕΝ σταματά: τους προγραμματισμένους ελέγχους στο GitHub.*LUNA_SCHEDULED_REPORTS/);
 assert.match(w,/χειροκίνητο «Συγχρονισμό αποτελεσμάτων»/);
 assert.match(w,/ξεχωριστό dry run παρακολούθησης/);
 assert.match(w,/ξεχωριστή έγκριση/);
 // the old, inaccurate claim is gone everywhere
 for(const x of Object.values(L.EMERGENCY))assert.doesNotMatch(x,/ΟΛΟΥΣ|αυτόματους ελέγχους/);
 assert.match(L.EMERGENCY.armed,/αυτόματο συγχρονισμό/);
 assert.match(L.EMERGENCY.done,/δεν επηρεάζονται/);
 assert.match(L.EMERGENCY.confirm,/Πάτα ξανά/);
});
test('L9 client: chain is an owner RPC; verification goes to the verifier function only, bound to the owner, never retried',async()=>{
 const {c,calls}=client(url=>url.includes('paperworld_luna_finding_chain_v1')?[200,chain9('open',[])]:[500,{}]);
 const r=await c.lunaFindingChain(OWNER,F9);
 assert.equal(r.finding.id,F9);
 assert.equal(JSON.parse(calls.at(-1).opts.body).p_finding,F9);
 await assert.rejects(c.lunaFindingChain(OWNER,'x'),/Invalid/);
 const answers=[[200,{state:'recorded',stage:'deployed_verified',reason:'still_failing_after_merge',attribution:'owner_linked',evidenceKind:'deployed_commit'}],[429,{}],[401,{}],[403,{}],[404,{}],
  [409,{error:'luna_no_task'}],[409,{error:'<b>'}],[503,{}],[200,{state:'recorded',stage:'resolved'}]];
 const v=client(()=>answers.shift());
 assert.deepEqual(await v.c.lunaVerifyFix(OWNER,F9,17),{state:'recorded',stage:'deployed_verified',reason:'still_failing_after_merge',attribution:'owner_linked',evidenceKind:'deployed_commit'});
 const call=v.calls.at(-1);
 assert.match(call.url,/\/functions\/v1\/paperworld-luna-verify$/);
 assert.deepEqual(JSON.parse(call.opts.body),{action:'verify',findingId:F9,prNumber:17});
 assert.deepEqual(await v.c.lunaVerifyFix(OWNER,F9,17),{state:'rate_limited'});
 assert.deepEqual(await v.c.lunaVerifyFix(OWNER,F9,17),{state:'session'});
 assert.deepEqual(await v.c.lunaVerifyFix(OWNER,F9,17),{state:'forbidden'});
 assert.deepEqual(await v.c.lunaVerifyFix(OWNER,F9,17),{state:'not_found'});
 assert.deepEqual(await v.c.lunaVerifyFix(OWNER,F9,17),{state:'refused',code:'luna_no_task'});
 assert.deepEqual(await v.c.lunaVerifyFix(OWNER,F9,17),{state:'refused',code:'refused'},'unsafe codes are dropped');
 assert.deepEqual(await v.c.lunaVerifyFix(OWNER,F9,17),{state:'unavailable'});
 assert.deepEqual(await v.c.lunaVerifyFix(OWNER,F9,17),{state:'unavailable'},'an unknown stage is not trusted');
 const n=v.calls.length;
 for(const pr of [0,1.5,'17',-1])await assert.rejects(v.c.lunaVerifyFix(OWNER,F9,pr),/Invalid/);
 assert.deepEqual(await v.c.lunaVerifyFix('22222222-2222-4222-8222-222222222222',F9,17),{state:'owner_changed'});
 assert.equal(v.calls.length,n,'no request for invalid input or another owner');
 const x=client(()=>{throw Error('offline')});
 assert.deepEqual(await x.c.lunaVerifyFix(OWNER,F9,17),{state:'network'});
 assert.equal(x.calls.length,1,'never retried by itself');
});
