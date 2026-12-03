'use strict';
// Luna Stage 3 (L17) against REAL PostgreSQL: the real Skill Evolution view and the real Proposal Submission route read
// and write through their actual PostgREST requests, translated here into SQL. Owner reads run AS authenticated with
// the owner's id (RLS decides what is visible); the submit RPC runs AS service_role. Migrations v1-v10 are installed
// by tests/sql/paperworld-skill-ledger.sql, which runs first. Synthetic ids, briefs and outputs only; no AI call,
// no Supabase, no network. Every flag it turns on is restored before the test ends.
// Run: PGDATABASE=<db with the ledger SQL test applied> node --test tests/integration/luna-evolution-postgres.cjs
const test=require('node:test'),assert=require('node:assert/strict');
const crypto=require('node:crypto'),fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {makeSkillEvolution}=require('../../server/skills/skill-evolution-view.cjs');
const {makeProposalSubmit}=require('../../server/skills/proposals/proposal-submit.cjs');
const {lunaActive}=require('../../server/luna/luna-eval.cjs');
const DB=process.env.PGDATABASE;
const OE='5e5e5e5e-0000-4000-8000-000000000001',OTHER='22222222-2222-4222-8222-222222222222';
const HEADERS=Object.freeze({origin:'https://mr-tanq.github.io',authorization:'Bearer aaaaa.bbbbb.ccccc'});
const SKILL='investigation-diagnosis',MODEL='test-model';
const ENV=Object.freeze({PAPERWORLD_LUNA_EVOLUTION:'on',PAPERWORLD_LUNA_SKILLS:'on',PAPERWORLD_SKILL_PROPOSALS:'on'});
const DAY=86400000;
const hex=(i,c)=>crypto.createHash('sha256').update(c+':'+i).digest('hex');
const id=(p,i)=>p+'-0000-4000-8000-'+String(i).padStart(12,'0');

