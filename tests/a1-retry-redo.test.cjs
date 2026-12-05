'use strict';
// Shared Autonomy A1.5: retry and redo inherit the parent's authorization verbatim (offline). The shared helper
// (authority-contract.mjs inheritPolicy) carries policy.authority, policy.contract (through inheritContract) and
// policy.confirmation exactly, never rebuilds or widens them, and refuses a parent whose stored contract is invalid.
// The real writers against PostgreSQL: tests/integration/retry-redo-postgres.cjs.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const C=require('../supabase/functions/paperworld-task-dispatch/authority-contract.mjs');
const {ownerAuthority}=require('../supabase/functions/paperworld-task-dispatch/luna-mode.mjs');
const {readIntent}=require('../supabase/functions/paperworld-task-dispatch/intent.mjs');
const ROOT=path.join(__dirname,'..');
const LUNA='listening-director';
const RID='9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f',OWNER='1f2e3d4c-5b6a-4978-8695-a4b3c2d1e0f9',PARENT='4a6f3d2e-1b2c-4d5e-8f90-a1b2c3d4e5f6';
const MESSAGE='Fix the Archive tab without touching the tests';
function parentPolicy(){
 const decision=ownerAuthority(MESSAGE,{directorId:LUNA});
 const {authority,contract}=C.dualWrite(decision,{directorId:LUNA,provenance:{basis:decision.basis,ref:{requestId:RID}},
  subject:{owner:OWNER,mission:RID},intent:readIntent(MESSAGE,{directorId:LUNA,requestId:RID})});
 return JSON.parse(JSON.stringify({maxSteps:5,maxAiCalls:1,maxAttempts:2,permissions:[],additionalSpendUsd:0,noAutoMerge:true,
  noAutoDeploy:true,executionMode:'task_v1',authority,contract,confirmation:{proposalId:PARENT,sourceRequestId:RID,goalSha256:'a'.repeat(64)}}));
}

test('inheritPolicy: authority, contract and confirmation verbatim; budgets kept; lineage added; nothing rebuilt',()=>{
 const p=parentPolicy();
 assert.deepEqual(p.contract.protectedPaths,['tests/'],'a real dual-written contract with an owner restriction');
 const child=C.inheritPolicy(p,{lineage:{retryOf:PARENT,retryReason:'trusted_verification_failed',retryDepth:1}});
 assert.deepEqual(child,{...p,retryOf:PARENT,retryReason:'trusted_verification_failed',retryDepth:1});
 assert.ok(C.sameInheritance(p,child));assert.ok(C.sameContract(child.contract,p.contract));
 // copies, not references: changing the child never changes the parent
 child.contract.protectedPaths.push('x/');child.authority.protectedPaths.push('x/');
 assert.deepEqual(p.contract.protectedPaths,['tests/']);
 // redo: the parent's own lineage keys are dropped, the child's added
 const redo=C.inheritPolicy({...p,retryOf:PARENT,retryReason:'r',retryDepth:1},{drop:['retryOf','retryReason'],lineage:{redoOf:PARENT}});
 assert.deepEqual(redo,{...p,retryDepth:1,redoOf:PARENT});
 // undefined lineage values are not written (the stored row would lack them)
 assert.ok(!('initiativeKey' in C.inheritPolicy(p,{lineage:{initiativeKey:undefined,redoOf:PARENT}})));
});

test('inheritPolicy never widens: authorization keys cannot be dropped or overridden by lineage',()=>{
 const p=parentPolicy();
 for(const k of ['authority','contract','confirmation']){
  assert.throws(()=>C.inheritPolicy(p,{drop:[k]}),{message:'inheritance_widening'},'drop '+k);
  assert.throws(()=>C.inheritPolicy(p,{lineage:{[k]:null}}),{message:'inheritance_widening'},'override '+k);
 }
 assert.throws(()=>C.inheritPolicy([],{}),{message:'policy_invalid'});
 assert.throws(()=>C.inheritPolicy(p,{drop:'retryOf'}),{message:'inheritance_invalid'});
});

test('inheritPolicy refuses a parent whose stored contract is invalid, null or disagrees with its v1 decision',()=>{
 const p=parentPolicy();
 assert.throws(()=>C.inheritPolicy({...p,contract:{...p.contract,capabilities:'all'}}));
 assert.throws(()=>C.inheritPolicy({...p,contract:null}));
 assert.throws(()=>C.inheritPolicy({...p,contract:{...p.contract,writes:'yes'}}));
 assert.throws(()=>C.inheritPolicy({...p,authority:{...p.authority,protectedPaths:[]}}),{message:'inheritance_v1_mismatch'},'v1 wider than v2');
 const {authority,...noV1}=p;
 assert.throws(()=>C.inheritPolicy(noV1),{message:'inheritance_v1_mismatch'},'a contract without its v1 view');
});

test('v1 and legacy parents: the exact previous shape, and a contract is never added',()=>{
 const {contract,confirmation,...v1}=parentPolicy();
 const child=C.inheritPolicy(v1,{lineage:{retryOf:PARENT,retryReason:'merge_conflict',retryDepth:1}});
 assert.deepEqual(child,{...v1,retryOf:PARENT,retryReason:'merge_conflict',retryDepth:1});
 assert.ok(!('contract' in child)&&!('confirmation' in child));
 const legacy={maxSteps:5,maxAiCalls:0,maxAttempts:2,permissions:[],additionalSpendUsd:0,noAutoMerge:true,noAutoDeploy:true};
 assert.deepEqual(C.inheritPolicy(legacy,{lineage:{redoOf:PARENT}}),{...legacy,redoOf:PARENT});
 assert.deepEqual(C.inheritPolicy(null,{lineage:{redoOf:PARENT}}),{redoOf:PARENT});
 assert.ok(!('authority' in C.inheritPolicy(legacy,{})));
});

