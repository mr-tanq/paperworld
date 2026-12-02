'use strict';
// Luna 2.0, L2: Listening Mirror Data Health. Synthetic data only; no AI; no schedule.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {evaluateHealth,maxGapMinutes,parseCron,safeEvidence,PRODUCERS,REPORT_SCHEMA}=require('../server/project-knowledge/listening-health.cjs');
const {collect,fetchRuns,summaryMarkdown}=require('../scripts/listening-health.cjs');
const NOW='2026-12-01T12:00:00.000Z',T=Date.parse(NOW);
const ago=h=>new Date(T-h*3600000).toISOString();
const SHA='a'.repeat(40);
const SCHED=Object.freeze({'discover-concerts.yml':['0 13,19 * * *'],'discover-concerts-full.yml':['0 7 * * *'],'fetch-identity.yml':['15 6,18 * * *'],
 'fetch-listening-history.yml':['30 4 * * 1'],'fetch-artist-origins.yml':['0 3 * * 1'],'fetch-setlists.yml':['0 4 * * *'],'fetch-warmup-setlists.yml':['25 4 * * *'],
 'enrich-artist-images.yml':['30 5 * * *'],'enrich-concert-schedules.yml':['17,47 * * * *'],'cache-share-photos.yml':['45 5 * * *'],'update-events.yml':['19 5 * * *']});
const W=(file,extra={})=>({file:'.github/workflows/'+file,name:file,triggers:SCHED[file]?['schedule']:['push','workflow_dispatch'],schedules:SCHED[file]||[],
 declaredPermissions:{contents:'write'},secrets:[],...extra});
let id=1000;
const R=(h,conclusion='success',event='schedule')=>({id:++id,headSha:SHA,event,status:'completed',conclusion,createdAt:ago(h)});
// A healthy synthetic world; each test breaks one thing.
function world(){
 const inventory={schema:'x',complete:true,
  concerts:{complete:true,workflows:[...Object.keys(PRODUCERS.concerts).map(f=>W(f,f==='refresh-official-tickets.yml'?{declaredPermissions:{contents:'read'}}:{})),
   W('build-android-companion.yml',{triggers:['push']}),W('tests.yml',{triggers:['push'],declaredPermissions:{contents:'read'}})]},
  friends:{complete:true,workflows:[W('update-events.yml')]}};
 const files={
  'concerts:data/recommendations.json':{ok:true,json:{meta:{lastUpdated:ago(3),runStatus:'SUCCESS',crawl:{daysTotal:549,daysMissing:0,daysStale:0,concertsFailed:0},festivals:{monthsMissing:0,editionsFailed:0}},
   concerts:[{id:'r1',date:'2026-12-10',artist:'Synthetic Band',venue:'Synthetic Hall'}]}},
  'concerts:data/identity.json':{ok:true,json:{meta:{lastUpdated:ago(5),lastfmUser:'synthetic-private-user',artistCountsComplete:true},topArtistsOverall:[{name:'Synthetic Artist'}]}},
  'concerts:data/listening-timeseries.json':{ok:true,json:{meta:{lastUpdated:ago(30),weeksFetched:10,weeksAvailable:10,backfillComplete:true}}},
  'concerts:data/setlists.json':{ok:true,json:{meta:{lastUpdated:ago(8),checked:100,withSetlist:80,errors:0,remaining:0,stoppedReason:null}}},
  'concerts:data/warmup-setlists.json':{ok:true,json:{meta:{updatedAt:ago(8),checked:3,errors:0,pending:0}}},
  'concerts:data/ticketswap.json':{ok:true,json:{entries:{a:{},b:{}},updatedAt:ago(40)}},
  'concerts:data/ticketswap-credits.json':{ok:true,json:{remaining:100,blockedUntil:0}},
  'concerts:data/official-ticket-offers.json':{ok:true,json:{entries:[{},{}],providerBackoff:{'synthetic-vendor.example':T-1000}}},
  'concerts:data/archive.json':{ok:true,json:{meta:{totalConcerts:2},concerts:[{id:'a1',date:'2020-01-01',artist:'Jane Synthetic',venue:'V1'},{id:'a2',date:'2021-01-01',artist:'John Synthetic',venue:'V2'}]}},
  'concerts:data/planned.json':{ok:true,json:{concerts:[{id:'p1',date:'2026-12-20',artist:'Synthetic Band',venue:'V3'}]}},
  'friends:data/events.json':{ok:true,json:{updatedAt:ago(6),events:Array.from({length:100},(_,i)=>({id:'e'+i,date:'2026-12-'+String(1+i%28).padStart(2,'0'),artist:'Artist '+i,venue:'Venue '+i})),
   coverage:{countries:['NL','GR'],greeceFeedError:''}}},
  'friends:data/source-audit.json':{ok:true,json:{catalogUpdatedAt:ago(6),totalPublished:100,imageCoverageByCountry:{NL:{events:60},GR:{events:40}},sources:{a:{},b:{}}}}};
 const runs={};
 for(const [repo,list] of Object.entries(PRODUCERS))for(const [wf,meta] of Object.entries(list))
  runs[repo+':.github/workflows/'+wf]={ok:true,runs:[meta.scheduled?R(wf==='enrich-concert-schedules.yml'?0.3:3):R(40,'success','push')]};
 return {now:NOW,inventory,scheduleSource:'checkouts',files,runs,drift:{valid:true,drift:[]}};
}
const check=(rep,cid)=>{const c=rep.checks.find(x=>x.id===cid);assert.ok(c,'missing check '+cid);return c};
const st=(w,cid)=>check(evaluateHealth(w),cid);
const setRuns=(w,wf,rows,repo='concerts')=>{w.runs[repo+':.github/workflows/'+wf]={ok:true,runs:rows}};

