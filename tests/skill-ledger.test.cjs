'use strict';
// Skills Engine V1, step 4: Outcome Ledger & usage tracking (offline, synthetic, no AI).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {createOutcomeLedger,usageRow,metricsTotals,requestKeyHash,drainLedgers}=require('../server/skills/outcome-ledger.cjs');
const {crowContext}=require('../server/crow/crow-context.cjs');
const OWNER='11111111-1111-4111-8111-111111111111',THREAD='22222222-2222-4222-8222-222222222222',REQ='33333333-3333-4333-8333-333333333333';
const SECRET='sb_secret_SYNTHETIC_TEST_ONLY';
const PROMPT='SYNTHETIC PROMPT TEXT that must never be stored';
// failWhen(call) -> HTTP status to fail with (or 0 for success).
function fakeDb({fail=false,failWhen=null}={}){
 const calls=[];
 const fetcher=async(url,opts)=>{const c={url,method:opts.method,prefer:opts.headers.Prefer,body:opts.body?JSON.parse(opts.body):undefined,raw:opts.body};calls.push(c);
  const st=fail?500:failWhen?failWhen(c):0;
  return st?{ok:false,status:st}:{ok:true,status:201}};
 return {calls,fetcher};
}
const table=c=>c.method+' '+c.url.split('/rest/v1/')[1].split('?')[0];
const ev=(id,extra={})=>({type:'assistant.usage',id:'ev-'+id,ephemeral:true,
 data:{model:'test-model',inputTokens:100,outputTokens:20,cacheReadTokens:5,duration:812.4,finishReason:'stop',
  copilotUsage:{totalNanoAiu:3000},accounting:{usageId:'use-'+id,sequence:1,sourceSessionId:'s'},...extra}});
const quiet=()=>{};

