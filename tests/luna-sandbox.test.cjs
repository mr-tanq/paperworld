'use strict';
// Luna 2.0, L7: Sandbox Inspector — network policy, fake GitHub, fixtures, classification,
// confirmation, coverage, the strict report contract and static safety checks.
// No browser and no network here (the browser test is tests/browser/luna-sandbox.browser.cjs).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const P=require('../server/project-knowledge/sandbox-policy.cjs');
const F=require('../server/project-knowledge/sandbox-fixtures.cjs');
const R=require('../server/project-knowledge/sandbox-report.cjs');
const {createFakeGithub}=require('../server/project-knowledge/sandbox-github.cjs');
const {SCENARIOS}=require('../scripts/luna-sandbox-scenarios.cjs');
const {parseArgs,appFile,stepOutcome,Fail,Absent,summaryMarkdown}=require('../scripts/luna-sandbox.cjs');
const ROOT=path.join(__dirname,'..');
const O=P.SANDBOX_ORIGIN,LM=O+'/concerts/',FE=O+'/listening-mirror-friends/';
const SHA='a'.repeat(40),DIG='sha256:'+'b'.repeat(64);

test('policy: app code and fixtures are answered locally; everything else is denied by category',()=>{
 const d=(url,o={})=>P.decide({url,app:'concerts',...o});
 assert.deepEqual(d(LM),{action:'app_file',path:'index.html',host:'apps.sandbox.invalid'});
 assert.equal(d(O+'/concerts').action,'app_file');
 assert.equal(d(LM+'js/app.js').path,'js/app.js');
 assert.equal(d(LM+'css/x.css').action,'app_file');
 assert.equal(d(LM+'manifest.webmanifest').action,'app_file');
 assert.deepEqual(d(LM+'data/planned.json'),{action:'fixture',path:'data/planned.json',host:'apps.sandbox.invalid'});
 assert.equal(d(LM+'data/setlists/abc.json').action,'fixture');
 assert.equal(d('https://api.github.com/repos/x/y',{method:'PATCH'}).action,'mock_github');
 assert.equal(d('https://raw.githubusercontent.com/mr-tanq/concerts/main/data/planned.json').action,'mock_raw');
 assert.equal(P.decide({url:'https://raw.githubusercontent.com/mr-tanq/concerts/main/data/planned.json',app:'friends'}).reason,'mock_path_not_allowed');
 assert.equal(d('https://fonts.googleapis.com/css2?family=X').action,'stub_font_css');
 assert.equal(d('https://images.sandbox.invalid/a.png').action,'stub_image');
 const deny=[[LM+'js%2F..%2F..%2Fsecret','app_path_not_allowed'],[LM+'.git/config','app_path_not_allowed'],
  [LM+'package.json','app_path_not_allowed'],[LM+'js/app.js',{method:'POST'},'method_not_allowed'],[FE,'outside_app'],[O+'/other/','outside_app'],
  ['http://apps.sandbox.invalid/concerts/','non_https'],['wss://x.example/s','websocket'],['https://accounts.spotify.com/authorize','auth_service'],
  ['https://api.spotify.com/v1/me','auth_service'],['https://github.com/login','auth_service'],['https://abc.supabase.co/rest/v1/x','auth_service'],
  ['https://test-0k.onrender.com/x','auth_service'],['https://example.com/','unknown_host'],['https://fonts.gstatic.com/x.woff2','unknown_host'],
  ['https://raw.githubusercontent.com/mr-tanq/other/main/data/x.json','mock_path_not_allowed'],['https://user:pw@api.github.com/','unknown_host'],
  ['https://apps.sandbox.invalid:8443/concerts/','unknown_host'],['not a url','bad_url']];
 for(const row of deny){const [url,o,reason]=row.length===3?row:[row[0],{},row[1]];
  const r=d(url,o);assert.equal(r.action,'deny',url);assert.equal(r.reason,reason,url);assert.ok(P.DENY.includes(r.reason))}
});

