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
 // the guard never depends on the writer's grants
 assert.equal((V2_SQL.match(/security definer set search_path=''/g)||[]).length,2);
 assert.match(V2_SQL,/ROLLBACK: drop trigger if exists paperworld_execution_authority_v2/);
});

test('path rule parity: the SQL protected-path rule is A0\'s rule and agrees with protectablePath()',()=>{
 const rule=/\(x#>>'\{\}'\) !~ '([^']+)'/.exec(V2_SQL)?.[1];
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
 const raised=[...new Set([...V2_SQL.matchAll(/raise exception '([a-z0-9_]+)/g)].map(m=>m[1]))];
 assert.ok(raised.length>=9);
 for(const name of raised){
  assert.ok(name.startsWith('execution_contract_'),name);
  if(name==='execution_contract_invalid')continue;
  assert.ok(SQL_TEST.includes("'"+name+"'"),'untested refusal '+name);
 }
 const reasons=[...new Set([...strip(V2_SQL).matchAll(/return '([a-z0-9_]+)'/g)].map(m=>m[1]))];
 assert.ok(reasons.length>=25);
 for(const reason of reasons)assert.ok(SQL_TEST.includes("'"+reason+"'"),'untested validator reason '+reason);
 assert.match(V2_SQL,/errcode='23514'/);
});

test('inert: nothing writes a contract yet, and the SQL adds no schedule, API write, policy row or permission',()=>{
 const sources=['supabase/functions/paperworld-task-dispatch/index.mjs','server/v5-matt-task-intake.cjs',
  'server/v5-autonomous-mission-api.cjs','supabase/functions/paperworld-task-dispatch/luna-mode.mjs'];
 for(const f of sources){
  const s=read(f);
  assert.doesNotMatch(s,/authority-contract|dualWrite|buildContract|policy\.contract|contract:\s*C\./,f);
 }
 for(const [name,sql] of [['registry',REGISTRY_SQL],['v2',V2_SQL]]){
  const s=strip(sql).toLowerCase();
  assert.doesNotMatch(s,/pg_cron|cron\.schedule|net\.http|http_post/,name);
  assert.doesNotMatch(s,/grant\s+(all|insert|update|delete)[^;]*to\s+(anon|authenticated|public)/,name);
  assert.doesNotMatch(s,/insert into public\.paperworld_autonomous_missions_v5|update public\.paperworld_autonomous_missions_v5/,name);
  assert.doesNotMatch(s,/alter table public\.paperworld_autonomous_missions_v5/,name);
  assert.doesNotMatch(s,/create role|alter role|bypassrls/,name);
 }
 // anon can neither read the registry nor run the validator
 assert.match(REGISTRY_SQL,/from public,anon,authenticated;\ngrant select/);
 assert.match(V2_SQL,/revoke all on function public\.paperworld_execution_contract_check_v2\(jsonb,uuid,text\) from public,anon;/);
 assert.match(V2_SQL,/revoke all on function public\.paperworld_execution_authority_v2\(\) from public,anon,authenticated;/);
});
