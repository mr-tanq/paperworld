'use strict';
/* Paperworld Skills Engine V1 — Skill loader (read-only, offline, no AI).
 * Loads skills in the open Agent Skills format from one root directory
 * (canonical: <repo>/.github/skills). A skill is a directory <name>/ with a
 * SKILL.md and, optionally, markdown references under references/. V1 runs no
 * scripts, so any other file (scripts/, assets/, binaries) is refused.
 *
 * Fail closed: a skill that breaks ANY rule is not loaded (the catalog reports
 * why); nothing is ever partially loaded. Checks:
 *  - spec: name 1-64 chars [a-z0-9-], no leading/trailing/double hyphen, equal
 *    to its directory; description 1-1024 chars; compatibility <= 500 chars;
 *    no XML-like tags in name/description; reserved words refused;
 *  - our metadata: version, and the optional paperworld-* keys, validated;
 *  - filesystem: no symlinks anywhere (lstat), every path resolved inside the
 *    skill directory (no traversal), only SKILL.md + references/*.md, size
 *    limits per file and in total, body <= 500 lines;
 *  - references used by the body must exist; every reference file must be used.
 * Effective version = sha256 over every file the skill uses (path + bytes),
 * so changing a reference changes the version. */
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {parseFrontmatter}=require('./frontmatter.cjs');
const LIMITS=Object.freeze({skillFile:64*1024,reference:128*1024,total:512*1024,references:16,bodyLines:500,
 name:64,description:1024,compatibility:500,metaValue:500});
