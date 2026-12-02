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
const SHA='a'.repeat(40),T0=Date.parse('2026-12-02T10:00:00.000Z');
const iso=ms=>new Date(ms).toISOString();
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
  repository:{full_name:'mr-tanq/paperworld'},head_repository:{full_name:'mr-tanq/paperworld'},run_attempt:1,head_sha:SHA,
  run_started_at:iso(T0-60000),updated_at:iso(T0+60000),...o};
}
async function world(o={}){
 const reports={'luna-data-health.yml':o.l2??JSON.stringify(l2Report()),'luna-app-inspector.yml':o.l3??JSON.stringify(await l3Report())};
 const runs=o.runs||{'luna-data-health.yml':[run('luna-data-health.yml',9001)],'luna-app-inspector.yml':[run('luna-app-inspector.yml',9002)]};
 const calls=[],rpc=[];
 const art=(file,r)=>({id:r.id+100,name:WF[file].artifact,expired:false,size_in_bytes:2000,workflow_run:{id:r.id,head_sha:r.head_sha}});
 const fetcher=async(url,init={})=>{
  const method=init.method||'GET';calls.push({method,url,auth:!!(init.headers&&(init.headers.Authorization||init.headers.authorization))});
  const j=(status,body)=>({ok:status>=200&&status<300,status,json:async()=>body,headers:{get:()=>null}});
  if(url==='https://jrevhzvrgenucuozjowm.supabase.co/auth/v1/user')return init.headers.Authorization==='Bearer owner-token-0123456789'?j(200,{id:o.user||OWNER}):j(401,{});
  if(url==='https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/rpc/paperworld_luna_ingest_v1'){
   const b=JSON.parse(init.body);rpc.push(b);
   if(o.dbError)return j(400,{message:o.dbError});
   return j(200,{state:o.dbState||'applied',inspection_id:crypto.randomUUID()});
  }
  if(url.startsWith('https://storage.blob.core.windows.net/')||url.startsWith('https://evil.example/')){
   const file=decodeURIComponent(url.split('/').pop());
   const bytes=o.zip?o.zip(file):zip([[WF[file].member,reports[file]]],{deflate:file==='luna-app-inspector.yml'});
   return {ok:true,status:200,headers:{get:()=>null},arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength)};
  }
  const m=/^https:\/\/api\.github\.com\/repos\/mr-tanq\/paperworld(\/.*)$/.exec(url);
  if(!m)return j(404,{});
  const p=m[1];
  let r;
  if((r=/^\/actions\/workflows\/([a-z-]+\.yml)$/.exec(p)))return j(200,{id:WF[r[1]].id,path:'.github/workflows/'+r[1],state:'active',...(o.workflow||{})});
  if((r=/^\/actions\/workflows\/([a-z-]+\.yml)\/runs\?branch=main&event=workflow_dispatch&status=success&per_page=5$/.exec(p)))return j(200,{workflow_runs:runs[r[1]]});
  if((r=/^\/compare\/([0-9a-f]{40})\.\.\.main$/.exec(p)))return j(200,o.compare||{status:'ahead',behind_by:0});
  if((r=/^\/actions\/runs\/(\d+)\/artifacts\?per_page=100$/.exec(p))){
   const id=+r[1];const file=Object.keys(runs).find(f=>runs[f].some(x=>x.id===id));const rr=runs[file].find(x=>x.id===id);
   return j(200,{artifacts:o.artifacts?o.artifacts(art(file,rr)):[art(file,rr)]});
  }
  if((r=/^\/actions\/artifacts\/(\d+)\/zip$/.exec(p))){
   const id=+r[1]-100;const file=Object.keys(runs).find(f=>runs[f].some(x=>x.id===id));
   return {ok:false,status:302,headers:{get:k=>k==='location'?(o.storage||'https://storage.blob.core.windows.net/a/')+encodeURIComponent(file):null}};
  }
  return j(404,{});
 };
 const env={PAPERWORLD_OWNER_ID:OWNER,SUPABASE_SERVICE_ROLE_KEY:'eyJ'+'x'.repeat(40),GITHUB_COPILOT_USER_TOKEN:'ghp_'+'y'.repeat(36),...(o.env||{})};
 const {createLunaHealth}=await load();
 const fn=createLunaHealth({environment:k=>env[k],fetcher,clock:()=>T0+120000});
 const call=(body={action:'ingest'},auth='Bearer owner-token-0123456789',method='POST')=>fn.handle(new Request('https://fn.example/',{method,
  headers:{authorization:auth,'content-type':'application/json',origin:'https://mr-tanq.github.io'},...(method==='POST'?{body:typeof body==='string'?body:JSON.stringify(body)}:{})}));
 return {call,calls,rpc,fn};
}
const results=async res=>{assert.equal(res.status,200);return (await res.json()).results};

