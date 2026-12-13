'use strict';
// Skills Engine V2, PR 1: Skill Evolution data foundation (offline; no AI; nothing active).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {createOutcomeLedger,briefFingerprint,normaliseBrief}=require('../server/skills/outcome-ledger.cjs');
const {crowContext}=require('../server/crow/crow-context.cjs');
const OWNER='11111111-1111-4111-8111-111111111111',REQ='33333333-3333-4333-8333-333333333333';
const SALT='s'.repeat(40);
test('brief fingerprint: HMAC with a server salt, normalised, per Director; NULL without a proper salt',()=>{
 const f=b=>briefFingerprint({brief:b,directorId:'studio-director',salt:SALT});
 assert.match(f('Γράψε ένα τραγούδι για τη βροχή'),/^[0-9a-f]{64}$/);
 assert.equal(f('Γράψε ένα τραγούδι για τη βροχή'),f('  ΓΡΑΨΕ ένα ΤΡΑΓΟΥΔΙ, για τη βροχή!!  '),'case, accents, punctuation and spacing do not matter');
 assert.notEqual(f('a song about rain'),f('a song about snow'));
 assert.notEqual(f('same'),briefFingerprint({brief:'same',directorId:'listening-director',salt:SALT}),'per Director');
 assert.notEqual(f('same'),briefFingerprint({brief:'same',directorId:'studio-director',salt:'t'.repeat(40)}),'the salt matters');
 for(const salt of [undefined,'',null,'short'])assert.equal(briefFingerprint({brief:'x',directorId:'d',salt}),null,'never an unsalted hash');
 assert.equal(f('   '),null,'empty brief: unknown');
 assert.equal(normaliseBrief('Ά-Β  γ!'),'α β γ');
});
test('the ledger stores only the fingerprint (never the brief) and omits it before migration v4',async()=>{
 const calls=[];const fetcher=async(url,o)=>{const body=JSON.parse(o.body);calls.push({url,body,raw:o.body});
  return 'brief_fingerprint' in body&&calls.filter(c=>'brief_fingerprint' in c.body).length===1&&url.includes('v4missing')?{ok:false,status:400}:{ok:true,status:201}};
 const l=createOutcomeLedger({fetcher,secret:'sb_secret_SYNTHETIC',env:{PAPERWORLD_BRIEF_SALT:SALT},warn:()=>{}});
 const r=l.start({ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:REQ,crow:crowContext('chat'),model:'m',prompt:'p',brief:'A SECRET-ISH synthetic brief'});
 await r.finish('succeeded');
 const ins=calls[0];
 assert.equal(ins.body.brief_fingerprint,briefFingerprint({brief:'A SECRET-ISH synthetic brief',directorId:'studio-director',salt:SALT}));
 assert.ok(!calls.some(c=>/SECRET-ISH|synthetic brief/i.test(c.raw)),'no brief text in any write');
 assert.ok(!('run_purpose' in ins.body),'production is the database default');
 // No salt on the server: NULL fingerprint, run still recorded.
 const c2=[];const l2=createOutcomeLedger({fetcher:async(u,o)=>{c2.push(JSON.parse(o.body));return {ok:true,status:201}},secret:'sb_secret_SYNTHETIC',env:{},warn:()=>{}});
 await l2.start({ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:REQ,crow:crowContext('chat'),model:'m',prompt:'p',brief:'x'}).finish('succeeded');
 assert.equal(c2[0].brief_fingerprint,null);
 // Before v4 (unknown column -> HTTP 400) the insert falls back without the new columns.
 const c3=[];const l3=createOutcomeLedger({fetcher:async(u,o)=>{const b=JSON.parse(o.body);c3.push(b);return 'brief_fingerprint' in b?{ok:false,status:400}:{ok:true,status:201}},
  secret:'sb_secret_SYNTHETIC',env:{PAPERWORLD_BRIEF_SALT:SALT},warn:()=>{}});
 assert.equal(await l3.start({ownerId:OWNER,directorId:'studio-director',surface:'chat',requestKey:REQ,crow:crowContext('chat'),model:'m',prompt:'p',brief:'x'}).finish('succeeded'),true);
 assert.ok(c3.some(b=>b.run_id&&!('brief_fingerprint' in b)),'run kept without the v4 column');
});
test('wiring: chat and delegation fingerprint the owner\'s message; Thursday uses its week; golden prompts unchanged',()=>{
 const src=f=>fs.readFileSync(f,'utf8');
 assert.match(src('server/director-direct-chat.cjs'),/prompt,brief:data\.message\}\);/);
 assert.match(src('server/matt-delegation.cjs'),/prompt:directorPrompt,brief:data\.message\}\)/);
 assert.match(src('server/initiative-proposals.cjs'),/brief:'thursday-song:'\+id\}\)/);
});
test('SQL v4 is additive and keeps V2 inert: skill layer only, private Directors excluded, eval runs apart, no note/text columns',()=>{
 const sql=fs.readFileSync('sql/paperworld_skill_ledger_v4.sql','utf8');
 const code=sql.split('\n').filter(l=>!/^\s*--/.test(l)).join('\n');
 for(const m of code.matchAll(/\bdrop\s+(\w+)\s+if exists\s+(%I|[\w.]+)/gi))
  assert.ok(['policy','trigger'].includes(m[1].toLowerCase()),'only re-created policies/triggers are dropped: '+m[0]);
 assert.doesNotMatch(code,/\b(delete\s+from|truncate|drop\s+table|drop\s+column)\b/i);
 assert.match(code,/target_layer text not null default 'skill' check \(target_layer='skill'\)/);
 assert.doesNotMatch(code.match(/director_id text not null check \(director_id in \(([^)]*)\)\)/)[1],/wellbeing|markets/,'Dave and Mike excluded');
 assert.match(code,/where r\.run_purpose='production';/,'facts views are production only');
 assert.match(code,/'insufficient_evidence','no_change_needed','unknown_attribution','candidate'/);
 assert.match(code,/category text not null check \(category in \('skill_weakness','owner_preference','missing_knowledge','one_off','unknown'\)\)/);
 assert.match(code,/attribution text not null check \(attribution in \('attributed','unknown'\)\)/);
 assert.match(code,/unique \(owner_id,director_id,skill_name,content_sha256,model,surface,week\)/,'incompatible runs never mixed');
 assert.match(code,/unique \(owner_id,director_id,skill_name,week\)/,'at most one proposal per skill per week');
 assert.match(code,/grant select \(id,evaluation_id,owner_id,case_ref,checks_a,checks_b,owner_choice,chosen_at\)/,'blind order hidden');
 assert.match(code,/'a','b','tie','both_insufficient'/);
 assert.doesNotMatch(code,/^\s*(note|brief|prompt|reply|content|lyrics|message)\s+text\b/im,'no text columns');
 assert.match(code,/check \(event not in \('deployed','rolled_back'\) or \(previous_version is not null and previous_content_sha256 is not null\)\)/);
});
test('nothing is active: no server or app code writes proposals, analyses, evaluations or history yet',()=>{
 const hits=[];
 const walk=d=>{for(const e of fs.readdirSync(d,{withFileTypes:true})){const p=path.join(d,e.name);
  if(e.isDirectory()){walk(p);continue}
  if(/\.(c?js|mjs)$/.test(e.name)&&/skill_proposals_v1|skill_analysis_v1|skill_evaluations_v1|skill_evaluation_items_v1|skill_evolution_v1|skill_proposal_decide|skill_ab_choose/.test(fs.readFileSync(p,'utf8')))hits.push(p)}};
 walk('server');walk('js');walk('supabase/functions');
 // A1.R6: the Capability Registry names the snapshot table only as a membership label (its Director list, generated into
 // SQL by scripts/capability-registry-sql.cjs); it has no database client, network or write of any kind.
 const REGISTRY=path.join('supabase','functions','paperworld-task-dispatch','capability-registry.mjs');
 const registry=fs.readFileSync(REGISTRY,'utf8');
 assert.doesNotMatch(registry,/fetch\(|\.rpc\(|\.from\(|createClient|Deno\.env|insert into|update public|delete from/i,'the registry never touches the data');
 assert.deepEqual(registry.match(/skill_(proposals|analysis|evaluations|evaluation_items|evolution)_v1/g)||[],
  [...Array(5)].flatMap(()=>['skill_analysis_v1','skill_proposals_v1','skill_evolution_v1']),'only the four table opt-ins and MEMBERSHIP_TABLES (A1.R6–A1.R8)');
 hits.splice(0,hits.length,...hits.filter(h=>h!==REGISTRY));
 // V2 PR 4: the Skill Evolution view READS the history (owner token, GET only).
 // V2 PR 6: the only writers are (a) the proposal submit route (server, behind TWO switches, one service-role RPC)
 // and (b) the owner's decision RPCs in the app (refused by the database while the flag is off). Nothing else.
 // V2 PR 7: and the blind A/B runner (server, same switches + the owner's cost approval; service-role RPCs only).
 // (js/skill-proposals.js only READS the embedded rows the app loaded; it has no network of its own.)
 assert.deepEqual(hits.sort(),[path.join('js','cloud.js'),path.join('js','skill-proposals.js'),path.join('server','skills','evals','ab-runner.cjs'),path.join('server','skills','proposals','proposal-submit.cjs'),
  path.join('server','skills','skill-evolution-view.cjs')],'V2 stays off until the owner approves activation');
 // V2 PR 8: the monitor touches no proposal/history table directly; it calls exactly two service-role RPCs (observe, propose a rollback),
 // behind the same two switches. It never applies a version and never rolls one back.
 const monitor=fs.readFileSync(path.join('server','skills','monitoring','monitor-observe.cjs'),'utf8');
 assert.match(monitor,/if\(!isEnabled\(env\)\)return \{status:404/);assert.match(monitor,/proposals_enabled!==true\)return deny\(403/);
 assert.deepEqual([...monitor.matchAll(/rpc\('(paperworld_skill_[a-z0-9_]+)'/g)].map(m=>m[1]),['paperworld_skill_observe_active_v1','paperworld_skill_rollback_propose_v1']);
 assert.equal([...monitor.matchAll(/\/rest\/v1\/rpc\//g)].length,1,'one RPC helper');
 assert.doesNotMatch(monitor,/apply_approve|rollback_decide|git |child_process|execSync|spawn\(/);
 const runner=fs.readFileSync(path.join('server','skills','evals','ab-runner.cjs'),'utf8');
 assert.match(runner,/if\(!isEnabled\(env\)\)return \{stop:\{status:404/);assert.match(runner,/proposals_enabled!==true\)return \{stop:deny\(403/);
 const submit=fs.readFileSync(path.join('server','skills','proposals','proposal-submit.cjs'),'utf8');
 assert.match(submit,/if\(!isEnabled\(env\)\)return \{status:404/);assert.match(submit,/proposals_enabled!==true\)return deny\(403/);
 assert.deepEqual([...submit.matchAll(/\/rest\/v1\/rpc\/([a-z0-9_]+)/g)].map(m=>m[1]),['paperworld_skill_proposal_submit_v1','paperworld_skill_public_text_revise_v1'],
  'two service-role RPCs (submit, revised public text), nothing else written');
 const app=fs.readFileSync(path.join('js','cloud.js'),'utf8');
 assert.deepEqual([...new Set([...app.matchAll(/(?:rpc\/|abRpc\(')(paperworld_skill_[a-z0-9_]+)/g)].map(m=>m[1]))].sort(),
  ['paperworld_skill_ab_cancel_v1','paperworld_skill_ab_choose','paperworld_skill_ab_cost_approve_v1','paperworld_skill_ab_finalize_v1',
   'paperworld_skill_apply_approve_v1','paperworld_skill_proposal_decide_v2','paperworld_skill_public_text_decide_v1','paperworld_skill_rollback_decide_v1','paperworld_skill_run_feedback'],
  'the app only calls the owner RPCs (the unchecked v4 decide is never called)');
 const view=fs.readFileSync(path.join('server','skills','skill-evolution-view.cjs'),'utf8');
 assert.doesNotMatch(view,/method:'(POST|PATCH|PUT|DELETE)'|\/rpc\/|skill_analysis_v1|skill_evaluations_v1|skill_evaluation_items_v1|service_role|SERVICE_ROLE/);
 // V2 PR 8: the view also READS the deployed proposals' reason (owner token, GET, two columns) for monitoring.
 assert.deepEqual([...view.matchAll(/paperworld_skill_proposals_v1\?select=([a-z_,]+)/g)].map(m=>m[1]),['id,evidence']);
 assert.equal([...view.matchAll(/method:'GET'/g)].length,1,'one GET reader');
});
test('SQL v5 hardening: additive, fixed empty search_path on every v4/v5 function, ownership-checked evaluation links',()=>{
 const sql=fs.readFileSync('sql/paperworld_skill_ledger_v5.sql','utf8');
 const code=sql.split('\n').filter(l=>!/^\s*--/.test(l)).join('\n');
 assert.doesNotMatch(code,/\b(delete\s+from|truncate|drop\s+table|drop\s+column|drop\s+policy|drop\s+function)\b/i);
 for(const m of code.matchAll(/\bdrop\s+(\w+)\s+if exists/gi))assert.equal(m[1].toLowerCase(),'trigger');
 for(const m of code.matchAll(/create or replace function (public\.\w+)\([^)]*\)\s*returns \w+ language \w+( security definer)? set search_path=''/g))assert.ok(m[1]);
 assert.equal([...code.matchAll(/create or replace function/g)].length,[...code.matchAll(/create or replace function [^$]*?set search_path=''/g)].length,
  'every function in v5 has an empty search_path');
 assert.match(code,/alter function public\.paperworld_skill_proposal_decide\(uuid,text,text\) set search_path='';/);
 assert.match(code,/function public\.paperworld_skill_evolution_append_only\(\)\s*returns trigger language plpgsql set search_path=''/);
 for(const e of ['skill_eval_owner_mismatch','skill_eval_wrong_versions','skill_eval_item_owner_mismatch','skill_eval_run_not_owned',
  'skill_eval_run_not_evaluation','skill_eval_run_wrong_director','skill_eval_run_wrong_model','skill_eval_run_reused','skill_eval_identity_immutable'])
  assert.match(code,new RegExp("raise exception '"+e+"'"),e);
 assert.match(code,/v\.kind='blind_ab' and v\.status='awaiting_owner'/,'a choice only for an open blind A/B');
 const v4=fs.readFileSync('sql/paperworld_skill_ledger_v4.sql','utf8');
 assert.match(v4,/paperworld_skill_evolution_append_only\(\)\s*returns trigger language plpgsql as/,'v4 is unchanged; v5 fixes it');
});
