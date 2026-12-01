'use strict';
// Skills Engine V2, PR 4: Skill Evolution in the Passport (read-only; owner token; synthetic data; no AI).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {makeSkillEvolution,activeSince,PAGE,MAX_RUN_PAGES}=require('../server/skills/skill-evolution-view.cjs');
const SP=require('../js/skill-passport.js');
const ORIGIN='https://mr-tanq.github.io',BEARER='Bearer owner.jwt.token1234';
const SHA_A='a'.repeat(64),SHA_B='b'.repeat(64),SHA_OLD='0'.repeat(64);
const NOW=Date.parse('2026-12-01T12:00:00Z');
const ACTIVE=[{skill_name:'songwriting',skill_version:'1.1',content_sha256:SHA_A,source:'skill'},
 {skill_name:'suno-prompting',skill_version:'1.0',content_sha256:SHA_B,source:'skill'}];
let n=0;
const hex=(i,c)=>String(i).padStart(8,'0')+c.repeat(56);
function run({day=0,verdict=null,reasons=[],version='1.1',sha=SHA_A,skills=['songwriting'],...o}={}){
 const i=++n;
 return {run_id:'00000000-0000-4000-8000-'+String(i).padStart(12,'0'),director_id:'studio-director',surface:'chat',engine:'on',
  started_at:new Date(Date.UTC(2026,9,1)+day*86400000+i*1000).toISOString(),effective_status:'succeeded',usage_status:'recorded',
  usage_reconciliation:'match',skills:skills.map(s=>({name:s,version:s==='songwriting'?version:'1.0',contentSha256:s==='songwriting'?sha:SHA_B,source:'skill'})),
  fallbacks:[],result_link_status:'linked',latest_verdict:verdict,latest_reasons:reasons,run_purpose:'production',
  brief_fingerprint:hex(i,'c'),request_key_sha256:hex(i,'d'),requested_model:'model-a',models:['model-a'],...o};
}
// A small PostgREST stand-in: keyset (or=) on runs, seq=gt on history; owner token required.
function fakeDb({runs=[],history=[],failRuns=false,failHistory=false,serverMax=Infinity,overLimit=false}={}){
 const calls=[];
 const sorted=[...runs].sort((a,b)=>a.started_at<b.started_at?-1:a.started_at>b.started_at?1:a.run_id<b.run_id?-1:1);
 const fetcher=async(url,o)=>{
  calls.push({url,method:o.method,auth:o.headers.Authorization});
  const u=new URL(url);const limit=Number(u.searchParams.get('limit'));
  const json=b=>({ok:true,status:200,json:async()=>b});
  if(u.pathname.endsWith('/paperworld_skill_run_facts_v1')){
   if(failRuns)return {ok:false,status:400,json:async()=>({})};
   let rows=sorted;const or=u.searchParams.get('or');
   if(or){const m=or.match(/^\(started_at\.gt\."([^"]+)",and\(started_at\.eq\."([^"]+)",run_id\.gt\.([0-9a-f-]{36})\)\)$/);assert.ok(m,'keyset cursor');
    rows=rows.filter(r=>r.started_at>m[1]||(r.started_at===m[2]&&r.run_id>m[3]))}
   assert.equal(u.searchParams.get('order'),'started_at.asc,run_id.asc');
   // A server may cap rows BELOW the requested limit (PostgREST max-rows).
   return json(overLimit?rows.slice(0,limit+1):rows.slice(0,Math.min(limit,serverMax)));
  }
  if(u.pathname.endsWith('/paperworld_skill_evolution_v1')){
   if(failHistory)return {ok:false,status:404,json:async()=>({})};
   const after=Number((u.searchParams.get('seq')||'gt.0').slice(3));
   return json(history.filter(h=>h.seq>after).slice(0,Math.min(limit,serverMax)));
  }
  throw Error('unexpected '+u.pathname);
 };
 return {fetcher,calls};
}
const api=(db,o={})=>makeSkillEvolution({fetcher:db.fetcher,guard:{authenticate:async()=>({ownerId:'x'})},clock:()=>NOW,
 activeFor:{'studio-director':()=>ACTIVE},warn:()=>{},...o});
