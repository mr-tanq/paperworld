'use strict';
// Shared Autonomy A1.8: the authority cut-over. Offline checks of the one execution-authority reader (contracts through
// authorize(), legacy rows only by their database era), the early refusal of new legacy descendants (automatic retry,
// owner redo), the private contracts of Studio and Wellbeing, the SQL source, and the WRITER REGISTRY: every path that
// inserts a mission is listed here, and a new, unregistered writer fails this test. The real PostgreSQL paths run in
// tests/sql/paperworld-a1-8-authority-cutover.sql and tests/integration/authority-cutover-postgres.cjs.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {makeAutonomousMissionApi}=require('../server/v5-autonomous-mission-api.cjs');

const ROOT=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(ROOT,f),'utf8');
const SQL=read('sql/paperworld_authority_cutover_v1.sql');
const ROLLBACK=read('sql/paperworld_authority_cutover_v1_rollback.sql');
const A16=read('sql/paperworld_routine_contracts_v1.sql');
const V2=read('sql/paperworld_execution_authority_v2.sql');
const PLAN=read('docs/SHARED_AUTONOMY_A1_PLAN.md');
const OWNER='11111111-1111-4111-8111-111111111111',MISSION='33333333-3333-4333-8333-333333333333',
 THREAD='22222222-2222-4222-8222-222222222222';
const KEY='ci:42:'+'a'.repeat(40),RUN='https://github.com/mr-tanq/pokemon-echoes/actions/runs/7';
const SPEC={projectId:'pokemon',directorId:'pokemon-director',repository:'mr-tanq/pokemon-echoes',title:'Fix the battle',
 summary:'Fix the battle.',acceptance:['a'],requiredTests:['godot_smoke'],allowedPaths:['scripts/'],maxFiles:3,noAutoMerge:true,noAutoDeploy:true};
const E=()=>import('../supabase/functions/paperworld-task-dispatch/execution-authority.mjs');
const C=()=>import('../supabase/functions/paperworld-task-dispatch/authority-contract.mjs');

async function contracts(){
 const {buildInitiativeContract,buildDraftContract,buildPrivateContract,toV1}=await C();
 const ci=buildInitiativeContract({directorId:'pokemon-director',owner:OWNER,mission:MISSION,initiativeKey:KEY,run:RUN});
 const owner=structuredClone(ci);owner.provenance={basis:'owner_message',ref:{requestId:MISSION}};owner.protectedPaths=['assets/'];
 return {ci,owner,authority:toV1(owner),draft:buildDraftContract({directorId:'pokemon-director',owner:OWNER,mission:MISSION}),
  private:buildPrivateContract({directorId:'wellbeing-director',owner:OWNER,mission:MISSION})};
}
const mission=(policy,over={})=>({id:MISSION,owner_id:OWNER,thread_id:THREAD,project_id:'pokemon',goal:'Fix the battle',status:'queued',
 engine:'v1',spec:SPEC,policy:{executionMode:'task_v1',maxAiCalls:1,...policy},...over});

