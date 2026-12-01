#!/usr/bin/env node
'use strict';
/* Luna 2.0, L2 — collect and evaluate Listening Mirror data health (no AI).
 *   node scripts/listening-health.cjs --concerts <checkout> --friends <checkout> --out <report.json>
 *        [--summary <file>] [--inventory <stored inventory>] [--now <ISO>]
 * Reads, and nothing else:
 *   - data files from LOCAL checkouts that are first PROVEN (L1: repository root,
 *     HEAD, github.com origin, clean tree); symlinks are never followed;
 *   - the recent runs of the watched workflows from the public GitHub REST API
 *     (api.github.com only; GET only; a token is optional and read-only);
 *   - the L1 inventory drift (stored inventory vs these checkouts).
 * Writes the report (safe aggregates only) and, optionally, a short Markdown summary.
 * A source that cannot be read becomes `unknown`, never `fail`.
 * Exit 0 when a report was written (its states say how things are), 2 on bad input. */
const fs=require('node:fs'),path=require('node:path');
const {buildInventory,diffInventory,_internal:{reader}}=require('../server/project-knowledge/listening-inventory.cjs');
const {evaluateHealth,PRODUCERS}=require('../server/project-knowledge/listening-health.cjs');
const {verifyCheckout,githubRepo,gitRunner}=require('./listening-inventory.cjs');
const STORED=path.join(__dirname,'..','server','project-knowledge','listening-mirror.inventory.json');
const REPOS=Object.freeze({concerts:'mr-tanq/concerts',friends:'mr-tanq/listening-mirror-friends'});
const API='https://api.github.com';
const DATA=Object.freeze({
 concerts:['data/recommendations.json','data/identity.json','data/listening-timeseries.json','data/setlists.json','data/warmup-setlists.json',
  'data/ticketswap.json','data/ticketswap-credits.json','data/official-ticket-offers.json','data/archive.json','data/planned.json'],
 friends:['data/events.json','data/source-audit.json']});
