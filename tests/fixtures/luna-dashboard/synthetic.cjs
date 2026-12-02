'use strict';
// SYNTHETIC fixture for the Luna dashboard tests only: invented ids, SHAs and dates.
// Never shipped to the app and never written to any database.
const A='a'.repeat(40),B='b'.repeat(40),C='c'.repeat(40);
const id=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const APP_NOW=id(1),HEALTH_NOW=id(2),APP_OLD=id(3),APP_STORED=id(4);
const src=(sha,extra={})=>({repository:'x',url:'x',latestMainSha:sha,checkoutProven:true,inventorySha:sha,inventorySource:'checkout',deployedSha:sha,deployedShaAfter:sha,
 deployedProven:true,deploymentStable:true,deploymentPending:false,contentMatchesMain:true,inspectedSha:sha,...extra});
const ins=(i,kind,at,extra={})=>({id:i,kind,workflow:kind==='data_health'?'luna-data-health.yml':'luna-app-inspector.yml',run_id:100+Number(i.slice(-2)),run_attempt:1,head_sha:A,
 generated_at:at,sources:{},summary:{},derived_summary:{},checks_count:0,applied:true,skip_reason:null,artifact_digest_verified:true,ingested_at:at,...extra});
const chk=(inspection_id,check_id,area,repo,status,state,reason,use='open_or_resolve',useReason=null,evidence={})=>
 ({inspection_id,check_id,area,repo,status,state,reason,evidence,finding_use:use,finding_use_reason:useReason});
