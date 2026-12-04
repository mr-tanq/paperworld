'use strict';
// Shared Autonomy A1.2 — Structured Intent. Offline and deterministic: no AI, no network, no production state.
// 1. A0 preserved: the deterministic intent agrees with ownerAuthority() for every corpus message (EN/EL/Greeklish).
// 2. Typed evidence: retrieving existing evidence and triggering a new run are separate capabilities.
// 3. The model reader (in the existing reply turn) can narrow or record, never widen; malformed output fails closed.
// 4. Only an intent issued by the deterministic reader reaches a contract.
// 5. Binding: a contract is bound to verified owner, mission and provenance records, not to id shapes.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const I=require('../supabase/functions/paperworld-task-dispatch/intent.mjs');
const C=require('../supabase/functions/paperworld-task-dispatch/authority-contract.mjs');
const R=require('../supabase/functions/paperworld-task-dispatch/capability-registry.mjs');
const {ownerAuthority,requestRestrictions}=require('../supabase/functions/paperworld-task-dispatch/luna-mode.mjs');
const LUNA='listening-director',JOEY='pokemon-director';
const RID='9c1d2e3f-4a5b-4c6d-8e7f-0a1b2c3d4e5f',RID2='4a6f3d2e-1b2c-4d5e-8f90-a1b2c3d4e5f6';
const OWNER='1f2e3d4c-5b6a-4978-8695-a4b3c2d1e0f9',OTHER='2a3b4c5d-6e7f-4a8b-9c0d-1e2f3a4b5c6d';
const PRODUCTION='Θέλω να εξετάσεις την τρέχουσα κατάσταση του Listening Mirror χρησιμοποιώντας το Data Health και το App Inspector. '+
 'Ανάλαβε εσύ ολόκληρη τη διερεύνηση, εντόπισε το σημαντικότερο πραγματικό πρόβλημα και παρουσίασέ μου τεκμηριωμένα ευρήματα. '+
 'Μην κάνεις αλλαγές στον κώδικα και μην ξεκινήσεις Developer task.';
const CORPUS=[
 'Fix the Archive tab','Can you get the Archive tab working again?','Fix the Archive tab without touching the CI configuration',
 'Fix the Archive tab without touching scripts and do not touch tests','Fix the Archive tab but do not merge it',
 'Fix the Archive tab without changing js/archive.js or package.json','Fix the bug, leave the server alone',
 'Φτιάξε την καρτέλα Archive χωρίς να πειράξεις τα τεστ','Διόρθωσε το Archive και μην κάνεις merge',
 'Κάνε την καρτέλα Archive να δουλεύει ξανά','Ftiaxe to Archive tab xoris na peirakseis ta scripts',
 'Kane to Archive na douleuei ksana','Investigate why the battle scene freezes and fix it',
 'TicketSwap is broken, can you check it?','Το TicketSwap δεν δουλεύει, μπορείς να το ελέγξεις;',
 'To TicketSwap den douleuei, mporeis na to elegxeis?',
 'Fix the Archive tab, but leave the repository exactly as it is','Investigate the Archive tab, read only',
 'Άφησε το repository ακριβώς όπως είναι και πες μου τι φταίει','Do not fix anything, just report',
 'Run Data Health and the App Inspector',PRODUCTION,
 'Examine Listening Mirror using Data Health. Do not make changes to the code.',
 'Thelw na exetaseis to Listening Mirror xrisimopoiontas to Data Health kai to App Inspector. Min kaneis allages ston kodika.',
 'What do you think about the new festival page?','Τι πιστεύεις για τη νέα σελίδα;','Make the boss fight a little harder',
 'How do I use Data Health?','What does the latest Data Health say?','Τι δείχνει το τελευταίο Data Health;',
 'Check the GitHub Actions logs for the failed import','Δες τα logs του GitHub Actions και πες μου γιατί απέτυχε',
 'Des ta logs tou GitHub Actions','Fix the Archive tab and check the CI logs','Rerun the CI workflow',
 'Do not check the GitHub Actions logs, just fix the tab'
];
const ORDERED=['diagnostics.data_health.read_report','diagnostics.data_health.run','diagnostics.app_inspection.read_report',
 'diagnostics.app_inspection.run'];
const LOGS=['github.actions.list_runs','github.actions.read_jobs','github.actions.read_logs'];
const owner=(basis,requestId=RID)=>({basis,ref:{requestId}});
const subject={owner:OWNER,mission:RID};
const ctx=(message,directorId,basis,extra={})=>({directorId,provenance:owner(basis),subject,
 intent:I.readIntent(message,{directorId,requestId:RID}),...extra});
const plain=v=>JSON.parse(JSON.stringify(v));

