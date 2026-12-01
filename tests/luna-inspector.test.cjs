'use strict';
// Luna 2.0, L3: Production Inspector — policy, judging, confirmation, deployment proof, report contract.
// No browser and no network here (the browser test is tests/browser/luna-inspector.browser.cjs).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {decide,TARGETS,DENY_REASONS}=require('../server/project-knowledge/inspector-policy.cjs');
const {judgeRun,confirm,judgeDeployment,buildReport,safeEvidence}=require('../server/project-knowledge/inspector-checks.cjs');
const {validateReport,stateOf}=require('../server/project-knowledge/luna-report-contract.cjs');
const {evaluateHealth}=require('../server/project-knowledge/listening-health.cjs');
const {deploymentInfo,viewsFor,blobSha}=require('../scripts/luna-inspector.cjs');
const B='https://mr-tanq.github.io/concerts/',SHA='a'.repeat(40),SHA2='b'.repeat(40);
const D=(o)=>decide({target:'concerts',method:'GET',resourceType:'fetch',...o});

test('network policy: default deny; exact host, path, method and resource type; GET is not enough',()=>{
 const allow=[[{url:B},'document'],[{url:B+'data/archive.json'},'fetch'],[{url:B+'js/app.js'},'script'],[{url:'https://mr-tanq.github.io/concerts'},'document'],
  [{url:'https://fonts.googleapis.com/css2?family=X'},'stylesheet'],[{url:'https://fonts.gstatic.com/s/x.woff2'},'font'],
  [{url:'https://cdn-images.dzcdn.net/images/artist/a/1.jpg'},'image'],[{url:'https://upload.wikimedia.org/wikipedia/commons/a.jpg',method:'HEAD'},'image']];
 for(const [o,type] of allow)assert.equal(D({...o,resourceType:type}).allow,true,o.url);
 const deny=[
  [{url:'https://api.github.com/repos/mr-tanq/concerts/contents/data/planned.json',method:'PUT'},'auth_endpoint'],
  [{url:'https://api.github.com/user'},'auth_endpoint','GET to an auth API is still denied'],
  [{url:'https://github.com/login/oauth/authorize'},'auth_endpoint'],
  [{url:'https://accounts.spotify.com/authorize'},'auth_endpoint'],[{url:'https://api.spotify.com/v1/me'},'auth_endpoint'],
  [{url:'https://lsnhmthhtjinyidnojiq.supabase.co/rest/v1/x'},'auth_endpoint'],[{url:'https://other.supabase.co/rest/v1/x'},'auth_endpoint'],
  [{url:B+'data/planned.json',method:'POST'},'method_not_allowed'],[{url:B+'x',method:'DELETE'},'method_not_allowed'],
  [{url:'wss://socket.example/live'},'websocket'],[{url:'ws://socket.example/live'},'websocket'],
  [{url:B+'sw.js',resourceType:'serviceworker'},'service_worker'],
  [{url:'http://mr-tanq.github.io/concerts/'},'scheme_not_allowed'],
  [{url:'https://mr-tanq.github.io/other-repo/data.json'},'path_not_allowed'],[{url:'https://mr-tanq.github.io/concertsX/'},'path_not_allowed'],
  [{url:'https://mr-tanq.github.io.evil.example/concerts/'},'host_not_allowed'],[{url:'https://unknown-cdn.example/x.jpg',resourceType:'image'},'host_not_allowed'],
  [{url:'https://cdn-images.dzcdn.net/images/x.js',resourceType:'script'},'type_not_allowed','an image host serves images only'],
  [{url:'https://fonts.gstatic.com/other/x',resourceType:'font'},'path_not_allowed'],
  [{url:'https://user:pw@mr-tanq.github.io/concerts/'},'host_not_allowed'],[{url:'https://mr-tanq.github.io:8443/concerts/'},'host_not_allowed'],
  [{url:'not a url'},'bad_url']];
 for(const [o,reason,msg] of deny){const d=D(o);assert.equal(d.allow,false,o.url);assert.equal(d.reason,reason,msg||o.url)}
 assert.equal(D({url:'https://evil.example/landing',isRedirect:true}).reason,'redirect_not_allowed');
 assert.equal(D({url:B+'ok.json',isRedirect:true}).allow,true,'an allowed redirect hop is allowed');
 assert.equal(decide({target:'friends',method:'GET',resourceType:'document',url:B}).reason,'path_not_allowed','each target only its own base path');
 assert.equal(decide({target:'nobody',method:'GET',resourceType:'document',url:B}).allow,false);
 assert.ok(DENY_REASONS.includes('redirect_not_allowed'));
 assert.deepEqual(Object.keys(TARGETS),['concerts','friends']);
});

