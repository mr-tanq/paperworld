'use strict';
// Luna L6 — deterministic monitoring: rules + Edge Function with a fake database (synthetic only).
const test=require('node:test'),assert=require('node:assert/strict');
const rules=()=>import('../supabase/functions/paperworld-luna-monitor/monitor.mjs');
const edge=()=>import('../supabase/functions/paperworld-luna-monitor/index.mjs');
const OWNER='11111111-1111-4111-8111-111111111111';
const id=n=>'f0000000-0000-4000-8000-'+String(n).padStart(12,'0');
const INS='00000000-0000-4000-8000-000000000001';
const finding=(n,o={})=>({id:id(n),kind:'app_inspection',check_id:'inspect.concerts.desktop.view.concerts',area:'views',repo:'concerts',
 status:'open',state:'fail',reason:'horizontal_overflow',last_inspection_id:INS,...o});

test('detect: new, worsened, resolved, regressed — triage and unchanged are not events',async()=>{
 const {detect}=await rules();
 const seen=[{finding_id:id(1),status:'open',state:'warning'},{finding_id:id(2),status:'open',state:'fail'},
  {finding_id:id(3),status:'resolved',state:'fail'},{finding_id:id(4),status:'open',state:'fail'},
  {finding_id:id(5),status:'in_progress',state:'stale'},{finding_id:id(6),status:'open',state:'fail'}];
 const now=[finding(1,{state:'fail'}),finding(2,{status:'resolved'}),finding(3,{status:'regressed'}),
  finding(4,{status:'acknowledged'}),finding(5,{status:'in_progress',state:'warning'}),finding(6,{state:'warning'}),
  finding(7),finding(8,{status:'resolved'})];
 const got=detect(seen,now).map(e=>[e.finding.id,e.event]);
 assert.deepEqual(got,[[id(1),'worsened'],[id(2),'resolved'],[id(3),'regressed'],[id(5),'worsened'],[id(7),'new']]);
 // fail -> warning is an improvement, not an event; a new already-resolved finding is not news.
 assert.deepEqual(detect([],[]),[]);
});
test('dedupe key: stable for the same transition in the same report, different otherwise',async()=>{
 const {detect,dedupeKey}=await rules();
 const [a]=detect([],[finding(1)]),[b]=detect([],[finding(1)]),[c]=detect([],[finding(1,{last_inspection_id:id(99)})]);
 assert.equal(await dedupeKey(a),await dedupeKey(b));
 assert.notEqual(await dedupeKey(a),await dedupeKey(c));
 assert.match(await dedupeKey(a),/^[0-9a-f]{64}$/);
});
test('evidence is flat and bounded; SHAs shortened; unsafe values dropped',async()=>{
 const {cleanEvidence}=await rules();
 assert.deepEqual(cleanEvidence({overflowPx:42,viewport:'desktop',deployedSha:'a'.repeat(40),ok:true,n:null,nested:{x:1},text:'has spaces <b>',arr:[1]}),
  {overflowPx:42,viewport:'desktop',deployedSha:'aaaaaaa',ok:true,n:null});
 const many=Object.fromEntries(Array.from({length:20},(_,i)=>['k'+i,i]));
 assert.equal(Object.keys(cleanEvidence(many)).length,8);
});
test('quiet hours 22:00–08:00 Europe/Amsterdam, across DST',async()=>{
 const {isQuiet}=await rules();
 assert.equal(isQuiet('2030-01-15T20:59:00Z'),false);assert.equal(isQuiet('2030-01-15T21:00:00Z'),true);
 assert.equal(isQuiet('2030-01-16T06:59:00Z'),true);assert.equal(isQuiet('2030-01-16T07:00:00Z'),false);
 assert.equal(isQuiet('2030-07-15T19:59:00Z'),false);assert.equal(isQuiet('2030-07-15T20:00:00Z'),true);
 assert.equal(isQuiet('2030-07-16T06:00:00Z'),false);
});
const pend=(n,o={})=>({id:id(100+n),event:'new',check_id:'freshness.discovery',repo:'concerts',from_state:null,to_state:'stale',reason:'older_than_expected',
 evidence:{ageHours:50},run_id:500+n,report_generated_at:'2030-05-10T10:00:00Z',detected_at:'2030-05-10T10:0'+n+':00Z',...o});
