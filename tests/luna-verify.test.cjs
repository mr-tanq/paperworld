'use strict';
// Luna 2.0, L9 (+ L11.1): the paperworld-luna-verify Edge Function. Synthetic GitHub and database (no network, no AI).
// Proves: owner only; the database is asked first; GitHub GET only and mr-tanq/concerts only; the exact
// PR head and the REQUIRED CI under the V5 Task Engine's trusted contract (L11.1): the ONE workflow_dispatch
// run of paperworld-verify.yml on main titled for the exact tested head and a mission; the execution commit
// (run head_sha, main) kept apart from the tested commit; the workflow blob at the EXECUTION commit; the
// run's paperworld-result artifact validated by the Task Engine's own artifact.mjs; missing or ambiguous
// evidence reported as such; nothing dispatched; ancestry of the merge in the inspected commit; facts are
// passed as-is to the database, which decides; nothing is ever written to GitHub; findings are never resolved here.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const load=()=>import('../supabase/functions/paperworld-luna-verify/index.mjs');
const OWNER='11111111-1111-4111-8111-111111111111',FINDING='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',INSP='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const HEAD='1'.repeat(40),MERGE='2'.repeat(40),DEPLOYED='3'.repeat(40),SECRET='s'.repeat(48);
const SB='https://jrevhzvrgenucuozjowm.supabase.co',GH='https://api.github.com/repos/mr-tanq/concerts';
const env=(o={})=>k=>({PAPERWORLD_OWNER_ID:OWNER,SUPABASE_SECRET_KEYS:JSON.stringify({default:'sb_secret_'+'x'.repeat(30)}),
 GITHUB_COPILOT_USER_TOKEN:'g'.repeat(40),PAPERWORLD_DISPATCH_TRIGGER_SECRET:SECRET,...o})[k];
const pr=(o={})=>({number:42,state:'closed',merged:true,merged_at:'2026-12-02T10:00:00Z',merge_commit_sha:MERGE,
 head:{sha:HEAD},base:{ref:'main',repo:{full_name:'mr-tanq/concerts'}},...o});
const RUN=777,BLOB='5ef7f441cd5d4efc71ab715d7616360d8f78d1b9',WF='.github/workflows/paperworld-verify.yml';
// the EXECUTION commit (main) is not the TESTED commit (the PR head)
const MAIN='6'.repeat(40),MISSION='dddddddd-dddd-4ddd-8ddd-dddddddddddd',ART=55,DL='https://pipelines.actions.githubusercontent.com/artifact/55';
const TESTS=['festival_revisit','identity_profile'];
const run=(o={})=>({id:RUN,head_sha:MAIN,display_title:'paperworld-verify '+HEAD+' '+MISSION,event:'workflow_dispatch',head_branch:'main',
 run_attempt:1,path:WF,status:'completed',conclusion:'success',repository:{full_name:'mr-tanq/concerts'},...o});
const jobs=(list,runId=RUN)=>({total_count:list.length,jobs:list.map(([status,conclusion,id=runId])=>({run_id:id,status,conclusion}))});
const RUNS_URL='/actions/workflows/paperworld-verify.yml/runs?event=workflow_dispatch&branch=main&per_page=100';
const result=(o={})=>({schema:'paperworld-result-v1',projectId:'listening',commit_sha:HEAD,mission:MISSION,
 required_tests:TESTS.map(id=>({id,status:'passed'})),executed_tests:[...TESTS],...o});