test('A0 preserved: the deterministic intent agrees with the A0 decision for every corpus message',()=>{
 let cases=0;
 for(const message of CORPUS)for(const [directorId,routed] of [[LUNA,false],[JOEY,false],[JOEY,true]]){
  const decision=ownerAuthority(message,{directorId,routed});
  const intent=I.readIntent(message,{directorId,requestId:RID});
  assert.equal(I.validateIntent(intent).valid,true,message);
  assert.equal(I.intentMatchesDecision(intent,decision),true,message+' '+directorId+' '+routed);
  // the restrictions are A0's own reading, unchanged
  const r=requestRestrictions(message);
  assert.deepEqual(plain(intent.restrictions),plain({repository:r.repository,paths:r.paths,noMerge:r.noMerge,unresolved:r.unresolved}));
  // a contract built through the intent maps back to the same A0 decision (dual-write consistency)
  const pair=C.dualWrite(decision,ctx(message,directorId,decision.basis));
  assert.equal(pair.authority,decision);
  assert.ok(C.sameContract(C.toV1(pair.contract),decision),message);
  // every evidence id is a registry capability of the evidence families
  for(const id of intent.evidence){
   assert.ok(R.capability(id),id);
   assert.match(id,/^(?:diagnostics|github\.actions)\./);
   assert.ok(['read','trigger'].includes(R.capability(id).effect),id);
  }
  cases++;
 }
 assert.equal(cases,CORPUS.length*3);
 // a mismatched pair is detected
 const fix=I.readIntent('Fix the Archive tab',{directorId:LUNA,requestId:RID});
 assert.equal(I.intentMatchesDecision(fix,ownerAuthority(PRODUCTION,{directorId:LUNA})),false);
});

test('the exact production request: typed evidence, retrieval and trigger kept apart',()=>{
 const intent=I.readIntent(PRODUCTION,{directorId:LUNA,requestId:RID});
 assert.deepEqual(plain(intent),{v:1,registry:2,director:LUNA,request:RID,action:'investigate',purpose:'diagnostics',
  restrictions:{repository:true,paths:[],noMerge:false,unresolved:[]},evidence:ORDERED,gaps:[]});
 assert.ok(Object.isFrozen(intent)&&Object.isFrozen(intent.evidence)&&Object.isFrozen(intent.restrictions));
 // Joey has no Luna diagnostics: the same request is an explicit, typed gap, never a grant
 const joey=I.readIntent(PRODUCTION,{directorId:JOEY,requestId:RID});
 assert.deepEqual(plain(joey.gaps).map(g=>g.reason),ORDERED.map(()=>'capability_not_registered_for_director'));
});

test('evidence: retrieving an existing report versus starting a new run (EN, EL, Greeklish)',()=>{
 const ev=m=>[...I.readIntent(m,{directorId:LUNA,requestId:RID}).evidence];
 // a question about existing results retrieves only
 for(const m of ['What does the latest Data Health say?','Τι δείχνει το τελευταίο Data Health;',
  'Show the previous Data Health report'])
  assert.deepEqual(ev(m),['diagnostics.data_health.read_report'],m);
 // A0 does not recognise this Greeklish question: the deterministic reading stays a conversation (A0 unchanged), and
 // the model reader in the existing reply turn can only SUGGEST the retrieval it names: never a grant, never a run.
 const greeklish='Ti deixnei to teleutaio Data Health?';
 const intent=I.readIntent(greeklish,{directorId:LUNA,requestId:RID});
 assert.deepEqual([intent.action,[...intent.evidence]],['converse',[]]);
 const r=I.reconcile(intent,{action:'investigate',evidence:['diagnostics.data_health.read_report']});
 assert.deepEqual([r.narrowedAction,[...r.suggested],[...r.ownerRequired]],['converse',['diagnostics.data_health.read_report'],[]]);
 assert.deepEqual([...C.buildContract(ownerAuthority(greeklish,{directorId:LUNA}),ctx(greeklish,LUNA,'owner_message')).capabilities],[]);
 // a request to run, refresh, use or examine may also start a run (the pipeline reads first, runs only when missing)
 for(const m of ['Run Data Health','Refresh the latest Data Health','Τρέξε το Data Health','Trexe to Data Health',
  'Examine Listening Mirror using Data Health. Do not make changes to the code.'])
  assert.deepEqual(ev(m),['diagnostics.data_health.read_report','diagnostics.data_health.run'],m);
 // informational questions, denials and write requests name no diagnostic evidence (A0 rules)
 for(const m of ['How do I use Data Health?','Do not run Data Health, just fix the tab','Fix the Archive tab'])
  assert.deepEqual(ev(m).filter(id=>id.startsWith('diagnostics.')),[],m);
});