function populated(){
 const inspections=[
  ins(APP_NOW,'app_inspection','2030-05-10T10:00:00Z',{sources:{concerts:src(B,{inspectedSha:null,deploymentPending:true}),friends:src(C)},summary:{pass:6,fail:1,not_tested:1,blocked:1,inspector_error:1}}),
  ins(HEALTH_NOW,'data_health','2030-05-10T09:00:00Z',{summary:{ok:2,warning:1,fail:1,unknown:1}}),
  ins(APP_OLD,'app_inspection','2030-05-01T10:00:00Z',{sources:{concerts:src(A),friends:src(C)}}),
  ins(APP_STORED,'app_inspection','2030-04-20T10:00:00Z',{applied:false,skip_reason:'older_than_current'})];
 const checks=[
  chk(APP_NOW,'inspect.concerts.mobile.view.concerts','views','concerts','pass','ok','view_rendered'),
  chk(APP_NOW,'inspect.concerts.desktop.view.concerts','views','concerts','fail','fail','horizontal_overflow','open_or_resolve',null,{viewport:'desktop',overflowPx:42}),
  chk(APP_NOW,'inspect.concerts.mobile.view.archive','views','concerts','not_tested','unknown','behind_onboarding','none','unknown_state'),
  chk(APP_NOW,'inspect.concerts.desktop.view.archive','views','concerts','blocked','unknown','dependency_blocked','none','unknown_state',{why:'dependency_blocked'}),
  chk(APP_NOW,'inspect.concerts.mobile.view.mirror','views','concerts','inspector_error','unknown','inspector_exception','none','unknown_state'),
  chk(APP_NOW,'inspect.concerts.desktop.view.mirror','views','concerts','fail','fail','view_empty','none','version_unverified'),
  chk(APP_NOW,'inspect.concerts.mobile.load','load','concerts','pass','ok','document_loaded'),
  chk(APP_NOW,'inspect.friends.mobile.view.tonight','views','friends','pass','ok','view_rendered'),
  chk(APP_NOW,'inspect.friends.desktop.view.tonight','views','friends','pass','ok','view_rendered'),
  chk(APP_NOW,'inspect.friends.mobile.view.archive','views','friends','pass','ok','view_rendered'),
  chk(APP_NOW,'inspect.friends.desktop.view.archive','views','friends','pass','ok','view_rendered'),
  chk(APP_NOW,'deployment.friends','deployment','friends','pass','ok','deployed_is_latest_main'),
  chk(HEALTH_NOW,'freshness.discovery','discovery','concerts','stale','stale','older_than_expected'),
  chk(HEALTH_NOW,'freshness.setlists','setlists','concerts','ok','ok','fresh'),
  chk(HEALTH_NOW,'freshness.friends_events','friends','friends','ok','ok','fresh'),
  chk(HEALTH_NOW,'tickets.links','tickets','concerts','fail','fail','broken_links'),
  chk(HEALTH_NOW,'lastfm.reachable','lastfm','concerts','unknown','unknown','not_checked','none','unknown_state')];
 const f=(n,o)=>({id:id(50+n),kind:'app_inspection',check_id:'x.y.z',area:'views',repo:'concerts',status:'open',state:'fail',reason:'x',is_current_cause:true,coverage:null,occurrences:1,
  first_seen_at:'2030-05-01T10:00:00Z',last_seen_at:'2030-05-10T10:00:00Z',last_evaluated_at:'2030-05-10T10:00:00Z',resolved_at:null,last_inspection_id:APP_NOW,...o});
 const findings=[
  f(1,{check_id:'inspect.concerts.desktop.view.concerts',reason:'horizontal_overflow',status:'regressed',occurrences:3}),
  f(2,{kind:'data_health',check_id:'tickets.links',area:'tickets',reason:'broken_links',status:'acknowledged',last_inspection_id:HEALTH_NOW}),
  f(3,{kind:'data_health',check_id:'freshness.discovery',area:'discovery',state:'stale',reason:'older_than_expected',status:'in_progress',last_inspection_id:HEALTH_NOW}),
  f(4,{check_id:'inspect.friends.mobile.view.tonight',repo:'friends',reason:'view_empty',status:'resolved',resolved_at:'2030-05-10T10:00:00Z',is_current_cause:false})];
 // Stored counts match what is loaded, as after a complete read.
 for(const i of inspections)i.checks_count=checks.filter(c=>c.inspection_id===i.id).length;
 inspections.find(i=>i.id===HEALTH_NOW).derived_summary={ok:1};
 return {inspections,current:inspections.filter(i=>i.id===APP_NOW||i.id===HEALTH_NOW),
  complete:{inspections:true,watermarks:true,findings:true,transitions:true,causes:true,snapshots:true,current:true,checks:true,derived:true},failed:[],
  watermarks:[{kind:'app_inspection',inspection_id:APP_NOW},{kind:'data_health',inspection_id:HEALTH_NOW}],
  findings,checks,
  transitions:[{id:1,finding_id:findings[0].id,from_status:'resolved',to_status:'regressed',cause:'ingest',reason:'horizontal_overflow',observed_at:'2030-05-10T10:00:00Z'},
   {id:2,finding_id:findings[1].id,from_status:'open',to_status:'acknowledged',cause:'owner',reason:'owner_triage',observed_at:'2030-05-10T11:00:00Z'},
   {id:3,finding_id:findings[3].id,from_status:'open',to_status:'resolved',cause:'ingest',reason:'view_rendered',observed_at:'2030-05-10T10:00:00Z'}],
  causes:[{id:1,kind:'app_inspection',check_id:'inspect.concerts.desktop.view.concerts',from_reason:'view_empty',to_reason:'horizontal_overflow',observed_at:'2030-05-09T10:00:00Z'}],
  snapshots:[{id:id(90),generated_at:'2030-05-01T09:00:00Z',events:120,countries:30,countries_without_events:2,audit_published:3,baseline_events:120,history:'not_tested'},
   {id:id(91),generated_at:'2030-05-05T09:00:00Z',events:60,countries:30,countries_without_events:9,audit_published:3,baseline_events:120,history:'dropped'},
   {id:id(92),generated_at:'2030-05-10T09:00:00Z',events:118,countries:30,countries_without_events:2,audit_published:4,baseline_events:118,history:'recovered'}],
  derived:[{inspection_id:HEALTH_NOW,check_id:'friends.coverage_history',state:'ok',reason:'coverage_recovered',evidence:{}}]};
}
const empty=()=>({inspections:[],watermarks:[],current:[],findings:[],checks:[],transitions:[],causes:[],snapshots:[],derived:[],
 complete:{inspections:true,watermarks:true,findings:true,transitions:true,causes:true,snapshots:true,checks:true,derived:true},failed:[]});
module.exports={populated,empty,SHAS:{A,B,C},IDS:{APP_NOW,HEALTH_NOW,APP_OLD,APP_STORED}};