test('app files: only approved code paths, real path re-checked, no symlink to .git/config/credentials/data even inside the checkout',()=>{
 const os=require('node:os');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'sbx-'));
 for(const d of ['js','css','assets','data','.git','config','js/.hidden'])fs.mkdirSync(path.join(dir,d),{recursive:true});
 const w=(p,c='x')=>fs.writeFileSync(path.join(dir,p),c);
 w('index.html','<p>x</p>');w('js/app.js');w('css/a.css');w('data/planned.json','{"real":1}');w('.git/config','[remote]');
 w('config/settings.js');w('.env','TOKEN=x');w('js/.hidden/x.js');w('js/.env');w('js/secrets.js');w('js/api-token.js');w('js/server.pem');
 w('js/data.json','{}');w('package.json','{}');
 const outside=fs.mkdtempSync(path.join(os.tmpdir(),'out-'));fs.writeFileSync(path.join(outside,'s.js'),'x');
 const link=(target,at)=>fs.symlinkSync(target,path.join(dir,at));
 link(path.join(outside,'s.js'),'js/out.js');            // outside the checkout
 link(path.join(dir,'data','planned.json'),'js/data.js'); // the checkout's data/
 link(path.join(dir,'.git','config'),'js/git.js');        // .git inside the checkout
 link(path.join(dir,'config','settings.js'),'js/cfg.js'); // a non-approved folder inside the checkout
 link(path.join(dir,'.env'),'js/env.js');                 // a credential file
 link(path.join(dir,'.git'),'js/gitdir');                 // a directory link
 link(path.join(dir,'js','app.js'),'js/alias.js');        // approved -> approved: allowed
 assert.match(appFile(dir,'index.html').type,/text\/html/);
 assert.match(appFile(dir,'js/app.js').type,/javascript/);
 assert.ok(appFile(dir,'js/alias.js'));
 // ordinary app code whose name merely contains a word like "private" or "keyboard" is served
 w('js/private-ticket-watch.js');w('js/keyboard.js');assert.ok(appFile(dir,'js/private-ticket-watch.js'));assert.ok(appFile(dir,'js/keyboard.js'));
 for(const p of ['js/out.js','js/data.js','js/git.js','js/cfg.js','js/env.js','js/gitdir/config','data/planned.json','.git/config','.env',
  'config/settings.js','js/.hidden/x.js','js/.env','js/secrets.js','js/api-token.js','js/server.pem','js/data.json','package.json','js/missing.js','js','../x.js'])
  assert.equal(appFile(dir,p),null,p);
 assert.equal(P.decide({url:LM+'js/.env',app:'concerts'}).reason,'app_path_not_allowed');
 assert.equal(P.decide({url:LM+'js/.git/config',app:'concerts'}).reason,'app_path_not_allowed');
});

test('fake GitHub: the app commit flow, conflicts like GitHub, other repos and tokens refused, writes logged',()=>{
 const g=F.SANDBOX_GITHUB,fx=F.buildFixtures();
 const fake=createFakeGithub({...g,files:fx.concerts.repo,clock:()=>Date.parse(F.SANDBOX_NOW)});
 const A={authorization:'Bearer '+g.token},api=p=>`https://api.github.com/repos/${g.owner}/${g.repo}${p}`;
 const call=(method,p,body,headers=A)=>{const r=fake.handle({method,url:api(p),headers,body:body&&JSON.stringify(body)});return {...r,json:JSON.parse(r.body)}};
 assert.equal(call('GET','').status,200);
 const head=call('GET','/git/ref/heads/main').json.object.sha;
 const tree=call('GET','/git/commits/'+head).json.tree.sha;
 const c=call('GET','/contents/data/planned.json?ref='+head);
 assert.equal(c.status,200);
 const planned=JSON.parse(Buffer.from(c.json.content,'base64').toString());assert.equal(planned.concerts.length,3);
 planned.concerts.pop();
 const t=call('POST','/git/trees',{base_tree:tree,tree:[{path:'data/planned.json',mode:'100644',type:'blob',content:JSON.stringify(planned)}]});
 assert.equal(t.status,201);
 const cm=call('POST','/git/commits',{message:'chore: unplan x (app)',tree:t.json.sha,parents:[head]});
 assert.equal(call('PATCH','/git/refs/heads/main',{sha:cm.json.sha}).status,200);
 assert.equal(fake.read('data/planned.json').concerts.length,2);
 assert.deepEqual(fake.writes().map(w=>[w.method,w.paths,w.message,w.at]),[['PATCH',['data/planned.json'],'chore: unplan x (app)',F.SANDBOX_NOW]]);
 // a second commit on the old parent is not a fast forward
 const stale=call('POST','/git/commits',{message:'stale',tree:t.json.sha,parents:[head]});
 assert.equal(call('PATCH','/git/refs/heads/main',{sha:stale.json.sha}).status,422);
 // contents PUT with a stale sha conflicts
 assert.equal(call('PUT','/contents/data/planned.json',{message:'m',content:Buffer.from('{}').toString('base64'),sha:c.json.sha}).status,409);
 // non-data paths and invalid JSON are refused in trees
 assert.equal(call('POST','/git/trees',{base_tree:tree,tree:[{path:'js/app.js',mode:'100644',type:'blob',content:'{}'}]}).status,422);
 assert.equal(call('POST','/git/trees',{base_tree:tree,tree:[{path:'data/x.json',mode:'100644',type:'blob',content:'{'}]}).status,422);
 assert.equal(call('GET','',null,{authorization:'Bearer wrong'}).status,401);
 assert.equal(fake.handle({method:'GET',url:'https://api.github.com/repos/mr-tanq/concerts/contents/data/planned.json',headers:A}).status,404);
 assert.equal(fake.writes().length,1);
 assert.ok(fake.log().some(x=>x.reason==='other_repository')&&fake.log().some(x=>x.reason==='bad_credentials')&&fake.log().some(x=>x.kind==='conflict'));
 assert.throws(()=>createFakeGithub({...g,files:{'js/app.js':{}}}),/sandbox_github_path/);
});

