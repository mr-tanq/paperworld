'use strict';
// Skills Engine V2, PR 6: Town Hall decisions — server-verified submit + private cards (synthetic only; no AI, no GitHub).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {makeProposalSubmit}=require('../server/skills/proposals/proposal-submit.cjs');
const A=require('../server/skills/signal-analyzer.cjs');
const V=require('../server/skills/evals/version-eval.cjs');
const SP=require('../js/skill-proposals.js');
const ORIGIN='https://mr-tanq.github.io',BEARER='Bearer owner.jwt.token1234',OWNER='33333333-3333-4333-8333-333333333333';
const NOW=Date.parse('2026-12-03T12:00:00Z');
const ACTIVE_SHA=V.checkCandidate({candidateRoot:'.github/skills',skill:'songwriting'}).old.contentSha256;
const GUIDE18='When asked to WRITE, CREATE, FINISH or REVISE song text, give the usable song rather than only concept notes.';
const CANDIDATE=fs.readFileSync('.github/skills/songwriting/SKILL.md','utf8').replace('version: "1.1"','version: "1.2"')
 .replace(GUIDE18,GUIDE18+'\nKeep each verse to at most eight sung lines, with one clear image per line.');
let seq=0;
function run({verdict=null,reasons=[],week=0}={}){
 const n=++seq;
 return {run_id:'00000000-0000-4000-8000-'+String(n).padStart(12,'0'),director_id:'studio-director',surface:'chat',engine:'on',
  started_at:new Date(Date.UTC(2026,10,2+week*7,12)+n*1000).toISOString(),effective_status:'succeeded',usage_status:'recorded',usage_reconciliation:'match',
  result_link_status:'linked',skills:[{name:'songwriting',version:'1.1',contentSha256:ACTIVE_SHA,source:'skill'}],fallbacks:[],latest_verdict:verdict,
  latest_reasons:reasons,run_purpose:'production',brief_fingerprint:String(n).padStart(8,'0')+'c'.repeat(56),request_key_sha256:String(n).padStart(8,'0')+'d'.repeat(56),
  requested_model:'model-a',models:['model-a']};
}
// What the owner-scoped Skill Evolution view returns (recomputed from the Ledger), synthetic.
function evolutionBody({complete=true,bad=6}={}){
 const rows=[...Array.from({length:16},(_,i)=>run({verdict:i<10?'useful':null,week:i%2})),...Array.from({length:bad},(_,i)=>run({verdict:'needs_work',reasons:['weak_lyrics'],week:i%2}))];
 const res=A.analyse({rows,now:NOW,active:[{director_id:'studio-director',skill_name:'songwriting',skill_version:'1.1',content_sha256:ACTIVE_SHA,active_since:'2026-10-01T00:00:00Z'}]});
 const analyses=res.analyses.map(({director_id,skill_name,...x})=>({...x,dataComplete:complete}));
 return {directorId:'studio-director',enabled:true,analyzerVersion:A.ANALYZER_VERSION,thresholds:A.THRESHOLDS,
  data:{complete,historyComplete:true,runsRead:rows.length},skills:[{name:'songwriting',analyses}]};
}
const SPEC={directorId:'studio-director',skill:'songwriting',model:'model-a',surface:'chat',candidateSkillMd:CANDIDATE,
 weakness:{reason:'weak_lyrics',hypothesis:'Οι στίχοι γίνονται μακροσκελείς· ένα όριο ανά κουπλέ ίσως τους σφίξει.'},
 expected:{targetShareAtMost:0.15,text:'Λιγότερα «Αδύναμοι στίχοι» στην επόμενη συλλογή.'},risks:[]};
