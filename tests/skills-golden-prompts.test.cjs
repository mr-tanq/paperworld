'use strict';
// Skills Engine V1, step 1: today's prompts, frozen as hashes (behavioral
// baseline). Later steps (Skills loader, router, project knowledge) must keep
// every case byte-identical until an owner-approved change says otherwise.
// Privacy: synthetic inputs only; the fixture holds hashes + lengths, and a
// failure prints case ids and hashes, never prompt text.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {captureAll,fingerprint,crowSourceLines,sha256,SYN}=require('./golden/prompt-capture.cjs');
const {runBaselineChecks}=require('./golden/baseline-check.cjs');
const FIXTURE=JSON.parse(fs.readFileSync('tests/fixtures/skills-golden-prompts.json','utf8'));
let captured;
const all=async()=>captured||(captured=await captureAll());

test('every Director prompt path is byte-identical to the frozen baseline (hash + length)',async()=>{
 const now=fingerprint(await all());
 assert.deepEqual(Object.keys(now),Object.keys(FIXTURE.cases),'same set of cases');
 const changed=Object.keys(now).filter(k=>now[k].sha256!==FIXTURE.cases[k].sha256||now[k].length!==FIXTURE.cases[k].length);
 assert.deepEqual(changed,[],'changed cases (run `node scripts/skills-golden.cjs --show <case>` locally to inspect)');
});
test('the baseline covers Crow on every path and every other Director at least once',()=>{
 const ids=Object.keys(FIXTURE.cases);
 for(const id of ['direct/studio/general','direct/studio/song','direct/studio/reference','direct/studio/greek',
  'matt/studio/turn0','matt/studio/turn1','matt/studio/turn2','idea/studio','idea/studio/past','song/thursday'])assert.ok(ids.includes(id),id);
 for(const p of ['workshop','pokemon','wellbeing','shop','markets'])assert.ok(ids.includes('direct/'+p+'/general'),p);
});
test('capture is deterministic (same inputs, same bytes)',async()=>{
 const a=fingerprint(await all()),b=fingerprint(await captureAll());
 assert.deepEqual(a,b);
});
test('synthetic inputs really reach the Crow prompts (memory, history, notes), so the baseline tests their placement',async()=>{
 const p=await all();
 for(const id of ['direct/studio/general','matt/studio/turn1'])assert.ok(p[id].includes(SYN.memory),id+' memory');
 assert.ok(p['direct/studio/general'].includes('synthetic earlier message'),'history');
 assert.ok(p['song/thursday'].includes(SYN.notes)&&p['song/thursday'].includes('Synthetic Title A'),'song notes and titles');
});
test('every line of Crow\'s current guide and bible is fingerprinted (multiset), for the later split',()=>{
 const now=crowSourceLines();
 assert.deepEqual(now,FIXTURE.crowSources);
 const count=a=>a.reduce((m,h)=>(m[h]=(m[h]||0)+1,m),{});
 // One template line legitimately appears twice in the guide; the split must keep both.
 assert.equal(Object.values(count(now.guide)).filter(n=>n>1).length,1);
 assert.equal(Object.values(count(now.bible)).filter(n=>n>1).length,0);
});
test('privacy: the fixture holds hashes and numbers only, no prompt text or personal data',()=>{
 const raw=fs.readFileSync('tests/fixtures/skills-golden-prompts.json','utf8');
 const walk=(v,k='')=>{if(v&&typeof v==='object'){for(const [kk,vv] of Object.entries(v))walk(vv,kk);return}
  if(typeof v==='number')return assert.ok(Number.isInteger(v));
  assert.match(String(v),/^[0-9a-f]{64}$/,'only sha256 strings, at '+k)};
 walk(FIXTURE);
 assert.doesNotMatch(raw,/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,'no e-mail addresses');
 assert.doesNotMatch(raw,/SYNTHETIC|Lost Wanderer|SUNO STYLE|You are /,'no prompt text');
 for(const f of ['tests/golden/prompt-capture.cjs','scripts/skills-golden.cjs']){
  const src=fs.readFileSync(f,'utf8');
  assert.doesNotMatch(src,/[A-Za-z0-9._%+-]+@(?!paperworld)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/,f+': no e-mail addresses');
  assert.doesNotMatch(src,/\b(?:IBAN|NL\d{2}[A-Z]{4})/,f+': no bank data');
 }
});
test('the debug printer refuses to run in CI and only prints case ids on a mismatch',()=>{
 const src=fs.readFileSync('scripts/skills-golden.cjs','utf8');
 assert.match(src,/if\(process\.env\.CI\)throw Error\('--show is local only'\)/);
 assert.match(src,/console\.error\('baseline problems:',problems\.join\(', '\)\)/);
 assert.equal(sha256('x').length,64);
});
test('the manual `skills-golden --check` runs exactly these baseline checks (shared module) and finds no problem',async()=>{
 assert.deepEqual(await runBaselineChecks(),[]);
 const src=fs.readFileSync('scripts/skills-golden.cjs','utf8');
 assert.match(src,/const problems=await runBaselineChecks\(\);/);
});
