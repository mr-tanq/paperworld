'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {cycleOn,calendarStatus}=require('../server/dave-training-calendar.cjs');
// Synthetic fixtures only. No owner schedule or medical information.
const plan={anchorDate:'2030-03-30',anchorDay:3,timezone:'Europe/Amsterdam',days:[
 {label:'A',training:true,time:'10:00'},{label:'B',training:false},
 {label:'C',training:true,time:'12:00'},{label:'D',training:false},
 {label:'E',training:true},{label:'F',training:false},
 {label:'G',training:true,time:'15:30'},{label:'H',training:false},
 {label:'I',training:true,time:'11:00'},{label:'J',training:false}]};
test('anchor, wrap and negative offsets',()=>{
 assert.equal(cycleOn(plan,'2030-03-30').cycleDay,3);
 assert.equal(cycleOn(plan,'2030-03-27').cycleDay,10);
 assert.equal(cycleOn(plan,'2030-04-07').cycleDay,1);
 assert.equal(cycleOn(plan,'2030-04-09').cycleDay,3);
});
test('local midnight rather than UTC date, including spring DST',()=>{
 const a=calendarStatus(plan,new Date('2030-03-30T23:15:00Z'));
 assert.equal(a.today.date,'2030-03-31');
 assert.equal(a.today.cycleDay,4);
 const b=calendarStatus(plan,new Date('2030-03-31T22:15:00Z'));
 assert.equal(b.today.date,'2030-04-01');
 assert.equal(b.today.cycleDay,5);
});
test('autumn DST uses civil days even on repeated hour',()=>{
 const a=calendarStatus(plan,new Date('2030-10-27T00:30:00Z'));
 const b=calendarStatus(plan,new Date('2030-10-27T01:30:00Z'));
 assert.deepEqual(a.today,b.today);
});
test('future local session, then next after its time',()=>{
 const a=calendarStatus(plan,new Date('2030-03-30T10:59:00Z'));
 assert.equal(a.next.date,'2030-03-30');
 const b=calendarStatus(plan,new Date('2030-03-30T11:01:00Z'));
 assert.equal(b.next.date,'2030-04-01');
 assert.equal(b.next.time,null);
});
test('no training configured returns null',()=>{
 assert.equal(calendarStatus({...plan,days:plan.days.map(d=>({label:d.label,training:false}))},new Date('2030-03-30T10:00Z')).next,null);
});
test('bad dates, times and missing or invalid anchor fail closed',()=>{
 for(const bad of ['2030-02-30','2030-3-30','not a date'])assert.throws(()=>cycleOn(plan,bad));
 for(const change of [{anchorDay:0},{anchorDay:11},{anchorDate:null},{timezone:'invalid'},{days:[]},
 {days:[{label:'A',training:true,time:'25:00'}],anchorDay:1}])assert.throws(()=>cycleOn({...plan,...change},'2030-03-30'));
 assert.throws(()=>calendarStatus(plan,new Date(NaN)));
});
test('leap day and year boundary count exactly one civil day',()=>{
 const p={...plan,anchorDate:'2032-02-28',anchorDay:1};
 assert.equal(cycleOn(p,'2032-02-29').cycleDay,2);
 assert.equal(cycleOn(p,'2032-03-01').cycleDay,3);
 assert.equal(cycleOn({...p,anchorDate:'2032-12-31'},'2033-01-01').cycleDay,2);
});