const obs=(o={})=>({target:'concerts',viewport:'mobile',load:{status:200,ms:100},
 views:[{id:'mirror',hasPanel:true,reachable:true,panelVisible:true,panelEmpty:false,loadingStuck:false,overflowPx:0,brokenImages:0,imagesBlocked:0,imagesLoaded:2,buttons:9,unnamedButtons:0},
  {id:'archive',hasPanel:true,reachable:true,panelVisible:true,panelEmpty:false,loadingStuck:false,overflowPx:0,brokenImages:0,imagesBlocked:0,imagesLoaded:0,buttons:9,unnamedButtons:0}],
 settings:{present:true,opened:true,closed:true,closedBy:'escape'},back:{tested:true,distinguishable:true,returned:true},
 errors:{page:0,console:0,consoleFromBlocked:2},network:{allowed:20,undecided:0,blocked:[{reason:'host_not_allowed'}]},popupsClosed:0,...o});
const by=(checks,id)=>checks.find(c=>c.id===id);
test('judging: pass, fail, not_tested, blocked and inspector_error stay distinct',()=>{
 let c=judgeRun(obs());assert.deepEqual(c.filter(x=>x.status!=='pass').map(x=>x.id),[]);
 assert.equal(by(c,'inspect.concerts.mobile.network').reason,'policy_enforced');
 const v=(o)=>({...obs().views[0],...o});
 assert.equal(by(judgeRun(obs({views:[v({panelVisible:false})]})),'inspect.concerts.mobile.view.mirror').reason,'view_not_shown');
 assert.equal(by(judgeRun(obs({views:[v({panelEmpty:true})]})),'inspect.concerts.mobile.view.mirror').reason,'view_empty');
 assert.equal(by(judgeRun(obs({views:[v({loadingStuck:true})]})),'inspect.concerts.mobile.view.mirror').reason,'loading_stuck');
 assert.equal(by(judgeRun(obs({views:[v({overflowPx:40})]})),'inspect.concerts.mobile.view.mirror').reason,'horizontal_overflow');
 assert.equal(by(judgeRun(obs({views:[v({overflowPx:1})]})),'inspect.concerts.mobile.view.mirror').status,'pass','a 1px rounding is tolerated');
 assert.equal(by(judgeRun(obs({views:[v({brokenImages:1})]})),'inspect.concerts.mobile.images').status,'fail');
 assert.equal(by(judgeRun(obs({views:[v({reachable:false})]})),'inspect.concerts.mobile.view.mirror').status,'not_tested');
 assert.equal(by(judgeRun(obs({views:[v({imagesBlocked:3,imagesLoaded:0})]})),'inspect.concerts.mobile.images').status,'blocked');
 assert.equal(by(judgeRun(obs({settings:{present:true,opened:false}})),'inspect.concerts.mobile.settings').reason,'settings_not_opened');
 assert.equal(by(judgeRun(obs({settings:{present:true,opened:true,closed:false}})),'inspect.concerts.mobile.settings').reason,'settings_not_closed');
 assert.equal(by(judgeRun(obs({settings:{present:false}})),'inspect.concerts.mobile.settings').status,'not_tested');
 assert.equal(by(judgeRun(obs({back:{tested:true,distinguishable:true,returned:false}})),'inspect.concerts.mobile.back').status,'fail');
 assert.equal(by(judgeRun(obs({back:{tested:true,distinguishable:false}})),'inspect.concerts.mobile.back').status,'not_tested');
 assert.equal(by(judgeRun(obs({errors:{page:1,console:0,consoleFromBlocked:0}})),'inspect.concerts.mobile.errors').reason,'page_errors');
 assert.equal(by(judgeRun(obs({errors:{page:0,console:2,consoleFromBlocked:0}})),'inspect.concerts.mobile.errors').reason,'console_errors');
 assert.equal(by(judgeRun(obs({errors:{page:0,console:0,consoleFromBlocked:9}})),'inspect.concerts.mobile.errors').status,'pass','errors caused by the Inspector\'s own blocking are not app errors');
 c=by(judgeRun(obs({network:{allowed:3,undecided:0,blocked:[{reason:'auth_endpoint'},{reason:'method_not_allowed'},{reason:'websocket'},{reason:'service_worker'},{reason:'redirect_not_allowed'}]}})),'inspect.concerts.mobile.network');
 assert.equal(c.status,'blocked');assert.equal(c.evidence.blockedAuth,1);assert.equal(c.evidence.blockedRedirect,1);
 c=by(judgeRun(obs({network:{allowed:3,undecided:1,blocked:[]}})),'inspect.concerts.mobile.network');
 assert.equal(c.status,'inspector_error');assert.equal(c.reason,'policy_bypass_detected','a bypass is the Inspector\'s fault, never hidden');
 assert.deepEqual(judgeRun(obs({load:{status:404,ms:5}})).map(x=>x.status+':'+x.reason),['fail:document_http_error']);
 assert.deepEqual(judgeRun(obs({load:{error:'timeout'}})).map(x=>x.status+':'+x.reason),['not_tested:navigation_timeout']);
 assert.deepEqual(judgeRun(obs({load:{error:'unreachable'}})).map(x=>x.status+':'+x.reason),['not_tested:site_unreachable']);
 assert.deepEqual(judgeRun(obs({inspectorError:'inspector_exception'})).map(x=>x.status),['inspector_error']);
});
test('double confirmation: a failure counts only when a second fresh run fails too',()=>{
 const bad=judgeRun(obs({views:[{...obs().views[0],panelEmpty:true}]})),good=judgeRun(obs());
 let c=by(confirm(bad,bad),'inspect.concerts.mobile.view.mirror');assert.equal(c.status,'fail');assert.equal(c.evidence.attempts,2);
 c=by(confirm(bad,good),'inspect.concerts.mobile.view.mirror');assert.equal(c.status,'pass');assert.equal(c.reason,'passed_on_recheck');assert.equal(c.evidence.firstAttempt,'fail');
 c=by(confirm(bad,judgeRun(obs({load:{error:'timeout'}}))),'inspect.concerts.mobile.view.mirror');assert.equal(c.status,'not_tested');assert.equal(c.reason,'failure_not_confirmed');
 c=by(confirm(bad,null),'inspect.concerts.mobile.view.mirror');assert.equal(c.status,'not_tested','never a single-run failure');
 assert.equal(by(confirm(good,null),'inspect.concerts.mobile.load').evidence.attempts,1);
});
test('deployed vs latest main: proven only by a successful Pages deployment; otherwise unknown',async()=>{
 const live={'index.html':Buffer.from('<html>live</html>'),'js/app.js':Buffer.from('app()')};
 const git=(dir,a)=>{assert.equal(a[0],'rev-parse');return blobSha(live[a[1].slice(5)])};
 const calls=[];
 const fetcher=(deps,statuses)=>async(url,o)=>{calls.push(o.method+' '+url);
  if(url.includes('/deployments?'))return {ok:true,json:async()=>deps};
  if(url.includes('/statuses'))return {ok:true,json:async()=>statuses};
  const f=Object.keys(live).find(k=>url.endsWith('/concerts/'+k));return f?{ok:true,arrayBuffer:async()=>live[f]}:{ok:false,status:404}};
 let d=await deploymentInfo({fetcher:fetcher([{id:7,sha:SHA}],[{state:'success'}]),target:'concerts',token:'',dir:'/x',git,latestMainSha:SHA});
 assert.deepEqual(d,{latestMainSha:SHA,deployedSha:SHA,deployedSource:'deployments_api',contentMatchesMain:true,filesCompared:2});
 assert.ok(calls.every(c=>c.startsWith('GET ')&&(/^GET https:\/\/api\.github\.com\/repos\/mr-tanq\/concerts\/deployments/.test(c)||c.startsWith('GET '+B))));
 let c=judgeDeployment('concerts',d);assert.equal(c.status,'pass');assert.equal(c.reason,'deployed_is_latest_main');
 c=judgeDeployment('concerts',{...d,latestMainSha:SHA2});assert.equal(c.reason,'deployed_differs_from_main');assert.equal(c.evidence.deployedMatchesMain,false);
 d=await deploymentInfo({fetcher:fetcher([{id:7,sha:SHA}],[{state:'failure'}]),target:'concerts',dir:'/x',git,latestMainSha:SHA});
 c=judgeDeployment('concerts',d);assert.equal(c.status,'not_tested');assert.equal(c.reason,'deployed_version_unknown');assert.equal(c.evidence.why,'no_successful_deployment');
 assert.equal(c.evidence.contentMatchesMain,true,'matching content is reported, but proves no commit');
 d=await deploymentInfo({fetcher:async()=>({ok:false,status:403}),target:'concerts',dir:'/x',git,latestMainSha:SHA});
 c=judgeDeployment('concerts',d);assert.equal(c.evidence.why,'deployments_unreadable');assert.equal(c.evidence.contentMatchesMain,null);
 d=await deploymentInfo({fetcher:fetcher([],[]),target:'concerts',dir:'/x',git,latestMainSha:null});
 assert.equal(judgeDeployment('concerts',d).evidence.why,'checkout_unproven');
 assert.equal(judgeDeployment('concerts',undefined).status,'not_tested');
});
test('evidence is a strict allowlist; no page text, labels or URLs can enter the report',()=>{
 assert.throws(()=>safeEvidence({label:'Going: 6'}),/unsafe_evidence_key/);
 assert.throws(()=>safeEvidence({view:'Synthetic Band'}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({why:'TypeError: x is undefined'}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({deployedSha:'abc'}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({viewport:'tablet'}),/unsafe_evidence_value/);
 assert.deepEqual(safeEvidence({viewport:'mobile',view:'archive',buttons:3,closedBy:null}),{viewport:'mobile',view:'archive',buttons:3,closedBy:null});
});
test('one report contract for L2 and L3; each status maps to the shared state',()=>{
 const rep=buildReport({generatedAt:'2026-12-01T12:00:00.000Z',sources:{concerts:{repository:'mr-tanq/concerts'}},checks:[...confirm(judgeRun(obs()),null),judgeDeployment('concerts',null)]});
 assert.equal(validateReport(rep),true);assert.equal(rep.kind,'app_inspection');
 assert.equal(stateOf('app_inspection','not_tested'),'unknown');assert.equal(stateOf('app_inspection','blocked'),'unknown');
 assert.equal(stateOf('app_inspection','inspector_error'),'unknown');assert.equal(stateOf('app_inspection','pass'),'ok');
 for(const c of rep.checks)assert.equal(c.state,stateOf('app_inspection',c.status));
 // The L2 report follows the same contract.
 const h=evaluateHealth({now:'2026-12-01T12:00:00.000Z',inventory:null,files:{},runs:{},drift:null});
 h.sources={};assert.equal(validateReport(h),true);assert.equal(h.kind,'data_health');
 for(const bad of [{...rep,kind:'x'},{...rep,summary:{...rep.summary,pass:0}},{...rep,checks:[{...rep.checks[0],state:'ok',status:'not_tested'}]},
  {...rep,checks:[{...rep.checks[0],evidence:{x:{y:1}}}]},{...rep,generatedAt:'today'}])assert.throws(()=>validateReport(bad),/bad_report/);
});
test('views come from the L1 inventory (tabs for Listening Mirror, nav for Friends)',()=>{
 const inv=JSON.parse(fs.readFileSync(path.join(__dirname,'..','server','project-knowledge','listening-mirror.inventory.json'),'utf8'));
 assert.deepEqual(viewsFor(inv,'concerts').map(v=>v.id),['archive','concerts','identity','mirror','realm']);
 assert.ok(viewsFor(inv,'concerts').every(v=>v.panel===('#panel-'+v.id)));
 assert.deepEqual(viewsFor(inv,'friends'),[{id:'archive',nav:'#nav-archive',panel:null},{id:'tonight',nav:'#nav-tonight',panel:null}]);
 assert.deepEqual(viewsFor(null,'concerts'),[]);
});
test('the Inspector only clicks listed read-only controls and keeps no screenshots or page text',()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','scripts','luna-inspector.cjs'),'utf8');
 assert.doesNotMatch(src,/screenshot\(|\.fill\(|keyboard\.type|locator\([^)]*\)\.type\(|\.press\('(?!Escape)|setInputFiles|storageState|copilot|child_process/i);
 assert.deepEqual([...src.matchAll(/\.click\(/g)].length,3,'tab buttons, the Settings button, the listed close button');
 assert.match(src,/READ_ONLY_CLOSE=Object\.freeze\(\['#set-close'\]\)/);
 assert.match(src,/serviceWorkers:'block'/);assert.match(src,/routeWebSocket/);
 assert.match(src,/never\s*\/\/ receives a final, non-redirect response|only ever\n\s*\/\/ receives a final, non-redirect response/);
 assert.equal([...src.matchAll(/writeFileSync/g)].length,1);
});
test('the Actions workflow is manual only, read-only, without secrets, schedule or AI, and keeps no screenshots',()=>{
 const y=fs.readFileSync(path.join(__dirname,'..','.github','workflows','luna-app-inspector.yml'),'utf8').split('\n').filter(l=>!/^\s*#/.test(l)).join('\n');
 assert.match(y,/^on:\n  workflow_dispatch: \{\}\npermissions:\n  contents: read\n/m);
 assert.doesNotMatch(y,/schedule:|cron:|pull_request|push:|secrets\.|: write|copilot|\.png|screenshot|trace/i);
 assert.equal([...y.matchAll(/persist-credentials: false/g)].length,3);
 assert.match(y,/path: luna-app-inspection\.json/);assert.match(y,/retention-days: 7/);assert.match(y,/playwright@1\.49\.1/);
});