// a real one-member ZIP (stored), as GitHub serves an artifact
function zip(obj,name='paperworld-result.json'){
 const data=Buffer.from(typeof obj==='string'?obj:JSON.stringify(obj)),n=Buffer.from(name);
 const local=Buffer.alloc(30);local.writeUInt32LE(0x04034b50,0);local.writeUInt16LE(0,8);local.writeUInt32LE(data.length,18);local.writeUInt32LE(data.length,22);local.writeUInt16LE(n.length,26);
 const cd=Buffer.alloc(46);cd.writeUInt32LE(0x02014b50,0);cd.writeUInt16LE(0,10);cd.writeUInt32LE(data.length,20);cd.writeUInt32LE(data.length,24);cd.writeUInt16LE(n.length,28);cd.writeUInt32LE(0,42);
 const at=30+n.length+data.length,eocd=Buffer.alloc(22);eocd.writeUInt32LE(0x06054b50,0);eocd.writeUInt16LE(1,8);eocd.writeUInt16LE(1,10);
 eocd.writeUInt32LE(46+n.length,12);eocd.writeUInt32LE(at,16);
 const all=Buffer.concat([local,n,data,cd,n,eocd]);return all.buffer.slice(all.byteOffset,all.byteOffset+all.length);
}
function world(o={}){
 const calls=[],rpc=[];
 const fetcher=async(url,init={})=>{
  const method=init.method||'GET';calls.push({method,url,redirect:init.redirect});
  const j=(status,body)=>({ok:status>=200&&status<300,status,json:async()=>body});
  if(url===SB+'/auth/v1/user')return init.headers.Authorization==='Bearer owner-token-0123456789'?j(200,{id:o.user||OWNER}):j(401,{});
  if(url===SB+'/rest/v1/rpc/paperworld_luna_begin_verification_v1'){
   rpc.push({begin:JSON.parse(init.body)});
   if(o.beginError)return j(400,{message:o.beginError});
   return j(200,o.scope||{findingId:FINDING,kind:'app_inspection',repo:'concerts',status:'open',missionId:'m',missionStatus:'planned',
    repository:'mr-tanq/concerts',reports:[{inspectionId:INSP,sha:DEPLOYED,generatedAt:'2026-12-02T11:00:00Z'}]});
  }
  if(url===SB+'/rest/v1/rpc/paperworld_luna_record_verification_v1'){
   const b=JSON.parse(init.body);rpc.push({record:b});
   if(o.recordError)return j(400,{message:o.recordError});
   return j(200,{state:'recorded',id:1,stage:'deployed_verified',reason:'awaiting_trusted_check',findingStatus:'open'});
  }
  if(url===GH+'/pulls/42')return o.pr===404?j(404,{}):j(200,o.pr||pr());
  if(url.includes('/check-runs'))return j(200,{total_count:1,check_runs:[{head_sha:HEAD,status:'completed',conclusion:'success'}]});
  if(url===GH+RUNS_URL){const list=o.runs||[run()];return j(200,{total_count:o.runsTotal??list.length,workflow_runs:list})}
  if(url===GH+'/actions/runs/'+RUN)return j(200,o.run||(o.runs||[run()])[0]);
  if(url===GH+'/actions/runs/'+RUN+'/attempts/'+((o.run||{}).run_attempt||1)+'/jobs?per_page=100')return j(200,o.jobs||jobs([['completed','success'],['completed','success']]));
  if(url===GH+'/contents/'+WF+'?ref='+MAIN)return j(200,o.file||{type:'file',path:WF,sha:BLOB});
  if(url===GH+'/actions/runs/'+RUN+'/artifacts?per_page=100'){const a=o.artifacts||{artifacts:[{id:ART,name:'paperworld-result',expired:false,workflow_run:{id:RUN}}]};
   return j(200,{total_count:a.artifacts.length,...a})}
  if(url===GH+'/actions/artifacts/'+ART+'/zip')return {ok:false,status:o.redirect||302,headers:{get:k=>k==='location'?(o.location||DL):null}};
  if(url===(o.location||DL))return o.download?o.download():new Response(o.zip||zip(o.result||result()));
  if(url===GH+'/compare/'+MERGE+'...'+DEPLOYED)return j(200,o.compare||{status:'ahead',base_commit:{sha:MERGE},merge_base_commit:{sha:MERGE}});
  return j(599,{});
 };
 return {calls,rpc,fetcher};
}
const req=(body,{auth='Bearer owner-token-0123456789',origin='https://mr-tanq.github.io',method='POST'}={})=>
 new Request('https://x/functions/v1/paperworld-luna-verify',{method,headers:{authorization:auth,origin,'content-type':'application/json'},
  ...(method==='POST'?{body:typeof body==='string'?body:JSON.stringify(body)}:{})});
const OK={action:'verify',findingId:FINDING,prNumber:42};
async function call(o={},body=OK,r={}){
 const {createLunaVerify}=await load();const w=world(o);
 const res=await createLunaVerify({environment:env(o.env),fetcher:w.fetcher}).handle(req(body,r));
 return {res,status:res.status,body:await res.json().catch(()=>null),...w};
}

const CI={workflow:'paperworld-verify.yml',discovery:'found',runId:RUN,runAttempt:1,event:'workflow_dispatch',status:'completed',conclusion:'success',
 executionSha:MAIN,workflowBlob:BLOB,testedSha:HEAD,missionId:MISSION,attestation:'verified',requiredTests:TESTS,
 jobs:{total:2,success:2,failed:0,pending:0,other:0}};