test('fixtures: valid, synthetic-only, stable digest; problems are named',()=>{
 const f=F.buildFixtures();
 assert.deepEqual(F.validateFixtures(f),[]);
 assert.equal(F.fixtureDigest(f),F.fixtureDigest(F.buildFixtures()));
 assert.match(F.fixtureDigest(f),/^sha256:[0-9a-f]{64}$/);
 const s=JSON.stringify(f);
 assert.doesNotMatch(s,/mr-tanq\.github\.io|spotify|supabase|ghp_|github_pat_/i);
 const bad=fn=>{const x=F.buildFixtures();fn(x);return F.validateFixtures(x)};
 assert.ok(bad(x=>{x.concerts.repo['data/recommendations.json'].concerts[0].image='https://real-cdn.example/a.jpg'}).includes('not_synthetic'));
 assert.ok(bad(x=>{x.concerts.repo['data/planned.json'].concerts[0].date='2020-01-01'}).includes('concerts_planned_not_upcoming'));
 assert.ok(bad(x=>{x.concerts.repo['data/planned.json'].concerts.forEach(c=>delete c.practical)}).includes('concerts_going_filters_need_both'));
 assert.ok(bad(x=>{x.concerts.github.token='other'}).includes('concerts_github_not_sandbox'));
 assert.ok(bad(x=>{x.friends.storage.saved={}}).includes('friends_storage_needs_going'));
 assert.ok(bad(x=>{delete x.friends.data['data/events.json']}).includes('friends_shape:events'));
 assert.ok(bad(x=>{x.friends.data['data/events.json'].events[0].note='ghp_'+'x'.repeat(30)}).includes('not_synthetic'));
});

test('classification: harness, unsupported, fixture, blocked and app failures stay apart',()=>{
 const st=(kind,status,code)=>({id:'s_'+kind,kind,status,...(code?{code}:{})});
 const ok=[st('fixture','pass'),st('act','pass'),st('check','pass')];
 assert.deepEqual(R.classifyAttempt({steps:ok}),{status:'pass'});
 assert.equal(R.classifyAttempt({steps:ok,harnessError:'navigation_failed'}).status,'harness_error');
 assert.equal(R.classifyAttempt({steps:ok,undecided:1}).code,'policy_bypass_detected');
 assert.equal(R.classifyAttempt({steps:[st('probe','absent','feature_absent:calendar')]}).status,'unsupported');
 assert.equal(R.classifyAttempt({steps:[st('fixture','fail','fixture_x')]}).status,'fixture_failure');
 const appFail=[st('fixture','pass'),st('check','fail','x_wrong')];
 assert.deepEqual(R.classifyAttempt({steps:appFail,fixtureMissing:1}),{status:'fixture_failure',step:'s_check',code:'fixture_missing',appCode:'x_wrong'});
 assert.deepEqual(R.classifyAttempt({steps:appFail,deniedDependencies:2}),{status:'blocked',step:'s_check',code:'dependency_denied',appCode:'x_wrong'});
 assert.equal(R.classifyAttempt({steps:appFail}).status,'app_failure');
});

