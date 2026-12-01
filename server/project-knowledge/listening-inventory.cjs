'use strict';
/* Luna 2.0, L1 — Listening Mirror inventory (structure only; no AI, no network).
 * buildInventory() reads a LOCAL checkout of the public repositories
 * (mr-tanq/concerts and, optionally, mr-tanq/listening-mirror-friends) and
 * describes what the app is made of: views (tabs), Settings, modules and their
 * imports, GitHub Actions workflows (triggers, schedules, permissions, secret
 * NAMES), data files (top-level and `meta` KEYS), external hosts, the Android
 * parts and the Paperworld trusted-verify contract.
 * Privacy: never a data VALUE (no concert, no user name, no count, no
 * timestamp), never a secret value (only names), never file contents.
 * diffInventory() compares two inventories (drift); the commit SHAs and the
 * generation details are not drift. Deterministic: everything is sorted. */
const fs=require('node:fs'),path=require('node:path');
const SCHEMA='paperworld-listening-inventory-v1';
// The tab names the owner sees (README "The app"); an unknown panel stays unlabelled (drift).
const TAB_LABELS=Object.freeze({mirror:'Mirror',realm:'Realm',concerts:'Live',identity:'Self',archive:'Archive',tonight:'Tonight'});
const sortU=a=>[...new Set(a)].sort();
const read=(dir,rel)=>{try{return fs.readFileSync(path.join(dir,rel),'utf8')}catch(_){return null}};
const list=(dir,rel,re)=>{try{return fs.readdirSync(path.join(dir,rel)).filter(f=>re.test(f)).sort()}catch(_){return []}};
const walk=(dir,rel,re,out=[])=>{
 let entries;try{entries=fs.readdirSync(path.join(dir,rel),{withFileTypes:true})}catch(_){return out}
 for(const e of entries){const p=rel?rel+'/'+e.name:e.name;
  if(e.isDirectory()){if(!['node_modules','.git','.source'].includes(e.name))walk(dir,p,re,out)}else if(re.test(e.name))out.push(p)}
 return out.sort();
};
const isDir=(dir,rel)=>{try{return fs.statSync(path.join(dir,rel)).isDirectory()}catch(_){return false}};
// Hosts named in source (URLs only); lower-cased, unique, sorted.
const HOST=/https?:\/\/([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})(?=[/:'"`?#\s)]|$)/gi;
// XML/SVG namespace URIs are not network hosts.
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
// A minimal reader for GitHub workflow files (enough for the keys we keep).
function workflow(file,text){
 const lines=String(text).split('\n');
 const top=/^([A-Za-z_-]+):(.*)$/;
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
  schedules:sortU(crons),permissions,secrets:sortU([...String(text).matchAll(/secrets\.([A-Za-z0-9_]+)/g)].map(m=>m[1]))};
}
// Keys only: what a data file is made of, never what it says.
const TS=/(^|_)(lastUpdated|updatedAt|generatedAt|requestedAt|fetchedAt|refreshedAt|catalogUpdatedAt)$/;
// A key name is kept only when it looks like a field name; an object with many keys is
// most likely a map keyed by DATA (artists, venues...): then only the count is kept.
const FIELD=/^[$A-Za-z_][A-Za-z0-9_-]{0,40}$/,MAX_KEYS=40;
function keysOf(o){const k=Object.keys(o);
 if(k.length>MAX_KEYS||k.some(x=>!FIELD.test(x)))return {keyCount:k.length};
 return {keys:k.sort()}}
function dataFile(file,text){
 let j;try{j=JSON.parse(text)}catch(_){return {file,parseError:true}}
 if(Array.isArray(j))return {file,shape:'array'};
 if(!j||typeof j!=='object')return {file,shape:typeof j};
 const top=keysOf(j);
 const metaObj=j.meta&&typeof j.meta==='object'&&!Array.isArray(j.meta)?keysOf(j.meta):null;
 const meta=metaObj?.keys||null;
 return {file,shape:'object',...top,...(metaObj?(meta?{metaKeys:meta}:{metaKeyCount:metaObj.keyCount}):{}),
  timestampFields:sortU([...(top.keys||[]).filter(k=>TS.test(k)),...(meta||[]).filter(k=>TS.test(k)).map(k=>'meta.'+k)])};
}
function modules(dir){
 return list(dir,'js',/\.m?js$/).map(f=>({file:'js/'+f,imports:sortU([...String(read(dir,'js/'+f)).matchAll(/(?:import|export)[^'";]*?from\s*['"](\.{1,2}\/[^'"]+)['"]/g)]
  .map(m=>path.posix.normalize(path.posix.join('js',m[1]))))}));
}
function repoInventory(dir,{repository,sha}){
 if(!isDir(dir,''))throw Error('checkout_missing:'+repository);
 if(!/^[0-9a-f]{40}$/.test(sha||''))throw Error('bad_sha:'+repository);
 const html=read(dir,'index.html')||'';
 const appJs=read(dir,'js/app.js')||'';
 const clientFiles=['index.html','sw.js',...list(dir,'js',/\.m?js$/).map(f=>'js/'+f)];
 const scriptFiles=walk(dir,'scripts',/\.(m?js|cjs)$/).filter(f=>!/\.test\.m?js$/.test(f));
 const contract=read(dir,'.paperworld/project.json');
 let paperworld=null;
 if(contract){try{const c=JSON.parse(contract);paperworld={projectId:c.projectId||null,directorId:c.directorId||null,
  allowedPaths:sortU(c.allowedPaths||[]),protectedPaths:sortU(c.protectedPaths||[]),requiredTestIds:sortU(c.requiredTestIds||[]),maxFiles:c.maxFiles??null}}
  catch(_){paperworld={parseError:true}}}
 return {repository,sha,
  views:views(html),
  settings:{button:/\bid="(btn-settings|settings-button)"/.test(html),
   fields:sortU([...appJs.matchAll(/<label for="([a-z0-9-]+)"/g)].map(m=>m[1]))},
  modules:modules(dir),
  workflows:list(dir,'.github/workflows',/\.ya?ml$/).map(f=>workflow('.github/workflows/'+f,read(dir,'.github/workflows/'+f))),
  dataFiles:list(dir,'data',/\.json$/).map(f=>dataFile('data/'+f,read(dir,'data/'+f))),
  hosts:{client:hostsIn(clientFiles.map(f=>read(dir,f))),scripts:hostsIn(scriptFiles.map(f=>read(dir,f)))},
  android:{companion:isDir(dir,'android-companion'),webWrapper:isDir(dir,'android-app')},
  ...(paperworld?{paperworld}:{})};
}
/* buildInventory({concerts:{dir,sha}, friends?:{dir,sha}}) */
function buildInventory({concerts,friends=null}={}){
 if(!concerts)throw Error('concerts_required');
 return {schema:SCHEMA,
  concerts:repoInventory(concerts.dir,{repository:'mr-tanq/concerts',sha:concerts.sha}),
  ...(friends?{friends:repoInventory(friends.dir,{repository:'mr-tanq/listening-mirror-friends',sha:friends.sha})}:{})};
}
/* diffInventory(old, new) -> [{repo, area, change: added|removed|changed, id}] sorted.
 * Commit SHAs are not drift (they change on every data refresh). */
function diffInventory(a,b){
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
 if((a&&a.schema)!==(b&&b.schema))out.push({repo:'*',area:'schema',change:'changed',id:String(b&&b.schema)});
 for(const repo of sortU([...Object.keys(a||{}),...Object.keys(b||{})]).filter(k=>k!=='schema')){
  const x=a&&a[repo],y=b&&b[repo];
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
 return out.sort((p,q)=>(p.repo+p.area+p.id+p.change).localeCompare(q.repo+q.area+q.id+q.change));
}
module.exports=Object.freeze({buildInventory,diffInventory,SCHEMA,TAB_LABELS,_internal:Object.freeze({workflow,dataFile,views,hostsIn})});
