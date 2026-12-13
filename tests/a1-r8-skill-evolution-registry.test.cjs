'use strict';
// Shared Autonomy A1.R8 — table 4 of the Director-id CHECK migrations: paperworld_skill_evolution_v1 (the append-only
// skill evolution history: versions, approvals, evaluations, deployments, rollbacks) moves to registry foreign keys with
// the hardened A1.R5 pattern; membership never becomes skill modification or execution authority. Offline and
// deterministic: no database (tests/sql/paperworld-a1-r8-skill-evolution-registry.sql and the Luna ledger/evolution
// integrations run on real PostgreSQL), no AI, no network.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const ROOT=path.join(__dirname,'..');
const read=f=>fs.readFileSync(path.join(ROOT,f),'utf8');
const R=require('../supabase/functions/paperworld-task-dispatch/capability-registry.mjs');
const GEN=require('../scripts/capability-registry-sql.cjs');
const AUDIT=require('./fixtures/a1-r5-director-checks.json');
const MIGRATION=read('sql/paperworld_skill_evolution_director_registry_v1.sql');
const ROLLBACK=read('sql/paperworld_skill_evolution_director_registry_v1_rollback.sql');
const R5_MIGRATION=read('sql/paperworld_skill_runs_director_registry_v1.sql');
const R5_ROLLBACK=read('sql/paperworld_skill_runs_director_registry_v1_rollback.sql');
const TABLE='paperworld_skill_evolution_v1';
const LIST='paperworld_skill_evolution_history_directors_v1';
const GATE='paperworld_skill_evolution_directors_v1';// the existing per-Director evolution gate: never touched
const OLD_CHECK=AUDIT.checks[TABLE+'.'+TABLE+'_director_id_check'];
const strip=s=>s.split('\n').filter(l=>!l.trim().startsWith('--')).join('\n');
const body=s=>s.slice(s.indexOf('\nbegin;\n'));
const generated=(s,b,e)=>s.slice(s.indexOf(b),s.indexOf(e)+e.length);
const ALEX={id:'paperworld-director',role:'Alex',uiProject:'paperworld',project:null,private:false,capabilities:['plan']};
const ALL=['paperworld_skill_runs_v1','paperworld_skill_analysis_v1','paperworld_skill_proposals_v1',TABLE];

test('A1.R8: the skill evolution history is table 4 of the audited order',()=>{
 assert.equal(OLD_CHECK.order,4);
 assert.equal(OLD_CHECK.status,'A1.R8');
 assert.equal(AUDIT.checks['paperworld_skill_proposals_v1.paperworld_skill_proposals_v1_director_id_check'].status,'A1.R7 (installed)');
 assert.equal(AUDIT.checks['paperworld_skill_analysis_v1.paperworld_skill_analysis_v1_director_id_check'].status,'A1.R6 (installed)');
 assert.equal(AUDIT.checks['paperworld_skill_runs_v1.paperworld_skill_runs_v1_director_id_check'].status,'A1.R5 (installed)');
});

test('A1.R8: membership parity — exactly the four Directors of the old CHECK, each by explicit opt-in',()=>{
 assert.deepEqual([...R.MEMBERSHIP_TABLES],ALL);
 for(const t of ['paperworld_skill_analysis_v1','paperworld_skill_proposals_v1'])
  assert.deepEqual([...R.TABLE_MEMBERS[t]],[...R.TABLE_MEMBERS[TABLE]],'the same four Directors as '+t);
 assert.deepEqual([...R.TABLE_MEMBERS[TABLE]],OLD_CHECK.members);
 assert.deepEqual([...R.TABLE_MEMBERS[TABLE]],['listening-director','pokemon-director','studio-director','shop-director']);
 assert.deepEqual([...R.TABLE_MEMBERS.paperworld_skill_runs_v1],[...R.directors()]);
 for(const id of ['wellbeing-director','markets-director'])assert.ok(!R.TABLE_MEMBERS[TABLE].includes(id),id);
 const t=GEN.MEMBER_TABLES[TABLE];
 assert.equal(t.list,LIST,'the list is not the evolution gate table');
 assert.notEqual(t.list,GATE);
 const {text,a,b}=GEN.current(t.file,t.begin,t.end);
 assert.equal(text.slice(a,b),GEN.generateMembers(TABLE),'run node scripts/capability-registry-sql.cjs --write');
 assert.match(text,/delete from public\.paperworld_skill_evolution_history_directors_v1 where director_id not in \('listening-director','pokemon-director','studio-director','shop-director'\);/);
});