test('no false pass: zero steps, no check, skipped steps, missing fixtures or denied dependencies are never a pass',()=>{
 const st=(kind,status='pass')=>({id:'s_'+kind,kind,status});
 const ok=[st('fixture'),st('act'),st('check')];
 assert.deepEqual(R.classifyAttempt({steps:[]}),{status:'harness_error',code:'scenario_without_steps'});
 assert.deepEqual(R.classifyAttempt({}),{status:'harness_error',code:'scenario_without_steps'});
 assert.deepEqual(R.classifyAttempt({steps:[st('fixture'),st('act')]}),{status:'harness_error',code:'scenario_without_checks'});
 assert.deepEqual(R.classifyAttempt({steps:[...ok,st('check','skipped')]}),{status:'harness_error',code:'steps_not_run'});
 assert.deepEqual(R.classifyAttempt({steps:ok,fixtureMissing:1}),{status:'fixture_failure',code:'fixture_missing'});
 assert.deepEqual(R.classifyAttempt({steps:ok,deniedDependencies:1}),{status:'blocked',code:'dependency_denied'});
 // and the report contract re-derives it: a stored "pass" with missing fixtures is rejected
 const r=report([result({evidence:evidence({requests:{...REQ,fixture_missing:1}})})]);
 assert.throws(()=>R.validateReport(r),/verdict_mismatch/);
 const r2=report([result({evidence:evidence({requests:{...REQ,denied:1,denied_dependencies:1}})})]);
 assert.throws(()=>R.validateReport(r2),/verdict_mismatch/);
 assert.throws(()=>R.validateReport(report([result({steps:[]})])),/verdict_mismatch/);
 assert.throws(()=>R.validateReport(report([result({steps:[{id:'fixtures_loaded',kind:'fixture',status:'pass'}]})])),/verdict_mismatch/);
 // a denial the scenario provoked on purpose (egress probe) does not block a pass
 assert.equal(R.validateReport(report([result({evidence:evidence({requests:{...REQ,denied:2,denied_expected:2,denied_hosts:[{host:'example.com',reason:'unknown_host',count:2}]}})})])),true);
});

test('confirmation: an app failure needs the same step and code twice',()=>{
 const a={status:'app_failure',step:'x',code:'c',candidate:true};
 assert.deepEqual(R.confirmScenario(a,{...a}),{status:'app_failure',step:'x',code:'c',attempts:2,confirmed:true});
 assert.equal(R.confirmScenario(a,{status:'pass'}).why,'passed_on_second_attempt');
 assert.equal(R.confirmScenario(a,{...a,code:'d'}).why,'different_failure');
 assert.equal(R.confirmScenario(a,{status:'blocked',step:'x',code:'dependency_denied'}).status,'blocked');
 assert.equal(R.confirmScenario(a,null).status,'not_confirmed');
 assert.deepEqual(R.confirmScenario({status:'pass'},null),{status:'pass',attempts:1});
});

test('step outcomes: Fail/Absent/Playwright errors are app-side; plain JS errors are the harness',()=>{
 assert.deepEqual(stepOutcome(new Fail('x_y')),{status:'fail',code:'x_y'});
 assert.deepEqual(stepOutcome(new Absent('feature_absent:x')),{status:'absent',code:'feature_absent:x'});
 assert.deepEqual(stepOutcome(Object.assign(Error('t'),{name:'TimeoutError'})),{status:'fail',code:'step_timeout'});
 assert.deepEqual(stepOutcome(Error('locator.click: Element is not visible')),{status:'fail',code:'step_error'});
 assert.deepEqual(stepOutcome(new TypeError('x is undefined')),{harness:'harness_exception'});
 assert.deepEqual(stepOutcome(Error('something else')),{harness:'harness_exception'});
});

