'use strict';
// Luna 2.0, L9: the paperworld-luna-verify Edge Function. Synthetic GitHub and database (no network, no AI).
// Proves: owner only; the database is asked first; GitHub GET only and mr-tanq/concerts only; the exact
// PR head and the REQUIRED CI (the pinned trusted verifier's run of that exact head, never unrelated checks); ancestry of the merge in the inspected commit; facts are passed as-is to
// the database, which decides; nothing is ever written to GitHub; Luna findings are never resolved here.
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
const run=(o={})=>({id:RUN,head_sha:HEAD,event:'pull_request',path:WF,status:'completed',conclusion:'success',repository:{full_name:'mr-tanq/concerts'},...o});
const jobs=(list,runId=RUN)=>({total_count:list.length,jobs:list.map(([status,conclusion,id=runId])=>({run_id:id,status,conclusion}))});
const RUNS_URL='/actions/workflows/paperworld-verify.yml/runs?event=pull_request&head_sha='+HEAD+'&per_page=30';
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
  if(url===GH+RUNS_URL)return j(200,{total_count:1,workflow_runs:o.runs||[run()]});
  if(url===GH+'/actions/runs/'+RUN+'/jobs?per_page=100')return j(200,o.jobs||jobs([['completed','success'],['completed','success']]));
  if(url===GH+'/contents/'+WF+'?ref='+HEAD)return j(200,o.file||{type:'file',path:WF,sha:BLOB});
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

const CI={workflow:'paperworld-verify.yml',workflowBlob:BLOB,runId:RUN,runHeadSha:HEAD,event:'pull_request',status:'completed',conclusion:'success',
 jobs:{total:2,success:2,failed:0,pending:0,other:0}};
test('L9 verify: a merged PR with the trusted CI run on the exact head; the inspected commit contains the merge',async()=>{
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
  'GH/pulls/42','GH'+RUNS_URL,'GH/actions/runs/'+RUN+'/jobs?per_page=100','GH/contents/'+WF+'?ref='+HEAD,'GH/compare/'+MERGE+'...'+DEPLOYED,'SB/rest/v1/rpc/paperworld_luna_record_verification_v1']);
 assert.ok(r.calls.filter(c=>c.url.startsWith('https://api.github.com')).every(c=>c.method==='GET'&&c.redirect==='error'));
 assert.ok(!r.calls.some(c=>c.url.includes('/check-runs')),'unrelated check runs are never read');
});

test('L9 verify: the required CI is the pinned trusted workflow run of the EXACT head; nothing else counts',async()=>{
 const {trustedRun,jobFacts,ciFacts}=await load();
 // only runs of the trusted workflow file in mr-tanq/concerts; the exact head's pull_request run first, latest id wins
 assert.equal(trustedRun({workflow_runs:[run({id:5}),run({id:9}),run({id:12,head_sha:'9'.repeat(40)})]},HEAD).id,9);
 assert.equal(trustedRun({workflow_runs:[run({path:'.github/workflows/other.yml'}),run({repository:{full_name:'x/fork'}})]},HEAD),null,'another workflow or a fork is never the verifier');
 assert.equal(trustedRun({workflow_runs:[run({id:3,event:'push'})]},HEAD).event,'push','not exact: passed on, the database refuses it');
 assert.equal(trustedRun({workflow_runs:[]},HEAD),null);
 assert.throws(()=>trustedRun({},HEAD),/github_runs_unexpected/);
 // jobs: neutral / skipped / null / unknown are `other`; a job of another run or an incomplete list never counts
 assert.deepEqual(jobFacts(jobs([['completed','success'],['in_progress',null],['completed','failure'],['completed','skipped'],['completed','neutral'],['completed',null],['completed','weird']]),RUN),
  {total:7,success:1,failed:1,pending:1,other:4});
 assert.deepEqual(jobFacts(jobs([['completed','success',RUN+1]]),RUN),{total:1,success:0,failed:0,pending:0,other:1});
 assert.deepEqual(jobFacts({total_count:3,jobs:jobs([['completed','success']]).jobs},RUN),{total:3,success:0,failed:0,pending:0,other:3});
 for(const c of ['cancelled','timed_out','action_required','startup_failure','stale'])assert.equal(jobFacts(jobs([['completed',c]]),RUN).failed,1,c);
 assert.throws(()=>jobFacts({},RUN),/github_jobs_unexpected/);
 assert.deepEqual(ciFacts(null),{workflow:'paperworld-verify.yml',workflowBlob:null,runId:null,runHeadSha:null,event:null,status:null,conclusion:null,
  jobs:{total:0,success:0,failed:0,pending:0,other:0}});
 // no trusted run: CI is missing (unrelated green checks are never asked); jobs and the file are not fetched
 const none=await call({runs:[run({path:'.github/workflows/lint.yml'})]});
 assert.deepEqual(none.rpc.find(x=>x.record).record.p_evidence.ci,ciFacts(null));
 assert.ok(!none.calls.some(c=>c.url.includes('/jobs')||c.url.includes('/contents/')||c.url.includes('/check-runs')));
 // the workflow file at the head is passed as its blob; a non-file answer is no blob
 const edited=await call({file:{type:'file',path:WF,sha:'a'.repeat(40)}});
 assert.equal(edited.rpc.find(x=>x.record).record.p_evidence.ci.workflowBlob,'a'.repeat(40));
 const odd=await call({file:{type:'dir',path:WF,sha:BLOB}});
 assert.equal(odd.rpc.find(x=>x.record).record.p_evidence.ci.workflowBlob,null);
 const pending=await call({runs:[run({status:'in_progress',conclusion:null})],jobs:jobs([['completed','success'],['queued',null]])});
 assert.deepEqual(pending.rpc.find(x=>x.record).record.p_evidence.ci,{...CI,status:'in_progress',conclusion:null,jobs:{total:2,success:1,failed:0,pending:1,other:0}});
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

test('L9 verify: source guarantees — GET only, no resolution, no writes, separate from the running pipeline',()=>{
 const src=fs.readFileSync(path.join(__dirname,'../supabase/functions/paperworld-luna-verify/index.mjs'),'utf8');
 const code=src.replace(/\/\*[\s\S]*?\*\//g,'');
 assert.ok(!/method:'(PUT|PATCH|DELETE)'/.test(code));
 assert.equal((code.match(/method:'POST'/g)||[]).length,1,'POST only to the database RPC');
 assert.ok(!/ingest|set_finding_status|resolved'|paperworld_v5_|queue|merge'|dispatches|anthropic|openai/i.test(code.replace(/merge_commit_sha|merge_base_commit|mergeCommitSha|containsMerge|pr\.merged/g,'')));
 assert.ok(!/paperworld-luna-health|pipeline/.test(code),'separate from the running pipeline');
 assert.ok(code.includes("REPO='mr-tanq/concerts'"));
});