test('A1.R8 Alex-lite: registration alone adds no history membership; an explicit opt-in yields a proposal only',()=>{
 const bare=R.deriveTableMembers({directors:[ALEX]});
 assert.deepEqual([...bare[TABLE]],OLD_CHECK.members);
 assert.deepEqual([...bare.paperworld_skill_runs_v1],[...R.directors()]);
 const others=R.deriveTableMembers({directors:[{...ALEX,tables:ALL.slice(0,3)}]});
 assert.deepEqual([...others[TABLE]],OLD_CHECK.members,'joining the other tables never joins the history');
 const opted=R.deriveTableMembers({directors:[{...ALEX,tables:[TABLE]}]});
 assert.deepEqual([...opted[TABLE]],[...OLD_CHECK.members,'paperworld-director']);
 assert.ok(GEN.generateMembers(TABLE,opted).includes(" ('paperworld-director')"));
 assert.ok(!MIGRATION.includes('paperworld-director'));
 assert.ok(!R.directors().includes('paperworld-director'));
 assert.throws(()=>R.deriveTableMembers({directors:[{...ALEX,tables:[TABLE,TABLE]}]}),/registry_tables_shape/);
 assert.throws(()=>R.deriveTableMembers({directors:[{...ALEX,tables:['paperworld_skill_rollbacks_v1']}]}),/registry_tables_shape/);
 assert.throws(()=>R.deriveTableMembers({directors:[{...ALEX,tables:[GATE]}]}),/registry_tables_shape/,'the gate table is no membership table');
});

test('A1.R8 reuses the hardened A1.R5 migration and rollback verbatim, apart from the names',()=>{
 const toR8=s=>s.replace(/paperworld_skill_runs_directors_v1/g,LIST).replace(/paperworld_skill_runs_/g,'paperworld_skill_evolution_')
  .replace(/a1_r5_/g,'a1_r8_').replace(/SKILL RUN DIRECTORS/g,'SKILL EVOLUTION DIRECTORS');
 const t=GEN.MEMBER_TABLES[TABLE];
 const g8=generated(MIGRATION,t.begin,t.end);
 const g5=toR8(generated(R5_MIGRATION,GEN.MEMBER_TABLES.paperworld_skill_runs_v1.begin,GEN.MEMBER_TABLES.paperworld_skill_runs_v1.end));
 assert.equal(body(MIGRATION).replace(g8,'<list>'),toR8(body(R5_MIGRATION)).replace(g5,'<list>'),'migration = A1.R5 pattern');
 assert.equal(body(ROLLBACK),toR8(body(R5_ROLLBACK)),'rollback = A1.R5 pattern');
});

test('A1.R8 migration and rollback: keys verified by definition, nothing else touched',()=>{
 const m=strip(MIGRATION),r=strip(ROLLBACK);
 assert.match(m,/foreign key\(director_id\) references public\.paperworld_directors_v1\(id\) on update restrict on delete restrict/);
 assert.match(m,/foreign key\(director_id\) references public\.paperworld_skill_evolution_history_directors_v1\(director_id\) on update restrict on delete restrict/);
 assert.equal((m.match(/drop constraint/g)||[]).length,1);
 assert.match(m,/drop constraint if exists paperworld_skill_evolution_v1_director_id_check;/);
 // never the evolution gate, settings, writers, append-only trigger, versions, apply, deploy or rollback paths
 const untouched=/\bgrant\b|security definer|create (or replace )?function|create policy|drop policy|cron\.|paperworld_missions|trigger|skill_runs|skill_analysis|skill_proposals|evolution_directors|evolution_settings|decide|apply|deploy|append_only|version|status *=/i;
 assert.doesNotMatch(m,untouched);
 assert.doesNotMatch(r,untouched);
 assert.ok(!m.includes(GATE)&&!r.includes(GATE),'the gate table is never named in code');
 for(const t of ['paperworld_skill_evolution_director_check_previous_v1',LIST]){
  assert.ok(m.includes('alter table public.'+t+' enable row level security;'),t);
  assert.ok(m.includes('revoke all on public.'+t+' from public,anon,authenticated,service_role;'),t);
 }
 for(const id of R.directors())assert.ok(!ROLLBACK.includes(id),'literal-free rollback: '+id);
 for(const code of ['a1_r8_unexpected_constraint','a1_r8_unexpected_object:list_table','a1_r8_unexpected_object:saved_definition_table',
  'a1_r8_unexpected_check','a1_r8_saved_definition_inconsistent','a1_r8_unlisted_rows','a1_r8_postcondition_failed'])assert.ok(m.includes("'"+code),code);
 for(const code of ['a1_r8_rollback_unexpected_constraint','a1_r8_rollback_unexpected_check','a1_r8_rollback_digest_mismatch',
  'a1_r8_rollback_definition_missing','a1_r8_rollback_check_not_restored'])assert.ok(r.includes("'"+code),code);
});