test('A1.8 reader: a contract mission is authorized through authorize() for the exact capability of each boundary',async()=>{
 const {executionDecision,taskWritesAllowed,STEP_CAPABILITY}=await E();
 const k=await contracts();
 const owned=mission({authority:k.authority,contract:k.owner});
 for(const capability of Object.values(STEP_CAPABILITY))
  assert.deepEqual(executionDecision(owned,{capability}),{allowed:true,reason:'contract_grants',via:'contract'},capability);
 assert.equal(taskWritesAllowed(owned),true,'default: write_branch');
 // the contract decides, never the era: a contract row is read the same in either era (and without one)
 for(const era of ['legacy','contract',undefined])assert.equal(taskWritesAllowed({...owned,authority_era:era}),true,String(era));
 // a capability outside the contract or the registry is refused
 assert.equal(executionDecision(owned,{capability:'github.actions.rerun'}).reason,'capability_unavailable');
 assert.equal(executionDecision(owned,{capability:'deploy'}).reason,'capability_restricted');
 for(const capability of ['teleport','',undefined,null])assert.equal(executionDecision(owned,{capability}).allowed,capability===undefined,String(capability));
 const narrowed={...k.owner,capabilities:['plan','read_repo','write_branch','draft_pr']};
 assert.equal(executionDecision(mission({authority:k.authority,contract:narrowed}),{capability:'run_tests'}).reason,'capability_not_in_contract');
 // the v1 view must be exactly the contract's (dual-write), and every binding holds
 const refused={
  'v1 view missing':mission({contract:k.owner}),
  'v1 view widened':mission({authority:{...k.authority,protectedPaths:[]},contract:k.owner}),
  'other owner':mission({authority:k.authority,contract:k.owner},{owner_id:'44444444-4444-4444-8444-444444444444'}),
  'other project':mission({authority:k.authority,contract:k.owner},{project_id:'listening'}),
  'protected path in scope':mission({authority:k.authority,contract:k.owner},{spec:{...SPEC,allowedPaths:['scripts/','assets/']}}),
  'more files than the contract':mission({authority:k.authority,contract:k.owner},{spec:{...SPEC,maxFiles:7}}),
  'read-only mode':mission({authority:k.authority,contract:k.owner,executionMode:'read_only'}),
  'simulation':mission({authority:k.authority,contract:k.owner,executionMode:'simulation'}),
  'finding source':mission({authority:k.authority,contract:k.owner,source:'luna_finding'}),
  'owner draft (never executable)':mission({contract:k.draft}),
  'private (Studio, Wellbeing)':mission({contract:k.private},{project_id:'wellbeing'}),
  'null contract':mission({contract:null}),
  'string contract':mission({contract:'{"writes":true}'}),
  'tampered contract':mission({authority:k.authority,contract:{...k.owner,boundaries:{...k.owner.boundaries,deploy:'always'}}})
 };
 for(const [label,m] of Object.entries(refused))assert.equal(taskWritesAllowed(m),false,label);
 // a CI initiative: bound to its run; an inherited retry or redo may drop the keys (the database checked the
 // inheritance) but never name another run
 const ci=mission({initiative:true,initiativeKey:KEY,initiativeWorkflow:'42',initiativeRun:RUN,contract:k.ci});
 assert.equal(taskWritesAllowed(ci),true);
 assert.equal(taskWritesAllowed(mission({initiativeKey:KEY,initiativeRun:RUN+'9',contract:k.ci})),false,'other run');
 assert.equal(taskWritesAllowed(mission({redoOf:'55555555-5555-4555-8555-555555555555',contract:k.ci})),true,'inherited redo');
 assert.equal(taskWritesAllowed(mission({contract:k.ci})),false,'neither its run nor a parent');
 // the contract's own protected paths bind a CI initiative too (it has no v1 view)
 assert.equal(executionDecision({...ci,spec:{...SPEC,allowedPaths:['scripts/','.github/workflows/']}}).reason,'contract_protected_path');
 // only a routine mission may run as a review-only draft
 assert.equal(executionDecision(mission({authority:k.authority,contract:k.owner,executionMode:'draft_review_only'})).reason,'contract_mission_not_executable');
});

test('A1.8 reader: a mission without a contract is read with the A0 rules only when the database classified it as legacy',async()=>{
 const {executionDecision,taskWritesAllowed}=await E();
 const authority={v:1,mode:'code_change',writes:true,basis:'owner_message',protectedPaths:[]};
 const legacy=mission({authority});
 assert.deepEqual(executionDecision({...legacy,authority_era:'legacy'}),{allowed:true,reason:'legacy_a0',via:'legacy'});
 for(const era of [undefined,null,'contract','LEGACY','',true])
  assert.deepEqual(executionDecision({...legacy,authority_era:era}),{allowed:false,reason:'contract_required',via:null},String(era));
 // the A0 refusals still win on legacy rows
 assert.equal(taskWritesAllowed({...mission({authority:{...authority,writes:false,mode:'read_only'}}),authority_era:'legacy'}),false);
 assert.equal(taskWritesAllowed({...mission({authority,source:'luna_finding'}),authority_era:'legacy'}),false);
 assert.equal(executionDecision({...legacy,authority_era:'legacy'},{capability:'merge'}).reason,'capability_unknown');
 for(const bad of [null,undefined,'x',[]])assert.equal(taskWritesAllowed(bad),false);
});