const REQ={app_file:3,fixture:4,fixture_missing:0,mock_github:2,mock_raw:0,stub_font_css:1,stub_image:1,denied:0,denied_expected:0,denied_dependencies:0,undecided:0,denied_hosts:[]};
const repro=(sc='lm.demo',vp='mobile',app='concerts',repo='mr-tanq/concerts',commit=SHA)=>`node scripts/luna-sandbox.cjs --${app} <checkout of ${repo}@${commit.slice(0,12)}> --scenario ${sc} --viewport ${vp} --out sandbox.json`;
const evidence=(o={})=>({appCommit:SHA,fixtureDigest:DIG,clock:F.SANDBOX_NOW,reproduce:repro(),harnessError:null,
 requests:{...REQ},writes:[],storageKeys:['lm_github_config'],pageErrors:0,consoleErrors:0,...o});
const STEPS=[{id:'fixtures_loaded',kind:'fixture',status:'pass'},{id:'shown',kind:'check',status:'pass'}];
const result=(o={})=>({app:'concerts',scenario:'lm.demo',viewport:'mobile',areas:['decisions'],status:'pass',attempts:1,steps:STEPS,evidence:evidence(),...o});
const report=(results,sources={concerts:{repository:'mr-tanq/concerts',commit:SHA,checkoutProven:true}})=>R.buildReport({generatedAt:'2027-03-10T11:00:00.000Z',results,sources,
 sandbox:{clock:F.SANDBOX_NOW,timezone:F.TIMEZONE,fixtureDigest:DIG,network:'default_deny_local_only',viewports:['mobile','desktop']}});
const FAIL=[{id:'fixtures_loaded',kind:'fixture',status:'pass'},{id:'shown',kind:'check',status:'fail',code:'shown_wrong'}];
const shot=n=>({screenshot:`lm.demo-mobile-a${n}.png`,screenshotSha256:'sha256:'+String(n).repeat(64)});
const confirmed=(o={},second={})=>result({status:'app_failure',step:'shown',code:'shown_wrong',attempts:2,confirmed:true,steps:FAIL,
 evidence:evidence({...shot(1),second:{...evidence(),...shot(2),steps:FAIL,...second}}),...o});

test('report: strict contract, coverage per app/area/viewport, provenance, no secrets',()=>{
 const unsupported=result({scenario:'lm.cal_demo',areas:['calendar'],status:'unsupported',step:'calendar_control',code:'feature_absent:calendar',
  steps:[{id:'fixtures_loaded',kind:'fixture',status:'pass'},{id:'calendar_control',kind:'probe',status:'absent',code:'feature_absent:calendar'}],
  evidence:evidence({reproduce:repro('lm.cal_demo')})});
 const ok=report([result(),result({viewport:'desktop',evidence:evidence({reproduce:repro('lm.demo','desktop')})}),unsupported]);
 assert.equal(R.validateReport(ok),true);
 assert.equal(ok.coverage.concerts.decisions.state,'covered');
 assert.equal(ok.coverage.concerts.calendar.state,'unsupported');
 assert.equal(ok.coverage.concerts.settings.state,'not_covered');
 assert.equal(ok.coverage.concerts.decisions.viewports.desktop.pass,1);
 const bad=(results,why,mut=r=>r)=>assert.throws(()=>R.validateReport(mut(report(results))),new RegExp(why));
 bad([result({status:'app_failure',step:'some_step',code:'some_code'})],'app_failure_unconfirmed');
 bad([result({status:'pass',code:'some_code'})],'result_pass_with_failure');
 bad([result({status:'blocked'})],'result_failure_without_code');
 bad([result(),result()],'result_duplicate');
 bad([result({scenario:'xx.y'})],'result_scenario');
 bad([result({scenario:'fe.demo'})],'result_scenario');// a concerts result with a Friends scenario id
 bad([result({evidence:evidence({appCommit:'c'.repeat(40)})})],'evidence_provenance');
 bad([result({evidence:evidence({writes:[{method:'PATCH',kind:'commit',paths:['js/app.js'],message:'chore: plan rec-sandbox-1 (app)',at:F.SANDBOX_NOW}]})})],'evidence_writes');
 bad([result({evidence:evidence({storageKeys:['Bad Key!']})})],'evidence_storage');
 bad([result({evidence:evidence({reproduce:'curl x'})})],'evidence_reproduce');
 bad([result({evidence:evidence({screenshot:'../x.png',screenshotSha256:'sha256:'+'1'.repeat(64)})})],'evidence_screenshot');
 bad([result({evidence:evidence({extra:1})})],'evidence_keys');
 bad([result({why:'ghp_'+'a'.repeat(30)})],'secret_like_content');
 bad([result()],'summary',r=>({...r,summary:{...r.summary,pass:9}}));
 bad([result()],'coverage',r=>({...r,coverage:{}}));
 bad([result()],'source',r=>({...r,sources:{concerts:{repository:'mr-tanq/concerts',commit:SHA,checkoutProven:false}}}));
 bad([result()],'source',r=>({...r,sources:{concerts:{repository:'someone/else',commit:SHA,checkoutProven:true}}}));
 const md=summaryMarkdown(ok);assert.match(md,/lm\.demo \| pass \| pass/);assert.match(md,/calendar \| unsupported/);
});

