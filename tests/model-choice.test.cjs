'use strict';
// The village's agents use a strong model (Claude Sonnet first), not the cheapest.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {preferSmart}=require('../server/model-choice.cjs');
const m=id=>({id});
test('Claude Sonnet first (newest), then other strong models; mini/haiku/flash last; cheapest order kept otherwise',()=>{
 const cheapestFirst=[m('gpt-5-mini'),m('claude-haiku-4.5'),m('gpt-4.1'),m('claude-sonnet-4'),m('gpt-5'),m('claude-sonnet-4.5'),m('claude-opus-4.1'),m('o-unknown')];
 assert.deepEqual(preferSmart([...cheapestFirst],{}).map(x=>x.id),
  ['claude-sonnet-4.5','claude-sonnet-4','claude-opus-4.1','gpt-5','gpt-4.1','o-unknown','gpt-5-mini','claude-haiku-4.5']);
 assert.equal(preferSmart([m('gpt-5-mini'),m('gpt-5')],{})[0].id,'gpt-5');
 assert.equal(preferSmart([m('only-cheap-model')],{})[0].id,'only-cheap-model','falls back to what exists');
 assert.equal(preferSmart([m('claude-sonnet-4.5'),m('gpt-5')],{PAPERWORLD_MODEL_PREFERENCE:'gpt-5'})[0].id,'gpt-5','owner override');
});
test('every agent path that picks a Copilot model uses the smart choice',()=>{
 for(const f of ['director-direct-chat','initiative-proposals','james-shop-builder','matt-delegation','matt-worker-delegation','pokemon-worker-delegation','matt-live-chat']){
  const src=fs.readFileSync('server/'+f+'.cjs','utf8');
  assert.match(src,/require\('\.\/model-choice\.cjs'\)/,f);assert.match(src,/preferSmart\(/,f);
 }
});
