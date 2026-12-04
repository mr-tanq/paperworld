'use strict';
// Skills Engine V1, step 5: native Copilot skills spike (offline, fake SDK, no AI).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {makeNativeSkillsSpike,evaluate,gate,BUILTIN_SKILLS,CONSENT,AGENT}=require('../server/skills/native-spike.cjs');
const OWNER='11111111-1111-4111-8111-111111111111',REQ='33333333-3333-4333-8333-333333333333';
const DAY=Date.parse('2026-11-30T10:00:00Z');// Amsterdam 2026-11-30
const H={origin:'https://mr-tanq.github.io',authorization:'Bearer aaa.bbb.fake12345678'};
function fakeSdk({listed,events=[],reply='TITLE: Synthetic\nSUNO STYLE PROMPT: x\nLYRICS:\n[Verse]\nla\n[End]',metrics,reject=null}={}){
 const log={configs:[],sends:0,stopped:false,disconnected:false,disconnects:0,dirs:[]};
 const factory=async opts=>{log.dirs.push(opts.baseDirectory);return {start:async()=>{},stop:async()=>{log.stopped=true},
  listModels:async()=>[{id:'test-model',billing:{tokenPrices:{inputPrice:1,outputPrice:2,batchSize:1000}}}],
  createSession:async cfg=>{log.configs.push(cfg);const hs=[];
   if(reject&&reject(cfg))throw Error('Request session.create failed with message: Invalid params: unknown field customAgents');
   const skillsDir=cfg.skillDirectories?.[0];
   const list=!skillsDir?[]:listed?listed(skillsDir):fs.readdirSync(skillsDir).map(n=>({name:n,path:path.join(skillsDir,n,'SKILL.md'),enabled:true,source:'custom'}));
   if(skillsDir)log.copied=Object.fromEntries(fs.readdirSync(skillsDir).map(n=>[n,fs.readdirSync(path.join(skillsDir,n))]));
   return {on:h=>{hs.push(h);return()=>{}},
    rpc:{skills:{list:async()=>{for(const h of hs){h({type:'session.skills_loaded',data:{skills:list}});for(const e of events)h(e)}return {skills:list}}},
     usage:{getMetrics:async()=>metrics||{modelMetrics:{},totalNanoAiu:0,aiCreditsStatus:'complete'}}},
    sendAndWait:async()=>{log.sends++;for(const h of hs)h({type:'assistant.usage',data:{copilotUsage:{totalNanoAiu:5000}}});return {data:{content:reply}}},
    disconnect:async()=>{log.disconnected=true;log.disconnects++}}}}};
 return {log,factory};
}
function spike(envValue,sdk,extra={}){
 return makeNativeSkillsSpike({oauth:{getLinkedToken:()=>'gho_TEST123456789'},guard:{authenticate:async()=>({ownerId:OWNER})},
  clientFactory:sdk.factory,env:{PAPERWORLD_NATIVE_SKILLS_SPIKE:envValue,PAPERWORLD_OWNER_ID:OWNER},clock:()=>DAY,budgetVerified:()=>true,...extra});
}
const req=(mode,consent=CONSENT[mode])=>({headers:H,body:JSON.stringify({mode,consent,requestId:REQ})});

