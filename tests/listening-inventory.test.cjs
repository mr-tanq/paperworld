'use strict';
// Luna 2.0, L1: Listening Mirror inventory generator + drift test.
// Synthetic fixtures only; no network, no AI, no schedule; the 24 golden prompts are untouched.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {buildInventory,diffInventory,SCHEMA,_internal}=require('../server/project-knowledge/listening-inventory.cjs');
const {run}=require('../scripts/listening-inventory.cjs');
const FIX=path.join(__dirname,'fixtures','listening-inventory');
const SHA_C='c'.repeat(40),SHA_F='f'.repeat(40);
const build=(c=path.join(FIX,'concerts'),f=path.join(FIX,'friends'),o={})=>buildInventory({concerts:{dir:c,sha:o.cs||SHA_C},...(f?{friends:{dir:f,sha:o.fs||SHA_F}}:{})});
const copy=()=>{const d=fs.mkdtempSync(path.join(os.tmpdir(),'luna-inv-'));fs.cpSync(FIX,d,{recursive:true});return d};
const quiet=()=>{const lines=[];return {lines,log:l=>lines.push(l),err:l=>lines.push(l)}};

test('builds the inventory from a checkout: views, Settings, modules, workflows, data, hosts, Android, contract',()=>{
 const inv=build();
 assert.equal(inv.schema,SCHEMA);
 const c=inv.concerts;
 assert.equal(c.repository,'mr-tanq/concerts');assert.equal(c.sha,SHA_C);
 assert.deepEqual(c.views,[{id:'nav-archive',label:'Archive'},{id:'nav-mirror',label:'Mirror'},{id:'panel-archive',label:'Archive'},{id:'panel-mirror',label:'Mirror'}]);
 assert.deepEqual(c.settings,{button:true,fields:['in-owner','in-token']});
 assert.deepEqual(c.modules,[{file:'js/app.js',imports:['js/archive.js','js/mirror.js']},{file:'js/archive.js',imports:[]},{file:'js/mirror.js',imports:[]}]);
 assert.deepEqual(c.workflows,[
  {file:'.github/workflows/discover.yml',name:'Discover concerts',triggers:['schedule','workflow_dispatch'],schedules:['0 13,19 * * *'],permissions:{contents:'write'},secrets:['LASTFM_API_KEY']},
  {file:'.github/workflows/tests.yml',name:'Tests',triggers:['pull_request','push'],schedules:[],permissions:'read-all',secrets:[]}]);
 assert.deepEqual(c.hosts,{client:['api.github.com','fonts.googleapis.com','lrclib.net'],scripts:['ws.audioscrobbler.com','www.podiuminfo.nl']},
  'test files and XML namespaces are not hosts');
 assert.deepEqual(c.android,{companion:true,webWrapper:false});
 assert.deepEqual(c.paperworld,{projectId:'listening',directorId:'listening-director',allowedPaths:['js/','tests/'],protectedPaths:['.github/'],requiredTestIds:['synthetic_test'],maxFiles:3});
 const f=inv.friends;
 assert.deepEqual(f.views,[{id:'nav-archive',label:'Archive'},{id:'nav-tonight',label:'Tonight'}]);
 assert.equal(f.settings.button,true);
 assert.deepEqual(f.workflows[0].triggers,['push','schedule','workflow_dispatch']);assert.deepEqual(f.workflows[0].schedules,['19 5 * * *']);
 assert.ok(!('paperworld' in f),'Friends Edition has no Task Engine contract (monitoring only)');
});
test('structure only: data KEYS, never data values; maps keyed by data keep only a count; secret NAMES only',()=>{
 const inv=build();const text=JSON.stringify(inv);
 const byFile=Object.fromEntries(inv.concerts.dataFiles.map(d=>[d.file,d]));
 assert.deepEqual(byFile['data/recommendations.json'],{file:'data/recommendations.json',shape:'object',keys:['$schema','concerts','meta'],
  metaKeys:['crawl','lastUpdated','runStatus'],timestampFields:['meta.lastUpdated']});
 assert.deepEqual(byFile['data/identity.json'].metaKeys,['lastUpdated','lastfmUser']);
 assert.deepEqual(byFile['data/artist-tags.json'],{file:'data/artist-tags.json',shape:'object',keyCount:45,timestampFields:[]},'a map keyed by artists keeps only its size');
 assert.deepEqual(byFile['data/broken.json'],{file:'data/broken.json',parseError:true});
 for(const value of ['synthetic-private-user','Synthetic Private Name','Synthetic Band','Synthetic Artist','2026-01-01','SUCCESS','secrets.LASTFM','synthetic_secret'])
  assert.ok(!text.includes(value),'no value leaks: '+value);
 assert.doesNotMatch(text,/ghp_|github_pat_|sb_secret_|eyJ[A-Za-z0-9_-]{10}/,'no token-looking strings');
});
test('deterministic: the same checkout gives the same bytes',()=>{
 assert.equal(JSON.stringify(build()),JSON.stringify(build()));
});
test('drift: a new tab, schedule, workflow, data file, data key, host or module is reported; a new commit alone is not',()=>{
 const base=build();
 assert.deepEqual(diffInventory(base,build(undefined,undefined,{cs:'1'.repeat(40),fs:'2'.repeat(40)})),[],'only the SHAs changed: no drift');
 const d=copy(),C=path.join(d,'concerts');
 fs.writeFileSync(path.join(C,'index.html'),fs.readFileSync(path.join(C,'index.html'),'utf8').replace('</body>','<section id="panel-realm" class="tab-panel"></section><section id="panel-radio" class="tab-panel"></section></body>'));
 fs.writeFileSync(path.join(C,'.github/workflows/discover.yml'),fs.readFileSync(path.join(C,'.github/workflows/discover.yml'),'utf8').replace('0 13,19 * * *','0 7 * * *'));
 fs.writeFileSync(path.join(C,'.github/workflows/setlists.yml'),'name: Fetch setlists\non:\n  workflow_dispatch:\npermissions:\n  contents: write\njobs: {}\n');
 fs.writeFileSync(path.join(C,'data/setlists.json'),'{"meta":{"lastUpdated":"x"},"setlists":[]}');
 fs.writeFileSync(path.join(C,'data/recommendations.json'),'{"$schema":"s","meta":{"lastUpdated":"x","runStatus":"SUCCESS","crawl":{}},"concerts":[],"festivals":[]}');
 fs.writeFileSync(path.join(C,'js/mirror.js'),"export function mount(){return fetch('https://api.example-lyrics.net/v1')}");
 fs.writeFileSync(path.join(C,'js/radio.js'),'export const r=1;');
 fs.rmSync(path.join(C,'android-companion'),{recursive:true});
 const drift=diffInventory(base,build(C,path.join(d,'friends')));
 assert.deepEqual(drift.map(x=>x.area+' '+x.change+' '+x.id),[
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
 const radio=build(C,null).concerts.views.find(v=>v.id==='panel-radio');
 assert.equal(radio.label,null,'an unknown tab has no label until the knowledge is updated');
 assert.deepEqual(diffInventory(base,build(C,null)).filter(x=>x.repo==='friends').map(x=>x.area+' '+x.change),['repository removed']);
});
test('CLI: build writes, check passes on a match, exits 1 on drift, 2 on bad input; nothing else is written',()=>{
 const d=copy(),out=path.join(d,'inv.json');
 const base=['--concerts',path.join(d,'concerts'),'--concerts-sha',SHA_C,'--friends',path.join(d,'friends'),'--friends-sha',SHA_F];
 let q=quiet();assert.equal(run(['build',...base,'--out',out],q),0);
 assert.deepEqual(JSON.parse(fs.readFileSync(out,'utf8')),JSON.parse(JSON.stringify(build(path.join(d,'concerts'),path.join(d,'friends')))));
 q=quiet();assert.equal(run(['check',...base,'--against',out],q),0);assert.match(q.lines[0],/^no drift/);
 fs.writeFileSync(path.join(d,'concerts','js','radio.js'),'');
 q=quiet();assert.equal(run(['check',...base,'--against',out],q),1);
 assert.match(q.lines[0],/^drift: 1 change\(s\); Luna's knowledge is out of date$/);assert.equal(q.lines[1],' - concerts modules added: js/radio.js');
 q=quiet();assert.equal(run(['check','--concerts',path.join(d,'concerts'),'--concerts-sha','not-a-sha','--against',out],q),2);
 q=quiet();assert.equal(run(['check','--concerts',path.join(d,'missing'),'--concerts-sha',SHA_C,'--against',out],q),2);
 q=quiet();assert.equal(run(['check',...base,'--against',path.join(d,'nope.json')],q),2);
 q=quiet();assert.equal(run(['deploy',...base],q),2);
 q=quiet();assert.equal(run(['build','--concerts',path.join(d,'concerts')],q),2,'a SHA is required: the inventory is always tied to a commit');
 q=quiet();assert.equal(run(['build',...base.slice(0,4),'--friends',path.join(d,'friends')],q),2,'friends needs its own SHA');
});
test('the workflow reader handles the shapes used in the repositories',()=>{
 const w=_internal.workflow;
 assert.deepEqual(w('x.yml','name: "Quoted"\non:\n  push:\n    paths: [data/x.json]\n  workflow_dispatch:\n    inputs:\n      live:\n        type: boolean\npermissions:\n  contents: read\n  actions: write\njobs: {}\n'),
  {file:'x.yml',name:'Quoted',triggers:['push','workflow_dispatch'],schedules:[],permissions:{actions:'write',contents:'read'},secrets:[]});
 assert.deepEqual(w('y.yml','on: workflow_dispatch\njobs: {}\n').triggers,['workflow_dispatch']);
 assert.deepEqual(w('z.yml','name: z\njobs: {}\n'),{file:'z.yml',name:'z',triggers:[],schedules:[],permissions:null,secrets:[]});
});
test('the stored inventory of the real repositories: valid, structure only, the five tabs and Settings, no secrets',()=>{
 const p=path.join(__dirname,'..','server','project-knowledge','listening-mirror.inventory.json');
 const text=fs.readFileSync(p,'utf8'),inv=JSON.parse(text);
 assert.equal(inv.schema,SCHEMA);
 assert.match(inv.concerts.sha,/^[0-9a-f]{40}$/);assert.match(inv.friends.sha,/^[0-9a-f]{40}$/);
 assert.deepEqual(inv.concerts.views.filter(v=>v.id.startsWith('panel-')).map(v=>v.label),['Archive','Live','Self','Mirror','Realm']);
 assert.equal(inv.concerts.settings.button,true);
 assert.ok(inv.concerts.workflows.length>=20&&inv.concerts.workflows.every(x=>/^\.github\/workflows\/[a-z0-9-]+\.ya?ml$/.test(x.file)));
 assert.ok(inv.concerts.workflows.some(x=>x.file.endsWith('paperworld-verify.yml')),'the trusted verifier is known');
 assert.deepEqual(inv.concerts.android,{companion:true,webWrapper:true});
 assert.equal(inv.concerts.paperworld.directorId,'listening-director');
 for(const d of [...inv.concerts.dataFiles,...inv.friends.dataFiles])
  assert.deepEqual(Object.keys(d).filter(k=>!['file','shape','keys','keyCount','metaKeys','metaKeyCount','timestampFields','parseError'].includes(k)),[],d.file);
 assert.doesNotMatch(text,/ghp_|github_pat_|sb_secret_|"lastfmUser":\s*"/);
 assert.ok(text.length<80000,'small enough to review');
});
test('read-only by construction: no network, process, AI or write in the generator module',()=>{
 const src=fs.readFileSync(path.join(__dirname,'..','server','project-knowledge','listening-inventory.cjs'),'utf8');
 assert.doesNotMatch(src,/\bfetch\(|require\('node:(https?|net|child_process)'\)|copilot|writeFile|spawn/i);
 const cli=fs.readFileSync(path.join(__dirname,'..','scripts','listening-inventory.cjs'),'utf8');
 assert.doesNotMatch(cli,/\bfetch\(|child_process|copilot|git push|gh api/i);
 assert.equal([...cli.matchAll(/writeFileSync/g)].length,1,'the CLI writes only the inventory file');
});
