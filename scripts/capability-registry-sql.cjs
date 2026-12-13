#!/usr/bin/env node
'use strict';
// Shared Autonomy A1.3: the SQL seed of the Capability Registry is GENERATED from the JS registry
// (supabase/functions/paperworld-task-dispatch/capability-registry.mjs), never edited by hand.
//   node scripts/capability-registry-sql.cjs --check   fails if sql/paperworld_capability_registry_v1.sql is stale
//   node scripts/capability-registry-sql.cjs --write   rewrites the generated block
// A1.R2: the same tool generates the engine project scope (allowed paths, test ids, test paths) of
// sql/paperworld_v5_plan_task_registry_v1.sql, which paperworld_v5_plan_task reads; --check and --write cover both files.
// A1.R5: and each migrated table's own Director list (sql/paperworld_skill_runs_director_registry_v1.sql first;
// A1.R6: sql/paperworld_skill_analysis_director_registry_v1.sql; A1.R7: sql/paperworld_skill_proposals_director_registry_v1.sql).
// Offline and deterministic: no network, no database, no clock.
const fs=require('node:fs'),path=require('node:path');
const R=require('../supabase/functions/paperworld-task-dispatch/capability-registry.mjs');
const FILE=path.join(__dirname,'..','sql','paperworld_capability_registry_v1.sql');
const BEGIN='-- BEGIN GENERATED REGISTRY (scripts/capability-registry-sql.cjs; do not edit by hand)';
const END='-- END GENERATED REGISTRY';
const ENGINE_FILE=path.join(__dirname,'..','sql','paperworld_v5_plan_task_registry_v1.sql');
const ENGINE_BEGIN='-- BEGIN GENERATED ENGINE PROJECTS (scripts/capability-registry-sql.cjs; do not edit by hand)';
const ENGINE_END='-- END GENERATED ENGINE PROJECTS';
// A1.R5: per-table Director lists (one table per PR), generated into the table's own migration.
const MEMBER_TABLES=Object.freeze({paperworld_skill_runs_v1:{
 file:path.join(__dirname,'..','sql','paperworld_skill_runs_director_registry_v1.sql'),
 list:'paperworld_skill_runs_directors_v1',
 begin:'-- BEGIN GENERATED SKILL RUN DIRECTORS (scripts/capability-registry-sql.cjs; do not edit by hand)',
 end:'-- END GENERATED SKILL RUN DIRECTORS'},
 // A1.R6: table 2, the same pattern
 paperworld_skill_analysis_v1:{
 file:path.join(__dirname,'..','sql','paperworld_skill_analysis_director_registry_v1.sql'),
 list:'paperworld_skill_analysis_directors_v1',
 begin:'-- BEGIN GENERATED SKILL ANALYSIS DIRECTORS (scripts/capability-registry-sql.cjs; do not edit by hand)',
 end:'-- END GENERATED SKILL ANALYSIS DIRECTORS'},
 // A1.R7: table 3
 paperworld_skill_proposals_v1:{
 file:path.join(__dirname,'..','sql','paperworld_skill_proposals_director_registry_v1.sql'),
 list:'paperworld_skill_proposals_directors_v1',
 begin:'-- BEGIN GENERATED SKILL PROPOSAL DIRECTORS (scripts/capability-registry-sql.cjs; do not edit by hand)',
 end:'-- END GENERATED SKILL PROPOSAL DIRECTORS'},
 // A1.R8: table 4. The list is named ..._evolution_history_directors_v1: paperworld_skill_evolution_directors_v1 is
 // the existing per-Director evolution GATE table (a switch, not membership) and is never touched.
 paperworld_skill_evolution_v1:{
 file:path.join(__dirname,'..','sql','paperworld_skill_evolution_director_registry_v1.sql'),
 list:'paperworld_skill_evolution_history_directors_v1',
 begin:'-- BEGIN GENERATED SKILL EVOLUTION DIRECTORS (scripts/capability-registry-sql.cjs; do not edit by hand)',
 end:'-- END GENERATED SKILL EVOLUTION DIRECTORS'}});