test('A1.8 descendants: only the database\'s exact "inactive" answer allows a new legacy retry or redo',async()=>{
 const {legacyDescendantAllowed}=await E();
 assert.equal(legacyDescendantAllowed({active:false,cutoverAt:null}),true);
 for(const s of [{active:true,cutoverAt:'2026-12-06T10:00:00Z'},{active:false},{active:'false',cutoverAt:null},{active:false,cutoverAt:'x'},
  {active:false,cutoverAt:null,extra:1},{active:0,cutoverAt:null},{active:null,cutoverAt:null},{cutoverAt:null},null,undefined,true,false,[],'inactive'])
  assert.equal(legacyDescendantAllowed(s),false,JSON.stringify(s));
});

function dispatchFake({state,stateFails=false,paused=false}={}){
 const calls=[];
 const json=v=>({ok:true,status:200,json:async()=>v});
 const fetcher=async(url,o={})=>{
  const u=new URL(url),method=o.method||'GET';calls.push({path:u.pathname,method,query:u.search});
  if(u.pathname.endsWith('/rpc/paperworld_v5_authority_cutover_state'))
   return stateFails?{ok:false,status:404,json:async()=>({message:'function not found'})}:json(state);
  if(u.pathname.includes('/rpc/'))return json(true);
  if(u.pathname.endsWith('/paperworld_autonomous_controller_v5'))
   return json([{engine:'v1',dispatch_enabled:true,initiatives_paused:paused,routines_start_work:true}]);
  if(u.pathname.endsWith('/paperworld_autonomous_missions_v5')){
   if(method==='POST')return json([JSON.parse(o.body)]);
   return json([]);
  }
  return json([]);
 };
 return {fetcher,calls};
}
const dispatcher=async fetcher=>(await import('../supabase/functions/paperworld-task-dispatch/index.mjs'))
 .createTaskDispatcher({fetcher,environment:k=>({SUPABASE_SECRET_KEYS:JSON.stringify({default:'sb_secret_synthetic'})})[k]});

test('A1.8 automatic retry: a legacy parent is retried only while the cut-over is inactive; a contract parent never asks',async()=>{
 const authority={v:1,mode:'code_change',writes:true,basis:'owner_message',protectedPaths:[]};
 const legacy={...mission({authority}),status:'needs_you',authority_era:'legacy'};
 const posts=f=>f.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/paperworld_autonomous_missions_v5')).length;
 for(const [label,opts] of [['active',{state:{active:true,cutoverAt:'2026-12-06T10:00:00Z'}}],['unreadable',{stateFails:true}],
  ['unexpected shape',{state:[{active:false}]}]]){
  const f=dispatchFake(opts);
  const r=await (await dispatcher(f.fetcher)).queueRetry(legacy,'trusted_verification_failed');
  assert.deepEqual(r,{state:'not_retried',reason:'legacy_after_cutover'},label);
  assert.equal(posts(f),0,label+': nothing written');
 }
 const ok=dispatchFake({state:{active:false,cutoverAt:null}});
 assert.equal((await (await dispatcher(ok.fetcher)).queueRetry(legacy,'trusted_verification_failed')).state,'retry_queued');
 assert.equal(posts(ok),1);
 // a row without a contract and without the legacy era is never retried, whatever the switch says
 const noEra=dispatchFake({state:{active:false,cutoverAt:null}});
 assert.equal((await (await dispatcher(noEra.fetcher)).queueRetry({...legacy,authority_era:undefined},'trusted_verification_failed')).state,'not_retried');
 assert.equal(posts(noEra),0);
 // a contract parent: inherited verbatim; the switch is not needed (a contract retry is not a legacy row)
 const k=await contracts();
 const parent={...mission({initiative:true,initiativeKey:KEY,initiativeWorkflow:'42',initiativeRun:RUN,contract:k.ci}),status:'needs_you'};
 const c=dispatchFake({stateFails:true});
 const r=await (await dispatcher(c.fetcher)).queueRetry(parent,'trusted_verification_failed');
 assert.equal(r.state,'retry_queued',JSON.stringify(r));
 assert.ok(!c.calls.some(x=>x.path.endsWith('/rpc/paperworld_v5_authority_cutover_state')));
});

