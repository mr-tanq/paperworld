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

test('natural feedback is classified by code; the text is never stored; mixed or unclear is none',()=>{
 const cases={'Τέλειο, ευχαριστώ!':'approve','Perfect, thanks':'approve','Λάθος, δεν είναι αυτό':'reject',
  'Actually it should be the Tonight tab':'correct','From now on keep it shorter':'prefer','ok':'none','':'none',
  'Great, but actually it should be shorter':'none'};
 for(const [t,k] of Object.entries(cases))assert.equal(C.classifyFeedback(t),k,t);
 const f=C.feedbackSignal({directorId:'listening-director',outcomeAt:AT,at:AT,text:'Perfect, thanks — private detail'});
 assert.equal(f.kind,'approve');
 assert.ok(!JSON.stringify(f).includes('private detail'));
 assert.match(f.sha256,/^[0-9a-f]{64}$/);
});

test('exception-based reporting: only failures, denials and negative feedback reach the owner',()=>{
 const base={directorId:'listening-director',surface:'chat',at:AT};
 assert.deepEqual(C.shouldReport({outcome:C.outcomeRecord({...base,outcome:'answered'})}),[]);
 assert.deepEqual(C.shouldReport({outcome:C.outcomeRecord({...base,outcome:'failed'})}),['turn_failed']);
 const denied={version:'luna-skills/v1',status:'denied',selected:[]};
 assert.deepEqual(C.shouldReport({outcome:C.outcomeRecord({...base,outcome:'answered',skills:denied})}),['skill_denied']);
 const fb=C.feedbackSignal({directorId:'listening-director',outcomeAt:AT,at:AT,text:'Λάθος'});
 assert.deepEqual(C.shouldReport({feedback:fb}),['negative_feedback']);
 assert.equal(C.exceptionReport({directorId:'listening-director',kind:'turn_failed',at:AT,refs:[H]}).kind,'turn_failed');
 assert.throws(()=>C.exceptionReport({directorId:'listening-director',kind:'deploy',at:AT}),{code:'report_kind'});
 assert.throws(()=>C.exceptionReport({directorId:'listening-director',kind:'turn_failed',at:AT,refs:['free text!']}),{code:'report_refs'});
});

test('contracts are not wired in: no server module requires them; no network, clock, storage or model in the module',()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','server','autonomy','contracts.cjs'),'utf8');
 assert.doesNotMatch(src,/require\(['"](?!node:crypto)[^'"]+['"]\)/);
 assert.doesNotMatch(src,/fetch\(|Date\.now|new Date|setTimeout|setInterval|supabase|process\.env/);
 const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)):[path.join(d,e.name)]);
 for(const f of walk(path.join(__dirname,'..','server')).filter(f=>f.endsWith('.cjs')&&!f.endsWith('contracts.cjs')))
  assert.doesNotMatch(fs.readFileSync(f,'utf8'),/autonomy\/contracts/,f);
});
