'use strict';
/* Skills Engine V1, step 1 — golden prompt capture (offline, no AI, no network).
 * Builds the EXACT prompt text each Director path sends today, from SYNTHETIC
 * inputs only (no owner memory, history or personal data), by running the real
 * server code with fakes. The committed fixture keeps only sha256 + length per
 * case, never the prompt text, so no extra public copy of any content exists.
 * Later steps (Skills loader, router) must reproduce these hashes byte for byte. */
const crypto=require('node:crypto');
const OWNER='11111111-1111-4111-8111-111111111111';
const THREAD='22222222-2222-4222-8222-222222222222';
const REQ='33333333-3333-4333-8333-333333333333';
const FIXED=Date.parse('2026-11-26T08:23:00Z');
// Synthetic stand-ins for owner data. Plain test strings, nothing real.
const SYN=Object.freeze({
 memory:'SYNTHETIC APPROVED NOTE: test fixture only, no owner data.',
 history:'User: synthetic earlier message\nPrior agent: synthetic earlier reply',
 notes:'- Synthetic note: test fixture only.',
 past:'- Synthetic earlier idea (declined)',
 titles:'Synthetic Title A\nSynthetic Title B'
});
const sha256=s=>crypto.createHash('sha256').update(String(s),'utf8').digest('hex');
const PROJECTS=Object.freeze({'listening-director':'workshop','pokemon-director':'pokemon','studio-director':'studio',
 'wellbeing-director':'wellbeing','shop-director':'shop','markets-director':'markets'});
function fakeClient(prompts,replies){
 return async()=>({start:async()=>{},stop:async()=>{},
  listModels:async()=>[{id:'test-model',billing:{tokenPrices:{inputPrice:1,outputPrice:2,batchSize:1000}}}],
  createSession:async()=>({sendAndWait:async({prompt})=>{prompts.push(prompt);
   return {data:{content:replies[Math.min(prompts.length-1,replies.length-1)]}}},disconnect:async()=>{}})});
}
async function directChat(agentId,message,replyLanguage){
 const {makeDirectorChat,CONSENT}=require('../../server/director-direct-chat.cjs');
 const prompts=[];
 const api=makeDirectorChat({oauth:{getLinkedToken:()=>'gho_TEST123456789'},
  guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true},
  memoryLoader:{load:async a=>({actor:a.actor,projectId:PROJECTS[a.actor],text:SYN.memory,included:1,
   capabilitiesGranted:[],untrustedContent:true})},
  threadRecall:{load:async()=>({text:SYN.history,messageCount:2})},
  replyPersistence:{save:async()=>false},
  taskIntake:{available:async()=>false,submit:async()=>{throw Error('no_tasks_in_capture')}},
  mattThreadLookup:async()=>null,
  // Mike reads the owner's portfolio with the owner token: synthetic empty rows here.
  fetcher:async()=>({ok:true,status:200,json:async()=>[]}),
  budgetVerified:()=>true,clock:()=>FIXED,
  clientFactory:fakeClient(prompts,['synthetic reply'])});
 const body={agentId,threadId:THREAD,requestId:REQ,message,consent:CONSENT,...(replyLanguage?{replyLanguage}:{})};
 const r=await api.handle({headers:{origin:'https://mr-tanq.github.io',authorization:'Bearer aaa.bbb.fake12345678'},body:JSON.stringify(body)});
 if(r.status!==200||prompts.length!==1)throw Error('capture_failed:direct:'+agentId+':'+r.status);
 return prompts[0];
}
async function mattDelegation(route,message){
 const {makeDelegation,CONSENT}=require('../../server/matt-delegation.cjs');
 const prompts=[];
 const gateway=makeDelegation({oauth:{getLinkedToken:()=>'gho_VALID_TEST_ONLY'},
  guard:{authenticate:async()=>({ownerId:OWNER}),ownsThread:async()=>true},
  budgetVerified:async()=>true,persistence:{save:async()=>false},
  memoryLoader:{load:async p=>({projectId:PROJECTS[p.actor],actor:p.actor,untrustedContent:true,
   included:1,text:SYN.memory,capabilitiesGranted:[]})},
  fetcher:async()=>({ok:true,status:200,json:async()=>[]}),
  clientFactory:fakeClient(prompts,[route,'Synthetic director report.','Synthetic Matt summary.'])});
 const r=await gateway.handle({headers:{origin:'https://mr-tanq.github.io',authorization:'Bearer aaaaa.bbbbb.ccccc'},
  body:JSON.stringify({threadId:THREAD,requestId:REQ,message,consent:CONSENT})});
 if(r.status!==200||prompts.length<2)throw Error('capture_failed:matt:'+route+':'+r.status);
 return prompts;
}
// Every case: id -> prompt text. Crow gets the most cases (the V1 pilot);
// every other Director is captured too, so later steps prove they are untouched.
async function captureAll(){
 const {ERAS}=require('../../server/crow-reference-dossier.cjs');
 const {promptFor,songPrompt,jamesPrompt,DIRECTORS}=require('../../server/initiative-proposals.cjs');
 const era=ERAS[0].name;// already public in the repo's code
 const out={};
 out['direct/studio/general']=await directChat('studio-director','How is the project going this week?');
 out['direct/studio/song']=await directChat('studio-director','Write a new song about a lighthouse keeper.');
 out['direct/studio/reference']=await directChat('studio-director','Something in the spirit of '+era+', but new.');
 out['direct/studio/greek']=await directChat('studio-director','Γράψε ένα τραγούδι για τη βροχή.','el');
 for(const id of Object.keys(PROJECTS).filter(x=>x!=='studio-director'))
  out['direct/'+PROJECTS[id]+'/general']=await directChat(id,'What should we focus on next?');
 const crowMatt=await mattDelegation('studio-director','Ask Crow for a new song about a lighthouse keeper.');
 crowMatt.forEach((p,i)=>{out['matt/studio/turn'+i]=p});
 const lunaMatt=await mattDelegation('listening-director','Ask Luna to look at the concert list.');
 lunaMatt.forEach((p,i)=>{out['matt/workshop/turn'+i]=p});
 for(const d of DIRECTORS){
  out['idea/'+d.memory]=promptFor(d,SYN.notes);
  out['idea/'+d.memory+'/past']=promptFor(d,SYN.notes,SYN.past);
 }
 out['song/thursday']=songPrompt(SYN.notes,SYN.titles);
 out['song/thursday/no-titles']=songPrompt(SYN.notes);
 out['shop/james']=jamesPrompt(SYN.past,SYN.notes);
 return out;
}
// Line fingerprints of Crow's current texts (already public in server code):
// the later split into Skills / project knowledge / owner defaults must keep
// every line exactly once.
function crowSourceLines(){
 const guide=require('../../server/crow-songwriting-guide.cjs');
 const bible=require('../../server/crow-project-bible.cjs');
 const lines=t=>String(t).split('\n').map(sha256);
 return {guide:lines(guide.GUIDE),bible:lines(bible.BIBLE),
  // The wrappers add framing text and the Suno filter; the late brief check is separate.
  guideBlock:sha256(guide.forCrow()),bibleBlock:sha256(bible.forCrow()),briefCheck:sha256(guide.currentBriefPriority())};
}
function fingerprint(prompts){
 return Object.fromEntries(Object.entries(prompts).sort(([a],[b])=>a<b?-1:1)
  .map(([k,v])=>[k,{sha256:sha256(v),length:v.length}]));
}
module.exports=Object.freeze({captureAll,fingerprint,crowSourceLines,sha256,SYN});
