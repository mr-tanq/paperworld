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
function insert(id,project,policy){
 try{
  psql('insert into public.paperworld_autonomous_missions_v5(id,owner_id,thread_id,project_id,goal,status,policy) values('+
   "'"+id+"','"+OWNER+"','"+THREAD+"','"+project+"','Synthetic goal','draft',"+lit(policy)+')');
  return null;
 }catch(e){return /ERROR:\s+(\S+)/.exec(String(e.stderr))?.[1]||String(e.stderr)}
}
const sqlReason=(c,project)=>psql('select coalesce(public.paperworld_execution_contract_check_v2('+lit(c)+",'"+OWNER+"','"+project+"'),'valid')");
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
