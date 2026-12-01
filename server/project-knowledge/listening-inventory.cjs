'use strict';
/* Luna 2.0, L1 — Listening Mirror inventory (structure only; no AI, no network).
 * buildInventory() reads a LOCAL directory holding the public repositories
 * (mr-tanq/concerts and, optionally, mr-tanq/listening-mirror-friends) and
 * describes what the app is made of: views (tabs), Settings, modules and their
 * imports, GitHub Actions workflows (triggers, schedules, permissions, secret
 * NAMES), data files, external hosts, the Android parts and the Paperworld
 * trusted-verify contract.
 *
 * Pure: it reads the directory it is given and nothing else. Whether that
 * directory really is the named repository at the named commit is proven by
 * the CLI (scripts/listening-inventory.cjs), not here, so synthetic fixtures
 * can be used in tests.
 *
 * Privacy: data files are described through a reviewed schema ALLOWLIST
 * (listening-data-schema.cjs): a field name is written only when it is listed
 * for that exact repository and file; unknown keys are only counted, unknown
 * files keep only their shape. Never a data value, a secret value or file contents.
 *
 * Completeness: every read problem (missing required file or folder, unreadable
 * file, symlink, invalid JSON, invalid contract) is recorded in `issues`, and
 * `complete` is false. A problem never silently becomes an empty list, so
 * "could not read" is never mistaken for "the feature was removed".
 *
 * The workflow reader is a LIMITED inventory parser (names, triggers, crons,
 * declared permissions, secret names). It is not a YAML parser and it is not a
 * permission or security validator.
 * diffInventory() compares two inventories (drift); commit SHAs are not drift.
 * Deterministic: everything is sorted. */