const NO_CI=d=>({workflow:'paperworld-verify.yml',discovery:d,runId:null,runAttempt:null,event:null,status:null,conclusion:null,
 executionSha:null,workflowBlob:null,testedSha:null,missionId:null,attestation:'not_read',requiredTests:[],jobs:{total:0,success:0,failed:0,pending:0,other:0}});
const L=a=>({total_count:a.length,workflow_runs:a});
const ciOf=r=>r.rpc.find(x=>x.record).record.p_evidence.ci;
test('L9 verify: a merged PR with the trusted dispatched run of the exact head; the inspected commit contains the merge',async()=>{
 const r=await call();
 assert.equal(r.status,200);
 assert.equal(r.body.stage,'deployed_verified');
 assert.equal(r.res.headers.get('access-control-allow-origin'),'https://mr-tanq.github.io');
 const rec=r.rpc.find(x=>x.record).record;
 assert.deepEqual(rec,{p_owner:OWNER,p_finding:FINDING,p_evidence:{prNumber:42,state:'merged',baseRef:'main',headSha:HEAD,
  mergeCommitSha:MERGE,mergedAt:'2026-12-02T10:00:00.000Z',ci:CI,
  reports:[{inspectionId:INSP,sha:DEPLOYED,containsMerge:true}]}});
 // the database is asked FIRST, then GitHub (GET only, mr-tanq/concerts only, no redirects), then the database records
 assert.deepEqual(r.calls.map(c=>c.url.replace(SB,'SB').replace(GH,'GH')),['SB/auth/v1/user','SB/rest/v1/rpc/paperworld_luna_begin_verification_v1',
  'GH/pulls/42','GH'+RUNS_URL,'GH/actions/runs/'+RUN,'GH/actions/runs/'+RUN+'/attempts/1/jobs?per_page=100','GH/contents/'+WF+'?ref='+MAIN,
  'GH/actions/runs/'+RUN+'/artifacts?per_page=100','GH/actions/artifacts/'+ART+'/zip',DL,
  'GH/compare/'+MERGE+'...'+DEPLOYED,'SB/rest/v1/rpc/paperworld_luna_record_verification_v1']);
 // GET only; redirects are never followed automatically (the artifact redirect is read, then checked)
 assert.ok(r.calls.filter(c=>!c.url.startsWith(SB)).every(c=>c.method==='GET'&&(c.redirect==='error'||(c.redirect==='manual'&&c.url.endsWith('/zip')))));
 assert.ok(!r.calls.some(c=>c.url.includes('/check-runs')||c.url.includes('/dispatches')),'unrelated check runs are never read; nothing is dispatched');
});

test('L11.1 verify: execution commit and tested commit are distinct; the workflow blob is read at the EXECUTION commit',async()=>{
 const r=await call();
 const ci=ciOf(r);
 assert.equal(ci.executionSha,MAIN);assert.equal(ci.testedSha,HEAD);assert.notEqual(ci.executionSha,ci.testedSha);
 assert.ok(r.calls.some(c=>c.url===GH+'/contents/'+WF+'?ref='+MAIN)&&!r.calls.some(c=>c.url===GH+'/contents/'+WF+'?ref='+HEAD));
 // the old pull_request search is gone: concerts' verifier runs only by workflow_dispatch
 assert.ok(!r.calls.some(c=>c.url.includes('event=pull_request')));
});

