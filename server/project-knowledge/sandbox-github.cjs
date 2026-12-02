'use strict';
/* Luna 2.0, L7 — Sandbox Inspector: a FAKE GitHub for Listening Mirror (pure Node; no I/O, no network).
 * Listening Mirror saves every decision by committing data/*.json to its GitHub repository
 * (js/github-transaction.js: repo -> ref -> commit -> contents -> trees -> commits -> PATCH ref;
 * js/github-api.js: contents GET/PUT). In the sandbox those calls are answered HERE, in memory,
 * from the synthetic fixture repository. Nothing is forwarded anywhere: the real api.github.com
 * is never contacted, so no production write is possible.
 *  - Only the synthetic repository (sandbox-fixtures SANDBOX_GITHUB) with the synthetic token is
 *    served; any other repository or token gets 404/401, like GitHub.
 *  - Conflicts behave like GitHub: a stale ref update gets 422, a stale contents sha gets 409.
 *  - Every write is logged (method, endpoint kind, changed paths, message): reproducible evidence.
 *  - The app's Pages copy of data/*.json and its raw.githubusercontent.com schedule refresh are
 *    served from the repository HEAD (the sandbox has no CDN delay; documented, not hidden). */
const crypto=require('node:crypto');
const sha1=s=>crypto.createHash('sha1').update(s).digest('hex');
const DATA_PATH=/^data\/[a-z0-9-]+(\/[a-z0-9-]+)?\.json$/i;

