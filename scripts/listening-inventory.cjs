#!/usr/bin/env node
'use strict';
/* Luna 2.0, L1 — build or check the Listening Mirror inventory (offline; no AI).
 * The caller provides LOCAL checkouts of the public repositories at known commits:
 *   node scripts/listening-inventory.cjs build --concerts <dir> --concerts-sha <40hex>
 *        [--friends <dir> --friends-sha <40hex>] [--out <file>]
 *   node scripts/listening-inventory.cjs check  (same inputs) [--against <file>]
 * build: writes the inventory (default server/project-knowledge/listening-mirror.inventory.json).
 * check: exit 0 when the checkouts match the stored inventory, exit 1 with the
 *        drift listed (a new tab, workflow, schedule, data file, host...), 2 on bad input.
 * Nothing is fetched, written to a repository, scheduled or sent anywhere. */
const fs=require('node:fs'),path=require('node:path');
const {buildInventory,diffInventory}=require('../server/project-knowledge/listening-inventory.cjs');
const DEFAULT=path.join(__dirname,'..','server','project-knowledge','listening-mirror.inventory.json');
function args(argv){
 const [cmd,...rest]=argv,o={cmd};
 for(let i=0;i<rest.length;i+=2){const k=rest[i],v=rest[i+1];if(!/^--[a-z-]+$/.test(k||'')||v===undefined)throw Error('bad_args');o[k.slice(2)]=v}
 return o;
}
function run(argv,{log=console.log,err=console.error}={}){
 let o;try{o=args(argv)}catch(_){err('usage: listening-inventory.cjs build|check --concerts <dir> --concerts-sha <sha> [--friends <dir> --friends-sha <sha>] [--out|--against <file>]');return 2}
 if(!['build','check'].includes(o.cmd)||!o.concerts||!o['concerts-sha']||(!!o.friends!==!!o['friends-sha'])){err('usage: see the header of this script');return 2}
 let inv;
 try{inv=buildInventory({concerts:{dir:o.concerts,sha:o['concerts-sha']},...(o.friends?{friends:{dir:o.friends,sha:o['friends-sha']}}:{})})}
 catch(e){err('inventory_failed: '+String(e.message).slice(0,120));return 2}
 const text=JSON.stringify(inv,null,1)+'\n';
 if(o.cmd==='build'){fs.writeFileSync(o.out||DEFAULT,text);log('inventory written: '+path.relative(process.cwd(),o.out||DEFAULT));return 0}
 let stored;try{stored=JSON.parse(fs.readFileSync(o.against||DEFAULT,'utf8'))}catch(_){err('stored_inventory_unreadable');return 2}
 const drift=diffInventory(stored,inv);
 if(!drift.length){log('no drift: the stored inventory matches '+inv.concerts.sha.slice(0,12)+(inv.friends?' / '+inv.friends.sha.slice(0,12):''));return 0}
 log('drift: '+drift.length+' change(s); Luna\'s knowledge is out of date');
 for(const d of drift)log(' - '+d.repo+' '+d.area+' '+d.change+': '+d.id);
 return 1;
}
if(require.main===module)process.exitCode=run(process.argv.slice(2));
module.exports={run};