test('evidence: GitHub Actions requests become typed gaps, never a request that the owner fetch logs',()=>{
 const read=m=>I.readIntent(m,{directorId:LUNA,requestId:RID});
 for(const m of ['Check the GitHub Actions logs for the failed import','Δες τα logs του GitHub Actions και πες μου γιατί απέτυχε',
  'Des ta logs tou GitHub Actions','Fix the Archive tab and check the CI logs']){
  const intent=read(m);
  assert.deepEqual([...intent.evidence],LOGS,m);
  assert.deepEqual(plain(intent.gaps),LOGS.map(capability=>({capability,reason:'capability_planned','phase':'A2'})),m);
  assert.equal(I.gapNotice(intent.gaps),'Δεν μπορώ ακόμη να δω τις εκτελέσεις του GitHub Actions, να δω τα βήματα μιας '+
   'εκτέλεσης του GitHub Actions, να διαβάσω τα logs του GitHub Actions· η δυνατότητα δεν είναι ενεργή.');
 }
 // jobs without logs: runs and jobs only
 assert.deepEqual([...read('Check the GitHub Actions jobs').evidence],LOGS.slice(0,2));
 // a re-run is a trigger, separate from retrieval, and unavailable
 const rerun=read('Rerun the CI workflow');
 assert.deepEqual([...rerun.evidence],['github.actions.rerun']);
 assert.deepEqual(plain(rerun.gaps),[{capability:'github.actions.rerun',reason:'capability_unavailable',phase:'owner_decision'}]);
 // naming CI in a restriction or a denial asks for no evidence
 for(const m of ['Fix the Archive tab without touching the CI configuration','Do not check the GitHub Actions logs, just fix the tab',
  'Μην κοιτάξεις τα logs του GitHub Actions'])
  assert.deepEqual([...read(m).evidence],[],m);
 assert.equal(I.gapNotice([]),'');assert.equal(I.gapNotice(null),'');
 assert.equal(I.gapNotice([{capability:'merge'}]),'');// only server-worded gaps, never arbitrary ids
});

test('model reader: the proposal line is parsed strictly, always stripped, and fails closed',()=>{
 const line=(o)=>'PAPERWORLD_INTENT '+JSON.stringify(o);
 const ok=I.extractProposal('Θα το ελέγξω.\n'+line({action:'investigate',evidence:['github.actions.read_logs']})+'\n');
 assert.equal(ok.reason,'parsed');assert.equal(ok.text,'Θα το ελέγξω.');
 assert.deepEqual(plain(ok.proposal),{action:'investigate',evidence:['github.actions.read_logs']});
 assert.deepEqual(plain(I.extractProposal('No line here.')),{text:'No line here.',proposal:null,reason:'absent'});
 for(const [reason,reply] of [
  ['proposal_position',line({action:'converse'})+'\nreply after the line'],
  ['proposal_position','a\n'+line({action:'converse'})+'\n'+line({action:'change'})],
  ['proposal_size','a\nPAPERWORLD_INTENT '],
  ['proposal_size','a\n'+line({action:'converse',evidence:['x'.repeat(400)]})],
  ['proposal_json','a\nPAPERWORLD_INTENT {action:converse}'],
  ['proposal_fields','a\n'+line({action:'change',writes:true})],
  ['proposal_fields','a\n'+line({action:'change',capabilities:['merge']})],
  ['proposal_fields','a\n'+line({evidence:[]})],
  ['proposal_fields','a\n'+line(['change'])],
  ['proposal_action','a\n'+line({action:'deploy'})],
  ['proposal_evidence','a\n'+line({action:'converse',evidence:'github.actions.read_logs'})],
  ['proposal_evidence','a\n'+line({action:'converse',evidence:Array(9).fill(0).map((_,i)=>'id'+i)})],
  ['proposal_evidence','a\n'+line({action:'converse',evidence:['a','a']})],
  ['proposal_evidence','a\n'+line({action:'converse',evidence:[1]})]
 ]){
  const r=I.extractProposal(reply);
  assert.equal(r.reason,reason,reply);assert.equal(r.proposal,null,reply);
  assert.ok(!r.text.includes('PAPERWORLD_INTENT'),reply);// never shown, stored or validated as the Director's words
 }
 assert.equal(I.extractProposal(undefined).reason,'absent');
});

test('model reader: the instruction is fixed, carries no owner text and lists only registry evidence ids',()=>{
 const text=I.proposalInstruction(LUNA);
 assert.equal(text,I.proposalInstruction(LUNA));
 assert.ok(text.includes('grants nothing'));
 const PROJECT=['repository.explore','project.coordinate'];
 assert.deepEqual([...I.proposalVocabulary(LUNA)],[...ORDERED,...LOGS,'github.actions.rerun',...PROJECT]);
 assert.deepEqual([...I.proposalVocabulary(JOEY)],[...LOGS,'github.actions.rerun',...PROJECT]);
 for(const id of ['studio-director','wellbeing-director','shop-director','markets-director'])
  assert.deepEqual([...I.proposalVocabulary(id)],[],id);
 for(const id of ['plan','read_repo','write_branch','run_tests','draft_pr','merge','deploy'])
  assert.ok(!I.proposalVocabulary(LUNA).includes(id),id);
 assert.throws(()=>I.proposalInstruction('matt'),{message:'director_unknown'});
 assert.throws(()=>I.readIntent('Fix it',{directorId:'__proto__'}),{message:'director_unknown'});
});

