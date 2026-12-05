'use strict';
// Shared Autonomy A1.3 — Database Authority Protection. Offline and deterministic: no database, no AI, no network.
// The PostgreSQL behaviour is tested in tests/sql/paperworld-execution-authority-v2.sql and
// tests/integration/authority-contract-postgres.cjs; this file checks what can be checked without a database:
// 1. Registry parity: the SQL seed is exactly the generator's output from the reviewed JS registry.
// 2. A0 is preserved: sql/paperworld_execution_authority_v1.sql is byte-identical; v2 is a separate trigger that fires
//    after it, and the A0 path rule is reused verbatim.
// 3. Path rule parity between the JS protectablePath() and the SQL rule.
// 4. Error names: every SQL refusal is a 'execution_contract_*' name or a validator reason the tests cover.
// 5. Inert: nothing writes policy.contract yet, the SQL adds no schedule, no API write grant, no row changes.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const ROOT=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(ROOT,f),'utf8');
const gen=require('../scripts/capability-registry-sql.cjs');
const R=require('../supabase/functions/paperworld-task-dispatch/capability-registry.mjs');
const {protectablePath,PROTECTABLE}=require('../supabase/functions/paperworld-task-dispatch/luna-mode.mjs');
const REGISTRY_SQL=read('sql/paperworld_capability_registry_v1.sql');
const V2_SQL=read('sql/paperworld_execution_authority_v2.sql');
const V1_SQL=read('sql/paperworld_execution_authority_v1.sql');
const ROLLBACK_SQL=read('sql/paperworld_execution_authority_v2_rollback.sql');
const PG_TEST=read('tests/integration/authority-contract-postgres.cjs');
const SQL_TEST=read('tests/sql/paperworld-execution-authority-v2.sql');
const strip=s=>s.replace(/--[^\n]*/g,'');

test('registry parity: the SQL seed is the generated output of the JS registry',()=>{
 const {text,a,b}=gen.current();
 assert.equal(text.slice(a,b),gen.generate(),'run node scripts/capability-registry-sql.cjs --write');
 assert.equal(text,REGISTRY_SQL);
 // every capability and Director, with its status, effect and grants, appears once
 for(const id of R.capabilities()){
  const c=R.capability(id);
  assert.ok(REGISTRY_SQL.includes(" ('"+id+"','"+c.status+"','"+c.effect+"',"),id);
 }
 for(const id of R.directors()){
  const d=R.director(id);
  for(const cap of d.capabilities)assert.equal(REGISTRY_SQL.split(" ('"+id+"','"+cap+"')").length-1,2,id+' '+cap);
 }
 assert.match(REGISTRY_SQL,new RegExp('values \\(true,'+R.REGISTRY_VERSION+'\\)'));
 // restricted capabilities are never registered for anyone
 for(const id of R.capabilities().filter(x=>R.capability(x).effect==='restricted'))
  assert.doesNotMatch(REGISTRY_SQL,new RegExp("\\('[a-z-]+-director','"+id.replace(/\./g,'\\.')+"'\\)"),id);
});

test('the generator is deterministic and keeps its markers',()=>{
 assert.equal(gen.generate(),gen.generate());
 assert.ok(gen.generate().startsWith(gen.BEGIN)&&gen.generate().endsWith(gen.END));
});

test('A0 is preserved: the v1 trigger file is byte-identical and v2 is a separate trigger that runs after it',()=>{
 assert.equal(crypto.createHash('sha256').update(V1_SQL).digest('hex'),
  '277c335d1826da2d99102a9392796b49bd7015ae001ea1b1ed0190caf9fff67a','A0 must not change in A1.3');
 assert.doesNotMatch(strip(V2_SQL),/paperworld_execution_authority_v1\b/,'v2 never replaces or drops the A0 trigger');
 // PostgreSQL fires BEFORE triggers of one event in name order: v1 < v2
 assert.ok('paperworld_execution_authority_v1'<'paperworld_execution_authority_v2');
 assert.match(V2_SQL,/create trigger paperworld_execution_authority_v2\s+before insert or update on public\.paperworld_autonomous_missions_v5/);
 // the guard never depends on the writer's grants: structure, guard, inheritance and attestation run as the owner
 assert.equal((V2_SQL.match(/security definer set search_path=''/g)||[]).length,5);
 assert.match(ROLLBACK_SQL,/security definer set search_path=''/);
});

