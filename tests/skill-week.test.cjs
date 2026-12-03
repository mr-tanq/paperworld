'use strict';
// Skills Engine V1.1, PR 5: the week's skills line (Sunday summary + Town Hall table). No AI.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const app=require('../js/skill-week.js');
const load=()=>import('../supabase/functions/paperworld-watch/skill-week.mjs');
const owner='11111111-1111-4111-8111-111111111111',thread='22222222-2222-4222-8222-222222222222';
const block=src=>src.slice(src.indexOf('// ---- skillsWeekText:'),src.indexOf('// ---- end skillsWeekText ----'));
const CASES=[[],[{name:'Crow',runs:0}],
 [{name:'Crow',runs:1,succeeded:1,verified:1,notVerified:0,useful:1,needsWork:0,fallbacks:0,newVersions:[{skill:'songwriting',version:'1.1'}]}],
 [{name:'Crow',runs:5,succeeded:4,failed:1,verified:2,notVerified:1,useful:2,needsWork:1,fallbacks:2,newVersions:[]},{name:'Joey',runs:0}],
 [{name:'Crow',runs:3,succeeded:null,failed:'x',verified:-1}]];

test('the app and the Sunday summary use the SAME formatter (identical source and output)',async()=>{
 const a=block(fs.readFileSync('js/skill-week.js','utf8')),b=block(fs.readFileSync('supabase/functions/paperworld-watch/skill-week.mjs','utf8'));
 assert.ok(a.length>500);assert.equal(a,b,'skillsWeekText must be byte-identical in both files');
 const edge=await load();
 for(const c of CASES)assert.equal(app.skillsWeekText(c),edge.skillsWeekText(c),JSON.stringify(c));
});
test('real counts, plain Greek, nothing invented; an empty week says so',()=>{
 const t=app.skillsWeekText;
 assert.equal(t([]),'');
 assert.equal(t([{name:'Crow',runs:0}]),'Skills της εβδομάδας · Crow: καμία εκτέλεση.');
 assert.equal(t(CASES[2]),'Skills της εβδομάδας · Crow: 1 εκτέλεση (1 πέτυχε τεχνικά), 1 από 1 επαληθευμένα, αξιολογήσεις σου: 1 χρήσιμη, 0 θέλουν δουλειά, νέα έκδοση: songwriting 1.1.');
 assert.equal(t(CASES[3]),'Skills της εβδομάδας · Crow: 5 εκτελέσεις (4 πέτυχαν τεχνικά, 1 απέτυχε), 2 από 3 επαληθευμένα, αξιολογήσεις σου: 2 χρήσιμες, 1 θέλει δουλειά, 2 legacy fallbacks · Joey: καμία εκτέλεση.');
 assert.equal(t(CASES[4]),'Skills της εβδομάδας · Crow: 3 εκτελέσεις (0 πέτυχαν τεχνικά).','bad numbers are not invented');
 for(const c of CASES)assert.doesNotMatch(t(c),/%|βαθμ|score|XP|επίπεδ/i);
});
test('Sunday aggregation from ledger facts: this week only, new versions by first use, each run once',async()=>{
 const {skillsWeek,SKILL_DIRECTORS}=await load();
 const S=(n,v)=>({name:n,version:v});
 const rows=[
  {director_id:'studio-director',started_at:'2026-11-28T10:00:00Z',effective_status:'succeeded',verified_result:'verified',latest_verdict:'useful',fallbacks:[],skills:[S('songwriting','1.1'),S('suno-prompting','1.0')]},
  {director_id:'studio-director',started_at:'2026-11-27T10:00:00Z',effective_status:'failed',verified_result:null,latest_verdict:'needs_work',fallbacks:[{name:'songwriting'}],skills:[S('songwriting','1.1'),S('suno-prompting','1.0')]},
  {director_id:'studio-director',started_at:'2026-11-10T10:00:00Z',effective_status:'succeeded',verified_result:null,latest_verdict:null,fallbacks:[],skills:[S('songwriting','1.0'),S('suno-prompting','1.0')]},
  {director_id:'wellbeing-director',started_at:'2026-11-28T10:00:00Z',effective_status:'succeeded',skills:[S('x','1.0')]}];
 const text=skillsWeek(rows,'2026-11-22T00:00:00Z');
 assert.equal(text,'Skills της εβδομάδας · Crow: 2 εκτελέσεις (1 πέτυχε τεχνικά, 1 απέτυχε), 1 από 1 επαληθευμένα, αξιολογήσεις σου: 1 χρήσιμη, 1 θέλει δουλειά, 1 legacy fallback, νέα έκδοση: songwriting 1.1.',
  'suno-prompting 1.0 was already used before the week, songwriting 1.1 is new; two skills in a run never double the run');
 assert.doesNotMatch(text,/wellbeing|Dave|x 1\.0/,'private Directors never appear');
 assert.equal(skillsWeek(rows.slice(2),'2026-11-22T00:00:00Z'),'Skills της εβδομάδας · Crow: καμία εκτέλεση.');
 // The Directors with ACTIVE skills are exactly the registry's (today: Crow; Luna's are gated, OFF by default,
 // and record no ledger runs).
 const {REGISTRY,skillsActive}=require('../server/skills/skill-registry.cjs');
 const withSkills=REGISTRY.directors().filter(id=>Object.keys(REGISTRY.director(id).surfaces).length&&skillsActive(id,{}));
 assert.deepEqual(Object.keys(SKILL_DIRECTORS),withSkills);
 assert.equal(SKILL_DIRECTORS['studio-director'],require('../js/agent-profiles.js').get?.('studio-director')?.name||'Crow');
});
test('the Sunday meeting adds the skills line from the ledger view (no note column), and still posts if the ledger fails',async()=>{
 const {createWatcher}=await import('../supabase/functions/paperworld-watch/index.mjs');
 const make=(ledger)=>{const posts=[],reads=[];const fetcher=async(url,o={})=>{const json=b=>({ok:true,status:200,json:async()=>b});
   if(url.includes('api.github.com'))return json(url.endsWith('/user')?{login:'x'}:{workflow_runs:[]});
   if(url.includes('_links_v1'))return json([{updated_at:'x'}]);
   if(url.includes('controller_v5'))return json([{engine:'v1',dispatch_enabled:true,initiatives_paused:false}]);
   if(url.includes('paperworld_skill_run_facts_v1')){reads.push(url);return ledger}
   if(url.includes('paperworld_agent_messages')){posts.push(JSON.parse(o.body));return {ok:true,status:201,json:async()=>null}}
   if(url.includes('status=in.'))return json([]);
   if(url.includes('created_at=gte')&&url.includes('owner_id=eq.'))return json([]);
   if(url.includes('order=created_at.desc'))return json([{owner_id:owner,thread_id:thread,policy:{}}]);
   return json([]);};
  return {posts,reads,w:createWatcher({environment:k=>({SUPABASE_SERVICE_ROLE_KEY:'x'.repeat(40),GITHUB_COPILOT_USER_TOKEN:'t'.repeat(30)})[k],fetcher,clock:()=>Date.parse('2026-11-29T06:47:00Z')})};};
 let s=make({ok:true,status:200,json:async()=>[{director_id:'studio-director',started_at:'2026-11-28T10:00:00Z',effective_status:'succeeded',
  verified_result:'verified',latest_verdict:'useful',fallbacks:[],skills:[{name:'songwriting',version:'1.1'}]}]});
 assert.equal((await s.w.runOnce()).health.weekly.state,'posted');
 const text=t=>JSON.parse(t.content.slice('@paperworld-matt:v1:'.length)).text;
 const weekly=s.posts.find(p=>p.content.includes('Εβδομαδιαία'));
 assert.match(text(weekly),/Skills της εβδομάδας · Crow: 1 εκτέλεση \(1 πέτυχε τεχνικά\)/);
 assert.equal(s.reads.length,1);
 assert.match(s.reads[0],/select=director_id,started_at,effective_status,verified_result,latest_verdict,fallbacks,skills&owner_id=eq\.11111111-1111-4111-8111-111111111111&director_id=in\.\(studio-director\)/);
 assert.doesNotMatch(s.reads[0],/note|content|prompt/,'never reads note text');
 s=make({ok:false,status:500,json:async()=>({})});
 assert.equal((await s.w.runOnce()).health.weekly.state,'posted','the meeting still happens without the ledger');
 assert.doesNotMatch(text(s.posts.find(p=>p.content.includes('Εβδομαδιαία'))),/Skills/);
});
test('Town Hall table: read-only line from the Passport API, private Directors never asked, no AI',async()=>{
 const asked=[];
 const P=(id,w)=>{asked.push(id+':'+w);if(id!=='studio-director')return {enabled:false};
  return w==='7d'?{enabled:true,director:{runs:2,technical:{succeeded:2,failed:0},verified:{verified:0,notVerified:0},feedback:{useful:1,needsWork:0},fallbacks:0}}:
   {enabled:true,skills:[{name:'songwriting',versions:[{version:'1.1',firstUsed:'2026-11-28T10:00:00Z'},{version:'1.0',firstUsed:'2026-11-01T10:00:00Z'}]}]}};
 const text=await app.load({skillPassport:async(id,w)=>P(id,w)},{now:Date.parse('2026-11-29T12:00:00Z')});
 assert.equal(text,'Skills της εβδομάδας · Crow: 2 εκτελέσεις (2 πέτυχαν τεχνικά), αξιολογήσεις σου: 1 χρήσιμη, 0 θέλουν δουλειά, νέα έκδοση: songwriting 1.1.');
 assert.ok(!asked.some(a=>/wellbeing|markets/.test(a)),'Dave and Mike are never asked');
 assert.deepEqual(asked.filter(a=>a.endsWith(':all')),['studio-director:all'],'all-time only for Directors with skills');
 assert.equal(await app.load({}),'');
 const src=fs.readFileSync('js/skill-week.js','utf8');
 assert.doesNotMatch(src.replace(/\/\*[\s\S]*?\*\//g,''),/fetch\(|askDirector|delegate|skillRunFeedback|\bnote\b/i,'code only (comments stripped)');
 const th=fs.readFileSync('js/town-hall-interior.js','utf8');
 assert.match(th,/skillsEl\.textContent=skillsText;skillsEl\.hidden=!skillsText;/);
 assert.match(fs.readFileSync('js/app.js','utf8'),/skills:\(\)=>window\.PaperworldSkillWeek\?\.load\?\.\(window\.PaperworldCloudUI\)\|\|''/);
});
