'use strict';
// Skills Engine V1.1, PR 2: Skill Passport API (offline; synthetic runs; no AI).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {buildPassport,makeSkillPassport,staticSkills,knownSum,FIELDS}=require('../server/skills/skill-passport.cjs');
const {REGISTRY,DIRECTORS}=require('../server/skills/skill-registry.cjs');
const {createRenderMattServer}=require('../server/render-matt.cjs');
const OWNER='11111111-1111-4111-8111-111111111111',APP='https://mr-tanq.github.io';
const S=(name,version,sha,source='skill')=>({name,version,contentSha256:sha,source});
const run=(id,o={})=>({run_id:id,director_id:'studio-director',surface:'chat',engine:'on',started_at:'2026-11-2'+id+'T10:00:00Z',
 effective_status:'succeeded',verified_result:null,model_calls:1,ai_credits_status:'complete',nano_aiu:1000,usage_status:'recorded',
 usage_reconciliation:'match',skill_count:2,skills:[S('songwriting','1.1','a1'),S('suno-prompting','1.0','b1')],fallbacks:[],
 result_link_status:'linked',latest_verdict:null,feedback_changes:0,...o});
const SKILLS=[{name:'songwriting',description:'d1',version:'1.1',sha256:'f1',data:'general',surfaces:['chat'],loaded:true},
 {name:'suno-prompting',description:'d2',version:'1.0',sha256:'f2',data:'general',surfaces:['chat'],loaded:true}];