test('a healthy world: every check ok, one report schema, a summary that adds up',()=>{
 const rep=evaluateHealth(world());
 assert.equal(rep.schema,REPORT_SCHEMA);assert.equal(rep.generatedAt,NOW);assert.equal(rep.scheduleSource,'checkouts');
 assert.deepEqual(rep.checks.filter(c=>c.status!=='ok').map(c=>c.id+':'+c.reason),[]);
 assert.equal(rep.summary.ok,rep.checks.length);
 assert.deepEqual(rep.checks.map(c=>c.area).filter((a,i,s)=>s.indexOf(a)===i).sort(),['actions','data','discovery','friends','knowledge','lastfm','setlists','tickets']);
});
test('cron: the real schedule decides freshness (union of crons, weekly gaps, unsupported rules unknown)',()=>{
 assert.equal(maxGapMinutes(['0 13,19 * * *']),18*60);
 assert.equal(maxGapMinutes(['0 13,19 * * *','0 7 * * *']),12*60,'discovery: two workflows feed one file');
 assert.equal(maxGapMinutes(['17,47 * * * *']),30);
 assert.equal(maxGapMinutes(['30 4 * * 1']),7*24*60);
 assert.equal(maxGapMinutes(['*/15 9-17 * * 1-5']),(24-17+9)*60-45+60*24*2,'weekend + overnight');
 assert.equal(maxGapMinutes(['0 0 1 * *']),null,'day-of-month rules are not measured');
 assert.equal(maxGapMinutes(['nonsense']),null);assert.equal(maxGapMinutes([]),null);
 assert.equal(parseCron('0 7 * * 7').dow.has(0),true,'7 is Sunday');
});

// ---------- 2. an explicit registry of data producers ----------
test('producers come from a reviewed registry, not from workflow permissions',()=>{
 const rep=evaluateHealth(world());
 // refresh-official-tickets declares contents: read at the top level (write in its job): still watched.
 assert.equal(check(rep,'actions.concerts.refresh_official_tickets.runs').status,'ok');
 assert.ok(!rep.checks.some(c=>c.id.includes('build_android_companion')),'a build workflow with write permission is not a data producer');
 assert.ok(!rep.checks.some(c=>c.id.includes('.tests.')),'a test workflow is not a data producer');
 assert.ok(!rep.checks.some(c=>/refresh_ticketswap\.schedule|refresh_official_tickets\.schedule|search_concerts\.schedule/.test(c.id)),'event-driven producers have no schedule check');
 assert.deepEqual(Object.keys(PRODUCERS),['concerts','friends']);
 assert.ok(Object.isFrozen(PRODUCERS.concerts)&&Object.hasOwn(PRODUCERS.concerts,'refresh-official-tickets.yml'));
 const w=world();w.inventory.concerts.workflows=w.inventory.concerts.workflows.filter(x=>!x.file.endsWith('fetch-identity.yml'));
 assert.equal(st(w,'actions.concerts.fetch_identity.schedule').reason,'producer_not_in_inventory','a registered producer missing from the app is not silently skipped');
});