const fs=require('node:fs'),path=require('node:path');
const {SCHEMA:DATA_SCHEMA}=require('./listening-data-schema.cjs');
const SCHEMA='paperworld-listening-inventory-v2';
// The tab names the owner sees (README "The app"); an unknown view stays unlabelled (drift).
const TAB_LABELS=Object.freeze({mirror:'Mirror',realm:'Realm',concerts:'Live',identity:'Self',archive:'Archive',tonight:'Tonight'});
// What must exist for an inventory to be complete, per repository.
const REQUIRED=Object.freeze({
 'mr-tanq/concerts':Object.freeze({files:['index.html','js/app.js','.paperworld/project.json'],dirs:['js','data','.github/workflows','scripts']}),
 'mr-tanq/listening-mirror-friends':Object.freeze({files:['index.html','js/app.js'],dirs:['js','data','.github/workflows','scripts']})
});
const sortU=a=>[...new Set(a)].sort();
const MAX_FILE=8*1024*1024;
// A reader bound to one checkout that records every problem instead of hiding it.
function reader(root){
 const issues=[];
 const note=(rel,problem)=>{issues.push({path:rel||'.',problem})};
 // lstat of EVERY path component: a symlinked folder on the way (e.g. `.github` -> elsewhere)
 // is reported at that folder and never followed. Returns null when missing.
 const stat=rel=>{
  const parts=String(rel).split('/').filter(Boolean);let cur='';
  for(let i=0;i<parts.length;i++){
   cur=cur?cur+'/'+parts[i]:parts[i];
   let s;try{s=fs.lstatSync(path.join(root,cur))}catch(e){return ['ENOENT','ENOTDIR'].includes(e.code)?null:{error:e.code||'error'}}
   if(s.isSymbolicLink())return i===parts.length-1?s:{symlinkAt:cur};
   if(i<parts.length-1&&!s.isDirectory())return null;
   if(i===parts.length-1)return s;
  }
  return null;
 };
 const ancestor=(s)=>{if(s&&s.symlinkAt){note(s.symlinkAt,'symlink');return true}return false};
 function read(rel,{required=false}={}){
  const s=stat(rel);
  if(ancestor(s))return null;
  if(!s){if(required)note(rel,'missing');return null}
  if(s.error){note(rel,'unreadable');return null}
  if(s.isSymbolicLink()){note(rel,'symlink');return null}
  if(!s.isFile()){note(rel,'not_a_file');return null}
  if(s.size>MAX_FILE){note(rel,'too_large');return null}
  try{return fs.readFileSync(path.join(root,rel),'utf8')}catch(_){note(rel,'unreadable');return null}
 }
 function entries(rel,{required=false}={}){
  const s=stat(rel);
  if(ancestor(s))return null;
  if(!s){if(required)note(rel,'missing');return null}
  if(s.error){note(rel,'unreadable');return null}
  if(s.isSymbolicLink()){note(rel,'symlink');return null}
  if(!s.isDirectory()){note(rel,'not_a_directory');return null}
  try{return fs.readdirSync(path.join(root,rel),{withFileTypes:true}).sort((a,b)=>a.name<b.name?-1:a.name>b.name?1:0)}
  catch(_){note(rel,'unreadable');return null}
 }
 // Files directly in a folder matching re; a symlinked entry is a problem, not a file.
 function list(rel,re,opts){
  const es=entries(rel,opts);if(!es)return [];
  const out=[];
  for(const e of es){if(!re.test(e.name))continue;const p=rel+'/'+e.name;
   if(e.isSymbolicLink()){note(p,'symlink');continue}
   if(e.isFile())out.push(p)}
  return out;
 }
 function walk(rel,re,out=[]){
  const es=entries(rel);if(!es)return out;
  for(const e of es){const p=rel+'/'+e.name;
   // Any symlink met while walking is reported (it may be a folder): never followed.
   if(e.isSymbolicLink()){note(p,'symlink');continue}
   if(e.isDirectory()){if(!['node_modules','.git','.source'].includes(e.name))walk(p,re,out)}else if(e.isFile()&&re.test(e.name))out.push(p)}
  return out.sort();
 }
 const isDir=rel=>{const s=stat(rel);if(ancestor(s))return false;if(s&&s.isSymbolicLink&&s.isSymbolicLink()){note(rel,'symlink');return false}return !!(s&&!s.error&&s.isDirectory&&s.isDirectory())};
 const exists=rel=>{const s=stat(rel);return !!s&&!s.symlinkAt};
 return {read,list,walk,isDir,exists,note,issues};
}
// Hosts named in source (URLs only); lower-cased, unique, sorted. XML namespaces are not hosts.
const HOST=/https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?=[/:'"`?#\s)]|$)/gi;
const NOT_HOSTS=Object.freeze(['www.w3.org']);
function hostsIn(texts){const out=[];for(const t of texts)for(const m of String(t||'').matchAll(HOST))out.push(m[1].toLowerCase());
 return sortU(out).filter(h=>!NOT_HOSTS.includes(h))}
function views(html){
 const panels=[...String(html||'').matchAll(/<section[^>]*\bid="panel-([a-z0-9-]+)"/g)].map(m=>m[1]);
 const nav=[...String(html||'').matchAll(/\bid="nav-([a-z0-9-]+)"/g)].map(m=>m[1]);
 return sortU([...panels.map(id=>'panel-'+id),...nav.map(id=>'nav-'+id)]).map(id=>{
  const key=id.replace(/^(panel|nav)-/,'');return {id,label:TAB_LABELS[key]||null};
 });
}
/* LIMITED workflow reader (inventory only): names, triggers, cron strings, the
 * declared top-level permissions and secret names. It does not resolve anchors,
 * job-level permissions, reusable workflows or expressions, and must never be
 * used to decide whether a workflow is safe. */
function workflow(file,text){
 const lines=String(text).split('\n');
 const top=/^([A-Za-z_"'-]+):(.*)$/;
 const name=(lines.find(l=>/^name:/.test(l))||'').replace(/^name:\s*/,'').replace(/^['"]|['"]$/g,'').trim()||null;
 const block=key=>{const i=lines.findIndex(l=>new RegExp('^'+key+':').test(l));if(i<0)return null;
  const inline=lines[i].slice(key.length+1).trim();const body=[];
  for(let j=i+1;j<lines.length&&!top.test(lines[j]);j++)body.push(lines[j]);
  return {inline,body}};
 const on=block('on')||block('"on"')||block("'on'");
 let triggers=[];
 if(on){
  if(on.inline){const v=on.inline.replace(/#.*$/,'').trim();triggers=v.startsWith('[')?v.slice(1,-1).split(','):[v]}
  for(const l of on.body){const m=l.match(/^ {2}([a-z_]+):/);if(m)triggers.push(m[1])}
 }
 const crons=[...String(text).matchAll(/cron:\s*['"]([^'"]+)['"]/g)].map(m=>m[1].trim());
 const perms=block('permissions');
 let permissions=null;
 if(perms){permissions=perms.inline&&!perms.inline.startsWith('#')?perms.inline.replace(/#.*$/,'').trim():
  Object.fromEntries(perms.body.map(l=>l.match(/^ {2}([a-z-]+):\s*([a-z-]+)/)).filter(Boolean).map(m=>[m[1],m[2]]).sort())}
 return {file,name,triggers:sortU(triggers.map(t=>t.trim().replace(/['"]/g,'')).filter(Boolean)),
  schedules:sortU(crons),declaredPermissions:permissions,secrets:sortU([...String(text).matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map(m=>m[1]))};
}
// Shape and allowlisted field names only.
const TS=/(^|_)(lastUpdated|updatedAt|generatedAt|requestedAt|fetchedAt|refreshedAt|catalogUpdatedAt)$/;
const shapeOf=j=>Array.isArray(j)?'array':j===null?'null':typeof j;
function dataFile(repository,file,text,note){
 let j;try{j=JSON.parse(text)}catch(_){note(file,'invalid_json');return {file,parseError:true}}
 const shape=shapeOf(j);
 const known=DATA_SCHEMA[repository]&&Object.hasOwn(DATA_SCHEMA[repository],file)?DATA_SCHEMA[repository][file]:null;
 if(shape!=='object')return {file,shape,...(known?{}:{schema:'unknown'})};
 if(!known)return {file,shape,schema:'unknown'};// a file nobody reviewed: shape only, no key names, no count
 const split=(o,allowed)=>{const k=Object.keys(o);return {names:k.filter(x=>allowed.includes(x)).sort(),unknown:k.filter(x=>!allowed.includes(x)).length}};
 const top=split(j,known.keys);
 const out={file,shape,schema:'known',keys:top.names,...(top.unknown?{unknownKeyCount:top.unknown}:{})};
 if(j.meta&&typeof j.meta==='object'&&!Array.isArray(j.meta)){
  const m=split(j.meta,known.metaKeys||[]);out.metaKeys=m.names;if(m.unknown)out.unknownMetaKeyCount=m.unknown;
 }
 out.timestampFields=sortU([...top.names.filter(k=>TS.test(k)),...(out.metaKeys||[]).filter(k=>TS.test(k)).map(k=>'meta.'+k)]);
 return out;
}
function repoInventory(dir,{repository,sha}){
 if(!Object.hasOwn(REQUIRED,repository))throw Error('unknown_repository');
 if(!/^[0-9a-f]{40}$/.test(sha||''))throw Error('bad_sha:'+repository);
 let st;try{st=fs.lstatSync(dir)}catch(_){st=null}
 if(!st||!st.isDirectory())throw Error('checkout_missing:'+repository);
 const r=reader(dir),req=REQUIRED[repository];
 for(const d of req.dirs)if(!r.isDir(d)&&!r.issues.some(i=>d===i.path||d.startsWith(i.path+'/')))r.note(d,r.exists(d)?'not_a_directory':'missing');
 const html=r.read('index.html',{required:req.files.includes('index.html')})||'';
 const appJs=r.read('js/app.js',{required:req.files.includes('js/app.js')})||'';
 const jsFiles=r.list('js',/\.m?js$/);
 const sw=r.exists('sw.js')?r.read('sw.js'):null;
 const clientTexts=[html,sw,...jsFiles.map(f=>f==='js/app.js'?appJs:r.read(f))];
 const scriptFiles=r.walk('scripts',/\.(m?js|cjs)$/).filter(f=>!/\.test\.m?js$/.test(f));
 const workflowFiles=r.list('.github/workflows',/\.ya?ml$/);
 const dataFiles=r.list('data',/\.json$/);
 let paperworld;
 if(req.files.includes('.paperworld/project.json')){
  const text=r.read('.paperworld/project.json',{required:true});
  if(text!==null){try{const c=JSON.parse(text);
   if(!c||typeof c!=='object'||c.directorId!=='listening-director'||!Array.isArray(c.allowedPaths)||!Array.isArray(c.requiredTestIds))throw Error('shape');
   paperworld={projectId:c.projectId||null,directorId:c.directorId,allowedPaths:sortU(c.allowedPaths),
    protectedPaths:sortU(c.protectedPaths||[]),requiredTestIds:sortU(c.requiredTestIds),maxFiles:c.maxFiles??null}}
   catch(_){r.note('.paperworld/project.json','invalid_contract')}}
 }
 const inv={repository,sha,
  views:views(html),
  settings:{button:/\bid="(btn-settings|settings-button)"/.test(html),
   fields:sortU([...appJs.matchAll(/<label for="([a-z0-9-]+)"/g)].map(m=>m[1]))},
  modules:jsFiles.map(f=>{const t=f==='js/app.js'?appJs:(r.read(f)||'');
   return {file:f,imports:sortU([...t.matchAll(/(?:import|export)[^'";]*?from\s*['"](\.{1,2}\/[^'"]+)['"]/g)].map(m=>path.posix.normalize(path.posix.join('js',m[1]))))}}),
  workflows:workflowFiles.map(f=>{const t=r.read(f);return t===null?{file:f,unreadable:true}:workflow(f,t)}),
  dataFiles:dataFiles.map(f=>{const t=r.read(f);return t===null?{file:f,unreadable:true}:dataFile(repository,f,t,r.note)}),
  hosts:{client:hostsIn(clientTexts),scripts:hostsIn(scriptFiles.map(f=>r.read(f)))},
  android:{companion:r.isDir('android-companion'),webWrapper:r.isDir('android-app')},
  ...(paperworld?{paperworld}:{})};
 // Problems are recorded once each, sorted; the inventory is complete only without any.
 const seen=new Set();
 inv.issues=r.issues.filter(i=>{const k=i.path+'|'+i.problem;if(seen.has(k))return false;seen.add(k);return true})
  .sort((a,b)=>(a.path+a.problem).localeCompare(b.path+b.problem));
 inv.complete=inv.issues.length===0;
 return inv;
}
/* buildInventory({concerts:{dir,sha}, friends?:{dir,sha}}) */
function buildInventory({concerts,friends=null}={}){
 if(!concerts)throw Error('concerts_required');
 const c=repoInventory(concerts.dir,{repository:'mr-tanq/concerts',sha:concerts.sha});
 const f=friends?repoInventory(friends.dir,{repository:'mr-tanq/listening-mirror-friends',sha:friends.sha}):null;
 return {schema:SCHEMA,complete:c.complete&&(!f||f.complete),concerts:c,...(f?{friends:f}:{})};
}
const incomplete=inv=>!inv||inv.schema!==SCHEMA||inv.complete!==true||['concerts','friends'].some(k=>inv[k]&&inv[k].complete!==true);
/* diffInventory(old, new) -> {valid, drift:[{repo, area, change, id}]}.
 * valid=false when either side is incomplete or of another schema: then no drift
 * (and no "no drift") can be claimed. Commit SHAs are not drift. */
function diffInventory(a,b){
 if(incomplete(a)||incomplete(b))return {valid:false,reason:incomplete(b)?'current_incomplete':'stored_incomplete',drift:[]};
 const out=[];
 const byId=(items,key)=>new Map((items||[]).map(x=>[x[key],x]));
 const cmp=(repo,area,ia,ib,key)=>{
  const A=byId(ia,key),B=byId(ib,key);
  for(const k of A.keys())if(!B.has(k))out.push({repo,area,change:'removed',id:k});
  for(const [k,v] of B)if(!A.has(k))out.push({repo,area,change:'added',id:k});
   else if(JSON.stringify(A.get(k))!==JSON.stringify(v))out.push({repo,area,change:'changed',id:k});
 };
 const set=(repo,area,xa,xb)=>{const A=new Set(xa||[]),B=new Set(xb||[]);
  for(const x of A)if(!B.has(x))out.push({repo,area,change:'removed',id:x});
  for(const x of B)if(!A.has(x))out.push({repo,area,change:'added',id:x})};
 for(const repo of ['concerts','friends']){
  const x=a[repo],y=b[repo];
  if(!x&&!y)continue;
  if(!x||!y){out.push({repo,area:'repository',change:x?'removed':'added',id:repo});continue}
  cmp(repo,'views',x.views,y.views,'id');
  if(JSON.stringify(x.settings)!==JSON.stringify(y.settings))out.push({repo,area:'settings',change:'changed',id:'settings'});
  cmp(repo,'modules',x.modules,y.modules,'file');
  cmp(repo,'workflows',x.workflows,y.workflows,'file');
  cmp(repo,'dataFiles',x.dataFiles,y.dataFiles,'file');
  set(repo,'hosts.client',x.hosts?.client,y.hosts?.client);
  set(repo,'hosts.scripts',x.hosts?.scripts,y.hosts?.scripts);
  if(JSON.stringify(x.android)!==JSON.stringify(y.android))out.push({repo,area:'android',change:'changed',id:'android'});
  if(JSON.stringify(x.paperworld||null)!==JSON.stringify(y.paperworld||null))out.push({repo,area:'paperworld',change:'changed',id:'.paperworld/project.json'});
 }
 return {valid:true,drift:out.sort((p,q)=>(p.repo+p.area+p.id+p.change).localeCompare(q.repo+q.area+q.id+q.change))};
}
module.exports=Object.freeze({buildInventory,diffInventory,SCHEMA,TAB_LABELS,REQUIRED,_internal:Object.freeze({workflow,dataFile,views,hostsIn,reader})});