test('Director totals count each run ONCE; per-skill usage is the shared run usage, flagged shared',()=>{
 const rows=[run(1),run(2,{latest_verdict:'useful'}),run(3,{skills:[S('songwriting','1.1','a1')],skill_count:1,model_calls:2,nano_aiu:4000,latest_verdict:'needs_work'})];
 const p=buildPassport({directorId:'studio-director',window:'7d',skills:SKILLS,rows});
 assert.equal(p.director.runs,3);
 assert.equal(p.director.usage.modelCalls,4,'1+1+2: each run once, never once per skill');
 assert.equal(p.director.usage.nanoAiu,6000);
 const [sw,sp]=p.skills;
 assert.equal(sw.runs,3);assert.equal(sp.runs,2);
 assert.deepEqual({calls:sw.sharedRunUsage.modelCalls,shared:sw.sharedRunUsage.shared,withOthers:sw.sharedRunUsage.runsSharedWithOtherSkills},{calls:4,shared:true,withOthers:2});
 assert.equal(sp.sharedRunUsage.modelCalls,2);
 assert.ok(sw.sharedRunUsage.modelCalls+sp.sharedRunUsage.modelCalls>p.director.usage.modelCalls,'adding skills would double count: the API marks them shared');
});
test('feedback per skill is the run\'s, "associated", never a skill score',()=>{
 const p=buildPassport({directorId:'studio-director',window:'all',skills:SKILLS,rows:[run(1,{latest_verdict:'useful'}),run(2,{latest_verdict:'needs_work'}),run(3)]});
 assert.deepEqual(p.director.feedback,{useful:1,needsWork:1,none:1,linkedResults:3});
 for(const s of p.skills)assert.equal(s.feedback.kind,'associated_run_feedback');
 const txt=JSON.stringify(p);
 assert.doesNotMatch(txt,/"(score|xp|level|rating|grade|points|percent)\w*"/i,'no invented scores');
 assert.equal(p.rules.feedbackPerSkillIsAssociated,true);assert.equal(p.rules.usagePerSkillIsShared,true);
});
test('unknown is null, never 0: failed/pending usage, missing credits, no runs',()=>{
 let p=buildPassport({directorId:'studio-director',window:'7d',skills:SKILLS,rows:[]});
 assert.equal(p.director.runs,0);assert.equal(p.director.usage.modelCalls,null);assert.equal(p.director.usage.nanoAiu,null);
 assert.equal(p.director.usage.status,'unavailable');
 p=buildPassport({directorId:'studio-director',window:'7d',skills:SKILLS,rows:[run(1,{usage_status:'write_failed',model_calls:null}),run(2,{ai_credits_status:'unavailable',nano_aiu:null})]});
 assert.equal(p.director.usage.modelCalls,1);assert.equal(p.director.usage.runsWithUnknownCalls,1);
 assert.equal(p.director.usage.nanoAiu,1000);assert.equal(p.director.usage.status,'partial');assert.equal(p.director.usage.runsWithoutAmount,1);
 p=buildPassport({directorId:'studio-director',window:'7d',skills:SKILLS,rows:[run(1,{model_calls:null,nano_aiu:null,ai_credits_status:'unavailable',usage_status:'none'})]});
 assert.equal(p.director.usage.modelCalls,null);assert.equal(p.director.usage.nanoAiu,null);
 assert.deepEqual(knownSum([null,'7',3]),{value:10,known:2,unknown:1},'bigint strings from PostgREST are read');
});
test('version history per skill: first/last use, runs, source (fallback shown)',()=>{
 const rows=[run(1,{skills:[S('songwriting','1.0','a0')]}),run(2),run(3,{skills:[S('songwriting','1.1','a1','legacy-fallback')],fallbacks:[{name:'songwriting'}]})];
 const p=buildPassport({directorId:'studio-director',window:'all',skills:SKILLS,rows});
 const v=p.skills[0].versions;
 assert.deepEqual(v.map(x=>[x.version,x.contentSha256,x.runs,x.source.join('+')]),[['1.0','a0',1,'skill'],['1.1','a1',2,'legacy-fallback+skill']]);
 assert.equal(v[0].firstUsed,'2026-11-21T10:00:00Z');assert.equal(v[1].lastUsed,'2026-11-23T10:00:00Z');
 assert.equal(p.director.fallbacks,1);
});
test('generic: every Director answers the same way; only Crow has skills now (from the registry)',()=>{
 for(const id of Object.keys(DIRECTORS)){
  const s=staticSkills({registry:REGISTRY,root:'.github/skills',directorId:id});
  if(id==='studio-director'){assert.deepEqual(s.map(x=>[x.name,x.loaded,x.surfaces.join()]),[['songwriting',true,'chat,delegation,thursday-song'],['suno-prompting',true,'chat,delegation,thursday-song']])}
  else assert.deepEqual(s,[],id);
 }
 assert.equal(staticSkills({registry:REGISTRY,root:'.github/skills',directorId:'ghost'}),null);
});
// ---------- the real endpoint over HTTP (real guard, owner token forwarded) ----------
const realFetch=globalThis.fetch;
async function withServer(rows,fn,{userId=OWNER,ledgerStatus=200}={}){
 const seen=[];
 globalThis.fetch=async(url,opts)=>{
  const u=String(url);
  if(u.startsWith('http://127.0.0.1'))return realFetch(url,opts);
  if(u.includes('/auth/v1/user'))return {ok:true,status:200,json:async()=>({id:userId,aud:'authenticated'})};
  if(u.includes('/rest/v1/paperworld_skill_run_facts_v1')){seen.push({url:u,auth:opts.headers.Authorization,apikey:opts.headers.apikey});
   return {ok:ledgerStatus===200,status:ledgerStatus,json:async()=>rows}}
  throw Error('unexpected network call: '+u.slice(0,50));
 };
 const app=createRenderMattServer();const a=await app.listen({port:0,host:'127.0.0.1'});
 try{return await fn('http://127.0.0.1:'+a.port+'/skills/passport',seen)}finally{await app.close();globalThis.fetch=realFetch}
}
const post=(url,body,headers={})=>realFetch(url,{method:'POST',headers:{origin:APP,authorization:'Bearer user.jwt.token12345','content-type':'application/json',...headers},body:JSON.stringify(body)});
test('endpoint: reads the ledger with the OWNER\'s token (RLS), never the service role; CORS on every answer',async()=>{
 await withServer([run(1),run(2,{latest_verdict:'useful'})],async(url,seen)=>{
  const r=await post(url,{directorId:'studio-director',window:'30d'});
  assert.equal(r.status,200);assert.equal(r.headers.get('access-control-allow-origin'),APP);
  const p=await r.json();
  assert.equal(p.director.runs,2);assert.equal(p.enabled,true);
  assert.deepEqual(p.layers.map(l=>l.layer).sort(),['knowledge:lost-wanderer','owner:crow','safety:crow','skill:songwriting','skill:suno-prompting']);
  assert.equal(seen.length,1);
  assert.equal(seen[0].auth,'Bearer user.jwt.token12345','the owner token');
  assert.match(seen[0].apikey,/^sb_publishable_/,'publishable key, not the service role');
  assert.match(seen[0].url,/director_id=eq\.studio-director&started_at=gte\./);
  assert.ok(seen[0].url.includes('select='+FIELDS),'explicit columns, no note');
  assert.doesNotMatch(FIELDS,/\bnote\b|content|prompt/);
 });
});
test('endpoint: Directors without skills (incl. private Dave and Mike) answer "no skills" and are never queried',async()=>{
 await withServer([run(1)],async(url,seen)=>{
  for(const id of ['wellbeing-director','markets-director','listening-director','pokemon-director','shop-director']){
   const p=await (await post(url,{directorId:id,window:'all'})).json();
   assert.deepEqual([p.enabled,p.skills.length,p.director.runs],[false,0,0],id);
  }
  assert.equal(seen.length,0,'no ledger read for them');
 });
});
test('endpoint: bad input, wrong origin, failed identity or ledger give fixed codes with CORS',async()=>{
 await withServer([],async url=>{
  for(const b of [{directorId:'ghost',window:'7d'},{directorId:'studio-director',window:'1y'},{directorId:'studio-director'},{directorId:'studio-director',window:'7d',extra:1}])
   assert.deepEqual([(await post(url,b)).status],[400],JSON.stringify(b));
  const w=await post(url,{directorId:'studio-director',window:'7d'},{origin:'https://evil.example'});
  assert.equal(w.status,403);assert.equal(w.headers.get('access-control-allow-origin'),APP);
  const pre=await realFetch(url,{method:'OPTIONS',headers:{origin:APP,'access-control-request-method':'POST'}});assert.equal(pre.status,204);
 });
 await withServer([],async url=>{
  const r=await post(url,{directorId:'studio-director',window:'7d'});
  assert.deepEqual(await r.json(),{error:'ledger_unavailable',stage:'ledger_read'});assert.equal(r.headers.get('access-control-allow-origin'),APP);
 },{ledgerStatus:500});
});
test('read-only and no AI: the module never writes, never starts Copilot, never reads feedback notes',()=>{
 const src=fs.readFileSync('server/skills/skill-passport.cjs','utf8');
 assert.doesNotMatch(src,/method:'(POST|PATCH|DELETE)'|createSession|clientFactory|SERVICE_ROLE|skill_run_feedback_v1/);
});