test('A1.8 owner redo: a legacy original is redone only while the cut-over is inactive; an existing redo row resumes',async()=>{
 const authority={v:1,mode:'code_change',writes:true,basis:'owner_message',protectedPaths:[]};
 const orig={...mission({authority}),status:'needs_you',last_error:'trusted_verification_failed',authority_era:'legacy'};
 const make=({state,stateFails=false,prior=null}={})=>{
  const calls=[];
  const fetcher=async(url,o={})=>{const m=o.method||'GET';calls.push([m,url]);
   const json=b=>({ok:true,status:200,json:async()=>b});
   if(url.includes('/rpc/paperworld_v5_authority_cutover_state'))return stateFails?{ok:false,status:500,json:async()=>({})}:json(state);
   if(url.includes('/rpc/'))return json(true);
   if(url.includes('paperworld_autonomous_missions_v5')){
    if(m==='POST')return json([JSON.parse(o.body)]);
    const id=new URL(url).searchParams.get('id');
    return json(id==='eq.'+MISSION?[orig]:prior?[prior]:[]);
   }
   return json([]);};
  const api=makeAutonomousMissionApi({fetcher,secret:'sb_secret_'+'x'.repeat(30),
   guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true}});
  return {calls,call:()=>api.handle({headers:{origin:'https://mr-tanq.github.io',authorization:'Bearer '+'t'.repeat(20)},
   action:'redo',body:JSON.stringify({threadId:THREAD,missionId:MISSION})})};
 };
 for(const opts of [{state:{active:true,cutoverAt:'2026-12-06T10:00:00Z'}},{stateFails:true},{state:null}]){
  const f=make(opts);const r=await f.call();
  assert.deepEqual([r.status,r.body.error],[409,'legacy_redo_after_cutover'],JSON.stringify(opts));
  assert.ok(!f.calls.some(([m,u])=>m==='POST'&&u.endsWith('/paperworld_autonomous_missions_v5')),'nothing written');
 }
 const ok=make({state:{active:false,cutoverAt:null}});
 assert.equal((await ok.call()).status,200);
 assert.ok(ok.calls.some(([m,u])=>m==='POST'&&u.endsWith('/paperworld_autonomous_missions_v5')));
});