test('structure is not authorization: execution needs an attestation only the service role can create',()=>{
 assert.match(V2_SQL,/function public\.paperworld_execution_contract_structure_v2/);
 assert.doesNotMatch(strip(V2_SQL).replace(/drop function if exists [^;]+;/g,''),/contract_check_v2/,'the old, ambiguous name is gone');
 assert.match(V2_SQL,/drop function if exists public\.paperworld_execution_contract_check_v2/);
 assert.match(V2_SQL,/raise exception 'execution_contract_unverified'/);
 assert.match(V2_SQL,/revoke all on public\.paperworld_contract_attestations_v2 from public,anon,authenticated,service_role;/);
 assert.match(V2_SQL,/revoke all on function public\.paperworld_execution_contract_attest_v2\(uuid,uuid\) from public,anon,authenticated;\ngrant execute on function public\.paperworld_execution_contract_attest_v2\(uuid,uuid\) to service_role;/);
 assert.doesNotMatch(strip(V2_SQL),/grant[^;]*paperworld_contract_attestations_v2/i,'no role may write attestations directly');
});

test('fail closed on NULL: every refusal in the guard is written so that NULL refuses',()=>{
 const body=strip(V2_SQL);
 // no "if not (...)" or bare comparison of a provenance field that NULL could skip
 assert.doesNotMatch(body,/if not \(case/);
 assert.doesNotMatch(body,/if not case/);
 for(const m of body.matchAll(/if \(case basis[\s\S]*?end\) is not true/g))assert.ok(m[0].length>0);
 assert.equal((body.match(/if \(case basis/g)||[]).length,2,'both provenance checks use IS NOT TRUE');
 assert.ok((body.match(/\) is not true/g)||[]).length>=20);
});

test('lineage and provenance fields: the guard and the rollback freeze protect the same list',()=>{
 const list=s=>/array\[('retryOf','redoOf','retryDepth'[^\]]*)\]/.exec(s)[1].replace(/\s+/g,'');
 assert.equal(list(ROLLBACK_SQL),list(V2_SQL.slice(V2_SQL.indexOf('paperworld_contract_lineage_keys_v2'))));
 for(const k of ['retryOf','redoOf','retryDepth','initiativeKey','initiativeWorkflow','initiativeRun','routineId','scheduledAt','source'])
  assert.ok(list(V2_SQL.slice(V2_SQL.indexOf('paperworld_contract_lineage_keys_v2'))).includes("'"+k+"'"),k);
});

test('A1.3.1: attestations bind goal, thread, project and source; goal and execution scope cannot be replaced',()=>{
 for(const col of ['goal_sha256 text','thread_id uuid','project_id text','source jsonb'])
  assert.ok(V2_SQL.includes('add column if not exists '+col),col);
 // one binding check, used by the gate, inheritance, the inherit trigger and the attest function
 const bound=/function public\.paperworld_contract_attested_v2[\s\S]*?\$\$;/.exec(V2_SQL)[0];
 for(const k of ['t.contract=p_contract','t.owner_id=p_owner','t.thread_id=p_thread','t.project_id=p_project',
  "t.goal_sha256=public.paperworld_goal_sha256_v2(p_goal)","t.source=p_contract->'provenance'"])assert.ok(bound.includes(k),k);
 assert.ok((strip(V2_SQL).match(/paperworld_contract_attested_v2\(/g)||[]).length>=5);
 assert.match(V2_SQL,/revoke all on function public\.paperworld_contract_attested_v2\([^)]*\) from public,anon,authenticated,service_role;/);
 // the goal is immutable and engine/spec are set once on contract rows
 assert.match(V2_SQL,/new\.goal is distinct from old\.goal then\s+raise exception 'execution_contract_goal_immutable'/);
 assert.match(V2_SQL,/old\.engine is not null and \(new\.engine is distinct from old\.engine or new\.spec is distinct from old\.spec\)/);
 assert.match(ROLLBACK_SQL,/new\.goal is distinct from old\.goal/);
 // inertness is not an escape: the early return requires engine and spec unchanged, and the gate runs for any scope
 assert.match(V2_SQL,/inert_status_v2\(new\.status\)\s+and new\.engine is not distinct from old\.engine and new\.spec is not distinct from old\.spec then return new/);
 assert.match(V2_SQL,/if not public\.paperworld_contract_inert_status_v2\(new\.status\) or new\.engine is not null or new\.spec is not null then/);
 // the freeze refuses a contractless retry or redo of a contract mission, failing closed on any malformed reference
 assert.match(ROLLBACK_SQL,/unnest\(array\['retryOf','redoOf'\]\)[\s\S]*?m\.policy \? 'contract'\)\)\s+is not false\) then\s+raise exception 'execution_contract_frozen'/);
});