test('A1.R8: the PostgreSQL suite covers parity, the full lifecycle, Alex-lite, rollback and every refusal',()=>{
 const t=read('tests/sql/paperworld-a1-r8-skill-evolution-registry.sql');
 for(const f of ['runs','analysis','proposals'])assert.ok(t.includes('\\ir ../../sql/paperworld_skill_'+f+'_director_registry_v1.sql'),'built on A1.R5–R7: '+f);
 for(const s of ["'the table rule: same accepted set'","'the owner lifecycle: identical traces'","'append-only trigger unchanged'",
  "'Skills/Evolution functions unchanged'","'evolution gates unchanged'","'the evolution gate table untouched'","'A1.R5, A1.R6 and A1.R7 untouched'",
  "'every other constraint unchanged (event, version, previous-version rules)'","'a listing records nothing and submits nothing'","'no evolution gate'",
  "'no capability'","'no function (authority, gate, decision, apply, deploy or rollback) reads a membership list'","'a gate was opened for a listed Director'",
  "'nothing applied'","'nothing recorded by a writer'","'no rollback for a listed Director: '","'the evolution gate table is never dropped'",
  "'registration alone adds no membership'","'the CHECK restored exactly'","'cut-over inactive'","'A1.8 guards intact'","'A1.8 prerequisites hold'"])
  assert.ok(t.includes(s),s);
 // the lifecycle trace reaches every history writer: approval, apply refusals, baseline, loaded, deployed, rollback, rolled back
 for(const s of ['approve:approved','apply-no-text:public_text_not_approved','text-approve:public_text_approved','apply-no-eval:evaluation_required',
  'apply-unverified-eval:evaluation_incomplete','rollback-before-deploy:not_deployed','observe-deployed:deployed','rollback-propose:proposed',
  'rollback-approve:rollback_approved','observe-rolled-back:loaded,rolled_back','edit:skill_evolution_append_only','resubmit:cooldown_after_rejection',
  'skill-a:deployed:1.2:1.1:first_production_run_with_new_hash','skill-a:rolled_back:1.1:1.2:first_production_run_after_git_revert'])assert.ok(t.includes(s),s);
 for(const code of ['a1_r8_unexpected_check','a1_r8_unexpected_constraint:','a1_r8_unexpected_object:list_table',
  'a1_r8_unexpected_object:saved_definition_table','a1_r8_saved_definition_inconsistent','a1_r8_unlisted_rows','a1_r8_previous_check_unknown',
  'a1_r8_rollback_unexpected_check','a1_r8_rollback_unexpected_constraint:','a1_r8_rollback_unexpected_object:list_table',
  'a1_r8_rollback_unexpected_object:saved_definition_table','a1_r8_rollback_definition_missing','a1_r8_rollback_digest_mismatch'])
  assert.ok(t.includes("'"+code),'tested: '+code);
});

test('A1.R8: ratchet and CI wiring',()=>{
 const RATCHET=require('../scripts/director-literal-ratchet.cjs');
 assert.ok(RATCHET.SOURCES.includes('sql/paperworld_skill_evolution_director_registry_v1.sql'));
 const wf=read('.github/workflows/private-agent-chat-tests.yml');
 for(const f of ['sql/paperworld_skill_evolution_director_registry_v1.sql','sql/paperworld_skill_evolution_director_registry_v1_rollback.sql',
  'tests/sql/paperworld-a1-r8-skill-evolution-registry.sql','tests/a1-r8-skill-evolution-registry.test.cjs'])
  assert.ok(wf.includes("'"+f+"'"),'paths: '+f);
 assert.ok(wf.includes('tests/a1-r8-skill-evolution-registry.test.cjs \\'),'unit list');
 assert.ok(wf.includes('-f tests/sql/paperworld-a1-r8-skill-evolution-registry.sql'),'SQL test');
 assert.ok(wf.includes('PGDATABASE=skill_ledger_r8_synthetic node --test tests/integration/luna-ledger-postgres.cjs'),'ledger writer');
 assert.ok(wf.includes('PGDATABASE=skill_ledger_r8_synthetic node --test tests/integration/luna-evolution-postgres.cjs'),'evolution writer');
});

test('A1.R8: membership is not authority — a table listing grants no capability, gate, modification or execution path',()=>{
 const withListing=R.deriveTableMembers({directors:[{...ALEX,tables:ALL}]});
 assert.ok(withListing[TABLE].includes('paperworld-director'));
 for(const id of R.directors())for(const c of R.director(id).capabilities)assert.ok(!/skill_|proposal|approve|apply|deploy|rollback|evolution/.test(c),id+': '+c);
 assert.deepEqual([...R.director('shop-director').capabilities],[]);
 // no server or function code reads the generated lists: only the migrations and the generator name them
 const hits=[];
 const walk=d=>{for(const e of fs.readdirSync(path.join(ROOT,d),{withFileTypes:true})){const p=path.join(d,e.name);
  if(e.isDirectory()){walk(p);continue}
  if(/\.(c?js|mjs|ts)$/.test(e.name)&&/skill_(runs|analysis|proposals|evolution_history)_directors_v1/.test(fs.readFileSync(path.join(ROOT,p),'utf8')))hits.push(p)}};
 walk('server');walk('js');walk('supabase/functions');
 assert.deepEqual(hits,[],'no runtime code reads a membership list');
 // the writers, owner approval, evaluation rules and Evolution gates live in the ledger SQL, which never names the list
 for(const f of fs.readdirSync(path.join(ROOT,'sql')).filter(f=>/^paperworld_skill_ledger_v\d+\.sql$/.test(f)))
  assert.doesNotMatch(read('sql/'+f),/evolution_history_directors_v1|_directors_v1\b(?<!evolution_directors_v1)/,f);
});
