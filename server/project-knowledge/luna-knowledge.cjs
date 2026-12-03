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
// Reviewed sources, all at the inventory commit dbeee9f5fc1ede85dbb68c5d4899cc4d458dd544 of mr-tanq/concerts:
//   README.md ("The app", "Layout", "Data sources", "Workflows") and js/realm.js (the atlas);
//   navigation and the start tab from the reviewed L3 conventions (inspector-conventions.cjs).
// Tabs in the owner's order.
const TABS=Object.freeze([
 {key:'mirror',what:'what is playing now, from Spotify Web or, through the Android companion, Spotify, YouTube, YouTube Music or ambient radio; with synced lyrics and a remote for ambient song recognition'},
 {key:'realm',what:'a hand-drawn musical atlas: the countries of the artists the owner listens to glow as stars on a world map, with a Europe close-up; tapping a star or choosing "Explore a country" opens that country\'s journey, the archive nights in its cities by year with the artists actually seen there, plus its artists not yet seen live'},
 {key:'concerts',what:'three subviews: Deciding (swipe cards discovered from the owner\'s listening: right = going, left = pass, Later = skip for now), Going (the plan, filtered by Tickets / Interested / All, as a list or calendar, with a next-night countdown, timetables, warm-up setlists, TicketSwap and work-day badges) and Set aside (everything passed on, restorable); the app opens on Live'},
 {key:'identity',what:'who the owner is according to what they play: the listening landscape over time, editorial moments and top artists'},
 {key:'archive',what:'every concert since 2001: overview, milestones, on this day, and search by artist, venue, city or year; each night opens a sheet with the setlist, who was actually seen and notes'}]);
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
 'api.parse.bot':'Parse (the TicketSwap refresh)',
 'lsnhmthhtjinyidnojiq.supabase.co':'Supabase (only the Android now-playing relay)',
 'test-0k.onrender.com':'an onrender.com host the client references (its purpose is not verified)',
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
  (c.android?.companion?' and an Android companion for Mirror':'')+'. It is a static PWA on GitHub Pages: JSON files in the repository are its database, '+
  'GitHub Actions do the backend jobs and Supabase only relays Android now-playing state. Data sources include '+services('concerts')+'.\n'+friends;
 const wf=workflows('concerts'),fwf=workflows('friends');
 return head+
  'Architecture: GitHub Pages serves Listening Mirror (mr-tanq/concerts) as a static, installable PWA with no build step; the JSON files in the '+
  'repository are its database; GitHub Actions do the backend jobs; the app writes swipes, tickets, notes and "I went" straight to the '+
  'repository through the GitHub API with a token kept only in that browser; Supabase only relays Android now-playing state to Mirror.\n'+
  'Tabs: '+tabs.map(t=>label('concerts',t.key)+' — '+t.what).join('; ')+'.'+
  (c.settings?.button?' Settings holds the GitHub connection (owner, repository and that token) plus relay, ticket-watch and photo-fix fields.':'')+'\n'+
  (c.android?.companion||c.android?.webWrapper?'Android: '+list([c.android.companion?'a companion app that relays what is playing and recognises ambient music for Mirror':'',
   c.android.webWrapper?'a minimal web-wrapper app around the site':''].filter(Boolean))+'.\n':'')+
  'Data: '+dataNames('concerts').length+' JSON files in the repository ('+dataNames('concerts').join(', ')+').\n'+
  'External dependencies: '+services('concerts')+'. Discovery is Netherlands-first, configured in the config data file.\n'+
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
 '- Report storage: reports from the approved workflows are stored, also when their artifact digest could not be verified; the owner sees them in the Luna dashboard (Listening Mirror room). Stored is not trusted: only a report with a verified artifact digest can count as trusted evidence, and only where it covers the claim.',
 '- Sandbox Inspector: runs the apps from their code with synthetic data. Its results are NOT ingested and are never production evidence.',
 '- Monitoring: built with a dry-run stage in which nothing is sent; live messages need separate owner approval. Treat it as dry run unless current evidence shows otherwise.',
 '- Automatic reports: scheduled runs and ingestion are configured; never say a scheduled ingestion succeeded unless a verified report in this context shows it.',
 '- Finding to task: from a finding, the owner can create a Developer task after a preview and an explicit confirmation. It is created as PLANNED ONLY and never runs.',
 '- Verification: a fix counts only when a NEWER TRUSTED report checked the same problem successfully with enough coverage. A merged PR, green CI, a completed task or a Developer\'s success are never proof; a PR the owner links is only a candidate.',
 '- Owner-requested Developer hand-off (a separate, existing path, only where it is offered to you above): the Task Engine runs it under its own limits; a pull request is merged automatically only if the owner has switched on automatic merging of verified changes AND the trusted workflow verified its exact head, otherwise it waits for the owner. Never promise how such a task ends.',
 '- Your own authority: no autonomous execution, no merge, no deployment, no spending.'
].join('\n')+'\n');

// ---------- 3. SAFETY RULES (the evidence rule) ----------
const SAFETY=Object.freeze([
 'EVIDENCE RULE (overrides everything above): you have no live access, and you never act yourself. Each claim needs its OWN evidence,',
 'present in THIS context: that the app or its data was checked, works or has a problem needs a verified Luna report that covers',
 'exactly that; that a problem is fixed needs a verification result from a newer trusted report; that a task exists or how far it got',
 'needs that recorded task. Team status shows tasks only, never production health. Owner notes, approved memory, earlier conversation',
 'and the project knowledge above are what the owner said or what the code contains, never a check of production. Never say you',
 'inspected, read a report, performed an action or fixed something. If asked how the app is doing now, say that you have no verified',
 'report in front of you and point to the Luna dashboard or a manual Data Health or App Inspector run.'
].join(' ')+'\n');

// Matt's summary of a Luna report: the same rule, applied to what Matt repeats.
const MATT_SUMMARY='Luna had no live access and took no action for this report: never present anything from it as inspected, read from a report, '+
 'acted on or fixed. The team snapshot shows tasks and their status only, never production health or a fix. ';

const SURFACES=Object.freeze(['chat','delegation','idea','matt_summary']);
function lunaKnowledge(surface){
 if(!SURFACES.includes(surface))throw Error('luna_knowledge_surface');
 if(surface==='matt_summary')return MATT_SUMMARY;
 if(surface==='idea')return '\n'+projectKnowledge({brief:true})+
  'Use this structure only to keep the idea realistic. The notes are the owner\'s notes, not a production check: never present a problem as verified or current because a note mentions it. '+
  'An idea creates no task: a Developer task needs the owner\'s explicit confirmation and starts as planned only. '+
  'Never claim you inspected, checked or fixed anything.\n';
 return '\n'+projectKnowledge()+OPERATIONS+SAFETY;
}
module.exports=Object.freeze({lunaKnowledge,projectKnowledge,OPERATIONS,SAFETY,MATT_SUMMARY,SURFACES,
 _review:Object.freeze({TABS,FRIENDS_TABS,SERVICES,OFFICIAL,INVENTORY})});