test('A1.8 private contracts: Studio and Wellbeing drafts carry a non-executable contract, never an exemption',async()=>{
 const {buildPrivateContract,validateContract,authorize,isPrivateContract}=await C();
 for(const [director,project] of [['studio-director','studio'],['wellbeing-director','wellbeing']]){
  const c=buildPrivateContract({directorId:director,owner:OWNER,mission:MISSION});
  assert.deepEqual(c,{v:2,registry:2,director,project,repository:null,mode:'conversation',writes:false,capabilities:[],
   subject:{owner:OWNER,mission:MISSION},provenance:{basis:'owner_draft',ref:{missionId:MISSION}},protectedPaths:[],
   boundaries:{maxFiles:0,merge:'never',deploy:'never',additionalSpendUsd:0}});
  assert.equal(isPrivateContract(c),true);
  for(const cap of ['plan','write_branch','draft_lyrics','research_public'])assert.equal(authorize(c,cap).allowed,false,cap);
  const routine=buildPrivateContract({directorId:director,owner:OWNER,mission:MISSION,basis:'routine',
   ref:{routineId:'66666666-6666-4666-8666-666666666666',scheduledAt:'2026-12-01T02:15:00+00:00'}});
  assert.equal(validateContract(routine).valid,true);
 }
 const base=buildPrivateContract({directorId:'studio-director',owner:OWNER,mission:MISSION});
 for(const [label,over,reason] of [['writes',{writes:true},'private_contract_invalid'],['files',{boundaries:{...base.boundaries,maxFiles:1}},'private_contract_invalid'],
  ['capability',{capabilities:['draft_lyrics']},'private_contract_invalid'],['repository',{repository:'mr-tanq/concerts'},'director_without_project'],
  ['other project',{project:'wellbeing'},'director_without_project'],['owner basis',{provenance:{basis:'owner_message',ref:{requestId:MISSION}}},'provenance_invalid']])
  assert.equal(validateContract({...base,...over}).reason,reason,label);
 assert.throws(()=>buildPrivateContract({directorId:'pokemon-director',owner:OWNER,mission:MISSION}),/director_has_project/);
 assert.throws(()=>buildPrivateContract({directorId:'shop-director',owner:OWNER,mission:MISSION}),/director_without_project/);
 assert.throws(()=>buildPrivateContract({directorId:'studio-director',owner:OWNER,mission:MISSION,basis:'owner_message',ref:{requestId:MISSION}}),
  /provenance_invalid/);
});

// ---------------------------------------------------------------------------------------------------
// The WRITER REGISTRY. Every path that INSERTS into paperworld_autonomous_missions_v5, by file and count. The A1.8
// inventory (docs/SHARED_AUTONOMY_A1_PLAN.md) names each one. A new writer must be added here AND to the inventory,
// with its contract basis, before the cut-over may be activated.
const WRITERS=Object.freeze({
 // live JS writers (service role)
 'server/v5-matt-task-intake.cjs':2,                       // submit (owner_message/director_route), investigate (owner_message)
 'server/v5-autonomous-mission-api.cjs':2,                 // create (owner_draft, private), redo (inherited)
 'supabase/functions/paperworld-task-dispatch/index.mjs':1,// automatic retry (inherited)
 'supabase/functions/paperworld-watch/index.mjs':1,        // CI initiative (ci_initiative)
 // live SQL writers
 'sql/paperworld_authority_cutover_v1.sql':1,              // routine writer (routine; private routine for Studio/Wellbeing)
 'sql/paperworld_source_contracts_v1.sql':1,               // Luna finding task (luna_finding)
 // superseded definitions of the same SQL functions (replaced by the files above; never re-applied after them)
 'sql/paperworld_routine_contracts_v1.sql':1,
 'sql/paperworld_routine_loop_release_v1.sql':1,
 'sql/paperworld_phase5_routines_do_work.sql':1,
 'sql/paperworld_luna_finding_tasks_v1.sql':1
});
const WRITE=[
 /paperworld_autonomous_missions_v5['"`][^\n;]{0,60}?['"`]POST['"`]/g,
 /['"`]POST['"`]\s*,\s*['"`]paperworld_autonomous_missions_v5['"`]/g,
 /insert\s+into\s+(?:public\.)?["]?paperworld_autonomous_missions_v5\b/gi,
 /paperworld_autonomous_missions_v5['"`]\s*\)\s*\.\s*(?:insert|upsert)\s*\(/g,
 /copy\s+(?:public\.)?paperworld_autonomous_missions_v5\b/gi
];
function writers(){
 const found={};
 const walk=dir=>{for(const e of fs.readdirSync(path.join(ROOT,dir),{withFileTypes:true})){
  const rel=path.posix.join(dir,e.name);
  if(e.isDirectory()){if(!['node_modules','.git','vendor'].includes(e.name))walk(rel);continue}
  if(!/\.(c?js|mjs|ts|sql)$/.test(e.name)||/_rollback\.sql$/.test(e.name))continue;
  const s=fs.readFileSync(path.join(ROOT,rel),'utf8');
  const n=WRITE.reduce((sum,re)=>sum+[...s.matchAll(re)].length,0);
  if(n)found[rel]=n;
 }};
 for(const dir of ['server','supabase','js','scripts','sql','api','netlify','functions'])if(fs.existsSync(path.join(ROOT,dir)))walk(dir);
 return found;
}
test('A1.8 writer registry: every mission writer is registered and in the inventory; a new writer fails here',()=>{
 assert.deepEqual(writers(),{...WRITERS},'a mission writer was added, removed or changed: register it (with its contract) and update the A1.8 inventory');
 const inventory=PLAN.slice(PLAN.indexOf('#### A1.8 writer inventory'),PLAN.indexOf('### A1.9'));
 for(const file of Object.keys(WRITERS))assert.ok(inventory.includes(path.posix.basename(file)),'inventory names '+file);
 // the detector itself finds each write shape (so a renamed call cannot hide)
 const sample=["db('paperworld_autonomous_missions_v5','POST',row)","query('POST','paperworld_autonomous_missions_v5',row)",
  "insert into public.paperworld_autonomous_missions_v5(id)","INSERT INTO paperworld_autonomous_missions_v5 (id)",
  "from('paperworld_autonomous_missions_v5').insert(row)","query('paperworld_autonomous_missions_v5','POST',{"];
 for(const s of sample)assert.ok(WRITE.some(re=>{re.lastIndex=0;return re.test(s)}),s);
});

