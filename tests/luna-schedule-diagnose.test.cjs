'use strict';
// Luna 2.0, L11.1 — the read-only schedule diagnosis and the 3 December 2026 regression.
// Synthetic run histories only (no network, no AI). Proves:
//  * the cron slots are read from the COMMITTED workflow files (05:17 and 05:47 UTC; the V5 watch every 6 h);
//  * a day with no scheduled run at all is `not_created` (GitHub never fired the schedule), told apart from
//    `created_skipped` (LUNA_SCHEDULED_REPORTS not 'on': GitHub still creates the run and skips the job)
//    and from `created`; the control workflow shows a repository-wide drop;
//  * the pipeline's own discovery reports exactly that day as not_started (not a filter bug), and the retry
//    window is NOT extended: no run can appear from more attempts;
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

test('L11.1 diagnose: 3 December 2026 — GitHub created no Luna scheduled run; the control lost 3 of 4 slots',()=>{
 const workflows={
  'luna-data-health.yml':{crons:['17 5 * * *'],runs:[run('luna-data-health.yml','2026-12-02T00:25:55Z',{event:'workflow_dispatch'})]},
  'luna-app-inspector.yml':{crons:['47 5 * * *'],runs:[run('luna-app-inspector.yml','2026-12-02T00:26:03Z',{event:'workflow_dispatch'})]},
  'paperworld-v5-unattended.yml':{crons:['17 */6 * * *'],runs:[run('paperworld-v5-unattended.yml','2026-12-03T07:46:03Z')]}};
 const r=D.diagnose({workflows,days:['2026-12-03']}).days[0];
 assert.equal(r.cause,'github_schedule_not_fired_repository_wide');
 assert.deepEqual(r.luna.map(x=>[x.workflow,x.verdict,x.created.length,x.dropped_slots]),
  [['luna-data-health.yml','not_created',0,1],['luna-app-inspector.yml','not_created',0,1]]);
 assert.equal(r.control.verdict,'created');assert.equal(r.control.dropped_slots,3);
 assert.equal(r.control.created[0].minutes_after_slot,89,'the one control run came 89 minutes after its 06:17 slot');
 // a manual run never counts as a scheduled run
 assert.ok(r.luna.every(x=>x.created.length===0));
});

test('L11.1 diagnose: the other causes are told apart (variable off, partly fired, created)',()=>{
 const base=(dh,ai,ctl=[run('paperworld-v5-unattended.yml','2026-12-05T00:20:00Z'),run('paperworld-v5-unattended.yml','2026-12-05T06:20:00Z'),
  run('paperworld-v5-unattended.yml','2026-12-05T12:20:00Z'),run('paperworld-v5-unattended.yml','2026-12-05T18:20:00Z')])=>D.diagnose({days:['2026-12-05'],workflows:{
  'luna-data-health.yml':{crons:['17 5 * * *'],runs:dh},'luna-app-inspector.yml':{crons:['47 5 * * *'],runs:ai},
  'paperworld-v5-unattended.yml':{crons:['17 */6 * * *'],runs:ctl}}}).days[0];
 // variable off: GitHub CREATES the runs and skips the job
 let r=base([run('luna-data-health.yml','2026-12-05T05:30:00Z',{conclusion:'skipped'})],[run('luna-app-inspector.yml','2026-12-05T06:10:00Z',{conclusion:'skipped'})]);
 assert.equal(r.cause,'scheduled_reports_variable_not_on');assert.deepEqual(r.luna.map(x=>x.verdict),['created_skipped','created_skipped']);
 r=base([run('luna-data-health.yml','2026-12-05T05:30:00Z')],[]);
 assert.equal(r.cause,'github_schedule_not_fired_partly');
 r=base([run('luna-data-health.yml','2026-12-05T05:30:00Z')],[run('luna-app-inspector.yml','2026-12-05T06:10:00Z',{conclusion:'failure'})]);
 assert.equal(r.cause,'runs_created');assert.equal(r.luna[0].created[0].minutes_after_slot,13);
 // nothing for Luna while the control fired every slot: a Luna-only problem
 r=base([],[]);assert.equal(r.cause,'github_schedule_not_fired_luna_only');assert.equal(r.control.dropped_slots,0);
 // another day's or another workflow's run never counts
 r=base([run('luna-data-health.yml','2026-12-04T05:30:00Z'),run('other.yml','2026-12-05T05:30:00Z')],[]);
 assert.equal(r.luna[0].verdict,'not_created');
 assert.throws(()=>D.dayOf('luna-data-health.yml',['17 5 * * *'],[],'05-12-2026'),/bad_day/);
});

test('L11.1 pipeline discovery: the same day is not_started (filters are not the cause) and the retry window is unchanged',async()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','supabase','functions','paperworld-luna-health','index.mjs'),'utf8');
 // discovery asks for the newest scheduled runs on main and keeps only that UTC day's: with none created, not_started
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

test('L11.1 diagnose: GET only, public history only; no dispatch, write, variable or secret',async()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','scripts','luna-schedule-diagnose.cjs'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
 assert.ok(!/method:'(POST|PUT|PATCH|DELETE)'|dispatches|\/variables|\/secrets|writeFile|child_process/.test(src));
 const calls=[];
 const fetcher=async(url,init)=>{calls.push({url,init});return {ok:true,status:200,json:async()=>({workflow_runs:[]})}};
 const r=await D.main(['2026-12-03'],{fetcher,token:'t'.repeat(40)});
 assert.equal(r.days[0].cause,'github_schedule_not_fired_repository_wide');
 assert.equal(calls.length,3);
 for(const c of calls){assert.equal(c.init.method,'GET');assert.equal(c.init.redirect,'error');
  assert.match(c.url,/^https:\/\/api\.github\.com\/repos\/mr-tanq\/paperworld\/actions\/workflows\/[a-z0-9-]+\.yml\/runs\?event=schedule&per_page=100&created=2026-12-03$/)}
 await assert.rejects(D.main([],{fetcher}),/usage/);await assert.rejects(D.main(['x'],{fetcher}),/usage/);
});
