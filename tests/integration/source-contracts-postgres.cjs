'use strict';
// Shared Autonomy A1.7 against REAL PostgreSQL: every automatic or owner-visible source writes its OWN v2 contract.
// The REAL writers run here: the CI watcher (paperworld-watch, GitHub stubbed), the automatic retry
// (paperworld-task-dispatch queueRetry), the owner's mission API (create, simulate, pilot, redo), the Matt intake and
// the SQL Luna finding writer, with the production trigger set (A0, v2 guard with its A1.7 luna_finding rule and
// inheritance, Luna guards, A1.4 confirmation, A1.6 routine standing, A1.7 initiative standing), reached as
// service_role through the PostgREST emulator. Concurrency uses separate PostgreSQL sessions. No AI call, no network.
// Run: PGDATABASE=<db with tests/sql/paperworld-a1-7-source-contracts.sql applied> node --test tests/integration/source-contracts-postgres.cjs
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {execFileSync,spawn}=require('node:child_process');
const {makePostgrestEmulator}=require('./postgrest-emulator.cjs');
const {makeMattTaskIntake}=require('../../server/v5-matt-task-intake.cjs');
const {makeAutonomousMissionApi}=require('../../server/v5-autonomous-mission-api.cjs');
const {taskWritesAllowed}=require('../../server/luna/execution.cjs');

const OWNER='11111111-1111-4111-8111-111111111111';
const MATT='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
const JOEY='pokemon-director';
const SECRET='sb_secret_synthetic';
const JOEY_SPEC={title:'Fix the battle scene freeze',summary:'Stop the battle scene from freezing.',acceptance:['The battle scene no longer freezes'],
 requiredTests:['godot_smoke'],allowedPaths:['scripts/','scenes/'],maxFiles:3};