function setup({env={PAPERWORLD_SKILL_PROPOSALS:'on'},secret='sb_secret_SYNTHETIC',dbFlag=true,evo=evolutionBody(),rpcState='presented',proposals=[]}={}){
 const calls=[];
 const fetcher=async(url,o)=>{const u=new URL(url);calls.push({path:u.pathname,method:o.method,apikey:o.headers.apikey,auth:o.headers.Authorization,body:o.body});
  const json=b=>({ok:true,status:200,json:async()=>b});
  if(u.pathname.endsWith('/paperworld_skill_evolution_settings_v1'))return json([{proposals_enabled:dbFlag}]);
  if(u.pathname.endsWith('/paperworld_skill_proposals_v1'))return json(proposals);
  if(u.pathname.endsWith('/rpc/paperworld_skill_proposal_submit_v1'))return json({state:rpcState,id:'d0000000-0000-4000-8000-000000000123',analysis_id:'a0000000-0000-4000-8000-000000000001'});
  throw Error('unexpected '+u.pathname)};
 const api=makeProposalSubmit({fetcher,env,secret,clock:()=>NOW,warn:()=>{},guard:{authenticate:async()=>({ownerId:OWNER})},
  evolution:{handle:async({headers,body})=>{calls.push({path:'evolution',auth:headers.authorization,body});return {status:200,body:evo}}}});
 return {api,calls};
}
const send=(api,body=SPEC,headers={})=>api.handle({headers:{origin:ORIGIN,authorization:BEARER,...headers},body:typeof body==='string'?body:JSON.stringify(body)});
test('disabled by default: without the server switch the route does not exist and nothing is read',async()=>{
 for(const env of [{},{PAPERWORLD_SKILL_PROPOSALS:'off'},{PAPERWORLD_SKILL_PROPOSALS:'true'}]){
  const {api,calls}=setup({env});const r=await send(api);
  assert.equal(r.status,404);assert.equal(r.body.error,'proposals_disabled');assert.equal(calls.length,0);
 }
 // Server switch on but the database flag off (the production default): refused before any recompute.
 const {api,calls}=setup({dbFlag:false});const r=await send(api);
 assert.equal(r.status,403);assert.equal(r.body.error,'proposals_disabled');
 assert.deepEqual(calls.map(c=>c.path),['/rest/v1/paperworld_skill_evolution_settings_v1']);
});
test('request checks: origin, token, strict body (no analysis can be sent), Crow only, size, secret',async()=>{
 const {api}=setup();
 assert.equal((await send(api,SPEC,{origin:'https://evil.example'})).status,403);
 assert.equal((await send(api,SPEC,{authorization:'Bearer x'})).status,401);
 assert.equal((await send(api,'{')).status,400);
 assert.equal((await send(api,{...SPEC,analysis:{outcome:'candidate'}})).status,400,'a client analysis is never accepted');
 assert.equal((await send(api,{...SPEC,directorId:'wellbeing-director'})).status,400);
 assert.equal((await send(api,{...SPEC,surface:'daily-idea'})).status,400);
 assert.equal((await send(api,{...SPEC,candidateSkillMd:'x'.repeat(33*1024)})).status,413);
 assert.equal((await send(setup({secret:null}).api)).status,503,'no service-role secret: not configured');
 const denied=makeProposalSubmit({env:{PAPERWORLD_SKILL_PROPOSALS:'on'},secret:'sb_secret_X',fetcher:async()=>{throw Error('no')},guard:{authenticate:async()=>{throw Error('bad')}},evolution:{handle:async()=>({})}});
 assert.equal((await send(denied)).status,401);
});
test('server-side recompute: the evidence comes from the owner-scoped Ledger, complete, matching model and surface',async()=>{
 const inc=setup({evo:evolutionBody({complete:false})});const r1=await send(inc.api);
 assert.equal(r1.status,409);assert.equal(r1.body.error,'evidence_incomplete');
 assert.equal((await send(setup().api,{...SPEC,model:'model-b'})).body.error,'no_matching_analysis');
 assert.equal((await send(setup().api,{...SPEC,surface:'delegation'})).body.error,'no_matching_analysis');
 const few=await send(setup({evo:evolutionBody({bad:2})}).api);
 assert.equal(few.status,422);assert.ok(few.body.problems.includes('not_a_candidate'));
 const {api,calls}=setup();await send(api);
 const evo=calls.find(c=>c.path==='evolution');assert.equal(evo.auth,BEARER,'recomputed with the OWNER token (RLS)');
 assert.deepEqual(JSON.parse(evo.body),{directorId:'studio-director'});
 const reads=calls.filter(c=>c.method==='GET');assert.ok(reads.every(c=>c.auth===BEARER&&c.apikey.startsWith('sb_publishable_')),'owner reads with the owner token');
});
test('stores through ONE service-role RPC, for the authenticated owner, with the recomputed snapshot; no other write',async()=>{
 const {api,calls}=setup();
 const before=fs.readdirSync(os.tmpdir()).filter(n=>n.startsWith('pw-candidate-')).length;
 const r=await send(api);
 assert.equal(r.status,200,JSON.stringify(r.body));assert.deepEqual(r.body,{state:'presented',id:'d0000000-0000-4000-8000-000000000123'});
 assert.equal(fs.readdirSync(os.tmpdir()).filter(n=>n.startsWith('pw-candidate-')).length,before,'the temporary candidate copy is removed');
 const writes=calls.filter(c=>c.method!=='GET'&&c.path!=='evolution');
 assert.equal(writes.length,1);assert.equal(writes[0].path,'/rest/v1/rpc/paperworld_skill_proposal_submit_v1');assert.equal(writes[0].apikey,'sb_secret_SYNTHETIC');
 const b=JSON.parse(writes[0].body);
 assert.equal(b.p_owner,OWNER,'the owner is the authenticated user, never a body field');
 assert.equal(b.p_analysis.outcome,'candidate');assert.equal(b.p_analysis.content_sha256,ACTIVE_SHA);assert.equal(b.p_analysis.independent_requests,22);
 assert.equal(b.p_proposal.from_content_sha256,ACTIVE_SHA);assert.equal(b.p_proposal.status,'draft');assert.deepEqual(b.p_proposal.analysis_ids,[],'the database links the real id');
 assert.equal(b.p_details.public_draft_sha256,crypto.createHash('sha256').update(b.p_details.public_draft,'utf8').digest('hex'));
 assert.match(b.p_details.private_document,/στοιχεία επανυπολογισμένα από τον server, από το δικό σου Ledger/);
 assert.match(b.p_details.public_draft,/^> ΠΡΟΣΧΕΔΙΟ: απαιτεί ανθρώπινο έλεγχο πριν δημοσιευτεί/);
 assert.equal(b.p_details.evaluation.complete,false);
 assert.doesNotMatch(writes[0].body,/c{56}|d{56}|00000000-0000-4000-8000-0000000000/,'no fingerprints, request keys or run ids stored');
 // Duplicate / open / cooldown answers from the database are passed on, never retried as something else.
 for(const s of ['open_proposal','already_proposed_this_week','cooldown_after_rejection','disabled']){
  const x=await send(setup({rpcState:s}).api);assert.equal(x.status,409);assert.equal(x.body.error,s)}
 // The engine refuses before storing when the owner's proposals say "cooldown".
 const cool=await send(setup({proposals:[{director_id:'studio-director',skill_name:'songwriting',week:'2026-10-05',status:'rejected',cooldown_until:'2026-12-20',from_content_sha256:ACTIVE_SHA}]}).api);
 assert.equal(cool.status,422);assert.ok(cool.body.problems.includes('cooldown_after_rejection'));
});
test('a refused candidate (privacy, size, other layers) never reaches the database',async()=>{
 for(const md of [CANDIDATE.replace('eight sung lines','eight sung lines; write to test@example.com'),
  CANDIDATE.replace(GUIDE18,GUIDE18+'\n'+Array.from({length:6},(_,i)=>'Rule '+i+'.').join('\n')),
  CANDIDATE.replace('version: "1.2"','version: "1.1"')]){
  const {api,calls}=setup();const r=await send(api,{...SPEC,candidateSkillMd:md});
  assert.equal(r.status,422);assert.equal(calls.filter(c=>c.path.includes('/rpc/')).length,0);
 }
 assert.equal((await send(setup().api,{...SPEC,skill:'no-such-skill'})).status,409,'no analysis for an unknown skill');
});
// ---------- cards ----------
const ROW=(o={},d={})=>({id:'d0000000-0000-4000-8000-000000000123',skill_name:'songwriting',week:'2026-11-30',status:'presented',revision:0,from_version:'1.1',
 from_content_sha256:ACTIVE_SHA,to_version:'1.2',to_content_sha256:'f'.repeat(64),evidence:{reason:'weak_lyrics',attributed:6,rated:16,independentRequests:22,distinctWeeks:2},
 paperworld_skill_proposal_details_v1:{diff:'--- songwriting v1.1 (guide-18)\n+++ songwriting v1.2 (guide-18)\n '+GUIDE18+'\n+Keep each verse short.',
  private_document:'Synthetic private card',
  evaluation:{complete:false,done:['candidate_static_checks'],pending:['deterministic_reply_comparison','owner_blind_ab']},
  expected:{baseline:{count:6,of:16,share:0.375},targetShareAtMost:0.15},risks:[{risk:'R',mitigation:'M'}],rollback:{toVersion:'1.1',toContentSha256:ACTIVE_SHA},
  ab_requested_at:null,apply_status:'not_approved',...d},
 paperworld_skill_public_text_versions_v1:[{version:1,public_text:'> ΠΡΟΣΧΕΔΙΟ\nSynthetic public draft',public_text_sha256:'7'.repeat(64),status:'pending_review'}],...o});
