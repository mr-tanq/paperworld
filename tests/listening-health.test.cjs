'use strict';
// Luna 2.0, L2: Listening Mirror Data Health. Synthetic data only; no AI; no schedule.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {evaluateHealth,maxGapMinutes,parseCron,safeEvidence,REPORT_SCHEMA}=require('../server/project-knowledge/listening-health.cjs');
const {collect,fetchRuns,summaryMarkdown}=require('../scripts/listening-health.cjs');
const NOW='2026-12-01T12:00:00.000Z',T=Date.parse(NOW);
const ago=h=>new Date(T-h*3600000).toISOString();
const W=(file,schedules=[],extra={})=>({file:'.github/workflows/'+file,name:file,triggers:schedules.length?['schedule']:['workflow_dispatch'],schedules,declaredPermissions:{contents:'write'},secrets:[],...extra});
// A healthy synthetic world; each test breaks one thing.
function world(){
 const inventory={schema:'x',complete:true,
  concerts:{complete:true,workflows:[W('discover-concerts.yml',['0 13,19 * * *']),W('discover-concerts-full.yml',['0 7 * * *']),W('fetch-identity.yml',['15 6,18 * * *']),
   W('fetch-listening-history.yml',['30 4 * * 1']),W('fetch-setlists.yml',['0 4 * * *']),W('fetch-warmup-setlists.yml',['25 4 * * *']),
   W('enrich-concert-schedules.yml',['17,47 * * * *']),W('refresh-ticketswap.yml',[],{triggers:['push','workflow_dispatch']}),W('tests.yml',[],{triggers:['push'],declaredPermissions:{contents:'read'}})]},
  friends:{complete:true,workflows:[W('update-events.yml',['19 5 * * *'])]}};
 const files={
  'concerts:data/recommendations.json':{ok:true,json:{meta:{lastUpdated:ago(3),runStatus:'SUCCESS',crawl:{daysTotal:549,daysMissing:0,daysStale:0,concertsFailed:0},festivals:{monthsMissing:0,editionsFailed:0}},
   concerts:[{id:'r1',date:'2026-12-10',artist:'Synthetic Band',venue:'Synthetic Hall'}]}},
  'concerts:data/identity.json':{ok:true,json:{meta:{lastUpdated:ago(5),lastfmUser:'synthetic-private-user',artistCountsComplete:true},topArtistsOverall:[{name:'Synthetic Artist'}]}},
  'concerts:data/listening-timeseries.json':{ok:true,json:{meta:{lastUpdated:ago(30),weeksFetched:10,weeksAvailable:10,backfillComplete:true}}},
  'concerts:data/setlists.json':{ok:true,json:{meta:{lastUpdated:ago(8),checked:100,withSetlist:80,errors:0,remaining:0,stoppedReason:null}}},
  'concerts:data/warmup-setlists.json':{ok:true,json:{meta:{updatedAt:ago(8),checked:3,errors:0,pending:0}}},
  'concerts:data/ticketswap.json':{ok:true,json:{entries:{a:{},b:{}},updatedAt:ago(40)}},
  'concerts:data/ticketswap-credits.json':{ok:true,json:{remaining:100,blockedUntil:0}},
  'concerts:data/official-ticket-offers.json':{ok:true,json:{entries:[{}, {}],providerBackoff:{'synthetic-vendor.example':T-1000}}},
  'concerts:data/archive.json':{ok:true,json:{meta:{totalConcerts:2},concerts:[{id:'a1',date:'2020-01-01',artist:'Jane Synthetic',venue:'V1'},{id:'a2',date:'2021-01-01',artist:'John Synthetic',venue:'V2'}]}},
  'concerts:data/planned.json':{ok:true,json:{concerts:[{id:'p1',date:'2026-12-20',artist:'Synthetic Band',venue:'V3'}]}},
  'friends:data/events.json':{ok:true,json:{updatedAt:ago(6),events:Array.from({length:100},(_,i)=>({id:'e'+i,date:'2026-12-'+String(1+i%28).padStart(2,'0'),artist:'Artist '+i,venue:'Venue '+i})),
   coverage:{countries:['NL','GR'],greeceFeedError:''}}},
  'friends:data/source-audit.json':{ok:true,json:{catalogUpdatedAt:ago(6),totalPublished:100,imageCoverageByCountry:{NL:{events:60},GR:{events:40}},sources:{a:{},b:{}}}}};
 files['friends:data/source-audit.json'].json.catalogUpdatedAt=files['friends:data/events.json'].json.updatedAt;
 const ok=(h)=>({ok:true,runs:[{event:'schedule',status:'completed',conclusion:'success',createdAt:ago(h)}]});
 const runs={
  'concerts:.github/workflows/discover-concerts.yml':ok(3),'concerts:.github/workflows/discover-concerts-full.yml':ok(5),'concerts:.github/workflows/fetch-identity.yml':ok(5),
  'concerts:.github/workflows/fetch-listening-history.yml':ok(30),'concerts:.github/workflows/fetch-setlists.yml':ok(8),'concerts:.github/workflows/fetch-warmup-setlists.yml':ok(8),
  'concerts:.github/workflows/enrich-concert-schedules.yml':ok(0.3),'concerts:.github/workflows/refresh-ticketswap.yml':ok(40),
  'friends:.github/workflows/update-events.yml':ok(6)};
 return {now:NOW,inventory,files,runs,drift:{valid:true,drift:[]}};
}
const check=(rep,id)=>{const c=rep.checks.find(x=>x.id===id);assert.ok(c,'missing check '+id);return c};
const st=(w,id)=>check(evaluateHealth(w),id);

