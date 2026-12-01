'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {planPreview,summarize,compareStrength,assessment}=require('../js/dave-dashboard.js');
const plan={anchor_date:'2030-03-30',anchor_day:2,timezone:'Europe/Amsterdam',paused:false,days:[{label:'A',training:true,time:'12:00'},{label:'B',training:false},{label:'C',training:true}]};
test('dashboard uses same civil calendar, including DST and unset times',()=>{
 const s=planPreview(plan,new Date('2030-03-30T23:15:00Z'));
 assert.equal(s.today.date,'2030-03-31');assert.equal(s.today.cycleDay,3);assert.equal(s.next.time,null);
 assert.equal(s.upcoming[1].cycleDay,1);
 assert.equal(planPreview({...plan,paused:true},new Date('2030-03-30T23:15:00Z')).next,null);
});
test('counts actual statuses only; pain unknown not zero; load stays per exercise and side',()=>{
 const e={name:'fixture',side:'left',kg:4};
 const rows=[{session_date:'2030-01-03',status:'completed',pain_before:0,pain_after:null,exercises:[e,{...e,kg:5},{...e,side:'right',kg:8},{...e,kg:null}]},{session_date:'2030-01-02',status:'partial',exercises:[]},{session_date:'2029-11-01',status:'skipped',exercises:[]}];
 const r=summarize(rows,'2030-01-03');assert.deepEqual(r.counts,{completed:1,partial:1,skipped:0});
 assert.equal(r.pain[0].pain_before,0);assert.equal(r.pain[0].pain_after,null);
 assert.equal(r.loads.length,2);assert.equal(r.loads.find(x=>x.side==='left').points[0].kg,5);
 assert.equal(r.loads.find(x=>x.side==='right').points[0].kg,8);
});
test('strength compares like method and leaves absent targets unknown',()=>{
 const b={measured_on:'2030-01-01',muscle:'quadriceps',method:'vald_dynamo_isometric_peak',left_n:200,right_n:250,target_left_n:null};
 const latest={...b,measured_on:'2030-02-01',left_n:250,right_n:300};
 const a=compareStrength([latest,b,{...latest,method:'other_isometric_peak'}]);
 const x=a.find(x=>x.latest.method===b.method);assert.equal(x.delta,25);assert.equal(x.baselineLsi,80);assert.equal(x.latest.target_left_n,null);assert.equal(a.find(x=>x.latest.method!==b.method).delta,null);
 assert.equal(compareStrength([{...b,right_n:0}]).length,0);
});
test('assessment requires real dated bilateral force and validates optional targets',()=>{
 const x={measured_on:'2030-01-01',muscle:'hamstrings',method:'vald_dynamo_isometric_peak',left_n:'200.25',right_n:'250',target_left_n:'',notes:''};
 assert.equal(assessment(x,'2030-01-02').target_left_n,null);
 for(const patch of [{left_n:''},{right_n:0},{left_n:1.123},{measured_on:'2030-01-03'},{measured_on:'2030-02-30'},{method:'unrecognized'}])assert.throws(()=>assessment({...x,...patch},'2030-01-02'));
});