const V2=(status,extra=[])=>({paperworld_skill_public_text_versions_v1:[{version:1,public_text:'v1',public_text_sha256:'1'.repeat(64),status},...extra]});
test('cards: off means no cards; each stage shows the right step, never a quality score',()=>{
 assert.deepEqual(SP.toCards({enabled:false,proposals:[ROW()]}),[]);assert.deepEqual(SP.toCards(null),[]);
 const c=SP.toCards({enabled:true,proposals:[ROW()]})[0];
 assert.equal(c.stage,'decide');assert.equal(c.title,'songwriting v1.1 → v1.2');assert.equal(c.revision,0);
 assert.match(c.evidence,/«Αδύναμοι στίχοι» σε 6 από 16 αξιολογημένα αιτήματα \(22 ανεξάρτητα, 2 εβδομάδες\)\. Πιθανή αιτία, όχι αποδεδειγμένη\./);
 assert.deepEqual(c.diff.map(l=>l.kind),['head','head','ctx','add']);
 assert.deepEqual(c.evaluation,{done:['έλεγχοι υποψήφιας έκδοσης'],pending:['σύγκριση απαντήσεων','τυφλή A/B από εσένα'],complete:false});
 assert.match(c.expected,/Σήμερα 6 από 16 \(38%\)\. Στόχος: το πολύ 15%/);
 assert.match(c.rollback,/^Επιστροφή σε v1\.1/);
 const st=(o,d)=>SP.toCards({enabled:true,proposals:[ROW(o,d)]})[0].stage;
 assert.equal(st({status:'approved'}),'public_text');assert.equal(st({status:'approved',...V2('approved')}),'apply');
 assert.equal(st({status:'approved',...V2('changes_requested')}),'changes_requested');
 // A revised text is a NEW version: the latest one is under review again.
 const rev=SP.toCards({enabled:true,proposals:[ROW({status:'approved',...V2('changes_requested',[{version:2,public_text:'v2',public_text_sha256:'2'.repeat(64),status:'pending_review'}])})]})[0];
 assert.equal(rev.stage,'public_text');assert.equal(rev.textVersion,2);assert.equal(rev.publicSha,'2'.repeat(64));assert.equal(rev.publicDraft,'v2');
 assert.equal(st({status:'approved',...V2('approved')},{apply_status:'approved'}),'applied');
 assert.equal(SP.toCards({enabled:true,proposals:[{...ROW(),paperworld_skill_public_text_versions_v1:[]}]})[0].stage,'unverified');
 assert.equal(st({status:'rejected'}),'closed');assert.equal(st({status:'withdrawn'}),'closed');
 assert.equal(SP.toCards({enabled:true,proposals:[{...ROW(),paperworld_skill_proposal_details_v1:null}]})[0].stage,'unverified');
 assert.doesNotMatch(JSON.stringify(SP.toCards({enabled:true,proposals:[ROW()]})),/\bscore\b|\bXP\b|πόντ/i);
 for(const s of ['stale','already_decided','evaluation_not_connected','withdrawn','apply_approved','ab_requested','disabled'])assert.ok(SP.RESULT[s],s);
 assert.match(SP.RESULT.apply_approved,/τίποτα δεν γίνεται merge ή deploy αυτόματα/);assert.match(SP.RESULT.ab_requested,/ξεχωριστή άδεια κόστους/);
});
test('wiring: disabled by default everywhere; no GitHub, merge, deploy or model in the mechanism',()=>{
 const src=f=>fs.readFileSync(f,'utf8');
 assert.match(src('server/render-matt.cjs'),/if\(req\.url==='\/skills\/proposals\/submit'\|\|req\.url==='\/skills\/proposals\/revise-public-text'\)/);
 assert.match(src('sql/paperworld_skill_ledger_v6.sql'),/proposals_enabled boolean not null default false/);
 assert.match(src('js/cloud.js'),/if\(!Array\.isArray\(s\)\|\|s\[0\]\?\.proposals_enabled!==true\)return \{enabled:false,proposals:\[\]\}/);
 for(const f of ['server/skills/proposals/proposal-submit.cjs','js/skill-proposals.js','sql/paperworld_skill_ledger_v6.sql']){
  const code=src(f).split('\n').filter(l=>!/^\s*(\*|\/\/|--|\/\*)/.test(l)).join('\n');
  assert.doesNotMatch(code,/api\.github\.com|github\.com\/repos|\/pulls|\/merges|git push|render\.com|deploy_hook|createSession|sendAndWait|copilot|suno\.com/i,f);
  if(f.startsWith('js/'))assert.doesNotMatch(code,/fetch\(|XMLHttpRequest/,'the cards call only the injected cloud functions');
 }
 assert.match(src('js/town-hall-interior.js'),/props\.hidden=!\(n\|\|problems\)/,'the Town Hall button only appears when there are proposals');
 assert.match(src('index.html'),/js\/skill-proposals\.js\?v=\d+/);
});

// ---------- review fixes (#357) ----------
test('stored hashes are the hashes of the stored content; the evidence equals the recomputed snapshot',async()=>{
 const {api,calls}=setup();await send(api);
 const b=JSON.parse(calls.find(c=>c.path.endsWith('/rpc/paperworld_skill_proposal_submit_v1')).body);
 const h=t=>crypto.createHash('sha256').update(t,'utf8').digest('hex');
 assert.equal(b.p_proposal.diff_sha256,h(b.p_details.diff));assert.equal(b.p_details.public_draft_sha256,h(b.p_details.public_draft));
 const e=b.p_proposal.evidence,a=b.p_analysis;
 assert.deepEqual([e.rated,e.independentRequests,e.runs,e.distinctWeeks,e.model,e.surface,e.attributed,e.distinctBriefs],
  [a.rated,a.independent_requests,a.runs,a.distinct_weeks,a.model,a.surface,a.reason_counts[e.reason].attributed,a.reason_counts[e.reason].distinctBriefs]);
 // The SQL v6 submit recomputes both hashes itself and compares every evidence field with the snapshot.
 const sql=fs.readFileSync('sql/paperworld_skill_ledger_v6.sql','utf8');
 for(const re of [/\(p_proposal->>'diff_sha256'\) is distinct from public\.paperworld_sha256_text\(p_details->>'diff'\)/,
  /\(p_details->>'public_draft_sha256'\) is distinct from public\.paperworld_sha256_text\(p_details->>'public_draft'\)/,
  /\(e->>'rated'\) is distinct from \(p_analysis->>'rated'\)/,/\(e->>'attributed'\) is distinct from \(p_analysis->'reason_counts'->rsn->>'attributed'\)/])assert.match(sql,re);
});
test('weeks and cooldowns are Europe/Amsterdam in SQL; activation is fail-closed; apply is impossible until real evaluations exist',()=>{
 const sql=fs.readFileSync('sql/paperworld_skill_ledger_v6.sql','utf8');
 const code=sql.split('\n').filter(l=>!/^\s*--/.test(l)).join('\n');
 assert.match(code,/date_trunc\('week',pg_catalog\.now\(\) at time zone 'Europe\/Amsterdam'\)/);
 assert.match(code,/cooldown_until=public\.paperworld_amsterdam_today\(\)\+28/);assert.doesNotMatch(code,/current_date|now\(\)\+interval/);
 assert.match(code,/coalesce\(\(select s\.proposals_enabled from public\.paperworld_skill_evolution_settings_v1 s where s\.id\),false\)/);
 assert.doesNotMatch(code,/if not \(select proposals_enabled/,'no NULL-passes-through guard');
 const guards=[...code.matchAll(/create or replace function public\.(paperworld_skill_[a-z0-9_]+)\(/g)].map(m=>m[1])
  .filter(n=>/submit|decide|revise|apply|ab_choose/.test(n));
 for(const n of guards){const body=code.slice(code.indexOf('function public.'+n+'('));assert.match(body.slice(0,900),/if not public\.paperworld_skill_proposals_enabled\(\) then return '\{"state":"disabled"\}'/,n)}
 const apply=code.slice(code.indexOf('function public.paperworld_skill_apply_approve_v1('),code.indexOf('revoke all on function public.paperworld_skill_apply_approve_v1'));
 assert.match(apply,/return '\{"state":"evaluation_not_connected"\}'::jsonb;\nend/);assert.doesNotMatch(apply,/update |insert /,'apply writes nothing');
 assert.doesNotMatch(code,/evaluation_complete/,'no boolean "evaluation complete" anywhere');
 assert.match(code,/pg_advisory_xact_lock\(pg_catalog\.hashtextextended\('paperworld_skill_proposal:'\|\|p_owner::text\|\|':'\|\|coalesce\(dir,''\)\|\|':'\|\|coalesce\(sk,''\),0\)\)/,
  'lock per owner/Director/skill (not model, surface or week)');
 // Every refusal returns before the first insert.
 const sub=code.slice(code.indexOf('function public.paperworld_skill_proposal_submit_v1('),code.indexOf('revoke all on function public.paperworld_skill_proposal_submit_v1'));
 const firstWrite=sub.search(/\ninsert into |\ndelete from |\n if found then delete/);
 for(const st of ['not_a_candidate','bad_week','integrity','cooldown_after_rejection','open_proposal','already_proposed_this_week'])
  assert.ok(sub.indexOf('"state":"'+st+'"')>0&&sub.indexOf('"state":"'+st+'"')<firstWrite,st+' before any write');
});
test('"changes requested" is not a dead end: a privacy-checked revised text becomes a new version (same switches)',async()=>{
 const PID='d0000000-0000-4000-8000-000000000123';
 const T='> ΠΡΟΣΧΕΔΙΟ: απαιτεί ανθρώπινο έλεγχο πριν δημοσιευτεί. Δεν έχει δημοσιευτεί.\n# Skill songwriting: v1.1 → v1.2\nΣυντομότερα κουπλέ.\nΑπό `'+ACTIVE_SHA+'`.';
 function rv({env={PAPERWORLD_SKILL_PROPOSALS:'on'},dbFlag=true,found=true,rpcState='revised'}={}){
  const calls=[];
  const fetcher=async(url,o)=>{const u=new URL(url);calls.push({path:u.pathname,method:o.method,apikey:o.headers.apikey,auth:o.headers.Authorization,body:o.body});
   const json=b=>({ok:true,status:200,json:async()=>b});
   if(u.pathname.endsWith('/paperworld_skill_evolution_settings_v1'))return json([{proposals_enabled:dbFlag}]);
   if(u.pathname.endsWith('/paperworld_skill_proposals_v1'))return json(found?[{id:PID,from_content_sha256:ACTIVE_SHA,to_content_sha256:'f'.repeat(64),diff_sha256:'9'.repeat(64)}]:[]);
   if(u.pathname.endsWith('/rpc/paperworld_skill_public_text_revise_v1'))return json({state:rpcState,textVersion:2});
   throw Error('unexpected '+u.pathname)};
  return {calls,api:makeProposalSubmit({fetcher,env,secret:'sb_secret_SYNTHETIC',warn:()=>{},guard:{authenticate:async()=>({ownerId:OWNER})},evolution:{handle:async()=>({})}})};
 }
 const go=(x,body={proposalId:PID,publicText:T})=>x.api.handleRevise({headers:{origin:ORIGIN,authorization:BEARER},body:JSON.stringify(body)});
 assert.equal((await go(rv({env:{}}))).status,404);assert.equal((await go(rv({dbFlag:false}))).status,403);
 assert.equal((await go(rv({found:false}))).status,404,'only the owner\'s proposal (RLS read)');
 for(const [text,code] of [[T.replace('> ΠΡΟΣΧΕΔΙΟ: απαιτεί ανθρώπινο έλεγχο πριν δημοσιευτεί.','# no header'),'public_text:draft_header_missing'],
  [T+'\nContact owner@example.com','public_text:personal_pattern:email'],[T+'\n'+'b'.repeat(64),'public_text:unexpected_hash'],
  [T+'\nΌπως είπε η σημείωσή σου','public_text:private_source_reference'],[T+'\nhttps://example.com','public_text:link']]){
  const x=rv();const r=await go(x,{proposalId:PID,publicText:text});
  assert.equal(r.status,422,code);assert.ok(r.body.problems.includes(code),code+' '+JSON.stringify(r.body));
  assert.equal(x.calls.filter(c=>c.path.includes('/rpc/')).length,0,'nothing stored');
 }
 const ok=rv();const r=await go(ok);
 assert.deepEqual(r,{status:200,body:{state:'revised',textVersion:2}});
 const w=ok.calls.find(c=>c.path.endsWith('/rpc/paperworld_skill_public_text_revise_v1'));
 assert.equal(w.apikey,'sb_secret_SYNTHETIC');assert.deepEqual(JSON.parse(w.body),{p_owner:OWNER,p_id:PID,p_text:T});
 for(const s of ['no_changes_requested','text_unchanged','proposal_not_approved'])assert.equal((await go(rv({rpcState:s}))).body.error,s);
 assert.equal((await go(rv(),{proposalId:PID,publicText:T,extra:1})).status,400);
});