test('reconcile: the model can narrow or record, never widen',()=>{
 const intent=I.readIntent(PRODUCTION,{directorId:LUNA,requestId:RID});
 const same=r=>{assert.equal(r.intent,intent);assert.equal(r.intent.action,'investigate')};
 // absent proposal: the deterministic intent alone
 const none=I.reconcile(intent,null);same(none);assert.equal(none.proposal.status,'absent');
 // the production gap: Luna's model says it needs the Actions logs; that becomes a typed gap, not an owner chore
 const logs=I.reconcile(intent,{action:'investigate',evidence:['diagnostics.data_health.read_report','github.actions.read_logs']});
 same(logs);
 assert.deepEqual(plain(logs.gaps),[{capability:'github.actions.read_logs',reason:'capability_planned',phase:'A2'}]);
 assert.deepEqual(plain(logs.agreement),{action:true,purpose:null,evidence:false});
 // a wider action is recorded as a disagreement, never applied
 const wider=I.reconcile(intent,{action:'change',evidence:[]});
 same(wider);assert.equal(wider.narrowedAction,'investigate');assert.equal(wider.agreement.action,false);
 // a narrower action is recorded (applying it is a later, owner-approved step)
 const fix=I.readIntent('Fix the Archive tab',{directorId:LUNA,requestId:RID});
 assert.equal(I.reconcile(fix,{action:'converse',evidence:[]}).narrowedAction,'converse');
 assert.equal(I.reconcile(fix,{action:'change',evidence:[]}).narrowedAction,'change');
 // extra executable retrieval is only a suggestion; an extra trigger needs the owner
 const conv=I.readIntent('What do you think about the new festival page?',{directorId:LUNA,requestId:RID});
 const extra=I.reconcile(conv,{action:'converse',evidence:['diagnostics.data_health.read_report','diagnostics.app_inspection.run']});
 assert.deepEqual([...extra.suggested],['diagnostics.data_health.read_report']);
 assert.deepEqual([...extra.ownerRequired],['diagnostics.app_inspection.run']);
 assert.deepEqual([...extra.intent.evidence],[]);
 // unknown, restricted, engine and foreign ids reject the whole proposal (fail closed)
 for(const [reason,evidence] of [['capability_unknown',['github.actions.delete_logs']],['capability_unknown',['__proto__']],
  ['capability_restricted',['merge']],['capability_restricted',['deploy']],['capability_not_evidence',['write_branch']],
  ['capability_not_evidence',['read_repo']],['capability_not_evidence',['draft_lyrics']],
  ['capability_unknown',['github.actions.read_logs','nope']]]){
  const r=I.reconcile(intent,{action:'investigate',evidence});
  same(r);assert.deepEqual(plain(r.proposal),{status:'rejected',reason},JSON.stringify(evidence));
  assert.deepEqual([...r.suggested,...r.ownerRequired],[]);
 }
 const joey=I.readIntent('Fix the battle scene',{directorId:JOEY,requestId:RID});
 assert.equal(I.reconcile(joey,{action:'change',evidence:['diagnostics.data_health.read_report']}).proposal.reason,
  'capability_not_registered_for_director');
 for(const p of [{action:'change'},{action:'deploy',evidence:[]},{action:'change',evidence:[],writes:true},'change',7])
  assert.equal(I.reconcile(intent,p).proposal.status,'rejected',JSON.stringify(p));
 assert.throws(()=>I.reconcile({...intent},null),{message:'intent_invalid'});
 assert.throws(()=>{logs.gaps.push({capability:'merge'})});// results are immutable
});

test('only an intent issued by the deterministic reader reaches a contract; model output never does',()=>{
 const decision=ownerAuthority(PRODUCTION,{directorId:LUNA});
 const intent=I.readIntent(PRODUCTION,{directorId:LUNA,requestId:RID});
 const base={directorId:LUNA,provenance:owner('owner_message'),subject};
 const reconciled=I.reconcile(intent,{action:'investigate',evidence:['github.actions.read_logs']});
 const expected=C.buildContract(decision,{...base,intent});
 // the reconciled intent is the deterministic one: the contract is identical whatever the model proposed
 assert.ok(C.sameContract(C.buildContract(decision,{...base,intent:reconciled.intent}),expected));
 for(const [code,forged] of [
  ['intent_not_issued',reconciled],['intent_not_issued',structuredClone(intent)],['intent_not_issued',{...intent}],
  ['intent_not_issued',{...plain(intent),evidence:[...ORDERED,'github.actions.read_logs']}],
  ['intent_not_issued',undefined],['intent_not_issued',null]])
  assert.throws(()=>C.buildContract(decision,{...base,intent:forged}),{message:code});
 // an issued intent for another message, Director or decision is refused
 assert.throws(()=>C.buildContract(decision,{...base,intent:I.readIntent('Fix the Archive tab',{directorId:LUNA,requestId:RID})}),
  {message:'intent_decision_mismatch'});
 assert.throws(()=>C.buildContract(ownerAuthority(PRODUCTION,{directorId:JOEY}),{...base,directorId:JOEY,intent}),
  {message:'intent_director_mismatch'});
 // planned evidence named by the owner is a gap, never a capability
 const ro='Check the GitHub Actions logs, read only';
 const c=C.buildContract(ownerAuthority(ro,{directorId:LUNA}),ctx(ro,LUNA,'owner_message'));
 assert.deepEqual([...c.capabilities],['read_repo']);
});