test('the Edge Function uses the SAME shared contract as the producers (generated bundle is current)',async()=>{
 assert.equal(fs.readFileSync(OUT,'utf8'),build(),'run: node scripts/build-luna-contract-bundle.cjs');
 const {validateReport}=await import('../supabase/functions/paperworld-luna-health/contract.mjs');
 const l3=await l3Report(),l2=l2Report();
 assert.equal(validateReport(l3),true);assert.equal(validateReport(l2),true);
 for(const bad of [{...l3,checks:[{...l3.checks[0],reason:'fresh'},...l3.checks.slice(1)]},{...l2,extra:1},{...l3,sources:{}}]){
  assert.throws(()=>validateReport(bad),/bad_report/);assert.throws(()=>cjsValidate(bad),/bad_report/);
 }
});
test('happy path: verified runs of both approved workflows are ingested with exact provenance; GitHub is read-only',async()=>{
 const w=await world();
 const r=await results(await w.call());
 assert.deepEqual(r.map(x=>[x.workflow,x.runId,x.state]),[['luna-data-health.yml',9001,'applied'],['luna-app-inspector.yml',9002,'applied']]);
 assert.equal(w.rpc.length,2);
 const m=w.rpc[1].p_meta;
 assert.deepEqual(Object.keys(m).sort(),['artifact_bytes','artifact_id','event','head_branch','head_sha','report_bytes','report_sha256','repository','run_attempt','run_id','run_started_at','run_updated_at','workflow']);
 assert.equal(m.workflow,'luna-app-inspector.yml');assert.equal(m.run_id,9002);assert.equal(m.artifact_id,9102);assert.equal(m.head_sha,SHA);
 const bytes=Buffer.from(JSON.stringify(w.rpc[1].p_report));
 assert.equal(m.report_bytes,bytes.length);assert.equal(m.report_sha256,crypto.createHash('sha256').update(bytes).digest('hex'),'digest of the exact artifact bytes');
 assert.equal(w.rpc[0].p_owner,OWNER);assert.equal(w.rpc[0].p_report.kind,'data_health');
 const gh=w.calls.filter(c=>c.url.startsWith('https://api.github.com/'));
 assert.ok(gh.length>0&&gh.every(c=>c.method==='GET'&&c.auth),'GitHub: GET only');
 assert.ok(gh.every(c=>c.url.startsWith('https://api.github.com/repos/mr-tanq/paperworld/')),'this repository only');
 const storage=w.calls.filter(c=>c.url.includes('blob.core.windows.net'));assert.equal(storage.length,2);assert.ok(storage.every(c=>!c.auth),'no credentials to the storage host');
 const hosts=new Set(w.calls.map(c=>new URL(c.url).hostname));
 assert.deepEqual([...hosts].sort(),['api.github.com','jrevhzvrgenucuozjowm.supabase.co','storage.blob.core.windows.net'],'no other service is contacted (no AI, no notification)');
});
test('only the configured owner may ask; strict request shape',async()=>{
 let w=await world({env:{PAPERWORLD_OWNER_ID:''}});assert.equal((await w.call()).status,503);
 w=await world({env:{GITHUB_COPILOT_USER_TOKEN:''}});assert.equal((await w.call()).status,503);
 w=await world({user:OTHER});let r=await w.call();assert.equal(r.status,403);assert.deepEqual(await r.json(),{error:'owner_only'});
 w=await world();
 assert.equal((await w.call(undefined,'Bearer wrong-token-0123456789')).status,401);
 assert.equal((await w.call(undefined,'')).status,401);
 assert.equal((await w.call({action:'ingest',force:true})).status,400);
 assert.equal((await w.call({action:'delete'})).status,400);
 assert.equal((await w.call('not json')).status,400);
 assert.equal((await w.call(undefined,undefined,'GET')).status,405);
 assert.equal(w.rpc.length,0,'nothing ingested');
});
test('run identity: approved workflow, main, manual dispatch, success, this repository, commit on main',async()=>{
 const F='luna-app-inspector.yml';
 const cases=[
  ['another branch',{head_branch:'feature'},'run_identity_not_verified'],['a push run',{event:'push'},'run_identity_not_verified'],
  ['a pull request run',{event:'pull_request'},'run_identity_not_verified'],['another workflow file',{path:'.github/workflows/evil.yml'},'run_identity_not_verified'],
  ['another workflow id',{workflow_id:999},'run_identity_not_verified'],['a fork',{head_repository:{full_name:'someone/paperworld'}},'run_identity_not_verified'],
  ['failed',{conclusion:'failure'},'run_identity_not_verified'],['still running',{status:'in_progress'},'run_identity_not_verified'],
  ['bad sha',{head_sha:'abc'},'run_identity_not_verified'],['bad attempt',{run_attempt:0},'run_identity_not_verified']];
 for(const [why,o,code] of cases){
  const w=await world({runs:{'luna-data-health.yml':[],[F]:[run(F,9002,o)]}});
  const r=await results(await w.call());
  assert.deepEqual(r,[{workflow:F,runId:9002,state:'rejected',error:code}],why);assert.equal(w.rpc.length,0,why);
 }
 for(const cmp of [{status:'behind',behind_by:3},{status:'diverged',behind_by:1}]){
  const w=await world({runs:{'luna-data-health.yml':[],[F]:[run(F,9002)]}},),w2=await world({compare:cmp,runs:{'luna-data-health.yml':[],[F]:[run(F,9002)]}});
  void w;const r=await results(await w2.call());assert.equal(r[0].error,'run_commit_not_on_main');assert.equal(w2.rpc.length,0);
 }
 const w=await world({workflow:{state:'disabled_manually'}});
 const r=await results(await w.call());assert.ok(r.every(x=>x.error==='workflow_not_approved'));assert.equal(w.rpc.length,0);
});
test('artifact: exactly one approved artifact of that run, unexpired, size-limited, from GitHub storage, one approved file',async()=>{
 const F='luna-app-inspector.yml',only={runs:{'luna-data-health.yml':[],[F]:[run(F,9002)]}};
 const reject=async(o,code,why)=>{const w=await world({...only,...o});const r=await results(await w.call());
  assert.equal(r[0].state,'rejected',why);assert.equal(r[0].error,code,why);assert.equal(w.rpc.length,0,why)};
 await reject({artifacts:a=>[]},'artifact_missing_or_ambiguous','no artifact');
 await reject({artifacts:a=>[a,{...a,id:a.id+1}]},'artifact_missing_or_ambiguous','two artifacts');
 await reject({artifacts:a=>[{...a,name:'other'}]},'artifact_missing_or_ambiguous','another name');
 await reject({artifacts:a=>[{...a,expired:true}]},'artifact_not_verified','expired');
 await reject({artifacts:a=>[{...a,size_in_bytes:5*1048576}]},'artifact_not_verified','too large');
 await reject({artifacts:a=>[{...a,workflow_run:{id:1,head_sha:SHA}}]},'artifact_not_verified','another run');
 await reject({artifacts:a=>[{...a,workflow_run:{id:9002,head_sha:'b'.repeat(40)}}]},'artifact_not_verified','another commit');
 await reject({storage:'https://evil.example/x/'},'artifact_location_untrusted','download host');
 const l3=JSON.stringify(await l3Report());
 await reject({zip:()=>zip([['luna-app-inspection.json',l3],['extra.json','{}']])},'artifact_file_count_denied','two files');
 await reject({zip:()=>zip([['report.json',l3]])},'artifact_member_denied','another file name');
 await reject({zip:()=>zip([['luna-app-inspection.json','x'.repeat(600000)]])},'artifact_member_denied','member too large');
 await reject({zip:()=>Buffer.from('not a zip at all, just bytes .........')},'zip_directory_missing','not a zip');
});
test('report: the shared contract, the workflow\'s own kind, generated inside the run',async()=>{
 const F='luna-app-inspector.yml',only={runs:{'luna-data-health.yml':[],[F]:[run(F,9002)]}};
 const reject=async(o,code,why)=>{const w=await world({...only,...o});const r=await results(await w.call());
  assert.equal(r[0].error,code,why);assert.equal(w.rpc.length,0,why)};
 const l3=await l3Report();
 await reject({l3:'{not json'},'report_not_json','invalid JSON');
 await reject({l3:JSON.stringify({...l3,checks:[{...l3.checks[0],reason:'looks_fine'},...l3.checks.slice(1)]})},'bad_report_reason','unknown reason');
 await reject({l3:JSON.stringify({...l3,checks:[{...l3.checks[0],evidence:{...l3.checks[0].evidence,note:'page text'}},...l3.checks.slice(1)]})},'bad_report_evidence_key','free text');
 await reject({l3:JSON.stringify(l2Report())},'report_kind_mismatch','a data-health report in the inspector artifact');
 await reject({l3:JSON.stringify(await l3Report(T0-3600000))},'report_outside_run','generated before the run');
 await reject({runs:{'luna-data-health.yml':[],[F]:[run(F,9002,{run_started_at:iso(T0+3600000),updated_at:iso(T0+3700000)})]},l3:JSON.stringify(await l3Report(T0+3650000))},'report_in_future','in the future');
});
test('idempotency and ordering are passed to the database; database refusals are reported as codes',async()=>{
 const F='luna-app-inspector.yml';
 const runs={'luna-data-health.yml':[],[F]:[run(F,9003,{run_started_at:iso(T0-30000),updated_at:iso(T0+90000)}),run(F,9002)]};
 let w=await world({runs});let r=await results(await w.call());
 assert.deepEqual(r.map(x=>x.runId),[9002,9003],'oldest first, so history keeps its order');
 w=await world({dbState:'duplicate'});r=await results(await w.call());assert.ok(r.every(x=>x.state==='duplicate'));
 w=await world({dbState:'stored_not_applied'});r=await results(await w.call());assert.ok(r.every(x=>x.state==='stored_not_applied'));
 w=await world({dbError:'luna_run_conflict'});r=await results(await w.call());assert.ok(r.every(x=>x.state==='rejected'&&x.error==='luna_run_conflict'));
 w=await world({dbError:'something with a secret detail'});r=await results(await w.call());assert.ok(r.every(x=>x.error==='database_rejected'),'no raw database text');
});
test('the function contains no AI, notification, Developer assignment, schedule or GitHub write',()=>{
 const dir=path.join(__dirname,'..','supabase','functions','paperworld-luna-health');
 const src=fs.readFileSync(path.join(dir,'index.mjs'),'utf8')+fs.readFileSync(path.join(dir,'zip.mjs'),'utf8');
 assert.doesNotMatch(src,/anthropic|openai|push_subscriptions|webpush|assignee|\/dispatches|pg_cron|cron\.schedule|method:'(PUT|PATCH|DELETE)'/i);
 assert.equal([...src.matchAll(/method:'POST'/g)].length,1,'the only POST is the ingest RPC to this project\'s database');
 assert.match(src,/rpc\/paperworld_luna_ingest_v1'/);
 const sql=fs.readFileSync(path.join(__dirname,'..','sql','paperworld_luna_health_v1.sql'),'utf8');
 assert.doesNotMatch(sql,/\b(drop table|drop function|alter table public\.(?!paperworld_luna_)|cron\.|pg_cron|net\.http|truncate)\b/i,'additive only, no cron, no network');
 assert.match(sql,/grant execute on function public\.paperworld_luna_ingest_v1\(uuid,jsonb,jsonb\) to service_role;/);
});
