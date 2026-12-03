#!/usr/bin/env node
'use strict';
/* Luna 2.0, L11.1 — read-only diagnosis of the GitHub schedules behind the automatic report pipeline.
 * For each UTC day it compares the cron slots written in the committed workflow files with the scheduled runs
 * GitHub's API LISTS, for the two Luna workflows and one control workflow of the same repository (the V5 watch).
 *
 * What a pipeline day ending `late` with `not_started` proves: only that no matching scheduled run was observed
 * during that day's ingestion attempts (06:05–10:00 UTC). This tool asks GitHub again, later, and keeps three
 * things apart (per workflow and day), never claiming more than the evidence it has:
 *   incomplete_evidence    the API answer was missing, failed, or did not list everything (total_count differs
 *                          from what one page returned, or more than one page): nothing is concluded;
 *   absent_at_observation  a COMPLETE answer listed no scheduled run for that day AT `observed_at` (a run created
 *                          after that moment is not excluded; `whole_day_observed` says whether the day was over);
 *   created_after_window   a run exists but was created after the ingestion window closed (delayed: the
 *                          attempts could not have seen it);
 *   created_skipped        created inside the window, job skipped (LUNA_SCHEDULED_REPORTS is not 'on');
 *   created                created inside the window, job ran (success, failure or still running).
 * The control workflow shows whether GitHub dropped or delayed schedules in this repository that day.
 *
 *   node scripts/luna-schedule-diagnose.cjs 2026-12-03 [2026-12-04 ...]
 * GET only, public run history (a GITHUB_TOKEN in the environment is used if present, never printed).
 * No dispatch, no write, no variable or secret is read or changed. Prints one JSON document. */
const fs=require('node:fs'),path=require('node:path');
const REPO='mr-tanq/paperworld';
const LUNA=Object.freeze(['luna-data-health.yml','luna-app-inspector.yml']);
const CONTROL='paperworld-v5-unattended.yml';
const WINDOW_END='10:00';// the pipeline's last attempt can start before 10:00 UTC (sql/paperworld_luna_pipeline_v1.sql)
const PAGE=100;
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
// Is one API answer complete evidence? Present, ok, a list, and total_count equal to what this single page holds.
function completeAnswer(a){
 return !!a&&a.ok===true&&Array.isArray(a.runs)&&Number.isSafeInteger(a.total_count)&&a.total_count===a.runs.length&&a.total_count<=PAGE;
}
// One workflow, one UTC day, from one API answer {ok,total_count,runs} observed at `observedAt` (ISO).
function dayOf(file,crons,answer,day,observedAt){
 if(!DAY.test(day))throw Error('bad_day');
 if(!Number.isFinite(Date.parse(observedAt||'')))throw Error('bad_observed_at');
 const expected=crons.flatMap(slots).sort();
 const base={workflow:file,day,expected_slots:expected,observed_at:observedAt,
  whole_day_observed:Date.parse(observedAt)>=Date.parse(day+'T00:00:00Z')+864e5};
 if(!completeAnswer(answer))return {...base,verdict:'incomplete_evidence',created:[],
  reason:!answer||answer.ok!==true?'api_unavailable':'api_list_incomplete'};
 const created=answer.runs.filter(r=>r&&r.event==='schedule'&&r.path==='.github/workflows/'+file&&
  typeof r.created_at==='string'&&r.created_at.slice(0,10)===day).sort((a,b)=>Date.parse(a.created_at)-Date.parse(b.created_at));
 const late=at=>{const t=Date.parse(at),past=expected.map(x=>Date.parse(day+'T'+x+':00Z')).filter(x=>x<=t);return past.length?Math.round((t-Math.max(...past))/60000):null};
 const windowEnd=Date.parse(day+'T'+WINDOW_END+':00Z');
 const out=created.map(r=>({created_at:r.created_at,status:r.status||null,conclusion:r.conclusion||null,
  minutes_after_slot:late(r.created_at),after_ingestion_window:Date.parse(r.created_at)>=windowEnd}));
 const inWindow=out.filter(r=>!r.after_ingestion_window);
 const verdict=!out.length?'absent_at_observation':!inWindow.length?'created_after_window':
  inWindow.every(r=>r.conclusion==='skipped')?'created_skipped':'created';
 return {...base,verdict,created:out,slots_without_run:Math.max(0,expected.length-out.length)};
}
// The whole diagnosis: Luna workflows + control, per day. `answers[file][day]` = {ok,total_count,runs}.
function diagnose({workflows,answers,days,observedAt}){
 const rows=days.map(day=>{
  const luna=LUNA.map(f=>dayOf(f,workflows[f].crons,answers[f]?.[day],day,observedAt));
  const control=dayOf(CONTROL,workflows[CONTROL].crons,answers[CONTROL]?.[day],day,observedAt);
  const v=luna.map(x=>x.verdict);
  const finding=v.includes('incomplete_evidence')?'incomplete_evidence':
   v.every(x=>x==='absent_at_observation')?'no_scheduled_run_listed_at_observation':
   v.includes('created_after_window')?'run_created_after_ingestion_window':
   v.includes('created_skipped')?'scheduled_reports_variable_not_on':
   v.includes('absent_at_observation')?'some_scheduled_runs_not_listed_at_observation':'runs_created_in_window';
  return {day,finding,observed_at:observedAt,whole_day_observed:luna.every(x=>x.whole_day_observed),luna,control};
 });
 return {repository:REPO,ingestion_window_end_utc:WINDOW_END,
  note:'GitHub run history as listed at observed_at. Absence is absence at that moment only. LUNA_SCHEDULED_REPORTS is not readable here; a skipped run would show it is off.',
  days:rows};
}

async function main(argv,{fetcher=fetch,token=process.env.GITHUB_TOKEN,now=()=>new Date()}={}){
 const days=argv.filter(a=>DAY.test(a));
 if(!days.length||days.length!==argv.length)throw Error('usage: node scripts/luna-schedule-diagnose.cjs YYYY-MM-DD [...]');
 const workflows={},answers={};
 const observedAt=now().toISOString();
 for(const f of [...LUNA,CONTROL]){
  workflows[f]={crons:cronsOf(fs.readFileSync(path.join(__dirname,'..','.github','workflows',f),'utf8'))};
  answers[f]={};
  for(const day of days){
   try{
    const r=await fetcher('https://api.github.com/repos/'+REPO+'/actions/workflows/'+f+'/runs?event=schedule&per_page='+PAGE+'&created='+day,
     {method:'GET',redirect:'error',headers:{Accept:'application/vnd.github+json','User-Agent':'paperworld-luna-schedule-diagnose',
      ...(typeof token==='string'&&token.length>=20?{Authorization:'Bearer '+token}:{})}});
    const j=r?.ok?await r.json():null;
    answers[f][day]={ok:r?.ok===true&&!!j,total_count:j?.total_count,runs:Array.isArray(j?.workflow_runs)?j.workflow_runs:null};
   }catch(_){answers[f][day]={ok:false}}// a failed request is incomplete evidence, never "no run"
  }
 }
 return diagnose({workflows,answers,days,observedAt});
}
module.exports={cronsOf,slots,completeAnswer,dayOf,diagnose,main,LUNA,CONTROL,WINDOW_END};
if(require.main===module)main(process.argv.slice(2)).then(r=>console.log(JSON.stringify(r,null,1)),e=>{console.error(String(e.message||e));process.exit(1)});