const ask=(a,body={directorId:'studio-director'},headers={})=>a.handle({headers:{origin:ORIGIN,authorization:BEARER,...headers},body:JSON.stringify(body)});
test('owner-only, read-only: origin, token, strict body; every read is a GET with the OWNER token',async()=>{
 const db=fakeDb({runs:[run()]});const a=api(db);
 assert.equal((await ask(a,{directorId:'studio-director'},{origin:'https://evil.example'})).status,403);
 assert.equal((await ask(a,{directorId:'studio-director'},{authorization:'Bearer x'})).status,401);
 assert.equal((await ask(a,{directorId:'studio-director',window:'7d'})).status,400);
 assert.equal((await ask(a,{directorId:'nobody'})).status,400);
 const denied=makeSkillEvolution({fetcher:db.fetcher,guard:{authenticate:async()=>{throw Error('no')}},activeFor:{'studio-director':()=>ACTIVE}});
 assert.equal((await ask(denied)).status,401);
 const r=await ask(a);assert.equal(r.status,200);
 assert.ok(db.calls.length>=2&&db.calls.every(c=>c.method==='GET'&&c.auth===BEARER),'owner token, GET only');
 assert.deepEqual(r.body.rules,{noScores:true,ownerOnly:true,noProposals:true,readOnly:true});
});
test('Crow is the only pilot; Dave and Mike are excluded; others are not in V2 yet (nothing is read)',async()=>{
 for(const [id,reason] of [['wellbeing-director','private_excluded'],['markets-director','private_excluded'],['listening-director','not_in_v2_pilot'],['shop-director','not_in_v2_pilot']]){
  const db=fakeDb({runs:[run()]});const r=await ask(api(db),{directorId:id});
  assert.equal(r.status,200);assert.equal(r.body.enabled,false);assert.equal(r.body.reason,reason);assert.equal(db.calls.length,0,id+': nothing read');
 }
});
test('full keyset pagination: every run is read, oldest first, across pages',async()=>{
 const runs=Array.from({length:PAGE*2+37},(_,i)=>run({day:i%30,verdict:i%2?'useful':null}));
 const db=fakeDb({runs});const r=await ask(api(db));
 assert.equal(r.body.data.runsRead,runs.length);assert.equal(r.body.data.complete,true);assert.equal(r.body.data.pages,4,'3 pages of data + the empty page that proves the end');
 assert.equal(db.calls.filter(c=>c.url.includes('run_facts')).length,4);
 const a=r.body.skills[0].analyses[0];assert.equal(a.runs,runs.length);assert.equal(a.dataComplete,true);
});
test('a page cap gives a clear incomplete answer: lower bounds, no candidate',async()=>{
 const runs=[];for(let i=0;i<16;i++)runs.push(run({day:i*2,verdict:i<10?'useful':null}));
 for(let i=0;i<6;i++)runs.push(run({day:i*3+1,verdict:'needs_work',reasons:['weak_lyrics']}));
 const full=await ask(api(fakeDb({runs,history:[{seq:1,skill_name:'songwriting',event:'baseline',version:'1.1',content_sha256:SHA_A,at:'2026-09-01T00:00:00Z'}]})));
 assert.equal(full.body.skills[0].analyses[0].outcome,'candidate','sanity: the complete data shows a candidate');
 // Same 22 runs plus one later run: with 2 pages of 11 the cap is reached after exactly the 22.
 const more=[...runs,run({day:60})];
 const capped=api(fakeDb({runs:more,history:[{seq:1,skill_name:'songwriting',event:'baseline',version:'1.1',content_sha256:SHA_A,at:'2026-09-01T00:00:00Z'}]}),{pageSize:11,maxRunPages:2});
 const r=await ask(capped);
 assert.equal(r.body.data.complete,false);assert.equal(r.body.data.pages,2);assert.equal(r.body.data.runsRead,22);
 for(const a of r.body.skills.flatMap(s=>s.analyses)){assert.equal(a.dataComplete,false);assert.notEqual(a.outcome,'candidate')}
 assert.equal(MAX_RUN_PAGES,20);
 assert.deepEqual(r.body.skills[0].analyses[0].why,['data_incomplete']);
});
test('active_since provenance: history first; mismatch is unknown; else continuous first observed run; never guessed',()=>{
 const base={skill:'songwriting',version:'1.1',contentSha256:SHA_A,historyComplete:true,runsComplete:true};
 const H=(o)=>({seq:1,skill_name:'songwriting',event:'deployed',version:'1.1',content_sha256:SHA_A,at:'2026-11-01T00:00:00Z',...o});
 assert.deepEqual(activeSince({...base,history:[H({event:'baseline',seq:1,at:'2026-10-01T00:00:00Z'}),H({seq:2})],rows:[]}),
  {at:'2026-11-01T00:00:00Z',source:'evolution_history',event:'deployed',seq:2});
 assert.equal(activeSince({...base,history:[H({event:'rolled_back',seq:3})],rows:[]}).event,'rolled_back','a rollback activates its target');
 assert.deepEqual(activeSince({...base,history:[H({content_sha256:SHA_OLD})],rows:[]}),{at:null,source:'history_mismatch'});
 assert.deepEqual(activeSince({...base,history:[H({version:'1.2'})],rows:[]}),{at:null,source:'history_mismatch'});
 assert.equal(activeSince({...base,history:[H({event:'proposed',content_sha256:SHA_OLD})],rows:[]}).source,'unknown','only activations count');
 // No history: first run of the active version after the last run of another version.
 const r1=run({day:1}),r2=run({day:2,version:'1.0',sha:SHA_OLD}),r3=run({day:3}),r4=run({day:4});
 assert.deepEqual(activeSince({...base,history:[],rows:[r1,r2,r3,r4]}),{at:r3.started_at,source:'first_observed_run',lowerBound:true});
 assert.equal(activeSince({...base,history:[],rows:[r1,r2,r3].map(r=>({...r,run_purpose:'evaluation'}))}).source,'unknown','evaluation runs do not count');
 assert.deepEqual(activeSince({...base,history:[],rows:[r1],runsComplete:false}),{at:null,source:'runs_incomplete'});
 assert.deepEqual(activeSince({...base,history:[],rows:[r1],historyComplete:false}),{at:null,source:'history_unavailable'});
 assert.deepEqual(activeSince({...base,history:[],rows:[]}),{at:null,source:'unknown'});
});
test('connected to the Signal Analyzer: progress, missing thresholds, exclusions by reason, outcomes, history',async()=>{
 const runs=[...Array.from({length:8},(_,i)=>run({day:i,verdict:i<3?'useful':null})),run({effective_status:'failed'}),run({result_link_status:'not_persisted'}),
  run({usage_reconciliation:'mismatch'}),run({fallbacks:[{name:'songwriting',why:'not_loaded'}]}),run({request_key_sha256:null})];
 const history=[{seq:1,skill_name:'songwriting',event:'baseline',version:'1.1',content_sha256:SHA_A,at:'2026-09-01T00:00:00Z'}];
 const r=await ask(api(fakeDb({runs,history})));
 const b=r.body;
 assert.equal(b.enabled,true);assert.equal(b.analyzerVersion,'v2.2');assert.equal(b.thresholds.minIndependentRequests,20);
 assert.equal(b.eligibleRuns,8);assert.equal(b.excludedRuns,5);
 assert.equal(b.excluded.failed,1);assert.equal(b.excluded.resultNotLinked,1);assert.equal(b.excluded.usageMismatch,1);
 assert.equal(b.excluded.legacyFallback,1);assert.equal(b.excluded.noRequestKey,1);
 const s=b.skills.find(x=>x.name==='songwriting');
 assert.deepEqual(s.active.since,{at:'2026-09-01T00:00:00Z',source:'evolution_history',event:'baseline',seq:1});
 const a=s.analyses[0];
 assert.equal(a.outcome,'insufficient_evidence');assert.deepEqual(a.progress.independentRequests,{have:8,need:20});
 assert.deepEqual(a.missing.sort(),['independentRequests','rated','ratedShare']);assert.equal(a.active,true);
 assert.deepEqual(s.history,[{seq:1,event:'baseline',version:'1.1',contentSha256:SHA_A,previousVersion:undefined,previousContentSha256:undefined,
  prNumber:undefined,reasonCode:undefined,at:'2026-09-01T00:00:00Z'}].map(h=>JSON.parse(JSON.stringify(h))).map(h=>({previousVersion:undefined,previousContentSha256:undefined,prNumber:undefined,reasonCode:undefined,...h})));
 assert.equal(b.skills.find(x=>x.name==='suno-prompting').analyses.length,0,'no suno-prompting runs yet');
 // Aggregates only: no fingerprints, request keys, run ids, reasons text or notes.
 const out=JSON.stringify(b);
 assert.doesNotMatch(out,/c{56}|d{56}|00000000-0000-4000-8000|"note"|brief_fingerprint|request_key/);
 assert.doesNotMatch(out,/"score"|"xp"|"level"/i);
});
test('every outcome reaches the Passport: insufficient, no change, unknown attribution, candidate',async()=>{
 const H=[{seq:1,skill_name:'songwriting',event:'baseline',version:'1.1',content_sha256:SHA_A,at:'2026-09-01T00:00:00Z'}];
 const grow=(bad,reasons)=>[...Array.from({length:16},(_,i)=>run({day:i*2,verdict:i<10?'useful':null})),...Array.from({length:bad},(_,i)=>run({day:i*3+1,verdict:'needs_work',reasons}))];
 const outcome=async(runs)=>(await ask(api(fakeDb({runs,history:H})))).body.skills[0].analyses[0];
 assert.equal((await outcome(grow(0,[]).slice(0,5))).outcome,'insufficient_evidence');
 assert.equal((await outcome([...grow(0,[]),...Array.from({length:4},(_,i)=>run({day:40+i}))])).outcome,'no_change_needed');
 const unk=await outcome(grow(6,['other']));assert.equal(unk.outcome,'unknown_attribution');assert.deepEqual(unk.why,['other_only']);
 const cand=await outcome(grow(6,['weak_lyrics']));assert.equal(cand.outcome,'candidate');assert.deepEqual(cand.candidateReasons,['weak_lyrics']);
 // Without a reliable active_since there is never a candidate.
 const noSince=(await ask(api(fakeDb({runs:grow(6,['weak_lyrics']),history:[{...H[0],content_sha256:SHA_OLD}]})))).body.skills[0];
 assert.equal(noSince.active.since.source,'history_mismatch');assert.equal(noSince.analyses[0].outcome,'unknown_attribution');
 assert.deepEqual(noSince.analyses[0].why,['active_since_unknown']);assert.equal(noSince.analyses[0].active,true,'still the active version');
 assert.equal(noSince.analyses[0].activeSinceKnown,false);
});
test('read failures: the ledger fails closed (503); a missing history is reported, never invented',async()=>{
 assert.equal((await ask(api(fakeDb({runs:[run()],failRuns:true})))).status,503);
 const r=await ask(api(fakeDb({runs:[run()],failHistory:true})));
 assert.equal(r.status,200);assert.equal(r.body.data.historyComplete,false);assert.equal(r.body.data.historyUnavailable,true);
 assert.equal(r.body.skills[0].active.since.source,'history_unavailable');
});
test('the real Crow composition gives the active versions from the SKILL.md files',async()=>{
 const db=fakeDb({runs:[]});
 const r=await ask(makeSkillEvolution({fetcher:db.fetcher,guard:{authenticate:async()=>({})},clock:()=>NOW,warn:()=>{}}));
 assert.deepEqual(r.body.skills.map(s=>[s.name,s.active.version,s.active.source]),[['songwriting','1.1','skill'],['suno-prompting','1.0','skill']]);
 assert.ok(r.body.skills.every(s=>/^[0-9a-f]{64}$/.test(s.active.contentSha256)&&s.active.since.source==='unknown'));
});
test('Passport view: Greek labels, real counts, missing marked, provenance stated, no scores',()=>{
 const e={directorId:'studio-director',enabled:true,thresholds:{minIndependentRequests:20,minRated:10,minRatedShare:0.5,minWeeks:2,minPatternRequests:4,minPatternShare:0.3,minPatternBriefs:3,minActiveDays:7},
  data:{runsRead:9,complete:true,historyComplete:true},eligibleRuns:8,excludedRuns:2,excluded:{failed:1,resultNotLinked:1,stale:0},
  skills:[{name:'songwriting',active:{version:'1.1',contentSha256:SHA_A,since:{at:'2026-10-03T10:00:00Z',source:'first_observed_run',lowerBound:true}},
   analyses:[{skill_version:'1.1',content_sha256:SHA_A,model:'model-a',surface:'chat',active:true,outcome:'insufficient_evidence',dataComplete:true,
    progress:{independentRequests:{have:8,need:20},rated:{have:3,need:10},ratedShare:{have:0.37,rated:3,of:8,need:0.5},weeks:{have:2,need:2}},
    missing:['independentRequests','rated','ratedShare'],why:[],candidateReasons:[],runs:8,independentRequests:8,useful:3,needsWork:0}],history:[]}]};
 const v=SP.toEvolutionView(e);
 assert.equal(v.state,'ok');assert.equal(v.complete,true);assert.equal(v.totalRuns,'10');
 const a=v.skills[0].analyses[0];
 assert.equal(a.status,'Συλλογή στοιχείων: δεν αρκούν ακόμα');
 assert.deepEqual(a.progress.map(p=>[p.label,p.value,p.missing]),[['Ανεξάρτητα αιτήματα','8 από 20',true],['Με δική σου αξιολόγηση','3 από 10',true],
  ['Ποσοστό αξιολογημένων','3 από 8 (χρειάζεται τουλάχιστον 50%)',true],['Εβδομάδες με δεδομένα','2 από 2',false]]);
 assert.equal(v.skills[0].since.label,'τουλάχιστον από την πρώτη καταγεγραμμένη εκτέλεσή της');assert.equal(v.skills[0].since.lowerBound,true);
 assert.deepEqual(v.excluded,[{label:'απέτυχαν',count:'1'},{label:'χωρίς συνδεδεμένο αποτέλεσμα',count:'1'}]);
 assert.ok(v.thresholds.some(t=>/4 αιτήματα και 30%/.test(t))&&v.thresholds.some(t=>/7 ημέρες/.test(t)));
 for(const [o,label] of [['no_change_needed','Δεν χρειάζεται αλλαγή'],['unknown_attribution','Άγνωστη αιτία'],['candidate','Υποψήφιο για μελέτη (όχι πρόταση)']]){
  const x=SP.toEvolutionView({...e,skills:[{...e.skills[0],analyses:[{...e.skills[0].analyses[0],outcome:o,why:o==='unknown_attribution'?['possible_owner_preference']:[]}]}]});
  assert.equal(x.skills[0].analyses[0].status,label);
  if(o==='unknown_attribution')assert.deepEqual(x.skills[0].analyses[0].why,['μάλλον θέμα προτίμησης (ύφος), όχι αδυναμία της skill']);
 }
 assert.deepEqual(SP.toEvolutionView({...e,skills:[{...e.skills[0],analyses:[{...e.skills[0].analyses[0],outcome:'candidate',candidateReasons:['weak_lyrics']}]}]}).skills[0].analyses[0].reasons,['Αδύναμοι στίχοι']);
 assert.equal(SP.toEvolutionView({enabled:false,reason:'private_excluded'}).state,'private');
 assert.equal(SP.toEvolutionView({enabled:false,reason:'not_in_v2_pilot'}).state,'not_pilot');
 assert.equal(SP.toEvolutionView({...e,data:{...e.data,complete:false}}).complete,false);
 assert.equal(SP.toEvolutionView(null).state,'error');
 assert.doesNotMatch(JSON.stringify(v),/score|XP|επίπεδο|πόντ/i);
});
test('wiring: route, client verification and workspace mount; nothing creates a proposal',()=>{
 const src=f=>fs.readFileSync(f,'utf8');
 assert.match(src('server/render-matt.cjs'),/if\(req\.url==='\/skills\/evolution'\)/);
 assert.match(src('js/cloud.js'),/data\.rules\?\.noProposals!==true/);
 assert.match(src('js/cloud-ui.js'),/skillEvolution:id=>client\.skillEvolution\(id\)/);
 assert.match(src('js/workspace.js'),/loadEvolution:typeof ui\.skillEvolution==='function'/);
 const view=src('server/skills/skill-evolution-view.cjs');
 assert.doesNotMatch(view,/createSession|sendAndWait|copilot|proposalGate|\/rpc\/|method:'POST'/i);
});

