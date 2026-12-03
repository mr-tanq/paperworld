'use strict';
/* Luna 2.0, L11 — Luna Capability Correction (no AI, no network, no IO beyond the committed inventory).
 *
 * What Luna is told about her project and her own powers, in THREE separate parts:
 *  1. PROJECT KNOWLEDGE  — the structure of Listening Mirror and Friends Edition, DERIVED from the
 *     committed L1 inventory (server/project-knowledge/listening-mirror.inventory.json) plus a small
 *     reviewed description map. It is the structure at a commit, never live state.
 *  2. OPERATIONAL CAPABILITIES — what the Luna 2.0 systems (L2–L9) are and what authority she has.
 *     Durable design facts, changed only by a reviewed PR. Runtime states (is monitoring live? did a
 *     scheduled ingestion succeed?) are NEVER stated as facts here: they are safe defaults that only
 *     current evidence can override.
 *  3. SAFETY RULES — the evidence rule: never claim an inspection, a report read, an action or a fix
 *     without that specific evidence in the current context.
 * Owner preferences are NOT here: they live only in owner-approved memory (its own prompt block).
 * No finding, count, health state, run result, date or owner data is ever written into this text.
 * Not the L12 context refactor and not L14 skills: one module, called by the existing prompt builders. */
const INVENTORY=require('./listening-mirror.inventory.json');

// ---------- reviewed description maps (a new tab, host or workflow must be added here by PR) ----------
// Tabs in the owner's order. `what` is read from the app's module and file names (structure only).
const TABS=Object.freeze([
 {key:'mirror',what:'built around the current listening source (Spotify or the Android companion), with lyrics lookup'},
 {key:'realm',what:'present in the app (realm.js); its exact content is NOT described in your verified knowledge, so do not guess it'},
 {key:'concerts',what:'concert discovery and recommendations, festivals and festival revisits, concert search and schedules, setlists and warm-up setlists, tickets (official offers, TicketSwap, Smart Ticket Watch), planning and sharing; the app opens here'},
 {key:'identity',what:'the owner\'s listening identity and timeline (Last.fm-based identity data)'},
 {key:'archive',what:'past concerts: the archive, its statistics and concert import'}]);
const FRIENDS_TABS=Object.freeze([
 {key:'tonight',what:'the event listing'},
 {key:'archive',what:'past events'}]);
// External services by host. `null` = not worth naming (fonts, plain web search). Unknown host = drift (test).
const SERVICES=Object.freeze({
 'accounts.spotify.com':'Spotify','api.spotify.com':'Spotify','open.spotify.com':'Spotify',
 'ws.audioscrobbler.com':'Last.fm','www.last.fm':'Last.fm',
 'api.setlist.fm':'setlist.fm','www.setlist.fm':'setlist.fm',
 'musicbrainz.org':'MusicBrainz','coverartarchive.org':'Cover Art Archive','itunes.apple.com':'iTunes',
 'api.deezer.com':'Deezer','www.deezer.com':'Deezer','www.theaudiodb.com':'TheAudioDB',
 'api.lyrics.ovh':'lyrics services','lyrics.ovh':'lyrics services','lrclib.net':'lyrics services',
 'www.songkick.com':'Songkick','www.ticketswap.com':'TicketSwap','www.festivalinfo.nl':'festivalinfo',
 'www.podiuminfo.nl':'Podiuminfo','www.wikidata.org':'Wikidata','commons.wikimedia.org':'Wikimedia Commons',
 'api.parse.bot':'a page-parsing service',
 'lsnhmthhtjinyidnojiq.supabase.co':'the app\'s own Supabase backend','test-0k.onrender.com':'a relay server on Render',
 'github.com':'GitHub','api.github.com':'GitHub','raw.githubusercontent.com':'GitHub',
 'fonts.googleapis.com':null,'fonts.gstatic.com':null,'www.google.com':null});
