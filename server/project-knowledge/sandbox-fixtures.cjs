'use strict';
/* Luna 2.0, L7 — Sandbox Inspector: SYNTHETIC fixtures (pure; no AI, no I/O).
 * Everything the real apps read in the sandbox comes from here. Nothing is copied from the
 * apps' own data/ folders or from production: every artist, venue and decision below is
 * invented ("Sandbox …"), and every date is relative to ONE fixed sandbox clock, so a run is
 * reproducible on any day.
 *  - Listening Mirror (mr-tanq/concerts): the data/*.json files its code loads, and the
 *    initial contents of the FAKE GitHub repository its decisions are committed to.
 *  - Friends Edition (mr-tanq/listening-mirror-friends): data/events.json and its companion
 *    files, plus a synthetic saved profile/decisions for its browser storage.
 * validateFixtures() is the fixture self-check: when it fails, a scenario that depends on it
 * is a FIXTURE failure, never an application failure. */
const crypto=require('node:crypto');

// The one sandbox clock (Wednesday 10 March 2027, 12:00 in Amsterdam).
const SANDBOX_NOW='2027-03-10T11:00:00.000Z';
const TIMEZONE='Europe/Amsterdam';
const LOCALE='en-GB';
// The synthetic GitHub connection Listening Mirror is given: it opens only the FAKE repository.
const SANDBOX_GITHUB=Object.freeze({owner:'luna-sandbox',repo:'concerts-fixture',token:'sandbox-synthetic-token-not-a-secret'});
const IMAGE_HOST='images.sandbox.invalid';
const img=name=>`https://${IMAGE_HOST}/${name}.png`;

const day=(offset,now=SANDBOX_NOW)=>{const t=new Date(now);t.setUTCDate(t.getUTCDate()+offset);return t.toISOString().slice(0,10)};
const clone=v=>JSON.parse(JSON.stringify(v));

// ---------- Listening Mirror ----------
function rec(n,offset,{city='Utrecht',venue='Sandbox Hall',score=90}={}){
 return {id:`rec-sandbox-${n}`,source:'sandbox',sourceId:null,artist:`Sandbox Artist ${n}`,lineup:[],supportingArtists:[],
  date:day(offset),time:'20:00',venue,city,country:'NL',isFestival:false,image:img(`artist-${n}`),ticketUrl:null,sourceUrl:null,
  match:{score,label:'Strong match',matchedBy:'direct',reason:`Known artist: Sandbox Artist ${n}`,matchedArtists:[`Sandbox Artist ${n}`]},
  discoveredAt:'2027-03-09T06:00:00.000Z',lastSeenAt:'2027-03-10T06:00:00.000Z'};
}
/* Listening Mirror asks "did you arrange work?" (a blocking sheet) for planned nights on a red or
 * orange day of its fixed 10-day rota (js/app.js WORK_DAYS / workDayDetails). The fixtures answer
 * it ahead ("yes") so the prompt never covers the scenarios; the rota is mirrored, not imported. */
