'use strict';
// Shared Autonomy A1.7: every automatic or owner-visible source writes its OWN v2 contract. Offline checks of the builders,
// the watcher's policy, the dispatch reading and the SQL source. The real PostgreSQL paths run in
// tests/sql/paperworld-a1-7-source-contracts.sql and tests/integration/source-contracts-postgres.cjs.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs');
const {taskWritesAllowed}=require('../server/luna/execution.cjs');

const SQL=fs.readFileSync('sql/paperworld_source_contracts_v1.sql','utf8');
const ROLLBACK=fs.readFileSync('sql/paperworld_source_contracts_v1_rollback.sql','utf8');
const L8=fs.readFileSync('sql/paperworld_luna_finding_tasks_v1.sql','utf8');
const V2=fs.readFileSync('sql/paperworld_execution_authority_v2.sql','utf8');
const V2_ROLLBACK=fs.readFileSync('sql/paperworld_execution_authority_v2_rollback.sql','utf8');
const WATCH=fs.readFileSync('supabase/functions/paperworld-watch/index.mjs','utf8');
const OWNER='11111111-1111-4111-8111-111111111111',MISSION='33333333-3333-4333-8333-333333333333';
const KEY='ci:42:'+'a'.repeat(40),RUN='https://github.com/mr-tanq/pokemon-echoes/actions/runs/7';
const C=()=>import('../supabase/functions/paperworld-task-dispatch/authority-contract.mjs');

test('A1.7 builders: a CI initiative contract writes only inside its repository; an owner draft never writes',async()=>{
 const {buildInitiativeContract,buildDraftContract,validateContract}=await C();
 const ci=buildInitiativeContract({directorId:'pokemon-director',owner:OWNER,mission:MISSION,initiativeKey:KEY,run:RUN});
 assert.deepEqual(ci,{v:2,registry:2,director:'pokemon-director',project:'pokemon',repository:'mr-tanq/pokemon-echoes',mode:'code_change',
  writes:true,capabilities:['plan','read_repo','write_branch','run_tests','draft_pr'],subject:{owner:OWNER,mission:MISSION},
  provenance:{basis:'ci_initiative',ref:{initiativeKey:KEY,run:RUN}},protectedPaths:['.github/'],
  boundaries:{maxFiles:6,merge:'owner_switch',deploy:'never',additionalSpendUsd:0}});
 assert.ok(Object.isFrozen(ci)&&Object.isFrozen(ci.provenance.ref));
 assert.equal(validateContract(ci).valid,true);
 const draft=buildDraftContract({directorId:'listening-director',owner:OWNER,mission:MISSION});
 assert.deepEqual([draft.writes,draft.mode,draft.capabilities,draft.provenance,draft.boundaries.merge,draft.protectedPaths],
  [false,'conversation',[],{basis:'owner_draft',ref:{missionId:MISSION}},'never',[]]);
 // refused: no project, unknown Director, a run of another repository, a malformed key, a foreign repository
 for(const [label,args] of [['studio',{directorId:'studio-director'}],['unknown',{directorId:'nobody'}],
  ['other repo run',{run:'https://github.com/mr-tanq/concerts/actions/runs/7'}],['bad key',{initiativeKey:'ci:x'}],
  ['run without id',{run:'https://github.com/mr-tanq/pokemon-echoes/actions/runs/'}]])
  assert.throws(()=>buildInitiativeContract({directorId:'pokemon-director',owner:OWNER,mission:MISSION,initiativeKey:KEY,run:RUN,...args}),label);
 assert.throws(()=>buildDraftContract({directorId:'wellbeing-director',owner:OWNER,mission:MISSION}),/director_without_project/);
});