const NAME=/^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED=/anthropic|claude/;
const VERSION=/^\d+\.\d+(?:\.\d+)?$/;
const REF_LINK=/\]\((references\/[^)\s]+)\)/g;
const KNOWN_META=new Set(['version','paperworld-requires','paperworld-data','paperworld-project','paperworld-model','paperworld-surfaces']);
const REQUIREMENT=/^[a-z][a-z0-9-]{0,40}$/;
function fail(code){const e=new Error(code);e.code=code;throw e}
const list=v=>v===undefined?[]:String(v).split(',').map(s=>s.trim()).filter(Boolean);
function noTags(s,field){if(/<[^>]*>/.test(s))fail(field+'_contains_tags')}
function within(root,p){const r=path.relative(root,p);return r&&!r.startsWith('..')&&!path.isAbsolute(r)}
function readRegular(file,max){
 const st=fs.lstatSync(file);
 if(st.isSymbolicLink())fail('symlink_refused');
 if(!st.isFile())fail('not_a_regular_file');
 if(st.size>max)fail('file_too_large');
 return fs.readFileSync(file);
}
// Walk the skill directory with lstat only: refuse symlinks and any file that
// is not SKILL.md or references/<name>.md (V1 has no scripts or assets).
function inventory(dir){
 const files=[];
 const walk=(d,rel)=>{
  for(const ent of fs.readdirSync(d,{withFileTypes:true})){
   const p=path.join(d,ent.name),r=rel?rel+'/'+ent.name:ent.name;
   const st=fs.lstatSync(p);
   if(st.isSymbolicLink())fail('symlink_refused');
   if(st.isDirectory()){if(r!=='references')fail('unexpected_directory:'+r);walk(p,r);continue}
   if(!st.isFile())fail('not_a_regular_file');
   if(r!=='SKILL.md'&&!/^references\/[a-z0-9][a-z0-9._-]{0,63}\.md$/.test(r))fail('unexpected_file:'+r);
   files.push(r);
  }
 };
 walk(dir,'');
 return files.sort();
}
function validateMetadata(meta){
 const m=meta||{};
 for(const [k,v] of Object.entries(m)){
  if(k.startsWith('paperworld-')&&!KNOWN_META.has(k))fail('unknown_paperworld_metadata:'+k);
  if(String(v).length>LIMITS.metaValue)fail('metadata_value_too_long');
 }
 if(!VERSION.test(m.version||''))fail('metadata_version_required');
 const requires=list(m['paperworld-requires']);
 if(requires.some(r=>!REQUIREMENT.test(r)))fail('bad_requirement');
 const data=m['paperworld-data']||'general';
 if(!['general','project'].includes(data))fail('bad_data_class');
 const project=m['paperworld-project']||null;
 if(data==='project'&&!/^[a-z][a-z0-9-]{1,30}$/.test(project||''))fail('project_skill_needs_project');
 if(data==='general'&&project)fail('general_skill_has_project');
 const model=m['paperworld-model']||'strong';
 if(!['strong','light'].includes(model))fail('bad_model_tier');
 const surfaces=list(m['paperworld-surfaces']);
 if(surfaces.some(s=>!/^[a-z][a-z0-9-]{1,30}$/.test(s)))fail('bad_surface');
 return Object.freeze({version:m.version,requires:Object.freeze(requires),data,project,model,surfaces:Object.freeze(surfaces)});
}
// The skills root itself must be a real directory (not a symlink), for both
// loadSkill and loadCatalog.
function checkRoot(root){
 let st;try{st=fs.lstatSync(root)}catch(_){fail('bad_skills_root')}
 if(st.isSymbolicLink()||!st.isDirectory())fail('bad_skills_root');
}
const utf8=(bytes)=>{const t=bytes.toString('utf8');if(Buffer.from(t,'utf8').compare(bytes)!==0)fail('not_utf8');return t};
function loadSkill(root,name){
 if(typeof name!=='string'||name.length>LIMITS.name||!NAME.test(name))fail('bad_skill_name');
 if(RESERVED.test(name))fail('reserved_skill_name');
 checkRoot(root);
 const rootReal=fs.realpathSync(root);
 const dir=path.join(rootReal,name);
 const st=fs.lstatSync(dir);
 if(st.isSymbolicLink())fail('symlink_refused');
 if(!st.isDirectory())fail('not_a_directory');
 if(!within(rootReal,fs.realpathSync(dir)))fail('outside_root');
 const files=inventory(dir);
 if(!files.includes('SKILL.md'))fail('skill_md_missing');
 if(files.length-1>LIMITS.references)fail('too_many_references');
 const raw=readRegular(path.join(dir,'SKILL.md'),LIMITS.skillFile);
 const text=utf8(raw);
 const {data,body}=parseFrontmatter(text);
 for(const req of ['name','description'])if(typeof data[req]!=='string')fail('missing_'+req);
 if(data.name!==name)fail('name_must_match_directory');
 if(data.description.length<1||data.description.length>LIMITS.description)fail('bad_description_length');
 noTags(data.name,'name');noTags(data.description,'description');
 if(data.compatibility!==undefined&&data.compatibility.length>LIMITS.compatibility)fail('compatibility_too_long');
 if(body.split('\n').length>LIMITS.bodyLines)fail('body_too_long');
 const paperworld=validateMetadata(data.metadata);
 // References: exactly the files the body links to (one level, references/).
 const linked=new Set();
 for(const m of body.matchAll(REF_LINK)){
  const rel=m[1];
  if(rel.includes('..')||rel.includes('\\')||rel.includes('//'))fail('reference_traversal');
  linked.add(rel);
 }
 const refFiles=files.filter(f=>f!=='SKILL.md');
 for(const rel of linked)if(!refFiles.includes(rel))fail('reference_missing:'+rel);
 for(const rel of refFiles)if(!linked.has(rel))fail('reference_unused:'+rel);
 let total=raw.length;const references=[];
 const hash=crypto.createHash('sha256');
 const add=(rel,bytes)=>{hash.update(rel+'\0'+bytes.length+'\0');hash.update(bytes)};
 add('SKILL.md',raw);
 for(const rel of refFiles){// sorted, so the hash is stable
  const file=path.join(dir,...rel.split('/'));
  if(!within(fs.realpathSync(dir),fs.realpathSync(file)))fail('outside_root');
  const bytes=readRegular(file,LIMITS.reference);
  total+=bytes.length;if(total>LIMITS.total)fail('skill_too_large');
  references.push(Object.freeze({path:rel,text:utf8(bytes)}));
  add(rel,bytes);
 }
 return Object.freeze({name,description:data.description,license:data.license||null,
  compatibility:data.compatibility||null,metadata:data.metadata||Object.freeze({}),
  // Experimental in the spec; recorded for review, never honoured or forwarded.
  allowedToolsDeclared:data['allowed-tools']!==undefined,
  paperworld,body,references:Object.freeze(references),version:paperworld.version,
  sha256:hash.digest('hex'),files:Object.freeze(files)});
}
// Every skill under root. Broken skills are reported, never loaded.
function loadCatalog(root){
 const skills=new Map(),errors=[];
 if(!fs.existsSync(root))return Object.freeze({skills,errors:Object.freeze(errors)});
 checkRoot(root);
 for(const ent of fs.readdirSync(root,{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:1)){
  try{
   if(!ent.isDirectory()&&!ent.isSymbolicLink())fail('unexpected_file_in_root');
   const s=loadSkill(root,ent.name);skills.set(s.name,s);
  }catch(e){errors.push(Object.freeze({entry:ent.name,code:e.code||'load_failed'}))}
 }
 return Object.freeze({skills,errors:Object.freeze(errors)});
}
module.exports=Object.freeze({loadSkill,loadCatalog,LIMITS});