const psqlArgs=sql=>['--no-psqlrc','-X','-q','-At','-v','ON_ERROR_STOP=1','-c',sql];
const psql=sql=>execFileSync('psql',psqlArgs(sql),{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const session=(sql,{name='a17'}={})=>new Promise(resolve=>{
 const p=spawn('psql',psqlArgs(sql),{env:{...process.env,PGAPPNAME:name},stdio:['ignore','pipe','pipe']});
 let out='',err='';p.stdout.on('data',d=>out+=d);p.stderr.on('data',d=>err+=d);
 p.on('close',code=>resolve({code,out:out.trim(),err:err.trim()}));
});
// a transaction in another session that holds its locks for `seconds`
async function hold(sql,seconds=1.5){
 const name='a17-hold-'+crypto.randomBytes(4).toString('hex');
 const done=session('begin;'+sql+';select pg_sleep('+seconds+');commit;',{name});
 for(let i=0;i<400;i++){
  if(psql("select count(*) from pg_stat_activity where application_name='"+name+"' and query like '%pg_sleep%' and wait_event='PgSleep'")==='1')
   return {done};
  await new Promise(ok=>setTimeout(ok,10));
 }
 throw Error('the held transaction did not start');
}
const one=sql=>{const out=psql('select coalesce(to_jsonb(x),\'null\'::jsonb) from ('+sql+') x limit 1');return out?JSON.parse(out):null};
const row=id=>one("select id,owner_id,thread_id,project_id,goal,status,engine,spec,policy,last_error,created_at,authority_era from public.paperworld_autonomous_missions_v5 where id='"+id+"'");
const attestation=id=>one("select verified_by,parent_id,basis from public.paperworld_contract_attestations_v2 where mission_id='"+id+"'");
const steps=id=>Number(psql("select count(*) from public.paperworld_autonomous_steps_v5 where mission_id='"+id+"'"));
const uuid=()=>crypto.randomUUID();
const ctrl=set=>psql('update public.paperworld_autonomous_controller_v5 set '+set+' where singleton');
const base=makePostgrestEmulator();
const query=async(resource,method='GET',body)=>{
 const r=await base('https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/'+resource,{method,...(body===undefined?{}:{body:JSON.stringify(body)})});
 const j=await r.json();if(!r.ok)throw Error(j.message);return j;
};
const identity={authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true};
const headers={origin:'https://mr-tanq.github.io',authorization:'Bearer aaa.bbb.fake12345678'};
const api=(fetcher=base)=>makeAutonomousMissionApi({fetcher,secret:SECRET,guard:identity});
const call=(action,input,fetcher)=>api(fetcher).handle({headers,action,body:JSON.stringify({threadId:MATT,...input})});
let dispatchModule,watchModule;
const dispatcher=async(fetcher=base)=>{
 dispatchModule??=await import('../../supabase/functions/paperworld-task-dispatch/index.mjs');
 return dispatchModule.createTaskDispatcher({fetcher,environment:k=>({SUPABASE_SECRET_KEYS:JSON.stringify({default:SECRET})})[k]});
};
const stop=(id,status='needs_you',reason='trusted_verification_failed')=>
 psql("update public.paperworld_autonomous_missions_v5 set status='"+status+"',last_error='"+reason+"' where id='"+id+"'");
// a CI failure on pokemon-echoes main; every test uses its own workflow, so its own initiative key
const failure=()=>({workflow:String(100+Math.floor(Math.random()*1e6)),sha:crypto.randomBytes(20).toString('hex'),
 run:String(1+Math.floor(Math.random()*1e9))});
// GitHub stubbed; everything else is the PostgREST emulator. `on(url)` may run before a database call.
const ghRun=f=>({id:Number(f.run),workflow_id:Number(f.workflow),name:'Nightly '+f.workflow,path:'.github/workflows/nightly.yml',
 head_branch:'main',status:'completed',conclusion:'failure',event:'schedule',head_sha:f.sha,
 html_url:'https://github.com/mr-tanq/pokemon-echoes/actions/runs/'+f.run,created_at:new Date().toISOString()});
const githubFor=(f,{on=null,log=[],run={}}={})=>async(url,init)=>{
 const u=String(url);
 if(u.startsWith('https://api.github.com/')){
  if(u.includes('/actions/runs?'))return Response.json({workflow_runs:[ghRun(f)]});
  if(u.includes('/jobs'))return Response.json({jobs:[]});
  // a single run (the reconciliation re-reads the stored run)
  const one=/\/repos\/mr-tanq\/pokemon-echoes\/actions\/runs\/(\d+)$/.exec(u);
  if(one)return one[1]===f.run?Response.json({...ghRun(f),...run}):Response.json({},{status:404});
  return Response.json({},{status:404});
 }
 log.push(u);
 if(on)await on(u);
 return base(url,init);
};
const watcher=async fetcher=>{
 watchModule??=await import('../../supabase/functions/paperworld-watch/index.mjs');
 return watchModule.createWatcher({fetcher,environment:k=>({SUPABASE_SECRET_KEYS:JSON.stringify({default:SECRET}),
  GITHUB_COPILOT_USER_TOKEN:'ghu_synthetic'})[k]});
};
// the daily initiative limits count today's initiatives: earlier tests' rows are moved a week back (test-only bypass)
const clearLimits=()=>psql("set session_replication_role=replica;update public.paperworld_autonomous_missions_v5 "+
 "set created_at=created_at-interval '8 days' where policy->>'initiative'='true'");
const initiativeId=f=>psql("select public.paperworld_initiative_mission_id_v2('pokemon','ci:"+f.workflow+":"+f.sha+"')");
const pokemonResult=out=>out.results.find(r=>r.projectId==='pokemon'&&!r.reconciled);
const reconciledOf=(out,id)=>out.results.find(r=>r.reconciled&&r.missionId===id);
const contractMission=async({message='The battle scene freezes, fix it',spec=JOEY_SPEC}={})=>{
 const id=uuid();
 const r=await makeMattTaskIntake({secret:SECRET,enabled:()=>true,contracts:()=>true,fetcher:base}).submit({ownerId:OWNER,threadId:MATT,
  requestId:id,directorId:JOEY,message,modelOutput:JSON.stringify(spec)});
 assert.equal(r.state,'queued',JSON.stringify(r));
 return id;
};
const INITIATIVE_KEYS=['executionMode','maxSteps','maxAiCalls','maxAttempts','additionalSpendUsd','noAutoMerge','noAutoDeploy','permissions',
 'initiative','initiativeKey','initiativeWorkflow','initiativeRun','contract'].sort();

test.beforeEach(()=>{ctrl("initiatives_paused=false,engine='v1',dispatch_enabled=true");clearLimits()});

test('the CI watcher writes its own contract and budget; nothing is copied from the latest mission (authority, contract, confirmation, retry, routine)',async()=>{
 // Joey's latest mission is an owner-confirmed contract mission's automatic RETRY, with an owner restriction,
 // and carries routine metadata too (written with the triggers bypassed, as only a test can)
 const root=await contractMission({message:'The battle scene freezes, fix it but do not touch scenes/boss/ and do not merge'});
 stop(root,'failed');
 const retry=await (await dispatcher()).queueRetry(row(root),'trusted_verification_failed');
 assert.equal(retry.state,'retry_queued',JSON.stringify(retry));
 psql("set session_replication_role=replica;update public.paperworld_autonomous_missions_v5 set created_at=now()+interval '1 minute',"+
  "policy=policy||'{\"routineId\":\"66666666-6666-4666-8666-666666666666\",\"scheduledAt\":\"2026-12-01T02:15:00+00:00\",\"maxAiCalls\":7}' "+
  "where id='"+retry.missionId+"'");
 const latest=row(retry.missionId).policy;
 assert.ok(latest.authority&&latest.contract&&latest.retryOf&&latest.routineId,'a rich latest mission: '+Object.keys(latest));
 psql("set session_replication_role=replica;update public.paperworld_autonomous_missions_v5 set policy=policy||'{\"confirmation\":{\"v\":1}}' where id='"+retry.missionId+"'");
 const f=failure(),log=[];
 const out=await (await watcher(githubFor(f,{log}))).runOnce();
 const res=pokemonResult(out);
 assert.equal(res?.state,'initiative_queued',JSON.stringify(out.results));
 assert.equal(res.missionId,initiativeId(f),'the deterministic id');
 const ci=row(res.missionId);
 assert.deepEqual(Object.keys(ci.policy).sort(),INITIATIVE_KEYS.sort(),'exactly the initiative policy (executionMode is set by queue_task): '+Object.keys(ci.policy));
 assert.deepEqual([ci.policy.maxSteps,ci.policy.maxAiCalls,ci.policy.maxAttempts,ci.policy.additionalSpendUsd,ci.policy.permissions],
  [5,1,2,0,[]],'the intake budget (queue_task sets maxAiCalls 1 as for every task)');
 assert.notEqual(ci.policy.maxAiCalls,7);
 const c=ci.policy.contract;
 assert.deepEqual(c.provenance,{basis:'ci_initiative',ref:{initiativeKey:'ci:'+f.workflow+':'+f.sha,
  run:'https://github.com/mr-tanq/pokemon-echoes/actions/runs/'+f.run}});
 assert.deepEqual([c.director,c.project,c.writes,c.mode,c.protectedPaths,c.boundaries.merge,c.boundaries.deploy],
  [JOEY,'pokemon',true,'code_change',['.github/'],'owner_switch','never']);
 assert.deepEqual(c.subject,{owner:OWNER,mission:ci.id});
 assert.notDeepEqual(c.protectedPaths,latest.contract.protectedPaths,'the owner restriction is not copied');
 assert.equal(attestation(ci.id).verified_by,'database_record');
 assert.equal(ci.status,'queued');assert.equal(ci.engine,'v1');
 // attestation strictly before planning, planning before queueing
 const at=log.findIndex(u=>u.includes('rpc/paperworld_execution_contract_attest_v2')),
  plan=log.findIndex(u=>u.includes('rpc/paperworld_v5_plan_task')),queue=log.findIndex(u=>u.includes('rpc/paperworld_v5_queue_task'));
 assert.ok(at>=0&&plan>at&&queue>plan,'attest, then plan, then queue');
 // the dispatch reads it as a trusted CI initiative, with its own boundaries
 assert.equal(taskWritesAllowed(ci),true);
 const {ownerScope}=dispatchModule;
 assert.deepEqual(ownerScope(ci),{protectedPaths:['.github/'],noMerge:false});
 assert.deepEqual(ownerScope(row(retry.missionId)).noMerge,true,'the owner mission keeps its own restriction');
 // a second run the same day changes nothing
 const again=await (await watcher(githubFor(f))).runOnce();
 assert.equal(pokemonResult(again),undefined,'daily limit');
});

test('concurrent watcher runs create exactly one mission and one notice; a forged or older row at the id is never resumed',async()=>{
 const f=failure();
 const before=new Date(Date.now()-1000).toISOString();
 const runs=await Promise.all([1,2,3].map(async()=>(await watcher(githubFor(f))).runOnce()));
 const id=initiativeId(f);
 assert.equal(Number(psql("select count(*) from public.paperworld_autonomous_missions_v5 where id='"+id+"'")),1);
 assert.equal(row(id).status,'queued');
 // every pokemon result of the three runs (new discovery or the reconciliation of the row another run just wrote)
 const states=runs.flatMap(r=>r.results.filter(x=>x.projectId==='pokemon').map(x=>x.state));
 assert.equal(states.filter(s=>s==='initiative_queued').length,1,JSON.stringify(states));
 assert.ok(states.every(s=>['initiative_queued','initiative_planned','already_started','plan_refused'].includes(s)),JSON.stringify(states));
 assert.equal(Number(psql("select count(*) from public.paperworld_agent_messages where created_at>='"+before+"' and content like '%Nightly "+f.workflow+"%'")),1,'one notice');
 // a row already at the deterministic id that this writer did not write (an older, contract-less draft) is left alone
 clearLimits();
 const g=failure(),gid=initiativeId(g);
 psql("set session_replication_role=replica;insert into public.paperworld_autonomous_missions_v5(authority_era,authority_inserted_at,id,owner_id,thread_id,project_id,goal,status,policy) "+
  "values('legacy',clock_timestamp(),'"+gid+"','"+OWNER+"','"+MATT+"','pokemon','Something else entirely','draft',"+
  "'{\"initiative\":true,\"initiativeKey\":\"ci:"+g.workflow+":"+g.sha+"\",\"initiativeWorkflow\":\""+g.workflow+"\"}')");
 psql("set session_replication_role=replica;update public.paperworld_autonomous_missions_v5 set created_at=now()-interval '8 days' where id='"+gid+"'");
 const out=await (await watcher(githubFor(g))).runOnce();
 assert.equal(pokemonResult(out)?.state,'initiative_conflict',JSON.stringify(out.results));
 assert.equal(row(gid).status,'draft');assert.equal(row(gid).policy.contract,undefined);assert.equal(attestation(gid),null);
});

test('initiatives paused: nothing is created; a revocation between the watcher\'s read and the plan or the queue is enforced by the database',async()=>{
 ctrl('initiatives_paused=true');
 const f=failure();
 assert.equal((await (await watcher(githubFor(f))).runOnce()).state,'paused');
 assert.equal(row(initiativeId(f)),null);
 // revoked after attestation, before planning (a stale watcher)
 ctrl('initiatives_paused=false');
 const g=failure();
 const out=await (await watcher(githubFor(g,{on:u=>{if(u.includes('rpc/paperworld_v5_plan_task'))ctrl('initiatives_paused=true')}}))).runOnce();
 assert.equal(pokemonResult(out)?.state,'error',JSON.stringify(out.results));
 const gr=row(initiativeId(g));
 assert.equal(gr.status,'draft');assert.equal(gr.engine,null);assert.equal(steps(gr.id),0);
 assert.equal(attestation(gr.id).verified_by,'database_record','attested, but never executable while paused');
 // CONCURRENT revocation at the queue: the owner's pause holds the controller row; the queue waits for it and is refused
 ctrl('initiatives_paused=false');clearLimits();
 const h=failure();let held;
 const out2=await (await watcher(githubFor(h,{on:async u=>{if(u.includes('rpc/paperworld_v5_queue_task'))
  held=await hold('update public.paperworld_autonomous_controller_v5 set initiatives_paused=true where singleton')}}))).runOnce();
 const r=await held.done;assert.equal(r.code,0,r.err);
 assert.equal(pokemonResult(out2)?.state,'initiative_planned',JSON.stringify(out2.results));
 const hr=row(initiativeId(h));
 assert.equal(hr.status,'planned');assert.equal(steps(hr.id),0,'never queued');
 assert.equal(Number(psql("select count(*) from public.paperworld_agent_messages where content like '%Nightly "+h.workflow+"%'")),0,
  'no "gave it to the Developer" notice for work that was not queued');
});

test('CONCURRENT revocation against a direct queue (no queue_task): the boundary waits for the owner\'s pause and refuses',async()=>{
 const f=failure();
 // a planned initiative, as an interrupted watcher leaves it
 const out=await (await watcher(githubFor(f,{on:u=>{if(u.includes('rpc/paperworld_v5_queue_task'))throw Error('interrupted')}}))).runOnce();
 assert.equal(pokemonResult(out)?.state,'initiative_planned',JSON.stringify(out.results));
 const id=initiativeId(f);assert.equal(row(id).status,'planned');
 const held=await hold('update public.paperworld_autonomous_controller_v5 set initiatives_paused=true where singleton');
 const direct=await session("update public.paperworld_autonomous_missions_v5 set status='queued' where id='"+id+"'");
 const r=await held.done;assert.equal(r.code,0,r.err);
 assert.notEqual(direct.code,0,'the direct queue must wait for the pause and be refused');
 assert.match(direct.err,/initiative_standing_revoked/);
 assert.equal(row(id).status,'planned');
 // control: with the switch on, the same direct transition is allowed (the row is attested and planned)
 ctrl('initiatives_paused=false');
 const ok=await session("update public.paperworld_autonomous_missions_v5 set status='queued' where id='"+id+"'");
 assert.equal(ok.code,0,ok.err);
});

test('initiative retries: the switch is read now, and the database refuses a stale retry; the retry carries the initiative\'s contract exactly',async()=>{
 const f=failure();
 const out=await (await watcher(githubFor(f))).runOnce();
 const id=pokemonResult(out).missionId;
 stop(id,'needs_you','trusted_verification_failed');
 const d=await dispatcher();
 ctrl('initiatives_paused=true');
 assert.equal((await d.queueRetry(row(id),'trusted_verification_failed')).state,'not_retried');
 // a dispatcher whose controller read is stale ("on"): the database refuses at the plan
 const stale=async(url,init)=>String(url).includes('/paperworld_autonomous_controller_v5?')?
  Response.json([{engine:'v1',dispatch_enabled:true,initiatives_paused:false,routines_start_work:true}]):base(url,init);
 const s=await (await dispatcher(stale)).queueRetry(row(id),'trusted_verification_failed');
 assert.ok(['retry_failed','retry_plan_refused'].includes(s.state),JSON.stringify(s));
 const child=one("select id,status,engine from public.paperworld_autonomous_missions_v5 where policy->>'retryOf'='"+id+"'");
 assert.ok(!child||child.status==='draft'&&child.engine===null,'no executable retry while paused');
 ctrl('initiatives_paused=false');
 const ok=await d.queueRetry(row(id),'trusted_verification_failed');
 assert.equal(ok.state,'retry_queued',JSON.stringify(ok));
 const c=row(ok.missionId);
 assert.deepEqual(c.policy.contract,row(id).policy.contract,'exactly the initiative contract');
 for(const k of ['initiative','initiativeKey','initiativeWorkflow','initiativeRun'])assert.deepEqual(c.policy[k],row(id).policy[k],k);
 assert.equal(c.policy.authority,undefined);assert.equal(c.policy.confirmation,undefined);
 assert.equal(attestation(c.id).parent_id,id,'inherited attestation');
 assert.equal(taskWritesAllowed(c),true);
});

test('the dispatch never trusts a tampered initiative contract (other key, other run, no writes, other project)',async()=>{
 const f=failure();
 const id=pokemonResult(await (await watcher(githubFor(f))).runOnce()).missionId;
 const ci=row(id);
 assert.equal(taskWritesAllowed(ci),true);
 const tampered=(p)=>({...ci,policy:p});
 const C=ci.policy.contract;
 for(const [label,p] of [
  ['other key',{...ci.policy,contract:{...C,provenance:{basis:'ci_initiative',ref:{...C.provenance.ref,initiativeKey:'ci:1:'+'c'.repeat(40)}}}}],
  ['other run',{...ci.policy,initiativeRun:'https://github.com/mr-tanq/pokemon-echoes/actions/runs/1'}],
  ['no writes',{...ci.policy,contract:{...C,writes:false}}],
  ['other basis',{...ci.policy,contract:{...C,provenance:{...C.provenance,basis:'routine'}}}],
  ['null contract',{...ci.policy,contract:null}]])assert.equal(taskWritesAllowed(tampered(p)),false,label);
 assert.equal(taskWritesAllowed({...ci,project_id:'listening'}),false,'other project');
 // and the database refuses to store any of them
 await assert.rejects(query('paperworld_autonomous_missions_v5?id=eq.'+id,'PATCH',{policy:{...ci.policy,contract:{...C,writes:false}}}),
  /execution_contract_immutable/);
});

test('Luna finding tasks: their own immutable, non-executable contract; never queued, retried, redone, simulated or piloted',async()=>{
 const f=psql("select a17.finding('"+OWNER+"',a17.insp('"+OWNER+"',"+(9000+Math.floor(Math.random()*1e5))+"),'actions.concerts.a17_"+crypto.randomBytes(4).toString('hex')+".schedule')");
 const created=JSON.parse(psql("select set_config('request.jwt.claim.sub','"+OWNER+"',false);"+
  "select public.paperworld_luna_create_finding_task_v1('"+f+"',public.paperworld_luna_finding_task_preview_v1('"+f+"')->>'digest')").split('\n').pop());
 assert.equal(created.state,'planned');
 const t=row(created.missionId);
 assert.deepEqual([t.policy.contract.provenance,t.policy.contract.writes,t.policy.contract.capabilities,t.policy.contract.boundaries.merge],
  [{basis:'luna_finding',ref:{findingId:f}},false,[],'never']);
 assert.equal(taskWritesAllowed(t),false);
 const d=await dispatcher();
 assert.equal((await d.queueRetry(t,'trusted_verification_failed')).state,'not_retried');
 for(const [action,input] of [['simulate',{missionId:t.id}],['pilot',{missionId:t.id,consent:true}],['redo',{missionId:t.id}]]){
  const r=await call(action,input);
  assert.equal(r.status,409,action+' '+JSON.stringify(r.body));
 }
 await assert.rejects(query('rpc/paperworld_v5_queue_task','POST',{p_mission:t.id}),/luna_task_not_executable|execution_contract_denied/);
 assert.deepEqual([row(t.id).status,steps(t.id)],['planned',0]);
});

test('owner drafts: a non-executable contract; real work is a separate mission from the normal intake, never a mutated draft',async()=>{
 const created=await call('create',{projectId:'pokemon',goal:'The battle scene freezes, fix it'});
 assert.equal(created.status,201,JSON.stringify(created.body));
 const id=created.body.mission.id,draft=row(id);
 assert.deepEqual([draft.policy.contract.provenance,draft.policy.contract.writes,draft.policy.contract.mode],
  [{basis:'owner_draft',ref:{missionId:id}},false,'conversation']);
 for(const [action,input] of [['simulate',{missionId:id}],['pilot',{missionId:id,consent:true}]]){
  const r=await call(action,input);
  assert.deepEqual([r.status,r.body.error],[409,'owner_draft_not_executable'],action);
 }
 // even a caller that skips the API is refused by the database
 assert.notEqual(await query('rpc/paperworld_execution_contract_attest_v2','POST',{p_mission:id,p_owner:OWNER}).catch(e=>e.message),'database_record');
 assert.equal(attestation(id),null);
 await assert.rejects(query('rpc/paperworld_v5_plan_task','POST',{p_mission:id,p_spec:{...JOEY_SPEC,projectId:'pokemon',
  directorId:JOEY,repository:'mr-tanq/pokemon-echoes',noAutoMerge:true,noAutoDeploy:true}}),/execution_contract_unverified/);
 await assert.rejects(query('rpc/paperworld_v5_queue_copilot_pilot','POST',{p_mission:id}).then(v=>{if(v!==true)throw Error('refused:'+v)}),/refused|execution_contract/);
 await assert.rejects(query('paperworld_autonomous_missions_v5?id=eq.'+id,'PATCH',{policy:{...draft.policy,contract:{...draft.policy.contract,writes:true}}}),
  /execution_contract_immutable/);
 assert.deepEqual([row(id).status,row(id).engine,steps(id)],['draft',null,0]);
 // the normal intake: a separate, separately authorized mission; the draft is unchanged
 const work=await contractMission();
 assert.notEqual(work,id);
 assert.equal(row(work).policy.contract.provenance.basis,'owner_message');
 assert.equal(attestation(work).verified_by,'server_owner_session');
 assert.deepEqual(row(id).policy,draft.policy);assert.equal(row(id).status,'draft');
 // Studio and Wellbeing drafts (no repository) carry a PRIVATE contract since A1.8 and stay unexecutable as before
 const studio=await call('create',{projectId:'studio',goal:'Private research'});
 assert.equal(studio.status,201,JSON.stringify(studio.body));
 const pc=row(studio.body.mission.id).policy.contract;
 assert.deepEqual([pc.director,pc.repository,pc.writes,pc.capabilities],['studio-director',null,false,[]]);
});

// ── A1.7 review: interrupted initiatives are finished by the next run, exactly once ──────────────────────────────
const noticesFor=f=>Number(psql("select count(*) from public.paperworld_agent_messages where content like '%«Nightly "+f.workflow+"»%'"));
const initiativesOf=f=>Number(psql("select count(*) from public.paperworld_autonomous_missions_v5 where policy->>'initiativeWorkflow'='"+f.workflow+"'"));
const createdSince=t=>Number(psql("select count(*) from public.paperworld_autonomous_missions_v5 where policy->>'initiative'='true' and created_at>'"+t+"'"));
// [stage, the call that "crashes" (the process dies just before it), the state the crash leaves]
const STAGES=[
 ['after insert','rpc/paperworld_execution_contract_attest_v2',{status:'draft',attested:false}],
 ['after attestation','rpc/paperworld_v5_plan_task',{status:'draft',attested:true}],
 ['after planning','rpc/paperworld_v5_queue_task',{status:'planned',attested:true}],
 ['after queueing (notice lost)','paperworld_agent_messages',{status:'queued',attested:true}]];
for(const [stage,crash,left] of STAGES)test('interrupted '+stage+': a fresh run finishes exactly this row, once, with one truthful notice',async()=>{
 const f=failure();
 const crashOn=u=>{if(u.includes(crash)&&!u.includes('paperworld-health'))throw Error('process killed')};
 const first=await (await watcher(githubFor(f,{on:crashOn}))).runOnce();
 const id=initiativeId(f);
 assert.ok(['error','initiative_planned','initiative_queued'].includes(pokemonResult(first)?.state),JSON.stringify(first.results));
 const r0=row(id);
 assert.equal(r0.status,left.status,stage);assert.equal(!!attestation(id),left.attested,stage);
 assert.equal(noticesFor(f),0,'no notice before the work is queued (or the notice was lost)');
 // a fresh invocation: the reconciliation finishes it; discovery creates nothing new (limits and cooldown hold)
 const t=psql('select now()');
 const second=await (await watcher(githubFor(f))).runOnce();
 const rec=reconciledOf(second,id);
 assert.equal(rec?.state,left.status==='queued'?'already_started':'initiative_queued',JSON.stringify(second.results));
 assert.equal(pokemonResult(second),undefined,'no new discovery for this Director today');
 assert.equal(createdSince(t),0,'no duplicate');assert.equal(initiativesOf(f),1);
 const r1=row(id);
 assert.equal(r1.status,'queued');assert.equal(r1.engine,'v1');
 assert.equal(attestation(id).verified_by,'database_record');
 assert.deepEqual(r1.policy.contract,r0.policy.contract,'the contract is unchanged');
 assert.equal(noticesFor(f),1,'exactly one notice, now that the work is queued');
 // idempotent: a third run changes nothing and sends nothing
 const third=await (await watcher(githubFor(f))).runOnce();
 assert.equal(reconciledOf(third,id)?.state,'already_started');
 assert.equal(noticesFor(f),1);assert.equal(initiativesOf(f),1);assert.equal(row(id).status,'queued');
});

test('reconciliation respects the current switch, verifies exact identity and scope, and is bounded',async()=>{
 const crashAt=f=>githubFor(f,{on:u=>{if(u.includes('rpc/paperworld_v5_plan_task'))throw Error('process killed')}});
 // 1. paused at the fresh run: nothing advances; resumed once the owner turns initiatives back on
 const f=failure();await (await watcher(crashAt(f))).runOnce();
 const id=initiativeId(f);assert.equal(row(id).status,'draft');
 ctrl('initiatives_paused=true');
 assert.equal((await (await watcher(githubFor(f))).runOnce()).state,'paused');
 assert.equal(row(id).status,'draft');assert.equal(noticesFor(f),0);
 ctrl('initiatives_paused=false');
 assert.equal(reconciledOf(await (await watcher(githubFor(f))).runOnce(),id)?.state,'initiative_queued');
 // 2. a tampered interrupted row (goal, contract or spec changed; test-only trigger bypass) is never resumed
 for(const [label,set] of [['goal',"goal='Something else'"],
  ['contract',"policy=jsonb_set(policy,'{contract,protectedPaths}','[]')"],
  ['budget',"policy=jsonb_set(policy,'{maxSteps}','8')"],
  ['plan',"status='planned',engine='v1',spec=jsonb_build_object('projectId','pokemon','allowedPaths',jsonb_build_array('.'),'maxFiles',6)"]]){
  clearLimits();
  const g=failure();await (await watcher(crashAt(g))).runOnce();
  const gid=initiativeId(g);
  psql("set session_replication_role=replica;update public.paperworld_autonomous_missions_v5 set "+set+" where id='"+gid+"'");
  const before=row(gid);
  const out=await (await watcher(githubFor(g))).runOnce();
  assert.equal(reconciledOf(out,gid)?.state,'initiative_conflict',label+' '+JSON.stringify(out.results));
  assert.deepEqual(row(gid),before,label+': untouched');assert.equal(noticesFor(g),0);
 }
 // 3. GitHub no longer confirms the stored run (other commit), or cannot be read: untouched
 clearLimits();
 const h=failure();await (await watcher(crashAt(h))).runOnce();
 const hid=initiativeId(h);
 assert.equal(reconciledOf(await (await watcher(githubFor(h,{run:{head_sha:'f'.repeat(40)}}))).runOnce(),hid)?.state,'initiative_conflict');
 assert.equal(reconciledOf(await (await watcher(githubFor(h,{run:{conclusion:'success'}}))).runOnce(),hid)?.state,'initiative_conflict');
 assert.equal(row(hid).status,'draft');
 // 4. bounded: a row older than the reconciliation window is left for the owner (and the cooldown still holds)
 psql("set session_replication_role=replica;update public.paperworld_autonomous_missions_v5 set created_at=now()-interval '25 hours' where id='"+hid+"'");
 const old=await (await watcher(githubFor(h))).runOnce();
 assert.equal(reconciledOf(old,hid),undefined);assert.equal(row(hid).status,'draft');assert.equal(initiativesOf(h),1,'never re-created');
 // 5. a legacy initiative (no contract) is reported, never advanced
 clearLimits();
 const l=failure(),lid=initiativeId(l);
 psql("set session_replication_role=replica;insert into public.paperworld_autonomous_missions_v5(authority_era,authority_inserted_at,id,owner_id,thread_id,project_id,goal,status,policy) "+
  "values('legacy',clock_timestamp(),'"+lid+"','"+OWNER+"','"+MATT+"','pokemon','Legacy initiative','draft',"+
  "'{\"initiative\":true,\"initiativeKey\":\"ci:"+l.workflow+":"+l.sha+"\",\"initiativeWorkflow\":\""+l.workflow+"\"}')");
 assert.equal(reconciledOf(await (await watcher(githubFor(l))).runOnce(),lid)?.state,'reconcile_legacy');
 assert.equal(row(lid).status,'draft');
 // 6. the project now belongs to someone else (its latest engine-v1 mission): a self-consistent row of the earlier
 //    owner is never advanced on the new owner's authority
 clearLimits();
 const o=failure();await (await watcher(crashAt(o))).runOnce();
 const oid=initiativeId(o),other='22222222-2222-4222-8222-222222222222',newer='33333333-3333-4333-8333-333333333333';
 psql("set session_replication_role=replica;insert into public.paperworld_autonomous_missions_v5(authority_era,authority_inserted_at,id,owner_id,thread_id,project_id,goal,status,engine,policy,created_at) "+
  "values('legacy',clock_timestamp(),'"+newer+"','"+other+"','"+MATT+"','pokemon','Another owner','completed','v1','{}',now()+interval '1 minute')");
 const before=row(oid);
 assert.equal(reconciledOf(await (await watcher(githubFor(o))).runOnce(),oid)?.state,'initiative_conflict');
 assert.deepEqual(row(oid),before,'untouched');assert.equal(noticesFor(o),0);
 psql("set session_replication_role=replica;delete from public.paperworld_autonomous_missions_v5 where id='"+newer+"'");
});
