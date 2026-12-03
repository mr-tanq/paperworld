'use strict';
// Luna 2.0, L11.1 — the read-only schedule diagnosis and the 3 December 2026 regression.
// Synthetic run histories only (no network, no AI). Proves:
//  * the cron slots are read from the COMMITTED workflow files (05:17 and 05:47 UTC; the V5 watch every 6 h);
//  * an API answer is evidence only when complete (total_count equals the one page returned); paginated,
//    mismatched, refused or failed answers are `incomplete_evidence` and never read as "no run";
//  * a complete answer with no scheduled run is `absent_at_observation` — absence AT that moment only, with
//    `whole_day_observed` — told apart from `created_after_window` (delayed past the ingestion attempts),
//    `created_skipped` (LUNA_SCHEDULED_REPORTS not 'on') and `created`; the control workflow gives context;
//  * the pipeline's own discovery reports such a day as not_started (it observed no run), and the retry
//    window is NOT extended;
//  * the tool is GET only: no dispatch, no write, no variable or secret.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const D=require('../scripts/luna-schedule-diagnose.cjs');
const wf=f=>fs.readFileSync(path.join(__dirname,'..','.github','workflows',f),'utf8');
const run=(file,created_at,o={})=>({event:'schedule',path:'.github/workflows/'+file,created_at,status:'completed',conclusion:'success',...o});

test('L11.1 diagnose: the cron slots come from the committed workflow files',()=>{
 assert.deepEqual(D.cronsOf(wf('luna-data-health.yml')),['17 5 * * *']);
 assert.deepEqual(D.cronsOf(wf('luna-app-inspector.yml')),['47 5 * * *']);
 assert.deepEqual(D.cronsOf(wf('paperworld-v5-unattended.yml')),['17 */6 * * *']);
 assert.deepEqual(D.slots('17 5 * * *'),['05:17']);
 assert.deepEqual(D.slots('17 */6 * * *'),['00:17','06:17','12:17','18:17']);
 for(const bad of ['*/5 * * * *','17 5 * * 1','70 5 * * *','17 25 * * *',''])assert.throws(()=>D.slots(bad),/cron_form_not_supported/,bad);
 // the jobs still run on a schedule only when the variable is on (unchanged by L11.1)
 for(const f of D.LUNA)assert.match(wf(f),/if: github\.event_name == 'workflow_dispatch' \|\| vars\.LUNA_SCHEDULED_REPORTS == 'on'/);
});

const A=runs=>({ok:true,total_count:runs.length,runs});// a complete one-page API answer
const WF={'luna-data-health.yml':{crons:['17 5 * * *']},'luna-app-inspector.yml':{crons:['47 5 * * *']},'paperworld-v5-unattended.yml':{crons:['17 */6 * * *']}};
const diag=(day,dh,ai,ctl,observedAt)=>D.diagnose({workflows:WF,days:[day],observedAt,
 answers:{'luna-data-health.yml':{[day]:dh},'luna-app-inspector.yml':{[day]:ai},'paperworld-v5-unattended.yml':{[day]:ctl}}}).days[0];

test('L11.1 diagnose: 3 December 2026 — no Luna scheduled run LISTED at the observation time; nothing more is claimed',()=>{
 const ctl=A([run('paperworld-v5-unattended.yml','2026-12-03T07:46:03Z')]);
 // observed the same evening: absence at that moment only, the day is not over
 let r=diag('2026-12-03',A([]),A([]),ctl,'2026-12-03T18:13:20Z');
 assert.equal(r.finding,'no_scheduled_run_listed_at_observation');
 assert.equal(r.whole_day_observed,false);
 assert.deepEqual(r.luna.map(x=>[x.workflow,x.verdict,x.observed_at]),
  [['luna-data-health.yml','absent_at_observation','2026-12-03T18:13:20Z'],['luna-app-inspector.yml','absent_at_observation','2026-12-03T18:13:20Z']]);
 assert.equal(r.control.verdict,'created');assert.equal(r.control.slots_without_run,3);
 assert.equal(r.control.created[0].minutes_after_slot,89,'the one control run came 89 minutes after its 06:17 slot');
 // observed after the day ended: still "at observation", now for the whole day
 r=diag('2026-12-03',A([]),A([]),ctl,'2026-12-04T09:00:00Z');
 assert.equal(r.whole_day_observed,true);assert.ok(r.luna.every(x=>x.verdict==='absent_at_observation'));
 // a manual run is never a scheduled run
 r=diag('2026-12-03',A([run('luna-data-health.yml','2026-12-03T06:00:00Z',{event:'workflow_dispatch'})]),A([]),ctl,'2026-12-03T18:00:00Z');
 assert.equal(r.luna[0].verdict,'absent_at_observation');
});

