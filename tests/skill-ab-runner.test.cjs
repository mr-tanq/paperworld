'use strict';
// Skills Engine V2, PR 7: blind A/B runner (synthetic only; a FAKE model; no AI, no Suno, no network, no charge).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const R=require('../server/skills/evals/ab-runner.cjs');
const V=require('../server/skills/evals/version-eval.cjs');
const E=require('../server/skills/proposals/proposal-engine.cjs');
const {loadCatalog}=require('../server/skills/skill-loader.cjs');
const {skillSegments}=require('../server/crow/crow-context.cjs');
const ORIGIN='https://mr-tanq.github.io',BEARER='Bearer owner.jwt.token1234',OWNER='77777777-7777-4777-8777-777777777777';
const PID='d0000000-0000-4000-8000-000000000777',EID='e0000000-0000-4000-8000-000000000777';
const SEED='synthetic-ab-seed-'+'x'.repeat(32);
const GUIDE18='When asked to WRITE, CREATE, FINISH or REVISE song text, give the usable song rather than only concept notes.';
const ADDED='Keep each verse to at most eight sung lines, with one clear image per line.';
const tmp=[];test.after(()=>{for(const d of tmp)fs.rmSync(d,{recursive:true,force:true})});
// A real candidate (synthetic change) -> its exact diff and hashes, as the Proposal Engine would store them.
const cdir=fs.mkdtempSync(path.join(os.tmpdir(),'pw-ab-test-'));tmp.push(cdir);fs.cpSync('.github/skills',cdir,{recursive:true});
const md=fs.readFileSync(path.join(cdir,'songwriting','SKILL.md'),'utf8').replace('version: "1.1"','version: "1.2"').replace(GUIDE18,GUIDE18+'\n'+ADDED);
fs.writeFileSync(path.join(cdir,'songwriting','SKILL.md'),md);
const CAND=V.checkCandidate({candidateRoot:cdir,skill:'songwriting'});
const before=skillSegments(loadCatalog('.github/skills').skills.get('songwriting'))['guide-18'];
const after=skillSegments(loadCatalog(cdir).skills.get('songwriting'))['guide-18'];
const DIFF='--- songwriting v1.1 (guide-18)\n+++ songwriting v1.2 (guide-18)\n'+E.segmentDiff(before,after).join('\n');
const PROPOSAL=(o={})=>({id:PID,skill_name:'songwriting',status:'approved',from_version:'1.1',from_content_sha256:CAND.old.contentSha256,to_version:'1.2',
 to_content_sha256:CAND.new.contentSha256,evidence:{model:'model-a',surface:'chat'},paperworld_skill_proposal_details_v1:{diff:DIFF,ab_requested_at:'2026-12-04T10:00:00Z'},...o});