test('A1.8 SQL: installation is inert, activation is separate and owner-only, the guard is fail-closed and the rollback exact',()=>{
 const strip=s=>s.replace(/--.*$/gm,'');
 const s=strip(SQL).toLowerCase();
 assert.doesNotMatch(s,/pg_cron|cron\.schedule|net\.http|http_post/);
 assert.doesNotMatch(s,/grant[^;]*to[^;]*\b(anon|authenticated|public)\b/);
 assert.doesNotMatch(s,/paperworld_authority_cutover_activate_v1\(\)\s*;/,'installation never activates');
 assert.doesNotMatch(s,/update public\.paperworld_autonomous_missions_v5|delete from public\.paperworld_autonomous_missions_v5/,'never changes a mission');
 assert.match(s,/insert into public\.paperworld_authority_cutover_v1\(singleton\) values\(true\) on conflict \(singleton\) do nothing;/);
 for(const f of ['activate_v1()','deactivate_v1()','prerequisites_v1()'])
  assert.match(s,new RegExp('revoke all on function public\\.paperworld_authority_cutover_'+f.replace(/[()]/g,'\\$&')+' from public,anon,authenticated,service_role;'),f);
 assert.match(s,/revoke all on public\.paperworld_authority_cutover_v1 from public,anon,authenticated,service_role;/);
 assert.match(s,/grant execute on function public\.paperworld_v5_authority_cutover_state\(\) to service_role;/);
 // the guard: trusted time after the lock, era from the switch, a missing switch refuses
 const guard=SQL.slice(SQL.indexOf('function public.paperworld_authority_cutover_guard_v1()'),SQL.indexOf('drop trigger if exists paperworld_authority_cutover_v1'));
 const order=['for share','authority_cutover_unavailable','new.authority_inserted_at:=clock_timestamp()',"new.authority_era:=case when active is null then 'legacy' else 'contract' end",'authority_contract_required'];
 let at=0;for(const step of order){const i=guard.indexOf(step,at);assert.ok(i>at,step);at=i}
 assert.match(guard,/authority_cutover_immutable/);
 // the guard runs before every other mission trigger (name order)
 const triggers=['paperworld_authority_cutover_v1','paperworld_execution_authority_v1','paperworld_execution_authority_v2','paperworld_initiative_standing_v1',
  'paperworld_luna_block_read_only_task_v1','paperworld_luna_task_guard_missions_v1','paperworld_owner_confirmation_v1','paperworld_routine_standing_v1'];
 assert.deepEqual([...triggers].sort(),triggers);
 // the A1.8 routine writer is the A1.6 writer plus exactly the private-contract branch; the rollback restores A1.6
 const fn=t=>t.slice(t.indexOf('create or replace function public.paperworld_v1_stage_routine_draft'),t.indexOf('$function$;',t.indexOf('create or replace function public.paperworld_v1_stage_routine_draft'))+11);
 const before=fn(A16).split('\n'),after=fn(SQL).split('\n');
 assert.deepEqual(after.filter(l=>!before.includes(l)).map(l=>l.trim()),['else',
  '-- A1.8: a routine of a Director without an engine project (Studio, Wellbeing) is a reminder or a review draft. It',
  '-- carries a PRIVATE contract (never executable); after the cut-over a routine without a contract cannot be written.',
  "contract:=public.paperworld_v1_private_contract(r.owner_id,r.project_id,new_id,'routine',",
  "jsonb_build_object('routineId',r.id::text,'scheduledAt',to_jsonb(p_slot)#>>'{}'));"]);
 assert.deepEqual(before.filter(l=>!after.includes(l)),[]);
 assert.equal(fn(ROLLBACK),fn(A16),'the rollback restores the A1.6 writer byte for byte');
 assert.match(ROLLBACK,/alter column authority_era set default 'legacy'/);
 assert.doesNotMatch(strip(ROLLBACK),/drop column|alter table public\.paperworld_autonomous_missions_v5 drop/i,'the record of each row\'s era is kept');
 // the v2 guard: a private contract is never executable and never attested
 assert.match(V2,/if c->'repository'='null'::jsonb then\n  if public\.paperworld_contract_inert_status_v2\(new\.status\) and new\.engine is null and new\.spec is null then return new; end if;\n  raise exception 'execution_contract_denied'/);
 assert.match(V2,/raise exception 'execution_contract_unverified:not_executable'/);
});