test('rollback never removes contract protection while v2 missions or writers may be active',()=>{
 assert.doesNotMatch(V2_SQL,/ROLLBACK: drop trigger/,'no bare drop-trigger rollback is documented');
 assert.match(V2_SQL,/ROLLBACK: never a bare "drop trigger"/);
 assert.match(ROLLBACK_SQL,/lock table public\.paperworld_autonomous_missions_v5 in share row exclusive mode/);
 assert.match(ROLLBACK_SQL,/execution_contract_rollback_blocked/);
 assert.match(ROLLBACK_SQL,/create trigger paperworld_execution_authority_v2_frozen/);
 // the freeze is installed in the same transaction that drops the guard
 const a=ROLLBACK_SQL.indexOf('begin;'),d=ROLLBACK_SQL.indexOf('drop trigger if exists paperworld_execution_authority_v2 on'),
  f=ROLLBACK_SQL.indexOf('create trigger paperworld_execution_authority_v2_frozen'),z=ROLLBACK_SQL.lastIndexOf('commit;');
 assert.ok(a<d&&d<f&&f<z);
 assert.doesNotMatch(strip(ROLLBACK_SQL),/paperworld_execution_authority_v1/,'A0 untouched');
 // and re-applying v2 lifts the freeze
 assert.match(V2_SQL,/drop trigger if exists paperworld_execution_authority_v2_frozen/);
 assert.match(PG_TEST,/execution_contract_rollback_blocked/);
});