test('sameInheritance and sameMissionRow: exact, order-insensitive, and nothing else passes',()=>{
 const p=parentPolicy();
 assert.ok(C.sameInheritance(p,{...p,retryOf:PARENT}));
 const reordered=Object.fromEntries(Object.entries(p).reverse());
 assert.ok(C.sameInheritance(p,reordered));
 assert.ok(!C.sameInheritance(p,{...p,confirmation:undefined}));
 const {confirmation,...noConf}=p;
 assert.ok(!C.sameInheritance(p,noConf),'a dropped confirmation');assert.ok(!C.sameInheritance(noConf,p),'an added confirmation');
 assert.ok(!C.sameInheritance(p,{...p,contract:{...p.contract,protectedPaths:[]}}));
 const row={id:RID,owner_id:OWNER,thread_id:PARENT,project_id:'listening',goal:'g',policy:p};
 assert.ok(C.sameMissionRow({...row,status:'draft',policy:reordered},row));
 for(const [k,v] of [['owner_id',RID],['thread_id',RID],['project_id','pokemon'],['goal','h'],['policy',{...p,maxAiCalls:5}]])
  assert.ok(!C.sameMissionRow({...row,[k]:v},row),k);
 assert.ok(!C.sameMissionRow(null,row));
});

test('the retry and redo writers use the shared helper and keep their limits and safeguards',()=>{
 const d=fs.readFileSync(path.join(ROOT,'supabase/functions/paperworld-task-dispatch/index.mjs'),'utf8');
 const a=fs.readFileSync(path.join(ROOT,'server/v5-autonomous-mission-api.cjs'),'utf8');
 assert.match(d,/policy=inheritPolicy\(mission\.policy,\{lineage:\{retryOf:mission\.id,retryReason:reason,retryDepth:depth\+1\}\}\)/);
 assert.match(d,/if\(depth>=2\|\|!AUTO_RETRY\.includes\(reason\)\)/,'two retries per original');
 assert.match(d,/if\(!taskWritesAllowed\(mission\)\|\|mission\?\.policy\?\.source==='luna_finding'\)return \{state:'not_retried'\}/);
 assert.match(d,/sameMissionRow\(existing,row\)/);assert.match(d,/resumableMission\(existing,row,\{engine:'v1',spec\}\)/);assert.match(d,/resumableMission\(existing,row,\{engine:'v1',spec\}\)/);
 assert.match(a,/policy=inheritPolicy\(orig\.policy,\{drop:\['retryOf','retryReason','initiative','initiativeKey','initiativeWorkflow','initiativeRun'\]/);
 assert.match(a,/if\(!taskWritesAllowed\(orig\)\|\|orig\.policy\?\.source==='luna_finding'\)return deny\(409,'luna_task_not_executable'\)/);
 assert.match(a,/sameMissionRow\(prior,row\)/);assert.match(a,/resumableMission\(prior,row,\{engine:'v1',spec\}\)/);assert.match(a,/resumableMission\(prior,row,\{engine:'v1',spec\}\)/);
 const w=fs.readFileSync(path.join(ROOT,'supabase/functions/paperworld-watch/index.mjs'),'utf8');
 // A1.7: the CI watcher never reads the latest mission's policy; it writes its own (initiativePolicy)
 assert.doesNotMatch(w,/last\.policy|\.\.\.base/);
 assert.match(w,/policy:initiativePolicy\(\{key,workflow:String\(target\.workflow_id\),run:target\.html_url,contract\}\)/);
});

test('resumableMission: a draft without scope, or planned with exactly the expected engine and bounded spec; nothing else',()=>{
 const p=parentPolicy();
 const expected={id:RID,owner_id:OWNER,thread_id:PARENT,project_id:'listening',goal:'g',policy:p};
 const spec={projectId:'listening',title:'t',summary:'s',acceptance:['a'],requiredTests:['festival_revisit'],allowedPaths:['js/'],maxFiles:3};
 const ok=(row)=>C.resumableMission({...expected,...row},expected,{engine:'v1',spec});
 assert.ok(ok({status:'draft',engine:null,spec:null}));
 assert.ok(ok({status:'planned',engine:'v1',spec:Object.fromEntries(Object.entries(spec).reverse())}),'key order does not matter');
 for(const [label,row] of [['draft with engine',{status:'draft',engine:'v1',spec:null}],['draft with spec',{status:'draft',engine:null,spec}],
  ['planned, no engine',{status:'planned',engine:null,spec}],['planned, other engine',{status:'planned',engine:'v0',spec}],
  ['planned, no spec',{status:'planned',engine:'v1',spec:null}],['planned, wider paths',{status:'planned',engine:'v1',spec:{...spec,allowedPaths:['js/','.github/']}}],
  ['planned, more files',{status:'planned',engine:'v1',spec:{...spec,maxFiles:50}}],['planned, other summary',{status:'planned',engine:'v1',spec:{...spec,summary:'x'}}],
  ['planned, extra key',{status:'planned',engine:'v1',spec:{...spec,autoMerge:true}}],['queued',{status:'queued',engine:'v1',spec}],
  ['another row',{status:'draft',engine:null,spec:null,goal:'h'}]])assert.ok(!ok(row),label);
 assert.ok(!C.resumableMission({...expected,status:'draft',engine:null,spec:null},expected,{engine:'v1'}),'no expected spec: nothing resumes');
});