const WORK_CATEGORY=['orange','green','red','red','red','red','green','green','green','orange'];
function workArrangement(iso){
 const [y,m,d]=iso.split('-').map(Number);
 const days=Math.round((Date.UTC(y,m-1,d)-Date.UTC(2026,8,30))/86400000);
 const c=WORK_CATEGORY[((3+days)%10+10)%10];
 const kind=c==='red'?'freeDay':c==='orange'?'lateStart':null;
 return kind?{workArrangement:{kind,status:'yes',askedOn:'2027-03-01'}}:{};
}
function plannedRec(key,artist,offset,{ticket=false}={}){
 return {id:`planned-sandbox-${key}`,source:'sandbox',sourceId:null,artist,lineup:[],supportingArtists:[],date:day(offset),time:'20:30',
  venue:'Sandbox Club',city:'Utrecht',country:'NL',isFestival:false,image:img(`planned-${key}`),ticketUrl:null,sourceUrl:null,
  recommendationId:`rec-sandbox-${key}`,planning:{plannedAt:'2027-03-01T10:00:00.000Z',originalScore:80},
  ...(ticket?{practical:{ticketBought:true}}:{}),...workArrangement(day(offset))};
}
function concertsRepo(){
 const recommendations={meta:{lastUpdated:'2027-03-10T06:00:00.000Z'},concerts:[
  rec(1,5,{score:95}),rec(2,9,{score:90}),rec(3,15,{city:'Amsterdam',venue:'Sandbox Arena',score:85}),rec(4,40,{score:80})]};
 const planned={meta:{lastUpdated:'2027-03-08T10:00:00.000Z'},concerts:[
  plannedRec('ticket','Sandbox Ticket Band',3,{ticket:true}),
  plannedRec('radar','Sandbox Radar Band',20),
  plannedRec('later','Sandbox Later Band',45)]};
 const aside={...rec('aside',8,{score:70}),artist:'Sandbox Set Aside',dismissedAt:'2027-03-09T10:00:00.000Z'};
 aside.match.matchedArtists=['Sandbox Set Aside'];
 const history={dismissedIds:[aside.id],dismissed:[aside],plannedIds:planned.concerts.map(c=>c.recommendationId),notAttendedIds:[]};
 const archive={meta:{lastUpdated:'2027-03-01T10:00:00.000Z',totalConcerts:3},concerts:[
  {id:'archive-sandbox-1',artist:'Sandbox Memory One',lineup:['Sandbox Memory One'],date:'2026-11-14',venue:'Sandbox Hall',city:'Utrecht',country:'NL',isFestival:false,image:null},
  {id:'archive-sandbox-2',artist:'Sandbox Memory Two',lineup:['Sandbox Memory Two'],date:'2026-06-02',venue:'Sandbox Arena',city:'Amsterdam',country:'NL',isFestival:false,image:null},
  {id:'archive-sandbox-3',artist:'Sandbox Memory Three',lineup:['Sandbox Memory Three'],date:'2025-09-20',venue:'Sandbox Hall',city:'Utrecht',country:'NL',isFestival:false,image:null}]};
 return {
  'data/config.json':{sandbox:true},
  'data/recommendations.json':recommendations,
  'data/planned.json':planned,
  'data/recommendation-history.json':history,
  'data/archive.json':archive,
  // Optional files: present and empty, so a run never depends on a missing file.
  'data/podiuminfo-cache.json':{entries:{}},
  'data/artist-images.json':{artists:{}},
  'data/festival-images.json':{editions:{}},
  'data/setlists.json':{setlists:{}},
  'data/identity.json':{meta:{}},
  'data/artist-origins.json':{artists:{}},
  'data/listening-timeseries.json':{meta:{weekStarts:[]},artists:{}},
  'data/ticketswap.json':{entries:{}},
  'data/official-ticket-offers.json':{entries:{}},
  'data/warmup-setlists.json':{setlists:{}},
  'data/share-photos.json':{photos:{}}
 };
}

// ---------- Friends Edition ----------
function event(n,offset,{city='Utrecht',venue='Sandbox Venue',genre='Rock'}={}){
 return {id:`sandbox-event-${n}`,artist:`Sandbox ${genre.split(' ')[0]} ${n}`,artists:[],date:day(offset),time:'20:00',venue,city,country:'NL',genre,
  url:`https://events.sandbox.invalid/${n}`,image:img(`event-${n}`),source:'sandbox'};
}
function friendsData(){
 const events=[event(1,2),event(2,6),event(3,11,{genre:'Jazz'}),event(4,16),event(5,24,{genre:'Jazz'}),
  event(6,4,{city:'Amsterdam',venue:'Sandbox Paradise'}),event(7,13,{city:'Amsterdam',venue:'Sandbox Paradise',genre:'Jazz'}),
  event(8,-3)];// one show in the past: must never be offered
 return {
  'data/events.json':{updatedAt:'2027-03-10T05:00:00.000Z',source:'sandbox',coverage:{countries:['NL']},events},
  'data/artist-tags.json':{artists:{}},
  'data/curated-genres.json':{artists:{}},
  'data/artist-images.json':{version:1,artists:{}},
  'data/verified-events.json':{events:[]},
  'data/verified-official-artwork.json':{records:[]}
 };
}
// A saved profile + decisions, as the app itself stores them (localStorage lm_friends_v1).
function friendsStorage(){
 const events=friendsData()['data/events.json'].events;
 const saved=Object.fromEntries([
  ['sandbox-event-1','deciding'],['sandbox-event-2','deciding'],['sandbox-event-4','deciding'],
  ['sandbox-event-6','deciding'],['sandbox-event-3','going'],['sandbox-event-5','passed']
 ].map(([id,status])=>[id,{status,event:clone(events.find(e=>e.id===id)),suggested:status==='deciding',
  suggestionReason:status==='deciding'?'Sandbox reason':''}]));
 return {version:1,profile:{name:'Sandbox Listener',country:'NL',city:'Utrecht',genres:['Rock','Jazz'],subgenres:[],artists:[],onboarded:true},
  saved,archive:[],pendingDeciding:false};
}

