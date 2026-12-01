'use strict';
// Luna 2.0, L1: Listening Mirror inventory generator + drift test.
// Synthetic fixtures only; no network, no AI, no schedule; the 24 golden prompts are untouched.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {buildInventory,diffInventory,SCHEMA,_internal}=require('../server/project-knowledge/listening-inventory.cjs');
const {SCHEMA:DATA_SCHEMA}=require('../server/project-knowledge/listening-data-schema.cjs');
const {run,verifyCheckout,githubRepo}=require('../scripts/listening-inventory.cjs');
const FIX=path.join(__dirname,'fixtures','listening-inventory');
const SHA_C='c'.repeat(40),SHA_F='f'.repeat(40);
const build=(c=path.join(FIX,'concerts'),f=path.join(FIX,'friends'),o={})=>buildInventory({concerts:{dir:c,sha:o.cs||SHA_C},...(f?{friends:{dir:f,sha:o.fs||SHA_F}}:{})});
const copy=()=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'luna-inv-'));fs.cpSync(FIX,d,{recursive:true});return d};
const quiet=()=>{const lines=[];return {lines,log:l=>lines.push(l),err:l=>lines.push(l)}};
// A real git checkout of a fixture (local only): returns its HEAD.
const git=(dir,...a)=>execFileSync('git',['-C',dir,'-c','user.name=Synthetic','-c','user.email=synthetic@example.invalid','-c','commit.gpgsign=false',...a],{encoding:'utf8'}).trim();
function repo(dir,url){git(dir,'init','-q');git(dir,'add','-A');git(dir,'commit','-q','-m','synthetic');git(dir,'remote','add','origin',url);return git(dir,'rev-parse','HEAD')}
const URL_C='https://github.com/mr-tanq/concerts.git',URL_F='https://github.com/mr-tanq/listening-mirror-friends';

test('builds a complete inventory from a checkout: views, Settings, modules, workflows, data, hosts, Android, contract',()=>{
 const inv=build();
 assert.equal(inv.schema,SCHEMA);assert.equal(inv.complete,true);
 const c=inv.concerts;
 assert.equal(c.repository,'mr-tanq/concerts');assert.equal(c.sha,SHA_C);assert.deepEqual(c.issues,[]);assert.equal(c.complete,true);
 assert.deepEqual(c.views,[{id:'nav-archive',label:'Archive'},{id:'nav-mirror',label:'Mirror'},{id:'panel-archive',label:'Archive'},{id:'panel-mirror',label:'Mirror'}]);
 assert.deepEqual(c.settings,{button:true,fields:['in-owner','in-token']});
 assert.deepEqual(c.modules,[{file:'js/app.js',imports:['js/archive.js','js/mirror.js']},{file:'js/archive.js',imports:[]},{file:'js/mirror.js',imports:[]}]);
 assert.deepEqual(c.workflows,[
  {file:'.github/workflows/discover.yml',name:'Discover concerts',triggers:['schedule','workflow_dispatch'],schedules:['0 13,19 * * *'],declaredPermissions:{contents:'write'},secrets:['LASTFM_API_KEY']},
  {file:'.github/workflows/tests.yml',name:'Tests',triggers:['pull_request','push'],schedules:[],declaredPermissions:'read-all',secrets:[]}]);
 assert.deepEqual(c.hosts,{client:['api.github.com','fonts.googleapis.com','lrclib.net'],scripts:['ws.audioscrobbler.com','www.podiuminfo.nl']},
  'test files and XML namespaces are not hosts');
 assert.deepEqual(c.android,{companion:true,webWrapper:false});
 assert.deepEqual(c.paperworld,{projectId:'listening',directorId:'listening-director',allowedPaths:['js/','tests/'],protectedPaths:['.github/'],requiredTestIds:['synthetic_test'],maxFiles:3});
 const f=inv.friends;
 assert.equal(f.complete,true);
 assert.deepEqual(f.views,[{id:'nav-archive',label:'Archive'},{id:'nav-tonight',label:'Tonight'}]);
 assert.deepEqual(f.workflows[0].triggers,['push','schedule','workflow_dispatch']);assert.deepEqual(f.workflows[0].schedules,['19 5 * * *']);
 assert.ok(!('paperworld' in f),'Friends Edition has no Task Engine contract (monitoring only)');
});