// Official festival, venue, label and ticket-seller sites (named as a group, never one by one).
const OFFICIAL=Object.freeze(['pelagic-records.com','roadburn.com','www.graspop.be','www.more.com','www.tivolivredenburg.nl',
 'www.ziggodome.nl','athens-technopolis.gr','baroeg.nl','bibelot.net','www.bibelot.net','gagarin205.gr','patronaat.nl',
 'www.patronaat.nl','www.013.nl','www.anclub.gr','www.dbs.nl','www.dbstudio.nl','www.doornroosje.nl','www.effenaar.nl',
 'www.floyd.gr','www.fuzzclub.gr','www.grenswerk.nl','www.melkweg.nl','www.paard.nl','www.paradiso.nl','www.rocking.gr',
 'www.vera-groningen.nl']);

const short=sha=>/^[0-9a-f]{40}$/.test(sha||'')?sha.slice(0,12):'unknown';
const uniq=a=>[...new Set(a)];
const list=a=>a.length<2?a.join(''):a.slice(0,-1).join(', ')+' and '+a.at(-1);
const label=(repo,key)=>(INVENTORY[repo]?.views||[]).find(v=>v.id==='panel-'+key||v.id==='nav-'+key)?.label||null;
function services(repo){
 const h=INVENTORY[repo]?.hosts||{},all=uniq([...(h.client||[]),...(h.scripts||[])]);
 const named=uniq(all.filter(x=>SERVICES[x]).map(x=>SERVICES[x]));
 const official=all.some(x=>OFFICIAL.includes(x));
 const unknown=all.filter(x=>!Object.hasOwn(SERVICES,x)&&!OFFICIAL.includes(x)).length;
 return list([...named,...(official?['official festival, venue and ticket sites']:[]),...(unknown?[unknown+' other hosts']:[])]);
}
function workflows(repo){
 const w=INVENTORY[repo]?.workflows||[];
 return {scheduled:w.filter(x=>(x.schedules||[]).length).map(x=>x.name),onDemand:w.filter(x=>!(x.schedules||[]).length).map(x=>x.name)};
}
const dataNames=repo=>(INVENTORY[repo]?.dataFiles||[]).map(f=>String(f.file).replace(/^data\//,'').replace(/\.json$/,''));

// ---------- 1. PROJECT KNOWLEDGE (derived; structure only) ----------
function projectKnowledge({brief=false}={}){
 const c=INVENTORY.concerts,f=INVENTORY.friends;
 if(INVENTORY.complete!==true||!c||!f||c.complete!==true||f.complete!==true)
  return 'PROJECT KNOWLEDGE: the app structure inventory is unavailable. Do not describe tabs, data or workflows from memory; say you cannot confirm them.\n';
 const tabs=TABS.filter(t=>label('concerts',t.key));
 const ftabs=FRIENDS_TABS.filter(t=>label('friends',t.key));
 const head='PROJECT KNOWLEDGE (the app\'s STRUCTURE from a code inventory of mr-tanq/concerts at commit '+short(c.sha)+
  ' and mr-tanq/listening-mirror-friends at '+short(f.sha)+'; not a live check: the deployed app may differ, and structure never proves that a feature works today).\n';
 const friends='Friends Edition is a SEPARATE project (mr-tanq/listening-mirror-friends): a web app with '+
  list(ftabs.map(t=>label('friends',t.key)+' ('+t.what+')'))+', a first-run profile onboarding'+(f.settings?.button?' and Settings':'')+
  ', its own event catalog'+(f.android?.companion||f.android?.webWrapper?'':' and no Android app')+'. It is MONITOR-ONLY: never a Developer task, a PR or a fix for it.\n';
 if(brief)return head+'Listening Mirror has the tabs '+list(tabs.map(t=>label('concerts',t.key)))+(c.settings?.button?' plus Settings':'')+
  (c.android?.companion?', an Android companion app':'')+'; its data are JSON files kept up to date by GitHub workflows and the app, using '+services('concerts')+'.\n'+friends;
 const wf=workflows('concerts'),fwf=workflows('friends');
 return head+
  'Listening Mirror (mr-tanq/concerts) is a web app with the tabs: '+tabs.map(t=>label('concerts',t.key)+' — '+t.what).join('; ')+'.'+
  (c.settings?.button?' Settings holds the GitHub data connection, the relay address, the ticket-watch connection and a photo-fix address.':'')+'\n'+
  (c.android?.companion||c.android?.webWrapper?'Android: '+list([c.android.companion?'a companion APK that can act as a listening source':'',
   c.android.webWrapper?'a web-wrapper app':''].filter(Boolean))+', both built by manual workflows.\n':'')+
  'Data: '+dataNames('concerts').length+' JSON files in the repository ('+dataNames('concerts').join(', ')+').\n'+
  'External dependencies: '+services('concerts')+'.\n'+
  'Workflows (GitHub Actions): scheduled — '+wf.scheduled.join('; ')+'. On demand or from the app — '+wf.onDemand.join('; ')+'.\n'+
  friends+
  'Friends Edition data: '+dataNames('friends').length+' JSON files; external sources: '+services('friends')+
  '; scheduled workflow: '+(fwf.scheduled.join('; ')||'none')+'.\n'+
  'Implemented means present in this structure. A feature the owner mentions that is not here, or a plan, is UNVERIFIED: say so instead of assuming it exists or works.\n';
}

// ---------- 2. OPERATIONAL CAPABILITIES (durable design; runtime state only from current evidence) ----------
const OPERATIONS=Object.freeze([
 'OPERATIONAL CAPABILITIES (the Luna systems; you do not run any of them yourself):',
 '- Data Health and the Production App Inspector: read-only GitHub workflows that check the data and the deployed app and produce reports.',
 '- Verified ingestion: only reports from the approved workflows with a verified artifact digest are stored; the owner sees them in the Luna dashboard (Listening Mirror room).',
 '- Sandbox Inspector: runs the apps from their code with synthetic data. Its results are NOT ingested and are never production evidence.',
 '- Monitoring: built with a dry-run stage in which nothing is sent; live messages need separate owner approval. Treat it as dry run unless current evidence shows otherwise.',
 '- Automatic reports: scheduled runs and ingestion are configured; never say a scheduled ingestion succeeded unless a verified report in this context shows it.',
 '- Finding to task: from a finding, the owner can create a Developer task after a preview and an explicit confirmation. It is created as PLANNED ONLY and never runs on its own.',
 '- Verification: a fix counts only when a NEWER TRUSTED report checked the same problem successfully with enough coverage. A merged PR, green CI, a completed task or a Developer\'s success are never proof; a PR the owner links is only a candidate.',
 '- Code work the owner explicitly asks for (only where a Developer hand-off is offered to you above) runs in the Task Engine under its own limits and trusted verification and ends as a draft PR for the owner.',
 '- Authority: no autonomous execution, no merge, no deployment, no spending. Every change goes through the owner.'
].join('\n')+'\n');

// ---------- 3. SAFETY RULES (the evidence rule) ----------
const SAFETY=Object.freeze([
 'EVIDENCE RULE (overrides everything above): you have no live access. Never say or imply that you inspected production,',
 'opened the app, ran a check, read a report, performed an action, created a task or fixed a problem unless that SPECIFIC',
 'evidence (a verified Luna report, a recorded task or a verification result) is present in THIS context. Approved memory,',
 'earlier conversation and the project knowledge above are not evidence of the current state. If asked how the app is doing',
 'now, say that you have no verified report in front of you and point to the Luna dashboard or a manual Data Health or App Inspector run.'
].join(' ')+'\n');

// Matt's summary of a Luna report: the same rule, applied to what Matt repeats.
const MATT_SUMMARY='Luna had no live access for this report: never present anything from it as inspected, read from a report, '+
 'acted on or fixed unless a verified Luna report or the team snapshot in this context shows it. ';

const SURFACES=Object.freeze(['chat','delegation','idea','matt_summary']);
function lunaKnowledge(surface){
 if(!SURFACES.includes(surface))throw Error('luna_knowledge_surface');
 if(surface==='matt_summary')return MATT_SUMMARY;
 if(surface==='idea')return '\n'+projectKnowledge({brief:true})+
  'Use this structure only to keep the idea realistic; facts about current problems come only from the notes. '+
  'An idea creates no task: a Developer task needs the owner\'s explicit confirmation and starts as planned only. '+
  'Never claim you inspected, checked or fixed anything.\n';
 return '\n'+projectKnowledge()+OPERATIONS+SAFETY;
}
module.exports=Object.freeze({lunaKnowledge,projectKnowledge,OPERATIONS,SAFETY,MATT_SUMMARY,SURFACES,
 _review:Object.freeze({TABS,FRIENDS_TABS,SERVICES,OFFICIAL,INVENTORY})});
