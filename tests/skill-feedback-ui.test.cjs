'use strict';
// Skills Engine V1.1, PR 4: owner feedback controls (offline; no AI).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {payload,REASONS,VERDICTS,NOTE_MAX}=require('../js/skill-feedback.js');
const RUN='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
test('payload mirrors the database checks: verdict, fixed reasons, private note <= 280',()=>{
 assert.deepEqual(payload({runId:RUN,verdict:'useful'}),{runId:RUN,verdict:'useful',reasons:[],note:null});
 assert.deepEqual(payload({runId:RUN,verdict:'needs_work',reasons:['weak_lyrics','made_up','weak_lyrics'],note:'  σκοτεινότερο  '}),
  {runId:RUN,verdict:'needs_work',reasons:['weak_lyrics'],note:'σκοτεινότερο'});
 assert.equal(payload({runId:RUN,verdict:'meh'}),null);assert.equal(payload({runId:'x',verdict:'useful'}),null);
 assert.equal(payload({runId:RUN,verdict:'useful',note:'x'.repeat(NOTE_MAX+1)}),null);
 assert.deepEqual(REASONS.map(r=>r[0]),['ignored_brief','wrong_style','weak_lyrics','incomplete_package','too_long','other']);
 const sql=fs.readFileSync('sql/paperworld_skill_ledger_v3.sql','utf8');
 for(const [k] of REASONS)assert.ok(sql.includes("'"+k+"'"),'same list as the database: '+k);
 assert.deepEqual(VERDICTS.map(v=>v[0]),['useful','needs_work']);
});
test('cloud: only linked, finished runs of the owner; RPC write only; no note read back',()=>{
 const c=fs.readFileSync('js/cloud.js','utf8');
 const read=c.slice(c.indexOf('async function skillRunsForMessages'),c.indexOf('async function skillRunFeedback'));
 assert.match(read,/paperworld_skill_run_facts_v1\?select=run_id,result_message_id,latest_verdict,latest_reasons,feedback_changes/);
 assert.match(read,/result_link_status=eq\.linked&effective_status=in\.\(succeeded,failed\)/);
 assert.match(read,/\.slice\(0,50\)/);
 const write=c.slice(c.indexOf('async function skillRunFeedback'),c.indexOf('// Matt Routine Loop: owner-authorized'));
 assert.match(write,/\/rest\/v1\/rpc\/paperworld_skill_run_feedback/);
 assert.match(write,/if\(r\?\.state!==verdict\)throw/);
 assert.doesNotMatch(c,/paperworld_skill_run_feedback_v1|paperworld_skill_runs_v1\?/,'no direct table access from the app');
 const ui=fs.readFileSync('js/cloud-ui.js','utf8');
 assert.match(ui,/skillRunsForMessages:ids=>client\.skillRunsForMessages\(ids\)/);assert.match(ui,/skillRunFeedback:p=>client\.skillRunFeedback\(p\)/);
});
test('chat wiring: generic (any stored agent message with a linked run), human messages never',()=>{
 const w=fs.readFileSync('js/world-dialogue.js','utf8');
 assert.match(w,/if\(role!=='human'&&\/\^\[a-f0-9\]\{8\}[^\n]*message\?\.id[^\n]*\)item\.dataset\.messageId=message\.id;/);
 assert.match(w,/void window\.PaperworldSkillFeedback\?\.hydrate\?\.\(messages,cloud\(\)\);/);
 assert.match(w,/bubble\('agent',reply\.content,reply\.time,\{id:reply\.id\}\)/);
 assert.doesNotMatch(w,/studio-director[^\n]*SkillFeedback|SkillFeedback[^\n]*studio-director/,'no Crow-only code: the ledger decides');
 const fb=fs.readFileSync('js/skill-feedback.js','utf8');
 assert.doesNotMatch(fb,/fetch\(|localStorage|askDirector|delegateMatt|proposeDirector|Memory\(/,'records only; never asks a model, never touches memory');
 const html=fs.readFileSync('index.html','utf8');
 assert.ok(html.indexOf('js/skill-feedback.js')<html.indexOf('js/world-dialogue.js'));
});
test('hotfix: Passport declares its cloud client; feedback keeps drafts and never duplicates; a real browser test guards both',()=>{
 const ws=fs.readFileSync('js/workspace.js','utf8');
 const fn=ws.slice(ws.indexOf('function renderPassport(){'),ws.indexOf('// ---------- Memory (native page'));
 assert.match(fn,/^function renderPassport\(\)\{\n const ui=cloud\(\);/,'ui is declared in renderPassport');
 const fb=fs.readFileSync('js/skill-feedback.js','utf8');
 assert.match(fb,/const DRAFTS=new Map\(\);/);
 assert.match(fb,/if\(!run\|\|!n\.isConnected\|\|n\.querySelector\('\.pw-fb'\)\)continue;/,'re-checked after the wait');
 assert.doesNotMatch(fb,/localStorage|sessionStorage/,'drafts stay in memory only');
 const wf=fs.readFileSync('.github/workflows/private-agent-chat-tests.yml','utf8');
 assert.match(wf,/run: node tests\/browser\/skills-v11\.browser\.cjs/);
 assert.ok(fs.existsSync('tests/browser/skills-v11.browser.cjs'));
});
test('the CI workflow has no duplicate keys and keeps all three jobs (a duplicate made GitHub reject it once)',()=>{
 const lines=fs.readFileSync('.github/workflows/private-agent-chat-tests.yml','utf8').split('\n');
 const jobs=lines.filter(l=>/^  [a-z0-9-]+:\s*$/.test(l)).map(l=>l.trim().slice(0,-1));
 const start=lines.indexOf('jobs:');
 const jobKeys=lines.slice(start+1).filter(l=>/^  [a-z0-9-]+:\s*$/.test(l)).map(l=>l.trim().slice(0,-1));
 assert.deepEqual(jobKeys,['private-chat-tests','skills-v11-browser','director-memory-postgres-rls']);
 // Within each job, its direct keys (4-space indent) appear once.
 let cur=null;const seen=new Map();
 for(const l of lines.slice(start+1)){const j=l.match(/^  ([a-z0-9-]+):\s*$/);if(j){cur=j[1];seen.set(cur,new Set());continue}
  const k=l.match(/^    ([a-z-]+):/);if(cur&&k){assert.ok(!seen.get(cur).has(k[1]),cur+' has "'+k[1]+'" twice');seen.get(cur).add(k[1])}}
 assert.ok(jobs.length>=3);
});
