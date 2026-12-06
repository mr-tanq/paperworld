'use strict';
// Shared Autonomy A1.R5 — Director-id CHECK constraints move to foreign keys on the Capability Registry, one table per PR.
// Table 1: paperworld_skill_runs_v1. Offline and deterministic: no database (tests/sql/paperworld-a1-r5-skill-runs-registry.sql
// and the Luna ledger integrations run on real PostgreSQL), no AI, no network.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const ROOT=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(ROOT,f),'utf8');
const R=require('../supabase/functions/paperworld-task-dispatch/capability-registry.mjs');
const GEN=require('../scripts/capability-registry-sql.cjs');
const AUDIT=require('./fixtures/a1-r5-director-checks.json');
const MIGRATION=read('sql/paperworld_skill_runs_director_registry_v1.sql');
const ROLLBACK=read('sql/paperworld_skill_runs_director_registry_v1_rollback.sql');
const TABLE='paperworld_skill_runs_v1';
const strip=s=>s.split('\n').filter(l=>!l.trim().startsWith('--')).join('\n');
const ALEX={id:'paperworld-director',role:'Alex',uiProject:'paperworld',project:null,private:false,
 capabilities:['plan']};

test('A1.R5 audit: every remaining Director-id CHECK is listed with a migration order; table 1 is the skill ledger',()=>{
 const entries=Object.entries(AUDIT.checks);
 assert.equal(entries.length,15);
 const ordered=entries.filter(([,c])=>c.order!==null).map(([k,c])=>[c.order,k]).sort((a,b)=>a[0]-b[0]);
 assert.deepEqual(ordered.map(([o])=>o),[...Array(14)].map((_,i)=>i+1),'one table per step, no gaps');
 assert.equal(ordered[0][1],TABLE+'.'+TABLE+'_director_id_check');
 // the v9 shape rule is behaviour (Luna-only turn kinds), not membership: it stays a CHECK
 assert.equal(AUDIT.checks[TABLE+'.paperworld_skill_runs_v9_shape'].order,null);
 // the skill ledger CHECK held exactly the registered Directors, in registry order
 assert.deepEqual(AUDIT.checks[TABLE+'.'+TABLE+'_director_id_check'].members,[...R.directors()]);
});

test('A1.R5: the skill ledger list is an explicit registry opt-in, generated and current',()=>{
 assert.ok(R.MEMBERSHIP_TABLES.includes(TABLE)); // A1.R6 adds the skill analysis snapshots (tests/a1-r6-skill-analysis-registry.test.cjs)
 assert.deepEqual([...R.TABLE_MEMBERS[TABLE]],AUDIT.checks[TABLE+'.'+TABLE+'_director_id_check'].members,
  'the migrated table keeps exactly the old CHECK membership');
 const t=GEN.MEMBER_TABLES[TABLE];
 const {text,a,b}=GEN.current(t.file,t.begin,t.end);
 assert.equal(text.slice(a,b),GEN.generateMembers(TABLE),'run node scripts/capability-registry-sql.cjs --write');
 assert.throws(()=>GEN.generateMembers('paperworld_proposals_v1'),/registry_sql_unknown_table/);
 assert.throws(()=>GEN.generateMembers(TABLE,{[TABLE]:[]}),/registry_sql_empty_table/);
 assert.throws(()=>GEN.generateMembers(TABLE,{[TABLE]:["x'); drop table y; --"]}),/registry_sql_unsafe_text/);
});

test('A1.R5: malformed table opt-ins fail at registry build (fail closed)',()=>{
 for(const tables of ['paperworld_skill_runs_v1',[],[TABLE,TABLE],['paperworld_proposals_v1'],[null],[{}]]){
  assert.throws(()=>R.deriveTableMembers({directors:[{...ALEX,tables}]}),/registry_tables_shape/,JSON.stringify(tables));
 }
});

test('A1.R5 Alex-lite: registration alone adds no table membership; an explicit opt-in yields a proposal only',()=>{
 const bare=R.deriveTableMembers({directors:[ALEX]});
 assert.deepEqual([...bare[TABLE]],[...R.directors()],'bare Alex is in no table list');
 const opted=R.deriveTableMembers({directors:[{...ALEX,tables:[TABLE]}]});
 assert.deepEqual([...opted[TABLE]],[...R.directors(),'paperworld-director']);
 const sql=GEN.generateMembers(TABLE,opted);
 assert.ok(sql.includes(" ('paperworld-director')"));
 // the live registry and the committed migration are unchanged
 assert.ok(!MIGRATION.includes('paperworld-director'));
 assert.ok(!R.directors().includes('paperworld-director'));
 assert.deepEqual([...R.TABLE_MEMBERS[TABLE]],[...R.directors()]);
});

test('A1.R5 migration: two RESTRICT foreign keys replace the CHECK; nothing else is touched',()=>{
 const code=strip(MIGRATION);
 assert.match(code,/foreign key\(director_id\) references public\.paperworld_directors_v1\(id\) on update restrict on delete restrict/);
 assert.match(code,/foreign key\(director_id\) references public\.paperworld_skill_runs_directors_v1\(director_id\) on update restrict on delete restrict/);
 assert.match(code,/drop constraint if exists paperworld_skill_runs_v1_director_id_check;/);
 assert.match(code,/raise exception 'a1_r5_unlisted_rows'/);
 assert.match(code,/^begin;$/m);assert.match(code,/^commit;$/m);
 // no grant to any role, no new function, no policy, no mission, setting, schedule or guard change
 assert.doesNotMatch(code,/\bgrant\b/i);
 assert.doesNotMatch(code,/security definer|create (or replace )?function|create policy|drop policy|cron\.|paperworld_missions|authority_settings|trigger/i);
 for(const t of ['paperworld_skill_runs_director_check_previous_v1','paperworld_skill_runs_directors_v1']){
  assert.ok(code.includes('alter table public.'+t+' enable row level security;'),t);
  assert.ok(code.includes('revoke all on public.'+t+' from public,anon,authenticated,service_role;'),t);
 }
 // the only constraint dropped is the Director CHECK
 assert.equal((code.match(/drop constraint/g)||[]).length,1);
});

