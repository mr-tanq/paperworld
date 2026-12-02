'use strict';
// L5 Luna dashboard model: synthetic fixtures only, no network.
const test=require('node:test'),assert=require('node:assert/strict');
const L=require('../js/luna-dashboard.js');
const {populated,empty,SHAS,IDS}=require('./fixtures/luna-dashboard/synthetic.cjs');
const app=(m,a)=>m.apps.find(x=>x.app===a);
const cell=(m,a,view,vp)=>app(m,a).views.find(v=>v.id===view).cells.find(c=>c.viewport===vp);

test('no reports yet: an explicit empty state, never a success',()=>{
 const m=L.model(empty());
 assert.equal(m.empty,true);
 for(const a of m.apps){assert.equal(a.verdict,'none');assert.equal(a.version.verified,null)}
 assert.ok(m.areas.every(a=>a.verdict==='none'));
 assert.equal(m.problems.length,0);
});
test('overall status per app comes from open findings; partial coverage is not "ok"',()=>{
 const m=L.model(populated());
 assert.equal(app(m,'concerts').verdict,'fail');
 assert.equal(app(m,'concerts').openCount,3);
 // Friends: everything judged passed, the only finding is resolved -> ok.
 assert.equal(app(m,'friends').verdict,'ok');
 const d=populated();d.findings=d.findings.filter(f=>f.repo!=='concerts');
 const quiet=L.model(d);
 // No open problems but blocked / not tested / unknown checks remain -> partial, not ok.
 assert.equal(app(quiet,'concerts').verdict,'partial');
 d.checks=d.checks.filter(c=>c.repo!=='concerts'||c.status==='not_tested');
 assert.equal(app(L.model(d),'concerts').verdict,'unknown');
});
test('unknown, blocked, not tested and Inspector errors are neither success nor failure',()=>{
 const m=L.model(populated());
 assert.equal(cell(m,'concerts','concerts','mobile').tone,'ok');
 assert.equal(cell(m,'concerts','concerts','desktop').tone,'fail');
 assert.equal(cell(m,'concerts','archive','mobile').tone,'not_tested');
 assert.equal(cell(m,'concerts','archive','desktop').tone,'blocked');
 assert.equal(cell(m,'concerts','mirror','mobile').tone,'inspector');
 // A raw "fail" that may not open a finding (unverified version) is a limitation, not a bug.
 assert.equal(cell(m,'concerts','mirror','desktop').tone,'limit');
 assert.equal(cell(m,'concerts','realm','mobile').tone,'none');
 assert.equal(L.tone({status:'pass',state:'ok',finding_use:'none',finding_use_reason:'version_unverified'}),'limit');
 assert.equal(L.tone({status:'unknown',state:'unknown',finding_use:'none'}),'unknown');
 const limits=m.limitations.map(c=>c.check_id).sort();
 assert.deepEqual(limits,['inspect.concerts.desktop.view.archive','inspect.concerts.desktop.view.mirror','inspect.concerts.mobile.view.archive','inspect.concerts.mobile.view.mirror','lastfm.reachable']);
 // App problems and Inspector limits never overlap.
 assert.ok(!m.problems.some(p=>limits.includes(p.check_id)));
});
test('every known tab appears for both viewports, plus tabs seen in reports',()=>{
 const m=L.model(populated());
 assert.deepEqual(app(m,'concerts').views.map(v=>v.id),['concerts','archive','mirror','identity','realm']);
 assert.deepEqual(app(m,'friends').views.map(v=>v.id),['tonight','archive']);
 for(const a of m.apps)for(const v of a.views)assert.deepEqual(v.cells.map(c=>c.viewport),['mobile','desktop']);
 const d=populated();d.checks.push({inspection_id:IDS.APP_NOW,check_id:'inspect.friends.mobile.view.later',area:'views',repo:'friends',status:'pass',state:'ok',reason:'view_rendered',evidence:{},finding_use:'open_or_resolve',finding_use_reason:null});
 assert.ok(app(L.model(d),'friends').views.some(v=>v.id==='later'));
});
test('data health is grouped by area with a worst-first verdict',()=>{
 const m=L.model(populated()),area=a=>m.areas.find(x=>x.area===a);
 assert.equal(area('tickets').verdict,'fail');
 assert.equal(area('discovery').verdict,'warning');
 assert.equal(area('setlists').verdict,'ok');
 assert.equal(area('lastfm').verdict,'unknown');
 assert.equal(area('actions').verdict,'none');
 assert.equal(area('tickets').counts.fail,1);
});
test('findings: severity first, each status separate, evidence from the report that saw it',()=>{
 const m=L.model(populated());
 assert.deepEqual(m.problems.map(p=>p.state),['fail','fail','stale']);
 assert.equal(m.byStatus.regressed.length,1);
 assert.equal(m.byStatus.acknowledged.length,1);
 assert.equal(m.byStatus.in_progress.length,1);
 assert.equal(m.byStatus.open.length,0);
 assert.equal(m.resolved.length,1);
 assert.deepEqual(m.byStatus.regressed[0].evidence,{viewport:'desktop',overflowPx:42});
 assert.equal(m.byStatus.regressed[0].label,'Listening Mirror · Καρτέλα Live · Υπολογιστής');
 const d=populated();d.checks=d.checks.filter(c=>c.check_id!=='tickets.links');
 assert.equal(L.model(d).byStatus.acknowledged[0].evidence,null);
});
test('last verified version needs inspected = latest main = inventory; current version is judged separately',()=>{
 const m=L.model(populated());
 // Concerts: the newest report was mid-deployment, so the verified one is the older report.
 assert.deepEqual(app(m,'concerts').version.verified,{sha:SHAS.A,at:'2030-05-01T10:00:00Z',runId:103});
 assert.equal(app(m,'concerts').version.now.state,'limit');
 assert.equal(app(m,'friends').version.verified.sha,SHAS.C);
 assert.equal(app(m,'friends').version.now.state,'ok');
 assert.equal(L.verifiedVersion([{kind:'app_inspection',generated_at:'x',sources:{concerts:{inspectedSha:SHAS.A,latestMainSha:SHAS.B,inventorySha:SHAS.A}}}],'concerts'),null);
});
test('history: inspections newest first, transitions labelled, coverage oldest first',()=>{
 const m=L.model(populated());
 assert.equal(m.inspections[0].id,IDS.APP_NOW);
 assert.equal(m.inspections.find(i=>i.id===IDS.APP_STORED).applied,false);
 assert.equal(m.transitions[0].cause,'owner');
 assert.match(m.transitions[0].label,/Εισιτήρια/);
 assert.deepEqual(m.snapshots.map(s=>s.history),['not_tested','dropped','recovered']);
 assert.equal(m.coverageNow.reason,'coverage_recovered');
});
test('the current report is the watermark one, not merely the newest stored row',()=>{
 const d=populated();d.watermarks=[{kind:'app_inspection',inspection_id:IDS.APP_OLD}];
 const m=L.model(d);
 assert.equal(m.current.app_inspection.id,IDS.APP_OLD);
 // Without a watermark the newest APPLIED report is used, never a stored-only one.
 d.watermarks=[];d.inspections=d.inspections.filter(i=>i.id!==IDS.APP_NOW&&i.id!==IDS.APP_OLD);
 assert.equal(L.model(d).current.app_inspection,null);
});
test('sync messages: rate limit, unavailable and per-run results',()=>{
 assert.match(L.syncSummary({state:'rate_limited'}),/1 ανά λεπτό/);
 assert.match(L.syncSummary({state:'unavailable'}),/δεν είναι διαθέσιμος/);
 assert.match(L.syncSummary({state:'done',results:[]}),/Δεν βρέθηκαν νέα/);
 assert.equal(L.syncSummary({state:'done',results:[{state:'applied'},{state:'applied'},{state:'rejected'}]}),'Συγχρονισμός: Εφαρμόστηκαν 2 · Απορρίφθηκαν 1.');
 assert.match(L.syncSummary(null),/απέτυχε/);
});
test('evidence rendering keeps only flat values and shortens SHAs',()=>{
 assert.deepEqual(L.evidenceLines({a:1,b:true,c:null,d:SHAS.A,e:{x:1},f:['x','y'],g:[{}]}),[['a','1'],['b','ναι'],['c','—'],['d','aaaaaaa'],['f','x, y']]);
 assert.equal(L.when('2030-05-10T10:00:00Z'),'10/05/2030 12:00');
 assert.equal(L.when('nope'),'—');
});

