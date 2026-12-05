/* Verified Matt reply envelope. Browser only decodes; server encodes. */
(function(root,factory){'use strict';const node=typeof module==='object'&&module.exports;
 const api=factory(node?require('./director-registry.js'):root.PaperworldDirectorRegistry);
 if(node)module.exports=api;
 else root.PaperworldMattHistory=api;
})(typeof globalThis!=='undefined'?globalThis:this,function(registry){'use strict';
 const ids=k=>Array.isArray(registry?.[k])?registry[k].filter(x=>typeof x==='string'):[];
 const PREFIX='@paperworld-matt:v1:';
 // A1.R4: Matt and the Directors whose replies Matt relays (the registry's Matt reply ids, js/director-registry.js).
 const DIRECTORS=new Set([...ids('mattReplyIds'),'matt']);
 // Dave, James and Mike only ever send notifications through Matt (never
 // replies that could become Matt's chat context: Dave and Mike are private).
 // Every other registered Director (fail closed: none without the registry).
 const NOTIFY_ONLY=new Set(ids('directorIds').filter(id=>!DIRECTORS.has(id)));
 const MAX_REPLY=5500; // matches the bounded verified Matt model response
 function encode(director,text){
  if(!DIRECTORS.has(director)||typeof text!=='string'||!text.trim())throw Error('invalid_matt_reply');
  return PREFIX+JSON.stringify({director,text:text.slice(0,MAX_REPLY)});
 }
 function decode(value){
  if(typeof value!=='string'||!value.startsWith(PREFIX))return null;
  try{const item=JSON.parse(value.slice(PREFIX.length));
   // 'chat_notice' (Luna L6 monitoring): a notification shown in the chat only — the phone push
   // sender handles kind 'notification' alone. Both stay out of the Director conversation context.
   const notify=item?.kind==='notification'||(item?.kind==='chat_notice'&&item?.director==='listening-director');
   if(!item||!(DIRECTORS.has(item.director)||(notify&&NOTIFY_ONLY.has(item.director)))||typeof item.text!=='string'||
    !item.text.trim()||item.text.length>MAX_REPLY)return null;
   return {director:item.director,text:item.text,
    kind:notify?'notification':'reply'}
  }catch(_){return null}
 }
 function recover(rows){
  let activeDirector=null,turns=[],pending=null;const display=[];
  for(const row of Array.isArray(rows)?rows:[]){
   if(row.role==='human'){
    pending=String(row.content||'');
    display.push({role:'human',text:pending,time:row.created_at});
   }else if(row.role==='agent'){
    const parsed=decode(row.content);
    display.push({role:'agent',text:parsed?parsed.text:String(row.content||''),time:row.created_at});
    if(parsed?.kind==='notification')continue;
    if(parsed?.director==='matt'){
     activeDirector=null;turns=[];
    }else if(parsed&&pending){
     if(activeDirector!==parsed.director)turns=[];
     activeDirector=parsed.director;
     turns.push({role:'human',text:pending.slice(0,600)},
      {role:'assistant',text:parsed.text.slice(0,900)});
     turns=turns.slice(-8);
    }
    pending=null;
   }
  }
  return {activeDirector,turns,display};
 }
 function reconcileReplies(pending,history){
  const saved=new Set((Array.isArray(history)?history:[]).filter(m=>m.role==='agent').map(m=>m.id));
  return (Array.isArray(pending)?pending:[]).filter(reply=>!reply.id||!saved.has(reply.id));
 }
 return Object.freeze({encode,decode,recover,reconcileReplies,MAX_REPLY});
});