test('usage rows: real fields only; anything missing or invalid is NULL, never 0; replays ignored',()=>{
 assert.deepEqual({...usageRow(ev(1))},{usage_id:'use-1',model:'test-model',input_tokens:100,output_tokens:20,cache_read_tokens:5,
  cache_write_tokens:null,reasoning_tokens:null,nano_aiu:3000,duration_ms:812,finish_reason:'stop'});
 const bare=usageRow({type:'assistant.usage',id:'ev-x',data:{model:'m'}});
 assert.equal(bare.usage_id,'ev-x','falls back to the event id');
 for(const k of ['input_tokens','output_tokens','nano_aiu','duration_ms'])assert.equal(bare[k],null,k);
 assert.equal(usageRow(ev(2,{inputTokens:-1,outputTokens:1.5,copilotUsage:{totalNanoAiu:'9'}})).input_tokens,null);
 assert.equal(usageRow(ev(2,{outputTokens:1.5})).output_tokens,null);
 assert.equal(usageRow(ev(2,{copilotUsage:{totalNanoAiu:'9'}})).nano_aiu,null);
 assert.equal(usageRow(ev(2,{copilotUsage:{totalNanoAiu:0}})).nano_aiu,0,'an explicit zero stays zero');
 assert.equal(usageRow({...ev(3),checkpoint:true}),null,'replayed checkpoint events are not new calls');
 assert.equal(usageRow({type:'assistant.message',data:{}}),null);
 assert.equal(usageRow({type:'assistant.usage',data:{accounting:{usageId:'bad id with spaces'}}}),null);
 assert.equal(usageRow(ev(4,{apiCallId:'chatcmpl-1',accounting:undefined})).usage_id,'chatcmpl-1');
});
test('retry semantics: every real execution is its own run (own prompt fingerprint and usage); retries share a request key',async()=>{
 const a={ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:REQ};
 assert.equal(requestKeyHash(a),requestKeyHash({...a}));assert.match(requestKeyHash(a),/^[0-9a-f]{64}$/);
 for(const k of ['ownerId','surface','requestKey'])assert.notEqual(requestKeyHash({...a,[k]:k==='ownerId'?THREAD:k==='surface'?'delegation':'x'}),requestKeyHash(a),k);
 const db=fakeDb();const l=createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:quiet});
 // Same request id, two REAL executions with a different prompt and model.
 const first=l.start({...a,crow:crowContext('chat'),model:'model-a',prompt:'prompt one'});
 const second=l.start({...a,crow:crowContext('chat'),model:'model-b',prompt:'prompt two'});
 assert.notEqual(first.runId,second.runId,'a new execution never reuses the earlier run');
 const s1=[],s2=[];first.watch({on:(t,h)=>{s1.push(h);return()=>{}}});second.watch({on:(t,h)=>{s2.push(h);return()=>{}}});
 s1[0](ev(1));s1[0](ev(1));s2[0](ev(2));s2[0](ev(3));
 await Promise.all([first.finish('succeeded'),second.finish('succeeded')]);
 const runs=db.calls.filter(c=>table(c)==='POST paperworld_skill_runs_v1').map(c=>c.body);
 assert.equal(runs.length,2);
 assert.equal(runs[0].request_key_sha256,runs[1].request_key_sha256,'grouped as retries of one request');
 assert.notEqual(runs[0].prompt_sha256,runs[1].prompt_sha256);assert.deepEqual(runs.map(r=>r.requested_model),['model-a','model-b']);
 const usage=db.calls.filter(c=>table(c)==='POST paperworld_skill_run_usage_v1').map(c=>c.body);
 assert.deepEqual(usage.map(u=>[u[0].run_id,u.map(x=>x.usage_id)]),[[first.runId,['use-1']],[second.runId,['use-2','use-3']]],
  'each execution keeps its own calls; the duplicate event of run 1 counts once');
});
test('disabled without the service-role secret or with PAPERWORLD_SKILL_LEDGER=off: no writes at all',async()=>{
 for(const opts of [{secret:undefined,env:{}},{secret:'',env:{}},{secret:'not-a-key',env:{}},{secret:SECRET,env:{PAPERWORLD_SKILL_LEDGER:'off'}},{secret:SECRET,env:{PAPERWORLD_SKILL_LEDGER:'OFF'}}]){
  const db=fakeDb();const l=createOutcomeLedger({fetcher:db.fetcher,...opts,warn:quiet});
  assert.equal(l.enabled,false);
  const r=l.start({ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:REQ,crow:crowContext('chat'),model:'m',prompt:PROMPT});
  assert.equal(r.runId,null);r.watch({on:()=>()=>{}});await r.settle({});assert.equal(await r.finish('succeeded'),false);
  assert.deepEqual(db.calls,[]);
 }
});
test('a run: manifest + hashes only, usage once per real call, idempotent writes, finish once',async()=>{
 const db=fakeDb();const l=createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:quiet,clock:()=>Date.parse('2026-11-29T10:00:00Z'),
  randomId:()=>'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'});
 const crow=crowContext('chat');
 const run=l.start({ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:REQ,crow,model:'test-model',prompt:PROMPT});
 const handlers=[];const session={on:(type,h)=>{assert.equal(type,'assistant.usage');handlers.push(h);return()=>handlers.splice(0)}};
 run.watch(session);
 handlers[0](ev(1));handlers[0](ev(1));handlers[0]({...ev(1),id:'ev-dup'});// same call reported again
 handlers[0](ev(2,{inputTokens:undefined}));handlers[0]({...ev(9),checkpoint:true});
 const p1=run.finish('succeeded'),p2=run.finish('failed',{errorCode:'late'});
 assert.equal(p1,p2,'finish runs once');assert.equal(await p1,true);
 assert.equal(handlers.length,0,'unsubscribed after finish');
 const [ins,usage,patch]=db.calls;
 assert.equal(db.calls.length,3);
 // 1. run row: idempotent insert, hashes and manifest only.
 assert.match(ins.url,/paperworld_skill_runs_v1\?on_conflict=run_id$/);assert.equal(ins.prefer,'resolution=ignore-duplicates,return=minimal');
 assert.equal(ins.body.run_id,run.runId);assert.equal(ins.body.prompt_sha256,require('node:crypto').createHash('sha256').update(PROMPT).digest('hex'));
 assert.equal(ins.body.prompt_chars,PROMPT.length);assert.equal(ins.body.technical_status,'started');assert.equal(ins.body.engine,'on');
 assert.equal(ins.body.run_id,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');assert.equal(ins.body.usage_status,'pending');
 assert.deepEqual(ins.body.skills,JSON.parse(JSON.stringify(crow.manifest)));
 assert.deepEqual(ins.body.skills.map(s=>s.name),['songwriting','suno-prompting']);
 for(const s of ins.body.skills)assert.match(s.contentSha256,/^[0-9a-f]{64}$/);
 // 2. usage: two distinct calls, idempotent on (run_id, usage_id).
 assert.match(usage.url,/paperworld_skill_run_usage_v1\?on_conflict=run_id,usage_id$/);assert.equal(usage.prefer,'resolution=ignore-duplicates,return=minimal');
 assert.deepEqual(usage.body.map(u=>u.usage_id),['use-1','use-2']);assert.equal(usage.body[1].input_tokens,null);
 // 3. finish: only moves a run out of 'started', once.
 assert.equal(patch.method,'PATCH');assert.match(patch.url,new RegExp('run_id=eq\\.'+run.runId+'&technical_status=eq\\.started$'));
 assert.deepEqual(patch.body,{technical_status:'succeeded',finished_at:'2026-11-29T10:00:00.000Z',error_code:null,
  usage_status:'recorded',usage_reconciliation:'unavailable'});
 // Privacy: no prompt or text anywhere in what was sent.
 for(const c of db.calls){assert.ok(!c.raw.includes('SYNTHETIC PROMPT'));assert.ok(!c.raw.includes('Lost Wanderer'))}
});
test('a failed run records a code; a verified result is separate from technical success',async()=>{
 const db=fakeDb();const l=createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:quiet});
 let r=l.start({ownerId:OWNER,directorId:'studio-director',surface:'delegation',requestKey:'a',crow:crowContext('delegation'),model:'m',prompt:'p'});
 await r.finish('failed',{errorCode:'model_reply'});
 assert.equal(db.calls.at(-1).body.technical_status,'failed');assert.equal(db.calls.at(-1).body.error_code,'model_reply');
 assert.equal(db.calls.length,2,'no usage row when the SDK reported none (NULL, not 0)');
 r=l.start({ownerId:OWNER,directorId:'studio-director',surface:'thursday-song',requestKey:'b',crow:crowContext('thursday-song'),model:'m',prompt:'p'});
 await r.finish('succeeded',{verified:{ok:false,reason:'song_incomplete'}});
 assert.deepEqual({...db.calls.at(-1).body,finished_at:0},{technical_status:'succeeded',finished_at:0,error_code:null,usage_status:'none',
  usage_reconciliation:'unavailable',verified_result:'not_verified',verified_reason:'song_incomplete'});
 r=l.start({ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:'c',crow:crowContext('chat'),model:'m',prompt:'p'});
 await r.finish('failed',{errorCode:'Not A Code!'});assert.equal(db.calls.at(-1).body.error_code,'unclassified');
 assert.ok(!('owner_acceptance' in db.calls.at(-1).body),'only the owner records acceptance');
});
test('the ledger never breaks the AI path: bad input, network errors and missing events are swallowed',async()=>{
 const warns=[];const db=fakeDb({fail:true});
 const l=createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:(...a)=>warns.push(a.join(' '))});
 const r=l.start({ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:REQ,crow:crowContext('chat'),model:'m',prompt:'p'});
 r.watch(null);r.watch({});r.watch({on(){throw Error('x')}});
 assert.equal(await r.finish('succeeded'),false);
 assert.deepEqual(db.calls.map(table),['POST paperworld_skill_runs_v1','POST paperworld_skill_runs_v1'],'one retry of the insert, then nothing');
 for(const bad of [{},{ownerId:'x'},{ownerId:OWNER,directorId:'studio-director',surface:'email',requestKey:'a',crow:{}},
  {ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:'',crow:{}},{ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:'a'}]){
  const n=l.start(bad);assert.equal(n.runId,null);assert.equal(await n.finish('succeeded'),false);
 }
 const throwing=createOutcomeLedger({fetcher:async()=>{throw Error('network down')},secret:SECRET,env:{},warn:quiet});
 assert.equal(await throwing.start({ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:'z',crow:crowContext('chat'),model:'m',prompt:'p'}).finish('succeeded'),false);
 assert.ok(warns.length>=1&&warns.every(w=>/^\[skill-ledger\] [a-z_0-9]+$/.test(w)),'codes only');
});
// ---------- wired into Crow's paths ----------
function fakeClient(prompts,emit){
 return async()=>({start:async()=>{},stop:async()=>{},
  listModels:async()=>[{id:'test-model',billing:{tokenPrices:{inputPrice:1,outputPrice:2,batchSize:1000}}}],
  createSession:async()=>{const hs=[];return {on:(t,h)=>{if(t==='assistant.usage')hs.push(h);return()=>{}},
   sendAndWait:async({prompt})=>{prompts.push(prompt);if(emit)hs.forEach(h=>{h(ev(prompts.length));h(ev(prompts.length))});return {data:{content:'synthetic reply'}}},
   disconnect:async()=>{}}}});
}
async function directChat(agentId,outcomeLedger){
 const {makeDirectorChat,CONSENT}=require('../server/director-direct-chat.cjs');
 const prompts=[];
 const api=makeDirectorChat({oauth:{getLinkedToken:()=>'gho_TEST123456789'},
  guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true},
  memoryLoader:{load:async a=>({actor:a.actor,projectId:{'listening-director':'workshop','pokemon-director':'pokemon','studio-director':'studio','wellbeing-director':'wellbeing','shop-director':'shop','markets-director':'markets'}[a.actor],text:'synthetic',included:1,capabilitiesGranted:[],untrustedContent:true})},
  threadRecall:{load:async()=>({text:'',messageCount:0})},replyPersistence:{save:async()=>false},
  taskIntake:{available:async()=>false,submit:async()=>{throw Error('x')}},mattThreadLookup:async()=>null,
  fetcher:async()=>({ok:true,status:200,json:async()=>[]}),budgetVerified:()=>true,
  clientFactory:fakeClient(prompts,true),outcomeLedger});
 const r=await api.handle({headers:{origin:'https://mr-tanq.github.io',authorization:'Bearer aaa.bbb.fake12345678'},
  body:JSON.stringify({agentId,threadId:THREAD,requestId:REQ,message:'Synthetic question?',consent:CONSENT})});
 return {r,prompts};
}
test('direct chat: a Crow reply writes one ledger run with the real usage; other Directors write nothing',async()=>{
 const db=fakeDb();const l=createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:quiet});
 const {r,prompts}=await directChat('studio-director',l);
 assert.equal(r.status,200);
 await new Promise(res=>setImmediate(res));await new Promise(res=>setTimeout(res,5));
 assert.deepEqual(db.calls.map(c=>c.method+' '+c.url.split('/rest/v1/')[1].split('?')[0]).sort(),
  ['PATCH paperworld_skill_runs_v1','PATCH paperworld_skill_runs_v1','POST paperworld_skill_run_usage_v1','POST paperworld_skill_runs_v1'],
  'insert, usage, finish and the result link (here: the reply was not stored)');
 assert.equal(db.calls[0].url.includes('paperworld_skill_runs_v1?on_conflict'),true,'the run row is written first');
 assert.ok(db.calls.some(c=>c.method==='PATCH'&&c.body.result_link_status==='not_persisted'));
 assert.equal(db.calls[0].body.prompt_sha256,require('node:crypto').createHash('sha256').update(prompts[0]).digest('hex'));
 assert.equal(db.calls[0].body.surface,'chat');assert.equal(db.calls[1].body.length,1,'one real call, reported twice, counted once');
 for(const id of ['listening-director','pokemon-director','wellbeing-director','shop-director','markets-director']){
  const d2=fakeDb();await directChat(id,createOutcomeLedger({fetcher:d2.fetcher,secret:SECRET,env:{},warn:quiet}));
  await new Promise(res=>setTimeout(res,5));
  assert.deepEqual(d2.calls,[],id);
 }
});
test('wiring: Crow delegation and the Thursday song start a run; the prompt text itself is unchanged (golden)',()=>{
 const src=f=>fs.readFileSync(f,'utf8');
 const md=src('server/matt-delegation.cjs');
 assert.match(md,/const crowRun=crow\?runs\.start\(\{ownerId,directorId:route,surface:'delegation',requestKey:data\.requestId,crow,model,prompt:directorPrompt,brief:data\.message\}\):null;/);
 assert.match(md,/run\?\.watch\(session\);/);
 const ip=src('server/initiative-proposals.cjs');
 assert.match(ip,/runs\.start\(\{ownerId,directorId:'studio-director',surface:'thursday-song',requestKey:id,crow:crowRun,model,prompt,brief:'thursday-song:'\+id\}\)/);
 assert.match(ip,/verified:\{ok:!!song&&!blocked/);
 const dc=src('server/director-direct-chat.cjs');
 assert.match(dc,/if\(crow\)run=runs\.start\(\{ownerId,directorId:agentId,surface:'chat',requestKey:data\.requestId,crow,model:priced\[0\]\.id,prompt,brief:data\.message\}\);/);
});
test('SQL: separate outcomes, NULL-not-zero totals, owner-only reads, no text columns',()=>{
 const sql=fs.readFileSync('sql/paperworld_skill_ledger_v1.sql','utf8');
 for(const c of ['technical_status','verified_result','owner_acceptance','prompt_sha256','primary key (run_id,usage_id)','security_invoker=true'])assert.ok(sql.includes(c),c);
 assert.doesNotMatch(sql,/^\s*(prompt|reply|response|content|lyrics|body|message)\s+text\b/im,'no text columns for prompts or replies');
 assert.match(sql,/nullif\(count\(u\.usage_id\),0\)/);
 assert.match(sql,/grant select on public\.paperworld_skill_runs_v1, public\.paperworld_skill_run_usage_v1 to authenticated;/);
 assert.doesNotMatch(sql,/grant (insert|update|delete|all)[^;]*to authenticated/i);
});

test('usage write failure: the run still leaves "started"; task result and usage recording are separate',async()=>{
 const db=fakeDb({failWhen:c=>table(c)==='POST paperworld_skill_run_usage_v1'?503:0});
 const warns=[];const l=createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:(...a)=>warns.push(a.join(' '))});
 const r=l.start({ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:REQ,crow:crowContext('chat'),model:'m',prompt:'p'});
 const hs=[];r.watch({on:(t,h)=>{hs.push(h);return()=>{}}});hs[0](ev(1));
 assert.equal(await r.finish('succeeded'),true);
 assert.deepEqual(db.calls.map(table),['POST paperworld_skill_runs_v1','POST paperworld_skill_run_usage_v1','POST paperworld_skill_run_usage_v1','PATCH paperworld_skill_runs_v1'],'usage retried once, then the run is finished anyway');
 const patch=db.calls.at(-1).body;
 assert.equal(patch.technical_status,'succeeded','the task itself succeeded');
 assert.equal(patch.usage_status,'write_failed','and the usage recording failed, separately');
 assert.ok(warns.some(w=>/usage_ledger_http_503/.test(w)));
 // A transient PATCH failure is retried once.
 let n=0;const db2=fakeDb({failWhen:c=>c.method==='PATCH'&&n++===0?502:0});
 const l2=createOutcomeLedger({fetcher:db2.fetcher,secret:SECRET,env:{},warn:quiet});
 assert.equal(await l2.start({ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:'k',crow:crowContext('chat'),model:'m',prompt:'p'}).finish('failed',{errorCode:'model_reply'}),true);
 assert.equal(db2.calls.filter(c=>c.method==='PATCH').length,2);
});
test('before migration v2: writes fall back to the v1 columns, so the run is never lost',async()=>{
 const V2=['request_key_sha256','usage_status','sdk_reported_calls','sdk_reported_nano_aiu','usage_reconciliation'];
 const db=fakeDb({failWhen:c=>c.url.includes('paperworld_skill_runs_v1')&&V2.some(k=>k in (c.body||{}))?400:0});
 const l=createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:quiet});
 const r=l.start({ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:REQ,crow:crowContext('chat'),model:'m',prompt:'p'});
 assert.equal(await r.finish('succeeded'),true);
 const ok=db.calls.filter((c,i)=>!(c.url.includes('paperworld_skill_runs_v1')&&V2.some(k=>k in (c.body||{}))));
 assert.deepEqual(ok.map(table),['POST paperworld_skill_runs_v1','PATCH paperworld_skill_runs_v1']);
 for(const c of ok)for(const k of V2)assert.ok(!(k in c.body),k);
});
test('SDK cross-check: captured events vs the session totals (getMetrics), no double count, no lost final events',async()=>{
 assert.deepEqual(metricsTotals({modelMetrics:{a:{requests:{count:2,cost:1}},b:{requests:{count:1,cost:0}}},totalNanoAiu:9000,aiCreditsStatus:'complete'}),{calls:3,nanoAiu:9000});
 assert.deepEqual(metricsTotals({modelMetrics:{a:{requests:{count:1}}},totalNanoAiu:0,aiCreditsStatus:'unavailable'}),{calls:1,nanoAiu:null},'unavailable is not zero');
 assert.equal(metricsTotals({modelMetrics:{a:{requests:{count:-1}}}}),null);assert.equal(metricsTotals(null),null);
 assert.equal(usageRow(ev(5,{aiCreditsStatus:'unavailable',copilotUsage:{totalNanoAiu:0}})).nano_aiu,null,'per call too');
 const run=async(events,metrics)=>{
  const db=fakeDb();const l=createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:quiet});
  const r=l.start({ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:REQ,crow:crowContext('chat'),model:'m',prompt:'p'});
  const hs=[];const session={on:(t,h)=>{hs.push(h);return()=>{}},rpc:{usage:{getMetrics:async()=>metrics}}};
  r.watch(session);for(const e of events)hs[0](e);
  await r.settle(session);
  const f=r.finish('succeeded');
  hs[0](ev(99));// an event after finish() started must not change the recorded run
  await f;
  return db.calls.at(-1).body;
 };
 let p=await run([ev(1),ev(1),ev(2)],{modelMetrics:{m:{requests:{count:2}}},totalNanoAiu:6000,aiCreditsStatus:'complete'});
 assert.deepEqual([p.usage_reconciliation,p.sdk_reported_calls,p.sdk_reported_nano_aiu],['match',2,6000]);
 p=await run([ev(1)],{modelMetrics:{m:{requests:{count:2}}},totalNanoAiu:6000,aiCreditsStatus:'complete'});
 assert.equal(p.usage_reconciliation,'mismatch','a lost event is visible, not hidden');
 p=await run([ev(1),ev(2)],{modelMetrics:{m:{requests:{count:2}}},totalNanoAiu:5000,aiCreditsStatus:'complete'});
 assert.equal(p.usage_reconciliation,'mismatch','credits must agree too');
 p=await run([ev(1)],null);assert.equal(p.usage_reconciliation,'unavailable');
 // getMetrics that never answers is bounded.
 const db=fakeDb();const l=createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:quiet,metricsTimeoutMs:20});
 const r=l.start({ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:REQ,crow:crowContext('chat'),model:'m',prompt:'p'});
 const t0=Date.now();await r.settle({rpc:{usage:{getMetrics:()=>new Promise(()=>{})}}});assert.ok(Date.now()-t0<500);
});
test('Thursday song: the ledger is not awaited, and pending writes are drained on shutdown',async()=>{
 const ip=fs.readFileSync('server/initiative-proposals.cjs','utf8');
 assert.match(ip,/\n  if\(run\)run\.finish\(reply\?'succeeded':'failed'/);
 assert.doesNotMatch(ip,/await run\.finish/);
 assert.match(fs.readFileSync('server/render-matt.cjs','utf8'),/process\.once\('SIGTERM',\(\)=>\{require\('\.\/skills\/outcome-ledger\.cjs'\)\.drainLedgers\(3000\)/);
 let release;const slow=async()=>{await new Promise(r=>{release=r});return {ok:true,status:201}};
 const l=createOutcomeLedger({fetcher:slow,secret:SECRET,env:{},warn:quiet});
 const r=l.start({ownerId:OWNER,directorId:'studio-director',surface:'thursday-song',requestKey:'w',crow:crowContext('thursday-song'),model:'m',prompt:'p'});
 const f=r.finish('succeeded');
 assert.equal(await drainLedgers(20),false,'still writing: drain gives up after its limit');
 const loop=setInterval(()=>release&&release(),2);
 assert.equal(await drainLedgers(1000),true);clearInterval(loop);assert.equal(await f,true);
});
test('wiring: SDK totals are read before each Crow session closes',()=>{
 const src=f=>fs.readFileSync(f,'utf8');
 assert.match(src('server/director-direct-chat.cjs'),/if\(run\)\{await run\.settle\(session\);run\.finish\('succeeded'\)\}/);
 assert.match(src('server/matt-delegation.cjs'),/if\(run\)await run\.settle\(session\);[^\n]*\n    stage='session_close';/);
 assert.match(src('server/initiative-proposals.cjs'),/try\{await beforeClose\?\.\(session\)\}catch\(_\)\{\}/);
});
test('migration v2 is additive: no drop/delete/truncate outside comments, v1 file unchanged in shape',()=>{
 const code=fs.readFileSync('sql/paperworld_skill_ledger_v2.sql','utf8').split('\n').filter(l=>!/^\s*--/.test(l)).join('\n');
 assert.doesNotMatch(code,/\b(drop|delete|truncate)\b/i);
 assert.match(code,/add column if not exists request_key_sha256/);
 assert.match(code,/add column if not exists usage_status/);
 assert.match(code,/'stale'/);
 const v1=fs.readFileSync('sql/paperworld_skill_ledger_v1.sql','utf8');
 assert.doesNotMatch(v1,/request_key_sha256|usage_status/,'the installed v1 file is not edited');
});