// ---------- 1. schedules are judged on scheduled runs; failures are never hidden ----------
test('a manual or push success never proves the schedule; scheduled failures stay visible',()=>{
 let w=world();setRuns(w,'fetch-identity.yml',[R(1,'success','workflow_dispatch'),R(5,'failure'),R(17,'failure'),R(29)]);
 assert.equal(st(w,'actions.concerts.fetch_identity.runs').status,'ok','the latest run (manual) succeeded');
 let c=st(w,'actions.concerts.fetch_identity.schedule');
 assert.equal(c.status,'fail');assert.equal(c.reason,'consecutive_failed_scheduled_runs');assert.equal(c.evidence.consecutiveFailures,2);
 assert.equal(c.evidence.latestEvent,'schedule');
 w=world();setRuns(w,'fetch-identity.yml',[R(1,'success','workflow_dispatch'),R(2,'success','push')]);
 c=st(w,'actions.concerts.fetch_identity.schedule');assert.equal(c.status,'stale');assert.equal(c.reason,'no_scheduled_runs');assert.equal(c.evidence.scheduledRunsConsidered,0);
 // Old AND failing: the failure is reported, not hidden behind "stale".
 w=world();setRuns(w,'fetch-identity.yml',[R(1,'success','workflow_dispatch'),R(60,'failure'),R(72,'failure')]);
 c=st(w,'actions.concerts.fetch_identity.schedule');assert.equal(c.status,'fail');assert.equal(c.reason,'consecutive_failed_scheduled_runs');
 w=world();setRuns(w,'fetch-identity.yml',[R(40)]);assert.equal(st(w,'actions.concerts.fetch_identity.schedule').reason,'schedule_not_running');
 w=world();setRuns(w,'fetch-identity.yml',[R(1,'failure'),R(13)]);assert.equal(st(w,'actions.concerts.fetch_identity.schedule').reason,'latest_scheduled_run_failed');
 // The runs check: any event.
 w=world();setRuns(w,'fetch-identity.yml',[R(1,'failure','push'),R(2,'timed_out'),R(13)]);
 c=st(w,'actions.concerts.fetch_identity.runs');assert.equal(c.status,'fail');assert.equal(c.reason,'consecutive_failed_runs');
 w=world();setRuns(w,'fetch-identity.yml',[R(1,'failure'),R(13)]);assert.equal(st(w,'actions.concerts.fetch_identity.runs').reason,'latest_run_failed_once');
 w=world();setRuns(w,'fetch-identity.yml',[R(1,'cancelled')]);assert.equal(st(w,'actions.concerts.fetch_identity.runs').reason,'latest_run_not_successful');
 w=world();setRuns(w,'fetch-identity.yml',[{...R(1),status:'in_progress',conclusion:null},R(5)]);assert.equal(st(w,'actions.concerts.fetch_identity.runs').status,'ok','a run still going is not judged');
 // Very frequent schedules: a warning until a whole day passes.
 w=world();setRuns(w,'enrich-concert-schedules.yml',[R(7)]);assert.equal(st(w,'actions.concerts.enrich_concert_schedules.schedule').reason,'schedule_runs_less_often_than_declared');
 w=world();setRuns(w,'enrich-concert-schedules.yml',[R(30)]);assert.equal(st(w,'actions.concerts.enrich_concert_schedules.schedule').status,'stale');
 // Unreadable runs and event-driven producers without runs: unknown.
 w=world();w.runs['concerts:.github/workflows/fetch-identity.yml']={ok:false,reason:'http_403'};
 c=st(w,'actions.concerts.fetch_identity.runs');assert.equal(c.status,'unknown');assert.deepEqual(c.evidence,{workflow:'.github/workflows/fetch-identity.yml',readProblem:'http_403'});
 assert.equal(st(w,'actions.concerts.fetch_identity.schedule').reason,'runs_unreadable');
 w=world();setRuns(w,'refresh-ticketswap.yml',[]);assert.equal(st(w,'actions.concerts.refresh_ticketswap.runs').reason,'no_runs_to_judge');
 w=world();w.inventory=null;assert.equal(st(w,'actions.concerts.fetch_identity.schedule').reason,'inventory_missing');
});