// A small fake of the v7 RPCs: 8 slots, each claimed once; failures cancel.
function setup({env={PAPERWORLD_SKILL_PROPOSALS:'on',PAPERWORLD_AB_SEED:SEED,PAPERWORLD_COPILOT_BUDGET_VERIFIED:'yes'},dbFlag=true,proposal=PROPOSAL(),
 evalStatus='running',generate,budget}={}){
 const calls=[],db={slots:[],status:evalStatus,items:null};
 const fetcher=async(url,o)=>{const u=new URL(url);const body=o.body?JSON.parse(o.body):null;calls.push({path:u.pathname,method:o.method,apikey:o.headers.apikey,auth:o.headers.Authorization,body});
  const json=b=>({ok:true,status:200,json:async()=>b});
  if(u.pathname.endsWith('/paperworld_skill_evolution_settings_v1'))return json([{proposals_enabled:dbFlag}]);
  if(u.pathname.endsWith('/paperworld_skill_proposals_v1'))return json(proposal?[proposal]:[]);
  if(u.pathname.endsWith('/paperworld_skill_evaluations_v1'))return json([{id:EID,proposal_id:PID,status:db.status,model:'model-a',surface:'chat',cost_approved_at:'2026-12-04T10:05:00Z'}]);
  if(u.pathname.endsWith('/rpc/paperworld_skill_ab_prepare_v1')){db.items=body.p_items;return json({state:'planned',id:EID})}
  if(u.pathname.endsWith('/rpc/paperworld_skill_ab_claim_v1')){
   if(db.status!=='running')return json({state:'not_running'});
   const all=['old','new'].flatMap(()=>[]);const order=[];for(let i=0;i<4;i++)for(const s of ['old','new'])order.push({item:'i'+i,side:s});
   const next=order.find(x=>!db.slots.some(y=>y.item===x.item&&y.side===x.side));
   if(!next)return json({state:'nothing_left'});
   db.slots.push({...next,status:'started'});
   return json({state:'claimed',item:next.item,side:next.side,caseRef:'synthetic:en-night-ferry',brief:'Write a new song about a night ferry.',model:'model-a',surface:'chat',
    contentSha256:next.side==='new'?CAND.new.contentSha256:CAND.old.contentSha256,call:db.slots.length,maxCalls:8});
  }
  if(u.pathname.endsWith('/rpc/paperworld_skill_ab_record_v1')){const s=db.slots.find(x=>x.item===body.p_item&&x.side===body.p_side);s.status='succeeded';
   const done=db.slots.filter(x=>x.status==='succeeded').length;if(done===8)db.status='awaiting_owner';return json({state:'recorded',done,of:8})}
  if(u.pathname.endsWith('/rpc/paperworld_skill_ab_fail_v1')){const s=db.slots.find(x=>x.item===body.p_item&&x.side===body.p_side);s.status='failed';db.status='cancelled';return json({state:'cancelled'})}
  throw Error('unexpected '+u.pathname)};
 const prompts=[];
 const gen=generate||(async({model,prompt})=>{prompts.push({model,prompt});return 'Synthetic reply '+prompts.length});
 const api=R.makeAbRunner({fetcher,env,secret:'sb_secret_SYNTHETIC',generate:gen,warn:()=>{},guard:{authenticate:async()=>({ownerId:OWNER})},
  ...(budget?{budgetVerified:budget}:{})});
 return {api,calls,db,prompts};
}
const send=(fn,key,id,headers={})=>fn({headers:{origin:ORIGIN,authorization:BEARER,...headers},body:JSON.stringify({[key]:id})});
const prep=(x,h)=>send(x.api.prepare,'proposalId',PID,h),next=(x,h)=>send(x.api.next,'evaluationId',EID,h);
test('disabled by default: no switch, no database flag, no seed, no model, no budget -> nothing is called',async()=>{
 for(const env of [{},{PAPERWORLD_SKILL_PROPOSALS:'off'}]){const x=setup({env});
  assert.equal((await prep(x)).status,404);assert.equal((await next(x)).status,404);assert.equal(x.calls.length,0)}
 const off=setup({dbFlag:false});assert.equal((await next(off)).status,403);assert.equal(off.prompts.length,0);
 const noSeed=setup({env:{PAPERWORLD_SKILL_PROPOSALS:'on'}});assert.equal((await prep(noSeed)).body.error,'not_configured');
 const noBudget=setup({budget:()=>false});const r=await next(noBudget);
 assert.equal(r.status,403);assert.ok(!noBudget.calls.some(c=>c.path.includes('/rpc/')),'no slot used before the budget check');
 const noModel=R.makeAbRunner({env:{PAPERWORLD_SKILL_PROPOSALS:'on'},secret:'sb_secret_X',fetcher:async()=>({ok:true,json:async()=>[{proposals_enabled:true}]}),
  guard:{authenticate:async()=>({ownerId:OWNER})},warn:()=>{}});
 assert.equal((await next({api:noModel})).body.error,'not_configured','no model function unless the switch is on');
 assert.equal((await send(setup().api.next,'evaluationId','not-a-uuid')).status,400);
 assert.equal((await next(setup(),{origin:'https://evil.example'})).status,403);
});
test('the candidate is rebuilt from the stored diff with exactly the proposal\'s hashes',()=>{
 const active=fs.readFileSync('.github/skills/songwriting/SKILL.md','utf8');
 assert.equal(R.candidateFromDiff({activeMd:active,diff:DIFF,fromVersion:'1.1',toVersion:'1.2'}),md);
 assert.throws(()=>R.candidateFromDiff({activeMd:active,diff:DIFF.replace(' When asked',' A line that is not in the skill'),fromVersion:'1.1',toVersion:'1.2'}),/active_changed/,'the old side must be today\'s segment');
 assert.throws(()=>R.candidateFromDiff({activeMd:active.replace(GUIDE18,'Changed meanwhile.'),diff:DIFF,fromVersion:'1.1',toVersion:'1.2'}),/active_changed/);
 assert.throws(()=>R.candidateFromDiff({activeMd:active,diff:'garbage',fromVersion:'1.1',toVersion:'1.2'}),/bad_diff/);
});
test('prepare: 4 synthetic cases with random but reproducible A/B order; same model, surface and settings as the evidence',async()=>{
 const x=setup();const r=await prep(x);
 assert.deepEqual(r,{status:200,body:{state:'planned',id:EID,maxCalls:8}});
 const w=x.calls.find(c=>c.path.endsWith('/rpc/paperworld_skill_ab_prepare_v1'));
 assert.equal(w.apikey,'sb_secret_SYNTHETIC');assert.equal(w.body.p_owner,OWNER);assert.equal(w.body.p_model,'model-a');assert.equal(w.body.p_surface,'chat');
 assert.equal(w.body.p_settings_sha256,V.currentSettings({model:'model-a',modelParams:{},surface:'chat',skill:'songwriting'}).settingsSha256);
 assert.equal(w.body.p_items.length,4);
 const ds=V.loadDataset();
 for(const it of w.body.p_items){assert.match(it.case_ref,/^synthetic:/);assert.equal(typeof it.a_is_new,'boolean');
  assert.equal(it.brief,ds.cases.find(c=>'synthetic:'+c.id===it.case_ref).brief,'a synthetic brief, never an owner brief')}
 const again=setup();await prep(again);
 assert.deepEqual(again.calls.find(c=>c.path.endsWith('/rpc/paperworld_skill_ab_prepare_v1')).body.p_items,w.body.p_items,'same seed and proposal: same plan');
 // The active skill or the candidate do not match the proposal's hashes: refused before anything is stored.
 for(const [o,err] of [[{from_content_sha256:'0'.repeat(64)},'active_changed'],[{to_content_sha256:'0'.repeat(64)},'candidate_mismatch'],
  [{paperworld_skill_proposal_details_v1:null},'unverified']]){
  const y=setup({proposal:PROPOSAL(o)});const z=await prep(y);
  assert.equal(z.status,409);assert.equal(z.body.error,err);assert.ok(!y.calls.some(c=>c.path.includes('/rpc/')),err);
 }
});
test('one call per request; both versions get the SAME prompt except the skill segment; same model; recorded as evaluation runs',async()=>{
 const x=setup();
 for(let k=1;k<=8;k++){const r=await next(x);assert.deepEqual(r,{status:200,body:{state:'recorded',done:k,of:8}})}
 assert.equal(x.prompts.length,8,'exactly 8 model calls');
 assert.equal((await next(x)).status,409,'nothing more after 8');assert.equal(x.prompts.length,8);
 assert.ok(x.prompts.every(p=>p.model==='model-a'),'same model');
 const [pOld,pNew]=[x.prompts[0].prompt,x.prompts[1].prompt];
 const oldText=before.join('\n'),newText=after.join('\n');
 assert.equal(pOld.split(oldText).length,2);assert.equal(pNew,pOld.replace(oldText,newText),'only the skill segment differs');
 assert.match(pOld,/Current user message: Write a new song about a night ferry\./);
 assert.doesNotMatch(pOld,/Earlier conversation|lower-trust context|APPROVED DIRECTOR MEMORY|SYNTHETIC APPROVED NOTE/,'no owner memory or history in the evaluation prompt');
 const recs=x.calls.filter(c=>c.path.endsWith('/rpc/paperworld_skill_ab_record_v1'));
 assert.equal(recs.length,8);
 for(const r of recs){
  const want=r.body.p_side==='new'?CAND.new.contentSha256:CAND.old.contentSha256;
  assert.ok(r.body.p_skills.some(s=>s.name==='songwriting'&&s.contentSha256===want&&s.source==='skill'),'the side\'s exact skill hash');
  assert.equal(r.body.p_model,'model-a');assert.match(r.body.p_prompt_sha256,/^[0-9a-f]{64}$/);
 }
 assert.equal(recs[0].body.p_prompt_sha256,crypto.createHash('sha256').update(pOld,'utf8').digest('hex'));
});
test('a failed or empty paid call is NEVER retried: the slot fails and the evaluation is cancelled',async()=>{
 for(const gen of [async()=>{throw Error('timeout')},async()=>'',async()=>null]){
  let n=0;const x=setup({generate:async a=>{n++;return gen(a)}});
  const r=await next(x);
  assert.equal(r.status,502);assert.equal(r.body.error,'call_failed_not_retried');assert.equal(n,1,'one attempt');
  assert.equal(x.calls.filter(c=>c.path.endsWith('/rpc/paperworld_skill_ab_fail_v1')).length,1);
  assert.equal(x.calls.filter(c=>c.path.endsWith('/rpc/paperworld_skill_ab_record_v1')).length,0);
  assert.equal((await next(x)).status,409,'cancelled: no further call');assert.equal(n,1);
 }
});
test('no call unless the evaluation is running (the owner approved the cost)',async()=>{
 for(const st of ['planned','awaiting_owner','done','cancelled']){
  const x=setup({evalStatus:st});const r=await next(x);
  assert.equal(r.status,409);assert.equal(r.body.error,'not_running');assert.equal(x.prompts.length,0);
  assert.ok(!x.calls.some(c=>c.path.includes('/rpc/')),st);
 }
});
test('wiring: routes behind the switch; the model function exists only when switched on; no Suno, merge or deploy',()=>{
 const src=f=>fs.readFileSync(f,'utf8');
 const rm=src('server/render-matt.cjs');
 assert.match(rm,/if\(req\.url==='\/skills\/ab\/prepare'\|\|req\.url==='\/skills\/ab\/next'\)/);
 assert.match(rm,/generate:String\(process\.env\.PAPERWORLD_SKILL_PROPOSALS\|\|''\)\.toLowerCase\(\)==='on'\?\n\s*makeCopilotGenerate/);
 const code=src('server/skills/evals/ab-runner.cjs').split('\n').filter(l=>!/^\s*(\*|\/\/|\/\*)/.test(l)).join('\n');
 assert.doesNotMatch(code,/suno|api\.github\.com|\/pulls|\/merges|deploy_hook/i);
 assert.equal([...code.matchAll(/sendAndWait/g)].length,1,'one model call site');
 assert.doesNotMatch(code,/for\s*\([^)]*\)\s*\{[^}]*generate\(/,'no retry loop around the paid call');
 assert.match(src('sql/paperworld_skill_ledger_v7.sql'),/cost_max_calls integer check \(cost_max_calls=8\)/);
});
test('card view: sides only until done; the reveal and the apply step come after the owner\'s choices',()=>{
 const SP=require('../js/skill-proposals.js');
 const item=(n,choice=null)=>({id:'i'+n,case_ref:'synthetic:c'+n,brief:'Brief '+n,owner_choice:choice,
  paperworld_skill_eval_outputs_v1:[{side:'a',reply:'A'+n},{side:'b',reply:'B'+n}]});
 const row=(ev,o={})=>({id:PID,skill_name:'songwriting',status:'approved',revision:3,from_version:'1.1',from_content_sha256:CAND.old.contentSha256,to_version:'1.2',
  evidence:{},paperworld_skill_proposal_details_v1:{diff:DIFF,evaluation:{},ab_requested_at:'2026-12-04T10:00:00Z',apply_status:'not_approved'},
  paperworld_skill_public_text_versions_v1:[{version:1,public_text:'x',public_text_sha256:'7'.repeat(64),status:'approved'}],
  paperworld_skill_evaluations_v1:ev?[{id:EID,status:'awaiting_owner',model:'model-a',cost_max_calls:8,calls_succeeded:8,created_at:'2026-12-04',result:null,
   paperworld_skill_evaluation_items_v1:[0,1,2,3].map(n=>item(n)),...ev}]:[],...o});
 const card=ev=>SP.toCards({enabled:true,proposals:[row(ev)]})[0];
 assert.equal(card(null).ab.state,'requested');assert.equal(card(null).stage,'apply');
 const w=card({});
 assert.equal(w.ab.state,'awaiting_owner');assert.deepEqual(w.ab.items.map(i=>[i.a,i.b]),[['A0','B0'],['A1','B1'],['A2','B2'],['A3','B3']]);
 assert.doesNotMatch(JSON.stringify(w.ab),/new|old|a_is_new/i,'nothing tells which side is new before the end');
 assert.equal(w.ab.allChosen,false);
 assert.equal(card({paperworld_skill_evaluation_items_v1:[0,1,2,3].map(n=>item(n,'a'))}).ab.allChosen,true);
 const done=card({status:'done',result:{newWins:2,oldWins:1,ties:1,bothInsufficient:0,items:[{caseRef:'synthetic:c0',choice:'a',newWasSide:'b'}]}});
 assert.equal(done.ab.result.text,'Η νέα έκδοση προτιμήθηκε σε 2 από 4 · η παλιά σε 1 · ισοπαλίες 1 · και τα δύο ανεπαρκή 0.');
 assert.deepEqual(done.ab.result.items,['Η νέα ήταν η B · η επιλογή σου: A']);
 assert.equal(card({status:'cancelled'}).ab.state,'cancelled');
 for(const k of ['cost_approved','call_failed_not_retried','choices_missing','done','planned'])assert.ok(SP.RESULT[k],k);
 assert.deepEqual(SP.CHOICE.map(c=>c[0]),['a','b','tie','both_insufficient']);
});