const SAFE=/^[A-Za-z0-9_.\-/ ():,'+…]*$/;
function lit(v){
 if(v===null||v===undefined)return 'null';
 if(typeof v==='boolean')return v?'true':'false';
 if(Number.isSafeInteger(v))return String(v);
 const s=String(v);
 if(!SAFE.test(s))throw Error('registry_sql_unsafe_text:'+s);
 return "'"+s.replace(/'/g,"''")+"'";
}
function generate(){
 const lines=[BEGIN];
 lines.push('insert into public.paperworld_capability_registry_meta_v1(singleton,version) values (true,'+R.REGISTRY_VERSION+')');
 lines.push(' on conflict (singleton) do update set version=excluded.version;');
 const caps=R.capabilities().map(R.capability);
 lines.push('insert into public.paperworld_capabilities_v1(id,status,effect,requires_project,phase) values');
 lines.push(caps.map(c=>' ('+[c.id,c.status,c.effect,c.requiresProject,c.phase??null].map(lit).join(',')+')').join(',\n'));
 lines.push(' on conflict (id) do update set status=excluded.status,effect=excluded.effect,'+
  'requires_project=excluded.requires_project,phase=excluded.phase;');
 const directors=R.directors().map(R.director);
 lines.push('insert into public.paperworld_directors_v1(id,role,project_id,repository,max_files,route_grants_writes,private) values');
 lines.push(directors.map(d=>' ('+[d.id,d.role,d.project?.id??null,d.project?.repository??null,d.project?.maxFiles??null,
  d.routeGrantsWrites,d.private].map(lit).join(',')+')').join(',\n'));
 lines.push(' on conflict (id) do update set role=excluded.role,project_id=excluded.project_id,repository=excluded.repository,'+
  'max_files=excluded.max_files,route_grants_writes=excluded.route_grants_writes,private=excluded.private;');
 const pairs=directors.flatMap(d=>d.capabilities.map(c=>[d.id,c]));
 lines.push('delete from public.paperworld_director_capabilities_v1 where (director_id,capability_id) not in (values');
 lines.push(pairs.map(([d,c])=>' ('+lit(d)+','+lit(c)+')').join(',\n')+');');
 lines.push('insert into public.paperworld_director_capabilities_v1(director_id,capability_id) values');
 lines.push(pairs.map(([d,c])=>' ('+lit(d)+','+lit(c)+')').join(',\n'));
 lines.push(' on conflict do nothing;');
 lines.push('delete from public.paperworld_directors_v1 where id not in ('+directors.map(d=>lit(d.id)).join(',')+');');
 lines.push('delete from public.paperworld_capabilities_v1 where id not in ('+caps.map(c=>lit(c.id)).join(',')+');');
 lines.push(END);
 return lines.join('\n');
}
// A1.R2: one row per engine project, in registry order; the project must already be a Director's project_id.
function arr(list){return list.length?'array['+list.map(lit).join(',')+']::text[]':"'{}'::text[]"}
// `views` defaults to the live registry; a test passes deriveEngineViews() output to inspect a proposal (Alex-lite).
function generateEngine(views=R.ENGINE_VIEWS){
 const ids=views.engineProjectIds;
 const lines=[ENGINE_BEGIN];
 lines.push('insert into public.paperworld_engine_projects_v1(project_id,allowed_paths,test_ids,test_paths) values');
 lines.push(ids.map(id=>{const p=views.engineProjects[id];
  return ' ('+[lit(id),arr(p.allowedPaths),arr(p.testIds),arr(p.testPaths)].join(',')+')'}).join(',\n'));
 lines.push(' on conflict (project_id) do update set allowed_paths=excluded.allowed_paths,test_ids=excluded.test_ids,'+
  'test_paths=excluded.test_paths;');
 lines.push('delete from public.paperworld_engine_projects_v1 where project_id not in ('+ids.map(lit).join(',')+');');
 lines.push(ENGINE_END);
 return lines.join('\n');
}
// `members` defaults to the live registry; a test passes deriveTableMembers() output to inspect a proposal (Alex-lite).
function generateMembers(table,members=R.TABLE_MEMBERS){
 const t=MEMBER_TABLES[table];
 if(!t||!Object.hasOwn(members,table))throw Error('registry_sql_unknown_table:'+table);
 const ids=members[table];
 if(!ids.length)throw Error('registry_sql_empty_table:'+table);
 return [t.begin,
  'insert into public.'+t.list+'(director_id) values',
  ids.map(id=>' ('+lit(id)+')').join(',\n'),
  ' on conflict (director_id) do nothing;',
  'delete from public.'+t.list+' where director_id not in ('+ids.map(lit).join(',')+');',
  t.end].join('\n');
}
function current(file=FILE,begin=BEGIN,end=END){
 const text=fs.readFileSync(file,'utf8');
 const a=text.indexOf(begin),b=text.indexOf(end);
 if(a<0||b<a)throw Error('registry_sql_markers_missing');
 return {text,a,b:b+end.length};
}
const TARGETS=[{file:FILE,begin:BEGIN,end:END,gen:generate},{file:ENGINE_FILE,begin:ENGINE_BEGIN,end:ENGINE_END,gen:generateEngine},
 ...Object.entries(MEMBER_TABLES).map(([table,t])=>({file:t.file,begin:t.begin,end:t.end,gen:()=>generateMembers(table)}))];
if(require.main===module){
 const mode=process.argv[2];
 if(mode!=='--write'&&mode!=='--check'){console.error('usage: --check | --write');process.exit(2)}
 for(const t of TARGETS){
  const {text,a,b}=current(t.file,t.begin,t.end);
  const fresh=t.gen();
  if(mode==='--write'){fs.writeFileSync(t.file,text.slice(0,a)+fresh+text.slice(b));console.log('written: '+path.basename(t.file));continue}
  if(text.slice(a,b)!==fresh){console.error(path.basename(t.file)+' is stale: run node scripts/capability-registry-sql.cjs --write');process.exit(1)}
 }
 if(mode==='--check')console.log('registry SQL OK: '+R.capabilities().length+' capabilities, '+R.directors().length+' Directors, '+
  R.engineProjectIds().length+' engine projects, version '+R.REGISTRY_VERSION);
}
module.exports={generate,generateEngine,generateMembers,current,BEGIN,END,ENGINE_FILE,ENGINE_BEGIN,ENGINE_END,MEMBER_TABLES};
