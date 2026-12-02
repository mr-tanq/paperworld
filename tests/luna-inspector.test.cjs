'use strict';
// Luna 2.0, L3: Production Inspector — policy, judging, navigation conventions, blocked dependencies,
// confirmation, deployment provenance, the strict report contract.
// No browser and no network here (the browser test is tests/browser/luna-inspector.browser.cjs).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {decide,TARGETS,DENY_REASONS}=require('../server/project-knowledge/inspector-policy.cjs');
const {judgeRun,confirm,judgeDeployment,buildReport,safeEvidence}=require('../server/project-knowledge/inspector-checks.cjs');
const {APPS}=require('../server/project-knowledge/inspector-conventions.cjs');
const {validateReport,stateOf}=require('../server/project-knowledge/luna-report-contract.cjs');
const {evaluateHealth}=require('../server/project-knowledge/listening-health.cjs');
const {deploymentInfo,deployedVersion,viewsFor,blobSha,launchArgs,runInspection}=require('../scripts/luna-inspector.cjs');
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

const V=(id,o={})=>({id,reachable:true,opened:true,panelVisible:true,markerShown:true,panelEmpty:false,loadingStuck:false,overflowPx:0,brokenImages:0,imagesBlocked:0,imagesLoaded:2,buttons:9,unnamedButtons:0,dependencyBlocked:0,...o});
const obs=(o={})=>({target:'concerts',viewport:'mobile',load:{status:200,ms:100},onboarding:null,
 views:[V('mirror'),V('archive',{imagesLoaded:0})],
 settings:{present:true,opened:true,closed:true,closedBy:'escape'},back:{tested:true,returned:true},
 errors:{page:0,console:0,consoleFromBlocked:2},network:{allowed:20,undecided:0,dependencyBlocked:0,loadDependencyBlocked:0,blocked:[{reason:'host_not_allowed'}]},popupsClosed:0,...o});
