'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createDaveCalendar,formatDaveCalendar}=require('../server/dave-training-store.cjs');
const OWNER='11111111-1111-4111-8111-111111111111',OTHER='22222222-2222-4222-8222-222222222222',TOKEN='fixture_owner_token';
const row={owner_id:OWNER,anchor_date:'2030-01-01',anchor_day:2,timezone:'Europe/Amsterdam',paused:false,days:[{label:'A',training:true,time:'12:00'},{label:'B',training:false}]};
function setup(rows=[row],verified=OWNER,ok=true){
 const calls=[];
 const store=createDaveCalendar({identity:{authenticate:async()=>({ownerId:verified})},baseUrl:'https://example.test',publicKey:'public_fixture',
  fetcher:async(url,options)=>{calls.push({url,options});return {ok,json:async()=>rows}}});
 const args={actor:'wellbeing-director',ownerId:OWNER,token:TOKEN,instant:new Date('2030-01-01T22:00:00Z')};
 return {store,args,calls};
}
test('owner-only JWT lookup and deterministic today/next',async()=>{
 const {store,args,calls}=setup();
 const x=await store.load(args);
 assert.equal(x.state,'configured');assert.equal(x.status.today.cycleDay,2);
 assert.equal(x.status.next.date,'2030-01-02');
 assert.equal(calls[0].options.headers.Authorization,'Bearer '+TOKEN);
 assert.match(calls[0].url,new RegExp('owner_id=eq.'+OWNER));
 assert.match(formatDaveCalendar(x),/server-calculated/);
});
test('other actors and mismatched identity denied before storage',async()=>{
 const a=setup();await assert.rejects(a.store.load({...a.args,actor:'matt'}),/scope_denied/);
 const b=setup([row],OTHER);await assert.rejects(b.store.load(b.args),/owner_mismatch/);
 assert.equal(a.calls.length+b.calls.length,0);
});
test('missing, duplicate, malformed and cross-owner rows do not supply calendar facts',async()=>{
 for(const [rows,state] of [[[],'not_configured'],[[row,row],'unavailable'],[[{...row,owner_id:OTHER}],'unavailable'],[[{...row,anchor_day:99}],'unavailable']]){
  const {store,args}=setup(rows);const x=await store.load(args);assert.equal(x.state,state);assert.equal(x.status,undefined);
  assert.match(formatDaveCalendar(x),/Do not assert/);
 }
});
test('storage failure and paused plan handled explicitly',async()=>{
 const a=setup([],OWNER,false);assert.equal((await a.store.load(a.args)).state,'unavailable');
 const b=setup([{...row,paused:true}]);const x=await b.store.load(b.args);
 assert.equal(x.state,'paused');assert.match(formatDaveCalendar(x),/"next":null/);
 assert.match(formatDaveCalendar(x),/delivery status must come from verified reminder settings/);
});

test('live reminder settings and recent owner-reported log go only to Dave',async()=>{
 const log={owner_id:OWNER,session_date:'2029-12-31',status:'partial',exercises:[],pain_before:2,pain_after:3,pain_next_day:null,notes:'synthetic only'};
 const strength={owner_id:OWNER,measured_on:'2029-12-30',muscle:'quadriceps',method:'vald_dynamo_isometric_peak',left_n:250,right_n:300,target_left_n:270,notes:'synthetic protocol'};
 const calls=[];
 const store=createDaveCalendar({identity:{authenticate:async()=>({ownerId:OWNER})},baseUrl:'https://example.test',publicKey:'public_fixture',
  fetcher:async(url)=>{calls.push(url);return {ok:true,json:async()=>url.includes('reminder_settings')?[{owner_id:OWNER,enabled:true,lead_minutes:30}]:url.includes('training_log')?[log]:url.includes('dave_strength')?[strength]:[row]}}});
 const args={actor:'wellbeing-director',ownerId:OWNER,token:TOKEN,instant:new Date('2030-01-01T22:00:00Z')};
 const x=await store.load(args);
 assert.deepEqual(x.reminder,{enabled:true,leadMinutes:30});assert.equal(x.history[0].status,'partial');
 assert.equal(x.strength[0].left_n,250);assert.equal(x.strength[0].owner_id,undefined);assert.equal(x.history[0].owner_id,undefined);assert.equal(x.history[0].pain_next_day,null);
 const p=formatDaveCalendar(x);assert.match(p,/synthetic only/);assert.match(p,/Missing rows and null measurements are unknown/);
 await assert.rejects(store.load({...args,actor:'matt'}),/scope_denied/);
 assert.equal(calls.length,4);
});