test('separate capabilities: retrieving existing evidence never implies starting a new workflow run',()=>{
 const q='What does the latest Data Health say?';
 const c=C.buildContract(ownerAuthority(q,{directorId:LUNA}),ctx(q,LUNA,'owner_message'));
 assert.deepEqual([...c.capabilities],['read_repo','diagnostics.data_health.read_report']);
 assert.equal(C.authorize(c,'diagnostics.data_health.read_report').allowed,true);
 assert.equal(C.authorize(c,'diagnostics.data_health.run').reason,'capability_not_in_contract');
 const ro=structuredClone(C.buildContract(ownerAuthority(PRODUCTION,{directorId:LUNA}),ctx(PRODUCTION,LUNA,'owner_message')));
 for(const [reason,mutate] of [
  ['trigger_without_retrieval',k=>({...k,capabilities:['read_repo','diagnostics.data_health.run']})],
  ['trigger_without_owner_basis',k=>({...k,provenance:{basis:'luna_finding',ref:{findingId:RID2}}})],
  ['trigger_without_owner_basis',k=>({...k,provenance:{basis:'owner_draft',ref:{missionId:RID2}}})],
  ['capability_unavailable',k=>({...k,capabilities:[...k.capabilities,'github.actions.rerun']})],
  ['capability_planned',k=>({...k,capabilities:[...k.capabilities,'github.actions.read_logs']})],
  ['writes_without_write_mode',k=>({...k,writes:true})],
  ['trigger_outside_read_only',k=>({...k,mode:'conversation'})]
 ])assert.equal(C.validateContract(mutate(ro)).reason,reason,reason);
 assert.equal(C.validateContract(ro).valid,true);
});

test('binding: a contract is bound to verified owner, mission and provenance records, not to id shapes',()=>{
 const c=C.buildContract(ownerAuthority(PRODUCTION,{directorId:LUNA}),ctx(PRODUCTION,LUNA,'owner_message'));
 const mission={id:RID,owner:OWNER,root:RID,director:LUNA,project:'listening'};
 const source={kind:'owner_request',requestId:RID,owner:OWNER,director:LUNA,authenticated:true};
 assert.deepEqual({...C.verifyBinding(c,{mission,source})},{bound:true,reason:'bound'});
 // a retry or redo row keeps the root mission: the inherited contract stays bound to the same owner and mission
 assert.equal(C.verifyBinding(C.inheritContract(c),{mission:{...mission,id:RID2},source}).bound,true);
 for(const [reason,trusted] of [
  ['binding_record_missing',undefined],['binding_record_missing',{mission}],['binding_record_missing',{mission,source,extra:1}],
  ['binding_mission_invalid',{mission:{...mission,owner:'owner'},source}],['binding_mission_invalid',{mission:{...mission,x:1},source}],
  ['binding_owner_mismatch',{mission:{...mission,owner:OTHER},source}],
  ['binding_mission_mismatch',{mission:{...mission,id:RID2,root:RID2},source}],// the contract was moved to another mission
  ['binding_scope_mismatch',{mission:{...mission,director:JOEY},source}],
  ['binding_scope_mismatch',{mission:{...mission,project:'pokemon'},source}],
  ['binding_source_kind',{mission,source:{...source,kind:'routine'}}],
  ['binding_source_kind',{mission,source:{...source,note:'trust me'}}],
  ['binding_source_owner_mismatch',{mission,source:{...source,owner:OTHER}}],
  ['binding_provenance_mismatch',{mission,source:{...source,requestId:RID2}}],
  ['binding_provenance_mismatch',{mission,source:{...source,authenticated:false}}],
  ['binding_provenance_mismatch',{mission,source:{...source,authenticated:'true'}}],
  ['binding_provenance_mismatch',{mission,source:{...source,director:JOEY}}]
 ])assert.deepEqual({...C.verifyBinding(c,trusted)},{bound:false,reason},reason+' '+JSON.stringify(trusted));
 // a contract with another owner in its subject does not bind to this owner's records
 assert.equal(C.verifyBinding({...structuredClone(c),subject:{owner:OTHER,mission:RID}},{mission,source}).reason,'binding_owner_mismatch');
 // the subject itself must be well formed
 for(const s of [undefined,{owner:OWNER},{owner:OWNER,mission:'latest'},{owner:OWNER,mission:RID,extra:1}])
  assert.equal(C.validateContract({...structuredClone(c),subject:s}).reason,'subject_invalid',JSON.stringify(s));
 assert.equal(C.verifyBinding({...structuredClone(c),subject:undefined},{mission,source}).reason,'subject_invalid');
 // every provenance basis has its own verified record
 const w=C.buildContract(ownerAuthority('Fix the Archive tab',{directorId:LUNA}),ctx('Fix the Archive tab',LUNA,'owner_message'));
 const at='2026-12-04T06:07:00Z',key='ci:1234:'+'0123456789abcdef'.repeat(2)+'01234567',
  run='https://github.com/mr-tanq/concerts/actions/runs/987654321';
 for(const [provenance,record,tamper] of [
  [{basis:'routine',ref:{routineId:RID2,scheduledAt:at}},{kind:'routine',routineId:RID2,owner:OWNER,scheduledAt:at,enabled:true},
   {enabled:false}],
  [{basis:'ci_initiative',ref:{initiativeKey:key,run}},{kind:'ci_run',initiativeKey:key,run,repository:'mr-tanq/concerts',owner:OWNER},
   {repository:'mr-tanq/pokemon-echoes'}],
  [{basis:'luna_finding',ref:{findingId:RID2}},{kind:'finding',findingId:RID2,owner:OWNER},{findingId:RID}],
  [{basis:'owner_draft',ref:{missionId:RID2}},{kind:'draft',missionId:RID2,owner:OWNER},{missionId:RID}]]){
  const k={...structuredClone(['luna_finding','owner_draft'].includes(provenance.basis)?
   {...c,capabilities:c.capabilities.filter(id=>!id.endsWith('.run'))}:w),provenance};
  assert.equal(C.validateContract(k).valid,true,provenance.basis);
  assert.equal(C.verifyBinding(k,{mission,source:record}).bound,true,provenance.basis);
  assert.equal(C.verifyBinding(k,{mission,source:{...record,...tamper}}).reason,'binding_provenance_mismatch',provenance.basis);
  assert.equal(C.verifyBinding(k,{mission,source:{...record,owner:OTHER}}).reason,'binding_source_owner_mismatch',provenance.basis);
  assert.equal(C.verifyBinding(k,{mission,source}).reason,'binding_source_kind',provenance.basis);
 }
});

