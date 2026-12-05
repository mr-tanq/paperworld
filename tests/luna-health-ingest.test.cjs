'use strict';
// Luna 2.0, L4: the paperworld-luna-health Edge Function — only VERIFIED artifacts of the approved
// workflows on main are ingested. Synthetic GitHub, storage and database (no network, no AI).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),zlib=require('node:zlib'),crypto=require('node:crypto');
const {build,OUT}=require('../scripts/build-luna-contract-bundle.cjs');
const {validateReport:cjsValidate}=require('../server/project-knowledge/luna-report-contract.cjs');
const {evaluateHealth}=require('../server/project-knowledge/listening-health.cjs');
const {runInspection}=require('../scripts/luna-inspector.cjs');
const load=()=>import('../supabase/functions/paperworld-luna-health/index.mjs');
const OWNER='11111111-1111-4111-8111-111111111111',OTHER='22222222-2222-4222-8222-222222222222';
const SECRET='s'.repeat(48),SHA='a'.repeat(40),T0=Date.parse('2026-12-02T10:00:00.000Z'),REPO_ID=77;
const iso=ms=>new Date(ms).toISOString();
const sha256=b=>crypto.createHash('sha256').update(b).digest('hex');
// ---------- synthetic artifacts ----------
function zip(members,{deflate=false}={}){
 const locals=[],centrals=[];let off=0;
 for(const [name,data] of members){
  const n=Buffer.from(name),raw=Buffer.from(data),body=deflate?zlib.deflateRawSync(raw):raw;
  const l=Buffer.alloc(30);l.writeUInt32LE(0x04034b50,0);l.writeUInt16LE(20,4);l.writeUInt16LE(deflate?8:0,8);
  l.writeUInt32LE(body.length,18);l.writeUInt32LE(raw.length,22);l.writeUInt16LE(n.length,26);
  const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(deflate?8:0,10);
  c.writeUInt32LE(body.length,20);c.writeUInt32LE(raw.length,24);c.writeUInt16LE(n.length,28);c.writeUInt32LE(off,42);
  locals.push(l,n,body);centrals.push(c,n);off+=30+n.length+body.length;
 }
 const cd=Buffer.concat(centrals),e=Buffer.alloc(22);e.writeUInt32LE(0x06054b50,0);e.writeUInt16LE(members.length,8);e.writeUInt16LE(members.length,10);
 e.writeUInt32LE(cd.length,12);e.writeUInt32LE(off,16);
 return Buffer.concat([...locals,cd,e]);
}
const noBrowser={launch:async()=>{throw Error('no browser')}};
async function l3Report(at=T0){
 return runInspection({chromium:noBrowser,devices:{},targets:['concerts'],views:{concerts:[{id:'mirror'}]},deployment:{},provenance:{},now:iso(at)});
}
function l2Report(at=T0){
 const h=evaluateHealth({now:iso(at),inventory:null,files:{},runs:{},drift:null});
 h.sources={concerts:{repository:'mr-tanq/concerts',sha:SHA,proven:true},friends:{repository:'mr-tanq/listening-mirror-friends',sha:SHA,proven:true}};
 return h;
}
// ---------- a synthetic GitHub + storage + Supabase ----------
const WF={'luna-data-health.yml':{id:501,artifact:'luna-data-health',member:'luna-data-health.json'},'luna-app-inspector.yml':{id:502,artifact:'luna-app-inspection',member:'luna-app-inspection.json'}};
function run(file,id,o={}){
 return {id,workflow_id:WF[file].id,path:'.github/workflows/'+file,head_branch:'main',event:'workflow_dispatch',status:'completed',conclusion:'success',
  repository:{full_name:'mr-tanq/paperworld',id:REPO_ID},head_repository:{full_name:'mr-tanq/paperworld',id:REPO_ID},run_attempt:1,head_sha:SHA,
  created_at:iso(T0-60000),run_started_at:iso(T0-60000),updated_at:iso(T0+60000),...o};
}
async function world(o={}){
 const reports={'luna-data-health.yml':o.l2??JSON.stringify(l2Report()),'luna-app-inspector.yml':o.l3??JSON.stringify(await l3Report())};
 const runs=o.runs||{'luna-data-health.yml':[run('luna-data-health.yml',9001)],'luna-app-inspector.yml':[run('luna-app-inspector.yml',9002)]};
 const zips={};
 const zipOf=file=>zips[file]??=(o.zip?o.zip(file):zip([[WF[file].member,reports[file]]],{deflate:file==='luna-app-inspector.yml'}));
 const calls=[],rpc=[],stored={};let now=T0+120000;
 const fileOf=id=>Object.keys(runs).find(f=>runs[f].some(x=>x.id===id));
 const art=(file,r)=>({id:r.id+100,name:WF[file].artifact,expired:false,size_in_bytes:2000,
  created_at:iso(T0+30000),updated_at:iso(T0+31000),expires_at:iso(T0+7*86400000),digest:'sha256:'+sha256(zipOf(file)),
  workflow_run:{id:r.id,head_sha:r.head_sha,head_branch:'main',repository_id:REPO_ID,head_repository_id:REPO_ID}});
 const fetcher=async(url,init={})=>{
  if(o.tick)now+=o.tick;
  const method=init.method||'GET';calls.push({method,url,auth:!!(init.headers&&(init.headers.Authorization||init.headers.authorization))});
  const j=(status,body)=>({ok:status>=200&&status<300,status,json:async()=>body,headers:{get:()=>null}});
  if(url==='https://jrevhzvrgenucuozjowm.supabase.co/auth/v1/user')return init.headers.Authorization==='Bearer owner-token-0123456789'?j(200,{id:o.user||OWNER}):j(401,{});
  if(url==='https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/rpc/paperworld_luna_begin_ingest_v1'){
   rpc.push({gate:JSON.parse(init.body)});
   return o.gate?j(400,{message:o.gate}):j(200,o.gateBody||{state:'allowed',known:o.known||[]});
  }
  if(url==='https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/rpc/paperworld_luna_ingest_v1'){
   const b=JSON.parse(init.body);rpc.push(b);
   if(o.dbError)return j(400,{message:o.dbError});
   stored[b.p_meta.workflow+'#'+b.p_meta.run_id+'#'+b.p_meta.run_attempt]=b.p_meta;
   return j(200,{state:o.dbState||'applied',inspection_id:crypto.randomUUID()});
  }
  if(url==='https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/rpc/paperworld_luna_reconcile_diagnostics_v1'){
   assert.deepEqual(JSON.parse(init.body),{p_owner:OWNER});
   return j(200,o.pendingDiagnostics||[]);
  }
  if(url==='https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/rpc/paperworld_luna_pipeline_begin_v1'){
   rpc.push({begin:JSON.parse(init.body)});
   if(o.beginError)return j(400,{message:o.beginError});
   return j(200,o.claim||{state:'claimed',day:'2026-12-02',attempt:1,revision:0,stored:{data_health:null,app_inspection:null}});
  }
  if(url==='https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/rpc/paperworld_luna_pipeline_active_v1'){
   const b=JSON.parse(init.body);rpc.push({active:b});
   return j(200,typeof o.active==='function'?o.active(rpc.filter(x=>x.active).length):o.active??true);
  }
  if(url==='https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/rpc/paperworld_luna_pipeline_stored_v1'){
   const b=JSON.parse(init.body);rpc.push({storedq:b});
   const m=stored[b.p_workflow+'#'+b.p_run_id+'#'+b.p_run_attempt];
   const applied=(o.dbState||'applied')==='applied';
   const KIND={'luna-data-health.yml':'data_health','luna-app-inspector.yml':'app_inspection'}[b.p_workflow];
   const row=m?{found:true,kind:KIND,workflow:b.p_workflow,run_id:b.p_run_id,run_attempt:b.p_run_attempt,event:m.event,
     artifact_sha256:m.artifact_sha256,report_sha256:m.report_sha256,artifact_digest_verified:m.artifact_digest_verified,applied,usable:applied&&m.artifact_digest_verified}
    :o.known?{found:true,kind:KIND,workflow:b.p_workflow,run_id:b.p_run_id,run_attempt:b.p_run_attempt,event:'schedule',
     artifact_sha256:'e'.repeat(64),report_sha256:'d'.repeat(64),artifact_digest_verified:true,applied:true,usable:true}:{found:false};
   return j(200,o.storedRow?o.storedRow(row,b):row);
  }
  if(url==='https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/rpc/paperworld_luna_pipeline_finish_v1'){
   const b=JSON.parse(init.body);rpc.push({finish:b});
   return j(200,o.finishBody||{state:'recorded',day_state:'waiting'});
  }
  if(url.startsWith('https://storage.blob.core.windows.net/')||url.startsWith('https://evil.example/')){
   const file=decodeURIComponent(url.split('/').pop());
   if(o.slowStorage)now+=o.slowStorage;
   if(o.storage2)return o.storage2(file);
   return new Response(zipOf(file),{status:200});
  }
  const m=/^https:\/\/api\.github\.com\/repos\/mr-tanq\/paperworld(\/.*)$/.exec(url);
  if(!m)return j(404,{});
  const p=m[1];
  let r;
  if((r=/^\/actions\/workflows\/([a-z-]+\.yml)$/.exec(p)))return j(200,{id:WF[r[1]].id,path:'.github/workflows/'+r[1],state:'active',...(o.workflow||{})});
  if((r=/^\/actions\/workflows\/([a-z-]+\.yml)\/runs\?branch=main&status=success&per_page=([15])$/.exec(p)))return j(200,{workflow_runs:runs[r[1]].slice(0,Number(r[2]))});
  if((r=/^\/actions\/workflows\/([a-z-]+\.yml)\/runs\?branch=main&event=schedule&per_page=3$/.exec(p))){
   if(o.scheduleListError)return j(500,{});
   return j(200,{workflow_runs:(o.scheduled||runs)[r[1]]||[]});
  }
  if((r=/^\/actions\/runs\/(\d+)\/attempts\/(\d+)\/jobs\?per_page=30$/.exec(p))){
   const x=runs[fileOf(+r[1])].find(y=>y.id===+r[1]);
   const job=c=>({run_id:x.id,run_attempt:x.run_attempt,head_sha:x.head_sha,status:'completed',conclusion:c});
   return j(200,{jobs:(o.jobs||['success']).map(c=>typeof c==='string'?job(c):{...job('success'),...c})});
  }
  if((r=/^\/actions\/runs\/(\d+)\/attempts\/(\d+)$/.exec(p))){
   const x=runs[fileOf(+r[1])].find(y=>y.id===+r[1]);
   return j(200,{...x,...(o.attempt||{})});
  }
  if((r=/^\/compare\/([0-9a-f]{40})\.\.\.main$/.exec(p)))return j(200,o.compare||{status:'ahead',behind_by:0});
  if((r=/^\/actions\/runs\/(\d+)\/artifacts\?per_page=100$/.exec(p))){
   const id=+r[1],file=fileOf(id),rr=runs[file].find(x=>x.id===id);
   return j(200,{artifacts:o.artifacts?o.artifacts(art(file,rr)):[art(file,rr)]});
  }
  if((r=/^\/actions\/artifacts\/(\d+)\/zip$/.exec(p))){
   const file=fileOf(+r[1]-100)||Object.keys(WF)[1];
   return {ok:false,status:302,headers:{get:k=>k==='location'?(o.storage||'https://storage.blob.core.windows.net/a/')+encodeURIComponent(file):null}};
  }
  return j(404,{});
 };
 const env={PAPERWORLD_OWNER_ID:OWNER,PAPERWORLD_DISPATCH_TRIGGER_SECRET:SECRET,SUPABASE_SERVICE_ROLE_KEY:'eyJ'+'x'.repeat(40),GITHUB_COPILOT_USER_TOKEN:'ghp_'+'y'.repeat(36),...(o.env||{})};
 const {createLunaHealth}=await load();
 const fn=createLunaHealth({environment:k=>env[k],fetcher,clock:()=>now});
 const call=(body={action:'ingest'},auth='Bearer owner-token-0123456789',method='POST')=>fn.handle(new Request('https://fn.example/',{method,
  headers:{authorization:auth,'content-type':'application/json',origin:'https://mr-tanq.github.io'},...(method==='POST'?{body:typeof body==='string'?body:JSON.stringify(body)}:{})}));
 const scheduledCall=(auth='Bearer '+SECRET,body={action:'ingest',source:'schedule'},headers={})=>fn.handle(new Request('https://fn.example/',{method:'POST',
  headers:{authorization:auth,'content-type':'application/json',...headers},body:JSON.stringify(body)}));
 return {call,scheduledCall,calls,get rpc(){return rpc.filter(x=>!x.gate&&!x.begin&&!x.finish&&!x.active&&!x.storedq)},get active(){return rpc.filter(x=>x.active)},get storedq(){return rpc.filter(x=>x.storedq)},get gate(){return rpc.filter(x=>x.gate)},
  get begin(){return rpc.filter(x=>x.begin)},get finish(){return rpc.filter(x=>x.finish).map(x=>x.finish)},fn,zipOf};
}
const results=async res=>{assert.equal(res.status,200);return (await res.json()).results};
const INSPECTOR='luna-app-inspector.yml',only=(o={})=>({runs:{'luna-data-health.yml':[],[INSPECTOR]:[run(INSPECTOR,9002,o)]}});