test('A1.8 boundaries: every production reader uses the execution-authority reader and selects the era',()=>{
 const files=['supabase/functions/paperworld-task-dispatch/index.mjs','server/v5-autonomous-mission-api.cjs','server/v5-matt-task-intake.cjs','server/luna/execution.cjs'];
 for(const f of files){
  const s=read(f);
  assert.match(s,/execution-authority\.mjs/,f);
  assert.doesNotMatch(s.replace(/taskWritesAllowed:legacyTaskWritesAllowed/,''),/\{[^}]*\btaskWritesAllowed\b[^}]*\}\s*(?:=\s*require\(|from\s*)'[^']*luna-mode\.mjs'/,f+' must not read the A0 function directly');
 }
 const d=read('supabase/functions/paperworld-task-dispatch/index.mjs');
 assert.match(d,/select:'id,owner_id,thread_id,goal,project_id,status,engine,spec,policy,authority_era',id:'eq\.'\+id/,'readMission');
 assert.match(d,/select:'id,owner_id,thread_id,goal,project_id,status,spec,policy,last_error,authority_era'/,'sweep');
 assert.match(d,/taskWritesAllowed\(mission,\{capability:STEP_CAPABILITY\[step\.capability\]\}\)/,'per-step capability');
 assert.match(d,/if\(!legacyDescendantAllowed\(state\)\)return \{state:'not_retried',reason:'legacy_after_cutover'\};/);
 const api=read('server/v5-autonomous-mission-api.cjs');
 assert.match(api,/select:'id,owner_id,thread_id,project_id,goal,status,engine,spec,policy,last_error,authority_era'/,'redo');
 assert.match(api,/if\(!legacyDescendantAllowed\(await cutoverState\(\)\)\)return deny\(409,'legacy_redo_after_cutover'\);/);
 assert.match(read('server/v5-matt-task-intake.cjs'),/const scope='select=id,owner_id,thread_id,project_id,goal,status,spec,policy,report,authority_era';/);
});