test('off by default: without the env switch the endpoint does not exist (404) for every input, and no SDK is touched',async()=>{
 const sdk=fakeSdk();
 for(const v of [undefined,'','yes','on','true']){
  const s=spike(v,sdk);
  for(const r of [req('probe'),req('one-call'),{headers:H,body:'{}'},{headers:{},body:'x'}])assert.equal((await s.handle(r)).status,404,String(v));
 }
 assert.equal(sdk.log.configs.length,0);
 assert.equal(gate({},'probe',()=>DAY),'spike_disabled');
});
test('gates: probe needs the switch; one-call needs the owner-approved date, owner identity, consent and the $0-overage check',async()=>{
 assert.equal(gate({PAPERWORLD_NATIVE_SKILLS_SPIKE:'probe'},'one-call',()=>DAY),'one_call_not_approved');
 assert.equal(gate({PAPERWORLD_NATIVE_SKILLS_SPIKE:'one-call:2026-11-29'},'one-call',()=>DAY),'one_call_approval_expired');
 assert.equal(gate({PAPERWORLD_NATIVE_SKILLS_SPIKE:'one-call:2026-11-30'},'one-call',()=>DAY),null);
 assert.equal(gate({PAPERWORLD_NATIVE_SKILLS_SPIKE:'one-call:2026-11-30'},'probe',()=>DAY),null);
 const sdk=fakeSdk();
 assert.equal((await spike('probe',sdk).handle(req('one-call'))).body.error,'one_call_not_approved');
 assert.equal((await spike('probe',sdk).handle(req('probe','WRONG'))).body.error,'consent_or_input_required');
 assert.equal((await spike('probe',sdk).handle({...req('probe'),headers:{...H,origin:'https://evil.example'}})).body.error,'origin_denied');
 assert.equal((await spike('probe',sdk,{guard:{authenticate:async()=>({ownerId:'22222222-2222-4222-8222-222222222222'})}}).handle(req('probe'))).body.error,'owner_only');
 assert.equal((await spike('probe',sdk,{budgetVerified:()=>false}).handle(req('probe'))).body.error,'verify_github_zero_overage_budget');
 assert.equal(sdk.log.configs.length,0,'no session before every gate passed');
});
test('probe: isolated native session with ONLY our approved skills, builtins disabled, no tools, and NO model call',async()=>{
 const sdk=fakeSdk();const r=await spike('probe',sdk).handle(req('probe'));
 assert.equal(r.status,200,JSON.stringify(r.body));
 assert.deepEqual(r.body.ladder,[{step:'baseline',ok:true},{step:'skills',ok:true},{step:'custom_agent',ok:true},{step:'agent_selected',ok:true}]);
 assert.equal(sdk.log.configs.length,4);assert.equal(sdk.log.disconnects,4,'every ladder session is closed');
 for(const c of sdk.log.configs){assert.deepEqual(c.availableTools,[]);assert.equal(c.sessionLimits,undefined,'never sessionLimits (breaks session_create on Render)')}
 assert.deepEqual(Object.keys(sdk.log.configs[0]).sort(),['availableTools','gitHubToken','model','onPermissionRequest'],'step 1 = the verified baseline');
 const cfg=sdk.log.configs.at(-1);
 assert.equal(sdk.log.sends,0,'probe never sends');assert.equal(r.body.aiMessagesSent,0);
 assert.deepEqual(cfg.availableTools,[]);assert.deepEqual(await cfg.onPermissionRequest(),{kind:'reject'});
 assert.equal(cfg.enableSkills,true);assert.equal(cfg.enableConfigDiscovery,false);
 assert.deepEqual(cfg.disabledSkills,[...BUILTIN_SKILLS]);
 assert.equal(cfg.skillDirectories.length,1);
 assert.deepEqual(cfg.customAgents.map(a=>({name:a.name,tools:a.tools,infer:a.infer,skills:a.skills})),
  [{name:AGENT,tools:[],infer:false,skills:['songwriting','suno-prompting']}]);
 assert.equal(cfg.agent,AGENT);
 assert.deepEqual(sdk.log.copied,{songwriting:['SKILL.md'],'suno-prompting':['SKILL.md']},'only loader-validated, policy-approved files');
 assert.doesNotMatch(cfg.customAgents[0].prompt+JSON.stringify(cfg),/Lost Wanderer|Xibalba|owner-approved notes/i,'no project knowledge or owner data');
 assert.equal(r.body.pass,true,JSON.stringify(r.body.criteria));
 assert.ok(sdk.log.disconnected&&sdk.log.stopped);
 assert.ok(!fs.existsSync(path.dirname(sdk.log.dirs[0])),'temporary folder removed');
});
test('probe fails the criteria when the runtime loads anything we did not approve (builtin, other folder, tool, permission)',async()=>{
 let sdk=fakeSdk({listed:d=>[{name:'songwriting',path:path.join(d,'songwriting','SKILL.md'),enabled:true},{name:'suno-prompting',path:path.join(d,'suno-prompting','SKILL.md'),enabled:true},
  {name:'pr-stack',path:'/opt/builtin/pr-stack/SKILL.md',enabled:true,source:'builtin'}]});
 let r=await spike('probe',sdk).handle(req('probe'));
 assert.equal(r.body.pass,false);assert.deepEqual(r.body.unapproved,['pr-stack']);
 sdk=fakeSdk({listed:d=>[{name:'songwriting',path:'/home/x/.agents/skills/songwriting/SKILL.md',enabled:true},{name:'suno-prompting',path:path.join(d,'suno-prompting','SKILL.md'),enabled:true}]});
 r=await spike('probe',sdk).handle(req('probe'));
 assert.deepEqual(r.body.unapproved,['songwriting'],'same name, wrong folder');
 const base={approved:['a'],skillsDir:'/t/skills',listed:[{name:'a',path:'/t/skills/a/SKILL.md',enabled:true}],loadedEvents:[],mode:'probe',usageCalls:0,metricsCalls:0};
 assert.equal(evaluate({...base,events:{}}).pass,true);
 assert.equal(evaluate({...base,events:{'tool.execution_start':1}}).criteria.noToolExecution,false);
 assert.equal(evaluate({...base,events:{'permission.requested':1}}).criteria.noPermissionChange,false);
 assert.equal(evaluate({...base,events:{'session.mcp_servers_loaded':1}}).criteria.noOtherProjectContext,false);
 assert.equal(evaluate({...base,events:{},usageCalls:1}).criteria.noModelCallInProbe,false);
 assert.equal(evaluate({...base,events:{},listed:[{name:'a',path:'/t/skills/a/SKILL.md',enabled:false}]}).criteria.allApprovedSkillsVisible,false);
});
test('one-call: exactly ONE synthetic call, once per process, report without any text',async()=>{
 const sdk=fakeSdk();const s=spike('one-call:2026-11-30',sdk);
 const r=await s.handle(req('one-call'));
 assert.equal(r.status,200);assert.equal(sdk.log.sends,1);assert.equal(r.body.aiMessagesSent,1);
 assert.deepEqual({...r.body.reply,sha256:0},{chars:'TITLE: Synthetic\nSUNO STYLE PROMPT: x\nLYRICS:\n[Verse]\nla\n[End]'.length,sha256:0,hasTitle:true,hasStylePrompt:true,hasLyrics:true,hasEnd:true});
 assert.equal(r.body.usage.calls,1);assert.equal(r.body.usage.nanoAiu,5000);
 assert.ok(!JSON.stringify(r.body).includes('Synthetic\\n'),'no reply text in the report');
 assert.equal((await s.handle(req('one-call'))).body.error,'one_call_already_used');
 assert.equal(sdk.log.sends,1);
});
test('isolation: no Director path uses the spike; the production registry and prompts are untouched',()=>{
 const users=[];
 const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
  if(e.isDirectory()){walk(p);continue}
  if(/\.c?js$/.test(e.name)&&/native-spike\.cjs/.test(fs.readFileSync(p,'utf8')))users.push(p)}};
 walk('server');walk('js');
 assert.deepEqual(users,['server/render-matt.cjs']);
 const rm=fs.readFileSync('server/render-matt.cjs','utf8');
 assert.match(rm,/if\(req\.url==='\/skills\/native-spike'\)\{/);
 const {REGISTRY}=require('../server/skills/skill-registry.cjs');
 // Assigned: Crow, and Luna since Stage 1 (gated, OFF by default); active by default: Crow only.
 const {skillsActive}=require('../server/skills/skill-registry.cjs');
 assert.deepEqual(REGISTRY.directors().filter(id=>Object.keys(REGISTRY.director(id).surfaces).length),['studio-director','listening-director']);
 assert.deepEqual(REGISTRY.directors().filter(id=>Object.keys(REGISTRY.director(id).surfaces).length&&skillsActive(id,{})),['studio-director']);
 assert.doesNotMatch(fs.readFileSync('render.yaml','utf8'),/PAPERWORLD_NATIVE_SKILLS_SPIKE/,'not switched on in the blueprint');
});
test('app button: uses the signed-in session (no token copying) and can only ever ask for the probe',()=>{
 const cloud=fs.readFileSync('js/cloud.js','utf8');
 const fn=cloud.slice(cloud.indexOf('async function nativeSkillsProbe(){'),cloud.indexOf('// Matt Routine Loop: owner-authorized'));
 assert.match(fn,/Authorization:'Bearer '\+session\.access_token/);
 assert.match(fn,/mode:'probe',consent:'NATIVE_SKILLS_PROBE_NO_MODEL_CALL'/);
 assert.match(fn,/data\.aiMessagesSent!==0/);
 assert.doesNotMatch(cloud,/one-call|NATIVE_SKILLS_ONE_SYNTHETIC_CALL/,'the app never asks for the AI call');
 for(const f of ['js/cloud-ui.js','js/workspace.js','index.html'])assert.doesNotMatch(fs.readFileSync(f,'utf8'),/one-call|NATIVE_SKILLS_ONE_SYNTHETIC_CALL/,f);
 assert.match(fs.readFileSync('js/cloud-ui.js','utf8'),/nativeSkillsProbe:\(\)=>client\.nativeSkillsProbe\(\)/);
 const ws=fs.readFileSync('js/workspace.js','utf8');
 assert.match(ws,/settingRow\('Δοκιμή native skills \(probe\)'/);
 for(const k of ['noUnapprovedSkill','allApprovedSkillsVisible','noPermissionChange','noToolExecution','noOtherProjectContext','noModelCallInProbe','noEffectOnOtherDirectors'])assert.ok(ws.includes("['"+k+"'"),k);
 assert.match(fs.readFileSync('index.html','utf8'),/js\/workspace\.js\?v=[^"]*-(probe[0-9]*|passport|feedback|feedback-hotfix|evo|dave-log|dave-dashboard|luna-l5|luna-l17)"/,'fresh script after deploy');
});

test('session_create ladder: names the first option group the runtime rejects, closes what it opened, never sends',async()=>{
 const cases=[[c=>!!c.agent,'agent_selected'],[c=>!!c.customAgents,'custom_agent'],[c=>!!c.skillDirectories,'skills'],[()=>true,'baseline']];
 for(const [reject,step] of cases){
  const sdk=fakeSdk({reject});const r=await spike('probe',sdk).handle(req('probe'));
  assert.equal(r.status,503);
  assert.equal(r.body.stage,'session_create');assert.equal(r.body.failedStep,step);
  assert.equal(r.body.hint,'session_options_rejected');assert.equal(r.body.option,'customAgents','a KNOWN option name only');
  assert.equal(r.body.aiMessagesSent,0);assert.equal(sdk.log.sends,0);
  assert.equal(sdk.log.disconnects,r.body.ladder.filter(x=>x.ok).length,'each successful step closed');
  assert.ok(!JSON.stringify(r.body).includes('Request session.create failed'),'no raw runtime text');
 }
 const {classify}=require('../server/skills/native-spike.cjs');
 assert.deepEqual(classify(Error('weird gho_SECRET token text')),{hint:'unclassified',option:null});
 assert.deepEqual(classify(Error('403 Forbidden by policy')),{hint:'access_denied',option:null});
});
