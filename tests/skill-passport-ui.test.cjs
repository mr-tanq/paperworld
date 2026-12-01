'use strict';
// Skills Engine V1.1, PR 3: Skill Passport screen (pure view model + wiring; offline).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {toView,share,WINDOWS}=require('../js/skill-passport.js');
const rules={noScores:true,unknownIsNull:true};
const P=(o={})=>({directorId:'studio-director',window:'7d',enabled:true,rules,layers:[{layer:'owner:crow',lines:26}],
 director:{runs:4,technical:{succeeded:3},verified:{verified:1,notVerified:1,notChecked:2},feedback:{useful:2,needsWork:1},fallbacks:1,
  usage:{modelCalls:4,runsWithUnknownCalls:1,nanoAiu:2000,status:'partial'}},
 skills:[{name:'suno-prompting',description:'d',currentVersion:'1.0',currentSha256:'b4258638c9ea',surfaces:['chat','thursday-song'],loaded:true,runs:2,
  technical:{succeeded:2},verified:{verified:0,notVerified:0,notChecked:2},feedback:{useful:1,needsWork:0},
  sharedRunUsage:{modelCalls:null,runsWithUnknownCalls:2,nanoAiu:null,status:'unavailable',shared:true,runsSharedWithOtherSkills:2},
  versions:[{version:'1.0',contentSha256:'596dda73aa',runs:2,firstUsed:'2026-11-29T10:00:00Z',lastUsed:'2026-11-29T11:00:00Z',source:['legacy-fallback','skill']}]}],...o});
const row=(rows,label)=>rows.find(r=>r.label===label)?.value;

test('unknown is "—", never 0; a share only with its counts and only from 3 runs',()=>{
 assert.equal(share(3,4),'3 από 4 (75%)');assert.equal(share(1,2),'1 από 2');assert.equal(share(null,5),'—');assert.equal(share(0,0),'—');
 const v=toView(P());
 const s=v.skills[0];
 assert.equal(row(s.rows,'Κλήσεις μοντέλου (κοινές του run)'),'—');assert.equal(row(s.rows,'AI credits (κοινά του run)'),'—');
 assert.equal(row(s.rows,'Επαληθευμένα αποτελέσματα'),'2 χωρίς έλεγχο','unchecked is not a failure');
 assert.equal(row(v.director,'Κλήσεις στο μοντέλο'),'4 (+1 άγνωστα)');
 assert.match(row(v.director,'AI credits'),/nano-AIU \(μερικό\)$/);
 assert.equal(row(v.director,'Επαληθευμένα αποτελέσματα'),'1 από 2 · 2 χωρίς έλεγχο');
});
test('per-skill usage is labelled as the run\'s shared usage; feedback as the run\'s, never a skill score',()=>{
 const s=toView(P()).skills[0];
 const labels=s.rows.map(r=>r.label);
 assert.ok(labels.includes('Κλήσεις μοντέλου (κοινές του run)')&&labels.includes('AI credits (κοινά του run)'));
 assert.equal(s.rows.find(r=>r.label==='Κλήσεις μοντέλου (κοινές του run)').hint,'μοιράζονται με άλλη skill σε 2 runs');
 for(const l of ['Χρήσιμο','Θέλει δουλειά'])assert.equal(s.rows.find(r=>r.label===l).hint,'αφορά όλη την απάντηση, όχι μόνο αυτή τη skill');
 const text=JSON.stringify(toView(P()));
 assert.doesNotMatch(text,/βαθμ|score|XP|επίπεδο|level|πόντ/i,'no invented scores');
});
test('versions, fallback marker, layers; no skills; bad answers',()=>{
 const v=toView(P());
 assert.deepEqual(v.skills[0].versions.map(x=>[x.label,x.runs,x.fallback]),[['v1.0 · 596dda73','2',true]]);
 assert.equal(v.skills[0].sha,'b4258638');assert.equal(v.skills[0].title,'Suno Prompting');
 assert.equal(v.skills[0].surfaces,'συνομιλία · τραγούδι Πέμπτης');
 assert.deepEqual(v.layers,[{label:'Προτιμήσεις σου',lines:'26'}]);
 assert.deepEqual(toView({enabled:false}),{state:'no_skills'});assert.deepEqual(toView(null),{state:'error'});
 assert.deepEqual(WINDOWS.map(w=>w[0]),['7d','30d','all']);
});
test('wiring: read-only page for every Director, from Settings and each project; same signed-in session; no feedback buttons yet',()=>{
 const cloud=fs.readFileSync('js/cloud.js','utf8');
 const fn=cloud.slice(cloud.indexOf('async function skillPassport('),cloud.indexOf('// Matt Routine Loop: owner-authorized'));
 assert.match(fn,/Authorization:'Bearer '\+session\.access_token/);assert.match(fn,/\/skills\/passport/);
 assert.match(fn,/data\.rules\?\.noScores!==true\|\|data\.rules\?\.unknownIsNull!==true/,'refuses an answer without the rules');
 assert.match(fs.readFileSync('js/cloud-ui.js','utf8'),/skillPassport:\(id,window\)=>client\.skillPassport\(id,window\)/);
 const ws=fs.readFileSync('js/workspace.js','utf8');
 assert.match(ws,/section\('Skills',null,\[settingRow\('Skill Passport'/);
 assert.match(ws,/\.\.\.\(p\.owner==='matt'\?\[\]:\[button\('Skills','pw-btn-secondary',\(\)=>openPassport\(p\.owner\)\)\]\)/);
 assert.match(ws,/directors:MEMBERS\.filter\(\(\[id\]\)=>id!=='matt'\)/,'generic: every Director');
 const ui=fs.readFileSync('js/skill-passport.js','utf8');
 assert.doesNotMatch(ui,/skill_run_feedback|fetch\(|localStorage|method:/,'the screen only renders what the API gives; no writes');
 const html=fs.readFileSync('index.html','utf8');
 assert.ok(html.indexOf('js/skill-passport.js')<html.indexOf('js/workspace.js'),'loaded before the workspace');
 assert.match(html,/workspace\.css\?v=[^"]*passport(-[a-z0-9]+)*"/);
});
