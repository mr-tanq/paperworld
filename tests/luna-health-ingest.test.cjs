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
const SHA='a'.repeat(40),T0=Date.parse('2026-12-02T10:00:00.000Z'),REPO_ID=77;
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
  run_started_at:iso(T0-60000),updated_at:iso(T0+60000),...o};
}
async function world(o={}){
 const reports={'luna-data-health.yml':o.l2??JSON.stringify(l2Report()),'luna-app-inspector.yml':o.l3??JSON.stringify(await l3Report())};
 const runs=o.runs||{'luna-data-health.yml':[run('luna-data-health.yml',9001)],'luna-app-inspector.yml':[run('luna-app-inspector.yml',9002)]};
 const zips={};
 const zipOf=file=>zips[file]??=(o.zip?o.zip(file):zip([[WF[file].member,reports[file]]],{deflate:file==='luna-app-inspector.yml'}));
 const calls=[],rpc=[];let now=T0+120000;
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
   return j(200,{state:o.dbState||'applied',inspection_id:crypto.randomUUID()});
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
  if((r=/^\/actions\/workflows\/([a-z-]+\.yml)\/runs\?branch=main&event=workflow_dispatch&status=success&per_page=5$/.exec(p)))return j(200,{workflow_runs:runs[r[1]]});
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
 const env={PAPERWORLD_OWNER_ID:OWNER,SUPABASE_SERVICE_ROLE_KEY:'eyJ'+'x'.repeat(40),GITHUB_COPILOT_USER_TOKEN:'ghp_'+'y'.repeat(36),...(o.env||{})};
 const {createLunaHealth}=await load();
 const fn=createLunaHealth({environment:k=>env[k],fetcher,clock:()=>now});
 const call=(body={action:'ingest'},auth='Bearer owner-token-0123456789',method='POST')=>fn.handle(new Request('https://fn.example/',{method,
  headers:{authorization:auth,'content-type':'application/json',origin:'https://mr-tanq.github.io'},...(method==='POST'?{body:typeof body==='string'?body:JSON.stringify(body)}:{})}));
 return {call,calls,get rpc(){return rpc.filter(x=>!x.gate)},get gate(){return rpc.filter(x=>x.gate)},fn,zipOf};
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
test('run identity: approved workflow, main, manual dispatch, success, this repository, commit on main',async()=>{
 const cases=[
  ['another branch',{head_branch:'feature'}],['a push run',{event:'push'}],['a pull request run',{event:'pull_request'}],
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
  ['another run',{id:1}],['attempt on another branch',{head_branch:'x'}]]){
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
test('the function contains no AI, notification, Developer assignment, schedule or GitHub write; the SQL is additive',()=>{
 const dir=path.join(__dirname,'..','supabase','functions','paperworld-luna-health');
 const src=fs.readFileSync(path.join(dir,'index.mjs'),'utf8')+fs.readFileSync(path.join(dir,'zip.mjs'),'utf8');
 assert.doesNotMatch(src,/anthropic|openai|push_subscriptions|webpush|assignee|\/dispatches|pg_cron|cron\.schedule|method:'(PUT|PATCH|DELETE)'/i);
 assert.equal([...src.matchAll(/method:'POST'/g)].length,1,'the only POST is the database RPC helper');
 assert.deepEqual([...src.matchAll(/rpc\(b,'([a-z0-9_]+)'/g)].map(m=>m[1]).sort(),['paperworld_luna_begin_ingest_v1','paperworld_luna_ingest_v1']);
 assert.doesNotMatch(src,/Deno\.env\.get\('(?!.)/);
 const sql=fs.readFileSync(path.join(__dirname,'..','sql','paperworld_luna_health_v1.sql'),'utf8');
 assert.doesNotMatch(sql,/\b(drop table|drop function|alter table public\.(?!paperworld_luna_)|cron\.|pg_cron|net\.http|truncate)\b/i,'additive only, no cron, no network');
 assert.match(sql,/grant execute on function public\.paperworld_luna_ingest_v1\(uuid,jsonb,jsonb\) to service_role;/);
 const definers=[...sql.matchAll(/create or replace function (public\.[a-z0-9_]+)\([^)]*\)[^$]*?security definer set search_path='' as \$\$/g)].map(m=>m[1]);
 assert.equal(definers.length,4,'every SECURITY DEFINER function has an empty search_path');
 assert.equal([...sql.matchAll(/security definer/g)].length,4);
});
