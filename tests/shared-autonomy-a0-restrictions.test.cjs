'use strict';
// Shared Autonomy V1, A0 final review: systematic tests for owner restrictions.
// Covers multiple simultaneous restrictions, conjunctions and lists, unknown targets, exact paths and explicit write
// prohibitions, in English, Greek and Greeklish. Offline and synthetic: no AI, no network, no production state.
const test=require('node:test'),assert=require('node:assert/strict');
const X=require('../server/luna/execution.cjs');
const {requestRestrictions,ownerAuthority,lunaMode,protectSpec}=X;
// A1.8: contract-less rows are read with the A0 rules only when the database classified them as legacy.
const taskWritesAllowed=m=>X.taskWritesAllowed({...m,authority_era:'legacy'});
const LUNA='listening-director',JOEY='pokemon-director';
const decide=message=>{const a=ownerAuthority(message,{directorId:LUNA});const r=requestRestrictions(message);
 return {mode:a.mode,writes:a.writes,paths:[...a.protectedPaths],unresolved:[...r.unresolved],noMerge:a.noMerge===true}};
const FIX={en:'Fix the Archive tab without touching ',el:'Φτιάξε την καρτέλα Archive χωρίς να πειράξεις ',gl:'Ftiaxe to Archive tab xoris na peirakseis '};
const AREA={
 en:{'scripts/':'scripts','tests/':'tests','css/':'the CSS','.github/':'the CI configuration','server/':'the server'},
 el:{'scripts/':'τα scripts','tests/':'τα τεστ','css/':'το CSS','.github/':'τις ρυθμίσεις του CI','server/':'τον server'},
 gl:{'scripts/':'ta scripts','tests/':'ta tests','css/':'to CSS','.github/':'to CI','server/':'ton server'}
};
const AND={en:' and ',el:' και ',gl:' kai '},OR={en:' or ',el:' ή ',gl:' i '};
const list=(lang,items,last=AND[lang])=>items.length<3?items.join(last):items.slice(0,-1).join(', ')+last+items.at(-1);
function* subsets(keys,size){
 if(size===0){yield [];return}
 for(let i=0;i<=keys.length-size;i++)for(const rest of subsets(keys.slice(i+1),size-1))yield [keys[i],...rest];
}