// ---------- 2. privacy: a schema allowlist, shape only for the rest ----------
test('privacy: allowlisted field names only; unknown keys counted; unknown files shape-only, whatever their size',()=>{
 const inv=build();const text=JSON.stringify(inv);
 const by=Object.fromEntries(inv.concerts.dataFiles.map(d=>[d.file,d]));
 assert.deepEqual(by['data/recommendations.json'],{file:'data/recommendations.json',shape:'object',schema:'known',keys:['$schema','concerts','meta'],
  metaKeys:['crawl','lastUpdated','runStatus'],timestampFields:['meta.lastUpdated']});
 // A SMALL map keyed by people inside a known file: never named, only counted.
 assert.deepEqual(by['data/planned.json'],{file:'data/planned.json',shape:'object',schema:'known',keys:['$schema','concerts','meta'],unknownKeyCount:1,
  metaKeys:['lastUpdated','note'],unknownMetaKeyCount:1,timestampFields:['meta.lastUpdated']});
 // A small unknown file keyed by people, and a large unknown map: shape only, no names, no count.
 assert.deepEqual(by['data/friends-notes.json'],{file:'data/friends-notes.json',shape:'object',schema:'unknown'});
 assert.deepEqual(by['data/artist-tags.json'],{file:'data/artist-tags.json',shape:'object',schema:'unknown'});
 assert.deepEqual(by['data/identity.json'].metaKeys,['lastUpdated','lastfmUser'],'the field NAME is allowlisted; its value never appears');
 for(const value of ['Jane Private','John Private','synthetic-private-user','Synthetic Private Name','Synthetic Band','Synthetic Artist','2026-01-01','SUCCESS','synthetic note'])
  assert.ok(!text.includes(value),'no value or data-keyed name leaks: '+value);
 assert.doesNotMatch(text,/ghp_|github_pat_|sb_secret_|eyJ[A-Za-z0-9_-]{10}/,'no token-looking strings');
});
test('the allowlist is per repository and per file, and holds field names only',()=>{
 for(const [repo,files] of Object.entries(DATA_SCHEMA)){
  assert.match(repo,/^mr-tanq\/(concerts|listening-mirror-friends)$/);
  for(const [file,s] of Object.entries(files)){
   assert.match(file,/^data\/[a-z0-9-]+\.json$/);
   for(const k of [...s.keys,...(s.metaKeys||[])])assert.match(k,/^\$?[a-z][A-Za-z0-9]{0,30}$/,repo+' '+file+' '+k);
  }
 }
 // A concerts schema does not apply to a Friends file of the same name.
 const d=copy();fs.writeFileSync(path.join(d,'friends','data','archive.json'),'{"concerts":[],"meta":{}}');
 const f=Object.fromEntries(build(path.join(d,'concerts'),path.join(d,'friends')).friends.dataFiles.map(x=>[x.file,x]));
 assert.deepEqual(f['data/archive.json'],{file:'data/archive.json',shape:'object',schema:'unknown'});
});

