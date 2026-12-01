/* Shared pure civil-calendar implementation for owner dashboard and server. */
(function(root,factory){'use strict';const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.PaperworldDaveCalendar=api})(typeof globalThis!=='undefined'?globalThis:this,function(){
'use strict';
// Pure civil-calendar rotation. No model, network, storage or side effects.
// Anchor is a LOCAL calendar date, never an elapsed 24-hour timestamp.
const DAY=86400000;
function dayNumber(value){
 if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value)||value<'1000-01-01')
  throw Error('invalid_local_date');
 const n=Date.parse(value+'T00:00:00.000Z');
 if(!Number.isFinite(n)||new Date(n).toISOString().slice(0,10)!==value)
  throw Error('invalid_local_date');
 return n/DAY;
}
const dateAt=n=>new Date(n*DAY).toISOString().slice(0,10);
const mod=(a,b)=>((a%b)+b)%b;
function validate(input){
 if(!input||typeof input!=='object'||!Array.isArray(input.days)||!input.days.length||input.days.length>60)
  throw Error('invalid_rotation');
 const anchor=dayNumber(input.anchorDate), length=input.days.length;
 if(!Number.isInteger(input.anchorDay)||input.anchorDay<1||input.anchorDay>length)
  throw Error('invalid_anchor_day');
 if(!['Europe/Amsterdam','UTC'].includes(input.timezone))throw Error('invalid_timezone');
 const days=input.days.map(d=>{
  if(!d||typeof d!=='object'||typeof d.label!=='string'||!d.label.trim()||d.label.length>80||typeof d.training!=='boolean')
   throw Error('invalid_cycle_day');
  const time=d.time??null;
  if(time!==null&&(typeof time!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)||!d.training))
   throw Error('invalid_training_time');
  return Object.freeze({label:d.label,training:d.training,time});
 });
 return {anchor,anchorDay:input.anchorDay,days,timezone:input.timezone};
}
function at(plan,n){
 const cycleDay=mod(n-plan.anchor+plan.anchorDay-1,plan.days.length)+1;
 return Object.freeze({date:dateAt(n),cycleDay,...plan.days[cycleDay-1]});
}
function cycleOn(input,localDate){return at(validate(input),dayNumber(localDate))}
function localClock(instant,timezone){
 if(!(instant instanceof Date)||!Number.isFinite(instant.getTime()))throw Error('invalid_instant');
 const parts=new Intl.DateTimeFormat('en-GB',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(instant);
 const p=Object.fromEntries(parts.map(x=>[x.type,x.value]));
 return {date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute};
}
// Calendar preview only: times are local wall-clock labels, not delivery instants.
// Unknown session time is preserved as null; never fabricate a notification time.
function calendarStatus(input,instant){
 const plan=validate(input),clock=localClock(instant,plan.timezone),n=dayNumber(clock.date);
 const today=at(plan,n);
 let next=null;
 for(let offset=0;offset<=plan.days.length;offset++){
  const item=at(plan,n+offset);
  if(!item.training)continue;
  if(offset===0&&item.time!==null&&item.time<clock.time)continue;
  next=item;break;
 }
 return Object.freeze({timezone:plan.timezone,today,next});
}
return Object.freeze({cycleOn,calendarStatus});

});