test('plan: priority, at most 5 per notification, exact evidence, held count, no assignment',async()=>{
 const {plan,MAX_PER_NOTIFICATION}=await rules();
 assert.equal(plan([]),null);
 const list=[pend(1,{event:'resolved',to_state:'fail'}),pend(2),pend(3,{event:'worsened',from_state:'warning',to_state:'fail'}),
  pend(4,{event:'regressed',to_state:'fail',check_id:'inspect.concerts.desktop.view.concerts',reason:'horizontal_overflow',evidence:{overflowPx:42}}),
  pend(5,{to_state:'fail'}),pend(6),pend(7)];
 const p=plan(list);
 assert.equal(MAX_PER_NOTIFICATION,5);
 assert.deepEqual(p.ids,[id(104),id(105),id(103),id(102),id(106)],'regressed, new fail, worsened, new (oldest first)');
 assert.equal(p.held,2);
 const lines=p.text.split('\n');
 assert.equal(lines[0],'Luna · Listening Health — αλλαγές από επαληθευμένα reports:');
 assert.equal(lines[1],'• Επανεμφανίστηκε · Listening Mirror · Καρτέλα Live · Υπολογιστής · βλάβη · αιτία: horizontal_overflow · τεκμήρια: overflowPx=42 · run 504 · 10/05 12:00');
 assert.match(lines[3],/^• Επιδεινώθηκε · .* · προειδοποίηση → βλάβη · /);
 assert.equal(lines.at(-2),'+2 ακόμη σε αναμονή.');
 assert.equal(lines.at(-1),'Καμία εργασία δεν ανατέθηκε. Λεπτομέρειες στον πίνακα της Luna.');
 assert.ok(p.text.length<=1500);
 // Very long evidence never breaks the 1500 limit.
 const huge=Array.from({length:5},(_,i)=>pend(i,{check_id:'x'.repeat(100),evidence:Object.fromEntries(Array.from({length:8},(_,k)=>['key'+k,'v'.repeat(60)]))}));
 const h=plan(huge);assert.ok(h.text.length<=1500&&h.ids.length>=1);
});