test('unproven checkout: no result of that app counts; only checkout_unproven is accepted',()=>{
 const unproven={concerts:{repository:'mr-tanq/concerts',commit:null,checkoutProven:false}};
 const ev=evidence({appCommit:null,reproduce:'node scripts/luna-sandbox.cjs --concerts <checkout of mr-tanq/concerts> --scenario lm.demo --viewport mobile --out sandbox.json',
  harnessError:'checkout_unproven',storageKeys:[]});
 const ok=result({status:'harness_error',code:'checkout_unproven',steps:[],evidence:ev});
 assert.equal(R.validateReport(report([ok],unproven)),true);
 // a pass, an app failure or anything else from an unproven checkout is rejected
 assert.throws(()=>R.validateReport(report([result({evidence:{...ev,harnessError:null}})],unproven)),/result_without_proven_checkout/);
 assert.throws(()=>R.validateReport(report([{...ok,code:'other_code',evidence:{...ev,harnessError:'other_code'}}],unproven)),/result_without_proven_checkout/);
 // and checkout_unproven cannot be claimed for a proven checkout
 assert.throws(()=>R.validateReport(report([result({status:'harness_error',code:'checkout_unproven',steps:[],evidence:evidence({harnessError:'checkout_unproven'})})])),/verdict_mismatch/);
 const {notRun}=require('../scripts/luna-sandbox.cjs');
 const meta={base:(s,v)=>({appCommit:null,fixtureDigest:DIG,clock:F.SANDBOX_NOW,reproduce:R.reproduceLine(s.app,'mr-tanq/concerts',null,s.id,v)})};
 const nr=notRun({id:'lm.demo',app:'concerts',areas:['decisions']},'mobile',meta,'checkout','checkout_unproven');
 assert.equal(R.validateReport(report([nr],unproven)),true);
});

test('confirmed app_failure: the second attempt keeps its own steps; verdict, scenario, viewport, commit and digest must agree',()=>{
 assert.equal(R.validateReport(report([confirmed()])),true);
 const bad=(r,why)=>assert.throws(()=>R.validateReport(report([r])),new RegExp(why));
 {const c=confirmed();delete c.evidence.second.steps;bad(c,'evidence_keys');}
 bad(confirmed({},{steps:STEPS}),'verdict_mismatch|evidence_screenshot');                                    // second attempt actually passed
 bad(confirmed({},{steps:[FAIL[0],{...FAIL[1],code:'other_code'}]}),'verdict_mismatch');  // different code
 bad(confirmed({},{steps:[FAIL[0],{...FAIL[1],id:'other_step'}]}),'verdict_mismatch');    // different step
 bad(confirmed({code:'other_code'}),'verdict_mismatch');                                  // verdict not what the steps say
 bad(confirmed({},{appCommit:'c'.repeat(40)}),'evidence_provenance');
 bad(confirmed({},{fixtureDigest:'sha256:'+'c'.repeat(64)}),'evidence_provenance');
 bad(confirmed({},{reproduce:repro('lm.demo','desktop')}),'evidence_reproduce');          // other viewport
 bad(confirmed({},{reproduce:repro('lm.other')}),'evidence_reproduce');                    // other scenario
 bad(confirmed({},{screenshot:'lm.demo-mobile-a1.png'}),'evidence_screenshot');            // wrong attempt number
 bad(confirmed({},{second:{}}),'evidence_keys');
 bad(result({steps:FAIL,status:'not_confirmed',step:'shown',code:'shown_wrong',why:'no_second_attempt'}),'verdict_mismatch');
 // a single-attempt "app_failure"-shaped verdict without a second attempt is impossible
 const one=confirmed();delete one.evidence.second;bad(one,'result_attempts|verdict_mismatch');
 // the mobile result cannot carry the desktop reproduce line
 bad(result({evidence:evidence({reproduce:repro('lm.demo','desktop')})}),'evidence_reproduce');
 // a screenshot on a passing attempt is refused
 bad(result({evidence:evidence(shot(1))}),'verdict_mismatch|evidence_screenshot');
});