test('L11.1 diagnose: incomplete API evidence concludes nothing (paginated, mismatched, missing or failed answers)',()=>{
 const one=[run('luna-data-health.yml','2026-12-03T05:30:00Z')];
 for(const [answer,reason] of [
  [{ok:true,total_count:2,runs:one},'api_list_incomplete'],                 // total says more than this page
  [{ok:true,total_count:101,runs:Array.from({length:100},()=>one[0])},'api_list_incomplete'], // more than one page
  [{ok:true,runs:[]},'api_list_incomplete'],                                // no total_count
  [{ok:true,total_count:'0',runs:[]},'api_list_incomplete'],
  [{ok:true,total_count:0,runs:null},'api_list_incomplete'],
  [{ok:false},'api_unavailable'],[undefined,'api_unavailable']]){
  const r=diag('2026-12-03',answer,A([]),A([]),'2026-12-03T18:00:00Z');
  assert.equal(r.luna[0].verdict,'incomplete_evidence',JSON.stringify(answer));assert.equal(r.luna[0].reason,reason);
  assert.deepEqual(r.luna[0].created,[]);assert.equal(r.finding,'incomplete_evidence','never "no run" from an incomplete answer');
 }
 assert.equal(D.completeAnswer(A([])),true);
 assert.throws(()=>D.dayOf('luna-data-health.yml',['17 5 * * *'],A([]),'2026-12-03','later'),/bad_observed_at/);
 assert.throws(()=>D.dayOf('luna-data-health.yml',['17 5 * * *'],A([]),'05-12-2026','2026-12-03T18:00:00Z'),/bad_day/);
});

test('L11.1 diagnose: a delayed run (after the ingestion window) is told apart from absence and from runs in the window',()=>{
 const at='2026-12-05T20:00:00Z',full=A(['00:20','06:20','12:20','18:20'].map(t=>run('paperworld-v5-unattended.yml','2026-12-05T'+t+':00Z')));
 // created at 11:40, after the 10:00 UTC window: the attempts could not see it
 let r=diag('2026-12-05',A([run('luna-data-health.yml','2026-12-05T11:40:00Z')]),A([run('luna-app-inspector.yml','2026-12-05T06:10:00Z')]),full,at);
 assert.equal(r.luna[0].verdict,'created_after_window');assert.equal(r.luna[0].created[0].after_ingestion_window,true);
 assert.equal(r.luna[0].created[0].minutes_after_slot,383);assert.equal(r.finding,'run_created_after_ingestion_window');
 // variable off: GitHub creates the runs and skips the job
 r=diag('2026-12-05',A([run('luna-data-health.yml','2026-12-05T05:30:00Z',{conclusion:'skipped'})]),A([run('luna-app-inspector.yml','2026-12-05T06:10:00Z',{conclusion:'skipped'})]),full,at);
 assert.equal(r.finding,'scheduled_reports_variable_not_on');assert.deepEqual(r.luna.map(x=>x.verdict),['created_skipped','created_skipped']);
 r=diag('2026-12-05',A([run('luna-data-health.yml','2026-12-05T05:30:00Z')]),A([]),full,at);
 assert.equal(r.finding,'some_scheduled_runs_not_listed_at_observation');
 r=diag('2026-12-05',A([run('luna-data-health.yml','2026-12-05T05:30:00Z')]),A([run('luna-app-inspector.yml','2026-12-05T06:10:00Z',{conclusion:'failure'})]),full,at);
 assert.equal(r.finding,'runs_created_in_window');assert.equal(r.luna[0].created[0].minutes_after_slot,13);
 assert.equal(r.control.slots_without_run,0);
 // another day's or another workflow's run never counts
 r=diag('2026-12-05',A([run('luna-data-health.yml','2026-12-04T05:30:00Z'),run('other.yml','2026-12-05T05:30:00Z')]),A([]),full,at);
 assert.equal(r.luna[0].verdict,'absent_at_observation');
});