test('L11.1 verify: the run is found exactly as the Task Engine finds its own (title, event, branch, attempt, file, repository)',async()=>{
 const {dispatchedRun,runIdentity}=await load();
 const other='9'.repeat(40);
 assert.deepEqual(dispatchedRun(L([run()]),HEAD),{state:'found',id:RUN});
 for(const bad of [{display_title:'paperworld-verify '+other+' '+MISSION},{display_title:'paperworld-verify '+HEAD},{display_title:'paperworld-verify '+HEAD+' not-a-uuid'},
  {event:'pull_request'},{event:'push'},{head_branch:'feature'},{run_attempt:2},{path:'.github/workflows/other.yml'},{repository:{full_name:'x/fork'}},{head_sha:'abc'}])
  assert.deepEqual(dispatchedRun(L([run(bad)]),HEAD),{state:'missing'},JSON.stringify(bad));
 assert.deepEqual(dispatchedRun(L([]),HEAD),{state:'missing'});
 // two runs for the same tested head (any missions) are ambiguous, never "the latest"
 assert.deepEqual(dispatchedRun(L([run(),run({id:RUN+1,display_title:'paperworld-verify '+HEAD+' eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'})]),HEAD),{state:'ambiguous'});
 assert.throws(()=>dispatchedRun({},HEAD),/github_runs_unexpected/);
 assert.deepEqual(runIdentity(run(),RUN,HEAD),{id:RUN,missionId:MISSION,testedSha:HEAD,executionSha:MAIN,runAttempt:1});
 assert.equal(runIdentity(run({display_title:'paperworld-verify '+other+' '+MISSION}),RUN,HEAD),null);
 assert.equal(runIdentity(run({id:RUN+1}),RUN,HEAD),null);
 // missing / ambiguous evidence is recorded as such: nothing else is read and nothing is dispatched
 for(const [runs,d] of [[[run({event:'pull_request'})],'missing'],[[],'missing'],[[run(),run({id:RUN+1,display_title:'paperworld-verify '+HEAD+' eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'})],'ambiguous']]){
  const r=await call({runs});
  assert.deepEqual(ciOf(r),NO_CI(d));
  assert.ok(!r.calls.some(c=>/\/jobs|\/contents\/|\/artifacts|\/dispatches|\/check-runs/.test(c.url)));
 }
 // the run changed identity when re-read: ambiguous, never trusted
 const moved=await call({run:run({display_title:'paperworld-verify '+other+' '+MISSION})});
 assert.deepEqual(ciOf(moved),NO_CI('ambiguous'));
 // a re-run (attempt 2) is reported as it is; the database refuses it (ci_untrusted_run)
 const rerun=await call({run:run({run_attempt:2}),jobs:jobs([['completed','success']])});
 assert.equal(ciOf(rerun).runAttempt,2);
});

test('L11.1 verify: the trusted result artifact is read with the Task Engine\'s own parser and attestation check',async()=>{
 // every required test of the attestation passed and executed, for this project, tested commit and mission
 for(const [o,att] of [
  [{result:result({commit_sha:'9'.repeat(40)})},'invalid'],               // another tested commit
  [{result:result({mission:'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee'})},'invalid'], // another mission
  [{result:result({projectId:'pokemon'})},'invalid'],                   // another project
  [{result:result({required_tests:[{id:'festival_revisit',status:'failed'},{id:'identity_profile',status:'passed'}]})},'invalid'],
  [{result:result({executed_tests:['festival_revisit']})},'invalid'],   // a required test not executed
  [{result:result({required_tests:[]})},'invalid'],
  [{result:result({schema:'other'})},'invalid'],
  [{zip:zip(result(),'other.json')},'invalid'],                          // not the single trusted member
  [{zip:new ArrayBuffer(10)},'invalid'],
  [{artifacts:{artifacts:[]}},'unavailable'],
  [{artifacts:{artifacts:[{id:ART,name:'paperworld-result',expired:true,workflow_run:{id:RUN}}]}},'unavailable'],
  [{artifacts:{artifacts:[{id:ART,name:'paperworld-result',expired:false,workflow_run:{id:RUN+1}}]}},'unavailable'],
  [{artifacts:{artifacts:[1,2].map(i=>({id:ART+i,name:'paperworld-result',expired:false,workflow_run:{id:RUN}}))}},'unavailable'],
  [{redirect:200},'unavailable'],
  [{location:'https://evil.example/a.zip'},'invalid'],
  [{location:'http://x.blob.core.windows.net/a.zip'},'invalid']]){
  const r=await call(o);
  const ci=ciOf(r);
  assert.equal(ci.attestation,att,JSON.stringify(Object.keys(o)));assert.deepEqual(ci.requiredTests,[]);
  assert.ok(!r.calls.some(c=>c.url.startsWith('https://evil.example')||c.url.startsWith('http://')),'never fetched from an untrusted location');
 }
 // the download goes without the GitHub token
 const {createLunaVerify}=await load();const w=world();const seen=[];
 await createLunaVerify({environment:env(),fetcher:async(u,i={})=>{seen.push([u,i.headers||{}]);return w.fetcher(u,i)}}).handle(req(OK));
 assert.deepEqual(seen.find(([u])=>u===DL)[1],{});
 // an unsuccessful or unfinished run: its artifact is never read
 for(const o of [{run:run({conclusion:'failure'})},{run:run({status:'in_progress',conclusion:null})}]){
  const r=await call(o);
  assert.equal(ciOf(r).attestation,'not_read');assert.ok(!r.calls.some(c=>c.url.includes('/artifacts')));
 }
});