test('a healthy world: every check ok, one report schema, a summary that adds up',()=>{
 const rep=evaluateHealth(world());
 assert.equal(rep.schema,REPORT_SCHEMA);assert.equal(rep.generatedAt,NOW);
 assert.deepEqual(rep.checks.filter(c=>c.status!=='ok').map(c=>c.id+':'+c.reason),[]);
 assert.equal(rep.summary.ok,rep.checks.length);
 assert.ok(!rep.checks.some(c=>c.id==='actions.concerts.tests'),'a read-only test workflow is not a data producer');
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
test('freshness: ok, stale, warning (producer ran, nothing new), unknown (unreadable, no timestamp, no schedule)',()=>{
 let w=world();assert.equal(st(w,'freshness.setlists').status,'ok');
 w=world();w.files['concerts:data/setlists.json'].json.meta.lastUpdated=ago(60);w.runs['concerts:.github/workflows/fetch-setlists.yml']={ok:true,runs:[]};
 let c=st(w,'freshness.setlists');assert.equal(c.status,'stale');assert.equal(c.reason,'data_older_than_two_intervals');
 assert.deepEqual(c.evidence,{updatedAt:ago(60),ageHours:60,scheduleGapHours:24,staleAfterHours:48.5});
 w=world();w.files['concerts:data/setlists.json'].json.meta.lastUpdated=ago(60);
 c=st(w,'freshness.setlists');assert.equal(c.status,'warning');assert.equal(c.reason,'producer_ran_data_not_updated');assert.equal(c.evidence.lastSuccessfulRunAt,ago(8));
 w=world();w.files['concerts:data/setlists.json']={ok:false,reason:'symlink'};
 c=st(w,'freshness.setlists');assert.equal(c.status,'unknown');assert.deepEqual(c.evidence,{readProblem:'symlink'},'unreadable is unknown, never fail');
 w=world();delete w.files['concerts:data/setlists.json'].json.meta.lastUpdated;assert.equal(st(w,'freshness.setlists').reason,'timestamp_missing');
 w=world();w.inventory.concerts.workflows=w.inventory.concerts.workflows.filter(x=>!x.file.endsWith('fetch-setlists.yml'));
 assert.equal(st(w,'freshness.setlists').reason,'no_measurable_schedule');
});
test('GitHub Actions: one failure = warning, two in a row = fail, not running = stale, unreadable runs = unknown',()=>{
 const F=(h,c='failure')=>({event:'schedule',status:'completed',conclusion:c,createdAt:ago(h)});
 let w=world();w.runs['concerts:.github/workflows/fetch-identity.yml']={ok:true,runs:[F(1),{...F(13),conclusion:'success'}]};
 let c=st(w,'actions.concerts.fetch_identity');assert.equal(c.status,'warning');assert.equal(c.reason,'latest_run_failed_once');assert.equal(c.evidence.consecutiveFailures,1);
 w=world();w.runs['concerts:.github/workflows/fetch-identity.yml']={ok:true,runs:[F(1),F(13,'timed_out'),{...F(25),conclusion:'success'}]};
 c=st(w,'actions.concerts.fetch_identity');assert.equal(c.status,'fail');assert.equal(c.reason,'consecutive_failed_runs');assert.equal(c.evidence.lastSuccessAt,ago(25));
 w=world();w.runs['concerts:.github/workflows/fetch-identity.yml']={ok:true,runs:[{...F(1),conclusion:'cancelled'}]};
 assert.equal(st(w,'actions.concerts.fetch_identity').reason,'latest_run_not_successful');
 w=world();w.runs['concerts:.github/workflows/fetch-identity.yml']={ok:true,runs:[{...F(40),conclusion:'success'}]};
 c=st(w,'actions.concerts.fetch_identity');assert.equal(c.status,'stale');assert.equal(c.reason,'schedule_not_running');
 w=world();w.runs['concerts:.github/workflows/fetch-identity.yml']={ok:true,runs:[]};assert.equal(st(w,'actions.concerts.fetch_identity').status,'stale');
 w=world();w.runs['concerts:.github/workflows/refresh-ticketswap.yml']={ok:true,runs:[]};
 assert.equal(st(w,'actions.concerts.refresh_ticketswap').status,'unknown','an event-driven workflow with no runs is not judged');
 w=world();w.runs['concerts:.github/workflows/fetch-identity.yml']={ok:false,reason:'http_403'};
 c=st(w,'actions.concerts.fetch_identity');assert.equal(c.status,'unknown');assert.deepEqual(c.evidence,{workflow:'.github/workflows/fetch-identity.yml',readProblem:'http_403'});
 w=world();w.runs['concerts:.github/workflows/fetch-identity.yml']={ok:true,runs:[{...F(1),status:'in_progress',conclusion:null},{...F(5),conclusion:'success'}]};
 assert.equal(st(w,'actions.concerts.fetch_identity').status,'ok','a run still going is not judged');
 // Very frequent schedules: GitHub delays them; a warning until a whole day passes.
 w=world();w.runs['concerts:.github/workflows/enrich-concert-schedules.yml']={ok:true,runs:[{...F(7),conclusion:'success'}]};
 c=st(w,'actions.concerts.enrich_concert_schedules');assert.equal(c.status,'warning');assert.equal(c.reason,'schedule_runs_less_often_than_declared');
 w=world();w.runs['concerts:.github/workflows/enrich-concert-schedules.yml']={ok:true,runs:[{...F(30),conclusion:'success'}]};
 assert.equal(st(w,'actions.concerts.enrich_concert_schedules').status,'stale');
 w=world();w.inventory=null;assert.equal(st(w,'actions.concerts').reason,'inventory_missing');
});
test('concert discovery: complete, partial (warning), mostly missing or failed (fail), no report (unknown)',()=>{
 let w=world();assert.equal(st(w,'discovery.run').reason,'run_complete');
 const m=()=>w.files['concerts:data/recommendations.json'].json.meta;
 w=world();m().crawl.daysMissing=3;let c=st(w,'discovery.run');assert.equal(c.status,'warning');assert.equal(c.reason,'partial_run');assert.equal(c.evidence.daysMissing,3);
 w=world();m().festivals.editionsFailed=1;assert.equal(st(w,'discovery.run').status,'warning');
 w=world();m().crawl.daysMissing=300;assert.equal(st(w,'discovery.run').reason,'most_days_missing');
 w=world();m().runStatus='FAILED';assert.equal(st(w,'discovery.run').status,'fail');
 w=world();m().runStatus='Weird status';c=st(w,'discovery.run');assert.equal(c.status,'warning');assert.equal(c.evidence.runStatus,'OTHER','an unknown status value never reaches the report');
 w=world();w.files['concerts:data/recommendations.json'].json.concerts=[];assert.equal(st(w,'discovery.run').reason,'no_recommendations');
 w=world();delete m().runStatus;assert.equal(st(w,'discovery.run').status,'unknown');
 w=world();w.files['concerts:data/recommendations.json']={ok:false,reason:'invalid_json'};assert.equal(st(w,'discovery.run').status,'unknown');
});
test('Last.fm and Self: profile, incomplete counts, empty profile, history backfill',()=>{
 let w=world();assert.equal(st(w,'lastfm.identity').status,'ok');assert.equal(st(w,'lastfm.history').status,'ok');
 w=world();w.files['concerts:data/identity.json'].json.meta.artistCountsComplete=false;assert.equal(st(w,'lastfm.identity').reason,'artist_counts_incomplete');
 w=world();w.files['concerts:data/identity.json'].json.topArtistsOverall=[];assert.equal(st(w,'lastfm.identity').status,'fail');
 w=world();delete w.files['concerts:data/identity.json'].json.topArtistsOverall;assert.equal(st(w,'lastfm.identity').status,'unknown');
 w=world();w.files['concerts:data/listening-timeseries.json'].json.meta.weeksFetched=8;assert.equal(st(w,'lastfm.history').reason,'history_incomplete');
 w=world();w.files['concerts:data/listening-timeseries.json']={ok:false,reason:'missing'};assert.equal(st(w,'lastfm.history').status,'unknown');
});
test('tickets: a paused TicketSwap budget or backing-off provider is a warning, never a failure',()=>{
 let w=world();assert.equal(st(w,'tickets.ticketswap').status,'ok');assert.equal(st(w,'tickets.official').status,'ok');
 w=world();w.files['concerts:data/ticketswap-credits.json'].json.blockedUntil=T+3600000;
 let c=st(w,'tickets.ticketswap');assert.equal(c.reason,'budget_paused');assert.equal(c.evidence.budgetPausedUntil,new Date(T+3600000).toISOString());
 w=world();w.files['concerts:data/ticketswap-credits.json'].json.remaining=0;assert.equal(st(w,'tickets.ticketswap').reason,'credits_exhausted');
 w=world();w.files['concerts:data/official-ticket-offers.json'].json.providerBackoff={'a.example':T+5000,'b.example':T-5000};
 c=st(w,'tickets.official');assert.equal(c.reason,'providers_backing_off');assert.equal(c.evidence.providersBackingOff,1);
 assert.ok(!JSON.stringify(c).includes('a.example'),'provider names are counted, not listed');
 w=world();w.files['concerts:data/ticketswap.json']={ok:false,reason:'missing'};assert.equal(st(w,'tickets.ticketswap').status,'unknown');
});
test('setlists and warm-up setlists: a few errors = warning, most failed = fail, report missing = unknown',()=>{
 const s=w=>w.files['concerts:data/setlists.json'].json.meta;
 let w=world();s(w).errors=3;assert.equal(st(w,'setlists.archive').reason,'some_lookups_failed');
 w=world();s(w).stoppedReason='rate_limited';let c=st(w,'setlists.archive');assert.equal(c.status,'warning');assert.equal(c.evidence.stopped,true);
 assert.ok(!JSON.stringify(c).includes('rate_limited'),'a free-text reason is a boolean in the report');
 w=world();s(w).errors=60;assert.equal(st(w,'setlists.archive').status,'fail');
 w=world();delete s(w).checked;assert.equal(st(w,'setlists.archive').status,'unknown');
 w=world();w.files['concerts:data/warmup-setlists.json'].json.meta.errors=1;assert.equal(st(w,'setlists.warmup').status,'warning');
 w=world();w.files['concerts:data/warmup-setlists.json'].json.meta.errors=3;assert.equal(st(w,'setlists.warmup').status,'fail');
});
test('duplicates and completeness: counts only; duplicate ids, duplicate events, missing fields, a wrong declared total',()=>{
 let w=world();let c=st(w,'data.archive');assert.deepEqual(c.evidence,{records:2,duplicateIds:0,duplicateEvents:0,missingRequired:0,declaredTotal:2,countMismatch:false});
 w=world();w.files['concerts:data/archive.json'].json.concerts.push({id:'a1',date:'2022-01-01',artist:'Synthetic',venue:'V9'});
 c=st(w,'data.archive');assert.equal(c.status,'warning');assert.equal(c.evidence.duplicateIds,1);assert.equal(c.evidence.countMismatch,true);
 w=world();const ev=w.files['friends:data/events.json'].json.events;ev.push({...ev[0],id:'dup1'},{...ev[1],id:'dup2'},{...ev[2],id:'dup3'});
 c=st(w,'data.friends_events');assert.equal(c.status,'warning');assert.equal(c.evidence.duplicateEvents,3);
 w=world();w.files['friends:data/events.json'].json.events.push({...w.files['friends:data/events.json'].json.events[0],id:'only-one'});
 assert.equal(st(w,'data.friends_events').status,'ok','1 duplicate in 101 (under 2%) is tolerated and still counted');
 w=world();w.files['concerts:data/planned.json'].json.concerts.push({id:'p2',artist:'x'});
 c=st(w,'data.planned');assert.equal(c.status,'warning');assert.equal(c.evidence.missingRequired,1);
 w=world();w.files['concerts:data/planned.json'].json={};assert.equal(st(w,'data.planned').reason,'records_missing');
});
test('Friends Edition coverage: an empty catalog fails; a missing country, feed error or drop is a warning',()=>{
 let w=world();assert.equal(st(w,'friends.coverage').status,'ok');
 w=world();w.files['friends:data/events.json'].json.events=[];assert.equal(st(w,'friends.coverage').status,'fail');
 w=world();w.files['friends:data/source-audit.json'].json.imageCoverageByCountry.GR.events=0;
 let c=st(w,'friends.coverage');assert.equal(c.reason,'coverage_degraded');assert.equal(c.evidence.countriesWithoutEvents,1);
 w=world();w.files['friends:data/events.json'].json.coverage.greeceFeedError='Synthetic upstream message';
 c=st(w,'friends.coverage');assert.equal(c.evidence.feedError,true);assert.ok(!JSON.stringify(c).includes('Synthetic upstream'),'raw error text never reaches the report');
 w=world();w.previous={friendsEvents:200};c=evaluateHealth(w).checks.find(x=>x.id==='friends.coverage');assert.equal(c.status,'warning');assert.equal(c.evidence.previousEvents,200);
 w=world();w.files['friends:data/source-audit.json'].json.catalogUpdatedAt=ago(30);assert.equal(st(w,'friends.coverage').evidence.auditMatchesCatalog,false);
 w=world();w.files['friends:data/source-audit.json']={ok:false,reason:'missing'};assert.equal(st(w,'friends.coverage').status,'unknown');
});
test('inventory drift: current, out of date (warning), not comparable (unknown)',()=>{
 let w=world();assert.equal(st(w,'knowledge.drift').status,'ok');
 w=world();w.drift={valid:true,drift:[{repo:'concerts',area:'views',change:'added',id:'panel-radio'},{repo:'concerts',area:'hosts.client',change:'added',id:'x.example'}]};
 const c=st(w,'knowledge.drift');assert.equal(c.status,'warning');assert.deepEqual(c.evidence,{changes:2,areas:['hosts_client','views']});
 assert.ok(!JSON.stringify(c).includes('x.example'),'the drift ids stay in L1 output, not in the report');
 w=world();w.drift={valid:false,reason:'current_incomplete',drift:[]};assert.equal(st(w,'knowledge.drift').status,'unknown');
 w=world();w.drift=null;assert.deepEqual(st(w,'knowledge.drift').evidence,{why:'not_run'});
});
test('privacy: the whole report carries safe aggregates only; unsafe evidence is refused (fail-closed)',()=>{
 const w=world();const text=JSON.stringify(evaluateHealth(w));
 for(const v of ['Synthetic Band','Synthetic Artist','Jane Synthetic','synthetic-private-user','Synthetic Hall','Artist 1','Venue 1','synthetic-vendor'])
  assert.ok(!text.includes(v),'leak: '+v);
 assert.throws(()=>safeEvidence({artist:'Synthetic Band'}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({note:'a free text sentence'}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({'bad key':1}),/unsafe_evidence_key/);
 assert.throws(()=>safeEvidence({nested:{a:1}}),/unsafe_evidence_value/);
 assert.deepEqual(safeEvidence({count:3,flag:true,none:null,at:'2026-12-01T12:00:00.000Z',workflow:'.github/workflows/x.yml',reason:'some_code',status:'SUCCESS'}),
  {count:3,flag:true,none:null,at:'2026-12-01T12:00:00.000Z',workflow:'.github/workflows/x.yml',reason:'some_code',status:'SUCCESS'});
 assert.throws(()=>evaluateHealth({...w,now:'not a date'}),/now_required/);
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
test('collector: proven checkouts, GET api.github.com only, missing files unknown, unproven checkout unknown; report written',async()=>{
 const d=repos(),calls=[];
 const fetcher=async(url,o)=>{calls.push({url,method:o.method,auth:o.headers.Authorization||null});
  return {ok:true,status:200,json:async()=>({workflow_runs:[{event:'schedule',head_branch:'main',status:'completed',conclusion:'success',created_at:ago(2)},
   {event:'pull_request',head_branch:'feature',status:'completed',conclusion:'failure',created_at:ago(1)}]})}};
 const stored=path.join(d,'stored.json');
 const {buildInventory}=require('../server/project-knowledge/listening-inventory.cjs');
 fs.writeFileSync(stored,JSON.stringify(buildInventory({concerts:{dir:path.join(d,'concerts'),sha:git(path.join(d,'concerts'),'rev-parse','HEAD')},friends:{dir:path.join(d,'friends'),sha:git(path.join(d,'friends'),'rev-parse','HEAD')}})));
 const rep=await collect({concerts:path.join(d,'concerts'),friends:path.join(d,'friends'),inventoryPath:stored,now:NOW,fetcher,token:'synthetic-token'});
 assert.equal(rep.sources.concerts.proven,true);assert.equal(rep.sources.friends.proven,true);assert.equal(rep.sources.inventorySchedulesFrom,'checkouts');
 assert.ok(calls.length>=2&&calls.every(c=>c.method==='GET'&&c.url.startsWith('https://api.github.com/repos/mr-tanq/')&&c.auth==='Bearer synthetic-token'));
 assert.deepEqual(calls.map(c=>c.url.split('/workflows/')[1].split('/')[0]).sort(),['discover.yml','update-events.yml'],'only scheduled or data-writing workflows');
 assert.equal(check(rep,'actions.concerts.discover').status,'ok','pull_request runs on other branches are ignored');
 assert.equal(check(rep,'tickets.ticketswap').status,'unknown','files absent from the checkout are unknown, not failed');
 assert.equal(check(rep,'knowledge.drift').status,'ok');
 assert.ok(!JSON.stringify(rep).includes('synthetic-token'));
 // A dirty checkout is not trusted: its checks are unknown, the report is still produced.
 fs.writeFileSync(path.join(d,'concerts','data','local.json'),'{}');
 const rep2=await collect({concerts:path.join(d,'concerts'),friends:path.join(d,'friends'),inventoryPath:stored,now:NOW,fetcher});
 assert.equal(rep2.sources.concerts.proven,false);assert.equal(rep2.sources.concerts.sha,null);
 assert.equal(check(rep2,'discovery.run').status,'unknown');assert.deepEqual(check(rep2,'discovery.run').evidence,{readProblem:'checkout_unproven'});
 assert.equal(check(rep2,'knowledge.drift').status,'unknown');
 assert.equal(rep2.summary.fail,0,'nothing that could not be read is reported as a failure');
 assert.match(summaryMarkdown(rep2),/^## Luna data health\n\nok \d+ · warning \d+ · fail 0 · stale \d+ · unknown \d+/);
});
test('collector: API errors become unknown with a code; redirects refused; no other host',async()=>{
 let seen;const f=async(url,o)=>{seen=o;return {ok:false,status:403,json:async()=>({message:'Synthetic message'})}};
 assert.deepEqual(await fetchRuns(f,'mr-tanq/concerts','.github/workflows/x.yml',''),{ok:false,reason:'http_403'});
 assert.equal(seen.redirect,'error');assert.equal(seen.method,'GET');assert.equal(seen.headers.Authorization,undefined,'no token: unauthenticated GET');
 assert.deepEqual(await fetchRuns(async()=>{throw Error('down')},'mr-tanq/concerts','x.yml',''),{ok:false,reason:'network_error'});
 assert.deepEqual(await fetchRuns(async()=>({ok:true,json:async()=>({})}),'mr-tanq/concerts','x.yml',''),{ok:false,reason:'invalid_response'});
 const src=fs.readFileSync(path.join(__dirname,'..','scripts','listening-health.cjs'),'utf8');
 assert.deepEqual([...new Set([...src.matchAll(/https:\/\/[a-z0-9.-]+/g)].map(m=>m[0]))],['https://api.github.com']);
 assert.doesNotMatch(src,/method:'(POST|PUT|PATCH|DELETE)'|copilot|child_process/i);
});
test('the Actions workflow is manual only, read-only, without secrets, schedule or AI',()=>{
 const y=fs.readFileSync(path.join(__dirname,'..','.github','workflows','luna-data-health.yml'),'utf8');
 assert.match(y,/^on:\n  workflow_dispatch: \{\}\npermissions:\n  contents: read\n/m);
 assert.doesNotMatch(y,/schedule:|cron:|pull_request|push:|secrets\.|write|copilot|issues:|actions: write/i);
 assert.equal([...y.matchAll(/persist-credentials: false/g)].length,3);
 assert.match(y,/GITHUB_TOKEN: \$\{\{ github\.token \}\}/);assert.match(y,/retention-days: 7/);
 assert.match(y,/repository: mr-tanq\/concerts\n\s+ref: main/);assert.match(y,/repository: mr-tanq\/listening-mirror-friends\n\s+ref: main/);
});