function createFakeGithub({owner,repo,token,files,branch='main',clock=()=>Date.now()}){
 if(!owner||!repo||!token)throw Error('sandbox_github_config');
 const commits=new Map(),trees=new Map(),blobs=new Map();
 const log=[];
 let seq=0;
 const store=content=>{const s=sha1('blob '+content);blobs.set(s,content);return s};
 const tree=map=>{const s=sha1('tree '+(++seq)+JSON.stringify(Object.entries(map).sort()));trees.set(s,{...map});return s};
 const text=v=>JSON.stringify(v,null,2)+'\n';
 // path -> blob sha
 const initial={};for(const [p,v] of Object.entries(files||{})){if(!DATA_PATH.test(p))throw Error('sandbox_github_path:'+p);initial[p]=store(text(v))}
 const rootCommit=sha1('commit root '+JSON.stringify(Object.entries(initial).sort()));
 commits.set(rootCommit,{tree:tree(initial),parents:[],message:'sandbox fixtures'});
 let head=rootCommit;
 const filesAt=c=>trees.get(commits.get(c).tree);
 const json=(status,body)=>({status,headers:{'content-type':'application/json'},body:JSON.stringify(body)});
 const err=(status,message)=>json(status,{message,documentation_url:'https://docs.github.com/rest'});
 const b64=s=>Buffer.from(s,'utf8').toString('base64').replace(/.{60}/g,'$&\n');
 const parse=body=>{try{return JSON.parse(body||'{}')}catch{return null}};

 /* One API request: {method, url, headers, body}. Returns {status, headers, body}. */
 function handle({method,url,headers={},body}){
  const u=new URL(url);
  const auth=headers.authorization||headers.Authorization||'';
  if(u.hostname!=='api.github.com')return err(404,'Not Found');
  const prefix=`/repos/${owner}/${repo}`;
  const path=decodeURIComponent(u.pathname);
  if(!path.startsWith(prefix+'/')&&path!==prefix){log.push({method,kind:'refused',reason:'other_repository'});return err(404,'Not Found')}
  if(auth!=='Bearer '+token){log.push({method,kind:'refused',reason:'bad_credentials'});return err(401,'Bad credentials')}
  const rest=path.slice(prefix.length).replace(/^\//,'');
  const m=String(method||'GET').toUpperCase();
  if(m==='GET'&&rest==='')return json(200,{full_name:`${owner}/${repo}`,default_branch:branch,private:true});
  if(m==='GET'&&rest===`git/ref/heads/${branch}`)return json(200,{ref:`refs/heads/${branch}`,object:{sha:head,type:'commit'}});
  let r;
  if(m==='GET'&&(r=rest.match(/^git\/commits\/([0-9a-f]{40})$/))){
   const c=commits.get(r[1]);if(!c)return err(404,'Not Found');
   return json(200,{sha:r[1],tree:{sha:c.tree},parents:c.parents.map(sha=>({sha})),message:c.message});
  }
  if(m==='GET'&&(r=rest.match(/^contents\/(.+)$/))){
   const ref=u.searchParams.get('ref')||head;
   if(!commits.has(ref))return err(404,'No commit found for the ref');
   const f=filesAt(ref)[r[1]];if(!f)return err(404,'Not Found');
   return json(200,{type:'file',encoding:'base64',path:r[1],sha:f,content:b64(blobs.get(f))});
  }
  if(m==='POST'&&rest==='git/trees'){
   const q=parse(body);const base=q&&trees.get(q.base_tree);
   if(!q||!base||!Array.isArray(q.tree))return err(422,'Invalid tree');
   const next={...base};
   for(const t of q.tree){
    if(!DATA_PATH.test(t?.path||'')||t.mode!=='100644'||t.type!=='blob'||typeof t.content!=='string')return err(422,'Invalid tree entry');
    try{JSON.parse(t.content)}catch{return err(422,'Invalid tree entry')}
    next[t.path]=store(t.content);
   }
   return json(201,{sha:tree(next)});
  }
  if(m==='POST'&&rest==='git/commits'){
   const q=parse(body);
   if(!q||!trees.has(q.tree)||!Array.isArray(q.parents)||q.parents.length!==1||!commits.has(q.parents[0])||typeof q.message!=='string')return err(422,'Invalid commit');
   const s=sha1('commit '+(++seq)+q.tree+q.parents[0]+q.message);
   commits.set(s,{tree:q.tree,parents:q.parents,message:q.message.slice(0,200)});
   return json(201,{sha:s});
  }
  if(m==='PATCH'&&rest===`git/refs/heads/${branch}`){
   const q=parse(body);const c=q&&commits.get(q.sha);
   if(!c)return err(422,'Reference update failed');
   // Fast-forward only (force:false), like GitHub: a commit on a stale parent is a conflict.
   if(c.parents[0]!==head){log.push({method:m,kind:'conflict',message:c.message});return err(422,'Update is not a fast forward')}
   const before=filesAt(head),after=trees.get(c.tree);
   const changed=Object.keys(after).filter(p=>before[p]!==after[p]).sort();
   head=q.sha;
   log.push({method:m,kind:'commit',paths:changed,message:c.message,at:new Date(clock()).toISOString()});
   return json(200,{ref:`refs/heads/${branch}`,object:{sha:head,type:'commit'}});
  }
  if(m==='PUT'&&(r=rest.match(/^contents\/(.+)$/))){
   const q=parse(body);const cur=filesAt(head)[r[1]];
   if(!q||!DATA_PATH.test(r[1])||typeof q.content!=='string')return err(422,'Invalid request');
   if((cur||null)!==(q.sha||null)){log.push({method:m,kind:'conflict',message:String(q.message||'').slice(0,200)});return err(409,'sha does not match')}
   const content=Buffer.from(q.content,'base64').toString('utf8');
   try{JSON.parse(content)}catch{return err(422,'Invalid content')}
   const next={...filesAt(head),[r[1]]:store(content)};
   const s=sha1('commit '+(++seq)+r[1]);
   commits.set(s,{tree:tree(next),parents:[head],message:String(q.message||'').slice(0,200)});head=s;
   log.push({method:m,kind:'commit',paths:[r[1]],message:String(q.message||'').slice(0,200),at:new Date(clock()).toISOString()});
   return json(200,{content:{path:r[1],sha:next[r[1]]},commit:{sha:s}});
  }
  log.push({method:m,kind:'refused',reason:'unsupported_endpoint'});
  return err(404,'Not Found');
 }
 // The current HEAD contents of one data file (parsed), or null.
 function read(path){const f=filesAt(head)[path];return f?JSON.parse(blobs.get(f)):null}
 function raw(path){const f=filesAt(head)[path];return f?blobs.get(f):null}
 return Object.freeze({handle,read,raw,writes:()=>log.filter(x=>x.kind==='commit').map(x=>({...x})),
  log:()=>log.map(x=>({...x})),head:()=>head});
}
module.exports=Object.freeze({createFakeGithub});
