'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {localDate,cycleDay,schedule,upcoming}=require('../server/dave-training-calendar.cjs');
// Synthetic fixture: no owner dates, medical data or real schedule.
const c={anchorDate:'2030-01-03',anchorDay:5,plan:[{day:1,time:'16:00'},{day:3,time:'11:00'},{day:7,time:null}]};
test('anchor, wraparound and negative offsets',()=>{
 assert.equal(cycleDay('2030-01-03',c.anchorDate,5),5);
 assert.equal(cycleDay('2030-01-09',c.anchorDate,5),1);
 assert.equal(cycleDay('2030-01-02',c.anchorDate,5),4);
 assert.equal(cycleDay('2029-12-24',c.anchorDate,5),5);
});
test('calendar uses Amsterdam civil date rather than UTC date',()=>{
 assert.equal(localDate(new Date('2030-01-03T23:30:00Z')),'2030-01-04');
 assert.equal(localDate(new Date('2030-07-01T22:30:00Z')),'2030-07-02');
 assert.equal(localDate(new Date('2030-01-03T22:30:00Z')),'2030-01-03');
});
test('shift sequence, no training on unconfigured days and unspecified time',()=>{
 const rows=upcoming(c,'2030-01-03');
 assert.deepEqual(rows.map(r=>r.cycleDay),[5,6,7,8,9,10,1,2,3,4]);
 assert.deepEqual(rows.map(r=>r.shift),['night','night','off','off','off','off','morning','morning','afternoon','afternoon']);
 assert.equal(rows[2].recoveryMorning,true);
 assert.equal(rows[2].training,true);assert.equal(rows[2].time,null);
 assert.equal(rows[0].training,false);
 assert.equal(rows[6].time,'16:00');
});
test('date exceptions skip and reschedule without moving cycle',()=>{
 const changed={...c,overrides:{'2030-01-09':null,'2030-01-10':'13:00'}};
 assert.equal(schedule(changed,'2030-01-09').training,false);
 assert.equal(schedule(changed,'2030-01-10').cycleDay,2);
 assert.equal(schedule(changed,'2030-01-10').time,'13:00');
 assert.equal(schedule(changed,'2030-01-11').time,'11:00');
});
test('DST weekends and leap day use calendar days',()=>{
 assert.equal(cycleDay('2030-04-01','2030-03-30',1),3);
 assert.equal(cycleDay('2030-10-28','2030-10-26',1),3);
 assert.equal(cycleDay('2032-03-01','2032-02-28',1),3);
});
test('reject invalid inputs, duplicate days and invalid times',()=>{
 assert.throws(()=>cycleDay('2030-02-30',c.anchorDate,5));
 assert.throws(()=>cycleDay(c.anchorDate,c.anchorDate,0));
 assert.throws(()=>schedule({...c,plan:[{day:1,time:'24:00'}]},c.anchorDate));
 assert.throws(()=>schedule({...c,plan:[{day:1,time:null},{day:1,time:'10:00'}]},c.anchorDate));
 assert.throws(()=>upcoming(c,c.anchorDate,0));
 assert.throws(()=>schedule({...c,overrides:{[c.anchorDate]:'later'}},c.anchorDate));
});