// ---------- 3. incomplete is never "empty" ----------
test('incomplete sources are recorded, never silently empty: missing, invalid JSON, symlinks, not a file',()=>{
 const d=copy(),C=path.join(d,'concerts');
 fs.rmSync(path.join(C,'.github'),{recursive:true});
 fs.writeFileSync(path.join(C,'data','broken.json'),'{not json');
 fs.symlinkSync(path.join(C,'data','identity.json'),path.join(C,'data','linked.json'));
 fs.symlinkSync('/etc',path.join(C,'js','outside.js'));
 fs.rmSync(path.join(C,'.paperworld','project.json'));fs.mkdirSync(path.join(C,'.paperworld','project.json'));
 const inv=build(C,path.join(d,'friends'));
 assert.equal(inv.complete,false);assert.equal(inv.concerts.complete,false);assert.equal(inv.friends.complete,true);
 assert.deepEqual(inv.concerts.issues,[
  {path:'.github/workflows',problem:'missing'},
  {path:'.paperworld/project.json',problem:'not_a_file'},
  {path:'data/broken.json',problem:'invalid_json'},
  {path:'data/linked.json',problem:'symlink'},
  {path:'js/outside.js',problem:'symlink'}]);
 assert.deepEqual(inv.concerts.workflows,[],'the list is empty, but the inventory says why: it is not complete');
 assert.equal(inv.concerts.dataFiles.find(x=>x.file==='data/identity.json').schema,'known','the real identity.json is still read normally');
 const linked=inv.concerts.dataFiles.find(x=>x.file==='data/linked.json');assert.equal(linked,undefined,'a symlink is never followed');
 // Symlinked required folder and index.
 const e=copy(),E=path.join(e,'concerts');
 fs.renameSync(path.join(E,'data'),path.join(e,'real-data'));fs.symlinkSync(path.join(e,'real-data'),path.join(E,'data'));
 fs.renameSync(path.join(E,'index.html'),path.join(e,'index.html'));fs.symlinkSync(path.join(e,'index.html'),path.join(E,'index.html'));
 const inv2=build(E,null);
 assert.deepEqual(inv2.concerts.issues,[{path:'data',problem:'symlink'},{path:'index.html',problem:'symlink'}]);
 assert.deepEqual(inv2.concerts.views,[]);
});
test('a symlinked folder ON THE WAY is reported at that folder and never followed (L1 follow-up)',()=>{
 const d=copy(),C=path.join(d,'concerts');
 // .github -> a folder outside the checkout that holds a workflows/ directory.
 const outside=path.join(d,'outside-github');fs.renameSync(path.join(C,'.github'),outside);fs.symlinkSync(outside,path.join(C,'.github'));
 // js -> outside: js/app.js must not be read through it.
 const outJs=path.join(d,'outside-js');fs.renameSync(path.join(C,'js'),outJs);fs.symlinkSync(outJs,path.join(C,'js'));
 // A symlinked sub-folder inside scripts/ (walked recursively).
 fs.mkdirSync(path.join(d,'outside-lib'));fs.writeFileSync(path.join(d,'outside-lib','x.mjs'),"const u='https://leak.example.org/'");
 fs.symlinkSync(path.join(d,'outside-lib'),path.join(C,'scripts','linked-lib'));
 const inv=build(C,null).concerts;
 assert.deepEqual(inv.issues,[{path:'.github',problem:'symlink'},{path:'js',problem:'symlink'},{path:'scripts/linked-lib',problem:'symlink'}],
  'one issue per symlinked folder; nothing below it is read or reported as missing');
 assert.equal(inv.complete,false);
 assert.deepEqual(inv.workflows,[]);assert.deepEqual(inv.modules,[]);assert.deepEqual(inv.settings.fields,[],'js/app.js was not read through the link');
 assert.ok(!inv.hosts.scripts.includes('leak.example.org'),'nothing behind a symlinked folder is read');
});
test('drift needs two complete inventories: an incomplete side gives no result, not "no drift" and not "removed"',()=>{
 const base=build();
 const d=copy();fs.rmSync(path.join(d,'concerts','.github'),{recursive:true});
 const broken=build(path.join(d,'concerts'),path.join(d,'friends'));
 assert.deepEqual(diffInventory(base,broken),{valid:false,reason:'current_incomplete',drift:[]});
 assert.deepEqual(diffInventory(broken,base),{valid:false,reason:'stored_incomplete',drift:[]});
 assert.equal(diffInventory({...base,schema:'paperworld-listening-inventory-v1'},base).valid,false,'another schema is not comparable');
});
test('drift: a new tab, schedule, workflow, data file, data key, host or module is reported; a new commit alone is not',()=>{
 const base=build();
 assert.deepEqual(diffInventory(base,build(undefined,undefined,{cs:'1'.repeat(40),fs:'2'.repeat(40)})),{valid:true,drift:[]},'only the SHAs changed');
 const d=copy(),C=path.join(d,'concerts');
 fs.writeFileSync(path.join(C,'index.html'),fs.readFileSync(path.join(C,'index.html'),'utf8').replace('</body>','<section id="panel-realm" class="tab-panel"></section><section id="panel-radio" class="tab-panel"></section></body>'));
 fs.writeFileSync(path.join(C,'.github/workflows/discover.yml'),fs.readFileSync(path.join(C,'.github/workflows/discover.yml'),'utf8').replace('0 13,19 * * *','0 7 * * *'));
 fs.writeFileSync(path.join(C,'.github/workflows/setlists.yml'),'name: Fetch setlists\non:\n  workflow_dispatch:\npermissions:\n  contents: write\njobs: {}\n');
 fs.writeFileSync(path.join(C,'data/setlists.json'),'{"meta":{"lastUpdated":"x"},"setlists":[]}');
 fs.writeFileSync(path.join(C,'data/recommendations.json'),'{"$schema":"s","meta":{"lastUpdated":"x","runStatus":"SUCCESS","crawl":{}},"concerts":[],"festivals":[]}');
 fs.writeFileSync(path.join(C,'js/mirror.js'),"export function mount(){return fetch('https://api.example-lyrics.net/v1')}");
 fs.writeFileSync(path.join(C,'js/radio.js'),'export const r=1;');
 fs.rmSync(path.join(C,'android-companion'),{recursive:true});
 const r=diffInventory(base,build(C,path.join(d,'friends')));
 assert.equal(r.valid,true);
 assert.deepEqual(r.drift.map(x=>x.area+' '+x.change+' '+x.id),[
  'android changed android',
  'dataFiles changed data/recommendations.json',
  'dataFiles added data/setlists.json',
  'hosts.client added api.example-lyrics.net',
  'hosts.client removed lrclib.net',
  'modules added js/radio.js',
  'views added panel-radio',
  'views added panel-realm',
  'workflows changed .github/workflows/discover.yml',
  'workflows added .github/workflows/setlists.yml']);
 assert.equal(build(C,null).concerts.views.find(v=>v.id==='panel-radio').label,null,'an unknown tab has no label until the knowledge is updated');
});