test('inert in A1.2: the reply prompt is unchanged and no server path emits or reads the intent line',()=>{
 const ROOT=path.join(__dirname,'..');
 const hits=[];
 const walk=dir=>{for(const e of fs.readdirSync(path.join(ROOT,dir),{withFileTypes:true})){
  const rel=path.join(dir,e.name);
  if(e.isDirectory()){if(!['node_modules','.git'].includes(e.name))walk(rel)}
  else if(/\.(c?js|mjs|ts|md)$/.test(e.name)&&rel!==path.join('supabase','functions','paperworld-task-dispatch','intent.mjs')&&
   fs.readFileSync(path.join(ROOT,rel),'utf8').includes('PAPERWORLD_INTENT'))hits.push(rel);
 }};
 for(const dir of ['server','supabase','js','scripts','skills'].filter(d=>fs.existsSync(path.join(ROOT,d))))walk(dir);
 assert.deepEqual(hits,[]);
});

// ---------------------------------------------------------------------------------------------------
// Review of commit 5301482: the intent must be bound to the SAME owner request and its restrictions, not just the action.
test('binding: same action, different restrictions or request: the intent and the decision never mix',()=>{
 const pairs=[
  // [message A, message B]: same action (and same mode), different restrictions
  ['Fix the Archive tab','Fix the Archive tab without touching the CI configuration'],// protected paths
  ['Fix the Archive tab without touching scripts','Fix the Archive tab without touching tests'],// different paths
  ['Fix the Archive tab','Fix the Archive tab but do not merge it'],// noMerge
  ['Φτιάξε την καρτέλα Archive','Φτιάξε την καρτέλα Archive χωρίς να πειράξεις τα τεστ'],
  ['Kane to Archive na douleuei ksana','Ftiaxe to Archive tab xoris na peirakseis ta scripts'],
  ['Fix the Archive tab but do not merge it','Fix the Archive tab without touching the CI configuration']
 ];
 for(const [a,b] of pairs)for(const [x,y] of [[a,b],[b,a]]){
  const intentX=I.readIntent(x,{directorId:LUNA,requestId:RID});
  const decisionY=ownerAuthority(y,{directorId:LUNA});
  assert.equal(intentX.action,I.readIntent(y,{directorId:LUNA,requestId:RID}).action,x+' / '+y);// same action
  assert.equal(I.decisionMismatch(intentX,decisionY),'intent_restrictions_mismatch',x+' / '+y);
  assert.equal(I.intentMatchesDecision(intentX,decisionY),false);
  assert.throws(()=>C.buildContract(decisionY,{directorId:LUNA,provenance:owner('owner_message'),subject,intent:intentX}),
   {message:'intent_restrictions_mismatch'},x+' / '+y);
  // the matching pair still builds
  assert.equal(I.decisionMismatch(intentX,ownerAuthority(x,{directorId:LUNA})),null,x);
 }
 // the same message read for ANOTHER owner request is refused, even with identical action and restrictions
 const m='Fix the Archive tab without touching the CI configuration';
 const other=I.readIntent(m,{directorId:LUNA,requestId:RID2});
 const decision=ownerAuthority(m,{directorId:LUNA});
 assert.equal(I.decisionMismatch(other,decision),null);
 assert.equal(I.decisionMismatch(other,decision,{requestId:RID}),'intent_request_mismatch');
 assert.equal(I.decisionMismatch(other,decision,{requestId:undefined}),'intent_request_mismatch');
 assert.throws(()=>C.buildContract(decision,{directorId:LUNA,provenance:owner('owner_message',RID),subject,intent:other}),
  {message:'intent_request_mismatch'});
 assert.equal(C.buildContract(decision,{directorId:LUNA,provenance:owner('owner_message',RID2),subject,intent:other}).provenance.ref.requestId,RID2);
 // A repository-wide restriction and a diagnostics request give IDENTICAL v1 decisions (read_only, no writes, no paths):
 // the decision cannot tell them apart, so the request identity does. Diagnostics from one request never reach the
 // contract of the other, and a repository-restricted intent never goes with a writing decision.
 const diag=I.readIntent('Run Data Health and the App Inspector',{directorId:LUNA,requestId:RID2});
 const ro=ownerAuthority('Investigate the Archive tab, read only',{directorId:LUNA});
 assert.deepEqual(plain(ro),plain(ownerAuthority('Run Data Health and the App Inspector',{directorId:LUNA})));
 assert.throws(()=>C.buildContract(ro,{directorId:LUNA,provenance:owner('owner_message',RID),subject,intent:diag}),
  {message:'intent_request_mismatch'});
 const restricted=I.readIntent('Investigate the Archive tab, read only',{directorId:LUNA,requestId:RID});
 assert.equal(restricted.restrictions.repository,true);
 assert.deepEqual([...C.buildContract(ro,{directorId:LUNA,provenance:owner('owner_message',RID),subject,intent:restricted})
  .capabilities],['read_repo']);
 for(const tampered of [{...ro,writes:true},{...ro,mode:'maintenance',writes:true}])
  assert.notEqual(I.decisionMismatch(restricted,tampered),null,JSON.stringify(tampered));
 // a read-only decision of another request cannot be paired with a change intent (no implicit narrowing)
 assert.equal(I.decisionMismatch(I.readIntent('Fix the Archive tab',{directorId:LUNA,requestId:RID}),
  ownerAuthority('Run Data Health',{directorId:LUNA})),'intent_decision_mismatch');
 // tampered decisions: a removed protected path, a dropped noMerge
 const guarded=ownerAuthority('Fix the Archive tab without touching the CI configuration but do not merge it',{directorId:LUNA});
 const gi=I.readIntent('Fix the Archive tab without touching the CI configuration but do not merge it',{directorId:LUNA,requestId:RID});
 assert.equal(I.decisionMismatch(gi,guarded),null);
 assert.equal(I.decisionMismatch(gi,{...guarded,protectedPaths:[]}),'intent_restrictions_mismatch');
 const {noMerge,...merged}=guarded;assert.equal(noMerge,true);
 assert.equal(I.decisionMismatch(gi,merged),'intent_restrictions_mismatch');
 assert.throws(()=>I.readIntent('Fix it',{directorId:LUNA}),{message:'request_invalid'});
 assert.throws(()=>I.readIntent('Fix it',{directorId:LUNA,requestId:'latest'}),{message:'request_invalid'});
});

