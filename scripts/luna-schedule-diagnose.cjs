#!/usr/bin/env node
'use strict';
/* Luna 2.0, L11.1 — read-only diagnosis of the GitHub schedules behind the automatic report pipeline.
 * For each UTC day it compares the cron slots written in the committed workflow files with the runs GitHub
 * really CREATED for the `schedule` event, for the two Luna workflows and one control workflow of the same
 * repository (the V5 watch, which has run on a schedule for weeks).
 *
 * What it can tell apart (from GitHub's run history alone):
 *   not_created      no scheduled run at all that day: GitHub never fired the schedule. The repository variable
 *                    LUNA_SCHEDULED_REPORTS cannot cause this: with the variable off GitHub still CREATES the
 *                    run and only skips its job (the pipeline then records `skipped`).
 *   created_skipped  GitHub fired the schedule, the job was skipped (LUNA_SCHEDULED_REPORTS is not 'on').
 *   created          GitHub fired the schedule and the job ran (success, failure or still running).
 * The control workflow shows whether GitHub dropped schedules in this repository that day.
 *
 *   node scripts/luna-schedule-diagnose.cjs 2026-12-03 [2026-12-04 ...]
 * GET only, public run history (a GITHUB_TOKEN in the environment is used if present, never printed).
 * No dispatch, no write, no variable or secret is read or changed. Prints one JSON document. */
const fs=require('node:fs'),path=require('node:path');
const REPO='mr-tanq/paperworld';
const LUNA=Object.freeze(['luna-data-health.yml','luna-app-inspector.yml']);
const CONTROL='paperworld-v5-unattended.yml';
const DAY=/^\d{4}-\d{2}-\d{2}$/;

// The cron lines of a committed workflow file (only the forms these workflows use).
function cronsOf(yaml){return [...String(yaml).matchAll(/^\s*-\s*cron:\s*'([^']+)'\s*$/gm)].map(m=>m[1])}
// The UTC slots ("HH:MM") a cron fires on one day: "M H * * *" and "M */N * * *" only; anything else is refused.
function slots(cron){
 const m=/^(\d{1,2}) (\*\/(\d{1,2})|\d{1,2}) \* \* \*$/.exec(cron||'');
 if(!m)throw Error('cron_form_not_supported');
 const minute=+m[1],hours=m[3]?Array.from({length:24},(_,h)=>h).filter(h=>h%+m[3]===0):[+m[2]];
 if(minute>59||hours.some(h=>h>23))throw Error('cron_form_not_supported');
 return hours.map(h=>String(h).padStart(2,'0')+':'+String(minute).padStart(2,'0'));
}
// One workflow, one UTC day: expected slots vs the scheduled runs GitHub created.
function dayOf(file,crons,runs,day){
 if(!DAY.test(day))throw Error('bad_day');
 const expected=crons.flatMap(slots).sort();
 const created=(Array.isArray(runs)?runs:[]).filter(r=>r&&r.event==='schedule'&&r.path==='.github/workflows/'+file&&
  typeof r.created_at==='string'&&r.created_at.slice(0,10)===day).sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
 // how late GitHub created the run: minutes after the latest slot at or before it (null if none that day)
 const late=at=>{const t=Date.parse(at),past=expected.map(x=>Date.parse(day+'T'+x+':00Z')).filter(x=>x<=t);return past.length?Math.round((t-Math.max(...past))/60000):null};
 const out=created.map(r=>({created_at:r.created_at,status:r.status||null,conclusion:r.conclusion||null,minutes_after_slot:late(r.created_at)}));
 const verdict=!created.length?'not_created':created.every(r=>r.conclusion==='skipped')?'created_skipped':'created';
 return {workflow:file,day,expected_slots:expected,created:out,dropped_slots:Math.max(0,expected.length-created.length),verdict};
}
// The whole diagnosis: Luna workflows + control, per day, and what that means for the pipeline.
function diagnose({workflows,days}){
 const rows=days.map(day=>{
  const luna=LUNA.map(f=>dayOf(f,workflows[f].crons,workflows[f].runs,day));
  const control=dayOf(CONTROL,workflows[CONTROL].crons,workflows[CONTROL].runs,day);
  const cause=luna.every(x=>x.verdict==='not_created')
   ?(control.dropped_slots>0?'github_schedule_not_fired_repository_wide':'github_schedule_not_fired_luna_only')
   :luna.some(x=>x.verdict==='created_skipped')?'scheduled_reports_variable_not_on'
   :luna.some(x=>x.verdict==='not_created')?'github_schedule_not_fired_partly':'runs_created';
  return {day,cause,luna,control};
 });
 return {repository:REPO,note:'GitHub run history only. LUNA_SCHEDULED_REPORTS is not readable here; a skipped run would prove it is off.',days:rows};
}

async function main(argv,{fetcher=fetch,token=process.env.GITHUB_TOKEN}={}){
 const days=argv.filter(a=>DAY.test(a));
 if(!days.length||days.length!==argv.length)throw Error('usage: node scripts/luna-schedule-diagnose.cjs YYYY-MM-DD [...]');
 const workflows={};
 for(const f of [...LUNA,CONTROL]){
  const crons=cronsOf(fs.readFileSync(path.join(__dirname,'..','.github','workflows',f),'utf8'));
  const runs=[];
  for(const day of days){
   const r=await fetcher('https://api.github.com/repos/'+REPO+'/actions/workflows/'+f+'/runs?event=schedule&per_page=100&created='+day,
    {method:'GET',redirect:'error',headers:{Accept:'application/vnd.github+json','User-Agent':'paperworld-luna-schedule-diagnose',
     ...(typeof token==='string'&&token.length>=20?{Authorization:'Bearer '+token}:{})}});
   if(!r?.ok)throw Error('github_http_'+(r?.status||0));
   const j=await r.json();runs.push(...(Array.isArray(j?.workflow_runs)?j.workflow_runs:[]));
  }
  workflows[f]={crons,runs};
 }
 return diagnose({workflows,days});
}
module.exports={cronsOf,slots,dayOf,diagnose,main,LUNA,CONTROL};
if(require.main===module)main(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r,null,1)),e=>{console.error(String(e.message||e));process.exit(1)});
