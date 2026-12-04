#!/usr/bin/env node
'use strict';
// Shared Autonomy A1.3: the SQL seed of the Capability Registry is GENERATED from the JS registry
// (supabase/functions/paperworld-task-dispatch/capability-registry.mjs), never edited by hand.
//   node scripts/capability-registry-sql.cjs --check   fails if sql/paperworld_capability_registry_v1.sql is stale
//   node scripts/capability-registry-sql.cjs --write   rewrites the generated block
// Offline and deterministic: no network, no database, no clock.
const fs=require('node:fs'),path=require('node:path');
const R=require('../supabase/functions/paperworld-task-dispatch/capability-registry.mjs');
const FILE=path.join(__dirname,'..','sql','paperworld_capability_registry_v1.sql');
const BEGIN='-- BEGIN GENERATED REGISTRY (scripts/capability-registry-sql.cjs; do not edit by hand)';
const END='-- END GENERATED REGISTRY';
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
function current(){
 const text=fs.readFileSync(FILE,'utf8');
 const a=text.indexOf(BEGIN),b=text.indexOf(END);
 if(a<0||b<a)throw Error('registry_sql_markers_missing');
 return {text,a,b:b+END.length};
}
if(require.main===module){
 const mode=process.argv[2];
 const {text,a,b}=current();
 const fresh=generate();
 if(mode==='--write'){fs.writeFileSync(FILE,text.slice(0,a)+fresh+text.slice(b));console.log('registry SQL written');}
 else if(mode==='--check'){
  if(text.slice(a,b)!==fresh){console.error('registry SQL is stale: run node scripts/capability-registry-sql.cjs --write');process.exit(1)}
  console.log('registry SQL OK: '+R.capabilities().length+' capabilities, '+R.directors().length+' Directors, version '+R.REGISTRY_VERSION);
 }else{console.error('usage: --check | --write');process.exit(2)}
}
module.exports={generate,current,BEGIN,END};