test('A1.7 watcher policy: its own budget and contract only; never the latest mission\'s authority, lineage or restrictions',async()=>{
 const {initiativePolicy,INITIATIVE_BUDGET}=await import('../supabase/functions/paperworld-watch/index.mjs');
 const {buildInitiativeContract}=await C();
 const contract=buildInitiativeContract({directorId:'pokemon-director',owner:OWNER,mission:MISSION,initiativeKey:KEY,run:RUN});
 const p=initiativePolicy({key:KEY,workflow:'42',run:RUN,contract});
 assert.deepEqual(p,{maxSteps:5,maxAiCalls:0,maxAttempts:2,additionalSpendUsd:0,noAutoMerge:true,noAutoDeploy:true,permissions:[],
  initiative:true,initiativeKey:KEY,initiativeWorkflow:'42',initiativeRun:RUN,contract});
 assert.ok(Object.isFrozen(INITIATIVE_BUDGET));
 // the latest mission is read for the owner and thread only
 for(const m of WATCH.matchAll(/paperworld_autonomous_missions_v5\?select=([a-z_,]+)&project_id=eq\./g))
  assert.ok(['owner_id,thread_id','owner_id'].includes(m[1]),m[1]);
 assert.doesNotMatch(WATCH,/last\.policy|\.\.\.base|inheritPolicy/);
 // one writer (advance) for new and interrupted initiatives: attestation, then plan, then queue; the notice only for
 // queued or in-flight work
 const flow=WATCH.slice(WATCH.indexOf('async function advance('),WATCH.indexOf('async function reconcile('));
 const at=flow.indexOf('rpc/paperworld_execution_contract_attest_v2'),plan=flow.indexOf('rpc/paperworld_v5_plan_task'),
  queue=flow.indexOf('rpc/paperworld_v5_queue_task'),note=flow.lastIndexOf('await notify(projectId,expected);');
 assert.ok(at>0&&plan>at&&queue>plan&&note>queue);
 assert.match(flow,/if\(!\['database_record','already_attested'\]\.includes\(attested\)\)return \{state:'attestation_refused',missionId:id\};/);
 assert.match(flow,/if\(queued!==true\)return \{state:'initiative_planned',missionId:id\};/);
 assert.match(flow,/if\(IN_FLIGHT\.includes\(now\.status\)\)await notify\(projectId,expected\);/);
 // reconciliation never inserts: it finishes exactly an existing row
 const rec=WATCH.slice(WATCH.indexOf('async function reconcile('),WATCH.indexOf('async function runOnce('));
 assert.match(rec,/advance\(projectId,expected,\{insert:false\}\)/);
 assert.doesNotMatch(rec,/'POST'/);
});

test('A1.7 dispatch: a CI initiative with a contract is trusted only when its contract names exactly this run',()=>{
 const contract=(over={})=>({v:2,registry:2,director:'pokemon-director',project:'pokemon',repository:'mr-tanq/pokemon-echoes',
  mode:'code_change',writes:true,capabilities:['plan','read_repo','write_branch','run_tests','draft_pr'],
  subject:{owner:OWNER,mission:MISSION},provenance:{basis:'ci_initiative',ref:{initiativeKey:KEY,run:RUN}},protectedPaths:['.github/'],
  boundaries:{maxFiles:6,merge:'owner_switch',deploy:'never',additionalSpendUsd:0},...over});
 const mission=(policy={})=>({id:MISSION,owner_id:OWNER,project_id:'pokemon',goal:'Fix CI',
  policy:{executionMode:'task_v1',maxAiCalls:1,initiative:true,initiativeKey:KEY,initiativeWorkflow:'42',initiativeRun:RUN,contract:contract(),...policy}});
 assert.equal(taskWritesAllowed(mission()),true);
 for(const [label,policy] of [['no writes',{contract:contract({writes:false})}],['other basis',{contract:contract({provenance:{basis:'routine',ref:{initiativeKey:KEY,run:RUN}}})}],
  ['other key',{initiativeKey:'ci:42:'+'b'.repeat(40)}],['other run',{initiativeRun:RUN+'1'}],['other project',{contract:contract({project:'listening'})}],
  ['null',{contract:null}],['string',{contract:'{}'}]])assert.equal(taskWritesAllowed(mission(policy)),false,label);
 // legacy initiatives (no contract key) keep the pre-A1.7 reading, when the database classified them as legacy (A1.8)
 const legacy=mission();delete legacy.policy.contract;
 assert.equal(taskWritesAllowed({...legacy,authority_era:'legacy'}),true);
 assert.equal(taskWritesAllowed(legacy),false,'A1.8: no contract and no legacy era: refused');
 assert.equal(taskWritesAllowed({...legacy,authority_era:'contract'}),false,'A1.8: a contract-era row without a contract: refused');
});