test('privacy: only synthetic commit messages, hashed screenshots, no secret/e-mail/path content',()=>{
 for(const m of ['chore: plan rec-sandbox-1 (app)','chore: dismiss rec-sandbox-1 (app)','chore: restore 1 concert(s) (app)',
  'chore: unplan planned-sandbox-ticket (app)','chore: update work arrangement for planned-sandbox-1 (app)','chore: stub plan (app)',R.REDACTED])
  assert.equal(R.safeMessage(m),true,m);
 for(const m of ['chore: plan Real Artist (app)','chore: plan rec-123 (app)','feat: x (app)','chore: plan rec-sandbox-1','chore: plan someone@mail.example (app)',
  'chore: dismiss rec-sandbox-1 (app) token','x'.repeat(200),42])assert.equal(R.safeMessage(m),false,String(m));
 const w=message=>result({evidence:evidence({writes:[{method:'PATCH',kind:'commit',paths:['data/planned.json'],message,at:F.SANDBOX_NOW}]})});
 assert.equal(R.validateReport(report([w('chore: plan rec-sandbox-1 (app)')])),true);
 assert.throws(()=>R.validateReport(report([w('chore: plan Real Artist (app)')])),/evidence_writes/);
 const at=result({evidence:evidence({writes:[{method:'PATCH',kind:'commit',paths:['data/planned.json'],message:'chore: plan rec-sandbox-1 (app)',at:'2026-12-02T10:00:00.000Z'}]})});
 assert.throws(()=>R.validateReport(report([at])),/evidence_writes/);// a real wall-clock time
 for(const leak of ['someone@example.com','/home/user/x','/Users/me/x','C:\\Users\\x','eyJ'+'a'.repeat(30),'sb_publishable_x'])
  assert.throws(()=>R.validateReport(report([result({why:leak})])),/secret_like_content|result_/,leak);
 assert.throws(()=>R.validateReport(report([result({evidence:evidence({screenshot:'lm.demo-mobile-a1.png'})})])),/evidence_screenshot/);// no hash
});

test('evidence folder: exactly the named PNGs with their hashes, nothing else',()=>{
 const {verifyEvidenceDir}=require('../scripts/luna-sandbox.cjs');
 const crypto=require('node:crypto'),os=require('node:os');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ev-'));
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 const sha=b=>'sha256:'+crypto.createHash('sha256').update(b).digest('hex');
 const rep={results:[{evidence:{screenshot:'lm.demo-mobile-a1.png',screenshotSha256:sha(png),second:{screenshot:'lm.demo-mobile-a2.png',screenshotSha256:sha(png)}}}]};
 fs.writeFileSync(path.join(dir,'lm.demo-mobile-a1.png'),png);fs.writeFileSync(path.join(dir,'lm.demo-mobile-a2.png'),png);
 assert.equal(verifyEvidenceDir(rep,dir),true);
 fs.writeFileSync(path.join(dir,'notes.txt'),'private');assert.throws(()=>verifyEvidenceDir(rep,dir),/evidence_dir_mismatch/);fs.unlinkSync(path.join(dir,'notes.txt'));
 fs.writeFileSync(path.join(dir,'lm.demo-mobile-a2.png'),Buffer.concat([png,Buffer.from('x')]));assert.throws(()=>verifyEvidenceDir(rep,dir),/evidence_hash_mismatch/);
 fs.writeFileSync(path.join(dir,'lm.demo-mobile-a2.png'),'not a png');assert.throws(()=>verifyEvidenceDir(rep,dir),/evidence_not_png/);
});

