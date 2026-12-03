'use strict';
// Shared synthetic fakes for the Luna Stage 2 tests: a fake Copilot SDK (no AI call, no network, no cost) and a
// synthetic Director memory. Every model call emits its usage event TWICE plus a checkpoint replay (dedup), and each
// session reports its cumulative totals (reconciliation). The n-th model call of the request has usage id call-n.
function sdk(replies,{failAt=null}={}){
 const prompts=[];let n=0;
 const factory=async()=>({start:async()=>{},stop:async()=>{},
  listModels:async()=>[{id:'test-model',billing:{tokenPrices:{inputPrice:1,outputPrice:2,batchSize:1000}}}],
  createSession:async()=>{
   const listeners=new Set();let calls=0;
   return {on(type,fn){if(type!=='assistant.usage')return()=>{};listeners.add(fn);return()=>listeners.delete(fn)},
    rpc:{usage:{getMetrics:async()=>({modelMetrics:{'test-model':{requests:{count:calls}}},totalNanoAiu:calls*1000})}},
    sendAndWait:async({prompt})=>{
     const i=n++;prompts.push(prompt);
     if(failAt===i)throw Error('synthetic_model_failure');
     calls++;
     const ev={type:'assistant.usage',id:'ev-'+i,data:{apiCallId:'call-'+i,model:'test-model',inputTokens:10,outputTokens:5,
      copilotUsage:{totalNanoAiu:1000}}};
     for(const fn of [...listeners]){fn(ev);fn(ev);fn({...ev,checkpoint:true})}
     return {data:{content:replies[Math.min(i,replies.length-1)]}};
    },disconnect:async()=>{}};
  }});
 return {factory,prompts};
}
const memoryOf=(actor,projectId)=>({actor,projectId,untrustedContent:true,capabilitiesGranted:[],text:'SYNTHETIC NOTE',included:1});
const PROJECT={'listening-director':'workshop','studio-director':'studio','pokemon-director':'pokemon'};
module.exports=Object.freeze({sdk,memoryOf,PROJECT});
