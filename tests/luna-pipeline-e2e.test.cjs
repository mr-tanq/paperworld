'use strict';
// Luna 2.0, L6.1 — synthetic END-TO-END test of the automatic report pipeline:
//   owner enables (SQL control) -> wake-up decides "due" -> the REAL Edge Function scheduled entry ->
//   claim (REAL SQL) -> synthetic GitHub says which scheduled runs COMPLETED -> the REAL verified L4
//   ingestion (REAL SQL) -> finish (REAL SQL) -> L6 freshness guard -> dashboard model.
// Needs a throwaway PostgreSQL (LUNA_E2E_DB=postgres://...); skipped without one. Synthetic data only,
// no network, no AI, no real GitHub, no real Supabase.
// Test harness only: the claim is evaluated at a simulated time of day (claim_v1), and the 60 s
// ingestion gate is reset between attempts to stand in for the 30 minutes between real wake-ups.
const test=require('node:test'),assert=require('node:assert/strict'),path=require('node:path'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {execFileSync}=require('node:child_process');
const DB=process.env.LUNA_E2E_DB||'';
const ROOT=path.join(__dirname,'..');
const OWNER='11111111-1111-4111-8111-111111111111',SECRET='e2e-'+'s'.repeat(40),SHA='a'.repeat(40),REPO_ID=77;
const psql=(sql,{raw=false}={})=>{
 try{return execFileSync('psql',['--no-psqlrc','-X','-q','-t','-A','-v','ON_ERROR_STOP=1',DB],{input:sql,encoding:'utf8',cwd:ROOT,stdio:['pipe','pipe','pipe']}).trim()}
 catch(e){if(raw)throw e;const m=/ERROR:\s+([^\n]+)/.exec(String(e.stderr||''));throw Error(m?m[1].trim():'psql_failed')}
};
const lit=v=>'$q$'+v+'$q$';
function zip(name,data,deflate){
 const n=Buffer.from(name),raw=Buffer.from(data),body=deflate?zlib.deflateRawSync(raw):raw;
 const l=Buffer.alloc(30);l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(20,4);l.writeUInt16LE(deflate?8:0,8);l.writeUInt32LE(body.length,18);l.writeUInt32LE(raw.length,22);l.writeUInt16LE(n.length,26);
 const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(deflate?8:0,10);c.writeUInt32LE(body.length,20);c.writeUInt32LE(raw.length,24);c.writeUInt16LE(n.length,28);
 const e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(1,8);e.writeUInt16LE(1,10);e.writeUInt32LE(46+n.length,12);e.writeUInt32LE(30+n.length+body.length,16);
 return Buffer.concat([l,n,body,c,n,e]);
}
const iso=ms=>new Date(ms).toISOString();
const WF={'luna-data-health.yml':{id:501,kind:'data_health',artifact:'luna-data-health',member:'luna-data-health.json'},
 'luna-app-inspector.yml':{id:502,kind:'app_inspection',artifact:'luna-app-inspection',member:'luna-app-inspection.json'}};

test('L6.1 end to end: scheduled runs -> wake-up -> Edge -> verified ingestion -> finish -> L6 fresh -> dashboard',{skip:DB?false:'set LUNA_E2E_DB to a throwaway PostgreSQL'},async()=>{
 // ---------- a fresh synthetic database: L4 + L6 + L6.1 ----------
 assert.match(new URL(DB).pathname,/^\/[a-z0-9_]*(e2e|synthetic)[a-z0-9_]*$/,'only a throwaway database (its name must contain e2e or synthetic)');
 psql(`drop schema if exists t cascade; drop schema if exists public cascade; drop schema if exists auth cascade; create schema public;
DO $$ BEGIN
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
 IF NOT EXISTS(SELECT 1 FROM pg_roles WHERE rolname='service_role') THEN CREATE ROLE service_role NOLOGIN BYPASSRLS; END IF;
END $$;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE SCHEMA auth;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
CREATE TABLE auth.users(id uuid PRIMARY KEY);
INSERT INTO auth.users VALUES ('${OWNER}');
GRANT USAGE ON SCHEMA auth TO authenticated,service_role; GRANT EXECUTE ON FUNCTION auth.uid() TO authenticated,service_role;
GRANT USAGE ON SCHEMA public TO authenticated,service_role;
CREATE TABLE public.paperworld_autonomous_missions_v5(id int PRIMARY KEY, policy jsonb NOT NULL, engine text,
 owner_id uuid,project_id text,status text,report jsonb,created_at timestamptz not null default now(),updated_at timestamptz);
CREATE TABLE public.paperworld_agent_threads(id uuid PRIMARY KEY,owner_id uuid NOT NULL,agent_id text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE public.paperworld_agent_messages(id uuid PRIMARY KEY,thread_id uuid NOT NULL,owner_id uuid NOT NULL,role text NOT NULL,content text NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
\\i sql/paperworld_luna_health_v1.sql
\\i sql/paperworld_luna_monitor_v1.sql
\\i sql/paperworld_luna_pipeline_v1.sql
\\i sql/paperworld_luna_execution_v1.sql`);
 const asOwner=q=>psql(`begin; select set_config('request.jwt.claim.sub','${OWNER}',true); set local role authenticated; ${q}; commit;`);

 // ---------- synthetic reports and GitHub (today's scheduled runs, real clock) ----------
 const {l2,l3}=await (async()=>{
  const {evaluateHealth}=require('../server/project-knowledge/listening-health.cjs');
  const {runInspection}=require('../scripts/luna-inspector.cjs');
  return {l2:at=>{const h=evaluateHealth({now:iso(at),inventory:null,files:{},runs:{},drift:null});
    h.sources={concerts:{repository:'mr-tanq/concerts',sha:SHA,proven:true},friends:{repository:'mr-tanq/listening-mirror-friends',sha:SHA,proven:true}};return h},
   l3:at=>runInspection({chromium:{launch:async()=>{throw Error('no browser')}},devices:{},targets:['concerts'],views:{concerts:[{id:'mirror'}]},deployment:{},provenance:{},now:iso(at)})};
 })();
 const now=Date.now(),start=now-10*60000,day=iso(start).slice(0,10);
 const runs={'luna-data-health.yml':{id:9301,status:'completed',conclusion:'success'},'luna-app-inspector.yml':{id:9302,status:'in_progress',conclusion:null}};
 const zips={'luna-data-health.yml':zip(WF['luna-data-health.yml'].member,JSON.stringify(l2(start+60000)),false),
  'luna-app-inspector.yml':zip(WF['luna-app-inspector.yml'].member,JSON.stringify(await l3(start+90000)),true)};
 const runOf=file=>({id:runs[file].id,workflow_id:WF[file].id,path:'.github/workflows/'+file,head_branch:'main',event:'schedule',status:runs[file].status,
  conclusion:runs[file].conclusion,repository:{full_name:'mr-tanq/paperworld',id:REPO_ID},head_repository:{full_name:'mr-tanq/paperworld',id:REPO_ID},
  run_attempt:1,head_sha:SHA,created_at:iso(start),run_started_at:iso(start),updated_at:iso(start+180000)});
 const fileOfRun=id=>Object.keys(runs).find(f=>runs[f].id===id);
 const calls=[];let simulated='06:07',onArtifacts=null;
 const j=(status,body)=>({ok:status>=200&&status<300,status,json:async()=>body,headers:{get:()=>null}});
 const fetcher=async(url,init={})=>{
  calls.push({method:init.method||'GET',url});
  const rpc=/^https:\/\/jrevhzvrgenucuozjowm\.supabase\.co\/rest\/v1\/rpc\/([a-z0-9_]+)$/.exec(url);
  if(rpc){
   const b=JSON.parse(init.body);
   const sql={
    paperworld_luna_reconcile_diagnostics_v1:()=>`select public.paperworld_luna_reconcile_diagnostics_v1(${lit(b.p_owner)}::uuid)`,
    paperworld_luna_pipeline_begin_v1:()=>`select public.paperworld_luna_pipeline_claim_v1(${lit(b.p_owner)}::uuid,${lit(day+'T'+simulated+':00Z')}::timestamptz)`,
    paperworld_luna_begin_ingest_v1:()=>`select public.paperworld_luna_begin_ingest_v1(${lit(b.p_owner)}::uuid)`,
    paperworld_luna_ingest_v1:()=>`select public.paperworld_luna_ingest_v1(${lit(b.p_owner)}::uuid,${lit(JSON.stringify(b.p_meta))}::jsonb,${lit(JSON.stringify(b.p_report))}::jsonb)`,
    paperworld_luna_pipeline_finish_v1:()=>`select public.paperworld_luna_pipeline_finish_v1(${lit(b.p_owner)}::uuid,${lit(b.p_day)}::date,${Number(b.p_attempt)},${Number(b.p_revision)},${lit(JSON.stringify(b.p_result))}::jsonb)`,
    paperworld_luna_pipeline_active_v1:()=>`select to_jsonb(public.paperworld_luna_pipeline_active_v1(${lit(b.p_owner)}::uuid,${Number(b.p_revision)}))`,
    paperworld_luna_pipeline_stored_v1:()=>`select public.paperworld_luna_pipeline_stored_v1(${lit(b.p_owner)}::uuid,${lit(b.p_workflow)},${Number(b.p_run_id)},${Number(b.p_run_attempt)})`
   }[rpc[1]];
   if(!sql)return j(404,{});
   try{return j(200,JSON.parse(psql(sql())))}catch(e){return j(400,{message:e.message})}
  }
  if(url.startsWith('https://storage.blob.core.windows.net/'))return new Response(zips[decodeURIComponent(url.split('/').pop())],{status:200});
  const m=/^https:\/\/api\.github\.com\/repos\/mr-tanq\/paperworld(\/.*)$/.exec(url);if(!m)return j(404,{});
  const p=m[1];let r;
  if((r=/^\/actions\/workflows\/([a-z-]+\.yml)$/.exec(p)))return j(200,{id:WF[r[1]].id,path:'.github/workflows/'+r[1],state:'active'});
  if((r=/^\/actions\/workflows\/([a-z-]+\.yml)\/runs\?branch=main&event=schedule&per_page=3$/.exec(p)))return j(200,{workflow_runs:[runOf(r[1])]});
  if((r=/^\/actions\/runs\/(\d+)\/attempts\/1$/.exec(p)))return j(200,runOf(fileOfRun(+r[1])));
  if(/^\/compare\/[0-9a-f]{40}\.\.\.main$/.test(p))return j(200,{status:'identical',behind_by:0});
  if((r=/^\/actions\/runs\/(\d+)\/artifacts\?per_page=100$/.exec(p))){const f=fileOfRun(+r[1]);
   if(onArtifacts){const h=onArtifacts;onArtifacts=null;h()}
   return j(200,{artifacts:[{id:+r[1]+100,name:WF[f].artifact,expired:false,size_in_bytes:zips[f].length,created_at:iso(start+150000),updated_at:iso(start+151000),
    expires_at:iso(now+7*864e5),digest:'sha256:'+crypto.createHash('sha256').update(zips[f]).digest('hex'),
    workflow_run:{id:+r[1],head_sha:SHA,head_branch:'main',repository_id:REPO_ID,head_repository_id:REPO_ID}}]})}
  if((r=/^\/actions\/artifacts\/(\d+)\/zip$/.exec(p)))return {ok:false,status:302,headers:{get:k=>k==='location'?'https://storage.blob.core.windows.net/a/'+encodeURIComponent(fileOfRun(+r[1]-100)):null}};
  return j(404,{});
 };
 const env={PAPERWORLD_OWNER_ID:OWNER,PAPERWORLD_LUNA_DIAGNOSTICS:'on',PAPERWORLD_DISPATCH_TRIGGER_SECRET:SECRET,SUPABASE_SERVICE_ROLE_KEY:'eyJ'+'x'.repeat(40),GITHUB_COPILOT_USER_TOKEN:'ghp_'+'y'.repeat(36)};
 const {createLunaHealth}=await import('../supabase/functions/paperworld-luna-health/index.mjs');
 const fn=createLunaHealth({environment:k=>env[k],fetcher});
 // What the wake-up sends (paperworld_luna_pipeline_wakeup): the trigger secret and the fixed body.
 const wake=async()=>{
  const due=JSON.parse(psql(`select public.paperworld_luna_pipeline_due_v1('${OWNER}',${lit(day+'T'+simulated+':00Z')}::timestamptz)`));
  const r=await fn.handle(new Request('https://fn.example/',{method:'POST',headers:{authorization:'Bearer '+SECRET,'content-type':'application/json'},
   body:'{"action":"ingest","source":"schedule"}'}));
  return {due:due.due,status:r.status,body:await r.json()};
 };
 const dayRow=()=>JSON.parse(psql(`select to_jsonb(d) from public.paperworld_luna_pipeline_days_v1 d where owner_id='${OWNER}' and day='${day}'`)||'null');
 const fresh=()=>JSON.parse(psql(`select public.paperworld_luna_monitor_freshness_v1('${OWNER}',now())`)).fresh;

 // 0. OFF by default: not due, no GitHub request, nothing stored.
 let w=await wake();
 assert.deepEqual([w.due,w.status,w.body],[false,200,{state:'not_due',reason:'off'}]);
 assert.equal(calls.filter(c=>c.url.includes('api.github.com')).length,0);
 assert.equal(fresh(),false,'L6 has no fresh reports yet');

 // 1. The owner's separate approval (SQL control as the signed-in owner).
 asOwner(`select public.paperworld_luna_pipeline_control_v1('enable')`);

 psql(`insert into public.paperworld_autonomous_missions_v5(id,policy,owner_id,project_id,status,report)
 values (1,'{"executionMode":"read_only"}','${OWNER}','listening','verifying',
 '{"kind":"diagnostics","kinds":["data_health","app_inspection"],"verified":false,"diagnosticState":"pending"}')`);
 const mission=()=>JSON.parse(psql('select to_jsonb(m) from public.paperworld_autonomous_missions_v5 m where id=1'));
 // 2. 06:07 — L2 completed, L3 still running: L2 is verified + stored, L3 waits; day stays open.
 w=await wake();
 assert.equal(w.due,true);assert.equal(w.status,200,JSON.stringify(w.body));
 assert.deepEqual([w.body.state,w.body.attempt,w.body.data_health,w.body.app_inspection,w.body.day_state],['attempted',1,'stored','running','waiting'],JSON.stringify(w.body));
 assert.deepEqual(w.body.usable,{data_health:true,app_inspection:null},'re-read from L4: applied, digest-verified, fresh');
 let d=dayRow();assert.deepEqual([d.state,d.attempts,d.data_health,d.data_health_run_id,d.app_inspection],['waiting',1,'stored',9301,'running']);
 assert.equal(psql(`select string_agg(kind||':'||event,',' order by kind) from public.paperworld_luna_inspections_v1`),'data_health:schedule');
 assert.equal(mission().status,'verifying');
 assert.equal(mission().report.verified,false);
 assert.deepEqual(Object.keys(mission().report.evidence),['data_health']);
 assert.ok(!calls.some(c=>c.url.includes('/actions/runs/9302/')),'a run that has not completed is never read further');

 // 3. 06:20 — the same wake-up again too soon: deduplicated by the database, no GitHub request.
 simulated='06:20';const before=calls.length;
 w=await wake();assert.deepEqual(w.body,{state:'not_due',reason:'too_soon'});assert.equal(calls.length,before+1,'only the claim RPC');

 // 4. 06:37 — L3 completed, but the owner DISABLES the pipeline while this attempt is reading GitHub:
 //    the running attempt ingests nothing more and records nothing (kill safety, real SQL).
 runs['luna-app-inspector.yml'].status='completed';runs['luna-app-inspector.yml'].conclusion='success';
 psql(`update public.paperworld_luna_ingest_gate_v1 set last_started_at='-infinity'`);
 simulated='06:37';
 onArtifacts=()=>asOwner(`select public.paperworld_luna_pipeline_control_v1('disable')`);
 w=await wake();
 assert.deepEqual([w.body.recorded,w.body.error],['cancelled','cancelled'],JSON.stringify(w.body));
 assert.equal(psql(`select count(*) from public.paperworld_luna_inspections_v1 where kind='app_inspection'`),'0','nothing ingested after the disable');
 d=dayRow();assert.deepEqual([d.state,d.attempts,d.app_inspection,d.last_error],['waiting',2,'running','cancelled']);
 // the owner approves again: a NEW revision; the next attempt (07:07) completes the day
 asOwner(`select public.paperworld_luna_pipeline_control_v1('enable')`);
 psql(`update public.paperworld_luna_ingest_gate_v1 set last_started_at='-infinity'`);
 simulated='07:07';const mark=calls.length;
 w=await wake();
 assert.deepEqual([w.body.attempt,w.body.data_health,w.body.app_inspection,w.body.day_state],[3,'stored','stored','done'],JSON.stringify(w.body));
 assert.deepEqual(w.body.usable,{data_health:true,app_inspection:true});
 assert.ok(!calls.slice(mark).some(c=>c.url.includes('luna-data-health.yml')),'the stored kind is not re-read');
 d=dayRow();assert.deepEqual([d.state,d.attempts,d.app_inspection_run_id,d.data_health_usable,d.app_inspection_usable],['done',3,9302,true,true]);
 assert.equal(psql(`select string_agg(kind||':'||event||':'||applied,',' order by kind) from public.paperworld_luna_inspections_v1`),'app_inspection:schedule:true,data_health:schedule:true');

 const completed=mission();
 assert.equal(completed.status,'completed');
 assert.equal(completed.report.verified,true);
 assert.equal(completed.report.evidence.app_inspection.runId,9302);
 assert.equal(completed.report.evidence.data_health.runId,9301);
 assert.ok(completed.report.evidence.app_inspection.checks.length>0,'deferred reconciliation sees stored check rows');
 assert.ok(calls.every(call=>!call.url.endsWith('/dispatches')),'the scheduler never dispatches');
 // 5. 07:37 — the day is done: no more attempts.
 simulated='07:37';w=await wake();assert.deepEqual(w.body,{state:'not_due',reason:'day_done'});

 // 6. L6 hand-off: the monitor's freshness guard now passes on these scheduled reports.
 assert.equal(fresh(),true,'scheduled reports make L6 fresh');

 // 7. Dashboard: what the owner sees, from the same rows the app reads.
 const L=require('../js/luna-dashboard.js');
 const settings=JSON.parse(psql(`select to_jsonb(s) from public.paperworld_luna_pipeline_settings_v1 s`));
 const days=JSON.parse(psql(`select coalesce(jsonb_agg(to_jsonb(d) order by day desc),'[]') from public.paperworld_luna_pipeline_days_v1 d`));
 const scheduled=JSON.parse(psql(`select coalesce(jsonb_agg(jsonb_build_object('kind',kind,'run_id',run_id,'generated_at',generated_at,'applied',applied,'artifact_digest_verified',artifact_digest_verified) order by generated_at desc),'[]') from public.paperworld_luna_inspections_v1 where event='schedule'`));
 const v=L.pipelineModel({settings,days,scheduled},new Date(day+'T09:00:00Z'));
 assert.equal(v.mode,'on');assert.equal(v.today.state,'done');assert.deepEqual(v.delays,[]);
 assert.deepEqual(v.last.map(l=>[l.kind,l.runId]),[['data_health',9301],['app_inspection',9302]]);
 assert.equal(v.next.length,2);

 // 8. Kill switches: the owner's kill stops the claim at once; the env flag stops the Edge entry first.
 asOwner(`select public.paperworld_luna_pipeline_control_v1('kill')`);
 assert.equal(JSON.parse(psql(`select public.paperworld_luna_pipeline_wakeup()`)).state,'idle','killed: the wake-up makes no call');
 env.PAPERWORLD_LUNA_INGEST_CRON_OFF='1';const k=calls.length;
 const off=await fn.handle(new Request('https://fn.example/',{method:'POST',headers:{authorization:'Bearer '+SECRET},body:'{"action":"ingest","source":"schedule"}'}));
 assert.equal(off.status,503);assert.equal(calls.length,k,'env off switch: nothing contacted');

 // Nothing else was contacted: no AI, no notification, no GitHub write.
 assert.deepEqual([...new Set(calls.map(c=>new URL(c.url).hostname))].sort(),['api.github.com','jrevhzvrgenucuozjowm.supabase.co','storage.blob.core.windows.net']);
 assert.ok(calls.filter(c=>c.url.includes('api.github.com')).every(c=>c.method==='GET'));
 assert.equal(psql(`select count(*) from public.paperworld_agent_messages`),'0','no chat message, no assignment');
});