// ---------- the Edge Function, against an in-memory fake database ----------
const SECRET='s'.repeat(40);
function fakeDb({settings={mode:'dry_run',paused:false,killed:false,baseline_at:'2030-05-01T00:00:00Z',dry_run_until:'2030-05-20T00:00:00Z'},
 findings=[],seen=[],deliver={state:'delivered'},failFindings=false}={}){
 const calls=[],records=[],delivers=[],runs=[];
 const pending=[];
 const fetcher=async(url,o={})=>{
  const m=o.method||'GET',u=new URL(url);calls.push([m,url]);
  const json=(b,status=200)=>({ok:status<300,status,json:async()=>b});
  if(!url.startsWith('https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/'))return json({},500);
  const t=u.pathname.split('/').pop(),off=Number(u.searchParams.get('offset')||0),lim=Number(u.searchParams.get('limit')||1e9);
  const page=rows=>json(rows.slice(off,off+Math.min(lim,7)));      // the server caps pages at 7 rows
  if(t==='paperworld_luna_monitor_settings_v1')return json(settings?[settings]:[]);
  if(t==='paperworld_luna_findings_v1')return failFindings?json({},500):page(findings);
  if(t==='paperworld_luna_monitor_seen_v1')return page(seen);
  if(t==='paperworld_luna_checks_v1')return json([{inspection_id:INS,check_id:'inspect.concerts.desktop.view.concerts',evidence:{overflowPx:42,viewport:'desktop'}}]);
  if(t==='paperworld_luna_derived_checks_v1')return json([]);
  if(t==='paperworld_luna_inspections_v1')return json([{id:INS,run_id:777,generated_at:'2030-05-10T10:00:00Z'}]);
  if(t==='paperworld_luna_monitor_record_v1'){const b=JSON.parse(o.body);records.push(b);
   if(!settings.baseline_at)return json({baseline:true,inserted:0});
   b.p_events.forEach((e,i)=>pending.push({id:id(200+pending.length),...e,detected_at:b.p_at}));
   return json({baseline:false,inserted:b.p_events.length})}
  if(t==='paperworld_luna_monitor_events_v1')return json(pending.slice());
  if(t==='paperworld_luna_monitor_deliver_v1'){delivers.push(JSON.parse(o.body));return json(deliver)}
  if(t==='paperworld_luna_monitor_runs_v1'){runs.push(JSON.parse(o.body));return {ok:true,status:201,json:async()=>null}}
  return json({},404);
 };
 return {fetcher,calls,records,delivers,runs};
}
const baseEnv={PAPERWORLD_OWNER_ID:OWNER,PAPERWORLD_LUNA_LEGACY_MISSIONS_OFF:'1',SUPABASE_SERVICE_ROLE_KEY:'k'.repeat(40),PAPERWORLD_DISPATCH_TRIGGER_SECRET:SECRET};
const DAY=()=>Date.parse('2030-05-10T12:00:00Z'),NIGHT=()=>Date.parse('2030-05-10T21:30:00Z');
async function run(db,{env={},clock=DAY}={}){
 const {createMonitor}=await edge();
 return createMonitor({environment:k=>({...baseEnv,...env})[k],fetcher:db.fetcher,clock}).runOnce();
}
test('handler: POST only, the existing trigger secret, fail closed',async()=>{
 const {createMonitor}=await edge();const db=fakeDb();
 const h=k=>createMonitor({environment:x=>({...baseEnv,...k})[x],fetcher:db.fetcher,clock:DAY}).handle;
 assert.equal((await h({})(new Request('https://x',{method:'GET'}))).status,405);
 assert.equal((await h({})(new Request('https://x',{method:'POST',headers:{authorization:'Bearer wrong'}}))).status,401);
 assert.equal((await h({PAPERWORLD_DISPATCH_TRIGGER_SECRET:'short'})(new Request('https://x',{method:'POST'}))).status,503);
 assert.equal(db.calls.length,0);
});
test('kill switch (environment) stops before ANY read; owner, safety precondition and credentials fail closed',async()=>{
 const db=fakeDb({findings:[finding(1)]});
 assert.deepEqual(await run(db,{env:{PAPERWORLD_LUNA_MONITOR_KILL:'1'}}),{state:'killed_by_environment'});
 assert.deepEqual(await run(db,{env:{PAPERWORLD_OWNER_ID:''}}),{state:'owner_not_configured'});
 assert.deepEqual(await run(db,{env:{PAPERWORLD_LUNA_LEGACY_MISSIONS_OFF:''}}),{state:'safety_precondition_missing'});
 assert.deepEqual(await run(db,{env:{SUPABASE_SERVICE_ROLE_KEY:''}}),{state:'credentials_unavailable'});
 assert.equal(db.calls.length,0,'nothing was read');
});
test('not approved (off / no settings) or owner-killed: only the settings row is read',async()=>{
 for(const [settings,state] of [[null,'off'],[{mode:'off',paused:false,killed:false},'off'],[{mode:'off',paused:false,killed:true},'killed'],
  [{mode:'dry_run',paused:false,killed:true},'killed']]){
  const db=fakeDb({settings,findings:[finding(1)]});
  const r=await run(db);
  assert.deepEqual(r,{state},JSON.stringify(settings));
  assert.equal(db.calls.length,1);assert.match(db.calls[0][1],/paperworld_luna_monitor_settings_v1.*owner_id=eq\./);
 }
});
test('first approved run is a baseline: snapshot recorded, nothing announced',async()=>{
 const db=fakeDb({settings:{mode:'dry_run',paused:false,killed:false,baseline_at:null,dry_run_until:'2030-05-20T00:00:00Z'},findings:[finding(1),finding(2)]});
 const r=await run(db);
 assert.equal(r.state,'baseline');
 assert.equal(db.records[0].p_seen.length,2);
 assert.equal(db.delivers.length,0);
 assert.equal(db.runs[0].outcome,'baseline');assert.equal(db.runs[0].mode,'dry_run');
});
test('dry run: detects across capped pages, records evidence + run id, delivers in dry_run mode only',async()=>{
 const findings=Array.from({length:16},(_,i)=>finding(i+1,{state:i===0?'fail':'warning'}));
 const seen=findings.slice(1).map(f=>({finding_id:f.id,status:'open',state:'warning',last_inspection_id:INS}));
 const db=fakeDb({findings,seen});
 const r=await run(db);
 assert.equal(r.state,'delivered',JSON.stringify(r));assert.equal(r.mode,'dry_run');
 const rec=db.records[0];
 assert.equal(rec.p_seen.length,16,'every finding read despite the 7-row page cap');
 assert.equal(rec.p_events.length,1);
 assert.equal(rec.p_events[0].event,'new');
 assert.deepEqual(rec.p_events[0].evidence,{overflowPx:42,viewport:'desktop'});
 assert.equal(rec.p_events[0].run_id,777);
 assert.equal(db.delivers.length,1);assert.equal(db.delivers[0].p_mode,'dry_run');
 assert.match(db.delivers[0].p_text,/Νέο πρόβλημα · Listening Mirror · Καρτέλα Live · Υπολογιστής · βλάβη · αιτία: horizontal_overflow · τεκμήρια: overflowPx=42, viewport=desktop · run 777/);
 // Only the database is touched: no missions, no GitHub, no AI, no direct chat write.
 for(const [,u] of db.calls){
  assert.ok(u.startsWith('https://jrevhzvrgenucuozjowm.supabase.co/rest/v1/'),u);
  assert.ok(!/autonomous_missions|plan_task|queue_task|agent_messages|functions\/v1|anthropic|openai|api\.github/.test(u),u);
 }
});
test('live mode is passed through unchanged (SQL re-checks the approval)',async()=>{
 const db=fakeDb({settings:{mode:'live',paused:false,killed:false,baseline_at:'2030-05-01T00:00:00Z',live_approved_at:'2030-05-09T00:00:00Z'},findings:[finding(1)]});
 const r=await run(db);
 assert.equal(r.state,'delivered');assert.equal(db.delivers[0].p_mode,'live');
});
test('pause and quiet hours keep detecting but deliver nothing; daily cap is reported',async()=>{
 const paused=fakeDb({settings:{mode:'dry_run',paused:true,killed:false,baseline_at:'x',dry_run_until:'2030-05-20T00:00:00Z'},findings:[finding(1)]});
 const r1=await run(paused);
 assert.equal(r1.state,'paused');assert.equal(paused.records.length,1);assert.equal(paused.delivers.length,0);assert.equal(r1.held,1);
 const night=fakeDb({findings:[finding(1)]});
 const r2=await run(night,{clock:NIGHT});
 assert.equal(r2.state,'quiet');assert.equal(night.delivers.length,0);assert.equal(night.runs[0].outcome,'quiet');
 const capped=fakeDb({findings:[finding(1)],deliver:{state:'daily_cap',today:3}});
 assert.equal((await run(capped)).state,'daily_cap');
});
test('an incomplete or failed read never produces events',async()=>{
 const failing=fakeDb({findings:[finding(1)],failFindings:true});
 const r=await run(failing);
 assert.equal(r.state,'error');assert.equal(failing.records.length,0);assert.equal(failing.delivers.length,0);
 const big=fakeDb({findings:Array.from({length:5008},(_,i)=>finding(i+1))});
 const r2=await run(big);
 assert.equal(r2.state,'incomplete');assert.equal(big.records.length,0);
 assert.equal(big.runs[0].outcome,'incomplete');
});
test('nothing changed: no notification',async()=>{
 const db=fakeDb({findings:[finding(1)],seen:[{finding_id:id(1),status:'open',state:'fail',last_inspection_id:INS}]});
 const r=await run(db);
 assert.equal(r.state,'nothing');assert.equal(db.delivers.length,0);
 assert.equal(db.records[0].p_events.length,0);
});
test('a finished dry run stays a dry run (never switches to live by itself)',async()=>{
 const db=fakeDb({settings:{mode:'dry_run',paused:false,killed:false,baseline_at:'x',dry_run_until:'2030-05-01T00:00:00Z'},findings:[finding(1)]});
 const r=await run(db);
 assert.equal(r.mode,'dry_run');assert.equal(r.dryRunComplete,true);assert.equal(db.delivers[0].p_mode,'dry_run');
});
