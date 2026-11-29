'use strict';
// Step 5 probe — REAL endpoint initialisation (regression for the live failure):
// the production factory, the real Supabase identity guard and the real Render
// HTTP route. Only the network is faked (Supabase auth answer); no Copilot
// client is ever started, no AI call.
const test=require('node:test'),assert=require('node:assert/strict');
const {createRenderMattServer}=require('../server/render-matt.cjs');
const {makeNativeSkillsSpike}=require('../server/skills/native-spike.cjs');
const OWNER='11111111-1111-4111-8111-111111111111',REQ='33333333-3333-4333-8333-333333333333';
const APP='https://mr-tanq.github.io';
const realFetch=globalThis.fetch;
const supabaseCalls=[];
function fakeNetwork(userId){
 globalThis.fetch=async(url,opts)=>{
  if(String(url).startsWith('https://jrevhzvrgenucuozjowm.supabase.co/auth/v1/user')){
   supabaseCalls.push({auth:opts?.headers?.Authorization?.slice(0,7),apikey:opts?.headers?.apikey?.slice(0,15)});
   return {ok:true,status:200,json:async()=>({id:userId,aud:'authenticated'})};
  }
  if(String(url).startsWith('http://127.0.0.1'))return realFetch(url,opts);
  throw Error('unexpected network call in test: '+String(url).slice(0,40));
 };
}
const ENV=['PAPERWORLD_NATIVE_SKILLS_SPIKE','PAPERWORLD_OWNER_ID','PAPERWORLD_COPILOT_BUDGET_VERIFIED'];
async function withServer(env,fn,opts={}){
 const saved=Object.fromEntries(ENV.map(k=>[k,process.env[k]]));
 for(const k of ENV)if(env[k]===undefined)delete process.env[k];else process.env[k]=env[k];
 const app=createRenderMattServer(opts);
 const addr=await app.listen({port:0,host:'127.0.0.1'});
 try{return await fn('http://127.0.0.1:'+addr.port+'/skills/native-spike')}
 finally{await app.close();for(const k of ENV)if(saved[k]===undefined)delete process.env[k];else process.env[k]=saved[k];globalThis.fetch=realFetch}
}
const probe=(url,headers={})=>realFetch(url,{method:'POST',headers:{origin:APP,authorization:'Bearer aaa.bbb.fake12345678','content-type':'application/json',...headers},
 body:JSON.stringify({mode:'probe',consent:'NATIVE_SKILLS_PROBE_NO_MODEL_CALL',requestId:REQ})});
const read=async r=>({status:r.status,cors:r.headers.get('access-control-allow-origin'),body:await r.json()});

test('the production factory builds without injected guard (the guard gets a fetcher)',()=>{
 assert.doesNotThrow(()=>makeNativeSkillsSpike({oauth:{getLinkedToken:()=>null},clientFactory:async()=>{throw Error('never')}}));
 assert.doesNotThrow(()=>makeNativeSkillsSpike());
});
test('real route + real guard: identity is checked over the network, then the budget gate answers, with CORS and a stage',async()=>{
 fakeNetwork(OWNER);supabaseCalls.length=0;
 await withServer({PAPERWORLD_NATIVE_SKILLS_SPIKE:'probe',PAPERWORLD_OWNER_ID:OWNER},async url=>{
  const r=await read(await probe(url));
  assert.deepEqual(r,{status:403,cors:APP,body:{error:'verify_github_zero_overage_budget',stage:'budget'}});
  assert.deepEqual(supabaseCalls,[{auth:'Bearer ',apikey:'sb_publishable_'}],'the real guard called Supabase auth once with the publishable key');
 });
});
test('real route: with the budget verified it stops at the GitHub token (no Copilot client, no AI)',async()=>{
 fakeNetwork(OWNER);
 await withServer({PAPERWORLD_NATIVE_SKILLS_SPIKE:'probe',PAPERWORLD_OWNER_ID:OWNER,PAPERWORLD_COPILOT_BUDGET_VERIFIED:'yes'},async url=>{
  const r=await read(await probe(url));
  assert.deepEqual(r,{status:409,cors:APP,body:{error:'github_reconnect_required',stage:'github_token'}});
 });
});
test('real route: another account, a missing owner setting, the switch off, preflight and init failures all answer with CORS',async()=>{
 fakeNetwork('22222222-2222-4222-8222-222222222222');
 await withServer({PAPERWORLD_NATIVE_SKILLS_SPIKE:'probe',PAPERWORLD_OWNER_ID:OWNER},async url=>{
  assert.deepEqual(await read(await probe(url)),{status:403,cors:APP,body:{error:'owner_only',stage:'owner_check'}});
  const pre=await realFetch(url,{method:'OPTIONS',headers:{origin:APP,'access-control-request-method':'POST'}});
  assert.equal(pre.status,204);assert.equal(pre.headers.get('access-control-allow-origin'),APP);
  const get=await realFetch(url,{headers:{origin:APP}});
  assert.equal(get.status,405);assert.equal(get.headers.get('access-control-allow-origin'),APP);
 });
 fakeNetwork(OWNER);
 await withServer({PAPERWORLD_NATIVE_SKILLS_SPIKE:'probe'},async url=>{
  assert.deepEqual(await read(await probe(url)),{status:503,cors:APP,body:{error:'owner_not_configured',stage:'owner_check'}});
 });
 await withServer({},async url=>{
  assert.deepEqual(await read(await probe(url)),{status:404,cors:APP,body:{error:'not_found'}});
 });
 await withServer({PAPERWORLD_NATIVE_SKILLS_SPIKE:'probe'},async url=>{
  assert.deepEqual(await read(await probe(url)),{status:503,cors:APP,body:{error:'native_spike_unavailable',stage:'init'}});
 },{nativeSpikeFactory:()=>{throw Error('Trusted Supabase guard configuration required')}});
});
test('a failing identity service gives a readable, stage-tagged 401 (never the provider text)',async()=>{
 globalThis.fetch=async(url,opts)=>String(url).startsWith('http://127.0.0.1')?realFetch(url,opts):{ok:false,status:500,json:async()=>({message:'secret provider detail'})};
 await withServer({PAPERWORLD_NATIVE_SKILLS_SPIKE:'probe',PAPERWORLD_OWNER_ID:OWNER},async url=>{
  const r=await read(await probe(url));
  assert.deepEqual(r,{status:401,cors:APP,body:{error:'unauthorized',stage:'identity'}});
  assert.ok(!JSON.stringify(r).includes('secret provider'));
 });
});