// Reflections (owner benchmark, 2026-12-04): a project-discovery request for a listening-recap feature, explicitly
// without coding. Production read the English request as MAINTENANCE with writes (task-planning turns that found no
// fault) and gave only the fixed 3-file sample. The fixtures paraphrase the request (no private owner text) and
// reproduce the same A0 readings.
const REFLECTIONS_EN='Luna, take ownership of Reflections, our listening recap. Act as Project Owner. Research, inspect our '+
 'repository and available data, design the experience. Start with Phase 1: discovery, data feasibility, visual identity and '+
 'implementation roadmap. No coding yet. No fabricated statistics or breaking existing features.';
const REFLECTIONS_EL='Luna, θέλω να αναλάβεις το νέο project Reflections. Ξεκίνα με διερεύνηση του repository, των διαθέσιμων '+
 'δεδομένων, της αισθητικής και του πλάνου υλοποίησης. Όχι αλλαγές στον κώδικα ακόμη. Χωρίς επιπλέον κόστος ή προβλήματα στις '+
 'υπάρχουσες λειτουργίες.';
test('Reflections benchmark: project discovery is not bug maintenance, and it never writes',()=>{
 const en=ownerAuthority(REFLECTIONS_EN,{directorId:LUNA}),el=ownerAuthority(REFLECTIONS_EL,{directorId:LUNA});
 // the A0 readings observed in production (unchanged in A1.2)
 assert.deepEqual([en.mode,en.writes],['maintenance',true]);
 assert.deepEqual([el.mode,el.writes],['read_only',false]);
 for(const [m,decision] of [[REFLECTIONS_EN,en],[REFLECTIONS_EL,el]]){
  const intent=I.readIntent(m,{directorId:LUNA,requestId:RID});
  assert.equal(intent.purpose,'discovery',m);
  // discovery needs bounded exploration of the whole allowed repository (A2) and durable stages (A3): typed gaps
  assert.deepEqual([...intent.evidence],['repository.explore','project.coordinate']);
  assert.deepEqual(plain(intent.gaps),[{capability:'repository.explore',reason:'capability_planned',phase:'A2'},
   {capability:'project.coordinate',reason:'capability_planned',phase:'A3'}]);
  // executed narrowing (activated later): read-only discovery, no writes, no task-planning turn
  const narrowed=I.narrowDecision(decision,intent);
  assert.deepEqual(plain(narrowed),{v:1,mode:'read_only',writes:false,basis:'owner_message',protectedPaths:[]});
  const c=C.buildContract(narrowed,{directorId:LUNA,provenance:owner('owner_message'),subject,intent});
  assert.deepEqual([c.mode,c.writes,[...c.capabilities]],['read_only',false,['read_repo']]);
 }
 // the A0 write decision itself can never be lifted with a discovery intent (fail closed)
 const ie=I.readIntent(REFLECTIONS_EN,{directorId:LUNA,requestId:RID});
 assert.equal(I.decisionMismatch(ie,en),'intent_discovery_with_writes');
 assert.throws(()=>C.buildContract(en,{directorId:LUNA,provenance:owner('owner_message'),subject,intent:ie}),
  {message:'intent_discovery_with_writes'});
 // bug maintenance and real change requests stay what they were
 for(const [m,purpose] of [['TicketSwap is broken, can you check it?','maintenance'],['Fix the Archive tab','change'],
  ['Το TicketSwap δεν δουλεύει, μπορείς να το ελέγξεις;','maintenance'],['Run Data Health','diagnostics'],
  ['Investigate the Archive tab, read only','investigation'],['What do you think about the new festival page?','conversation'],
  // a discovery-like word next to a reported fault is maintenance, and a roadmap request that asks to build is a change
  ['The roadmap page is broken, can you check it?','maintenance'],['Build phase 1 of the roadmap for the archive','change']])
  assert.equal(I.readIntent(m,{directorId:LUNA,requestId:RID}).purpose,purpose,m);
 // no corpus message is misread as discovery
 for(const m of CORPUS)assert.notEqual(I.readIntent(m,{directorId:LUNA,requestId:RID}).purpose,'discovery',m);
});