const by=(checks,id)=>checks.find(c=>c.id===id);
const M='inspect.concerts.mobile.';
test('judging: pass, fail, not_tested, blocked and inspector_error stay distinct',()=>{
 let c=judgeRun(obs());assert.deepEqual(c.filter(x=>x.status!=='pass').map(x=>x.id),[]);
 assert.equal(by(c,M+'network').reason,'policy_enforced');assert.equal(by(c,M+'coverage').reason,'full_coverage');
 const one=o=>judgeRun(obs({views:[V('mirror',o)]}));
 assert.equal(by(one({panelVisible:false}),M+'view.mirror').reason,'view_not_shown');
 assert.equal(by(one({panelEmpty:true}),M+'view.mirror').reason,'view_empty');
 assert.equal(by(one({loadingStuck:true}),M+'view.mirror').reason,'loading_stuck');
 assert.equal(by(one({overflowPx:40}),M+'view.mirror').reason,'horizontal_overflow');
 assert.equal(by(one({overflowPx:1}),M+'view.mirror').status,'pass','a 1px rounding is tolerated');
 assert.equal(by(one({brokenImages:1}),M+'images').status,'fail');
 assert.equal(by(one({reachable:false}),M+'view.mirror').status,'not_tested');
 assert.equal(by(judgeRun(obs({settings:{present:true,opened:false}})),M+'settings').reason,'settings_not_opened');
 assert.equal(by(judgeRun(obs({settings:{present:true,opened:true,closed:false}})),M+'settings').reason,'settings_not_closed');
 assert.equal(by(judgeRun(obs({settings:{present:false}})),M+'settings').status,'not_tested');
 assert.equal(by(judgeRun(obs({back:{tested:true,returned:false}})),M+'back').status,'fail');
 assert.equal(by(judgeRun(obs({back:{tested:false}})),M+'back').status,'not_tested');
 assert.equal(by(judgeRun(obs({errors:{page:1,console:0,consoleFromBlocked:0}})),M+'errors').reason,'page_errors');
 assert.equal(by(judgeRun(obs({errors:{page:0,console:2,consoleFromBlocked:0}})),M+'errors').reason,'console_errors');
 assert.equal(by(judgeRun(obs({errors:{page:0,console:0,consoleFromBlocked:9}})),M+'errors').status,'pass','errors caused by the Inspector\'s own blocking are not app errors');
 c=by(judgeRun(obs({network:{allowed:3,undecided:0,blocked:['auth_endpoint','method_not_allowed','websocket','service_worker','webrtc','redirect_not_allowed'].map(reason=>({reason}))}})),M+'network');
 assert.equal(c.status,'blocked');assert.equal(c.evidence.blockedAuth,1);assert.equal(c.evidence.blockedRedirect,1);assert.equal(c.evidence.blockedRtc,1);
 c=by(judgeRun(obs({network:{allowed:3,undecided:1,blocked:[]}})),M+'network');
 assert.equal(c.status,'inspector_error');assert.equal(c.reason,'policy_bypass_detected','a bypass is the Inspector\'s fault, never hidden');
 assert.deepEqual(judgeRun(obs({load:{status:404,ms:5}})).map(x=>x.status+':'+x.reason),['fail:document_http_error','pass:policy_enforced']);
 assert.deepEqual(judgeRun(obs({load:{error:'timeout'}})).map(x=>x.status+':'+x.reason),['not_tested:navigation_timeout','pass:policy_enforced']);
 assert.deepEqual(judgeRun(obs({load:{error:'unreachable'}})).map(x=>x.status+':'+x.reason),['not_tested:site_unreachable','pass:policy_enforced']);
 assert.deepEqual(judgeRun(obs({inspectorError:'inspector_exception'})).map(x=>x.status),['inspector_error'],'no network evidence collected: no network verdict');
 assert.deepEqual(judgeRun(obs({inspectorError:'browser_unavailable'})).map(x=>x.reason),['browser_unavailable']);
});
test('network safety is always judged: a policy bypass is never hidden by a load failure or an Inspector crash',()=>{
 const bypass={allowed:1,undecided:2,dependencyBlocked:0,loadDependencyBlocked:0,blocked:[],evaluated:true};
 for(const o of [{load:{status:404,ms:5}},{load:{status:500,ms:5}},{load:{error:'timeout'}},{load:{error:'unreachable'}},{inspectorError:'inspector_exception'}]){
  const c=by(judgeRun(obs({...o,network:bypass})),M+'network');
  assert.ok(c,'network check present: '+JSON.stringify(o));assert.equal(c.status,'inspector_error');assert.equal(c.reason,'policy_bypass_detected');
 }
 const blockedOnFail=by(judgeRun(obs({load:{status:404,ms:5},network:{allowed:1,undecided:0,blocked:[{reason:'auth_endpoint'}]}})),M+'network');
 assert.equal(blockedOnFail.status,'blocked','forbidden requests are reported even when the page failed');
 // The bypass survives double confirmation when only the re-check (which failed to load) saw it.
 const first=judgeRun(obs({views:[V('mirror',{panelEmpty:true})]}));
 const second=judgeRun(obs({load:{error:'timeout'},network:bypass}));
 const c=by(confirm(first,second),M+'network');assert.equal(c.status,'inspector_error');assert.equal(c.reason,'policy_bypass_detected');
});
test('navigation: a click alone is never success; the app\'s own active markers and the view\'s own content decide',()=>{
 let c=by(judgeRun(obs({views:[V('mirror',{opened:false})]})),M+'view.mirror');
 assert.equal(c.status,'fail');assert.equal(c.reason,'view_not_opened','clicked, but the app never marked the view active');
 c=by(judgeRun(obs({target:'friends',views:[V('archive',{markerShown:false})]})),'inspect.friends.mobile.view.archive');
 assert.equal(c.reason,'view_content_missing','Friends renders every view into #app: the view\'s own content must be there');
 // The real conventions of each app (read from their code), not one generic model.
 assert.deepEqual(APPS.concerts.active('archive'),{classes:[['#panel-archive','active']],attrs:[['#nav-archive','aria-current','page']],hash:null});
 assert.equal(APPS.concerts.navigation,'history_state');assert.equal(APPS.concerts.container('mirror'),'#panel-mirror');assert.equal(APPS.concerts.settingsClose,'#set-close');
 assert.deepEqual(APPS.friends.active('tonight'),{classes:[['#nav-tonight','active']],attrs:[],hash:'#tonight'});
 assert.equal(APPS.friends.navigation,'hash');assert.equal(APPS.friends.container('archive'),'#app');
 assert.equal(APPS.friends.marker('archive'),'#archive-list');assert.equal(APPS.friends.marker('tonight'),'#listing');
 assert.equal(APPS.friends.onboarding.hiddenSelector,'.bottom-nav');assert.equal(APPS.friends.settingsClose,null,'no close button is clicked in Friends');
 // Friends behind its onboarding: rendered onboarding passes; tabs, Settings and Back are not tested.
 const f=judgeRun(obs({target:'friends',onboarding:{shown:true,rendered:true},views:[{id:'tonight',reachable:false},{id:'archive',reachable:false}],settings:{present:false},back:{tested:false}}));
 assert.equal(by(f,'inspect.friends.mobile.onboarding').reason,'onboarding_rendered');
 for(const id of ['view.tonight','view.archive','settings','back']){const x=by(f,'inspect.friends.mobile.'+id);assert.equal(x.status,'not_tested',id);assert.equal(x.evidence.why,'onboarding_required')}
 c=by(f,'inspect.friends.mobile.coverage');assert.equal(c.status,'not_tested');assert.equal(c.reason,'partial_coverage');assert.equal(c.evidence.viewsTested,0);
 assert.equal(by(f,'inspect.friends.mobile.images').status,'not_tested','no view was checked: the images are not "fine"');
 assert.equal(by(judgeRun(obs({target:'friends',onboarding:{shown:true,rendered:false},views:[]})),'inspect.friends.mobile.onboarding').reason,'onboarding_empty');
});
test('blocked dependencies: what the Inspector blocked never becomes an app bug, and partial coverage is never full success',()=>{
 let c=by(judgeRun(obs({views:[V('mirror',{panelEmpty:true,dependencyBlocked:1})]})),M+'view.mirror');
 assert.equal(c.status,'blocked');assert.equal(c.reason,'dependency_blocked');assert.equal(c.evidence.firstReason,'view_empty');
 c=by(judgeRun(obs({views:[V('mirror',{loadingStuck:true})],network:{allowed:3,undecided:0,loadDependencyBlocked:2,dependencyBlocked:2,blocked:[]}})),M+'view.mirror');
 assert.equal(c.status,'blocked','a data request blocked during load may leave the view loading');
 c=by(judgeRun(obs({views:[V('mirror',{overflowPx:50,dependencyBlocked:1})]})),M+'view.mirror');
 assert.equal(c.status,'fail','overflow is not explained by a blocked request');
 c=by(judgeRun(obs({errors:{page:1,console:0,consoleFromBlocked:0},network:{allowed:3,undecided:0,dependencyBlocked:1,loadDependencyBlocked:0,blocked:[]}})),M+'errors');
 assert.equal(c.status,'blocked');assert.equal(c.reason,'dependency_blocked');
 c=by(judgeRun(obs({views:[V('mirror',{imagesBlocked:2,imagesLoaded:5})]})),M+'images');
 assert.equal(c.status,'blocked','some images were never checked: not a pass');
 c=by(judgeRun(obs({views:[V('mirror'),V('archive',{reachable:false})]})),M+'coverage');
 assert.equal(c.status,'not_tested');assert.deepEqual([c.evidence.viewsTotal,c.evidence.viewsTested,c.evidence.viewsPassed],[2,1,1]);
 c=by(judgeRun(obs({views:[V('mirror',{panelEmpty:true,dependencyBlocked:1}),V('archive')]})),M+'coverage');
 assert.equal(c.status,'not_tested','a blocked view is not tested');
 assert.equal(by(judgeRun(obs({settings:{present:true,opened:false},network:{allowed:3,undecided:0,dependencyBlocked:1,loadDependencyBlocked:0,blocked:[]}})),M+'settings').status,'blocked');
});
test('double confirmation: same check, same reason, comparable evidence; the re-check\'s Inspector problems are never hidden',()=>{
 const run=o=>judgeRun(obs(o));
 const bad=run({views:[V('mirror',{panelEmpty:true})]}),good=run();
 let c=by(confirm(bad,bad),M+'view.mirror');assert.equal(c.status,'fail');assert.equal(c.evidence.attempts,2);
 c=by(confirm(bad,good),M+'view.mirror');assert.equal(c.status,'pass');assert.equal(c.reason,'passed_on_recheck');assert.equal(c.evidence.firstAttempt,'fail');
 c=by(confirm(bad,run({views:[V('mirror',{loadingStuck:true})]})),M+'view.mirror');
 assert.equal(c.status,'not_tested');assert.equal(c.reason,'failure_reason_changed','another failure of the same check is not a confirmation');
 assert.equal(c.evidence.firstReason,'view_empty');assert.equal(c.evidence.recheckReason,'loading_stuck');
 c=by(confirm(run({load:{status:404,ms:1}}),run({load:{status:500,ms:1}})),M+'load');
 assert.equal(c.reason,'evidence_not_comparable','HTTP 404 then 500 is not the same failure');
 c=by(confirm(bad,run({load:{error:'timeout'}})),M+'view.mirror');assert.equal(c.status,'not_tested');assert.equal(c.reason,'failure_not_confirmed');
 c=by(confirm(bad,null),M+'view.mirror');assert.equal(c.status,'not_tested','never a single-run failure');
 assert.equal(by(confirm(good,null),M+'load').evidence.attempts,1);
 // The re-check met a policy bypass: shown, even though the first run's network check passed.
 const bypass=run({views:[V('mirror',{panelEmpty:true})],network:{allowed:3,undecided:2,dependencyBlocked:0,loadDependencyBlocked:0,blocked:[]}});
 const out=confirm(bad,bypass);
 c=by(out,M+'network');assert.equal(c.status,'inspector_error');assert.equal(c.reason,'policy_bypass_detected');assert.equal(c.evidence.attempts,2);
 c=by(confirm(bad,run({inspectorError:'inspector_exception'})),M+'load');assert.equal(c.status,'inspector_error','an Inspector crash in the re-check is shown');
 // The re-check blocked what the view needed: blocked, not fail and not pass.
 c=by(confirm(bad,run({views:[V('mirror',{panelEmpty:true,dependencyBlocked:1})]})),M+'view.mirror');assert.equal(c.status,'blocked');
});
const fetcherFor=(deps,statuses,live={})=>{const calls=[];const f=async(url,o)=>{calls.push(o.method+' '+url);
 if(url.includes('/deployments?'))return {ok:true,json:async()=>deps};
 const m=/deployments\/(\d+)\/statuses/.exec(url);if(m)return {ok:true,json:async()=>statuses[m[1]]||[]};
 const k=Object.keys(live).find(k=>url.endsWith('/concerts/'+k));return k?{ok:true,arrayBuffer:async()=>live[k]}:{ok:false,status:404}};f.calls=calls;return f};
