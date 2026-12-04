'use strict';
// Shared Autonomy A1.3 against REAL PostgreSQL: the JS Authority Contract (authority-contract.mjs) and the SQL guard
// (sql/paperworld_execution_authority_v2.sql) must agree.
//  1. Every contract the JS builder produces from an A0 decision (EN/EL/Greeklish, Luna and Joey, routed or not) is
//     stored by the guard as service_role, beside its exact v1 view (dual-write), and its inheritContract() retry too.
//  2. Every contract the JS validator refuses is refused by the SQL validator too (the SQL guard is never wider).
//  3. Capability widening that the JS validator alone would accept (a subset or superset of the computed grant) is
//     refused by SQL, because SQL recomputes the exact grant from the registry.
// Synthetic ids and text only; no AI call, no Supabase, no network.
// Run: PGDATABASE=<db with tests/sql/paperworld-execution-authority-v2.sql applied> node --test tests/integration/authority-contract-postgres.cjs
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto');
const {execFileSync}=require('node:child_process');
const C=require('../../supabase/functions/paperworld-task-dispatch/authority-contract.mjs');
const {ownerAuthority}=require('../../supabase/functions/paperworld-task-dispatch/luna-mode.mjs');
const {readIntent}=require('../../supabase/functions/paperworld-task-dispatch/intent.mjs');
const OWNER='11111111-1111-4111-8111-111111111111',THREAD='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const LUNA='listening-director',JOEY='pokemon-director';
const MESSAGES=[
 'Fix the Archive tab','Fix the Archive tab without touching the CI configuration',
 'Fix the Archive tab without touching scripts and do not touch tests','Fix the Archive tab but do not merge it',
 'Fix the Archive tab without changing js/archive.js or package.json','Fix the bug, leave the server alone',
 'Φτιάξε την καρτέλα Archive χωρίς να πειράξεις τα τεστ','Διόρθωσε το Archive και μην κάνεις merge',
 'Ftiaxe to Archive tab xoris na peirakseis ta scripts','Investigate why the battle scene freezes and fix it',
 'TicketSwap is broken, can you check it?','Το TicketSwap δεν δουλεύει, μπορείς να το ελέγξεις;',
 'Fix the Archive tab, but leave the repository exactly as it is','Investigate the Archive tab, read only',
 'Do not fix anything, just report','Run Data Health and the App Inspector',
 'Examine Listening Mirror using Data Health. Do not make changes to the code.',
 'Thelw na exetaseis to Listening Mirror xrisimopoiontas to Data Health kai to App Inspector. Min kaneis allages ston kodika.',
 'What do you think about the new festival page?','Make the boss fight a little harder','How do I use Data Health?'
];