test('L11.1 review: an incomplete or paginated run list never proves uniqueness (fail closed)',async()=>{
 const {dispatchedRun}=await load();
 // one match on the first page of a longer list: incomplete, never found
 assert.deepEqual(dispatchedRun({total_count:101,workflow_runs:[run()]},HEAD),{state:'incomplete'});
 assert.deepEqual(dispatchedRun({total_count:2,workflow_runs:[run()]},HEAD),{state:'incomplete'});
 assert.deepEqual(dispatchedRun({workflow_runs:[run()]},HEAD),{state:'incomplete'},'no total_count');
 assert.deepEqual(dispatchedRun({total_count:'1',workflow_runs:[run()]},HEAD),{state:'incomplete'});
 assert.deepEqual(dispatchedRun({total_count:101,workflow_runs:Array.from({length:101},(_,i)=>run({id:RUN+i,display_title:'x'}))},HEAD),{state:'incomplete'},'more than one page can hold');
 assert.deepEqual(dispatchedRun({total_count:1,workflow_runs:[run()]},HEAD),{state:'found',id:RUN});
 assert.deepEqual(dispatchedRun({total_count:0,workflow_runs:[]},HEAD),{state:'missing'});
 // recorded as incomplete; nothing else is read
 const r=await call({runsTotal:250});
 assert.deepEqual(ciOf(r),NO_CI('incomplete'));
 assert.ok(!r.calls.some(c=>/\/actions\/runs\/\d|\/contents\/|\/artifacts|\/dispatches/.test(c.url)));
});