// ---------- 1. provenance (CLI only) ----------
test('provenance: the CLI proves repository root, exact HEAD, github.com identity and a clean work tree',()=>{
 const d=copy(),C=path.join(d,'concerts'),F=path.join(d,'friends');
 const cs=repo(C,URL_C),fs_=repo(F,URL_F);
 assert.equal(verifyCheckout({dir:C,repository:'mr-tanq/concerts',sha:cs}),null);
 assert.equal(verifyCheckout({dir:F,repository:'mr-tanq/listening-mirror-friends',sha:fs_}),null);
 assert.equal(verifyCheckout({dir:C,repository:'mr-tanq/concerts',sha:'0'.repeat(40)}),'head_is_not_the_given_commit');
 assert.equal(verifyCheckout({dir:F,repository:'mr-tanq/concerts',sha:fs_}),'origin_is_not_mr-tanq/concerts');
 assert.equal(verifyCheckout({dir:path.join(C,'js'),repository:'mr-tanq/concerts',sha:cs}),'not_the_repository_root');
 assert.equal(verifyCheckout({dir:path.join(d,'nowhere'),repository:'mr-tanq/concerts',sha:cs}),'checkout_missing');
 const plain=copy();assert.equal(verifyCheckout({dir:path.join(plain,'concerts'),repository:'mr-tanq/concerts',sha:cs}),'not_a_git_checkout');
 // Dirty: modified, untracked, staged, ignored (only node_modules/ and .source/ may be ignored).
 fs.appendFileSync(path.join(C,'js','app.js'),'\n// local edit');
 assert.equal(verifyCheckout({dir:C,repository:'mr-tanq/concerts',sha:cs}),'checkout_not_clean');
 git(C,'checkout','--','js/app.js');
 fs.writeFileSync(path.join(C,'js','extra.js'),'');assert.equal(verifyCheckout({dir:C,repository:'mr-tanq/concerts',sha:cs}),'checkout_not_clean');
 fs.rmSync(path.join(C,'js','extra.js'));
 fs.writeFileSync(path.join(C,'.gitignore'),'secret-local.json\nnode_modules/\n');git(C,'add','.gitignore');
 assert.equal(verifyCheckout({dir:C,repository:'mr-tanq/concerts',sha:cs}),'checkout_not_clean','staged');
 const c2=(git(C,'commit','-q','-m','ignore'),git(C,'rev-parse','HEAD'));
 fs.writeFileSync(path.join(C,'data','secret-local.json'),'{}');
 assert.equal(verifyCheckout({dir:C,repository:'mr-tanq/concerts',sha:c2}),'checkout_not_clean','an ignored file would be read: refused');
 fs.rmSync(path.join(C,'data','secret-local.json'));
 fs.mkdirSync(path.join(C,'node_modules','x'),{recursive:true});fs.writeFileSync(path.join(C,'node_modules','x','i.js'),'');
 assert.equal(verifyCheckout({dir:C,repository:'mr-tanq/concerts',sha:c2}),null,'node_modules is never read');
 // Remote identity forms.
 assert.equal(githubRepo('https://github.com/Mr-Tanq/Concerts.git'),'mr-tanq/concerts');
 assert.equal(githubRepo('git@github.com:mr-tanq/concerts.git'),'mr-tanq/concerts');
 for(const bad of ['https://gitlab.com/mr-tanq/concerts','https://github.com.evil.example/mr-tanq/concerts','https://github.com/mr-tanq/concerts/extra','file:///tmp/concerts',''])
  assert.equal(githubRepo(bad),null,bad);
});
test('CLI: build/check only on proven checkouts and complete inventories; exit 0/1/2; nothing else is written',()=>{
 const d=copy(),C=path.join(d,'concerts'),F=path.join(d,'friends'),out=path.join(d,'inv.json');
 const cs=repo(C,URL_C),fs_=repo(F,URL_F);
 const base=['--concerts',C,'--concerts-sha',cs,'--friends',F,'--friends-sha',fs_];
 let q=quiet();assert.equal(run(['build',...base,'--out',out],q),0,q.lines.join('\n'));
 assert.deepEqual(JSON.parse(fs.readFileSync(out,'utf8')),JSON.parse(JSON.stringify(build(C,F,{cs,fs:fs_}))));
 q=quiet();assert.equal(run(['check',...base,'--against',out],q),0);assert.match(q.lines[0],/^no drift/);
 // Drift needs a NEW commit (a dirty tree is refused, not compared).
 fs.writeFileSync(path.join(C,'js','radio.js'),'');
 q=quiet();assert.equal(run(['check',...base,'--against',out],q),2);assert.match(q.lines[0],/^unproven_checkout: concerts: checkout_not_clean$/);
 git(C,'add','-A');git(C,'commit','-q','-m','radio');const cs2=git(C,'rev-parse','HEAD');
 q=quiet();assert.equal(run(['check','--concerts',C,'--concerts-sha',cs2,'--friends',F,'--friends-sha',fs_,'--against',out],q),1);
 assert.match(q.lines[0],/^drift: 1 change\(s\); Luna's knowledge is out of date$/);assert.equal(q.lines[1],' - concerts modules added: js/radio.js');
 q=quiet();assert.equal(run(['check',...base,'--against',out],q),2,'the old SHA is no longer HEAD');assert.match(q.lines[0],/head_is_not_the_given_commit/);
 // An incomplete (but proven) checkout: no result from check, nothing written by build.
 git(C,'rm','-q','-r','.github');git(C,'commit','-q','-m','drop workflows');const cs3=git(C,'rev-parse','HEAD');
 const args3=['--concerts',C,'--concerts-sha',cs3,'--friends',F,'--friends-sha',fs_];
 q=quiet();assert.equal(run(['check',...args3,'--against',out],q),2);
 assert.match(q.lines[0],/^incomplete_source:/);assert.equal(q.lines[1],' - concerts .github/workflows: missing');
 const before=fs.readFileSync(out,'utf8');
 q=quiet();assert.equal(run(['build',...args3,'--out',out],q),2);assert.equal(fs.readFileSync(out,'utf8'),before,'an incomplete inventory is never written');
 // A stored inventory that is incomplete or unreadable gives no result either.
 const bad=path.join(d,'bad.json');fs.writeFileSync(bad,JSON.stringify({...JSON.parse(before),complete:false}));
 git(C,'reset','-q','--hard',cs);
 q=quiet();assert.equal(run(['check',...base,'--against',bad],q),2);assert.match(q.lines[0],/^no_valid_result: stored_incomplete$/);
 q=quiet();assert.equal(run(['check',...base,'--against',path.join(d,'nope.json')],q),2);
 // Bad input.
 q=quiet();assert.equal(run(['check','--concerts',C,'--concerts-sha','not-a-sha'],q),2);
 q=quiet();assert.equal(run(['deploy',...base],q),2);
 q=quiet();assert.equal(run(['build','--concerts',C],q),2,'a SHA is required');
 q=quiet();assert.equal(run(['build',...base.slice(0,4),'--friends',F],q),2,'friends needs its own SHA');
 // Swapped repositories are refused by identity.
 q=quiet();assert.equal(run(['check','--concerts',F,'--concerts-sha',fs_,'--against',out],q),2);assert.match(q.lines[0],/origin_is_not_mr-tanq\/concerts/);
});
test('the CLI runs only read-only git queries',()=>{
 const calls=[];const fake=(dir,a)=>{calls.push(a[0]+' '+a[1]);if(a[0]==='rev-parse'&&a[1]==='--show-toplevel')return dir;if(a[0]==='rev-parse')return SHA_C;
  if(a[0]==='config')return URL_C;return ''};
 assert.equal(verifyCheckout({dir:path.join(FIX,'concerts'),repository:'mr-tanq/concerts',sha:SHA_C},fake),null);
 assert.deepEqual(calls,['rev-parse --show-toplevel','rev-parse HEAD','config --get','status --porcelain=v1']);
 const cli=fs.readFileSync(path.join(__dirname,'..','scripts','listening-inventory.cjs'),'utf8');
 assert.match(cli,/ALLOWED_GIT=Object\.freeze\(\['rev-parse','config','status'\]\)/);
 assert.doesNotMatch(cli,/\bfetch\(|copilot|'push'|'commit'|'checkout'|'reset'|gh api/i);
 assert.equal([...cli.matchAll(/writeFileSync/g)].length,1,'the CLI writes only the inventory file');
});
test('the workflow reader is a limited inventory parser (declared top-level permissions only)',()=>{
 const w=_internal.workflow;
 assert.deepEqual(w('x.yml','name: "Quoted"\non:\n  push:\n    paths: [data/x.json]\n  workflow_dispatch:\n    inputs:\n      live:\n        type: boolean\npermissions:\n  contents: read\n  actions: write\njobs: {}\n'),
  {file:'x.yml',name:'Quoted',triggers:['push','workflow_dispatch'],schedules:[],declaredPermissions:{actions:'write',contents:'read'},secrets:[]});
 assert.deepEqual(w('y.yml','on: workflow_dispatch\njobs: {}\n').triggers,['workflow_dispatch']);
 // Job-level permissions are NOT read: the field is "declared", never "effective".
 assert.equal(w('j.yml','on: push\njobs:\n  a:\n    permissions:\n      contents: write\n').declaredPermissions,null);
 const src=fs.readFileSync(path.join(__dirname,'..','server','project-knowledge','listening-inventory.cjs'),'utf8');
 assert.match(src,/LIMITED workflow reader/);assert.match(src,/must never be\s+\* used to decide whether a workflow is safe/);
});
test('the stored inventory of the real repositories: complete, structure only, the five tabs and Settings, no secrets',()=>{
 const p=path.join(__dirname,'..','server','project-knowledge','listening-mirror.inventory.json');
 const text=fs.readFileSync(p,'utf8'),inv=JSON.parse(text);
 assert.equal(inv.schema,SCHEMA);assert.equal(inv.complete,true);
 for(const k of ['concerts','friends']){assert.equal(inv[k].complete,true);assert.deepEqual(inv[k].issues,[]);assert.match(inv[k].sha,/^[0-9a-f]{40}$/)}
 assert.deepEqual(inv.concerts.views.filter(v=>v.id.startsWith('panel-')).map(v=>v.label),['Archive','Live','Self','Mirror','Realm']);
 assert.equal(inv.concerts.settings.button,true);
 assert.ok(inv.concerts.workflows.length>=20&&inv.concerts.workflows.every(x=>/^\.github\/workflows\/[a-z0-9-]+\.ya?ml$/.test(x.file)));
 assert.ok(inv.concerts.workflows.some(x=>x.file.endsWith('paperworld-verify.yml')),'the trusted verifier is known');
 assert.deepEqual(inv.concerts.android,{companion:true,webWrapper:true});
 assert.equal(inv.concerts.paperworld.directorId,'listening-director');
 for(const [k,repoName] of [['concerts','mr-tanq/concerts'],['friends','mr-tanq/listening-mirror-friends']])for(const d of inv[k].dataFiles){
  assert.deepEqual(Object.keys(d).filter(x=>!['file','shape','schema','keys','unknownKeyCount','metaKeys','unknownMetaKeyCount','timestampFields'].includes(x)),[],d.file);
  if(d.schema==='known')for(const key of d.keys)assert.ok(DATA_SCHEMA[repoName][d.file].keys.includes(key),'only allowlisted names: '+d.file+' '+key);
 }
 assert.doesNotMatch(text,/ghp_|github_pat_|sb_secret_|"lastfmUser":\s*"/);
 assert.ok(text.length<80000,'small enough to review');
});
test('read-only by construction: no network, process, AI or write in the generator module',()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','server','project-knowledge','listening-inventory.cjs'),'utf8');
 assert.doesNotMatch(src,/\bfetch\(|require\('node:(https?|net|child_process)'\)|copilot|writeFile|spawn|execFile/i);
});