test('the Edge Function uses the SAME shared contract as the producers (generated bundle is current)',async()=>{
 assert.equal(fs.readFileSync(OUT,'utf8'),build(),'run: node scripts/build-luna-contract-bundle.cjs');
 const {validateReport}=await import('../supabase/functions/paperworld-luna-health/contract.mjs');
 const l3=await l3Report(),l2=l2Report();
 assert.equal(validateReport(l3),true);assert.equal(validateReport(l2),true);
 for(const bad of [{...l3,checks:[{...l3.checks[0],reason:'fresh'},...l3.checks.slice(1)]},{...l2,extra:1},{...l3,sources:{}}]){
  assert.throws(()=>validateReport(bad),/bad_report/);assert.throws(()=>cjsValidate(bad),/bad_report/);
 }
});
test('happy path: verified run attempts of both approved workflows are ingested with exact provenance; GitHub is read-only',async()=>{
 const w=await world();
 const r=await results(await w.call());
 assert.deepEqual(r.map(x=>[x.workflow,x.runId,x.state]),[['luna-data-health.yml',9001,'applied'],[INSPECTOR,9002,'applied']]);
 assert.equal(w.rpc.length,2);assert.deepEqual(w.gate,[{gate:{p_owner:OWNER}}],'one rate-limit check first');
 const m=w.rpc[1].p_meta;
 assert.deepEqual(Object.keys(m).sort(),['artifact_bytes','artifact_created_at','artifact_digest_verified','artifact_id','artifact_sha256','event',
  'head_branch','head_sha','report_bytes','report_sha256','repository','run_attempt','run_id','run_started_at','run_updated_at','workflow']);
 assert.equal(m.workflow,INSPECTOR);assert.equal(m.run_id,9002);assert.equal(m.run_attempt,1);assert.equal(m.artifact_id,9102);assert.equal(m.head_sha,SHA);
 assert.equal(m.artifact_created_at,iso(T0+30000));assert.equal(m.run_started_at,iso(T0-60000));
 assert.equal(m.artifact_sha256,sha256(w.zipOf(INSPECTOR)));assert.equal(m.artifact_digest_verified,true,'GitHub digest matched');
 const bytes=Buffer.from(JSON.stringify(w.rpc[1].p_report));
 assert.equal(m.report_bytes,bytes.length);assert.equal(m.report_sha256,sha256(bytes),'digest of the exact report bytes');
 assert.equal(w.rpc[0].p_owner,OWNER);assert.equal(w.rpc[0].p_report.kind,'data_health');
 const gh=w.calls.filter(c=>c.url.startsWith('https://api.github.com/'));
 assert.ok(gh.length>0&&gh.every(c=>c.method==='GET'&&c.auth),'GitHub: GET only');
 assert.ok(gh.every(c=>c.url.startsWith('https://api.github.com/repos/mr-tanq/paperworld/')),'this repository only');
 assert.ok(gh.some(c=>c.url.endsWith('/actions/runs/9002/attempts/1')),'the exact attempt is read');
 const storage=w.calls.filter(c=>c.url.includes('blob.core.windows.net'));assert.equal(storage.length,2);assert.ok(storage.every(c=>!c.auth),'no credentials to the storage host');
 assert.deepEqual([...new Set(w.calls.map(c=>new URL(c.url).hostname))].sort(),['api.github.com','jrevhzvrgenucuozjowm.supabase.co','storage.blob.core.windows.net'],
  'no other service is contacted (no AI, no notification)');
});
test('owner authorization is server-side and fails closed: PAPERWORLD_OWNER_ID is required and must equal the verified session',async()=>{
 for(const v of [undefined,'','not-a-uuid']){
  const w=await world({env:{PAPERWORLD_OWNER_ID:v}});const r=await w.call();
  assert.equal(r.status,503,String(v));assert.deepEqual(await r.json(),{error:'owner_not_configured'});
  assert.equal(w.calls.length,0,'nothing is contacted without a configured owner');
 }
 // a valid Supabase session of ANOTHER user is not authorization to use the shared GitHub token
 let w=await world({user:OTHER});let r=await w.call();assert.equal(r.status,403);assert.deepEqual(await r.json(),{error:'owner_only'});
 assert.equal(w.calls.filter(c=>c.url.includes('api.github.com')).length,0);assert.equal(w.gate.length,0);
 w=await world({env:{PAPERWORLD_OWNER_ID:OWNER.toUpperCase()}});assert.equal((await w.call()).status,200);
 w=await world({env:{GITHUB_COPILOT_USER_TOKEN:''}});assert.equal((await w.call()).status,503);
 w=await world({env:{SUPABASE_SERVICE_ROLE_KEY:''}});assert.equal((await w.call()).status,503);
 w=await world();
 assert.equal((await w.call(undefined,'Bearer wrong-token-0123456789')).status,401);
 assert.equal((await w.call(undefined,'')).status,401);
 assert.equal((await w.call({action:'ingest',force:true})).status,400);
 assert.equal((await w.call({action:'delete'})).status,400);
 assert.equal((await w.call('not json')).status,400);
 assert.equal((await w.call(undefined,undefined,'GET')).status,405);
 assert.equal(w.rpc.length,0,'nothing ingested');assert.equal(w.gate.length,0,'unauthenticated calls never reach the gate');
});
test('already stored run attempts are skipped BEFORE any download; older runs cannot starve newer ones',async()=>{
 const old=[1,2,3,4].map(i=>run(INSPECTOR,9010+i,{run_started_at:iso(T0-60000-i*1000)}));
 const known=old.map(x=>({workflow:INSPECTOR,run_id:x.id,run_attempt:1}));
 // each request costs 4 s: without skipping, the 4 old runs would use the whole budget
 const w=await world({tick:4000,known,runs:{'luna-data-health.yml':[],[INSPECTOR]:[...old,run(INSPECTOR,9002)]}});
 const r=await results(await w.call());
 assert.deepEqual(r.filter(x=>x.state==='already_stored').map(x=>x.runId).sort(),[9011,9012,9013,9014]);
 assert.deepEqual(r.find(x=>x.runId===9002),{workflow:INSPECTOR,runId:9002,state:'applied'},'the newest run is ingested');
 assert.ok(!w.calls.some(c=>/\/actions\/runs\/901[1-4]\//.test(c.url)),'no attempt, artifact or download request for stored runs');
 assert.equal(w.calls.filter(c=>c.url.includes('blob.core.windows.net')).length,1);
 // the same attempt number of ANOTHER run, or another attempt of the same run, is not skipped
 const w2=await world({known:[{workflow:INSPECTOR,run_id:9002,run_attempt:2},{workflow:'luna-data-health.yml',run_id:9002,run_attempt:1}],...only()});
 assert.equal((await results(await w2.call()))[0].state,'applied');
 // a malformed list from the database: fail closed, no GitHub request
 for(const gateBody of [{state:'allowed'},{state:'allowed',known:[{workflow:'evil.yml',run_id:1,run_attempt:1}]},{state:'denied',known:[]}]){
  const w3=await world({gateBody});const res=await w3.call();
  assert.equal(res.status,503);assert.equal(w3.calls.filter(c=>c.url.includes('api.github.com')).length,0);
 }
});
test('one deadline for everything: workflows get a fair share; database RPCs are inside the deadline',async()=>{
 // the data-health workflow has 5 slow runs; the inspector's run still gets its share of the budget
 const five=[1,2,3,4,5].map(i=>run('luna-data-health.yml',9100+i,{run_started_at:iso(T0-60000+i*1000)}));
 let w=await world({tick:2500,runs:{'luna-data-health.yml':five,[INSPECTOR]:[run(INSPECTOR,9002)]}});
 let r=await results(await w.call());
 assert.equal(r.find(x=>x.runId===9002).state,'applied','not starved by the other workflow: '+JSON.stringify(r));
 assert.ok(r.some(x=>x.workflow==='luna-data-health.yml'&&x.state==='deferred'));
 // the download takes the rest of the budget: the ingest RPC is NOT sent after the deadline
 w=await world({slowStorage:46000,...only()});
 r=await results(await w.call());
 assert.deepEqual(r,[{workflow:INSPECTOR,runId:9002,state:'rejected',error:'time_budget_exhausted'}]);
 assert.equal(w.rpc.length,0,'no database write after the deadline');
});
test('rate limit: the database gate is checked BEFORE any GitHub request',async()=>{
 let w=await world({gate:'luna_rate_limited'});let r=await w.call();
 assert.equal(r.status,429);assert.deepEqual(await r.json(),{error:'rate_limited'});
 assert.equal(w.calls.filter(c=>c.url.includes('api.github.com')).length,0);assert.equal(w.rpc.length,0);
 w=await world({gate:'something else'});r=await w.call();assert.equal(r.status,503);assert.equal(w.calls.filter(c=>c.url.includes('api.github.com')).length,0);
});
test('bounded execution: a time budget defers the remaining runs cleanly; GitHub requests are capped',async()=>{
 const {LIMITS}=await load();
 const five=f=>[1,2,3,4,5].map(i=>run(f,9000+i+(f===INSPECTOR?10:0),{run_started_at:iso(T0-60000+i*1000)}));
 // every request costs 2 s of the 45 s budget
 let w=await world({tick:2000,runs:{'luna-data-health.yml':five('luna-data-health.yml'),[INSPECTOR]:five(INSPECTOR)}});
 const r=await results(await w.call());
 assert.equal(r.length,10);
 assert.ok(r.some(x=>x.state==='deferred'&&x.error==='time_budget_exhausted'),JSON.stringify(r));
 assert.ok(r.every(x=>['applied','deferred','rejected'].includes(x.state)));
 assert.ok(w.calls.length<=30,'stopped early: '+w.calls.length);
 // without the clock moving: 2 x 5 runs stay inside the request cap
 w=await world({runs:{'luna-data-health.yml':five('luna-data-health.yml'),[INSPECTOR]:five(INSPECTOR)},
  l2:JSON.stringify(l2Report()),dbState:'duplicate'});
 await results(await w.call());
 assert.ok(w.calls.filter(c=>c.url.startsWith('https://api.github.com/')).length<=LIMITS.githubRequests);
});
test('run identity: approved workflow, main, manual dispatch or schedule, success, this repository, commit on main',async()=>{
 const cases=[
  ['another branch',{head_branch:'feature'}],['a push run',{event:'push'}],['a pull request run',{event:'pull_request'}],
  ['a workflow_run run',{event:'workflow_run'}],['a repository_dispatch run',{event:'repository_dispatch'}],['wrong case',{event:'Schedule'}],
  ['another workflow file',{path:'.github/workflows/evil.yml'}],['another workflow id',{workflow_id:999}],
  ['a fork (name)',{head_repository:{full_name:'someone/paperworld',id:REPO_ID}}],['a fork (id)',{head_repository:{full_name:'mr-tanq/paperworld',id:5}}],
  ['failed',{conclusion:'failure'}],['still running',{status:'in_progress'}],['bad sha',{head_sha:'abc'}],['bad attempt',{run_attempt:0}],
  ['times reversed',{updated_at:iso(T0-120000)}]];
 for(const [why,o] of cases){
  const w=await world(only(o));
  const r=await results(await w.call());
  assert.deepEqual(r,[{workflow:INSPECTOR,runId:9002,state:'rejected',error:'run_identity_not_verified'}],why);assert.equal(w.rpc.length,0,why);
 }
 for(const cmp of [{status:'behind',behind_by:3},{status:'diverged',behind_by:1}]){
  const w=await world({compare:cmp,...only()});const r=await results(await w.call());assert.equal(r[0].error,'run_commit_not_on_main');assert.equal(w.rpc.length,0);
 }
 const w=await world({workflow:{state:'disabled_manually'}});
 const r=await results(await w.call());assert.ok(r.every(x=>x.error==='workflow_not_approved'));assert.equal(w.rpc.length,0);
});
test('run attempt: GitHub\'s record of the EXACT attempt must agree',async()=>{
 for(const [why,attempt] of [['another commit',{head_sha:'b'.repeat(40)}],['another attempt',{run_attempt:2}],['attempt failed',{conclusion:'failure'}],
  ['another run',{id:1}],['attempt on another branch',{head_branch:'x'}],['attempt with another event',{event:'schedule'}]]){
  const w=await world({...only(),attempt});const r=await results(await w.call());
  assert.equal(r[0].error,'run_attempt_not_verified',why);assert.equal(w.rpc.length,0,why);
 }
 // the attempt's own times bound the artifact and the report
 const w=await world({...only({run_attempt:2}),attempt:{run_started_at:iso(T0+20*60000),updated_at:iso(T0+22*60000)}});
 const r=await results(await w.call());assert.equal(r[0].error,'artifact_missing_or_ambiguous','an artifact from before this attempt does not count');
});
test('artifact provenance: this attempt, commit, branch and repository; GitHub digest; expiry; streamed size limit',async()=>{
 const reject=async(o,code,why)=>{const w=await world({...only(),...o});const r=await results(await w.call());
  assert.equal(r[0].state,'rejected',why);assert.equal(r[0].error,code,why);assert.equal(w.rpc.length,0,why)};
 await reject({artifacts:a=>[]},'artifact_missing_or_ambiguous','no artifact');
 await reject({artifacts:a=>[a,{...a,id:a.id+1}]},'artifact_missing_or_ambiguous','two artifacts in this attempt');
 await reject({artifacts:a=>[{...a,name:'other'}]},'artifact_missing_or_ambiguous','another name');
 await reject({artifacts:a=>[{...a,created_at:iso(T0-3600000)}]},'artifact_missing_or_ambiguous','uploaded by an EARLIER attempt');
 await reject({artifacts:a=>[{...a,workflow_run:{...a.workflow_run,id:1}}]},'artifact_missing_or_ambiguous','another run');
 await reject({artifacts:a=>[{...a,expired:true}]},'artifact_not_verified','expired');
 await reject({artifacts:a=>[{...a,expires_at:iso(T0)}]},'artifact_not_verified','expiry passed');
 await reject({artifacts:a=>[{...a,size_in_bytes:5*1048576}]},'artifact_not_verified','too large');
 await reject({artifacts:a=>[{...a,workflow_run:{...a.workflow_run,head_sha:'b'.repeat(40)}}]},'artifact_not_verified','another commit');
 await reject({artifacts:a=>[{...a,workflow_run:{...a.workflow_run,head_branch:'feature'}}]},'artifact_not_verified','another branch');
 await reject({artifacts:a=>[{...a,workflow_run:{...a.workflow_run,head_repository_id:5}}]},'artifact_not_verified','from a fork');
 await reject({artifacts:a=>[{...a,updated_at:iso(T0)}]},'artifact_not_verified','updated before created');
 await reject({artifacts:a=>[{...a,digest:'sha256:'+'0'.repeat(64)}]},'artifact_digest_mismatch','bytes differ from GitHub\'s digest');
 await reject({artifacts:a=>[{...a,digest:'md5:abc'}]},'artifact_digest_invalid','unknown digest format');
 await reject({storage:'https://evil.example/x/'},'artifact_location_untrusted','download host');
 // streamed size cap: a body larger than the limit, with or without a content-length header
 let pulled=0;
 const big=()=>new Response(new ReadableStream({pull(c){pulled++;c.enqueue(new Uint8Array(65536));if(pulled>100)c.close()}}),{status:200});
 await reject({storage2:big},'artifact_size_denied','streamed body over 1 MiB');
 assert.ok(pulled<=20,'stopped reading at the limit, pulled '+pulled+' chunks');
 await reject({storage2:()=>new Response(new Uint8Array(10),{status:200,headers:{'content-length':String(5*1048576)}})},'artifact_size_denied','declared too large');
 // one artifact from an earlier attempt + exactly one from this attempt: the right one is used
 let w=await world({...only(),artifacts:a=>[{...a,id:a.id+50,created_at:iso(T0-3600000)},a]});
 let r=await results(await w.call());assert.equal(r[0].state,'applied');assert.equal(w.rpc[0].p_meta.artifact_id,9102);
 // GitHub gave no digest: accepted, recorded as not digest-verified
 w=await world({...only(),artifacts:a=>[{...a,digest:null}]});r=await results(await w.call());
 assert.equal(r[0].state,'applied');assert.equal(w.rpc[0].p_meta.artifact_digest_verified,false);
 const l3=JSON.stringify(await l3Report());
 await reject({zip:()=>zip([['luna-app-inspection.json',l3],['extra.json','{}']])},'artifact_file_count_denied','two files');
 await reject({zip:()=>zip([['report.json',l3]])},'artifact_member_denied','another file name');
 await reject({zip:()=>zip([['luna-app-inspection.json','x'.repeat(600000)]])},'artifact_member_denied','member too large');
 await reject({zip:()=>Buffer.from('not a zip at all, just bytes .........')},'zip_directory_missing','not a zip');
});
test('readCapped reads a stream up to the cap and no further',async()=>{
 const {readCapped}=await load();
 const out=await readCapped(new Response(new Uint8Array([1,2,3])),3);assert.deepEqual([...out],[1,2,3]);
 await assert.rejects(readCapped(new Response(new Uint8Array(4)),3),/artifact_size_denied/);
 await assert.rejects(readCapped({headers:{get:()=>null},body:null},3),/artifact_stream_unavailable/);
});
test('report: the shared contract, the workflow\'s own kind, generated inside the attempt and before its artifact',async()=>{
 const reject=async(o,code,why)=>{const w=await world({...only(),...o});const r=await results(await w.call());
  assert.equal(r[0].error,code,why);assert.equal(w.rpc.length,0,why)};
 const l3=await l3Report();
 await reject({l3:'{not json'},'report_not_json','invalid JSON');
 await reject({l3:JSON.stringify({...l3,checks:[{...l3.checks[0],reason:'looks_fine'},...l3.checks.slice(1)]})},'bad_report_reason','unknown reason');
 await reject({l3:JSON.stringify({...l3,checks:[{...l3.checks[0],evidence:{...l3.checks[0].evidence,note:'page text'}},...l3.checks.slice(1)]})},'bad_report_evidence_key','free text');
 await reject({l3:JSON.stringify({...l3,summary:{...l3.summary,pass:l3.summary.pass+1}})},'bad_report_summary','summary differs from the checks');
 await reject({l3:JSON.stringify(l2Report())},'report_kind_mismatch','a data-health report in the inspector artifact');
 await reject({l3:JSON.stringify(await l3Report(T0-3600000))},'report_outside_run','generated before the attempt');
 await reject({artifacts:a=>[{...a,created_at:iso(T0-150000),updated_at:iso(T0-149000)}],
  ...only({run_started_at:iso(T0-170000)})},'report_after_artifact','generated after its artifact was uploaded');
 await reject({...only({run_started_at:iso(T0+3600000),updated_at:iso(T0+3700000)}),artifacts:a=>[{...a,created_at:iso(T0+3660000),updated_at:iso(T0+3661000)}],
  l3:JSON.stringify(await l3Report(T0+3650000))},'report_in_future','in the future');
});
test('idempotency and ordering are passed to the database; database refusals are reported as codes',async()=>{
 const runs={'luna-data-health.yml':[],[INSPECTOR]:[run(INSPECTOR,9003,{run_started_at:iso(T0-30000),updated_at:iso(T0+90000)}),run(INSPECTOR,9002)]};
 let w=await world({runs});let r=await results(await w.call());
 assert.deepEqual(r.map(x=>x.runId),[9002,9003],'oldest first, so history keeps its order');
 w=await world({dbState:'duplicate'});r=await results(await w.call());assert.ok(r.every(x=>x.state==='duplicate'));
 w=await world({dbState:'stored_not_applied'});r=await results(await w.call());assert.ok(r.every(x=>x.state==='stored_not_applied'));
 w=await world({dbError:'luna_run_conflict'});r=await results(await w.call());assert.ok(r.every(x=>x.state==='rejected'&&x.error==='luna_run_conflict'));
 w=await world({dbError:'something with a secret detail'});r=await results(await w.call());assert.ok(r.every(x=>x.error==='database_rejected'),'no raw database text');
});
test('the function contains no AI, notification, Developer assignment, schedule or GitHub repository write; the SQL is additive',()=>{
 const dir=path.join(__dirname,'..','supabase','functions','paperworld-luna-health');
 const src=fs.readFileSync(path.join(dir,'index.mjs'),'utf8')+fs.readFileSync(path.join(dir,'zip.mjs'),'utf8');
 assert.doesNotMatch(src,/anthropic|openai|push_subscriptions|webpush|assignee|pg_cron|cron\.schedule|method:'(PUT|PATCH|DELETE)'/i);
 assert.equal([...src.matchAll(/method:'POST'/g)].length,2,'only database RPCs and the fixed workflow dispatch');
 assert.deepEqual([...src.matchAll(/rpc\((?:b|budget\(LIMITS\.finishMs\)),\s*'([a-z0-9_]+)'/g)].map(m=>m[1]).sort(),['paperworld_luna_begin_ingest_v1',
  'paperworld_luna_diagnostic_claim_v1','paperworld_luna_diagnostic_claim_v2','paperworld_luna_diagnostic_permission_v1','paperworld_luna_diagnostic_report_v1','paperworld_luna_ingest_v1','paperworld_luna_pipeline_active_v1','paperworld_luna_pipeline_begin_v1','paperworld_luna_pipeline_finish_v1','paperworld_luna_pipeline_stored_v1','paperworld_luna_reconcile_diagnostics_v1']);
 assert.equal([...src.matchAll(/rpc\(/g)].length,12,'the helper and eleven allowlisted RPC calls');
 assert.doesNotMatch(src,/Deno\.env\.get\('(?!.)/);
 const sql=fs.readFileSync(path.join(__dirname,'..','sql','paperworld_luna_health_v1.sql'),'utf8');
 assert.doesNotMatch(sql,/\b(drop table|drop function|alter table public\.(?!paperworld_luna_)|cron\.|pg_cron|net\.http|truncate)\b/i,'additive only, no cron, no network');
 assert.match(sql,/grant execute on function public\.paperworld_luna_ingest_v1\(uuid,jsonb,jsonb\) to service_role;/);
 const definers=[...sql.matchAll(/create or replace function (public\.[a-z0-9_]+)\([^)]*\)[^$]*?security definer set search_path='' as \$\$/g)].map(m=>m[1]);
 assert.equal(definers.length,4,'every SECURITY DEFINER function has an empty search_path');
 assert.equal([...sql.matchAll(/security definer/g)].length,4);
});
// ---------- L6.1: scheduled runs and the scheduled (server-side) entry ----------
const DH='luna-data-health.yml',SCHED=(file,id,o={})=>run(file,id,{event:'schedule',...o});
const bothScheduled=(o1={},o2={})=>({runs:{[DH]:[SCHED(DH,9201,o1)],[INSPECTOR]:[SCHED(INSPECTOR,9202,o2)]}});
test('L6.1: a scheduled run of an approved workflow is ingested with all proofs, and recorded as event=schedule',async()=>{
 const w=await world(bothScheduled());
 const r=await results(await w.call());
 assert.deepEqual(r.map(x=>[x.runId,x.state]),[[9201,'applied'],[9202,'applied']]);
 assert.deepEqual(w.rpc.map(x=>x.p_meta.event),['schedule','schedule']);
 const gh=w.calls.filter(c=>c.url.startsWith('https://api.github.com/')).map(c=>c.url);
 assert.ok(gh.some(u=>u.endsWith('/actions/runs/9202/attempts/1'))&&gh.some(u=>u.includes('/compare/'))&&gh.some(u=>u.includes('/artifacts?')),'same proofs');
 // manual runs still carry their own event
 const m=await world();await results(await m.call());assert.deepEqual(m.rpc.map(x=>x.p_meta.event),['workflow_dispatch','workflow_dispatch']);
});
test('L6.1 scheduled entry: trigger secret only, fails closed, independent off switch checked first',async()=>{
 let w=await world(bothScheduled());
 for(const auth of ['','Bearer wrong','Bearer owner-token-0123456789','Bearer '+SECRET+'x',SECRET]){
  const r=await w.scheduledCall(auth);assert.equal(r.status,401,auth);
 }
 assert.equal(w.calls.length,0,'nothing contacted without the secret (no session lookup, no database, no GitHub)');
 // the trigger secret is not an owner session: the manual entry refuses it
 const r0=await w.call({action:'ingest'},'Bearer '+SECRET);assert.equal(r0.status,401);assert.equal(w.gate.length+w.begin.length,0);
 // a browser origin can never use the scheduled entry, even with the secret
 const r1=await w.scheduledCall(undefined,undefined,{origin:'https://mr-tanq.github.io'});assert.equal(r1.status,403);
 // other bodies
 for(const body of [{action:'ingest',source:'cron'},{action:'ingest',source:'schedule',force:true},{action:'other',source:'schedule'}])
  assert.equal((await w.scheduledCall(undefined,body)).status,400,JSON.stringify(body));
 assert.equal(w.begin.length,0);
 // kill switch: the env flag refuses before anything else on this entry, even with the right secret
 for(const v of ['1','true','yes']){
  w=await world({...bothScheduled(),env:{PAPERWORLD_LUNA_INGEST_CRON_OFF:v}});
  const r=await w.scheduledCall();assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'scheduled_ingest_off'});
  assert.equal(w.calls.length,0,'off: nothing contacted');
 }
 // a short / missing secret in the environment: refused
 for(const v of [undefined,'short']){
  w=await world({...bothScheduled(),env:{PAPERWORLD_DISPATCH_TRIGGER_SECRET:v}});
  assert.equal((await w.scheduledCall('Bearer '+(v||''))).status,503);assert.equal(w.calls.length,0);
 }
 // no configured owner: refused (it acts only for PAPERWORLD_OWNER_ID)
 w=await world({...bothScheduled(),env:{PAPERWORLD_OWNER_ID:''}});assert.equal((await w.scheduledCall()).status,503);assert.equal(w.calls.length,0);
});
test('L6.1 scheduled entry: the database decides whether an attempt is due; not due = no GitHub request',async()=>{
 for(const reason of ['off','too_early','too_soon','attempts_used','day_done']){
  const w=await world({...bothScheduled(),claim:{state:'not_due',reason}});
  const r=await w.scheduledCall();assert.equal(r.status,200);assert.deepEqual(await r.json(),{state:'not_due',reason});
  assert.deepEqual(w.begin,[{begin:{p_owner:OWNER}}],'claimed for the configured owner only');
  assert.equal(w.calls.filter(c=>c.url.includes('api.github.com')).length,0);assert.equal(w.finish.length,0);assert.equal(w.gate.length,0);
 }
 for(const claim of [{state:'claimed',day:'x',attempt:1,revision:0,stored:{}},{state:'claimed',day:'2026-12-02',attempt:7,revision:0,stored:{}},
  {state:'claimed',day:'2026-12-02',attempt:1,revision:0},{state:'claimed',day:'2026-12-02',attempt:1,stored:{}},
  {state:'claimed',day:'2026-12-02',attempt:1,revision:0,stored:{data_health:9201}},{state:'weird'}]){
  const w=await world({...bothScheduled(),claim});const r=await w.scheduledCall();
  assert.equal(r.status,503,JSON.stringify(claim));assert.equal(w.calls.filter(c=>c.url.includes('api.github.com')).length,0);
 }
 const w=await world({...bothScheduled(),beginError:'luna_pipeline_invalid'});const r=await w.scheduledCall();
 assert.equal(r.status,503);assert.deepEqual(await r.json(),{error:'luna_pipeline_invalid'});
});
test('L6.1 scheduled entry: only COMPLETED successful runs of today are ingested; every outcome is recorded per kind',async()=>{
 // both succeeded today: both verified + stored, then finish
 let w=await world(bothScheduled());
 let r=await (await w.scheduledCall()).json();
 assert.deepEqual(r,{state:'attempted',attempt:1,recorded:'recorded',day_state:'waiting',data_health:'stored',app_inspection:'stored',
  usable:{data_health:true,app_inspection:true},error:null});
 assert.equal(w.rpc.length,2);assert.equal(w.gate.length,1,'the existing ingestion gate is used');
 assert.deepEqual(w.finish,[{p_owner:OWNER,p_day:'2026-12-02',p_attempt:1,p_revision:0,
  p_result:{data_health:{state:'stored',run_id:9201,usable:true},app_inspection:{state:'stored',run_id:9202,usable:true},error:null}}]);
 assert.equal(w.storedq.length,2,'what L4 really stored is re-read for each kind');
 // not completed yet / not started / skipped by the variable gate / failed: nothing downloaded, nothing ingested
 const states=[[{status:'in_progress',conclusion:null},'running'],[{status:'queued',conclusion:null},'running'],[{conclusion:'skipped'},'skipped'],
  [{conclusion:'failure'},'failed'],[{conclusion:'cancelled'},'failed'],[{conclusion:'timed_out'},'failed']];
 for(const [o,state] of states){
  w=await world({runs:{[DH]:[SCHED(DH,9201,o)],[INSPECTOR]:[]}});
  r=await (await w.scheduledCall()).json();
  assert.equal(r.data_health,state,JSON.stringify(o));assert.equal(r.app_inspection,'not_started');
  assert.equal(w.rpc.length,0);assert.equal(w.gate.length,0,'no gate when nothing is ready');
  assert.equal(w.calls.filter(c=>c.url.includes('blob.core')||c.url.includes('/attempts/')).length,0);
  assert.deepEqual(w.finish[0].p_result.data_health,{state,run_id:9201});assert.deepEqual(w.finish[0].p_result.app_inspection,{state:'not_started'});
 }
 // a run of YESTERDAY is not today's run; a manual run, another branch or a fork in the list is ignored
 for(const o of [{created_at:'2026-12-01T05:17:00Z'},{event:'workflow_dispatch'},{head_branch:'x'},{head_repository:{full_name:'x/paperworld',id:1}},
  {path:'.github/workflows/evil.yml'},{workflow_id:9}]){
  w=await world({runs:{[DH]:[SCHED(DH,9201,o)],[INSPECTOR]:[]}});r=await (await w.scheduledCall()).json();
  assert.equal(r.data_health,'not_started',JSON.stringify(o));assert.equal(w.rpc.length,0);
 }
 // the newest of today's runs counts (a re-run after a failure)
 w=await world({runs:{[DH]:[SCHED(DH,9201,{conclusion:'failure',created_at:iso(T0-7200000)}),SCHED(DH,9203)],[INSPECTOR]:[]}});
 r=await (await w.scheduledCall()).json();assert.equal(r.data_health,'stored');assert.equal(w.finish[0].p_result.data_health.run_id,9203);
});
test('L6.1 scheduled entry: dedupe — a kind already stored today is not read again; an attempt already stored is not downloaded',async()=>{
 let w=await world({...bothScheduled(),claim:{state:'claimed',day:'2026-12-02',attempt:2,revision:3,stored:{data_health:{run_id:9201,usable:true},app_inspection:null}}});
 let r=await (await w.scheduledCall()).json();
 assert.equal(r.data_health,'stored');assert.equal(r.app_inspection,'stored');
 assert.ok(!w.calls.some(c=>c.url.includes('luna-data-health.yml')),'the stored kind is not read from GitHub');
 assert.deepEqual(w.rpc.map(x=>x.p_meta.run_id),[9202]);assert.equal(w.finish[0].p_attempt,2);
 // the run attempt was already ingested (e.g. by the owner's manual sync): no download, recorded as stored
 w=await world({...bothScheduled(),known:[{workflow:DH,run_id:9201,run_attempt:1},{workflow:INSPECTOR,run_id:9202,run_attempt:1}]});
 r=await (await w.scheduledCall()).json();
 assert.equal(r.data_health,'stored');assert.equal(r.app_inspection,'stored');assert.equal(w.rpc.length,0);
 assert.equal(w.calls.filter(c=>c.url.includes('blob.core')).length,0);
});
test('L6.1 scheduled entry: failures are bounded and recorded for a later retry; proofs are never relaxed',async()=>{
 // the gate refuses (rate limited): nothing ingested, recorded as error, retried at the next attempt
 let w=await world({...bothScheduled(),gate:'luna_rate_limited'});
 let r=await (await w.scheduledCall()).json();
 assert.equal(r.data_health,'error');assert.equal(r.app_inspection,'error');assert.equal(r.error,'rate_limited');assert.equal(w.rpc.length,0);
 assert.equal(w.calls.filter(c=>c.url.includes('blob.core')).length,0);
 // a proof fails: rejected (not stored); the error code is recorded, no raw text
 w=await world({...bothScheduled({},{}),compare:{status:'behind',behind_by:2}});
 r=await (await w.scheduledCall()).json();
 assert.equal(r.data_health,'rejected');assert.equal(r.error,'run_commit_not_on_main');assert.equal(w.rpc.length,0);
 assert.deepEqual(w.finish[0].p_result.app_inspection,{state:'rejected',run_id:9202});
 // GitHub listing fails for both: error per kind, finish is still recorded
 w=await world({...bothScheduled(),scheduleListError:true});
 r=await (await w.scheduledCall()).json();
 assert.equal(r.data_health,'error');assert.equal(r.app_inspection,'error');assert.equal(r.error,'github_http_500');assert.equal(w.finish.length,1);
 // a disabled workflow is not approved
 w=await world({...bothScheduled(),workflow:{state:'disabled_manually'}});
 r=await (await w.scheduledCall()).json();assert.equal(r.error,'workflow_not_approved');assert.equal(w.rpc.length,0);
 // one deadline: a slow download cannot push a database write past it
 w=await world({...bothScheduled(),slowStorage:46000});
 r=await (await w.scheduledCall()).json().catch(()=>null);
 assert.ok(w.rpc.length<=1,'at most one ingest before the deadline');
 // GitHub is read-only on this entry too
 assert.ok(w.calls.filter(c=>c.url.startsWith('https://api.github.com/')).every(c=>c.method==='GET'));
});
// ---------- L6.1 review fixes ----------
test('fix 1 — deployment with verify_jwt=false: the function authenticates every request itself, fail closed',async()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','supabase','functions','paperworld-luna-health','index.mjs'),'utf8');
 assert.match(src,/deploy with verify_jwt=false/);
 const doc=fs.readFileSync(path.join(__dirname,'..','docs','LUNA_L6_REPORT_AUTOMATION_DESIGN.md'),'utf8');
 assert.match(doc,/verify_jwt=false/);assert.match(doc,/\/auth\/v1\/user/);
 // a request with NO token / a forged token / an expired session never gets past the online owner check
 let w=await world();
 for(const auth of ['','Bearer ','Bearer x','Bearer eyJ.forged.token-0123456789','Basic abc']){
  const r=await w.call(undefined,auth);assert.equal(r.status,401,auth);
 }
 assert.equal(w.calls.filter(c=>!c.url.endsWith('/auth/v1/user')).length,0,'nothing but the session check is contacted');
 assert.equal(w.gate.length,0);
 // the manual entry still requires the verified session to be the configured owner
 w=await world({user:OTHER});assert.equal((await w.call()).status,403);assert.equal(w.gate.length,0);
 // the trigger secret on the MANUAL entry: refused without being sent anywhere (not even to Auth)
 w=await world();
 const r=await w.call({action:'ingest'},'Bearer '+SECRET);
 assert.equal(r.status,401);assert.equal(w.calls.length,0,'the secret is never forwarded to /auth/v1/user');
 // an owner session on the SCHEDULED entry: refused, nothing contacted
 w=await world(bothScheduled());assert.equal((await w.scheduledCall('Bearer owner-token-0123456789')).status,401);assert.equal(w.calls.length,0);
});
test('fix 2 — time limits: work + reserved finish fit inside the wake-up HTTP timeout; finish is sent after a slow attempt',async()=>{
 const {LIMITS}=await load();
 const sql=fs.readFileSync(path.join(__dirname,'..','sql','paperworld_luna_pipeline_v1.sql'),'utf8');
 const ms=+/timeout_milliseconds:=(\d+)/.exec(sql)[1];
 assert.equal(ms,LIMITS.wakeupTimeoutMs,'SQL and Edge agree on the HTTP timeout');
 assert.ok(LIMITS.scheduledWorkMs+LIMITS.finishMs<=45000,'work + reserved finish: at most 45 s');
 assert.ok(ms-(LIMITS.scheduledWorkMs+LIMITS.finishMs)>=15000,'at least 15 s of margin inside the 60 s HTTP timeout');
 assert.ok(LIMITS.finishMs>=LIMITS.requestMs*0.5&&LIMITS.finishMs>=5000);
 // a download that eats the whole work budget: no ingestion after the deadline, but finish is still sent
 const w=await world({...bothScheduled(),slowStorage:40000});
 const r=await w.scheduledCall();assert.equal(r.status,200);
 const body=await r.json();
 assert.equal(w.finish.length,1,'the finish RPC has its own reserved time');
 assert.ok(['error','stored'].includes(body.data_health)&&['error','stored'].includes(body.app_inspection),JSON.stringify(body));
 assert.ok(w.rpc.length<=1,'no ingestion after the work deadline');
});
test('fix 3 — "stored" only after L4 really holds THIS scheduled run attempt with the same digests; usable is separate',async()=>{
 // duplicate / stored_not_applied answers are not enough by themselves
 for(const dbState of ['duplicate','stored_not_applied']){
  const w=await world({...bothScheduled(),dbState,storedRow:()=>({found:false})});
  const b=await (await w.scheduledCall()).json();
  assert.equal(b.data_health,'rejected',dbState);assert.equal(b.error,'stored_record_mismatch');
  assert.deepEqual(w.finish[0].p_result.data_health,{state:'rejected',run_id:9201});
 }
 // stored under another event, another attempt, other bytes, another kind: rejected
 for(const [why,patch] of [['manual event',{event:'workflow_dispatch'}],['other attempt',{run_attempt:2}],['other artifact bytes',{artifact_sha256:'0'.repeat(64)}],
  ['other report bytes',{report_sha256:'0'.repeat(64)}],['digest flag differs',{artifact_digest_verified:false}],['other kind',{kind:'app_inspection'}],
  ['malformed',{applied:'yes'}]]){
  const w=await world({...bothScheduled(),storedRow:row=>row.workflow==='luna-data-health.yml'?{...row,...patch}:row});
  const b=await (await w.scheduledCall()).json();
  assert.equal(b.data_health,'rejected',why);assert.equal(b.app_inspection,'stored',why);
 }
 // really stored but NOT applied as current (an older report): stored, not usable
 let w=await world({...bothScheduled(),dbState:'stored_not_applied'});
 let b=await (await w.scheduledCall()).json();
 assert.deepEqual([b.data_health,b.usable.data_health],['stored',false]);
 assert.deepEqual(w.finish[0].p_result.data_health,{state:'stored',run_id:9201,usable:false});
 // stored + applied but GitHub gave no digest: stored, not usable (the L6 freshness guard needs it)
 w=await world({...bothScheduled(),artifacts:a=>[{...a,digest:null}]});
 b=await (await w.scheduledCall()).json();assert.deepEqual([b.data_health,b.usable.data_health],['stored',false]);
 // the database's own usable verdict (e.g. too old) is respected
 w=await world({...bothScheduled(),storedRow:row=>({...row,usable:false})});
 b=await (await w.scheduledCall()).json();assert.deepEqual(b.usable,{data_health:false,app_inspection:false});
 // already stored before (known attempt): still re-read and checked, never assumed
 w=await world({...bothScheduled(),known:[{workflow:DH,run_id:9201,run_attempt:1},{workflow:INSPECTOR,run_id:9202,run_attempt:1}],
  storedRow:row=>row.workflow===INSPECTOR?{...row,event:'workflow_dispatch'}:row});
 b=await (await w.scheduledCall()).json();
 assert.deepEqual([b.data_health,b.app_inspection],['stored','rejected']);assert.equal(w.storedq.length,2);
});
test('fix 4 — kill / disable / re-activation during an attempt: nothing more is ingested and the finish carries the claimed revision',async()=>{
 // killed after the GitHub reads, before the first ingestion: no ingestion at all
 let w=await world({...bothScheduled(),active:false});
 let b=await (await w.scheduledCall()).json();
 assert.equal(w.rpc.length,0,'no ingestion once inactive');assert.equal(w.gate.length,0);assert.equal(b.error,'cancelled');
 assert.equal(w.finish[0].p_revision,0);assert.equal(w.finish.length,1,'finish is still sent; the database refuses to record it');
 // killed between the two kinds: the second kind is not ingested
 w=await world({...bothScheduled(),active:n=>n<=3});// before the gate, before DH, after DH's proofs; then killed
 b=await (await w.scheduledCall()).json();
 assert.deepEqual(w.rpc.map(x=>x.p_meta.workflow),[DH]);assert.equal(b.error,'cancelled');
 // the revision of the claim is what the finish carries
 w=await world({...bothScheduled(),claim:{state:'claimed',day:'2026-12-02',attempt:1,revision:41,stored:{data_health:null,app_inspection:null}}});
 await w.scheduledCall();assert.ok(w.active.every(a=>a.active.p_revision===41&&a.active.p_owner===OWNER));assert.equal(w.finish[0].p_revision,41);
 // an active-check failure counts as inactive (fail closed)
 w=await world({...bothScheduled(),active:'maybe'});await w.scheduledCall();assert.equal(w.rpc.length,0);
});
test('fix 5 — a "successful" scheduled run without artifact: the real job conclusions tell skipped from failed and rejected',async()=>{
 const noArt={...bothScheduled(),artifacts:()=>[]};
 let w=await world({...noArt,jobs:['skipped']});let b=await (await w.scheduledCall()).json();
 assert.deepEqual([b.data_health,b.app_inspection],['skipped','skipped'],'job if: false -> skipped, not rejected');
 assert.ok(w.calls.some(c=>c.url.endsWith('/actions/runs/9201/attempts/1/jobs?per_page=30')),'the exact attempt\'s jobs are read');
 w=await world({...noArt,jobs:['skipped','failure']});b=await (await w.scheduledCall()).json();assert.equal(b.data_health,'failed');
 w=await world({...noArt,jobs:['success']});b=await (await w.scheduledCall()).json();assert.equal(b.data_health,'rejected');assert.equal(b.error,'artifact_missing_or_ambiguous');
 w=await world({...noArt,jobs:[]});b=await (await w.scheduledCall()).json();assert.equal(b.data_health,'rejected');
 // jobs of another attempt / run are not trusted
 w=await world({...noArt,jobs:[{conclusion:'skipped',run_attempt:2}]});b=await (await w.scheduledCall()).json();assert.equal(b.data_health,'rejected');
 w=await world({...noArt,jobs:[{conclusion:'skipped',run_id:1}]});b=await (await w.scheduledCall()).json();assert.equal(b.data_health,'rejected');
 w=await world({...noArt,jobs:[{conclusion:'skipped',status:'in_progress'}]});b=await (await w.scheduledCall()).json();assert.equal(b.data_health,'rejected');
 // with an artifact present the jobs are not consulted
 w=await world({...bothScheduled(),jobs:['skipped']});b=await (await w.scheduledCall()).json();
 assert.equal(b.data_health,'stored');assert.ok(!w.calls.some(c=>c.url.includes('/jobs?')));
});

test('L18 scheduled reconciliation verifies a pending on-demand report within the existing attempt',async()=>{
 const w=await world({env:{PAPERWORLD_LUNA_DIAGNOSTICS:'on'},pendingDiagnostics:['app_inspection'],
  runs:{[DH]:[],[INSPECTOR]:[run(INSPECTOR,9202)]},scheduled:{[DH]:[],[INSPECTOR]:[]}});
 const r=await (await w.scheduledCall()).json();
 assert.equal(r.app_inspection,'not_started','the L6.1 schedule record still describes scheduled runs');
 assert.equal(w.gate.length,1);
 assert.deepEqual(w.rpc.map(x=>[x.p_meta.workflow,x.p_meta.event]),[[INSPECTOR,'workflow_dispatch']]);
 assert.ok(w.calls.every(c=>!c.url.endsWith('/dispatches')),'reconciliation never spends another run');
});