// ---------- review fixes (#355) ----------
test('cache bust: the changed scripts and styles have new versions in index.html',()=>{
 const html=fs.readFileSync('index.html','utf8');
 for(const re of [/js\/cloud\.js\?v=[^"]*-evo(-[a-z0-9]+)*"/,/js\/cloud-ui\.js\?v=[^"]*-evo(-[a-z0-9]+)*"/,/js\/workspace\.js\?v=[^"]*-evo(-[a-z0-9]+)*"/,/js\/skill-passport\.js\?v=2-evo(-[a-z0-9]+)*"/,/workspace\.css\?v=[^"]*-evo(-[a-z0-9]+)*"/])
  assert.match(html,re);
 assert.doesNotMatch(html,/js\/skill-passport\.js\?v=1"/);
});
test('"active" and "since when" are separate: an unknown date is not an old version',async()=>{
 const runs=Array.from({length:6},(_,i)=>run({day:i}));
 const mismatch=[{seq:1,skill_name:'songwriting',event:'deployed',version:'1.1',content_sha256:SHA_OLD,previous_version:'1.0',previous_content_sha256:SHA_OLD,at:'2026-09-01T00:00:00Z'}];
 const r=await ask(api(fakeDb({runs,history:mismatch})));
 const a=r.body.skills[0].analyses[0];
 assert.equal(a.active,true);assert.equal(a.activeSinceKnown,false);assert.equal(a.activeDays,null);
 const old=await ask(api(fakeDb({runs:[...runs,run({day:8,version:'1.0',sha:SHA_OLD})],history:[{seq:1,skill_name:'songwriting',event:'baseline',version:'1.1',content_sha256:SHA_A,at:'2026-09-01T00:00:00Z'}]})));
 const byVersion=Object.fromEntries(old.body.skills[0].analyses.map(x=>[x.skill_version,x]));
 assert.equal(byVersion['1.1'].active,true);assert.equal(byVersion['1.1'].activeSinceKnown,true);
 assert.equal(byVersion['1.0'].active,false);assert.equal(byVersion['1.0'].activeSinceKnown,false);
 // In the Passport: «παλιότερη» only for a really old version.
 const v=SP.toEvolutionView(r.body).skills[0].analyses[0];
 assert.equal(v.old,false);assert.equal(v.sinceUnknown,true);
 const ov=Object.fromEntries(SP.toEvolutionView(old.body).skills[0].analyses.map(x=>[x.label.slice(0,4),x]));
 assert.equal(ov['v1.0'].old,true);assert.equal(ov['v1.1'].old,false);assert.equal(ov['v1.1'].sinceUnknown,false);
 assert.equal(SP.toEvolutionView({...r.body,skills:[{...r.body.skills[0],analyses:[{...r.body.skills[0].analyses[0],outcome:'unknown_attribution',why:['active_since_unknown']}]}]}).skills[0].analyses[0].why[0],
  'ενεργή έκδοση, αλλά δεν είναι γνωστό από πότε τρέχει');
});
test('incomplete data: counts are "at least", shares unknown, no conclusion (not even "no change needed")',async()=>{
 const H=[{seq:1,skill_name:'songwriting',event:'baseline',version:'1.1',content_sha256:SHA_A,at:'2026-09-01T00:00:00Z'}];
 const fine=[...Array.from({length:20},(_,i)=>run({day:i*2,verdict:i<12?'useful':null})),run({day:50})];
 assert.equal((await ask(api(fakeDb({runs:fine,history:H})))).body.skills[0].analyses[0].outcome,'no_change_needed','sanity: complete data');
 const r=await ask(api(fakeDb({runs:fine,history:H}),{pageSize:10,maxRunPages:2}));
 assert.equal(r.body.data.complete,false);
 const a=r.body.skills[0].analyses[0];
 assert.equal(a.outcome,'undetermined');assert.deepEqual(a.why,['data_incomplete']);assert.deepEqual(a.candidateReasons,[]);assert.deepEqual(a.missing,[]);
 assert.deepEqual(a.progress.ratedShare,{have:null,rated:null,of:null,need:0.5,unknown:true},'a share of partial data is not a lower bound');
 assert.equal(a.progress.independentRequests.lowerBound,true);assert.equal(a.progress.independentRequests.have,20);assert.equal(a.progress.independentRequests.met,true);
 assert.ok(a.undetermined.includes('ratedShare'));assert.equal(a.distinctBriefs,null);
 const v=SP.toEvolutionView(r.body).skills[0].analyses[0];
 assert.equal(v.status,'Χωρίς συμπέρασμα: ελλιπή δεδομένα');
 assert.deepEqual(v.progress.map(p=>p.value),['τουλάχιστον 20 από 20','τουλάχιστον 12 από 10','άγνωστο (ελλιπή δεδομένα)','τουλάχιστον 6 από 2']);
 assert.ok(v.progress.every(p=>!p.missing),'nothing called missing on partial data');
 assert.match(v.counts,/^τουλάχιστον 20 εκτελέσεις/);
 assert.doesNotMatch(JSON.stringify(v),/%\)|Δεν χρειάζεται αλλαγή|Υποψήφιο/,'no share and no conclusion shown');
});
test('pagination detects a smaller server-side row limit: never a short page treated as the end',async()=>{
 const runs=Array.from({length:750},(_,i)=>run({day:i%40}));
 // The server returns at most 300 rows although 1000 are asked for.
 const db=fakeDb({runs,serverMax:300});
 const r=await ask(api(db));
 assert.equal(r.body.data.runsRead,750,'every row read');assert.equal(r.body.data.complete,true);assert.equal(r.body.data.pages,4);
 assert.equal(r.body.skills[0].analyses[0].runs,750);
 // With a page cap the same short pages are reported as incomplete, not complete.
 const capped=await ask(api(fakeDb({runs,serverMax:300}),{maxRunPages:2}));
 assert.equal(capped.body.data.complete,false);assert.equal(capped.body.data.runsRead,600);
 // History too: all events across short pages.
 const history=Array.from({length:25},(_,i)=>({seq:i+1,skill_name:'songwriting',event:i%2?'proposed':'no_change_needed',version:'1.1',content_sha256:SHA_A,at:'2026-09-01T00:00:00Z'}));
 const h=await ask(api(fakeDb({runs:[run()],history,serverMax:7})));
 assert.equal(h.body.data.historyComplete,true);assert.equal(h.body.skills[0].history.length,25);
 // A page LARGER than asked is not trusted (fails closed).
 assert.equal((await ask(api(fakeDb({runs,overLimit:true}),{pageSize:100}))).status,503);
 // The end is proven by an empty page: exactly one page of data still needs the second call.
 const one=fakeDb({runs:Array.from({length:10},()=>run())});
 const rr=await ask(api(one,{pageSize:10}));
 assert.equal(rr.body.data.complete,true);assert.equal(one.calls.filter(c=>c.url.includes('run_facts')).length,2);
});
