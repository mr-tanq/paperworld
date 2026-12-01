'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {normalize,today}=require('../js/dave-training-log.js');
const date='2030-01-03';
const base={session_date:'2030-01-02',status:'completed',exercises:[{name:'Synthetic movement',side:'left',sets:'3',reps:'10',seconds:'',kg:'0',rpe:'6.5'}],pain_before:'0',pain_after:'',pain_next_day:'2',swelling_next_day:false,notes:''};
test('real zero is distinct from unknown, numeric fields structured',()=>{
 const x=normalize(base,date);
 assert.equal(x.pain_before,0);assert.equal(x.pain_after,null);assert.equal(x.pain_next_day,2);
 assert.equal(x.exercises[0].kg,0);assert.equal(x.exercises[0].rpe,6.5);assert.equal(x.swelling_next_day,false);
});
test('timed holds and skipped sessions work without fabricated data',()=>{
 const x=normalize({...base,exercises:[{...base.exercises[0],reps:'',seconds:'30',kg:''}]},date);
 assert.equal(x.exercises[0].seconds,30);assert.equal(x.exercises[0].reps,null);
 assert.equal(normalize({...base,status:'skipped',exercises:[]},date).exercises.length,0);
});
test('invalid input, future date and same-day follow-up rejected',()=>{
 for(const patch of [{session_date:'2030-02-30'},{session_date:'2030-01-04'},{session_date:date},{pain_after:'11'},{status:'skipped'},
 {exercises:[{...base.exercises[0],seconds:'30'}]},{exercises:[{...base.exercises[0],sets:'1.5'}]}])assert.throws(()=>normalize({...base,...patch},date));
 assert.equal(today(new Date('2030-01-02T23:05:00Z')),date);
});
