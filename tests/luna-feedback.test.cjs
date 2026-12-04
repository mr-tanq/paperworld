'use strict';
// Luna Stage 3 (L17) review fixes: optional feedback on Luna's real results, objective vs subjective coverage,
// daily-idea brief fingerprints. Offline, synthetic; no AI, no network.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const FB=require('../js/skill-feedback.js');
const LE=require('../server/luna/luna-evidence.cjs');
const {ideaBrief}=require('../server/luna/luna-outcomes.cjs');
const {briefFingerprint}=require('../server/skills/outcome-ledger.cjs');
const RUN='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',LUNA='listening-director';

test('Luna feedback payload: her reasons (the database list), never a note; Crow unchanged',()=>{
 assert.deepEqual(FB.payload({runId:RUN,verdict:'needs_work',reasons:['wrong_scope','weak_lyrics','wrong_scope'],director:LUNA}),
  {runId:RUN,verdict:'needs_work',reasons:['wrong_scope'],note:null});
 assert.equal(FB.payload({runId:RUN,verdict:'needs_work',reasons:['wrong_scope'],note:'x',director:LUNA}),null,'no free text for Luna');
 assert.deepEqual(FB.payload({runId:RUN,verdict:'useful',reasons:['wrong_scope'],director:LUNA}).reasons,[],'useful carries no reasons');
 // Crow: exactly as before
 assert.deepEqual(FB.payload({runId:RUN,verdict:'needs_work',reasons:['weak_lyrics','wrong_scope'],note:' x '}),{runId:RUN,verdict:'needs_work',reasons:['weak_lyrics'],note:'x'});
 const v9=fs.readFileSync('sql/paperworld_skill_ledger_v9.sql','utf8');
 const luna=v9.match(/luna text\[\]:=array\[([^\]]+)\]/)[1].replace(/\s/g,'');
 assert.equal(luna,FB.LUNA_REASONS.map(([k])=>"'"+k+"'").join(','),'same list, same order as the database');
 assert.deepEqual(Object.keys(FB.LUNA_SUBJECT),['reply','idea','task_spec','investigation_review']);
 assert.match(FB.LUNA_SUBJECT.task_spec,/όχι η δουλειά του Developer/);
 // only Luna's owner-facing turns become a control; the scope step and Matt's report never do
 for(const t of ['investigation_scope','report'])assert.equal(FB.lunaRun({run_id:RUN,turn_kind:t}),null,t);
 assert.deepEqual(FB.lunaRun({run_id:RUN,turn_kind:'idea',owner_satisfaction:'not_given',owner_reasons:null}),
  {run_id:RUN,latest_verdict:null,latest_reasons:[],feedback_changes:0,turn_kind:'idea'});
});