// ---------- the fixture set ----------
function buildFixtures(){
 return {
  now:SANDBOX_NOW,timezone:TIMEZONE,locale:LOCALE,
  concerts:{repo:concertsRepo(),github:{...SANDBOX_GITHUB}},
  friends:{data:friendsData(),storage:friendsStorage()}
 };
}
const stable=v=>Array.isArray(v)?'['+v.map(stable).join(',')+']':v&&typeof v==='object'?
 '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+stable(v[k])).join(',')+'}':JSON.stringify(v);
// The fixture set's identity: part of every piece of evidence (same digest = same inputs).
const fixtureDigest=f=>'sha256:'+crypto.createHash('sha256').update(stable(f)).digest('hex');

/* The fixture self-check: the shapes the apps' code REQUIRES (it refuses to render otherwise),
 * synthetic-only content, and dates on the right side of the sandbox clock. Returns a list of
 * problem codes (empty = valid). */
const ISO_DATE=/^\d{4}-\d{2}-\d{2}$/;
function synthetic(v){
 const s=JSON.stringify(v);
 // Only invented names; no URL outside the sandbox's own invalid hosts; no token but the synthetic one.
 const urls=s.match(/https?:\/\/[^"\\]+/g)||[];
 return urls.every(u=>{try{return new URL(u).hostname.endsWith('.sandbox.invalid')}catch{return false}})&&
  !/gh[pousr]_[A-Za-z0-9]{20,}|github_pat_|sb_secret_|eyJ[A-Za-z0-9_-]{20,}/.test(s);
}
function validateFixtures(f){
 const problems=[];
 const bad=c=>problems.push(c);
 if(f?.now!==SANDBOX_NOW)bad('clock');
 const today=String(f?.now||'').slice(0,10);
 const repo=f?.concerts?.repo||{};
 for(const [p,arr] of [['data/recommendations.json','concerts'],['data/planned.json','concerts'],['data/archive.json','concerts']])
  if(!Array.isArray(repo[p]?.[arr]))bad('concerts_shape:'+p);
 const h=repo['data/recommendation-history.json'];
 if(!Array.isArray(h?.dismissedIds)||!Array.isArray(h?.plannedIds)||!Array.isArray(h?.dismissed))bad('concerts_shape:history');
 const recs=repo['data/recommendations.json']?.concerts||[];
 if(recs.length<3)bad('concerts_deck_too_small');
 if(!recs.every(c=>ISO_DATE.test(c.date)&&c.date>today))bad('concerts_deck_not_upcoming');
 const planned=repo['data/planned.json']?.concerts||[];
 if(!planned.some(c=>c.practical?.ticketBought===true)||!planned.some(c=>c.practical?.ticketBought!==true))bad('concerts_going_filters_need_both');
 if(!planned.every(c=>c.date>today))bad('concerts_planned_not_upcoming');// a past one would open the "did you go?" prompt
 if(!(h?.dismissed||[]).length)bad('concerts_set_aside_empty');
 const ids=[...recs,...planned,...(h?.dismissed||[])].map(c=>c.id);
 if(new Set(ids).size!==ids.length)bad('concerts_duplicate_ids');
 const gh=f?.concerts?.github;
 if(gh?.owner!==SANDBOX_GITHUB.owner||gh?.repo!==SANDBOX_GITHUB.repo||gh?.token!==SANDBOX_GITHUB.token)bad('concerts_github_not_sandbox');
 const events=f?.friends?.data?.['data/events.json']?.events;
 if(!Array.isArray(events))bad('friends_shape:events');
 else{
  if(!events.every(e=>e.id&&e.artist&&ISO_DATE.test(e.date)&&e.country==='NL'))bad('friends_events_fields');
  if(events.filter(e=>e.date>=today&&e.city==='Utrecht').length<3)bad('friends_local_events_too_few');
  if(!events.some(e=>e.date>=today&&e.city!=='Utrecht'))bad('friends_away_events_missing');
 }
 const st=f?.friends?.storage;
 if(st?.version!==1||!st.profile?.onboarded||typeof st.saved!=='object'||!Array.isArray(st.archive))bad('friends_storage_shape');
 else for(const s of ['deciding','going','passed'])if(!Object.values(st.saved).some(x=>x.status===s))bad('friends_storage_needs_'+s);
 if(!synthetic(f))bad('not_synthetic');
 return problems;
}
module.exports=Object.freeze({SANDBOX_NOW,TIMEZONE,LOCALE,SANDBOX_GITHUB,IMAGE_HOST,day,buildFixtures,validateFixtures,fixtureDigest,stable});