test('L11.1 pipeline discovery: a day with no observed run is not_started, and the retry window is unchanged',async()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','supabase','functions','paperworld-luna-health','index.mjs'),'utf8');
 // discovery asks for the newest scheduled runs on main and keeps only that UTC day's: with none observed, not_started
 assert.match(src,/'\/actions\/workflows\/'\+file\+'\/runs\?branch=main&event=schedule&per_page='\+PIPELINE_RUNS/);
 assert.match(src,/x\.created_at\.slice\(0,10\)===day/);
 assert.match(src,/if\(!run\)return \{state:'not_started'\};/);
 assert.match(src,/if\(run\.conclusion==='skipped'\)return \{state:'skipped',runId:run\.id\};/);
 // the window and the attempts are NOT extended by L11.1, and the dry run is untouched
 const sql=fs.readFileSync(path.join(__dirname,'..','sql','paperworld_luna_pipeline_v1.sql'),'utf8');
 assert.match(sql,/when \(p_at at time zone 'UTC'\)::time<'06:05' then 'too_early'/);
 assert.match(sql,/when \(p_at at time zone 'UTC'\)::time>='10:00' then 'window_closed'/);
 assert.match(sql,/attempts int not null default 0 check\(attempts between 0 and 6\)/);
 assert.match(fs.readFileSync(path.join(__dirname,'..','sql','paperworld_luna_pipeline_schedule_v1.ACTIVATION.sql'),'utf8'),/'7,37 6-10 \* \* \*'/);
});

test('L11.1 diagnose: GET only, public history only; no dispatch, write, variable or secret; a failed request is incomplete',async()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','scripts','luna-schedule-diagnose.cjs'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
 assert.ok(!/method:'(POST|PUT|PATCH|DELETE)'|dispatches|\/variables|\/secrets|writeFile|child_process/.test(src));
 const calls=[];
 const fetcher=async(url,init)=>{calls.push({url,init});return {ok:true,status:200,json:async()=>({total_count:0,workflow_runs:[]})}};
 const now=()=>new Date('2026-12-03T18:13:20Z');
 let r=await D.main(['2026-12-03'],{fetcher,token:'t'.repeat(40),now});
 assert.equal(r.days[0].finding,'no_scheduled_run_listed_at_observation');assert.equal(r.days[0].observed_at,'2026-12-03T18:13:20.000Z');
 assert.equal(calls.length,3);
 for(const c of calls){assert.equal(c.init.method,'GET');assert.equal(c.init.redirect,'error');
  assert.match(c.url,/^https:\/\/api\.github\.com\/repos\/mr-tanq\/paperworld\/actions\/workflows\/[a-z0-9-]+\.yml\/runs\?event=schedule&per_page=100&created=2026-12-03$/)}
 // refused (403), thrown or paginated answers: incomplete evidence, never absence
 for(const f of [async()=>({ok:false,status:403,json:async()=>({})}),async()=>{throw Error('offline')},
  async()=>({ok:true,status:200,json:async()=>({total_count:150,workflow_runs:[]})})]){
  r=await D.main(['2026-12-03'],{fetcher:f,now});
  assert.equal(r.days[0].finding,'incomplete_evidence');assert.ok(r.days[0].luna.every(x=>x.verdict==='incomplete_evidence'));
 }
 await assert.rejects(D.main([],{fetcher}),/usage/);await assert.rejects(D.main(['x'],{fetcher}),/usage/);
});