function psql(sql,role='service_role'){
 return execFileSync('psql',['--no-psqlrc','-X','-q','-At','-v','ON_ERROR_STOP=1','-c',(role?'set role '+role+';':'')+sql],
  {encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim().split('\n').pop();
}
const lit=v=>{const tag='$J'+crypto.randomBytes(4).toString('hex')+'$';return tag+JSON.stringify(v)+tag+'::jsonb'};
const errorOf=e=>/ERROR:\s+(\S+)/.exec(String(e.stderr))?.[1]||String(e.stderr);
function run(sql){try{return {value:psql(sql)}}catch(e){return {error:errorOf(e)}}}
function insert(id,project,policy,status='draft'){
 return run('insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy) values('+
  "'"+id+"','"+OWNER+"','"+THREAD+"','"+project+"','Synthetic goal','"+status+"',"+lit(policy)+')').error||null;
}
const setStatus=(id,status)=>run("update public.paperworld_autonomous_missions_v5 set status='"+status+"' where id='"+id+"'").error||null;
const attest=(id,owner=OWNER)=>run("select public.paperworld_execution_contract_attest_v2('"+id+"','"+owner+"')");
const sqlReason=(c,project)=>psql('select coalesce(public.paperworld_execution_contract_structure_v2('+lit(c)+",'"+OWNER+"','"+project+"'),'valid')");
function build(message,directorId,routed){
 const id=crypto.randomUUID();
 const decision=ownerAuthority(message,{directorId,routed});
 const pair=C.dualWrite(decision,{directorId,provenance:{basis:decision.basis,ref:{requestId:id}},subject:{owner:OWNER,mission:id},
  intent:readIntent(message,{directorId,requestId:id})});
 return {id,decision,...pair};
}
const plain=v=>JSON.parse(JSON.stringify(v));

test('every JS dual-write is stored by the SQL guard, and its inherited retry and redo too',()=>{
 let n=0;
 for(const message of MESSAGES)for(const [directorId,routed] of [[LUNA,false],[JOEY,false],[JOEY,true]]){
  const {id,authority,contract}=build(message,directorId,routed);
  assert.equal(sqlReason(contract,contract.project),'valid',message);
  assert.equal(insert(id,contract.project,{authority:plain(authority),contract:plain(contract)}),null,message);
  const retry=C.inheritContract(contract);
  assert.equal(insert(crypto.randomUUID(),contract.project,{authority:plain(authority),contract:plain(retry),retryOf:id,retryDepth:1}),null);
  assert.equal(insert(crypto.randomUUID(),contract.project,{authority:plain(authority),contract:plain(retry),redoOf:id}),null);
  // a retry that rebuilds the contract under its own id is refused: inheritance is exact
  const rebuilt={...plain(contract),subject:{owner:OWNER,mission:crypto.randomUUID()}};
  assert.equal(insert(crypto.randomUUID(),contract.project,{authority:plain(authority),contract:rebuilt,retryOf:id}),
   'execution_contract_inheritance',message);
  n++;
 }
 assert.equal(n,MESSAGES.length*3);
});

test('a contract the JS validator refuses is refused by SQL too; SQL is never wider',()=>{
 const {contract}=build('Fix the Archive tab',LUNA,false);
 const {contract:ro}=build('Run Data Health and the App Inspector',LUNA,false);
 const base=plain(contract),rbase=plain(ro);
 const mutations=[
  c=>({...c,v:1}),c=>({...c,v:'2'}),c=>({...c,registry:1}),c=>({...c,autoMerge:true}),c=>{delete c.boundaries;return c},
  c=>({...c,director:'matt'}),c=>({...c,director:'studio-director'}),c=>({...c,director:JOEY}),c=>({...c,project:'pokemon'}),
  c=>({...c,repository:'mr-tanq/paperworld'}),c=>({...c,mode:'deploy'}),c=>({...c,writes:'true'}),c=>({...c,mode:'read_only'}),
  c=>({...c,subject:{owner:OWNER}}),c=>({...c,subject:{owner:OWNER,mission:'latest'}}),
  c=>({...c,provenance:{basis:'model',ref:c.provenance.ref}}),c=>({...c,provenance:{basis:'owner_message',ref:{requestId:'yes'}}}),
  c=>({...c,provenance:{basis:'luna_finding',ref:{findingId:crypto.randomUUID()}}}),
  c=>({...c,provenance:{basis:'owner_draft',ref:{missionId:crypto.randomUUID()}}}),
  c=>({...c,provenance:{basis:'director_route',ref:c.provenance.ref}}),
  c=>({...c,provenance:{basis:'routine',ref:{routineId:crypto.randomUUID(),scheduledAt:'tomorrow'}}}),
  c=>({...c,provenance:{basis:'ci_initiative',ref:{initiativeKey:'ci:1:'+'a'.repeat(40),run:'https://github.com/mr-tanq/pokemon-echoes/actions/runs/1'}}}),
  c=>({...c,capabilities:[...c.capabilities,'merge']}),c=>({...c,capabilities:[...c.capabilities,'deploy']}),
  c=>({...c,capabilities:[...c.capabilities,'github.actions.read_logs']}),c=>({...c,capabilities:[...c.capabilities,'github.actions.rerun']}),
  c=>({...c,capabilities:[...c.capabilities,'draft_lyrics']}),c=>({...c,capabilities:[...c.capabilities,'nope']}),
  c=>({...c,capabilities:[...c.capabilities,c.capabilities[0]]}),c=>({...c,capabilities:['plan','read_repo']}),
  c=>({...c,protectedPaths:['../secrets']}),c=>({...c,protectedPaths:['/etc']}),
  c=>({...c,boundaries:{...c.boundaries,merge:'auto'}}),c=>({...c,boundaries:{...c.boundaries,deploy:'after_merge'}}),
  c=>({...c,boundaries:{...c.boundaries,additionalSpendUsd:1}}),c=>({...c,boundaries:{...c.boundaries,maxFiles:11}}),
  c=>({...c,boundaries:{...c.boundaries,maxFiles:0}}),c=>({...c,boundaries:{...c.boundaries,secrets:'read'}}),
  c=>({...c,finding:{problem:'x',diagnosis:'verified'}})
 ];
 const roMutations=[
  c=>({...c,capabilities:['read_repo','write_branch']}),c=>({...c,capabilities:['read_repo','run_tests']}),
  c=>({...c,capabilities:c.capabilities.filter(x=>!x.endsWith('.read_report'))}),
  c=>({...c,provenance:{basis:'luna_finding',ref:{findingId:crypto.randomUUID()}}}),c=>({...c,mode:'maintenance'}),
  c=>({...c,writes:true})
 ];
 let refused=0;
 for(const [b,list] of [[base,mutations],[rbase,roMutations]])for(const m of list){
  const c=m(structuredClone(b));
  const js=C.validateContract(c);
  const sql=sqlReason(c,'listening');
  if(!js.valid){assert.notEqual(sql,'valid','SQL accepted a contract JS refuses ('+js.reason+'): '+JSON.stringify(c));refused++}
 }
 assert.ok(refused>=40,'mutations refused: '+refused);
});

test('widening the computed grant is refused by SQL even where the JS shape check alone would pass',()=>{
 const {contract}=build('Fix the Archive tab',LUNA,false);
 const {contract:ro}=build('Examine Listening Mirror using Data Health. Do not make changes to the code.',LUNA,false);
 const wider=[
  {...plain(contract),capabilities:['plan','read_repo','write_branch']},// narrower than the engine set
  {...plain(contract),capabilities:[...contract.capabilities,'diagnostics.data_health.read_report']},
  {...plain(ro),capabilities:['read_repo','github.actions.list_runs']},// planned evidence is a gap, never a grant
  {...plain(ro),capabilities:['read_repo','plan']}
 ];
 for(const c of wider){
  const sql=sqlReason(c,'listening');
  assert.notEqual(sql,'valid',JSON.stringify(c.capabilities));
 }
 // the read-only builder output itself is accepted, so evidence retrieval stays possible
 assert.equal(sqlReason(ro,'listening'),'valid');
});

test('read-only: SQL enforces the upper bound; which evidence a mission holds is the deterministic intent (documented)',()=>{
 // SQL cannot read the owner's message, so for read_only it bounds the grant to read_repo plus the Director's implemented
 // diagnostics (each trigger beside its retrieval, owner_message basis only). The exact choice inside that bound is
 // computed in JS from the deterministic intent (buildContract), never requested by a writer or a model.
 const {contract:ro}=build('Examine Listening Mirror using Data Health. Do not make changes to the code.',LUNA,false);
 const all=['read_repo','diagnostics.data_health.read_report','diagnostics.data_health.run',
  'diagnostics.app_inspection.read_report','diagnostics.app_inspection.run'];
 assert.equal(sqlReason({...plain(ro),capabilities:all},'listening'),'valid');
 assert.ok(ro.capabilities.length<all.length,'the builder grants less than the bound: '+ro.capabilities);
 // Joey has no diagnostics: his read-only bound is read_repo alone
 const {contract:joey}=build('Investigate the Archive tab, read only',JOEY,false);
 assert.deepEqual([...joey.capabilities],['read_repo']);
 assert.equal(sqlReason({...plain(joey),capabilities:['read_repo','diagnostics.data_health.read_report']},'pokemon'),
  'capability_not_registered_for_director');
});

test('authorization: a structurally valid JS contract runs only after the service role attests it',()=>{
 for(const [message,directorId] of [['Fix the Archive tab',LUNA],['Investigate the Archive tab, read only',LUNA],
  ['Make the boss fight a little harder',JOEY]]){
  const {id,authority,contract}=build(message,directorId,false);
  const policy={authority:plain(authority),contract:plain(contract)};
  assert.equal(insert(crypto.randomUUID(),contract.project,{...policy,contract:{...plain(contract),subject:{owner:OWNER,mission:id}}},'queued'),
   'execution_contract_mission',message);
  assert.equal(insert(id,contract.project,policy,'queued'),'execution_contract_unverified',message);
  assert.equal(insert(id,contract.project,policy),null,message);
  assert.equal(setStatus(id,'queued'),'execution_contract_unverified',message);
  assert.equal(attest(id,crypto.randomUUID()).error,'execution_contract_unverified:owner_mismatch',message);
  assert.equal(attest(id).value,'server_owner_session',message);
  assert.equal(setStatus(id,'queued'),null,message);
  // a retry carries the attestation by exact inheritance; a rebuilt contract does not
  const retry=crypto.randomUUID();
  assert.equal(insert(retry,contract.project,{...policy,retryOf:id,retryDepth:1},'queued'),null,message);
  assert.equal(psql("select verified_by||':'||parent_id from public.paperworld_contract_attestations_v2 where mission_id='"+retry+"'",null),
   'inherited:'+id);
  // lineage and provenance fields stay as written
  assert.equal(run("update public.paperworld_autonomous_missions_v5 set policy=policy-'retryOf' where id='"+retry+"'").error,
   'execution_contract_lineage_immutable');
 }
});

// A1.3.1: the shapes the real retry (dispatch queueRetry) and redo (v5-autonomous-mission-api) writers produce keep
// working under the bound attestation; the same writes with the parent's contract dropped, the goal replaced or the
// execution scope re-planned are refused.
test('A1.3.1: real retry and redo shapes inherit a bound attestation; dropping the contract or the goal is refused',()=>{
 const {id,authority,contract}=build('Fix the Archive tab',LUNA,false);
 const policy={authority:plain(authority),contract:plain(contract)};
 const q=s=>run(s).error||null;
 const ins=(mid,pol,goal='Synthetic goal')=>q('insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy) values('+
  "'"+mid+"','"+OWNER+"','"+THREAD+"','listening',"+(goal===null?'null':"'"+goal+"'")+",'draft',"+lit(pol)+')');
 const plan=(mid,spec)=>q("update public.paperworld_autonomous_missions_v5 set engine='v1',status='planned',spec="+lit(spec)+" where id='"+mid+"'");
 assert.equal(insert(id,'listening',policy),null);
 assert.equal(attest(id).value,'server_owner_session');
 assert.equal(psql("select goal_sha256 from public.paperworld_contract_attestations_v2 where mission_id='"+id+"'",null),
  crypto.createHash('sha256').update('Synthetic goal').digest('hex'),'the attestation binds the goal');
 assert.equal(q("update public.paperworld_autonomous_missions_v5 set goal='Something else' where id='"+id+"'"),'execution_contract_goal_immutable');
 // planning is the one place the execution scope is set; a protected path or a larger scope is refused in any status
 assert.equal(q("update public.paperworld_autonomous_missions_v5 set engine='v1',status='cancelled',spec="+
  lit({allowedPaths:['js/'],maxFiles:500})+" where id='"+id+"'"),'execution_contract_boundary');
 assert.equal(plan(id,{title:'Synthetic',summary:'Synthetic',allowedPaths:['js/'],maxFiles:3}),null);
 assert.equal(plan(id,{title:'Synthetic',summary:'Synthetic',allowedPaths:['js/','server/'],maxFiles:3}),'execution_contract_scope_immutable');
 // retry writer: {...mission.policy,retryOf,retryReason,retryDepth}, same goal and thread, then planned
 const retry=crypto.randomUUID();
 assert.equal(ins(retry,{...policy,retryOf:id,retryReason:'tests_failed',retryDepth:1}),null);
 assert.equal(plan(retry,{title:'Synthetic',summary:'Synthetic retry',allowedPaths:['js/'],maxFiles:3}),null);
 assert.equal(setStatus(retry,'queued'),null);
 // redo writer: policy minus retry and initiative fields, plus redoOf, goal: orig.goal
 const {retryOf,retryReason,retryDepth,...base}={...policy,retryOf:id,retryReason:'x',retryDepth:1};
 const redo=crypto.randomUUID();
 assert.equal(ins(redo,{...base,redoOf:retry},'Another goal'),'execution_contract_inheritance','redo with another goal');
 assert.equal(ins(redo,{authority:policy.authority,redoOf:retry}),'execution_contract_inheritance','redo that drops the contract');
 assert.equal(ins(redo,{...base,redoOf:retry}),null);
 assert.equal(plan(redo,{title:'Synthetic',summary:'Synthetic redo',allowedPaths:['js/'],maxFiles:2}),null);
 // finishing or cancelling with the scope unchanged always works
 assert.equal(setStatus(redo,'cancelled'),null);
});

test('the service role cannot widen the registry or forge an attestation (Supabase grants, BYPASSRLS)',()=>{
 assert.equal(run("insert into public.paperworld_director_capabilities_v1 values('pokemon-director','diagnostics.data_health.run')").error,
  'permission');
 assert.equal(run("update public.paperworld_capabilities_v1 set status='implemented' where id='github.actions.read_logs'").error,'permission');
 assert.equal(run("insert into public.paperworld_contract_attestations_v2(mission_id,owner_id,basis,contract,verified_by) "+
  "select id,owner_id,'owner_message',policy->'contract','server_owner_session' from public.paperworld_autonomous_missions_v5 limit 1").error,'permission');
});

test('CI initiative ids: SQL derives exactly the id the paperworld-watch writer derives',()=>{
 // paperworld-watch uuidFrom(): SHA-256, first 16 bytes, version 4 and variant bits set
 const uuidFrom=text=>{const b=crypto.createHash('sha256').update(text).digest().subarray(0,16);
  b[6]=(b[6]&0x0f)|0x40;b[8]=(b[8]&0x3f)|0x80;const h=b.toString('hex');
  return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20)};
 for(let i=0;i<40;i++){
  const project=i%2?'pokemon':'listening',key='ci:'+(1+i*7919)+':'+crypto.randomBytes(20).toString('hex');
  assert.equal(psql("select public.paperworld_initiative_mission_id_v2('"+project+"','"+key+"')"),uuidFrom('paperworld-initiative:'+project+':'+key));
 }
});

test('rollback is refused while contract missions are executable, and leaves the guard in place',()=>{
 assert.ok(Number(psql("select count(*) from public.paperworld_autonomous_missions_v5 where policy ? 'contract' "+
  "and not public.paperworld_contract_inert_status_v2(status)",null))>0,'executable contract missions exist');
 let stderr='';
 try{execFileSync('psql',['--no-psqlrc','-X','-q','-v','ON_ERROR_STOP=1','-f',
  require('node:path').join(__dirname,'..','..','sql','paperworld_execution_authority_v2_rollback.sql')],
  {encoding:'utf8',stdio:['ignore','pipe','pipe']})}catch(e){stderr=String(e.stderr)}
 assert.match(stderr,/execution_contract_rollback_blocked/);
 assert.equal(psql("select count(*) from pg_trigger where tgname='paperworld_execution_authority_v2'",null),'1');
 assert.equal(psql("select count(*) from pg_trigger where tgname='paperworld_execution_authority_v2_frozen'",null),'0');
});
