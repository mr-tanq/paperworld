'use strict';
// Pure calendar arithmetic. All inputs are generic configuration, never owner data.
const DAY_MS=86400000;
const SHIFTS=Object.freeze(['morning','morning','afternoon','afternoon','night','night','off','off','off','off']);
function dayNumber(date){
 if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new RangeError('invalid_local_date');
 const ms=Date.parse(date+'T00:00:00.000Z');
 if(!Number.isFinite(ms)||new Date(ms).toISOString().slice(0,10)!==date)throw new RangeError('invalid_local_date');
 return ms/DAY_MS;
}
function dateString(n){return new Date(n*DAY_MS).toISOString().slice(0,10)}
function localDate(instant,timeZone='Europe/Amsterdam'){
 if(!(instant instanceof Date)||!Number.isFinite(instant.getTime()))throw new RangeError('invalid_instant');
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(instant);
 const get=type=>parts.find(p=>p.type===type).value;
 return get('year')+'-'+get('month')+'-'+get('day');
}
function cycleDay(date,anchorDate,anchorDay){
 if(!Number.isInteger(anchorDay)||anchorDay<1||anchorDay>10)throw new RangeError('invalid_anchor_day');
 const offset=dayNumber(date)-dayNumber(anchorDate)+anchorDay-1;
 return ((offset%10)+10)%10+1;
}
function validatePlan(plan){
 if(!Array.isArray(plan)||plan.length>10)throw new RangeError('invalid_plan');
 const days=new Set();
 for(const slot of plan){
  if(!slot||!Number.isInteger(slot.day)||slot.day<1||slot.day>10||days.has(slot.day)||
   (slot.time!==null&&(typeof slot.time!=='string'||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(slot.time))))
   throw new RangeError('invalid_plan_slot');
  days.add(slot.day);
 }
 return plan;
}
// Missing/null time is not a schedulable notification. Overrides are explicit dates:
// null skips training, HH:MM reschedules/adds it. Does not alter the shift anchor.
function schedule(config,date){
 const {anchorDate,anchorDay,plan,overrides={}}=config;
 validatePlan(plan);
 const day=cycleDay(date,anchorDate,anchorDay);
 if(!overrides||typeof overrides!=='object'||Array.isArray(overrides))throw new RangeError('invalid_overrides');
 const slot=plan.find(p=>p.day===day);
 const hasOverride=Object.prototype.hasOwnProperty.call(overrides,date);
 const time=hasOverride?overrides[date]:slot?.time??null;
 if(time!==null&&(typeof time!=='string'||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)))throw new RangeError('invalid_override');
 const training=hasOverride?time!==null:Boolean(slot);
 return {date,cycleDay:day,shift:SHIFTS[day-1],training,time:training?time:null,overridden:hasOverride,
  recoveryMorning:day===7,overnight:day===5||day===6};
}
function upcoming(config,fromDate,days=10){
 if(!Number.isInteger(days)||days<1||days>90)throw new RangeError('invalid_horizon');
 const start=dayNumber(fromDate);
 return Array.from({length:days},(_,i)=>schedule(config,dateString(start+i)));
}
module.exports=Object.freeze({localDate,cycleDay,schedule,upcoming});