test('L11.1 review: an incomplete artifact list is unavailable; the download is capped WHILE streaming',async()=>{
 const one={id:ART,name:'paperworld-result',expired:false,workflow_run:{id:RUN}};
 // a single paperworld-result on a list whose total says there are more: unavailable, never downloaded
 const {createLunaVerify}=await load();
 for(const listing of [{total_count:2,artifacts:[one]},{total_count:101,artifacts:[one]},{artifacts:[one]}]){
  const w=world();
  const f=async(u,i)=>u===GH+'/actions/runs/'+RUN+'/artifacts?per_page=100'?{ok:true,status:200,json:async()=>listing}:w.fetcher(u,i);
  await createLunaVerify({environment:env(),fetcher:f}).handle(req(OK));
  const ci=w.rpc.find(x=>x.record).record.p_evidence.ci;
  assert.equal(ci.attestation,'unavailable',JSON.stringify(listing.total_count));assert.deepEqual(ci.requiredTests,[]);
  assert.ok(!w.calls.some(c=>c.url.endsWith('/zip')||c.url===DL),'nothing downloaded');
 }
 // an endless stream: reading stops right after the cap; the body is never buffered whole (no arrayBuffer)
 let chunks=0,cancelled=false;
 const endless=()=>({ok:true,status:200,headers:new Headers(),arrayBuffer:async()=>{throw Error('arrayBuffer must not be used')},
  body:new ReadableStream({pull(c){chunks++;c.enqueue(new Uint8Array(64*1024))},cancel(){cancelled=true}},{highWaterMark:0})});
 let r=await call({download:endless});
 assert.equal(ciOf(r).attestation,'invalid');
 assert.ok(chunks<=18,'read '+chunks+' chunks of 64 KiB for a 1 MiB cap');assert.ok(cancelled,'the stream is cancelled');
 // a declared Content-Length over the cap: refused before reading
 chunks=0;
 r=await call({download:()=>({...endless(),headers:new Headers({'content-length':String(2*1024*1024)})})});
 assert.equal(ciOf(r).attestation,'invalid');assert.equal(chunks,0);
 // exactly at the cap is still read (then judged by the Task Engine's parser); a normal artifact is verified
 assert.equal(ciOf(await call()).attestation,'verified');
 const src=fs.readFileSync(path.join(__dirname,'../supabase/functions/paperworld-luna-verify/index.mjs'),'utf8').replace(/\/\*[\s\S]*?\*\//g,'');
 assert.ok(!/arrayBuffer\(/.test(src),'the artifact is never read with arrayBuffer()');
});

test('L9 verify: jobs and the workflow blob are reported exactly; nothing else counts',async()=>{
 const {jobFacts,ciFacts}=await load();
 // jobs: neutral / skipped / null / unknown are `other`; a job of another run or an incomplete list never counts
 assert.deepEqual(jobFacts(jobs([['completed','success'],['in_progress',null],['completed','failure'],['completed','skipped'],['completed','neutral'],['completed',null],['completed','weird']]),RUN),
  {total:7,success:1,failed:1,pending:1,other:4});
 assert.deepEqual(jobFacts(jobs([['completed','success',RUN+1]]),RUN),{total:1,success:0,failed:0,pending:0,other:1});
 assert.deepEqual(jobFacts({total_count:3,jobs:jobs([['completed','success']]).jobs},RUN),{total:3,success:0,failed:0,pending:0,other:3});
 for(const c of ['cancelled','timed_out','action_required','startup_failure','stale'])assert.equal(jobFacts(jobs([['completed',c]]),RUN).failed,1,c);
 assert.throws(()=>jobFacts({},RUN),/github_jobs_unexpected/);
 assert.deepEqual(ciFacts('missing'),NO_CI('missing'));assert.deepEqual(ciFacts('ambiguous'),NO_CI('ambiguous'));
 // the workflow file at the EXECUTION commit is passed as its blob; a non-file answer is no blob
 assert.equal(ciOf(await call({file:{type:'file',path:WF,sha:'a'.repeat(40)}})).workflowBlob,'a'.repeat(40));
 assert.equal(ciOf(await call({file:{type:'dir',path:WF,sha:BLOB}})).workflowBlob,null);
 const pending=await call({run:run({status:'in_progress',conclusion:null}),jobs:jobs([['completed','success'],['queued',null]])});
 assert.deepEqual(ciOf(pending),{...CI,status:'in_progress',conclusion:null,attestation:'not_read',requiredTests:[],jobs:{total:2,success:1,failed:0,pending:1,other:0}});
});

test('L9 verify: ancestry — only identical/ahead with the merge as base proves the deployed commit contains it',async()=>{
 const {contains}=await load();
 assert.equal(contains({status:'identical',base_commit:{sha:MERGE},merge_base_commit:{sha:MERGE}},MERGE),true);
 assert.equal(contains({status:'behind',base_commit:{sha:MERGE},merge_base_commit:{sha:DEPLOYED}},MERGE),false);
 assert.equal(contains({status:'diverged',base_commit:{sha:MERGE},merge_base_commit:{sha:'4'.repeat(40)}},MERGE),false);
 assert.equal(contains({status:'ahead',base_commit:{sha:MERGE},merge_base_commit:{sha:'4'.repeat(40)}},MERGE),false);
 const r=await call({compare:{status:'diverged',base_commit:{sha:MERGE},merge_base_commit:{sha:'4'.repeat(40)}}});
 assert.equal(r.rpc.find(x=>x.record).record.p_evidence.reports[0].containsMerge,false);
});

test('L9 verify: an open or closed (unmerged) PR is reported as it is; no ancestry is asked',async()=>{
 for(const o of [pr({merged:false,state:'open',merged_at:null,merge_commit_sha:null}),pr({merged:false,state:'closed',merged_at:null,merge_commit_sha:'5'.repeat(40)})]){
  const r=await call({pr:o});
  assert.equal(r.status,200);
  const e=r.rpc.find(x=>x.record).record.p_evidence;
  assert.equal(e.state,o.state);assert.equal(e.mergeCommitSha,null);assert.equal(e.mergedAt,null);assert.deepEqual(e.reports,[]);
  assert.ok(!r.calls.some(c=>c.url.includes('/compare/')));
 }
});

test('L9 verify: unexpected GitHub facts fail closed and record nothing',async()=>{
 for(const p of [pr({base:{ref:'main',repo:{full_name:'someone/fork'}}}),pr({head:{sha:'abc'}}),pr({merge_commit_sha:null}),
  pr({merged_at:'yesterday'}),pr({number:43}),pr({merged:false,state:'draft'})]){
  const r=await call({pr:p});
  assert.equal(r.status,503);assert.equal(r.body.error,'verify_unavailable');
  assert.ok(!r.rpc.some(x=>x.record),'nothing recorded');
 }
 const nf=await call({pr:404});
 assert.equal(nf.status,404);assert.equal(nf.body.error,'pull_request_not_found');
});

test('L9 verify: the database decides first — refusals stop before GitHub',async()=>{
 for(const [m,status,error] of [['luna_rate_limited',429,'rate_limited'],['luna_friends_monitor_only',409,'luna_friends_monitor_only'],
  ['luna_no_task',409,'luna_no_task'],['luna_finding_not_found',409,'luna_finding_not_found'],['something else',503,'verify_unavailable']]){
  const r=await call({beginError:m});
  assert.equal(r.status,status,m);assert.equal(r.body.error,error);
  assert.ok(!r.calls.some(c=>c.url.startsWith('https://api.github.com')),'no GitHub request');
 }
 // a scope that does not match the request is not trusted
 for(const scope of [{findingId:'cccccccc-cccc-4ccc-8ccc-cccccccccccc',repository:'mr-tanq/concerts',reports:[]},
  {findingId:FINDING,repository:'mr-tanq/listening-mirror-friends',reports:[]},
  {findingId:FINDING,repository:'mr-tanq/concerts',reports:[{inspectionId:INSP,sha:'bad'}]},
  {findingId:FINDING,repository:'mr-tanq/concerts',reports:[1,2,3].map(()=>({inspectionId:INSP,sha:DEPLOYED}))}]){
  const r=await call({scope});
  assert.equal(r.status,503);assert.ok(!r.calls.some(c=>c.url.startsWith('https://api.github.com')));
 }
 const stale=await call({recordError:'luna_evidence_stale'});
 assert.equal(stale.status,409);assert.equal(stale.body.error,'luna_evidence_stale');
});

test('L9 verify: owner only; the trigger secret is refused; strict request shape',async()=>{
 assert.equal((await call({},OK,{auth:'Bearer nope-nope-nope-nope-nope'})).status,401);
 assert.equal((await call({user:'22222222-2222-4222-8222-222222222222'})).status,403);
 const t=await call({},OK,{auth:'Bearer '+SECRET});
 assert.equal(t.status,401);assert.equal(t.calls.length,0,'the trigger secret is never sent anywhere');
 assert.equal((await call({env:{PAPERWORLD_OWNER_ID:undefined}})).status,503);
 assert.equal((await call({env:{GITHUB_COPILOT_USER_TOKEN:undefined}})).status,503);
 for(const b of [{...OK,extra:1},{...OK,action:'resolve'},{...OK,prNumber:'42'},{...OK,prNumber:0},{...OK,prNumber:1.5},{...OK,findingId:'x'},'nope',[]]){
  const r=await call({},b);assert.equal(r.status,400,JSON.stringify(b));assert.equal(r.calls.length,0);
 }
 assert.equal((await call({},OK,{method:'GET'})).status,405);
 const evil=await call({},OK,{origin:'https://evil.example'});
 assert.equal(evil.res.headers.get('access-control-allow-origin'),null);
});

test('L9 verify: source guarantees — GET only, no resolution, no writes, nothing dispatched, separate from the running pipeline',()=>{
 const src=fs.readFileSync(path.join(__dirname,'../supabase/functions/paperworld-luna-verify/index.mjs'),'utf8');
 // L11.1: the Task Engine's own trusted parser and attestation check are reused, not copied
 assert.match(src,/import \{extractTrustedJson,validateAttestation\} from '\.\.\/paperworld-task-dispatch\/artifact\.mjs';/);
 assert.ok(!/function (extractTrustedJson|validateAttestation)/.test(src));
 const code=src.replace(/\/\*[\s\S]*?\*\//g,'');
 assert.ok(!/dispatchVerify|\/dispatches|return_run_details/.test(code),'no workflow is ever dispatched');
 assert.ok(!/method:'(PUT|PATCH|DELETE)'/.test(code));
 assert.equal((code.match(/method:'POST'/g)||[]).length,1,'POST only to the database RPC');
 assert.ok(!/ingest|set_finding_status|resolved'|paperworld_v5_|queue|merge'|dispatches|anthropic|openai/i.test(code.replace(/merge_commit_sha|merge_base_commit|mergeCommitSha|containsMerge|pr\.merged/g,'')));
 assert.ok(!/paperworld-luna-health|pipeline/.test(code),'separate from the running pipeline');
 assert.ok(code.includes("REPO='mr-tanq/concerts'"));
});