test('path rule parity: the SQL protected-path rule is A0\'s rule and agrees with protectablePath()',()=>{
 const rule=/\(x#>>'\{\}'\) ~ '([^']+)'/.exec(V2_SQL)?.[1];
 assert.ok(rule,'v2 path rule');
 assert.ok(V1_SQL.includes("!~ '"+rule+"'"),'same rule as A0');
 const re=new RegExp(rule);
 const sqlAccepts=p=>p.length<=160&&!p.includes('..')&&re.test(p);
 const samples=[...Object.keys(PROTECTABLE),'js/archive.js','package.json','js/vendor','js/vendor/','a','_x/y.z','README.md',
  '../secrets','/etc/passwd','js/../x','.env','.github','Js/x','js//x','js/x y','x'.repeat(161),'tests/fixtures/a.json','',
  'scenes/battle.tscn','node_modules/','.github/workflows/'];
 for(const p of samples)assert.equal(sqlAccepts(p),protectablePath(p),JSON.stringify(p));
});

test('error names: every refusal the guard raises is covered by the PostgreSQL test',()=>{
 const raised=[...new Set([...(V2_SQL+ROLLBACK_SQL).matchAll(/raise exception '([a-z0-9_]+)/g)].map(m=>m[1]))];
 assert.ok(raised.length>=9);
 for(const name of raised){
  // A1.8 review: the v2 guard's cross-check of the cut-over guard (tested in the A1.8 SQL and PostgreSQL tests)
  if(name==='authority_guards_unavailable'){
   assert.match(fs.readFileSync(path.join(__dirname,'sql','paperworld-a1-8-authority-cutover.sql'),'utf8'),/authority_guards_unavailable:trigger:paperworld_authority_cutover_v1/);
   continue;
  }
  assert.ok(name.startsWith('execution_contract_'),name);
  if(name==='execution_contract_invalid')continue;
  assert.ok(SQL_TEST.includes("'"+name+"'")||PG_TEST.includes(name),'untested refusal '+name);
 }
 const reasons=[...new Set([...strip(V2_SQL).matchAll(/return '([a-z0-9_]+)'/g)].map(m=>m[1]))];
 assert.ok(reasons.length>=25);
 for(const reason of reasons)assert.ok(SQL_TEST.includes("'"+reason+"'"),'untested validator reason '+reason);
 assert.match(V2_SQL,/errcode='23514'/);
});

test('A1.4-A1.7 scope: each writer builds only its own source contract; retries and redo only inherit it; dispatch only reads',()=>{
 // A1.7: the CI watcher builds its ci_initiative contract (buildInitiativeContract), the mission API only the
 // non-executable owner_draft contract (buildDraftContract), Luna finding tasks theirs in SQL
 // (sql/paperworld_source_contracts_v1.sql). The intake builds owner contracts only through server/authority/a1-contracts.cjs;
 // routines (A1.6) only in SQL. Retry and redo (A1.5) carry the parent's verbatim through inheritPolicy.
 // The dispatch reading (luna-mode.mjs) never builds one: it reads a routine's (trustedRoutine) and a CI initiative's
 // (trustedInitiativeContract) stored contract; index.mjs reads boundaries only in ownerScope.
 {
  const f='supabase/functions/paperworld-task-dispatch/luna-mode.mjs',s=read(f);
  assert.doesNotMatch(s,/authority-contract|dualWrite|buildContract|contract:\s*C\.|authority\/a1-contracts/,f);
  const body=name=>s.slice(s.indexOf('export function '+name+'('),s.indexOf('\n}\n',s.indexOf('export function '+name+'('))+3);
  assert.equal(s.split('policy.contract').length-1,2,'two reads of policy.contract');
  assert.match(body('trustedRoutine'),/const c=policy\.contract;/);
  assert.match(body('trustedInitiativeContract'),/const c=policy\.contract;/);
  assert.match(body('trustedInitiativeContract'),/c\.writes===true&&c\.project===project&&c\.provenance\?\.basis==='ci_initiative'/);
 }
 {
  const f='supabase/functions/paperworld-task-dispatch/index.mjs',s=read(f);
  assert.match(s,/inheritPolicy\(/,f);
  assert.doesNotMatch(s,/dualWrite|buildContract|buildDraftContract|buildInitiativeContract|inheritContract|policy\.contract|contract:|confirmation:|authority:|authority\/a1-contracts/,f);
  assert.equal(s.split('p.contract').length-1,3,'the contract is read only in ownerScope');
 }
 {
  const f='server/v5-autonomous-mission-api.cjs',s=read(f);
  assert.match(s,/inheritPolicy\(/,f);
  assert.doesNotMatch(s,/dualWrite|buildContract|buildInitiativeContract|inheritContract|confirmation:|authority:|authority\/a1-contracts/,f);
  // A1.8: two non-executable contracts written: the coding owner draft and the private (Studio, Wellbeing) draft
  assert.equal(s.split('contract:').length-1,2,'two contracts written: the owner draft and the private draft');
  assert.match(s,/policy=\{\.\.\.spec\.policy,contract:buildPrivateContract\(\{directorId:PRIVATE_DIRECTORS\[spec\.projectId\],owner:ownerId,mission:spec\.id\}\)\}/);
  // one read: the simulation and the pilot refuse every contract mission
  assert.equal(s.split('policy.contract').length-1,1,'one read of policy.contract');
  assert.match(s,/const contractRefusal=policy=>[^\n]*\n policy\.contract\?\.provenance\?\.basis==='owner_draft'\?'owner_draft_not_executable':'contract_mission_not_executable';/);
  assert.match(s,/policy=\{\.\.\.spec\.policy,contract:buildDraftContract\(\{directorId:DRAFT_DIRECTORS\[spec\.projectId\],owner:ownerId,mission:spec\.id\}\)\}/);
 }
 {
  // A1.8: the execution-authority reader only reads: it validates and authorizes stored contracts and never builds one
  const f='supabase/functions/paperworld-task-dispatch/execution-authority.mjs',s=read(f);
  assert.doesNotMatch(s,/dualWrite|buildContract|buildDraftContract|buildInitiativeContract|buildPrivateContract|inheritContract|inheritPolicy|contract:|authority:|confirmation:/,f);
  assert.match(s,/const grant=authorize\(c,capability\);/);
  assert.match(s,/if\(mission\.authority_era!=='legacy'\)return refuse\('contract_required'\);/);
 }
 {
  const f='supabase/functions/paperworld-watch/index.mjs',s=read(f);
  assert.doesNotMatch(s,/dualWrite|buildContract\(|buildDraftContract|inheritPolicy|inheritContract|last\.policy|authority:|confirmation:/,f);
  assert.match(s,/contract=buildInitiativeContract\(/);
 }
 assert.doesNotMatch(read('server/v5-matt-task-intake.cjs'),/authority-contract\.mjs|dualWrite|buildContract/,'intake uses the A1.4 module only');
 assert.match(read('server/v5-matt-task-intake.cjs'),/require\('\.\/authority\/a1-contracts\.cjs'\)/);
 for(const [name,sql] of [['registry',REGISTRY_SQL],['v2',V2_SQL],['rollback',ROLLBACK_SQL]]){
  const s=strip(sql).toLowerCase();
  assert.doesNotMatch(s,/pg_cron|cron\.schedule|net\.http|http_post/,name);
  assert.doesNotMatch(s,/grant\s+(all|insert|update|delete)[^;]*to\s+(anon|authenticated|public)/,name);
  assert.doesNotMatch(s,/insert into public\.paperworld_autonomous_missions_v5|update public\.paperworld_autonomous_missions_v5/,name);
  assert.doesNotMatch(s,/alter table public\.paperworld_autonomous_missions_v5/,name);
  assert.doesNotMatch(s,/create role|alter role|bypassrls/,name);
 }
 // anon can neither read the registry nor run the validator
 assert.match(V2_SQL,/revoke all on function public\.paperworld_execution_contract_structure_v2\(jsonb,uuid,text\) from public,anon;/);
 // service_role is revoked explicitly: Supabase grants it ALL on new tables and it bypasses RLS
 assert.match(REGISTRY_SQL,/from public,anon,authenticated,service_role;\ngrant select on [^;]+ to authenticated,service_role;/);
 assert.match(V2_SQL,/revoke all on function public\.paperworld_execution_authority_v2\(\) from public,anon,authenticated,service_role;/);
});