// ---------- 4. evidence: run id, head SHA, time; strict allowlist ----------
test('verified findings keep the workflow run id, head SHA and time',()=>{
 const w=world();const rows=[R(1,'failure'),R(13,'failure'),R(25)];setRuns(w,'fetch-identity.yml',rows);
 const c=st(w,'actions.concerts.fetch_identity.schedule');
 assert.equal(c.evidence.latestRunId,rows[0].id);assert.equal(c.evidence.latestHeadSha,SHA);assert.equal(c.evidence.latestAt,ago(1));
 assert.equal(c.evidence.workflow,'.github/workflows/fetch-identity.yml');
 const r=st(w,'actions.concerts.fetch_identity.runs');assert.equal(r.evidence.latestRunId,rows[0].id);assert.equal(r.evidence.lastSuccessAt,ago(25));
 // A malformed id or SHA is simply left out (never passed through).
 const w2=world();setRuns(w2,'fetch-identity.yml',[{...R(1,'failure'),id:'Jane',headSha:'not-a-sha'},R(13,'failure')]);
 const c2=st(w2,'actions.concerts.fetch_identity.schedule');assert.equal(c2.status,'fail');
 assert.ok(!('latestRunId' in c2.evidence)&&!('latestHeadSha' in c2.evidence));
});
test('evidence is a strict allowlist of fields and values (fail-closed)',()=>{
 assert.throws(()=>safeEvidence({artist:'jane'}),/unsafe_evidence_key:artist/,'an unknown field, even with a harmless-looking value');
 assert.throws(()=>safeEvidence({latestConclusion:'jane'}),/unsafe_evidence_value/,'a lower-case token outside the enum');
 assert.throws(()=>safeEvidence({readProblem:'jane_doe'}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({workflow:'.github/workflows/jane-doe.yml'}),/unsafe_evidence_value/,'only registered producer workflows');
 assert.throws(()=>safeEvidence({latestHeadSha:'abc'}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({latestRunId:-1}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({records:1.5}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({updatedAt:'yesterday'}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({areas:['views','jane']}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({runStatus:'Weird'}),/unsafe_evidence_value/);
 assert.deepEqual(safeEvidence({records:3,feedError:false,budgetPausedUntil:null,updatedAt:'2026-12-01T12:00:00.000Z',workflow:'.github/workflows/update-events.yml',
  latestRunId:42,latestHeadSha:SHA,runStatus:'SUCCESS',areas:['views']}),
  {records:3,feedError:false,budgetPausedUntil:null,updatedAt:'2026-12-01T12:00:00.000Z',workflow:'.github/workflows/update-events.yml',latestRunId:42,latestHeadSha:SHA,runStatus:'SUCCESS',areas:['views']});
});

// ---------- 3. malformed data is unknown, never a crash and never ok ----------
test('valid JSON with nulls, wrong types, missing metadata, invalid or future dates: unknown with the problem',()=>{
 const cases=[
  ['concerts:data/recommendations.json',j=>{j.meta=null},'discovery.run','metadata_missing'],
  ['concerts:data/recommendations.json',j=>{j.meta.crawl.daysTotal='549'},'discovery.run','wrong_type'],
  ['concerts:data/recommendations.json',j=>{j.meta.crawl.daysMissing=999},'discovery.run','wrong_type'],
  ['concerts:data/recommendations.json',j=>{j.meta.runStatus=7},'discovery.run','wrong_type'],
  ['concerts:data/recommendations.json',j=>{j.meta.lastUpdated='not a date'},'freshness.discovery','timestamp_invalid'],
  ['concerts:data/recommendations.json',j=>{j.meta.lastUpdated=ago(-48)},'freshness.discovery','timestamp_in_future'],
  ['concerts:data/recommendations.json',j=>{j.meta.lastUpdated='1999-01-01T00:00:00Z'},'freshness.discovery','timestamp_invalid'],
  ['concerts:data/recommendations.json',j=>{delete j.meta.lastUpdated},'freshness.discovery','timestamp_missing'],
  ['concerts:data/identity.json',j=>{j.topArtistsOverall=null},'lastfm.identity','metadata_missing'],
  ['concerts:data/identity.json',j=>{j.meta.artistCountsComplete='yes'},'lastfm.identity','wrong_type'],
  ['concerts:data/listening-timeseries.json',j=>{j.meta.weeksFetched=-1},'lastfm.history','wrong_type'],
  ['concerts:data/listening-timeseries.json',j=>{j.meta.weeksFetched=99},'lastfm.history','wrong_type'],
  ['concerts:data/ticketswap-credits.json',j=>{j.remaining=null},'tickets.ticketswap','metadata_missing'],
  ['concerts:data/ticketswap-credits.json',j=>{j.blockedUntil='soon'},'tickets.ticketswap','timestamp_invalid'],
  ['concerts:data/official-ticket-offers.json',j=>{j.providerBackoff={'x.example':'tomorrow'}},'tickets.official','timestamp_invalid'],
  ['concerts:data/official-ticket-offers.json',j=>{j.providerBackoff=[1]},'tickets.official','wrong_type'],
  ['concerts:data/setlists.json',j=>{j.meta.errors=null},'setlists.archive','metadata_missing'],
  ['concerts:data/setlists.json',j=>{j.meta.stoppedReason=5},'setlists.archive','wrong_type'],
  ['concerts:data/warmup-setlists.json',j=>{j.meta.checked=1.5},'setlists.warmup','wrong_type'],
  ['concerts:data/archive.json',j=>{j.meta.totalConcerts='2'},'data.archive','wrong_type'],
  ['concerts:data/archive.json',j=>{j.concerts=null},'data.archive','metadata_missing'],
  ['friends:data/events.json',j=>{j.coverage.countries='NL'},'friends.coverage','wrong_type'],
  ['friends:data/events.json',j=>{j.updatedAt=ago(-30)},'friends.coverage','timestamp_in_future'],
  ['friends:data/source-audit.json',j=>{j.sources=null},'friends.coverage','metadata_missing']];
 for(const [key,mutate,cid,problem] of cases){
  const w=world();mutate(w.files[key].json);
  const c=st(w,cid);assert.equal(c.status,'unknown',cid+' '+problem);assert.equal(c.reason,'malformed_data');assert.deepEqual(c.evidence,{problem},cid);
 }
 // A JSON root that is not an object, and rows that are null, never crash.
 for(const root of [null,[],'text',42]){const w=world();w.files['concerts:data/setlists.json'].json=root;
  assert.equal(st(w,'setlists.archive').status,'unknown');assert.equal(st(w,'freshness.setlists').status,'unknown')}
 const w=world();w.files['concerts:data/planned.json'].json.concerts.push(null,{id:{x:1},date:['x'],artist:null});
 const c=st(w,'data.planned');assert.equal(c.status,'warning');assert.equal(c.evidence.missingRequired,2);
 const w2=world();setRuns(w2,'fetch-identity.yml',[{event:'schedule',status:'completed',conclusion:'failure',createdAt:'garbage'},null,R(3)]);
 assert.equal(st(w2,'actions.concerts.fetch_identity.schedule').status,'ok','malformed run rows are dropped, not trusted');
});

// ---------- 5. coverage history is not tested without a trusted previous snapshot ----------
test('Friends coverage: history is "not_tested" unless a trusted previous snapshot is given',()=>{
 let w=world();let c=st(w,'friends.coverage');assert.equal(c.status,'ok');assert.equal(c.evidence.coverageHistory,'not_tested');assert.ok(!('previousEvents' in c.evidence));
 w=world();w.previous={friendsEvents:200};c=st(w,'friends.coverage');assert.equal(c.evidence.coverageHistory,'compared');assert.equal(c.status,'warning');assert.equal(c.evidence.previousEvents,200);
 w=world();w.previous={friendsEvents:'lots'};assert.equal(st(w,'friends.coverage').evidence.coverageHistory,'not_tested');
 w=world();w.files['friends:data/events.json'].json.events=[];assert.equal(st(w,'friends.coverage').status,'fail');
 w=world();w.files['friends:data/source-audit.json'].json.imageCoverageByCountry.GR.events=0;assert.equal(st(w,'friends.coverage').evidence.countriesWithoutEvents,1);
 w=world();w.files['friends:data/events.json'].json.coverage.greeceFeedError='Synthetic upstream message';
 c=st(w,'friends.coverage');assert.equal(c.evidence.feedError,true);assert.ok(!JSON.stringify(c).includes('Synthetic upstream'));
 w=world();w.files['friends:data/source-audit.json'].json.catalogUpdatedAt=ago(30);assert.equal(st(w,'friends.coverage').evidence.auditMatchesCatalog,false);
});

// ---------- 6. a schedule from the stored inventory is not verified ----------
test('freshness and schedules from the stored inventory: declared unverified, nothing concluded',()=>{
 const w=world();w.scheduleSource='stored_inventory';
 const rep=evaluateHealth(w);assert.equal(rep.scheduleSource,'stored_inventory');
 const f=check(rep,'freshness.setlists');
 assert.equal(f.status,'unknown');assert.equal(f.reason,'schedule_not_verified');assert.equal(f.evidence.scheduleVerified,false);assert.equal(f.evidence.scheduleFrom,'stored_inventory');
 assert.equal(f.evidence.ageHours,8,'the facts are still shown');
 const s=check(rep,'actions.concerts.fetch_setlists.schedule');assert.equal(s.status,'unknown');assert.equal(s.reason,'schedule_not_verified');
 assert.equal(check(rep,'actions.concerts.fetch_setlists.runs').status,'ok','run outcomes do not depend on the schedule');
 const v=check(evaluateHealth(world()),'freshness.setlists');assert.equal(v.evidence.scheduleVerified,true);assert.equal(v.evidence.scheduleFrom,'checkouts');
});

// ---------- the other checks (unchanged rules) ----------
test('freshness: ok, stale, warning (producer ran, nothing new), unknown (unreadable, no schedule)',()=>{
 let w=world();assert.equal(st(w,'freshness.setlists').status,'ok');
 w=world();w.files['concerts:data/setlists.json'].json.meta.lastUpdated=ago(60);setRuns(w,'fetch-setlists.yml',[]);
 let c=st(w,'freshness.setlists');assert.equal(c.status,'stale');assert.equal(c.reason,'data_older_than_two_intervals');
 w=world();w.files['concerts:data/setlists.json'].json.meta.lastUpdated=ago(60);
 c=st(w,'freshness.setlists');assert.equal(c.status,'warning');assert.equal(c.reason,'producer_ran_data_not_updated');
 w=world();w.files['concerts:data/setlists.json']={ok:false,reason:'symlink'};
 c=st(w,'freshness.setlists');assert.equal(c.status,'unknown');assert.deepEqual(c.evidence,{readProblem:'symlink'},'unreadable is unknown, never fail');
 w=world();w.inventory.concerts.workflows=w.inventory.concerts.workflows.filter(x=>!x.file.endsWith('fetch-setlists.yml'));
 assert.equal(st(w,'freshness.setlists').reason,'no_measurable_schedule');
});
test('concert discovery, Last.fm/Self, tickets, setlists: each state',()=>{
 const m=w=>w.files['concerts:data/recommendations.json'].json.meta;
 let w=world();m(w).crawl.daysMissing=3;assert.equal(st(w,'discovery.run').reason,'partial_run');
 w=world();m(w).crawl.daysMissing=300;assert.equal(st(w,'discovery.run').reason,'most_days_missing');
 w=world();m(w).runStatus='FAILED';assert.equal(st(w,'discovery.run').status,'fail');
 w=world();m(w).runStatus='Weird status';let c=st(w,'discovery.run');assert.equal(c.status,'warning');assert.equal(c.evidence.runStatus,'OTHER');
 w=world();w.files['concerts:data/recommendations.json'].json.concerts=[];assert.equal(st(w,'discovery.run').reason,'no_recommendations');
 w=world();w.files['concerts:data/identity.json'].json.meta.artistCountsComplete=false;assert.equal(st(w,'lastfm.identity').reason,'artist_counts_incomplete');
 w=world();w.files['concerts:data/identity.json'].json.topArtistsOverall=[];assert.equal(st(w,'lastfm.identity').status,'fail');
 w=world();w.files['concerts:data/listening-timeseries.json'].json.meta.weeksFetched=8;assert.equal(st(w,'lastfm.history').reason,'history_incomplete');
 w=world();w.files['concerts:data/ticketswap-credits.json'].json.blockedUntil=T+3600000;assert.equal(st(w,'tickets.ticketswap').reason,'budget_paused');
 w=world();w.files['concerts:data/ticketswap-credits.json'].json.remaining=0;assert.equal(st(w,'tickets.ticketswap').reason,'credits_exhausted');
 w=world();w.files['concerts:data/official-ticket-offers.json'].json.providerBackoff={'a.example':T+5000,'b.example':T-5000};
 c=st(w,'tickets.official');assert.equal(c.evidence.providersBackingOff,1);assert.ok(!JSON.stringify(c).includes('a.example'));
 w=world();w.files['concerts:data/setlists.json'].json.meta.errors=3;assert.equal(st(w,'setlists.archive').reason,'some_lookups_failed');
 w=world();w.files['concerts:data/setlists.json'].json.meta.stoppedReason='rate_limited';c=st(w,'setlists.archive');assert.equal(c.evidence.stopped,true);
 assert.ok(!JSON.stringify(c).includes('rate_limited'));
 w=world();w.files['concerts:data/setlists.json'].json.meta.errors=60;assert.equal(st(w,'setlists.archive').status,'fail');
 w=world();w.files['concerts:data/warmup-setlists.json'].json.meta.errors=1;assert.equal(st(w,'setlists.warmup').status,'warning');
 w=world();w.files['concerts:data/ticketswap.json']={ok:false,reason:'missing'};assert.equal(st(w,'tickets.ticketswap').status,'unknown');
});
test('duplicates and completeness: counts only',()=>{
 let w=world();assert.deepEqual(st(w,'data.archive').evidence,{records:2,duplicateIds:0,duplicateEvents:0,missingRequired:0,declaredTotal:2,countMismatch:false});
 w=world();w.files['concerts:data/archive.json'].json.concerts.push({id:'a1',date:'2022-01-01',artist:'Synthetic',venue:'V9'});
 let c=st(w,'data.archive');assert.equal(c.status,'warning');assert.equal(c.evidence.duplicateIds,1);assert.equal(c.evidence.countMismatch,true);
 w=world();const ev=w.files['friends:data/events.json'].json.events;ev.push({...ev[0],id:'d1'},{...ev[1],id:'d2'},{...ev[2],id:'d3'});
 assert.equal(st(w,'data.friends_events').evidence.duplicateEvents,3);
 w=world();w.files['friends:data/events.json'].json.events.push({...w.files['friends:data/events.json'].json.events[0],id:'x'});
 assert.equal(st(w,'data.friends_events').status,'ok','1 in 101 tolerated, still counted');
});
test('inventory drift: current, out of date (warning), not comparable (unknown)',()=>{
 let w=world();w.drift={valid:true,drift:[{repo:'concerts',area:'views',change:'added',id:'panel-radio'},{repo:'concerts',area:'hosts.client',change:'added',id:'x.example'}]};
 const c=st(w,'knowledge.drift');assert.equal(c.status,'warning');assert.deepEqual(c.evidence,{changes:2,areas:['hosts_client','views']});
 w=world();w.drift={valid:false,reason:'current_incomplete',drift:[]};assert.deepEqual(st(w,'knowledge.drift').evidence,{why:'current_incomplete'});
 w=world();w.drift={valid:false,reason:'Jane Doe',drift:[]};assert.deepEqual(st(w,'knowledge.drift').evidence,{why:'not_run'});
});
test('privacy: no name in the whole report; a bad "now" is refused',()=>{
 const text=JSON.stringify(evaluateHealth(world()));
 for(const v of ['Synthetic Band','Synthetic Artist','Jane Synthetic','synthetic-private-user','Synthetic Hall','Artist 1','Venue 1','synthetic-vendor'])assert.ok(!text.includes(v),'leak: '+v);
 assert.throws(()=>evaluateHealth({...world(),now:'not a date'}),/now_required/);
});

// ---------- collector ----------
const FIX=path.join(__dirname,'fixtures','listening-inventory');
const git=(dir,...a)=>execFileSync('git',['-C',dir,'-c','user.name=Synthetic','-c','user.email=synthetic@example.invalid','-c','commit.gpgsign=false',...a],{encoding:'utf8'}).trim();
function repos(){
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'luna-health-'));fs.cpSync(FIX,d,{recursive:true});
 for(const [k,url] of [['concerts','https://github.com/mr-tanq/concerts'],['friends','https://github.com/mr-tanq/listening-mirror-friends']]){
  const r=path.join(d,k);git(r,'init','-q');git(r,'add','-A');git(r,'commit','-q','-m','s');git(r,'remote','add','origin',url)}
 return d;
}
const apiRuns=async(url,o)=>({ok:true,status:200,json:async()=>({workflow_runs:[{id:77,head_sha:SHA,event:'schedule',head_branch:'main',status:'completed',conclusion:'success',created_at:ago(2)},
 {id:78,head_sha:SHA,event:'pull_request',head_branch:'feature',status:'completed',conclusion:'failure',created_at:ago(1)}]})});
test('collector: registry producers only, GET api.github.com only, run ids kept, coverage history not tested',async()=>{
 const d=repos(),calls=[];
 const fetcher=async(url,o)=>{calls.push({url,method:o.method,auth:o.headers.Authorization||null});return apiRuns(url,o)};
 const stored=path.join(d,'stored.json');
 const {buildInventory}=require('../server/project-knowledge/listening-inventory.cjs');
 fs.writeFileSync(stored,JSON.stringify(buildInventory({concerts:{dir:path.join(d,'concerts'),sha:git(path.join(d,'concerts'),'rev-parse','HEAD')},friends:{dir:path.join(d,'friends'),sha:git(path.join(d,'friends'),'rev-parse','HEAD')}})));
 const rep=await collect({concerts:path.join(d,'concerts'),friends:path.join(d,'friends'),inventoryPath:stored,now:NOW,fetcher,token:'synthetic-token'});
 assert.equal(rep.sources.concerts.proven,true);assert.equal(rep.scheduleSource,'checkouts');
 assert.ok(calls.every(c=>c.method==='GET'&&c.url.startsWith('https://api.github.com/repos/mr-tanq/')&&c.auth==='Bearer synthetic-token'));
 assert.deepEqual(calls.map(c=>c.url.split('/workflows/')[1].split('/')[0]).sort(),
  [...Object.keys(PRODUCERS.concerts),...Object.keys(PRODUCERS.friends)].sort(),'exactly the registered producers');
 const runs=check(rep,'actions.concerts.refresh_official_tickets.runs');
 assert.equal(runs.status,'ok');assert.equal(runs.evidence.latestRunId,77);assert.equal(runs.evidence.latestHeadSha,SHA);
 assert.equal(check(rep,'actions.friends.update_events.schedule').reason,'schedule_running');
 assert.equal(check(rep,'friends.coverage').status,'unknown','the fixture has no source audit: unknown, not failed');
 assert.ok(!JSON.stringify(rep).includes('synthetic-token'));
 // The fixture's freshness schedules come from the proven checkouts: verified.
 assert.equal(check(rep,'freshness.discovery').evidence.scheduleFrom,'checkouts');
 // A dirty checkout is not trusted: its checks are unknown, the report is still produced.
 fs.writeFileSync(path.join(d,'concerts','data','local.json'),'{}');
 const rep2=await collect({concerts:path.join(d,'concerts'),friends:path.join(d,'friends'),inventoryPath:stored,now:NOW,fetcher});
 assert.equal(rep2.sources.concerts.proven,false);assert.equal(rep2.scheduleSource,'stored_inventory');
 assert.deepEqual(check(rep2,'discovery.run').evidence,{readProblem:'checkout_unproven'});
 assert.equal(check(rep2,'actions.concerts.discover_concerts.schedule').reason,'schedule_not_verified');
 assert.equal(rep2.summary.fail,0,'nothing that could not be read is reported as a failure');
 assert.match(summaryMarkdown(rep2),/^## Luna data health\n\nok \d+ · warning \d+ · fail 0 · stale \d+ · unknown \d+/);
});
test('collector: an incomplete current inventory falls back to the stored one and says so',async()=>{
 const d=repos(),C=path.join(d,'concerts');
 const {buildInventory}=require('../server/project-knowledge/listening-inventory.cjs');
 const stored=path.join(d,'stored.json');
 fs.writeFileSync(stored,JSON.stringify(buildInventory({concerts:{dir:C,sha:git(C,'rev-parse','HEAD')},friends:{dir:path.join(d,'friends'),sha:git(path.join(d,'friends'),'rev-parse','HEAD')}})));
 fs.symlinkSync('/etc',path.join(C,'js','linked.js'));git(C,'add','-A');git(C,'commit','-q','-m','link');// committed: clean, but the inventory is incomplete
 const rep=await collect({concerts:C,friends:path.join(d,'friends'),inventoryPath:stored,now:NOW,fetcher:apiRuns});
 assert.equal(rep.sources.concerts.proven,true);assert.equal(rep.scheduleSource,'stored_inventory');
 assert.equal(check(rep,'knowledge.drift').status,'unknown');
 for(const c of rep.checks.filter(x=>x.id.startsWith('freshness.')&&x.evidence.scheduleFrom))assert.equal(c.evidence.scheduleVerified,false,c.id);
 assert.equal(check(rep,'actions.concerts.discover_concerts.schedule').reason,'schedule_not_verified');
});
test('collector: API errors become unknown with a code; redirects refused; no other host; errors exit 2 with a code only',async()=>{
 let seen;const f=async(url,o)=>{seen=o;return {ok:false,status:403,json:async()=>({message:'Synthetic message'})}};
 assert.deepEqual(await fetchRuns(f,'mr-tanq/concerts','.github/workflows/x.yml',''),{ok:false,reason:'http_403'});
 assert.equal(seen.redirect,'error');assert.equal(seen.method,'GET');assert.equal(seen.headers.Authorization,undefined);
 assert.deepEqual(await fetchRuns(async()=>{throw Error('down')},'mr-tanq/concerts','x.yml',''),{ok:false,reason:'network_error'});
 assert.deepEqual(await fetchRuns(async()=>({ok:true,json:async()=>({})}),'mr-tanq/concerts','x.yml',''),{ok:false,reason:'invalid_response'});
 const src=fs.readFileSync(path.join(__dirname,'..','scripts','listening-health.cjs'),'utf8');
 assert.deepEqual([...new Set([...src.matchAll(/https:\/\/[a-z0-9.-]+/g)].map(m=>m[0]))],['https://api.github.com']);
 assert.doesNotMatch(src,/method:'(POST|PUT|PATCH|DELETE)'|copilot|child_process|previous:/i,'the collector never passes a previous snapshot');
 assert.match(src,/health_failed: /);
});
test('the Actions workflow: manual + one daily schedule gated OFF by a variable; read-only, without secrets or AI',()=>{
 const y=fs.readFileSync(path.join(__dirname,'..','.github','workflows','luna-data-health.yml'),'utf8');
 assert.match(y,/^on:\n  workflow_dispatch: \{\}\n  schedule:\n    - cron: '17 5 \* \* \*'\npermissions:\n  contents: read\n/m,'manual dispatch kept; exactly one daily schedule');
 assert.equal([...y.matchAll(/cron:/g)].length,1);
 // the only job runs on a schedule ONLY when the owner turned the variable on (kill switch 1)
 assert.match(y,/jobs:\n  health:\n    if: github\.event_name == 'workflow_dispatch' \|\| vars\.LUNA_SCHEDULED_REPORTS == 'on'\n    runs-on:/);
 assert.equal([...y.matchAll(/^  [a-z-]+:\n    (if|runs-on)/gm)].length,1,'one job');
 assert.doesNotMatch(y,/pull_request|push:|workflow_run|secrets\.|write|copilot|issues:|actions: write/i);
 assert.equal([...y.matchAll(/persist-credentials: false/g)].length,3);
 assert.match(y,/GITHUB_TOKEN: \$\{\{ github\.token \}\}/);assert.match(y,/retention-days: 7/);
});