test('A1.R5 rollback: restores the saved CHECK, digest-checked, and copies no Director id',()=>{
 const code=strip(ROLLBACK);
 for(const id of R.directors())assert.ok(!ROLLBACK.includes(id),'literal-free rollback: '+id);
 assert.match(code,/a1_r5_rollback_definition_missing/);
 assert.match(code,/md5\(d\) is distinct from digest/);
 assert.match(code,/a1_r5_rollback_digest_mismatch/);
 assert.doesNotMatch(code,/\bgrant\b|security definer|create (or replace )?function/i);
 assert.ok(code.indexOf('add constraint')<code.indexOf('drop constraint if exists paperworld_skill_runs_v1_director_member_fk'),
  'the CHECK is restored before the keys are dropped');
});

test('A1.R5: the generated SQL is covered by the Director literal ratchet',()=>{
 const RATCHET=require('../scripts/director-literal-ratchet.cjs');
 assert.ok(RATCHET.SOURCES.includes('sql/paperworld_skill_runs_director_registry_v1.sql'));
});

test('A1.R5: CI runs the SQL test and the real ledger writers with A1.R5 installed',()=>{
 const wf=read('.github/workflows/private-agent-chat-tests.yml');
 for(const f of ['sql/paperworld_skill_runs_director_registry_v1.sql','sql/paperworld_skill_runs_director_registry_v1_rollback.sql',
  'tests/sql/paperworld-a1-r5-skill-runs-registry.sql','tests/a1-r5-db-registry.test.cjs','tests/fixtures/a1-r5-director-checks.json'])
  assert.ok(wf.includes("'"+f+"'"),'paths: '+f);
 assert.ok(wf.includes('tests/a1-r5-db-registry.test.cjs \\'),'unit list');
 assert.ok(wf.includes('-f tests/sql/paperworld-a1-r5-skill-runs-registry.sql'),'SQL test');
 assert.ok(wf.includes('PGDATABASE=skill_ledger_r5_synthetic node --test tests/integration/luna-ledger-postgres.cjs'),'ledger writer');
 assert.ok(wf.includes('PGDATABASE=skill_ledger_r5_synthetic node --test tests/integration/luna-evolution-postgres.cjs'),'evolution writer');
});

test('A1.R5 hardening: existing objects are verified by definition before anything changes',()=>{
 for(const [name,sql,prefix] of [['migration',strip(MIGRATION),'a1_r5_'],['rollback',strip(ROLLBACK),'a1_r5_rollback_']]){
  // the preflight is the first block after begin, and verifies keys by catalog fields, not by name
  const first=sql.indexOf('do $$'),change=sql.search(/create table|alter table|insert into|execute format/);
  assert.ok(first>0&&first<change,name+': preflight before the first change');
  for(const f of ["contype<>'f'","cardinality(k.conkey)<>1","k.col is distinct from 'director_id'","k.confupdtype<>'r'",
   "k.confdeltype<>'r'","k.confmatchtype<>'s'",'not k.convalidated','k.condeferrable',"k.refcol='id'","k.refcol='director_id'",
   "c.confrelid=any(array_remove(array[dr,lst],null))","array['director_id:text:true']","array['f','p']",
   "array['singleton:boolean','conname:text','definition:text','definition_md5:text','saved_at:timestamp with time zone']"])
   assert.ok(sql.includes(f),name+': '+f);
  for(const code of ['unexpected_constraint','unexpected_object:list_table','unexpected_object:saved_definition_table','unexpected_check'])
   assert.ok(sql.includes("'"+prefix+code),name+': '+code);
 }
 // the migration re-checks the keys by definition before dropping the CHECK; the rollback re-checks the CHECK before
 // dropping the keys
 const m=strip(MIGRATION);
 assert.ok(m.indexOf('a1_r5_postcondition_failed')<m.indexOf('drop constraint if exists paperworld_skill_runs_v1_director_id_check'));
 const r=strip(ROLLBACK);
 assert.match(r,/chk\.def is distinct from d/);
 assert.ok(r.indexOf('a1_r5_rollback_check_not_restored')<r.indexOf('drop constraint if exists paperworld_skill_runs_v1_director_member_fk'));
 // the PostgreSQL suite exercises every refusal
 const t=read('tests/sql/paperworld-a1-r5-skill-runs-registry.sql');
 for(const code of ['a1_r5_unexpected_check','a1_r5_unexpected_constraint:','a1_r5_unexpected_object:list_table',
  'a1_r5_unexpected_object:saved_definition_table','a1_r5_saved_definition_inconsistent','a1_r5_unlisted_rows',
  'a1_r5_rollback_unexpected_check','a1_r5_rollback_unexpected_constraint:','a1_r5_rollback_unexpected_object:list_table',
  'a1_r5_rollback_unexpected_object:saved_definition_table','a1_r5_rollback_definition_missing','a1_r5_rollback_digest_mismatch'])
  assert.ok(t.includes("'"+code),'tested: '+code);
});