test('A1.8 review: a retry of the owner\'s redo of a CI initiative is initiative work (contract provenance), held to the switch',async()=>{
 const k=await contracts();
 // the owner's redo of an initiative: the keys dropped, the ci_initiative contract kept, redoOf set
 const redo={...mission({contract:k.ci,redoOf:'55555555-5555-4555-8555-555555555555'}),status:'needs_you'};
 const posts=f=>f.calls.filter(c=>c.method==='POST'&&c.path.endsWith('/paperworld_autonomous_missions_v5')).length;
 const paused=dispatchFake({paused:true});
 assert.equal((await (await dispatcher(paused.fetcher)).queueRetry(redo,'trusted_verification_failed')).state,'not_retried');
 assert.equal(posts(paused),0);
 const on=dispatchFake({paused:false});
 assert.equal((await (await dispatcher(on.fetcher)).queueRetry(redo,'trusted_verification_failed')).state,'retry_queued');
 // SQL: the standing guard classifies by the contract provenance; only the owner's redo itself is exempt; the rollback
 // restores the A1.7 guard byte for byte
 const fn=(t,name)=>{const i=t.indexOf('create or replace function public.'+name+'()');return t.slice(i,t.indexOf('end $$;',i)+7)};
 const standing=fn(SQL,'paperworld_initiative_standing_v1');
 assert.match(standing,/p#>>'\{contract,provenance,basis\}'='ci_initiative'/);
 assert.match(standing,/p \? 'redoOf' and not p \? 'retryOf'/);
 assert.match(standing,/o\.policy->'contract'=p->'contract'/);
 assert.equal(fn(ROLLBACK,'paperworld_initiative_standing_v1'),fn(read('sql/paperworld_source_contracts_v1.sql'),'paperworld_initiative_standing_v1'));
});

test('A1.8 review: while active the guard re-checks structure and attestation and refuses work while any guard is not intact',()=>{
 const guard=SQL.slice(SQL.indexOf('create or replace function public.paperworld_authority_cutover_guard_v1()'),
  SQL.indexOf('drop trigger if exists paperworld_authority_cutover_v1'));
 for(const step of ['paperworld_authority_guards_intact_v1()','authority_guards_unavailable','paperworld_execution_contract_structure_v2(c,new.owner_id,new.project_id)',
  'authority_contract_invalid','paperworld_contract_attested_v2(new.id,','authority_contract_unverified','paperworld_contract_attested_v2(parent,'])
  assert.ok(guard.includes(step),step);
 const intact=SQL.slice(SQL.indexOf('create or replace function public.paperworld_authority_guards_intact_v1()'),
  SQL.indexOf('revoke all on function public.paperworld_authority_guards_intact_v1()'));
 for(const t of ['paperworld_authority_cutover_v1','paperworld_execution_authority_v1','paperworld_execution_authority_v2',
  'paperworld_execution_authority_v2_inherit','paperworld_initiative_standing_v1','paperworld_routine_standing_v1',
  'paperworld_luna_task_guard_missions_v1','paperworld_contract_attestation_immutable_v2'])assert.ok(intact.includes("'"+t+"'"),t);
 assert.match(intact,/tgfoid=to_regprocedure/,'each trigger runs exactly its guard');
 assert.match(intact,/paperworld_authority_guard_digests_v1/,'guard functions compared with their installed digests');
 assert.match(SQL,/insert into public\.paperworld_authority_guard_digests_v1\(fn,digest\)[\s\S]*\ncommit;\s*$/,'digests recorded last');
 assert.match(V2,/authority_guards_unavailable:trigger:paperworld_authority_cutover_v1/,'the v2 guard checks the cut-over guard');
});