test('deployment provenance: proven before AND after the inspection, compared with main and with the inventory used',async()=>{
 const live={'index.html':Buffer.from('<html>live</html>'),'js/app.js':Buffer.from('app()')};
 const git=(dir,a)=>{assert.equal(a[0],'rev-parse');return blobSha(live[a[1].slice(5)])};
 const f=fetcherFor([{id:7,sha:SHA}],{7:[{state:'success'}]},live);
 const before=await deploymentInfo({fetcher:f,target:'concerts',token:'',dir:'/x',git,latestMainSha:SHA});
 assert.deepEqual(before,{latestMainSha:SHA,deployedSha:SHA,deployedSource:'deployments_api',pending:false,contentMatchesMain:true,filesCompared:2});
 assert.ok(f.calls.every(c=>c.startsWith('GET ')&&(/^GET https:\/\/api\.github\.com\/repos\/mr-tanq\/concerts\/deployments/.test(c)||c.startsWith('GET '+B))));
 const after={deployedSha:SHA,deployedSource:'deployments_api',pending:false};
 const J=o=>judgeDeployment('concerts',{...before,before,after,inventorySha:SHA,inventorySource:'checkout',...o});
 let c=J();assert.equal(c.status,'pass');assert.equal(c.reason,'deployed_is_latest_main');assert.equal(c.evidence.deploymentStable,true);
 c=J({after:{...after,deployedSha:SHA2}});assert.equal(c.status,'not_tested');assert.equal(c.reason,'deployment_changed_during_inspection');
 c=J({after:null});assert.equal(c.reason,'deployed_version_unknown');assert.equal(c.evidence.why,'deployment_unverified_after');
 c=J({after:{...after,pending:true}});assert.equal(c.reason,'deployment_in_progress');
 c=J({latestMainSha:SHA2});assert.equal(c.status,'not_tested');assert.equal(c.reason,'deployed_differs_from_main');assert.equal(c.evidence.deployedMatchesMain,false);
 c=J({inventorySha:SHA2,inventorySource:'stored'});assert.equal(c.reason,'deployed_differs_from_inventory','the views came from another version than the one inspected');
 c=J({inventorySha:null,inventorySource:'none'});assert.equal(c.reason,'inventory_version_unknown');
 c=J({contentMatchesMain:false});assert.equal(c.reason,'content_differs_from_main');
 // A newer deployment not settled yet: the version may change under the Inspector.
 let v=await deployedVersion({fetcher:fetcherFor([{id:9,sha:SHA2},{id:7,sha:SHA}],{9:[{state:'in_progress'}],7:[{state:'success'}]}),target:'concerts'});
 assert.deepEqual(v,{deployedSha:SHA,deployedSource:'deployments_api',pending:true});
 v=await deployedVersion({fetcher:fetcherFor([{id:9,sha:SHA2},{id:7,sha:SHA}],{9:[{state:'failure'}],7:[{state:'success'}]}),target:'concerts'});
 assert.equal(v.pending,false,'a failed newer deployment changes nothing');
 let d=await deploymentInfo({fetcher:fetcherFor([{id:7,sha:SHA}],{7:[{state:'failure'}]},live),target:'concerts',dir:'/x',git,latestMainSha:SHA});
 c=judgeDeployment('concerts',{...d,before:d,after:d});assert.equal(c.status,'not_tested');assert.equal(c.reason,'deployed_version_unknown');assert.equal(c.evidence.why,'no_successful_deployment');
 assert.equal(c.evidence.contentMatchesMain,true,'matching content is reported, but proves no commit');
 d=await deploymentInfo({fetcher:async()=>({ok:false,status:403}),target:'concerts',dir:'/x',git,latestMainSha:SHA});
 c=judgeDeployment('concerts',{...d,before:d});assert.equal(c.evidence.why,'deployments_unreadable');assert.equal(c.evidence.contentMatchesMain,null);
 d=await deploymentInfo({fetcher:fetcherFor([],{}),target:'concerts',dir:'/x',git,latestMainSha:null});
 assert.equal(judgeDeployment('concerts',{...d,before:d}).evidence.why,'no_successful_deployment');
 assert.equal(judgeDeployment('concerts',undefined).status,'not_tested');
});
test('evidence is a strict allowlist; no page text, labels or URLs can enter the report',()=>{
 assert.throws(()=>safeEvidence({label:'Going: 6'}),/unsafe_evidence_key/);
 assert.throws(()=>safeEvidence({view:'Synthetic Band'}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({why:'TypeError: x is undefined'}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({firstReason:'Cannot read x of undefined'}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({deployedSha:'abc'}),/unsafe_evidence_value/);
 assert.throws(()=>safeEvidence({viewport:'tablet'}),/unsafe_evidence_value/);
 assert.deepEqual(safeEvidence({viewport:'mobile',view:'archive',buttons:3,closedBy:null}),{viewport:'mobile',view:'archive',buttons:3,closedBy:null});
});
// A complete, valid L3 report through the real runInspection (fake browser: every run fails to launch).
const noBrowser={launch:async()=>{throw Error('no browser')}};
const P={concerts:{latestMainSha:SHA,inventorySha:SHA,inventorySource:'checkout'}};
const proven={deployedSha:SHA,deployedSource:'deployments_api',pending:false};
const l3=()=>runInspection({chromium:noBrowser,devices:{},targets:['concerts'],views:{concerts:[{id:'mirror'}]},deployment:{concerts:{...proven,contentMatchesMain:true,filesCompared:2}},
 recheckDeployment:async()=>proven,provenance:P,now:'2026-12-01T12:00:00.000Z'});
test('one strict report contract for L2 and L3; each status maps to the shared state; provenance is checked',async()=>{
 const rep=await l3();
 assert.equal(validateReport(rep),true);assert.equal(rep.kind,'app_inspection');
 assert.deepEqual(rep.sources.concerts,{repository:'mr-tanq/concerts',url:B,latestMainSha:SHA,checkoutProven:true,inventorySha:SHA,inventorySource:'checkout',
  deployedSha:SHA,deployedShaAfter:SHA,deployedProven:true,deploymentStable:true,deploymentPending:false,contentMatchesMain:true,inspectedSha:SHA});
 assert.equal(by(rep.checks,'deployment.concerts').status,'pass');
 assert.equal(stateOf('app_inspection','not_tested'),'unknown');assert.equal(stateOf('app_inspection','blocked'),'unknown');
 assert.equal(stateOf('app_inspection','inspector_error'),'unknown');assert.equal(stateOf('app_inspection','pass'),'ok');
 for(const c of rep.checks)assert.equal(c.state,stateOf('app_inspection',c.status));
 // The L2 report follows the same contract (with its own sources schema).
 const h=evaluateHealth({now:'2026-12-01T12:00:00.000Z',inventory:null,files:{},runs:{},drift:null});
 h.sources={concerts:{repository:'mr-tanq/concerts',sha:SHA,proven:true},friends:{repository:'mr-tanq/listening-mirror-friends',sha:null,proven:false}};
 assert.equal(validateReport(h),true);assert.equal(h.kind,'data_health');
 const ck=rep.checks[0],dep=by(rep.checks,'deployment.concerts'),src=rep.sources.concerts;
 const bad=[
  ['kind',{...rep,kind:'x'}],['summary',{...rep,summary:{...rep.summary,pass:0}}],['state',{...rep,checks:[{...ck,state:'ok',status:'not_tested'},...rep.checks.slice(1)]}],
  ['nested evidence',{...rep,checks:[{...ck,evidence:{...ck.evidence,viewport:{y:1}}},...rep.checks.slice(1)]}],['generatedAt',{...rep,generatedAt:'today'}],
  ['unknown evidence key',{...rep,checks:[{...ck,evidence:{...ck.evidence,note:'free text'}},...rep.checks.slice(1)]}],
  ['L2 evidence key in an L3 report',{...rep,checks:[{...ck,evidence:{...ck.evidence,ageHours:3}}]}],
  ['free-text value',{...rep,checks:[{...ck,evidence:{...ck.evidence,why:'the page said: hello'}},...rep.checks.slice(1)]}],
  ['long string',{...rep,checks:[{...ck,evidence:{...ck.evidence,why:'x'.repeat(500)}},...rep.checks.slice(1)]}],
  ['extra check field',{...rep,checks:[{...ck,text:'page text'},...rep.checks.slice(1)]}],
  ['extra top-level field',{...rep,screenshot:'data:image/png;base64,AAAA'}],
  ['unknown area',{...rep,checks:[{...ck,area:'misc'},...rep.checks.slice(1)]}],
  ['id/repo mismatch',{...rep,checks:[{...ck,repo:'friends'},...rep.checks.slice(1)]}],
  ['unknown id',{...rep,checks:[{...ck,id:'inspect.concerts.mobile.whatever'},...rep.checks.slice(1)]}],
  ['too many checks',{...rep,checks:Array.from({length:401},(_,i)=>({...ck,id:'inspect.concerts.mobile.view.v'+'abcdefghijklmnopqrst'[i%20]+i}))}],
  ['sources not an object',{...rep,sources:'mr-tanq/concerts'}],
  ['sources unknown app',{...rep,sources:{...rep.sources,other:src}}],
  ['source extra field',{...rep,sources:{concerts:{...src,token:'x'}}}],
  ['source wrong repository',{...rep,sources:{concerts:{...src,repository:'evil/concerts'}}}],
  ['source wrong url',{...rep,sources:{concerts:{...src,url:'https://evil.example/'}}}],
  ['proven without sha',{...rep,sources:{concerts:{...src,latestMainSha:null}}}],
  ['inspected although the deployment changed',{...rep,sources:{concerts:{...src,deployedShaAfter:SHA2,deploymentStable:false}}}],
  ['inspected sha not the deployed one',{...rep,sources:{concerts:{...src,inspectedSha:SHA2}}}],
  ['check without source',{...rep,sources:{friends:{...src,repository:'mr-tanq/listening-mirror-friends',url:'https://mr-tanq.github.io/listening-mirror-friends/'}}}],
  ['deployment check disagrees with sources',{...rep,checks:rep.checks.map(c=>c===dep?{...dep,evidence:{...dep.evidence,deployedSha:SHA2}}:c)}],
  ['pass without an inspected version',{...rep,sources:{concerts:{...src,deployedSha:null,deployedShaAfter:null,deployedProven:false,deploymentStable:null,inspectedSha:null}},
   checks:rep.checks.map(c=>c===dep?{...dep,evidence:{...dep.evidence,deployedSha:null,deployedShaAfter:null}}:c)}],
  ['L2 sources unchecked',{...h,sources:{}}],['L2 proven without sha',{...h,sources:{...h.sources,friends:{...h.sources.friends,proven:true}}}],
  ['L2 unknown top-level field',{...h,extra:1}],
  ['inspected while a newer deployment was in progress',{...rep,sources:{concerts:{...src,deploymentPending:true}},checks:rep.checks.map(c=>c===dep?{...dep,evidence:{...dep.evidence,deploymentPending:true}}:c)}],
  ['inspected although the live content differs',{...rep,sources:{concerts:{...src,contentMatchesMain:false}},checks:rep.checks.map(c=>c===dep?{...dep,evidence:{...dep.evidence,contentMatchesMain:false}}:c)}],
  ['inspected with the pending state unknown',{...rep,sources:{concerts:{...src,deploymentPending:null}},checks:rep.checks.map(c=>c===dep?{...dep,evidence:{...dep.evidence,deploymentPending:null}}:c)}],
  ['sources disagree with the deployment check (pending)',{...rep,sources:{concerts:{...src,deploymentPending:true,inspectedSha:null}}}],
  ['L3 reason not in the L3 list',{...rep,checks:[{...ck,reason:'looks_fine_to_me'},...rep.checks.slice(1)]}],
  ['L2 reason in an L3 report',{...rep,checks:[{...ck,reason:'fresh'},...rep.checks.slice(1)]}],
  ['L3 reason in an L2 report',{...h,checks:[{...h.checks[0],reason:'view_rendered'},...h.checks.slice(1)]}],
  ['L2 reason not in the L2 list',{...h,checks:[{...h.checks[0],reason:'all_good'},...h.checks.slice(1)]}]];
 for(const [why,r] of bad)assert.throws(()=>validateReport(r),/bad_report/,why);
});
test('the inspected version stays unknown while a deployment is pending or the live content differs (runner and contract agree)',async()=>{
 const run=(before,after)=>runInspection({chromium:noBrowser,devices:{},targets:['concerts'],views:{concerts:[{id:'mirror'}]},deployment:{concerts:before},
  recheckDeployment:async()=>after,provenance:P,now:'2026-12-01T12:00:00.000Z'});
 for(const [why,before,after,reason] of [
  ['pending before',{...proven,pending:true,contentMatchesMain:true,filesCompared:2},proven,'deployment_in_progress'],
  ['pending after',{...proven,contentMatchesMain:true,filesCompared:2},{...proven,pending:true},'deployment_in_progress'],
  ['content differs',{...proven,contentMatchesMain:false,filesCompared:2},proven,'content_differs_from_main']]){
  const rep=await run(before,after);
  assert.equal(validateReport(rep),true,why);
  assert.equal(rep.sources.concerts.deploymentStable,true,why);assert.equal(rep.sources.concerts.inspectedSha,null,why);
  assert.equal(by(rep.checks,'deployment.concerts').reason,reason,why);
 }
 const ok=await run({...proven,contentMatchesMain:null,filesCompared:0},proven);
 assert.equal(ok.sources.concerts.inspectedSha,SHA,'content not compared is reported, but does not contradict the proven deployment');
});
test('reason codes are fixed lists per kind, enforced by the producers too',()=>{
 const {REASONS:L3}=require('../server/project-knowledge/inspector-checks.cjs');const {REASONS:L2}=require('../server/project-knowledge/listening-health.cjs');
 assert.ok(L3.includes('policy_bypass_detected')&&L2.includes('fresh'));
 assert.ok(L3.every(r=>/^[a-z][a-z0-9_]{0,60}$/.test(r))&&L2.every(r=>/^[a-z][a-z0-9_]{0,60}$/.test(r)));
 assert.equal(new Set(L3).size,L3.length);assert.equal(new Set(L2).size,L2.length);
 assert.throws(()=>safeEvidence({firstReason:'made_up_reason'}),/unsafe_evidence_value/);
});
test('views come from the L1 inventory; the start view is visited first',()=>{
 const inv=JSON.parse(fs.readFileSync(path.join(__dirname,'..','server','project-knowledge','listening-mirror.inventory.json'),'utf8'));
 assert.deepEqual(viewsFor(inv,'concerts').map(v=>v.id),['concerts','archive','identity','mirror','realm']);
 assert.deepEqual(viewsFor(inv,'friends').map(v=>v.id),['tonight','archive']);
 assert.deepEqual(viewsFor(null,'concerts'),[]);assert.deepEqual(viewsFor(inv,'nobody'),[]);
});
test('the Inspector only clicks listed read-only controls, keeps no screenshots or page text, and closes egress outside the route',()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','scripts','luna-inspector.cjs'),'utf8');
 assert.doesNotMatch(src,/screenshot\(|\.fill\(|keyboard\.type|locator\([^)]*\)\.type\(|\.press\('(?!Escape)|setInputFiles|storageState|copilot|child_process/i);
 assert.deepEqual([...src.matchAll(/\.click\(/g)].length,3,'tab buttons, the Settings button, the listed close button');
 assert.match(src,/serviceWorkers:'block'/);assert.match(src,/routeWebSocket/);
 assert.match(src,/const req=route\.request\(\);tracker\.mark\(req\);/,'every request is marked before any early return');
 assert.match(src,/!marked\.has\(r\)/,'the bypass detector compares Request objects, not URLs');
 assert.equal([...src.matchAll(/writeFileSync/g)].length,1);
 const a=launchArgs();
 assert.ok(a.includes('--proxy-server=http://127.0.0.1:9')&&a.includes('--proxy-bypass-list=<-loopback>'),'browser traffic outside the route goes to a closed local port');
 assert.ok(a.includes('--host-resolver-rules=MAP * ~NOTFOUND'),'no DNS by the browser (prefetch, preconnect)');
 assert.ok(a.includes('--force-webrtc-ip-handling-policy=disable_non_proxied_udp'),'no direct WebRTC UDP');
});
test('the Actions workflow: manual + one daily schedule gated OFF by a variable; read-only, no secrets, AI or screenshots',()=>{
 const y=fs.readFileSync(path.join(__dirname,'..','.github','workflows','luna-app-inspector.yml'),'utf8').split('\n').filter(l=>!/^\s*#/.test(l)).join('\n');
 assert.match(y,/^on:\n  workflow_dispatch: \{\}\n  schedule:\n    - cron: '47 5 \* \* \*'\npermissions:\n  contents: read\n/m,'manual dispatch kept; exactly one daily schedule');
 assert.equal([...y.matchAll(/cron:/g)].length,1);
 assert.match(y,/jobs:\n  inspect:\n    if: github\.event_name == 'workflow_dispatch' \|\| vars\.LUNA_SCHEDULED_REPORTS == 'on'\n    runs-on:/);
 assert.doesNotMatch(y,/pull_request|push:|workflow_run|secrets\.|: write|copilot|\.png|screenshot|trace/i);
 assert.equal([...y.matchAll(/persist-credentials: false/g)].length,3);
 assert.match(y,/path: luna-app-inspection\.json/);assert.match(y,/retention-days: 7/);assert.match(y,/playwright@1\.49\.1/);
});