test('every combination of 1-3 protected areas survives lists and conjunctions, in all three languages',()=>{
 const keys=Object.keys(AREA.en);
 let cases=0;
 for(const lang of ['en','el','gl'])for(let size=1;size<=3;size++)for(const combo of subsets(keys,size)){
  const joins=size===1?[AND[lang]]:lang==='gl'?[AND.gl]:[AND[lang],OR[lang]];
  for(const join of joins){
   const message=FIX[lang]+list(lang,combo.map(k=>AREA[lang][k]),join);
   const d=decide(message);
   assert.deepEqual(d,{mode:'code_change',writes:true,paths:[...combo].sort(),unresolved:[],noMerge:false},message);
   cases++;
  }
 }
 assert.ok(cases>=60,'systematic matrix: '+cases);
});
test('restrictions in separate clauses all apply; the next instruction is never swallowed into a restriction',()=>{
 for(const [message,paths] of [
  ['Fix the Archive tab without touching the tests, and do not modify the CSS',['css/','tests/']],
  ['Don\'t touch scripts and tests, just fix the bug',['scripts/','tests/']],
  ['Do not write to the tests or the server, and fix the archive tab',['server/','tests/']],
  ['Fix the Archive tab without touching the CI, the tests or the CSS, then update the summary',['.github/','css/','tests/']],
  ['Leave the scripts, the tests and the workflows unchanged and fix the Archive tab',['.github/','scripts/','tests/']],
  ['Μην πειράξεις τα τεστ και φτιάξε την καρτέλα Archive',['tests/']],
  ['Φτιάξε το Archive χωρίς να πειράξεις τα τεστ, και μην αλλάξεις το CSS',['css/','tests/']],
  ['Άφησε τα scripts και τα τεστ όπως είναι και φτιάξε το Archive',['scripts/','tests/']],
  ['Min peirakseis ta tests kai ftiaxe to Archive',['tests/']],
  ['Ftiaxe to Archive xoris na peirakseis ta tests, kai min allakseis to CSS',['css/','tests/']],
  ['Afise ta scripts kai ta tests opws einai kai ftiaxe to Archive',['scripts/','tests/']]
 ]){
  const d=decide(message);
  assert.equal(d.writes,true,message);assert.deepEqual(d.paths,paths,message);assert.deepEqual(d.unresolved,[],message);
 }
});
test('explicit write prohibitions on the whole repository are read-only in every language',()=>{
 for(const message of [
  'Fix the Archive tab, but do not write any files','Fix the Archive tab but don\'t write anything',
  'Fix the Archive tab with no writes','Fix the Archive tab without writing any code','Fix the Archive tab, but do not commit anything',
  'Fix the Archive tab, but do not delete or rename any files','Fix the Archive tab, never modify the repository',
  'Fix the Archive tab without touching the tests or the code',
  'Φτιάξε την καρτέλα Archive, αλλά μην γράψεις κανένα αρχείο','Φτιάξε το Archive χωρίς να γράψεις κώδικα',
  'Φτιάξε το Archive, αλλά μη σβήσεις τίποτα','Φτιάξε το Archive χωρίς καμία εγγραφή',
  'Ftiaxe to Archive alla min grapseis kanena arxeio','Ftiaxe to Archive xoris na grapseis kodika',
  'Ftiaxe to Archive alla min peirakseis tipota'
 ]){
  assert.equal(lunaMode(message),'read_only',message);
  for(const directorId of [LUNA,JOEY])assert.equal(ownerAuthority(message,{directorId,routed:true}).writes,false,message);
 }
 // a scoped write prohibition protects only its target and keeps the repair
 for(const [message,paths] of [['Fix the Archive tab but do not write to the tests',['tests/']],
  ['Φτιάξε το Archive αλλά μην γράψεις στα τεστ',['tests/']],['Ftiaxe to Archive alla min grapseis sta tests',['tests/']]])
  assert.deepEqual([decide(message).writes,decide(message).paths],[true,paths],message);
});
test('unknown or unsafe targets fail closed, alone or mixed with known areas, and are recorded',()=>{
 for(const [message,unresolved] of [
  ['Fix the Archive tab without touching the database schema',['database schema']],
  ['Fix the Archive tab without touching the README',['readme']],
  ['Fix the archive tab without touching the search',['search']],
  ['Fix the Archive tab without touching the tests and the migrations',['migrations']],
  ['Fix the Archive tab without touching ../secrets',['../secrets']],
  ['Fix the Archive tab without touching /etc/passwd',['/etc/passwd']],
  ['Φτιάξε το Archive χωρίς να πειράξεις το σχήμα της βάσης',['σχημα της βασης']],
  ['Φτιάξε το Archive χωρίς να πειράξεις τα τεστ και τις μεταφράσεις',['μεταφρασεις']],
  ['Ftiaxe to Archive xoris na peirakseis to schema tis vasis',['schema tis vasis']],
  ['Ftiaxe to Archive xoris na peirakseis ta tests kai tis metafraseis',['metafraseis']]
 ]){
  const d=decide(message);
  assert.equal(d.mode,'read_only',message);assert.equal(d.writes,false,message);
  assert.deepEqual(d.unresolved,unresolved,message);
 }
 // an unclear object ("it") cannot establish a scope either
 for(const message of ['Fix the archive tab without touching it','Φτιάξε το Archive χωρίς να το πειράξεις','Ftiaxe to Archive xoris na to peirakseis'])
  assert.equal(decide(message).writes,false,message);
});
test('exact file and directory paths are protected precisely, not as whole areas',()=>{
 for(const [message,paths] of [
  ['Fix the Archive tab without touching js/archive.js',['js/archive.js']],
  ['Fix the Archive tab without touching package.json',['package.json']],
  ['Fix the Archive tab without touching js/archive.js and the tests',['js/archive.js','tests/']],
  ['Fix the Archive tab, leave js/vendor/ and css/print.css unchanged',['css/print.css','js/vendor/']],
  ['Φτιάξε το Archive χωρίς να αλλάξεις το js/archive.js ή τα τεστ',['js/archive.js','tests/']],
  ['Ftiaxe to Archive xoris na peirakseis to js/Archive.js',['js/archive.js']]
 ])assert.deepEqual([decide(message).writes,decide(message).paths],[true,paths],message);
 // enforcement: a protected file inside a writable directory keeps the directory but is refused in the PR
 const authority=ownerAuthority('Fix the Archive tab without touching js/archive.js and the tests',{directorId:LUNA});
 const spec={title:'t',summary:'s',acceptance:['a'],requiredTests:['festival_revisit'],allowedPaths:['js/','scripts/','tests/'],maxFiles:3};
 const planned=protectSpec(spec,authority);
 assert.deepEqual(planned.allowedPaths,['js/','scripts/']);
 assert.match(planned.summary,/do not modify js\/archive\.js, tests\//);
 const mission=s=>({id:'33333333-3333-4333-8333-333333333333',project_id:'listening',goal:'x',spec:s,policy:{executionMode:'task_v1',authority}});
 assert.equal(taskWritesAllowed(mission(planned)),true);
 assert.equal(taskWritesAllowed(mission({...planned,allowedPaths:['js/archive.js']})),false,'the protected file itself is never writable');
 assert.equal(taskWritesAllowed(mission({...planned,allowedPaths:['tests/unit/']})),false,'nothing inside a protected directory');
});
test('the PR file check refuses protected files and directories, case-insensitively',async()=>{
 const {makeTaskGithub}=await import('../supabase/functions/paperworld-task-dispatch/github.mjs');
 const pr=files=>makeTaskGithub({token:'synthetic_github_token_0000000000000',
  fetcher:async()=>({ok:true,status:200,json:async()=>files.map(filename=>({filename,status:'modified'}))})});
 const protectedPaths=['js/archive.js','tests/'];
 await assert.rejects(pr(['js/Archive.js']).assertScopedChanges('listening',5,['js/'],5,protectedPaths),/file_policy_denied/);
 await assert.rejects(pr(['js/list.js','tests/a.test.js']).assertScopedChanges('listening',5,['js/','tests/'],5,protectedPaths),/file_policy_denied/);
 assert.deepEqual(await pr(['js/list.js']).assertScopedChanges('listening',5,['js/'],5,protectedPaths),['js/list.js']);
 assert.deepEqual(await pr(['js/archive.js']).assertScopedChanges('listening',5,['js/'],5),['js/archive.js'],'no restriction: unchanged');
});
test('authorized work keeps its autonomy: product requirements, minimal-change wording and engine guarantees',()=>{
 for(const message of [
  'Fix the Archive tab without changing the layout','Fix the Archive tab without changing anything else',
  'Fix the Archive tab without touching any other files','Fix the Archive tab without changing how the search works',
  'Fix the archive tab and don\'t push to main','Fix the Archive tab but do not deploy it',
  'Φτιάξε το Archive χωρίς να αλλάξεις την εμφάνιση','Φτιάξε το Archive χωρίς να αλλάξεις τίποτα άλλο',
  'Φτιάξε το Archive χωρίς να αλλάξεις τη συμπεριφορά της αναζήτησης',
  'Ftiaxe to Archive xoris na allakseis tin emfanisi','Ftiaxe to Archive xoris na allakseis tipota allo',
  'Can you get the Archive tab working again?','Μπορείς να κάνεις την καρτέλα Archive να δουλεύει ξανά;'
 ]){
  const d=decide(message);
  assert.deepEqual([d.writes,d.paths,d.unresolved],[true,[],[]],message);
 }
});
test('"do not merge" is stored and outranks the auto-merge switch, without removing write authority',()=>{
 for(const message of ['Fix the Archive tab but don\'t merge it','Φτιάξε το Archive αλλά μην το κάνεις merge',
  'Ftiaxe to Archive alla min to kaneis merge','Fix the Archive tab with no auto-merge']){
  const d=decide(message);
  assert.deepEqual([d.writes,d.noMerge],[true,true],message);
 }
 assert.equal(decide('Fix the Archive tab').noMerge,false);
 const src=require('node:fs').readFileSync('supabase/functions/paperworld-task-dispatch/index.mjs','utf8');
 // A1.7: one reader (ownerScope) of the owner authority, or of a trusted source's v2 contract when there is none
 assert.match(src,/settings\.autoMerge===true&&ownerScope\(mission\)\.noMerge!==true/);
 assert.match(src,/assertScopedChanges\(project,prNumber,spec\.allowedPaths,spec\.maxFiles,ownerScope\(mission\)\.protectedPaths\)/);
 assert.match(src,/if\(p\.authority&&typeof p\.authority==='object'\)\s*return \{protectedPaths:Array\.isArray\(p\.authority\.protectedPaths\)\?p\.authority\.protectedPaths:\[\],noMerge:p\.authority\.noMerge===true\};/);
});

// Final targeted review (bd25bcc): directory protection without a trailing slash, and the reserved
// regression-test acceptance slot for maintenance fixes.
test('a protected path covers its descendants with or without a trailing slash, at every enforcement point',async()=>{
 const {pathCovers}=await import('../supabase/functions/paperworld-task-dispatch/luna-mode.mjs');
 for(const p of ['js/vendor','js/vendor/','JS/Vendor']){
  for(const covered of ['js/vendor','js/vendor/','js/vendor/lib.js','js/vendor/a/b.js','JS/Vendor/Lib.js'])
   assert.equal(pathCovers(p,covered),true,p+' covers '+covered);
  for(const sibling of ['js/vendor.js','js/vendorx/a.js','js/','js','js/app.js'])
   assert.equal(pathCovers(p,sibling),false,p+' does not cover '+sibling);
 }
 // intake: the owner names the directory without a slash, in all three languages
 for(const message of ['Fix the Archive tab without touching js/vendor','Φτιάξε το Archive χωρίς να πειράξεις το js/vendor',
  'Ftiaxe to Archive xoris na peirakseis to js/vendor']){
  const authority=ownerAuthority(message,{directorId:LUNA});
  assert.deepEqual([authority.writes,[...authority.protectedPaths]],[true,['js/vendor']],message);
  const spec={title:'t',summary:'s',acceptance:['a'],requiredTests:['festival_revisit'],
   allowedPaths:['js/vendor/','js/vendor/lib.js','js/vendor.js','js/app.js'],maxFiles:3};
  const planned=protectSpec(spec,authority);
  assert.deepEqual(planned.allowedPaths,['js/vendor.js','js/app.js'],'descendants leave the scope, siblings stay');
  const mission=s=>({id:'33333333-3333-4333-8333-333333333333',project_id:'listening',goal:'x',spec:s,policy:{executionMode:'task_v1',authority}});
  assert.equal(taskWritesAllowed(mission(planned)),true);
  for(const inside of ['js/vendor/','js/vendor/lib.js','js/vendor'])
   assert.equal(taskWritesAllowed(mission({...planned,allowedPaths:[inside]})),false,inside);
 }
 // a directory protected WITH a slash also covers a scope entry written without one
 const slash=ownerAuthority('Fix the Archive tab, leave js/vendor/ unchanged',{directorId:LUNA});
 assert.throws(()=>protectSpec({title:'t',summary:'s',acceptance:['a'],requiredTests:['festival_revisit'],
  allowedPaths:['js/vendor'],maxFiles:1},slash),/task_scope_protected/);
 // pull request: files beneath a slash-less protected directory are refused
 const {makeTaskGithub}=await import('../supabase/functions/paperworld-task-dispatch/github.mjs');
 const pr=files=>makeTaskGithub({token:'synthetic_github_token_0000000000000',
  fetcher:async()=>({ok:true,status:200,json:async()=>files.map(filename=>({filename,status:'modified'}))})});
 await assert.rejects(pr(['js/vendor/lib.js']).assertScopedChanges('listening',5,['js/'],5,['js/vendor']),/file_policy_denied/);
 await assert.rejects(pr(['JS/Vendor/a/b.js']).assertScopedChanges('listening',5,['js/'],5,['js/vendor']),/file_policy_denied/);
 assert.deepEqual(await pr(['js/vendor.js']).assertScopedChanges('listening',5,['js/'],5,['js/vendor']),['js/vendor.js']);
});
test('a maintenance fix always keeps the regression-test criterion without dropping owner criteria',()=>{
 const {REGRESSION_CRITERION:R}=X;
 const authority=ownerAuthority('Luna, check the Archive tab and fix what is broken',{directorId:LUNA});
 const finding={problem:'The Archive tab shows an empty list after a reload when the cache is stale'};
 const plan=acceptance=>protectSpec({title:'t',summary:'s',acceptance,requiredTests:['festival_revisit'],
  allowedPaths:['js/'],maxFiles:3},authority,finding).acceptance;
 const words=list=>list.join(' ');
 // fewer than five: appended
 assert.deepEqual([...plan(['A shows items','B keeps order'])],['A shows items','B keeps order',R]);
 // exactly five: still present, every owner criterion kept, never more than five
 const five=['List shows after reload','Order is newest first','Empty state only when empty','No console errors','Works offline'];
 const got=[...plan(five)];
 assert.equal(got.length,5);assert.equal(got.at(-1),R);
 for(const c of five)assert.ok(words(got).includes(c),c);
 assert.ok(got.every(c=>c.length<=240)&&new Set(got).size===got.length);
 // the planner already wrote it: no duplicate, nothing folded needlessly
 assert.deepEqual([...plan(['a1','a2',R,'a4','a5'])],['a1','a2','a4','a5',R]);
 // five long criteria that cannot be folded within 240 characters: refused, never silently dropped
 assert.throws(()=>plan(five.map(c=>c.padEnd(200,'.'))),/task_acceptance_full/);
 // no finding: owner criteria unchanged
 assert.deepEqual([...protectSpec({title:'t',summary:'s',acceptance:five,requiredTests:['festival_revisit'],
  allowedPaths:['js/'],maxFiles:3},authority).acceptance],five);
 // the planner prompt reserves the slot
 assert.match(X.maintenancePlanPrompt(null),/at most 4 acceptance criteria/);
});