// ---- cloud client: owner-scoped reads, manual sync, triage (fake fetch, no network) ----
const {createClient}=require('../js/cloud.js');
const OWNER='11111111-1111-4111-8111-111111111111';
function client(handler){
 const calls=[],store=new Map([['paperworld-cloud-session-v1',JSON.stringify({access_token:'synthetic',refresh_token:'r',expires_at:Date.now()+3600e3,user:{id:OWNER}})]]);
 const storage={getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)};
 const fetcher=async(url,opts={})=>{calls.push({url:String(url),opts});const [status,body]=await handler(String(url),opts);
  return {ok:status>=200&&status<300,status,json:async()=>body,text:async()=>JSON.stringify(body)}};
 return {c:createClient({fetcher,storage}),calls};
}
test('lunaHealth reads only the owner\'s rows, bounded, and checks only known reports',async()=>{
 const {c,calls}=client(url=>{
  if(url.includes('paperworld_luna_watermarks_v1'))return [200,[{kind:'app_inspection',inspection_id:IDS.APP_NOW},{kind:'data_health',inspection_id:'not-a-uuid'}]];
  if(url.includes('paperworld_luna_findings_v1'))return [200,[{status:'open',last_inspection_id:IDS.HEALTH_NOW},{status:'resolved',last_inspection_id:IDS.APP_OLD}]];
  return [200,[]];
 });
 const d=await c.lunaHealth();
 assert.deepEqual(Object.keys(d).sort(),['causes','checks','derived','findings','inspections','snapshots','transitions','watermarks']);
 const rest=calls.filter(x=>x.url.includes('/rest/v1/'));
 assert.equal(rest.length,8);
 for(const x of rest){assert.match(x.url,/owner_id=eq\.11111111-1111-4111-8111-111111111111/);assert.match(x.url,/limit=\d+/);assert.equal(x.opts.method,'GET');assert.equal(x.opts.headers.Authorization,'Bearer synthetic')}
 const checks=rest.find(x=>x.url.includes('paperworld_luna_checks_v1')).url;
 assert.ok(checks.includes('inspection_id=in.('+IDS.APP_NOW+','+IDS.HEALTH_NOW+')'),checks);
 assert.ok(!checks.includes('not-a-uuid')&&!checks.includes(IDS.APP_OLD));
});
test('lunaHealth with no reports skips the checks queries',async()=>{
 const {c,calls}=client(()=>[200,[]]);
 await c.lunaHealth();
 assert.ok(!calls.some(x=>x.url.includes('paperworld_luna_checks_v1')));
});
test('lunaSync posts one ingest request and maps the server answers',async()=>{
 const answers=[[429,{error:'rate_limited'}],[503,{error:'owner_not_configured'}],[403,{error:'owner_only'}],[500,{}],
  [200,{state:'done',results:[{workflow:'luna-data-health.yml',runId:9,state:'applied'},{workflow:'luna-app-inspector.yml',runId:8,state:'weird',error:'x'}]}]];
 const {c,calls}=client(()=>answers.shift());
 assert.deepEqual(await c.lunaSync(),{state:'rate_limited'});
 assert.deepEqual(await c.lunaSync(),{state:'unavailable',error:'owner_not_configured'});
 assert.deepEqual(await c.lunaSync(),{state:'forbidden'});
 assert.deepEqual(await c.lunaSync(),{state:'failed'});
 const done=await c.lunaSync();
 assert.equal(done.state,'done');assert.deepEqual(done.results.map(r=>r.state),['applied','rejected']);
 for(const x of calls){assert.equal(x.url,'https://jrevhzvrgenucuozjowm.supabase.co/functions/v1/paperworld-luna-health');assert.equal(x.opts.method,'POST');assert.equal(x.opts.body,'{"action":"ingest"}');assert.equal(x.opts.redirect,'error')}
 const {c:offline}=client(()=>{throw Error('offline')});
 assert.deepEqual(await offline.lunaSync(),{state:'network'});
});
test('triage only sends acknowledged / in_progress for a real finding id',async()=>{
 const {c,calls}=client(()=>[200,'acknowledged']);
 await c.lunaSetFindingStatus(IDS.APP_NOW,'acknowledged');
 assert.match(calls[0].url,/rpc\/paperworld_luna_set_finding_status_v1$/);
 assert.deepEqual(JSON.parse(calls[0].opts.body),{p_finding:IDS.APP_NOW,p_status:'acknowledged'});
 await assert.rejects(c.lunaSetFindingStatus(IDS.APP_NOW,'resolved'));
 await assert.rejects(c.lunaSetFindingStatus('x','in_progress'));
 assert.equal(calls.length,1);
});