test('A1.7 SQL: the finding writer is the L8 writer plus its contract; the initiative boundary re-reads the switch',()=>{
 const writer=sql=>{const a=sql.indexOf('create or replace function public.paperworld_luna_create_finding_task_v1');
  return sql.slice(a,sql.indexOf('grant execute on function public.paperworld_luna_create_finding_task_v1(uuid,text) to authenticated;',a))};
 const before=writer(L8),after=writer(SQL);
 // exactly three additions: the declaration, the builder call (with its refusal) and the policy key
 const added=after.split('\n').filter(l=>!before.split('\n').includes(l));
 assert.deepEqual(added.map(l=>l.trim()),[
  "v_refusal text; v_thread uuid; v_mission uuid:=pg_catalog.gen_random_uuid(); t record; v_contract jsonb;",
  "-- A1.7: the task's own non-executable v2 contract (basis luna_finding, writes:false), bound to this finding and row",
  "v_contract:=public.paperworld_v1_finding_contract(v_owner,f.id,v_mission);",
  "if v_contract is null then raise exception 'luna_task_refused:contract' using errcode='22023'; end if;",
  "'findingId',f.id,'fingerprint',f.fingerprint,'specDigest',v_digest,'inspectionId',f.last_inspection_id,",
  "'contract',v_contract));"]);
 const builder=SQL.slice(SQL.indexOf('function public.paperworld_v1_finding_contract'),SQL.indexOf('create or replace function public.paperworld_luna_create_finding_task_v1'));
 assert.match(builder,/'mode','conversation','writes',false,'capabilities','\[\]'::jsonb/);
 assert.match(builder,/'merge','never','deploy','never'/);
 assert.match(builder,/paperworld_execution_contract_structure_v2\(c,p_owner,'listening'\) is not null then return null/);
 assert.match(SQL,/revoke all on function public\.paperworld_v1_finding_contract\(uuid,uuid,uuid,integer\) from public,anon,authenticated;/);
 const t=SQL.slice(SQL.indexOf('create or replace function public.paperworld_initiative_standing_v1()'),SQL.indexOf('create trigger paperworld_initiative_standing_v1'));
 assert.match(t,/security definer set search_path=''/);
 assert.match(t,/if new\.status='queued' then\s+select to_jsonb\(x\) into ctrl from public\.paperworld_autonomous_controller_v5 x where singleton for update;/);
 assert.match(t,/ctrl \? 'initiatives_paused' and ctrl->'initiatives_paused'='false'::jsonb and ctrl->>'engine'='v1'/);
 assert.match(t,/raise exception 'initiative_standing_revoked'/);
 assert.match(t,/if tg_op='UPDATE' and \(old\.status not in \('draft','planned'\) or old\.status=new\.status\) then return new; end if;/);
 assert.match(t,/raise exception 'initiative_lineage_immutable'/);
 assert.match(SQL,/revoke all on function public\.paperworld_initiative_standing_v1\(\) from public,anon,authenticated,service_role;/);
 assert.doesNotMatch(SQL,/cron\.|pg_cron|net\.http|alter table|update public\.paperworld_autonomous_controller_v5|drop (?!trigger if exists paperworld_initiative_standing_v1 on public\.paperworld_autonomous_missions_v5;)/i,
  'no schedule, network, schema or switch change');
 assert.match(SQL,/^begin;/m);assert.match(SQL,/^commit;/m);
});

test('A1.7 v2 guard: a luna_finding contract is a plan only; the v2 rollback is not blocked by one',()=>{
 const rule=V2.slice(V2.indexOf(" if basis='luna_finding' then"),V2.indexOf(' -- AUTHORIZATION: an executable contract mission'));
 assert.match(rule,/new\.policy->>'source'='luna_finding' and new\.status in \('draft','planned','cancelled'\)\) is not true then\s+raise exception 'execution_contract_denied'/);
 assert.match(rule,/if \(new\.engine is null and new\.spec is null\) or \(new\.engine='v1' and jsonb_typeof\(new\.spec\)='object'\) then return new; end if;/);
 assert.match(rule,/raise exception 'execution_contract_boundary'/);
 assert.ok(V2.indexOf(" if basis='luna_finding' then")>V2.indexOf("then raise exception 'execution_contract_provenance'"),'after the row binding');
 assert.match(V2_ROLLBACK,/and \(policy#>>'\{contract,provenance,basis\}'='luna_finding' and policy->>'source'='luna_finding'\s+and status in \('draft','planned','cancelled'\)\) is not true\) then/);
});

test('A1.7 rollback: exactly the pre-A1.7 finding writer; the A1.7 objects removed; the controller and the guards untouched',()=>{
 const writer=sql=>{const a=sql.indexOf('create or replace function public.paperworld_luna_create_finding_task_v1');
  return sql.slice(a,sql.indexOf('to authenticated;',a)+17)};
 assert.ok(writer(L8).length>1500);
 assert.equal(writer(ROLLBACK),writer(L8),'byte for byte the L8 writer');
 const code=ROLLBACK.split('\n').filter(l=>!l.startsWith('--')).join('\n');
 assert.doesNotMatch(code,/paperworld_autonomous_controller_v5|alter table|paperworld_execution_authority_v2|paperworld_luna_task_guard/i);
 assert.match(code,/drop trigger if exists paperworld_initiative_standing_v1 on public\.paperworld_autonomous_missions_v5;/);
 assert.match(code,/drop function if exists public\.paperworld_initiative_standing_v1\(\);/);
 assert.match(code,/drop function if exists public\.paperworld_v1_finding_contract\(uuid,uuid,uuid,integer\);/);
 assert.match(code,/^begin;/m);assert.match(code,/^commit;/m);
 assert.match(SQL,/ROLLBACK \(owner-run\): sql\/paperworld_source_contracts_v1_rollback\.sql/);
});