test('narrowDecision: executed narrowing only ever narrows, and only for its own intent',()=>{
 const props=[null,{action:'converse',evidence:[]},{action:'investigate',evidence:[]},{action:'check',evidence:[]},
  {action:'change',evidence:[]},{action:'change',purpose:'discovery',evidence:[]},{action:'converse',evidence:['merge']}];
 let cases=0;
 for(const m of [...CORPUS,REFLECTIONS_EN,REFLECTIONS_EL])for(const [directorId,routed] of [[LUNA,false],[JOEY,true]]){
  const decision=ownerAuthority(m,{directorId,routed});
  const intent=I.readIntent(m,{directorId,requestId:RID});
  for(const p of props){
   const r=p?I.reconcile(intent,p):null;
   const n=I.narrowDecision(decision,intent,r);
   assert.ok(!n.writes||decision.writes,m);// never gains writes
   assert.ok(['conversation','read_only','maintenance','code_change'].indexOf(n.mode)<=
    ['conversation','read_only','maintenance','code_change'].indexOf(decision.mode)||n===decision,m);
   assert.deepEqual([...n.protectedPaths],[...decision.protectedPaths]);
   assert.equal(n.noMerge,decision.noMerge);assert.equal(n.basis,decision.basis);
   // the narrowed decision lifts to a valid contract with the same intent, and maps back to itself
   const c=C.buildContract(n,{directorId,provenance:owner(n.basis),subject,intent});
   assert.ok(C.sameContract(C.toV1(c),n),m);
   cases++;
  }
 }
 assert.ok(cases>300);
 // a proposal narrows a write request before any hand-off; a wider one changes nothing
 const fix=I.readIntent('Fix the Archive tab',{directorId:LUNA,requestId:RID});
 const fd=ownerAuthority('Fix the Archive tab',{directorId:LUNA});
 assert.deepEqual(plain(I.narrowDecision(fd,fix,I.reconcile(fix,{action:'converse',evidence:[]}))),
  {v:1,mode:'conversation',writes:false,basis:'owner_message',protectedPaths:[]});
 assert.equal(I.narrowDecision(fd,fix,I.reconcile(fix,{action:'change',evidence:[]})),fd);
 assert.equal(I.narrowDecision(fd,fix,I.reconcile(fix,{action:'converse',evidence:['nope']})),fd);// rejected
 // only for its own intent and decision
 assert.throws(()=>I.narrowDecision(fd,{...fix}),{message:'intent_not_issued'});
 const other=I.readIntent('Fix the Archive tab',{directorId:LUNA,requestId:RID2});
 assert.throws(()=>I.narrowDecision(fd,fix,I.reconcile(other,{action:'converse',evidence:[]})),{message:'reconciled_intent_mismatch'});
 assert.throws(()=>I.narrowDecision(ownerAuthority('Run Data Health',{directorId:LUNA}),fix),{message:'intent_decision_mismatch'});
 // a narrowed decision is accepted only together with the intent that produced it
 const narrowed=I.narrowDecision(fd,fix,I.reconcile(fix,{action:'investigate',evidence:[]}));
 assert.equal(I.decisionMismatch(fix,narrowed),null);
 assert.equal(I.decisionMismatch(I.readIntent('Fix the Archive tab',{directorId:LUNA,requestId:RID}),narrowed),'intent_decision_mismatch');
 assert.equal(I.decisionMismatch(fix,{...narrowed}),'intent_decision_mismatch');// a copy is not the narrowed decision
});