const RUN_EVENTS=new Set(['schedule','push','workflow_dispatch']);
function readJson(dir,rel){
 const r=reader(dir);const text=r.read(rel);
 if(text===null)return {ok:false,reason:r.issues[0]?r.issues[0].problem:'missing'};
 try{return {ok:true,json:JSON.parse(text)}}catch(_){return {ok:false,reason:'invalid_json'}}
}
// GET one workflow's recent runs on main; the answer keeps only what the checks use.
async function fetchRuns(fetcher,repository,file,token){
 const url=API+'/repos/'+repository+'/actions/workflows/'+encodeURIComponent(file.split('/').pop())+'/runs?branch=main&per_page=10&exclude_pull_requests=true';
 if(!url.startsWith(API+'/repos/'))return {ok:false,reason:'host_not_allowed'};
 let r;
 try{r=await fetcher(url,{method:'GET',redirect:'error',signal:AbortSignal.timeout(10000),
  headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28','User-Agent':'paperworld-luna-health',...(token?{Authorization:'Bearer '+token}:{})}})}
 catch(_){return {ok:false,reason:'network_error'}}
 if(!r||!r.ok)return {ok:false,reason:'http_'+(r&&Number.isInteger(r.status)?r.status:0)};
 let j;try{j=await r.json()}catch(_){return {ok:false,reason:'invalid_response'}}
 if(!j||!Array.isArray(j.workflow_runs))return {ok:false,reason:'invalid_response'};
 return {ok:true,runs:j.workflow_runs.filter(x=>x&&RUN_EVENTS.has(x.event)&&x.head_branch==='main')
  .map(x=>({id:Number.isSafeInteger(x.id)?x.id:null,headSha:typeof x.head_sha==='string'?x.head_sha:null,event:x.event,status:x.status,conclusion:x.conclusion||null,createdAt:x.created_at}))};
}
async function collect({concerts,friends,inventoryPath=STORED,now=new Date(Math.floor(Date.now())).toISOString(),fetcher=globalThis.fetch,token=process.env.GITHUB_TOKEN||'',git=gitRunner}={}){
 const dirs={concerts,friends},shas={},proven={},files={},runs={};
 for(const k of Object.keys(dirs)){
  let sha=null;
  try{sha=git(dirs[k],['rev-parse','HEAD'])}catch(_){sha=null}
  const why=sha&&/^[0-9a-f]{40}$/.test(sha)?verifyCheckout({dir:dirs[k],repository:REPOS[k],sha},git):'head_unreadable';
  proven[k]=!why;shas[k]=proven[k]?sha:null;
  for(const f of DATA[k])files[k+':'+f]=proven[k]?readJson(dirs[k],f):{ok:false,reason:'checkout_unproven'};
 }
 // The inventory of these checkouts (for schedules) and its drift against the stored one.
 let current=null;
 if(proven.concerts&&proven.friends){try{current=buildInventory({concerts:{dir:concerts,sha:shas.concerts},friends:{dir:friends,sha:shas.friends}})}catch(_){current=null}}
 let stored=null;try{stored=JSON.parse(fs.readFileSync(inventoryPath,'utf8'))}catch(_){stored=null}
 const drift=current&&stored?diffInventory(stored,current):{valid:false,reason:!current?'checkout_unproven':'stored_inventory_unreadable'};
 // Schedules are VERIFIED only when read from these proven checkouts; the stored inventory is a
 // fallback that the evaluator reports as unverified (it concludes nothing from it).
 const fromCheckouts=!!(current&&current.complete);
 const inventory=fromCheckouts?current:(stored&&stored.complete?stored:null);
 // The data producers come from the reviewed registry, never from workflow permissions.
 for(const k of Object.keys(PRODUCERS))for(const wf of Object.keys(PRODUCERS[k]))
  runs[k+':.github/workflows/'+wf]=await fetchRuns(fetcher,REPOS[k],'.github/workflows/'+wf,token);
 // No previous snapshot is trusted yet (history arrives with L4): coverage history is "not tested".
 const report=evaluateHealth({now,inventory,scheduleSource:fromCheckouts?'checkouts':'stored_inventory',files,runs,drift});
 report.sources={concerts:{repository:REPOS.concerts,sha:shas.concerts,proven:proven.concerts},friends:{repository:REPOS.friends,sha:shas.friends,proven:proven.friends}};
 return report;
}
function summaryMarkdown(rep){
 const s=rep.summary;
 return ['## Luna data health','',`ok ${s.ok} · warning ${s.warning} · fail ${s.fail} · stale ${s.stale} · unknown ${s.unknown}`,'',
  '| check | state | reason |','| --- | --- | --- |',...rep.checks.map(c=>`| ${c.id} | ${c.status} | ${c.reason} |`),''].join('\n');
}
function args(argv){const o={};for(let i=0;i<argv.length;i+=2){const k=argv[i],v=argv[i+1];if(!/^--[a-z-]+$/.test(k||'')||v===undefined)throw Error('bad_args');o[k.slice(2)]=v}return o}
async function main(argv,{log=console.log,err=console.error,...deps}={}){
 let o;try{o=args(argv)}catch(_){err('usage: listening-health.cjs --concerts <dir> --friends <dir> --out <file> [--summary <file>] [--inventory <file>] [--now <ISO>]');return 2}
 if(!o.concerts||!o.friends||!o.out){err('usage: --concerts, --friends and --out are required');return 2}
 if(o.now&&!Number.isFinite(Date.parse(o.now))){err('bad --now');return 2}
 const rep=await collect({concerts:o.concerts,friends:o.friends,inventoryPath:o.inventory||STORED,...(o.now?{now:new Date(o.now).toISOString()}:{}),...deps});
 fs.writeFileSync(o.out,JSON.stringify(rep,null,1)+'\n');
 if(o.summary)fs.appendFileSync(o.summary,summaryMarkdown(rep));
 log(`health: ok ${rep.summary.ok}, warning ${rep.summary.warning}, fail ${rep.summary.fail}, stale ${rep.summary.stale}, unknown ${rep.summary.unknown}`);
 return 0;
}
// An unexpected error is reported by its code only (never data) and exits 2: no report is better than a wrong one.
if(require.main===module)main(process.argv.slice(2)).then(c=>{process.exitCode=c},e=>{console.error('health_failed: '+String(e&&e.message||'error').replace(/[^a-z0-9_:.-]/gi,'_').slice(0,80));process.exitCode=2});
module.exports={collect,fetchRuns,summaryMarkdown,main,DATA,githubRepo};
