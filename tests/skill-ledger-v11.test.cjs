'use strict';
// Skills Engine V1.1, PR 1: result linking + feedback history (offline, synthetic, no AI).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createOutcomeLedger,RESULT_KIND}=require('../server/skills/outcome-ledger.cjs');
const {crowContext}=require('../server/crow/crow-context.cjs');
const OWNER='11111111-1111-4111-8111-111111111111',THREAD='22222222-2222-4222-8222-222222222222',REQ='33333333-3333-4333-8333-333333333333';
const SECRET='sb_secret_SYNTHETIC_TEST_ONLY';
const quiet=()=>{};
function fakeDb(failWhen=()=>0){
 const calls=[];
 return {calls,fetcher:async(url,opts)=>{const c={url,method:opts.method,body:opts.body?JSON.parse(opts.body):undefined};calls.push(c);
  const st=failWhen(c);return st?{ok:false,status:st}:{ok:true,status:201}}};
}
const start=(l,surface='chat',key=REQ)=>l.start({ownerId:OWNER,directorId:'studio-director',surface,requestKey:key,crow:crowContext(surface==='thursday-song'?'thursday-song':surface),model:'m',prompt:'p'});
const patches=db=>db.calls.filter(c=>c.method==='PATCH');

test('result kinds: chat -> own reply, delegation -> the stored report in Matt\'s thread, Thursday -> the stored song',()=>{
 assert.deepEqual({...RESULT_KIND},{chat:'director_reply',delegation:'delegated_report','thursday-song':'thursday_song'});
});
test('link: only after a REAL save, to that message, once, and only while unlinked',async()=>{
 const db=fakeDb();const l=createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:quiet,clock:()=>Date.parse('2026-11-29T10:00:00Z')});
 const r=start(l,'delegation');
 const a=r.link({messageId:REQ,persisted:true}),b=r.link({messageId:THREAD,persisted:true});
 assert.equal(a,b,'once per run');assert.equal(await a,true);
 const [p]=patches(db);
 assert.match(p.url,new RegExp('run_id=eq\\.'+r.runId+'&result_message_id=is\\.null$'));
 assert.deepEqual(p.body,{result_message_id:REQ,result_kind:'delegated_report',result_linked_at:'2026-11-29T10:00:00.000Z',result_link_status:'linked'});
 assert.equal(db.calls[0].method,'POST','the run row exists before the link');
});
test('persistence failures, retries and bad ids are never linked: they are recorded as not_persisted',async()=>{
 for(const args of [{persisted:false,messageId:REQ},{persisted:true,messageId:'not-a-uuid'},{persisted:true},{},{persisted:'yes',messageId:REQ}]){
  const db=fakeDb();const r=start(createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:quiet}));
  assert.equal(await r.link(args),false,JSON.stringify(args));
  assert.deepEqual(patches(db).map(p=>p.body),[{result_link_status:'not_persisted'}]);
 }
 // A surface without a stored result kind is never linked.
 const db=fakeDb();const l=createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:quiet});
 const r=l.start({ownerId:OWNER,directorId:'studio-director',surface:'daily-idea',requestKey:'k',crow:crowContext('chat'),model:'m',prompt:'p'});
 assert.equal(await r.link({messageId:REQ,persisted:true}),false);
});
test('a link the database refuses (foreign message, wrong thread, older duplicate, already used) becomes link_rejected',async()=>{
 const warns=[];const db=fakeDb(c=>c.method==='PATCH'&&c.body.result_message_id?400:0);
 const r=start(createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:(...a)=>warns.push(a.join(' '))}),'thursday-song');
 assert.equal(await r.link({messageId:REQ,persisted:true}),false);
 assert.deepEqual(patches(db).map(p=>p.body.result_link_status),['linked','link_rejected']);
 assert.ok(warns.some(w=>/link_ledger_http_400/.test(w)));
 // No run row (insert failed): nothing is linked at all.
 const db2=fakeDb(c=>c.method==='POST'?500:0);
 assert.equal(await start(createOutcomeLedger({fetcher:db2.fetcher,secret:SECRET,env:{},warn:quiet})).link({messageId:REQ,persisted:true}),false);
 assert.equal(patches(db2).length,0);
});
// ---------- wiring ----------
function fakeClient(){
 return async()=>({start:async()=>{},stop:async()=>{},
  listModels:async()=>[{id:'test-model',billing:{tokenPrices:{inputPrice:1,outputPrice:2,batchSize:1000}}}],
  createSession:async()=>({on:()=>()=>{},sendAndWait:async()=>({data:{content:'synthetic reply'}}),disconnect:async()=>{}})});
}
async function directChat(agentId,ledger,saved){
 const {makeDirectorChat,CONSENT}=require('../server/director-direct-chat.cjs');
 const api=makeDirectorChat({oauth:{getLinkedToken:()=>'gho_TEST123456789'},
  guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true},
  memoryLoader:{load:async a=>({actor:a.actor,projectId:{'studio-director':'studio','listening-director':'workshop'}[a.actor],text:'synthetic',included:1,capabilitiesGranted:[],untrustedContent:true})},
  threadRecall:{load:async()=>({text:'',messageCount:0})},replyPersistence:{save:async()=>saved},
  taskIntake:{available:async()=>false,submit:async()=>{throw Error('x')}},mattThreadLookup:async()=>null,
  fetcher:async()=>({ok:true,status:200,json:async()=>[]}),budgetVerified:()=>true,clientFactory:fakeClient(),outcomeLedger:ledger});
 return api.handle({headers:{origin:'https://mr-tanq.github.io',authorization:'Bearer aaa.bbb.fake12345678'},
  body:JSON.stringify({agentId,threadId:THREAD,requestId:REQ,message:'Synthetic question?',consent:CONSENT})});
}
const settle=()=>new Promise(r=>setTimeout(r,10));
test('direct chat: a stored Crow reply links to its message id (the request id); an unstored one is not_persisted',async()=>{
 let db=fakeDb();let r=await directChat('studio-director',createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:quiet}),true);
 assert.equal(r.status,200);assert.equal(r.body.persisted,true);await settle();
 assert.ok(patches(db).some(p=>p.body.result_message_id===REQ&&p.body.result_kind==='director_reply'));
 db=fakeDb();r=await directChat('studio-director',createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:quiet}),false);
 assert.equal(r.body.persisted,false);await settle();
 assert.ok(patches(db).some(p=>p.body.result_link_status==='not_persisted'));
 assert.ok(!patches(db).some(p=>p.body.result_message_id));
 db=fakeDb();await directChat('listening-director',createOutcomeLedger({fetcher:db.fetcher,secret:SECRET,env:{},warn:quiet}),true);await settle();
 assert.deepEqual(db.calls,[],'other Directors: no run, no link');
});
test('delegation and Thursday wiring: link only after the save, and failures say not_persisted',()=>{
 const src=f=>fs.readFileSync(f,'utf8');
 const md=src('server/matt-delegation.cjs');
 assert.match(md,/const userFacing=route==='studio-director'\?report:final;[\s\S]*const persisted=await history\.save\(\{threadId:data\.threadId,ownerId,\s*requestId:data\.requestId,director:route,text:userFacing\}\);\s*\/\/[^\n]*\n[^\n]*\n\s*crowRun\?\.link\(\{messageId:data\.requestId,persisted:persisted===true\}\);/,
  'linked to the stored, user-facing Crow report (not Matt\'s paraphrase), after the save');
 assert.match(md,/diagnostics\(stage\);[\s\S]{0,140}crowRunRef\?\.link\(\{persisted:false\}\);/);
 const ip=src('server/initiative-proposals.cjs');
 assert.match(ip,/if\(!song\)\{run\?\.link\(\{persisted:false\}\);return \{state:'song_incomplete'\}\}/);
 assert.match(ip,/catch\(e\)\{run\?\.link\(\{persisted:false\}\);throw e\}\s*\/\/[^\n]*\n[^\n]*\n\s*run\?\.link\(\{messageId:id,persisted:true\}\);/);
 const dc=src('server/director-direct-chat.cjs');
 assert.match(dc,/run\?\.link\(\{messageId:data\.requestId,persisted\}\);/);
});
test('independence: no prompt path reads feedback; Director Memory untouched; the note stays private',()=>{
 const offenders=[];
 const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
  if(e.isDirectory()){walk(p);continue}
  if(/\.(c?js|mjs)$/.test(e.name)&&/skill_run_feedback|skill_run_latest_feedback/.test(fs.readFileSync(p,'utf8')))offenders.push(p)}};
 walk('server');walk('js');walk('supabase/functions');
 // PR 4: only the app's cloud client records feedback (RPC) and reads the latest choice.
 // No server code, no prompt path and no Edge Function touches it.
 assert.deepEqual(offenders.sort(),['js/cloud.js','js/skill-feedback.js'],'only the app records feedback; no prompt path reads it');
 const cloud=fs.readFileSync('js/cloud.js','utf8');
 assert.doesNotMatch(cloud.slice(cloud.indexOf('async function skillRunsForMessages'),cloud.indexOf('// Matt Routine Loop: owner-authorized')),/select=[^']*\bnote\b/,'the app never reads notes back into a list');
 const sql=fs.readFileSync('sql/paperworld_skill_ledger_v3.sql','utf8');
 const code=sql.split('\n').filter(l=>!/^\s*--/.test(l)).join('\n');
 assert.doesNotMatch(code,/director_memory/i,'approved Director Memory is independent');
 for(const v of ['paperworld_skill_run_latest_feedback_v1','paperworld_skill_run_facts_v1','paperworld_skill_run_skill_facts_v1']){
  const def=code.slice(code.indexOf('create or replace view public.'+v),code.indexOf(';',code.indexOf('create or replace view public.'+v)));
  assert.doesNotMatch(def,/\bnote\b/,v+' never exposes the private note');
 }
 // Additive: the only drops re-create objects this file itself defines.
 for(const m of code.matchAll(/\bdrop\s+(\w+)\s+if exists\s+([\w.]+)/gi))
  assert.ok(['paperworld_skill_run_link_guard','paperworld_skill_feedback_mirror','skill_feedback_owner_select'].includes(m[2].split('.').pop()),m[0]);
 assert.doesNotMatch(code,/\b(delete\s+from|truncate)\b/i,"no data is removed");
 assert.match(code,/run_model_calls/);assert.match(code,/usage_shared_with_other_skills/);assert.match(code,/associated_run_verdict/);
 assert.doesNotMatch(code.replace(/row level security/gi,''),/\b(score|xp|rating|level|points|grade)\w*\b/i,'no invented scores, XP or levels');
});
