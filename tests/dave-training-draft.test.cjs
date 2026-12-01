'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {normalizeDraft,parse,preview}=require('../js/dave-training-draft.js');
const {extract,prompt}=require('../server/director-actions.cjs');
const {run}=require('../js/director-actions-client.js');
const now='2026-01-03',date='2026-01-02';
const entry={mode:'new',session_date:date,status:'completed',exercises:[{name:'Synthetic movement',side:'left',sets:3,reps:10,seconds:null,kg:0,rpe:null}],pain_before:0,pain_after:2,pain_next_day:null,swelling_next_day:null,notes:'synthetic only'};
const line=v=>'DRAFT_TRAINING_LOG: '+JSON.stringify(v);
test('draft validation preserves explicit zero, unknown, and date; refuses untrusted shapes',()=>{
 assert.equal(parse(line(entry),now).exercises[0].kg,0);
 assert.equal(normalizeDraft(entry,now).pain_next_day,null);
 for(const patch of [{owner_id:'foreign'},{session_date:'2026-02-31'},{session_date:'2026-01-04'},{pain_after:'2'},{pain_after:11},{status:'skipped'},{exercises:[{...entry.exercises[0],sets:'3'}]},{exercises:[{...entry.exercises[0],reps:null}]},{exercises:[{...entry.exercises[0],seconds:30}]},{swelling_next_day:'false'},{session_date:now,pain_next_day:2}])assert.throws(()=>normalizeDraft({...entry,...patch},now));
 assert.match(preview(entry),/κιλά: 0/);
 assert.match(preview(entry),/RPE: Δεν καταγράφηκε/);
});
test('only Dave parses one draft; mixed automatic actions suppressed',()=>{
 const r=extract('wellbeing-director','Προσχέδιο\n'+line(entry)+'\nSAVE_TASK: something\nREMIND_WEEKLY: MON 12:00 || x',{today:now});
 assert.equal(r.content,'Προσχέδιο');assert.equal(r.actions.length,1);assert.equal(r.actions[0].type,'training_draft');
 assert.deepEqual(extract('studio-director',line(entry),{today:now}).actions,[]);
 assert.equal(extract('wellbeing-director',line(entry)+'\n'+line(entry),{today:now}).actionError,'training_draft_invalid');
 assert.deepEqual(extract('wellbeing-director','DRAFT_TRAINING_LOG: bad\nSAVE_TASK: x',{today:now}).actions,[]);
 assert.match(prompt('wellbeing-director'),/never that you saved it/);
});
const options={agentId:'wellbeing-director'};
const action={type:'training_draft',entry};
function fixture(old=null){
 let owner='fixture';const calls=[];
 const cloud={ownerId:()=>owner,getDaveTraining:async()=>old,saveDaveTraining:async(e,o)=>{calls.push({entry:e,options:o});return e},updateDaveFollowup:async(e,revision)=>{calls.push({entry:e,revision});return {...old,...e}}};
 return {cloud,calls,switchOwner:()=>{owner='other'}};
}
test('new training requires explicit review, refuses duplicate or different actor',async()=>{
 const x=fixture();await run([action],{...options,cloud:x.cloud});assert.equal(x.calls.length,0);
 await run([action],{...options,cloud:x.cloud,confirmTraining:()=>false});assert.equal(x.calls.length,0);
 await run([action],{agentId:'matt',cloud:x.cloud,confirmTraining:()=>assert.fail('wrong actor')});
 await run([action,{type:'add_task',title:'bad'}],{...options,cloud:x.cloud,confirmTraining:()=>assert.fail('mixed actions')});assert.equal(x.calls.length,0);
 const d=fixture({...entry,updated_at:'version'});await run([action],{...options,cloud:d.cloud,confirmTraining:()=>assert.fail('duplicate')});assert.equal(d.calls.length,0);
 const lines=await run([action],{...options,cloud:x.cloud,confirmTraining:txt=>{assert.match(txt,/Synthetic movement/);return true}});
 assert.equal(x.calls.length,1);assert.equal(x.calls[0].options.existing,false);assert.equal(x.calls[0].entry.mode,undefined);assert.match(lines[0],/καταχωρίστηκε/);
});
test('next-day followup updates only stated values, preserves prior data and revision',async()=>{
 const old={...entry,pain_next_day:4,swelling_next_day:true,updated_at:'old-revision'};
 const d={mode:'followup',session_date:date,pain_next_day:0};
 assert.throws(()=>normalizeDraft({...d,exercises:[]},now));assert.throws(()=>normalizeDraft({...d,session_date:now},now));
 const x=fixture(old);
 const lines=await run([{type:'training_draft',entry:d}],{...options,cloud:x.cloud,confirmTraining:txt=>{assert.match(txt,/4 → 0/);return true}});
 assert.equal(x.calls.length,1);assert.equal(x.calls[0].entry.pain_next_day,0);assert.deepEqual(x.calls[0].entry,{session_date:date,pain_next_day:0});assert.equal(x.calls[0].revision,'old-revision');assert.match(lines[0],/ενημερώθηκε/);
});
test('owner changes during approval and unverified write never report completion',async()=>{
 const x=fixture();await run([action],{...options,cloud:x.cloud,confirmTraining:()=>{x.switchOwner();return true}});assert.equal(x.calls.length,0);
 const y=fixture();let calls=0;
 const lines=await run([action],{...options,cloud:{...y.cloud,saveDaveTraining:async()=>{calls++;throw Error('conflict')}},confirmTraining:()=>true});
 assert.equal(calls,1);assert.match(lines[0],/δεν επιβεβαιώθηκε/);
});