test('scenarios: both apps, every requested area, unique ids, typed steps only',()=>{
 const ids=SCENARIOS.map(s=>s.id);assert.equal(new Set(ids).size,ids.length);
 for(const s of SCENARIOS){assert.match(s.id,/^(lm|fe)\.[a-z_]{2,40}$/);assert.ok(R.APPS.includes(s.app));assert.ok(s.areas.every(a=>R.AREAS.includes(a)))}
 for(const app of ['concerts','friends'])for(const area of ['load','navigation','filters','decisions','calendar','settings','persistence','isolation'])
  assert.ok(SCENARIOS.some(s=>s.app===app&&s.areas.includes(area)),app+' '+area);
 const src=fs.readFileSync(path.join(ROOT,'scripts/luna-sandbox-scenarios.cjs'),'utf8');
 for(const m of src.matchAll(/t\.step\('([^']+)','([a-z]+)'/g)){assert.ok(R.STEP_KINDS.includes(m[2]),m[1]);assert.match(m[1],/^[a-z][a-z0-9_]{1,60}$/)}
 for(const m of src.matchAll(/'((?:[a-z_]+_)(?:wrong|missing|not_[a-z_]+|repeated|lost|shown|listed|leaked|changed|wrote|grew|overflow)[a-z_]*(?::[a-z_.-]+)?)'/g))
  assert.match(m[1],/^[a-z][a-z0-9_]{1,60}(:[a-z0-9_.-]{1,60})?$/);
});

test('CLI arguments: output and at least one checkout are required; ids and viewports are checked',()=>{
 assert.throws(()=>parseArgs([]),/bad_args/);
 assert.throws(()=>parseArgs(['--out','r.json']),/bad_args/);
 assert.throws(()=>parseArgs(['--out','r.json','--concerts','c','--viewport','tablet']),/bad_args/);
 assert.throws(()=>parseArgs(['--out','r.json','--concerts','c','--scenario','lm.nope']),/bad_args/);
 assert.throws(()=>parseArgs(['--out','r.json','--concerts','c','--token','x']),/bad_args/);
 assert.deepEqual(parseArgs(['--out','r.json','--friends','f','--viewport','mobile']),{out:'r.json',friends:'f',viewport:'mobile'});
});

test('static safety: nothing is forwarded, no secrets, manual-only workflow, data never copied from checkouts',()=>{
 const runner=fs.readFileSync(path.join(ROOT,'scripts/luna-sandbox.cjs'),'utf8');
 const code=runner.replace(/\/\*[\s\S]*?\*\//g,'').replace(/\/\/.*$/gm,'');
 assert.doesNotMatch(code,/route\.continue|route\.fetch|\.fallback\(|fetch\(|https?\.request|net\.connect|process\.env/);
 assert.match(code,/launchArgs\(sinkPort\)/);
 assert.match(code,/serviceWorkers:'block'/);
 for(const f of ['scripts/luna-sandbox.cjs','scripts/luna-sandbox-scenarios.cjs','server/project-knowledge/sandbox-fixtures.cjs',
  'server/project-knowledge/sandbox-github.cjs','server/project-knowledge/sandbox-policy.cjs','server/project-knowledge/sandbox-report.cjs']){
  const s=fs.readFileSync(path.join(ROOT,f),'utf8');
  assert.doesNotMatch(s,/anthropic|openai|ghp_[A-Za-z0-9]{20}|github_pat_[A-Za-z0-9_]{20}|sb_secret_[A-Za-z0-9]{10}|SUPABASE_SERVICE/i,f);
 }
 const wf=fs.readFileSync(path.join(ROOT,'.github/workflows/luna-sandbox-inspector.yml'),'utf8');
 assert.match(wf,/^on:\s*\n\s+workflow_dispatch:/m);
 assert.doesNotMatch(wf,/schedule:|cron|push:|pull_request|secrets\.|\$\{\{\s*github\.token/);
 assert.match(wf,/permissions:\s*\n\s+contents: read/);
 assert.equal((wf.match(/persist-credentials: false/g)||[]).length,3);
});
