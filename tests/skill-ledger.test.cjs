'use strict';
// Skills Engine V1, step 4: Outcome Ledger & usage tracking (offline, synthetic, no AI).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {createOutcomeLedger,usageRow,runIdFor}=require('../server/skills/outcome-ledger.cjs');
const {crowContext}=require('../server/crow/crow-context.cjs');
const OWNER='11111111-1111-4111-8111-111111111111',THREAD='22222222-2222-4222-8222-222222222222',REQ='33333333-3333-4333-8333-333333333333';
const SECRET='sb_secret_SYNTHETIC_TEST_ONLY';
const PROMPT='SYNTHETIC PROMPT TEXT that must never be stored';
function fakeDb({fail=false}={}){
 const calls=[];
 const fetcher=async(url,opts)=>{calls.push({url,method:opts.method,prefer:opts.headers.Prefer,body:opts.body?JSON.parse(opts.body):undefined,raw:opts.body});
  return fail?{ok:false,status:500}:{ok:true,status:201}};
 return {calls,fetcher};
}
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
test('run id: one per execution, the same for a retry of the same request',()=>{
 const a={ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:REQ};
 assert.equal(runIdFor(a),runIdFor({...a}));
 assert.match(runIdFor(a),/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
 for(const k of ['ownerId','surface','requestKey'])assert.notEqual(runIdFor({...a,[k]:k==='ownerId'?THREAD:k==='surface'?'delegation':'x'}),runIdFor(a),k);
});
test('disabled without the service-role secret or with PAPERWORLD_SKILL_LEDGER=off: no writes at all',async()=>{
 for(const opts of [{secret:undefined,env:{}},{secret:'',env:{}},{secret:'not-a-key',env:{}},{secret:SECRET,env:{PAPERWORLD_SKILL_LEDGER:'off'}},{secret:SECRET,env:{PAPERWORLD_SKILL_LEDGER:'OFF'}}]){
  const db=fakeDb();const l=createOutcomeLedger({fetcher:db.fetcher,...opts,warn:quiet});
  assert.equal(l.enabled,false);
  const r=l.start({ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:REQ,crow:crowContext('chat'),model:'m',prompt:PROMPT});
  assert.equal(r.runId,null);r.watch({on:()=>()=>{}});assert.equal(await r.finish('succeeded'),false);
  assert.deepEqual(db.calls,[]);
 }
});
test('a run: manifest + hashes only, usage once per real call, idempotent writes, finish once',async()=>{
 const db=fakeDb();const l=createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:quiet,clock:()=>Date.parse('2026-11-29T10:00:00Z')});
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
 assert.deepEqual(ins.body.skills,JSON.parse(JSON.stringify(crow.manifest)));
 assert.deepEqual(ins.body.skills.map(s=>s.name),['songwriting','suno-prompting']);
 for(const s of ins.body.skills)assert.match(s.contentSha256,/^[0-9a-f]{64}$/);
 // 2. usage: two distinct calls, idempotent on (run_id, usage_id).
 assert.match(usage.url,/paperworld_skill_run_usage_v1\?on_conflict=run_id,usage_id$/);assert.equal(usage.prefer,'resolution=ignore-duplicates,return=minimal');
 assert.deepEqual(usage.body.map(u=>u.usage_id),['use-1','use-2']);assert.equal(usage.body[1].input_tokens,null);
 // 3. finish: only moves a run out of 'started', once.
 assert.equal(patch.method,'PATCH');assert.match(patch.url,new RegExp('run_id=eq\\.'+run.runId+'&technical_status=eq\\.started$'));
 assert.deepEqual(patch.body,{technical_status:'succeeded',finished_at:'2026-11-29T10:00:00.000Z',error_code:null});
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
 assert.deepEqual({...db.calls.at(-1).body,finished_at:0},{technical_status:'succeeded',finished_at:0,error_code:null,verified_result:'not_verified',verified_reason:'song_incomplete'});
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
 assert.equal(db.calls.length,1,'nothing more after the insert failed');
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
 assert.deepEqual(db.calls.map(c=>c.method+' '+c.url.split('/rest/v1/')[1].split('?')[0]),
  ['POST paperworld_skill_runs_v1','POST paperworld_skill_run_usage_v1','PATCH paperworld_skill_runs_v1']);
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
 assert.match(md,/const crowRun=crow\?runs\.start\(\{ownerId,directorId:route,surface:'delegation',requestKey:data\.requestId,crow,model,prompt:directorPrompt\}\):null;/);
 assert.match(md,/run\?\.watch\(session\);/);
 const ip=src('server/initiative-proposals.cjs');
 assert.match(ip,/runs\.start\(\{ownerId,directorId:'studio-director',surface:'thursday-song',requestKey:id,crow:crowRun,model,prompt\}\)/);
 assert.match(ip,/verified:\{ok:!!song&&!blocked/);
 const dc=src('server/director-direct-chat.cjs');
 assert.match(dc,/if\(crow\)run=runs\.start\(\{ownerId,directorId:agentId,surface:'chat',requestKey:data\.requestId,crow,model:priced\[0\]\.id,prompt\}\);/);
});
test('SQL: separate outcomes, NULL-not-zero totals, owner-only reads, no text columns',()=>{
 const sql=fs.readFileSync('sql/paperworld_skill_ledger_v1.sql','utf8');
 for(const c of ['technical_status','verified_result','owner_acceptance','prompt_sha256','primary key (run_id,usage_id)','security_invoker=true'])assert.ok(sql.includes(c),c);
 assert.doesNotMatch(sql,/^\s*(prompt|reply|response|content|lyrics|body|message)\s+text\b/im,'no text columns for prompts or replies');
 assert.match(sql,/nullif\(count\(u\.usage_id\),0\)/);
 assert.match(sql,/grant select on public\.paperworld_skill_runs_v1, public\.paperworld_skill_run_usage_v1 to authenticated;/);
 assert.doesNotMatch(sql,/grant (insert|update|delete|all)[^;]*to authenticated/i);
});
