'use strict';
// Luna Intelligence Stage 1 — autonomy INTERFACES only (outcome, feedback, exception reports). Offline, no AI.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const C=require('../server/autonomy/contracts.cjs');
const {createLunaSkills}=require('../server/luna/luna-skills.cjs');
const H='a'.repeat(64),AT='2026-12-03T10:00:00Z';

test('outcome record keeps hashes and names only, from the real Luna Skills manifest',()=>{
 const luna=createLunaSkills({env:{PAPERWORLD_LUNA_SKILLS:'on'},warn:()=>{}})('idea',{task:'improve'});
 const r=C.outcomeRecord({directorId:'listening-director',surface:'idea',outcome:'answered',at:AT,
  context:{sha256:H,layers:['identity','skills']},skills:luna.manifest});
 assert.equal(r.version,'outcome/v1');
 assert.deepEqual(r.skills.selected.map(s=>s.name),['product-improvement']);
 assert.ok(!JSON.stringify(r).includes(luna.text.slice(1,40)),'no skill text');
 assert.ok(Object.isFrozen(r)&&Object.isFrozen(r.skills.selected[0]));
});

test('outcome record fails closed on anything unexpected',()=>{
 const ok={directorId:'listening-director',surface:'chat',outcome:'answered',at:AT};
 for(const [patch,code] of [[{directorId:'Bad Id'},'outcome_director'],[{outcome:'deployed'},'outcome_kind'],
  [{at:'yesterday'},'outcome_time'],[{context:{sha256:'x',layers:[]}},'outcome_context_hash'],
  [{context:{sha256:H,layers:[],text:'prompt'}},'outcome_context:text'],[{skills:{version:'other'}},'outcome_skills_version']])
  assert.throws(()=>C.outcomeRecord({...ok,...patch}),{code});
});

test('natural feedback is tentative; politeness, mixed and unclear text are not approval',()=>{
 const cases={'Τέλειο, ευχαριστώ!':'none','Perfect, thanks':'none','Thanks':'none','Great':'none','Ωραίο':'none',
  'I approve this result':'approve','Εγκρίνω το αποτέλεσμα':'approve','Λάθος':'reject','Not what I asked for':'reject',
  'Actually it should be the Tonight tab':'correct','From now on keep it shorter':'prefer','ok':'none','':'none',
  'Great, but actually it should be shorter':'none','I do not approve this result':'none',
  'Maybe I approve this result':'none','He said "I approve this result"':'none','«Λάθος»':'none',
  'I approve this result, but it is wrong':'none','Please never do that, but thanks':'none'};
 for(const [text,kind] of Object.entries(cases))assert.equal(C.classifyFeedback(text),kind,text);
 const f=C.feedbackSignal({directorId:'listening-director',outcomeAt:AT,at:AT,text:'Next time omit PRIVATE_DETAIL'});
 assert.equal(f.kind,'prefer');assert.equal(f.tentative,true);
 assert.deepEqual(Object.keys(f).sort(),['at','directorId','kind','outcomeAt','tentative','version']);
 assert.ok(!JSON.stringify(f).includes('PRIVATE_DETAIL'));
 assert.deepEqual(C.shouldReport({feedback:f}),[]);
});

test('exception-based reporting: failures and denials, never tentative feedback alone',()=>{
 const base={directorId:'listening-director',surface:'chat',at:AT};
 assert.deepEqual(C.shouldReport({outcome:C.outcomeRecord({...base,outcome:'answered'})}),[]);
 assert.deepEqual(C.shouldReport({outcome:C.outcomeRecord({...base,outcome:'failed'})}),['turn_failed']);
 const denied={version:'luna-skills/v1',status:'denied',selected:[]};
 assert.deepEqual(C.shouldReport({outcome:C.outcomeRecord({...base,outcome:'answered',skills:denied})}),['skill_denied']);
 const fb=C.feedbackSignal({directorId:'listening-director',outcomeAt:AT,at:AT,text:'Λάθος'});
 assert.equal(fb.tentative,true);
 assert.deepEqual(C.shouldReport({feedback:fb}),[]);
 assert.equal(C.exceptionReport({directorId:'listening-director',kind:'turn_failed',at:AT,refs:[H]}).kind,'turn_failed');
 assert.throws(()=>C.exceptionReport({directorId:'listening-director',kind:'deploy',at:AT}),{code:'report_kind'});
 assert.throws(()=>C.exceptionReport({directorId:'listening-director',kind:'turn_failed',at:AT,refs:['free text!']}),{code:'report_refs'});
});

test('contracts are used only by the Stage 2 Luna recorder; no network, clock, storage or model in the module',()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','server','autonomy','contracts.cjs'),'utf8');
 assert.doesNotMatch(src,/require\(['"](?!node:crypto)[^'"]+['"]\)/);
 assert.doesNotMatch(src,/fetch\(|Date\.now|new Date|setTimeout|setInterval|supabase|process\.env/);
 const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)):[path.join(d,e.name)]);
 for(const f of walk(path.join(__dirname,'..','server')).filter(f=>f.endsWith('.cjs')&&!f.endsWith('contracts.cjs')))
  if(!f.endsWith(path.join('luna','luna-outcomes.cjs')))assert.doesNotMatch(fs.readFileSync(f,'utf8'),/autonomy\/contracts/,f);
});
