#!/usr/bin/env node
'use strict';
/* Luna 2.0, L1 — build or check the Listening Mirror inventory (offline; no AI).
 * The caller provides LOCAL git checkouts of the public repositories:
 *   node scripts/listening-inventory.cjs build --concerts <dir> --concerts-sha <40hex>
 *        [--friends <dir> --friends-sha <40hex>] [--out <file>]
 *   node scripts/listening-inventory.cjs check  (same inputs) [--against <file>]
 * Before anything is read, the CLI PROVES each checkout (read-only git commands):
 *   - <dir> is the top level of a git work tree (not a sub-folder);
 *   - HEAD is exactly the given commit;
 *   - remote.origin.url is github.com/<owner>/<repo> of the expected repository;
 *   - the work tree is clean: no modified, staged, untracked or ignored file
 *     (except node_modules/ and .source/, which are never read).
 * Exit codes:
 *   build: 0 written; 2 refused (bad input, unproven checkout, INCOMPLETE inventory).
 *   check: 0 no drift; 1 drift listed; 2 no valid result (bad input, unproven
 *          checkout, incomplete current or stored inventory). Never "no drift"
 *          when a source could not be read.
 * Nothing is fetched, pushed, scheduled or sent anywhere. */
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {buildInventory,diffInventory}=require('../server/project-knowledge/listening-inventory.cjs');
const DEFAULT=path.join(__dirname,'..','server','project-knowledge','listening-mirror.inventory.json');
const REPOS=Object.freeze({concerts:'mr-tanq/concerts',friends:'mr-tanq/listening-mirror-friends'});
// Read-only git queries only (rev-parse, config --get, status).
const ALLOWED_GIT=Object.freeze(['rev-parse','config','status']);
function gitRunner(dir,args){
 if(!ALLOWED_GIT.includes(args[0]))throw Error('git_command_not_allowed');
 return execFileSync('git',['-C',dir,...args],{encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:20000,
  env:{...process.env,GIT_TERMINAL_PROMPT:'0',GIT_OPTIONAL_LOCKS:'0'}}).trim();
}
// owner/repo from https://github.com/owner/repo(.git) or git@github.com:owner/repo(.git); null otherwise.
function githubRepo(url){
 const s=String(url||'').trim();
 let m=s.match(/^https:\/\/(?:[^@/]+@)?github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?\/?$/);
 if(!m)m=s.match(/^git@github\.com:([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/);
 return m?(m[1]+'/'+m[2]).toLowerCase():null;
}
const IGNORABLE=/^(node_modules|\.source)\//;
function verifyCheckout({dir,repository,sha},git=gitRunner){
 let real;try{real=fs.realpathSync(dir)}catch(_){return 'checkout_missing'}
 let top,head,origin,status;
 try{top=git(real,['rev-parse','--show-toplevel'])}catch(_){return 'not_a_git_checkout'}
 if(fs.realpathSync(top)!==real)return 'not_the_repository_root';
 try{head=git(real,['rev-parse','HEAD'])}catch(_){return 'head_unreadable'}
 if(head!==sha)return 'head_is_not_the_given_commit';
 try{origin=git(real,['config','--get','remote.origin.url'])}catch(_){return 'origin_missing'}
 if(githubRepo(origin)!==repository.toLowerCase())return 'origin_is_not_'+repository;
 try{status=git(real,['status','--porcelain=v1','--untracked-files=all','--ignored=matching'])}catch(_){return 'status_unreadable'}
 const dirty=status.split('\n').filter(Boolean).filter(l=>!(l.startsWith('!! ')&&IGNORABLE.test(l.slice(3))));
 if(dirty.length)return 'checkout_not_clean';
 return null;
}
function args(argv){
 const [cmd,...rest]=argv,o={cmd};
 for(let i=0;i<rest.length;i+=2){const k=rest[i],v=rest[i+1];if(!/^--[a-z-]+$/.test(k||'')||v===undefined)throw Error('bad_args');o[k.slice(2)]=v}
 return o;
}
const USAGE='usage: listening-inventory.cjs build|check --concerts <dir> --concerts-sha <sha> [--friends <dir> --friends-sha <sha>] [--out|--against <file>]';
const issuesText=inv=>['concerts','friends'].filter(k=>inv[k]).flatMap(k=>inv[k].issues.map(i=>' - '+k+' '+i.path+': '+i.problem));
function run(argv,{log=console.log,err=console.error,git=gitRunner}={}){
 let o;try{o=args(argv)}catch(_){err(USAGE);return 2}
 if(!['build','check'].includes(o.cmd)||!o.concerts||!o['concerts-sha']||(!!o.friends!==!!o['friends-sha'])){err(USAGE);return 2}
 for(const k of ['concerts','friends'])if(o[k]){
  if(!/^[0-9a-f]{40}$/.test(o[k+'-sha']||'')){err('bad_sha: '+k);return 2}
  const why=verifyCheckout({dir:o[k],repository:REPOS[k],sha:o[k+'-sha']},git);
  if(why){err('unproven_checkout: '+k+': '+why);return 2}
 }
 let inv;
 try{inv=buildInventory({concerts:{dir:o.concerts,sha:o['concerts-sha']},...(o.friends?{friends:{dir:o.friends,sha:o['friends-sha']}}:{})})}
 catch(e){err('inventory_failed: '+String(e.message).slice(0,120));return 2}
 if(!inv.complete){err('incomplete_source: the inventory could not be read completely; no result');for(const l of issuesText(inv))err(l);return 2}
 const text=JSON.stringify(inv,null,1)+'\n';
 if(o.cmd==='build'){fs.writeFileSync(o.out||DEFAULT,text);log('inventory written: '+path.relative(process.cwd(),o.out||DEFAULT));return 0}
 let stored;try{stored=JSON.parse(fs.readFileSync(o.against||DEFAULT,'utf8'))}catch(_){err('stored_inventory_unreadable');return 2}
 const result=diffInventory(stored,inv);
 if(!result.valid){err('no_valid_result: '+result.reason);return 2}
 if(!result.drift.length){log('no drift: the stored inventory matches '+inv.concerts.sha.slice(0,12)+(inv.friends?' / '+inv.friends.sha.slice(0,12):''));return 0}
 log('drift: '+result.drift.length+' change(s); Luna\'s knowledge is out of date');
 for(const d of result.drift)log(' - '+d.repo+' '+d.area+' '+d.change+': '+d.id);
 return 1;
}
if(require.main===module)process.exitCode=run(process.argv.slice(2));
module.exports={run,verifyCheckout,githubRepo,gitRunner};