function psql(sql,{role='service_role',sub=null}={}){
 const pre=(role?'set role '+role+';':'')+(sub?"select set_config('request.jwt.claim.sub','"+sub+"',false);":'');
 return execFileSync('psql',['--no-psqlrc','-X','-q','-At','-v','ON_ERROR_STOP=1','-c',pre+sql],
  {encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim().split('\n').pop();
}
const lit=v=>{const s=JSON.stringify(v);const tag='$J'+crypto.randomBytes(4).toString('hex')+'$';return tag+s+tag};
const IDENT=/^[a-z_][a-z0-9_]*$/;
const value=v=>{assert.match(v,/^[A-Za-z0-9_.:+\- ]{1,80}$/,'filter value');return "'"+v+"'"};
// PostgREST GET, as far as the evolution view and the submit route use it.
function getSql(path,params,{sub}){
 assert.match(path,/^paperworld_[a-z0-9_]+$/);
 const fields=(params.get('select')||'*').split(',');fields.forEach(f=>assert.match(f,IDENT));
 const where=[];let order='',limit='';
 for(const [k,v] of params){
  if(k==='select')continue;
  if(k==='order'){order=' order by '+v.split(',').map(x=>{const [c,d]=x.split('.');assert.match(c,IDENT);assert.ok(['asc','desc'].includes(d));return c+' '+d}).join(',');continue}
  if(k==='limit'){assert.match(v,/^\d+$/);limit=' limit '+v;continue}
  if(k==='or'){const m=v.match(/^\(started_at\.gt\."([^"]+)",and\(started_at\.eq\."([^"]+)",run_id\.gt\.([0-9a-f-]{36})\)\)$/);assert.ok(m,'keyset '+v);
   where.push('(started_at>'+value(m[1])+'::timestamptz or (started_at='+value(m[2])+"::timestamptz and run_id>'"+m[3]+"'))");continue}
  assert.match(k,IDENT);
  const m=v.match(/^(eq|gt)\.(.+)$/)||v.match(/^(in)\.\((.+)\)$/);assert.ok(m,'filter '+k+'='+v);
  if(m[1]==='in')where.push(k+' in ('+m[2].split(',').map(value).join(',')+')');
  else where.push(k+(m[1]==='eq'?'=':'>')+value(m[2]));
 }
 const sql='select '+fields.join(',')+' from public.'+path+(where.length?' where '+where.join(' and '):'')+order+limit;
 return JSON.parse(psql("select coalesce(jsonb_agg(x),'[]')::text from ("+sql+') x',{role:'authenticated',sub})||'[]');
}
const RPC={paperworld_skill_proposal_submit_v1:{p_owner:'uuid',p_analysis:'jsonb',p_proposal:'jsonb',p_details:'jsonb'}};
const errors=[];
function fetcherFor(sub){
 return async(url,opts={})=>{
  const u=new URL(String(url));const path=u.pathname.replace(/^\/rest\/v1\//,'');
  const json=b=>({ok:true,status:200,json:async()=>b});
  try{
   if((opts.method||'GET')==='GET')return json(getSql(path,u.searchParams,{sub}));
   assert.equal(opts.method,'POST');assert.ok(path.startsWith('rpc/'));
   const fn=path.slice(4),types=RPC[fn];assert.ok(types,'unexpected rpc '+fn);
   const body=JSON.parse(opts.body);assert.deepEqual(Object.keys(body).sort(),Object.keys(types).sort());
   const args=Object.entries(types).map(([k,t])=>k+'=>('+lit(body)+"::jsonb->"+(t==='jsonb'?'':'>')+"'"+k+"')::"+t).join(',');
   return json(JSON.parse(psql('select public.'+fn+'('+args+')::text')));
  }catch(e){
   if(e.code==='ERR_ASSERTION')throw e;
   errors.push(path+': '+String(e.stderr||e.message).split('\n').find(l=>/ERROR/.test(l)));
   return {ok:false,status:400,json:async()=>null};
  }
 };
}
const guard=sub=>({authenticate:async()=>({ownerId:sub})});
const evolution=(env,sub=OE)=>makeSkillEvolution({fetcher:fetcherFor(sub),guard:guard(sub),env,warn:()=>{}});
const ask=async(env,sub)=>(await evolution(env,sub).handle({headers:HEADERS,body:JSON.stringify({directorId:'listening-director'})})).body;

test('real PostgreSQL: Luna evidence -> analyzer -> proposal, behind every gate',{skip:!DB&&'set PGDATABASE (CI runs this after the ledger SQL test)'},async()=>{
 const active=lunaActive({PAPERWORLD_LUNA_SKILLS:'on'}).find(a=>a.skill_name===SKILL);
 assert.equal(active.source,'skill');
 const manifest=[{name:SKILL,version:active.skill_version,sha256:hex(0,'file'),contentSha256:active.content_sha256,source:'luna'}];
 psql("insert into auth.users values ('"+OE+"') on conflict do nothing",{role:null});
 const T=id('5f5f5f5f',1),TM=id('5f5f5f5f',2);
 psql("insert into public.paperworld_agent_threads values ('"+T+"','"+OE+"','listening-director'),('"+TM+"','"+OE+"','matt')");
 const now=Date.now(),runs=[];
 // One Luna run, written as L15 writes it (a linked result needs a stored message).
 const add=({i,surface='chat',turn='reply',author='director',at,skills=manifest,link=true})=>{
  const r=id('5d5d5d5d',i),m=id('5c5c5c5c',i);
  const matt=author==='matt';
  if(link)psql("insert into public.paperworld_agent_messages(id,thread_id,owner_id,role,content,created_at) values ('"+m+"','"+(matt?TM:T)+"','"+OE+"','agent','synthetic','"+new Date(at).toISOString()+"')");
  psql('insert into public.paperworld_skill_runs_v1(run_id,owner_id,director_id,surface,engine,skills,requested_model,turn_kind,result_author,started_at,'+
   "request_key_sha256,brief_fingerprint,usage_status,usage_reconciliation) values ('"+r+"','"+OE+"','listening-director','"+surface+"','on',"+lit(skills)+"::jsonb,'"+MODEL+"','"+
   turn+"','"+author+"','"+new Date(at).toISOString()+"','"+hex(i,'req')+"','"+hex(i%6,'brief')+"','recorded','match')");
  psql("insert into public.paperworld_skill_run_usage_v1(run_id,usage_id,model,input_tokens,output_tokens,nano_aiu) values ('"+r+"','call-"+i+"','"+MODEL+"',10,5,1000)");
  psql("update public.paperworld_skill_runs_v1 set technical_status='succeeded',finished_at=started_at+interval '1 second'"+
   (link?",result_message_id='"+m+"',result_kind='"+(matt?'delegated_report':'director_reply')+"'":'')+" where run_id='"+r+"'");
  runs.push(r);return r;
 };
 const feedback=(r,verdict,reasons)=>assert.equal(JSON.parse(psql("select public.paperworld_skill_run_feedback('"+r+"','"+verdict+"',array["+
  reasons.map(x=>"'"+x+"'").join(',')+"]::text[])::text",{role:'authenticated',sub:OE})).state,verdict);
 // 24 independent chat requests over 20 days (>= 2 Amsterdam weeks), 6 distinct briefs.
 for(let i=0;i<24;i++)add({i,at:now-20*DAY+i*(19*DAY/24)});
 // Explicit owner feedback: 6 "missed problem" (6 briefs), 6 useful -> 12 of 24 rated (50%).
 for(let i=0;i<6;i++)feedback(runs[i],'needs_work',['missed_problem']);
 for(let i=6;i<12;i++)feedback(runs[i],'useful',[]);
 // Never ratings: tentative hints, validator passes; a validator FAIL on a useful run is a lexical finding only.
 for(let i=12;i<24;i++)psql("insert into public.paperworld_skill_run_hints_v1(hint_key,run_id,owner_id,kind,request_id) values ('"+hex(i,'hint')+"','"+runs[i]+"','"+OE+"','approve',gen_random_uuid())");
 for(let i=12;i<24;i++)psql("insert into public.paperworld_skill_run_validations_v1(run_id,validator,validator_version,verdict) values ('"+runs[i]+"','scope','1','no_violation_found')");
 psql("insert into public.paperworld_skill_run_validations_v1(run_id,validator,validator_version,verdict,reason) values ('"+runs[6]+"','evidence','1','fail','claim_cites_unread_file')");
 // Never Luna evidence: Matt's summaries, a Developer failure, the investigation scope step.
 for(const i of [30,31]){const r=add({i,surface:'delegation',turn:'report',author:'matt',at:now-5*DAY+i*1000});feedback(r,'needs_work',['missed_problem'])}
 const dev=add({i:32,at:now-4*DAY});feedback(dev,'needs_work',['missed_problem']);
 psql("insert into public.paperworld_skill_run_exceptions_v1(run_id,kind,layer,reason) values ('"+dev+"','turn_failed','not_luna','developer_failed')");
 add({i:33,surface:'investigation',turn:'investigation_scope',at:now-3*DAY,link:false});

 // 1. Gates: Luna Evolution OFF (the default) -> nothing is read; the global rollback wins.
 for(const env of [{},{...ENV,PAPERWORLD_LUNA_EVOLUTION:'off'},{...ENV,PAPERWORLD_SKILLS_ENGINE:'off'}]){
  const b=await ask(env,OE);assert.deepEqual([b.enabled,b.reason],[false,'luna_evolution_off']);
 }
 // 2. ON: the real view over the real rows (owner token, RLS).
 const b=await ask(ENV,OE);
 assert.equal(b.enabled,true);assert.equal(b.data.complete,true);
 assert.equal(b.data.runsRead,runs.length);
 const sk=b.skills.find(s=>s.name===SKILL);
 assert.equal(sk.active.since.source,'first_observed_run');
 const a=sk.analyses.find(x=>x.surface==='chat'&&x.model===MODEL);
 assert.deepEqual({o:a.outcome,r:a.candidateReasons,n:a.independentRequests,rated:a.rated,nw:a.needsWork,w:a.distinctWeeks>=2,act:a.active},
  {o:'candidate',r:['missed_problem'],n:24,rated:12,nw:6,w:true,act:true});
 assert.deepEqual(a.reasonCounts.missed_problem,{needsWork:6,attributed:6,shared:0,unexplained:0,distinctBriefs:6});
 assert.deepEqual([b.excluded.mattSummary,b.excluded.notLunaFailure,b.excluded.intermediateTurn],[2,1,1]);
 assert.equal(b.luna.side.tentativeHints,12,'hints are counted apart');
 assert.equal(b.luna.side.explicitRatings,12,'only explicit owner feedback rates');
 assert.equal(b.luna.side.validator.noViolationFound,12);assert.equal(b.luna.side.validator.runsWithFail,1);
 assert.deepEqual(b.luna.naturalFeedback,{usedForEvolution:false,reason:'semantic_linkage_not_proven'});
 assert.deepEqual(b.luna.report.items.map(x=>x.code).sort(),['not_luna_failures','possible_skill_weakness','validator_findings']);
 assert.equal(b.luna.report.notifications,false);assert.equal(b.luna.report.published,false);
 // 3. Luna Skills OFF: no active version -> never a candidate (the evidence is still shown).
 const off=await ask({...ENV,PAPERWORLD_LUNA_SKILLS:'off'},OE);
 assert.ok(off.skills.every(s=>s.analyses.every(x=>x.outcome!=='candidate')));
 // 4. RLS: another owner sees none of these runs.
 const other=await ask(ENV,OTHER);
 assert.ok(!other.skills.some(s=>s.analyses.some(x=>x.independentRequests===24)));

 // 5. Proposal submission through the real route: every switch, then the database's own gate.
 const md=fs.readFileSync('.github/skills/'+SKILL+'/SKILL.md','utf8').replace('version: "1.0"','version: "1.1"')
  .replace('Restate the reported symptom in one sentence and name what would confirm or refute it.',
   'Restate the reported symptom in one sentence and name what would confirm or refute it.\nList every distinct symptom in the report before choosing one to investigate.');
 const request=JSON.stringify({directorId:'listening-director',skill:SKILL,model:MODEL,surface:'chat',candidateSkillMd:md,
  weakness:{reason:'missed_problem',hypothesis:'The scope step may focus on the first symptom and miss a second one in the same report.'},
  expected:{targetShareAtMost:0.3,text:'Fewer reports where a second symptom is missed.'},risks:[]});
 const submit=env=>makeProposalSubmit({fetcher:fetcherFor(OE),guard:guard(OE),env,secret:'sb_secret_SYNTHETIC_TEST_ONLY',warn:()=>{}})
  .handle({headers:HEADERS,body:request});
 assert.equal((await submit({...ENV,PAPERWORLD_LUNA_EVOLUTION:'off'})).status,404,'Luna switch off: no route');
 assert.equal((await submit(ENV)).body.error,'proposals_disabled','global database switch off');
 psql('update public.paperworld_skill_evolution_settings_v1 set proposals_enabled=true',{role:null});
 try{
  assert.equal((await submit(ENV)).body.error,'director_proposals_disabled','Luna database row off');
  psql("update public.paperworld_skill_evolution_directors_v1 set proposals_enabled=true where director_id='listening-director'",{role:null});
  const ok=await submit(ENV);
  assert.equal(ok.status,200,JSON.stringify(ok.body));assert.equal(ok.body.state,'presented');
  const [p]=JSON.parse(psql("select coalesce(jsonb_agg(x),'[]')::text from (select director_id,skill_name,status,category,evidence->>'reason' reason,"+
   "evidence->>'surface' surface from public.paperworld_skill_proposals_v1 where id='"+ok.body.id+"') x",{role:null}));
  assert.deepEqual(p,{director_id:'listening-director',skill_name:SKILL,status:'presented',category:'skill_weakness',reason:'missed_problem',surface:'chat'});
  // one proposal per skill per week, and none while one is open (the engine refuses before the database would)
  const again=await submit(ENV);
  assert.equal(again.status,422);
  for(const x of ['already_proposed_this_week','open_proposal'])assert.ok(again.body.problems.includes(x),x);
  // no blind A/B for Luna in the database
  assert.throws(()=>psql("insert into public.paperworld_skill_evaluations_v1(owner_id,proposal_id,kind,eval_set,model,settings_sha256,old_content_sha256,new_content_sha256)"+
   " select owner_id,id,'blind_ab','synthetic','"+MODEL+"','"+'a'.repeat(64)+"',from_content_sha256,to_content_sha256 from public.paperworld_skill_proposals_v1 where id='"+ok.body.id+"'"),
   /skill_ab_not_available_for_director/);
  // the Luna row OFF again: no further Luna snapshot or proposal can be stored
  psql("update public.paperworld_skill_evolution_directors_v1 set proposals_enabled=false where director_id='listening-director'",{role:null});
  assert.throws(()=>psql("insert into public.paperworld_skill_proposals_v1(owner_id,director_id,skill_name,week,from_version,from_content_sha256,category,attribution,evidence)"+
   " values ('"+OE+"','listening-director','"+SKILL+"',public.paperworld_amsterdam_week()-7,'1.0','"+active.content_sha256+"','skill_weakness','attributed','{}')"),/skill_evolution_director_disabled/);
 }finally{
  psql('update public.paperworld_skill_evolution_settings_v1 set proposals_enabled=false',{role:null});
  psql("update public.paperworld_skill_evolution_directors_v1 set proposals_enabled=false",{role:null});
 }
 assert.deepEqual(errors.filter(e=>!/skill_evolution_director_disabled/.test(e)),[],'every read and write was accepted by the real schema');
});