test('cloud lookup: Luna\'s OWN linked results only (never Matt\'s summary), owner token, no table writes',()=>{
 const c=fs.readFileSync('js/cloud.js','utf8');
 const read=c.slice(c.indexOf('async function lunaRunsForResults'),c.indexOf('// Owner feedback on one result'));
 assert.match(read,/paperworld_luna_outcomes_v1\?select=run_id,turn_kind,result_message_id,result_ref_kind,result_ref_id,owner_satisfaction,owner_reasons/);
 for(const f of ['director_id=eq.listening-director','result_author=eq.director','result_link_status=eq.linked','technical_status=in.(succeeded,failed)'])
  assert.ok(read.includes(f),f);
 assert.match(c,/const LUNA_TURNS=\['reply','idea','task_spec','investigation_review'\]/);
 assert.match(read,/\.slice\(0,50\)/);
 assert.doesNotMatch(read,/method:'(POST|PATCH|DELETE)'/);
 assert.match(fs.readFileSync('js/cloud-ui.js','utf8'),/lunaRunsForResults:q=>client\.lunaRunsForResults\(q\)/);
 // where the controls appear: Luna chat (existing hydrate), ideas, tasks and investigations (data-luna-ref)
 const ws=fs.readFileSync('js/workspace.js','utf8');
 assert.match(ws,/if\(p\.directorId==='listening-director'&&[^\n]*card\.dataset\.lunaRef='proposal:'\+p\.id;/);
 assert.match(ws,/if\(item\.project==='workshop'&&\/\^\(mission\|job\):[^\n]*card\.dataset\.lunaRef=item\.key;/);
 assert.match(ws,/void window\.PaperworldSkillFeedback\?\.hydrateLunaResults\?\.\(body,cloud\(\)\);/);
 const fb=fs.readFileSync('js/skill-feedback.js','utf8');
 assert.doesNotMatch(fb,/fetch\(|localStorage|setInterval|Notification|alert\(/,'quiet: no prompts, no reminders, nothing stored');
 // the database refuses Luna's reasons on Matt's summary of her report
 const v10=fs.readFileSync('sql/paperworld_skill_ledger_v10.sql','utf8');
 assert.match(v10,/if a='matt' and cardinality\(new\.reasons\)>0 then raise exception 'skill_feedback_summary_reasons'/);
});

test('objective verified outcomes and subjective ratings are separate columns; thresholds unchanged',()=>{
 const row=(o={})=>({run_id:'r'+Math.random(),director_id:LUNA,surface:'task-planning',turn_kind:'task_spec',result_author:'director',
  skills:[{name:'developer-task-planning',version:'1.0',contentSha256:'a'.repeat(64),source:'luna'}],verified_correctness:'not_checked',
  validator_no_violation_found:4,...o});
 const x=LE.adapt([row(),row({verified_correctness:'verified'}),row({verified_correctness:'not_verified',owner_verdict:'needs_work',feedback_source:'owner',owner_reasons:['unclear_task']}),
  row({owner_verdict:'useful',feedback_source:'owner'})]);
 assert.deepEqual(x.side.coverage['developer-task-planning'],{eligible:4,objective:{checked:2,verified:1,notVerified:1},subjective:{rated:2}});
 // validator verdicts are never objective outcomes: four no_violation_found each, still only 2 checked
 const c=LE.collection([],['developer-task-planning'],x.side.coverage)[0];
 assert.equal(c.coverage.objective.checked,2);assert.equal(c.coverage.basis.thresholdsUse,'explicit_owner_ratings');
 // an objective 'verified' is never a rating: latest_verdict stays null
 assert.equal(x.rows[1].latest_verdict,null);
 const T=require('../server/skills/signal-analyzer.cjs').THRESHOLDS;
 assert.deepEqual([T.minIndependentRequests,T.minRated,T.minRatedShare,T.minWeeks,T.minPatternRequests,T.minPatternShare,T.minPatternBriefs,T.minActiveDays,T.cooldownDays],
  [20,10,0.5,2,4,0.3,3,7,28]);
});

test('daily-idea brief fingerprints: genuinely distinct briefs (the memory it answers), never the date',()=>{
 const salt='s'.repeat(40);
 const fp=b=>briefFingerprint({brief:b,directorId:LUNA,salt});
 const notes='- Concerts: the list tab\n- Friends: shared plans';
 assert.equal(fp(ideaBrief(notes)),fp(ideaBrief('- Friends:  shared plans\n- concerts: the list tab')),'same memory on another day: the same brief');
 assert.notEqual(fp(ideaBrief(notes)),fp(ideaBrief(notes+'\n- Tickets: sale dates')),'different memory: a distinct brief');
 assert.equal(ideaBrief(''),null,'no memory: no fingerprint (never a date)');
 const src=fs.readFileSync('server/initiative-proposals.cjs','utf8');
 assert.match(src,/brief:ideaBrief\(notes\),luna:lunaSkills\('idea',\{task:'improve'\}\)/);
 assert.doesNotMatch(src,/brief:'daily-idea:'\+week/);
});
