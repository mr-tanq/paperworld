'use strict';
/* Luna 2.0, L7 — Sandbox Inspector: the functional scenarios (real app code, synthetic fixtures).
 * Each scenario runs in a FRESH, isolated browser context on mobile (Pixel 7) and desktop
 * (1280x800). Steps are typed (sandbox-report.cjs): fixture | probe | act | check.
 * Selectors and expected behaviour are read from the apps' own code:
 *  Listening Mirror (mr-tanq/concerts, js/app.js): tabs #nav-<tab> / #panel-<tab> (.active +
 *   aria-current); Live views .switch [data-v=stage|going|aside]; Deciding .stage-acts
 *   (.act-yes Interested, .act-no Pass, .act-mid Later); Going filters [data-filter], calendar
 *   [data-layout-toggle] (.going-calendar, .calendar-day, .calendar-agenda-row, .calendar-nav,
 *   .calendar-today); Set aside .aside-row "Back"; Archive .archive-search-trigger -> palette ->
 *   .archive-chip; Settings #btn-settings (#in-owner, #in-repo, #in-token, #set-save, #set-close).
 *   Decisions are commits to its GitHub repository (here: the in-memory fake).
 *  Friends Edition (mr-tanq/listening-mirror-friends, js/app.js, onboarding.js, deciding-deck.js):
 *   onboarding (4 steps), #nav-tonight / #nav-archive (hash + .active), segments
 *   Deciding/All shows/Going/Set aside, city switch, search, deck (.deck-btn-yes/-no/-later),
 *   card buttons (Going, Deciding, Pass, Restore, Attended ✓), My taste dialog (#settings-button).
 *   Everything is stored in the browser (localStorage lm_friends_v1).
 * Expected values come from the synthetic fixtures (sandbox-fixtures.cjs). */
const {SANDBOX_GITHUB}=require('../server/project-knowledge/sandbox-fixtures.cjs');

const LM_TABS=['mirror','realm','concerts','identity','archive'];
const lmConfig={lm_github_config:JSON.stringify(SANDBOX_GITHUB)};

// ---------- reusable steps ----------
const lmLoaded=t=>t.step('fixtures_loaded','fixture',async()=>{
 await t.waitFor(()=>!!document.querySelector('#panel-concerts .switch'),'live_not_rendered');
 await t.waitText('.stage-artist','Sandbox Artist 1','deck_first_card_not_fixture');
});
const lmView=(t,v)=>t.step('open_'+v,'act',async()=>{await t.click(`#panel-concerts .switch [data-v="${v}"]`);
 await t.waitFor(v=>!!document.querySelector(`#panel-concerts .switch [data-v="${v}"].on`),'view_not_on:'+v,v)});
const tabActive=(t,tab)=>t.waitFor(tab=>{const p=document.getElementById('panel-'+tab),n=document.getElementById('nav-'+tab);
 return !!p&&p.classList.contains('active')&&p.getClientRects().length>0&&n.getAttribute('aria-current')==='page'},'tab_not_active:'+tab,tab);
const feLoaded=t=>t.step('fixtures_loaded','fixture',async()=>{
 await t.waitFor(()=>!document.querySelector('.bottom-nav').hidden&&!!document.querySelector('#listing'),'tonight_not_rendered');
 await t.waitFor(()=>/Live catalogue/.test(document.querySelector('.notice')?.textContent||''),'catalogue_not_loaded');
});
const segment=(t,label)=>t.click(`.segments .segment:has-text("${label}")`);
const feStored=t=>t.evaluate(()=>JSON.parse(localStorage.getItem('lm_friends_v1')||'null'));

const SCENARIOS=[
 // ======================= Listening Mirror =======================
 {id:'lm.load_navigation',app:'concerts',areas:['load','navigation'],storage:{},run:async t=>{
  await lmLoaded(t);
  await t.step('deciding_count','check',()=>t.waitText('#panel-concerts .switch [data-v="stage"] i','4','deciding_count_wrong'));
  for(const tab of ['mirror','realm','identity','archive','concerts'])
   await t.step('tab_'+tab,'check',async()=>{await t.click('#nav-'+tab);await tabActive(t,tab)});
  await t.step('back_returns_previous_tab','check',async()=>{await t.page.goBack();await tabActive(t,'archive')});
  await t.step('forward_to_live','act',async()=>{await t.click('#nav-concerts');await tabActive(t,'concerts')});
  await lmView(t,'going');await lmView(t,'aside');
  await t.step('back_returns_previous_view','check',async()=>{await t.page.goBack();
   await t.waitFor(()=>!!document.querySelector('#panel-concerts .switch [data-v="going"].on'),'view_not_restored:going')});
  await t.step('no_horizontal_overflow','check',async()=>t.expect(await t.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth<=1),'horizontal_overflow'));
 }},
 {id:'lm.decide_interested',app:'concerts',areas:['decisions','persistence'],storage:lmConfig,run:async t=>{
  await lmLoaded(t);
  await t.step('click_interested','act',()=>t.click('.stage-acts .act-yes'));
  await t.step('next_card_shown','check',()=>t.waitText('.stage-artist','Sandbox Artist 2','deck_did_not_advance'));
  await t.step('commit_written','check',async()=>{
   await t.waitWrites(1);
   const planned=t.repo('data/planned.json'),recs=t.repo('data/recommendations.json'),h=t.repo('data/recommendation-history.json');
   t.expect(planned.concerts.some(c=>c.id==='planned-sandbox-1'&&c.recommendationId==='rec-sandbox-1'),'planned_missing_in_repo');
   t.expect(!recs.concerts.some(c=>c.id==='rec-sandbox-1'),'recommendation_not_removed');
   t.expect(h.plannedIds.includes('rec-sandbox-1'),'history_planned_id_missing');
   t.expect(t.writes().length===1&&t.writes()[0].paths.length===3,'unexpected_write_set');
  });
  await lmView(t,'going');
  await t.step('going_all_lists_it','check',async()=>{await t.click('[data-filter="all"]');await t.waitText('#panel-concerts','Sandbox Artist 1','going_missing_decision')});
  await t.step('reload','act',()=>t.reload());
  // The new night (15 Mar 2027) is an orange day of the app's work rota: on the next start the
  // app asks once whether work was told. Answering is part of the flow, and it is a commit too.
  await t.step('work_prompt_for_new_night','check',async()=>{
   await t.waitText('#settings-modal-root .veil','Sandbox Artist 1','work_prompt_missing');
   await t.waitText('#settings-modal-root .veil','arrive two hours later','work_prompt_wrong_kind');
  });
  await t.step('answer_work_yes','act',()=>t.click('#work-yes'));
  await t.step('work_answer_committed','check',async()=>{
   await t.waitWrites(2);
   const c=t.repo('data/planned.json').concerts.find(x=>x.id==='planned-sandbox-1');
   t.expect(c&&c.workArrangement&&c.workArrangement.kind==='lateStart'&&c.workArrangement.status==='yes','work_answer_not_in_repo');
   await t.waitFor(()=>document.getElementById('settings-modal-root').childElementCount===0,'work_prompt_not_closed');
  });
  await t.step('persisted_after_reload','check',async()=>{
   await t.click('#panel-concerts .switch [data-v="going"]');await t.click('[data-filter="all"]');
   await t.waitText('#panel-concerts','Sandbox Artist 1','going_not_persisted');
   await t.click('#panel-concerts .switch [data-v="stage"]');
   await t.waitText('.stage-artist','Sandbox Artist 2','deck_not_persisted');
  });
 }},
 {id:'lm.decide_pass',app:'concerts',areas:['decisions','persistence'],storage:lmConfig,run:async t=>{
  await lmLoaded(t);
  await t.step('click_pass','act',()=>t.click('.stage-acts .act-no'));
  await t.step('next_card_shown','check',()=>t.waitText('.stage-artist','Sandbox Artist 2','deck_did_not_advance'));
  await t.step('commit_written','check',async()=>{
   await t.waitWrites(1);const h=t.repo('data/recommendation-history.json');
   t.expect(h.dismissedIds.includes('rec-sandbox-1')&&h.dismissed.some(d=>d.id==='rec-sandbox-1'),'set_aside_not_in_repo');
   t.expect(!t.repo('data/recommendations.json').concerts.some(c=>c.id==='rec-sandbox-1'),'recommendation_not_removed');
  });
  await lmView(t,'aside');
  await t.step('set_aside_lists_it','check',()=>t.waitText('#panel-concerts .aside-row','Sandbox Artist 1','set_aside_missing_decision'));
  await t.step('reload','act',()=>t.reload());
  await t.step('persisted_after_reload','check',async()=>{await t.click('#panel-concerts .switch [data-v="aside"]');
   await t.waitText('#panel-concerts .aside-row','Sandbox Artist 1','set_aside_not_persisted')});
 }},
 {id:'lm.decide_later',app:'concerts',areas:['decisions'],storage:lmConfig,run:async t=>{
  await lmLoaded(t);
  await t.step('click_later','act',()=>t.click('.stage-acts .act-mid'));
  await t.step('card_rotated','check',()=>t.waitText('.stage-artist','Sandbox Artist 2','later_did_not_rotate'));
  await t.step('nothing_written','check',async()=>{await t.page.waitForTimeout(800);t.expect(t.writes().length===0,'later_wrote_to_repo')});
  await t.step('count_unchanged','check',()=>t.waitText('#panel-concerts .switch [data-v="stage"] i','4','deciding_count_changed'));
 }},
 {id:'lm.decide_requires_connection',app:'concerts',areas:['decisions','settings'],storage:{},run:async t=>{
  await lmLoaded(t);
  await t.step('click_interested_unconnected','act',()=>t.click('.stage-acts .act-yes'));
  await t.step('settings_opened_instead','check',()=>t.waitFor(()=>{const f=document.querySelector('#settings-modal-root .settings-form');return !!f&&!f.hidden},'settings_not_opened'));
  await t.step('nothing_written','check',async()=>{await t.page.waitForTimeout(500);t.expect(t.writes().length===0,'wrote_without_connection')});
  await t.step('card_kept','check',async()=>{await t.click('#set-close');await t.waitText('.stage-artist','Sandbox Artist 1','card_lost_without_connection')});
 }},
 {id:'lm.set_aside_restore',app:'concerts',areas:['decisions','persistence'],storage:lmConfig,run:async t=>{
  await lmLoaded(t);
  await lmView(t,'aside');
  await t.step('fixture_set_aside','fixture',()=>t.waitText('#panel-concerts .aside-row','Sandbox Set Aside','fixture_set_aside_missing'));
  await t.step('click_back','act',()=>t.click('#panel-concerts .aside-row .plain-act'));
  await t.step('commit_written','check',async()=>{
   await t.waitWrites(1);const h=t.repo('data/recommendation-history.json');
   t.expect(!h.dismissedIds.includes('rec-sandbox-aside')&&!h.dismissed.some(d=>d.id==='rec-sandbox-aside'),'still_set_aside_in_repo');
   t.expect(t.repo('data/recommendations.json').concerts.some(c=>c.id==='rec-sandbox-aside'),'not_back_in_deciding_repo');
  });
  await t.step('set_aside_empty','check',()=>t.waitText('#panel-concerts','Nothing set aside','set_aside_not_emptied'));
  await t.step('deciding_count_grew','check',()=>t.waitText('#panel-concerts .switch [data-v="stage"] i','5','deciding_count_not_updated'));
  await t.step('reload','act',()=>t.reload());
  await t.step('persisted_after_reload','check',()=>t.waitText('#panel-concerts .switch [data-v="stage"] i','5','restore_not_persisted'));
 }},
 {id:'lm.unplan',app:'concerts',areas:['decisions','persistence'],storage:lmConfig,run:async t=>{
  await lmLoaded(t);
  await lmView(t,'going');
  await t.step('open_all','act',()=>t.click('[data-filter="all"]'));
  await t.step('open_next_night','act',async()=>{await t.click('.next-night-open');
   await t.waitText('#settings-modal-root .sheet-artist','Sandbox Ticket Band','sheet_not_opened')});
  await t.step('menu_not_going','act',async()=>{await t.click('#settings-modal-root .sheet-more');
   await t.click('text=Not going after all >> visible=true');await t.click('#sheet-unplan')});
  await t.step('commit_written','check',async()=>{
   await t.waitWrites(1);
   t.expect(!t.repo('data/planned.json').concerts.some(c=>c.id==='planned-sandbox-ticket'),'still_planned_in_repo');
   t.expect(t.repo('data/recommendations.json').concerts.some(c=>c.id==='rec-sandbox-ticket'),'not_back_in_deciding_repo');
  });
  await t.step('going_count_updated','check',()=>t.waitText('[data-filter="all"] i','2','going_count_not_updated'));
  await t.step('reload','act',()=>t.reload());
  await t.step('persisted_after_reload','check',async()=>{await t.click('#panel-concerts .switch [data-v="going"]');
   await t.waitText('[data-filter="all"] i','2','unplan_not_persisted')});
 }},
 {id:'lm.going_filters',app:'concerts',areas:['filters','persistence'],storage:lmConfig,run:async t=>{
  await lmLoaded(t);
  await lmView(t,'going');
  await t.step('filter_counts','check',async()=>{
   await t.waitText('[data-filter="tickets"] i','1','tickets_count_wrong');
   await t.waitText('[data-filter="interested"] i','2','interested_count_wrong');
   await t.waitText('[data-filter="all"] i','3','all_count_wrong');
  });
  await t.step('default_filter_tickets','check',()=>t.waitFor(()=>document.querySelector('[data-filter="tickets"]')?.getAttribute('aria-pressed')==='true','default_filter_not_tickets'));
  await t.step('choose_interested','act',()=>t.click('[data-filter="interested"]'));
  await t.step('interested_shown','check',async()=>{
   await t.waitFor(()=>document.querySelector('[data-filter="interested"]')?.getAttribute('aria-pressed')==='true','filter_not_pressed');
   await t.waitText('#panel-concerts .next-night','Sandbox Radar Band','interested_next_night_wrong');
   t.expect(!(await t.evaluate(()=>document.querySelector('#panel-concerts').innerText.includes('Sandbox Ticket Band'))),'ticketed_shown_in_interested');
  });
  await t.step('filter_stored','check',async()=>t.expect(await t.evaluate(()=>localStorage.getItem('lm_going_filter'))==='interested','filter_not_stored'));
  await t.step('reload','act',()=>t.reload());
  await t.step('filter_persisted','check',async()=>{await t.click('#panel-concerts .switch [data-v="going"]');
   await t.waitFor(()=>document.querySelector('[data-filter="interested"]')?.getAttribute('aria-pressed')==='true','filter_not_persisted')});
 }},
 {id:'lm.calendar',app:'concerts',areas:['calendar','persistence'],storage:lmConfig,run:async t=>{
  await lmLoaded(t);
  await lmView(t,'going');
  await t.step('calendar_control','probe',async()=>t.present('[data-layout-toggle]','feature_absent:calendar'));
  await t.step('open_calendar','act',()=>t.click('[data-layout-toggle]'));
  await t.step('calendar_month','check',async()=>{
   await t.waitFor(()=>!!document.querySelector('.going-calendar'),'calendar_not_shown');
   await t.waitText('.going-calendar .calendar-month-label h3','March 2027','calendar_month_wrong');
   await t.waitText('.calendar-day[data-date="2027-03-13"] .calendar-event','Sandbox Ticket Band','calendar_event_missing');
   t.expect(await t.evaluate(()=>!!document.querySelector('.calendar-day[data-date="2027-03-10"].is-today')),'today_not_marked');
  });
  await t.step('select_day','act',()=>t.click('.calendar-day[data-date="2027-03-13"]'));
  await t.step('agenda_lists_concert','check',()=>t.waitText('.calendar-agenda .calendar-agenda-row','Sandbox Ticket Band','agenda_missing_concert'));
  await t.step('next_month','act',()=>t.click('.calendar-nav[data-month="1"]'));
  await t.step('next_month_shown','check',()=>t.waitText('.going-calendar .calendar-month-label h3','April 2027','calendar_next_month_wrong'));
  await t.step('back_to_today','act',()=>t.click('.calendar-today'));
  await t.step('today_selected','check',async()=>{await t.waitText('.going-calendar .calendar-month-label h3','March 2027','calendar_today_month_wrong');
   await t.waitFor(()=>!!document.querySelector('.calendar-day[data-date="2027-03-10"].is-selected'),'today_not_selected')});
  await t.step('layout_stored','check',async()=>t.expect(await t.evaluate(()=>localStorage.getItem('lm_going_layout'))==='calendar','layout_not_stored'));
  await t.step('reload','act',()=>t.reload());
  await t.step('calendar_persisted','check',async()=>{await t.click('#panel-concerts .switch [data-v="going"]');
   await t.waitFor(()=>!!document.querySelector('.going-calendar'),'calendar_not_persisted')});
 }},
 {id:'lm.archive_filters',app:'concerts',areas:['filters','navigation'],storage:{},run:async t=>{
  await lmLoaded(t);
  await t.step('open_archive','act',async()=>{await t.click('#nav-archive');await tabActive(t,'archive')});
  await t.step('fixture_archive','fixture',()=>t.waitCount('#spine-root .entry',3,'fixture_archive_not_shown'));
  await t.step('open_search','act',async()=>{await t.click('.archive-search-trigger');await t.fill('.palette input[type="search"]','2025')});
  await t.step('choose_year','act',()=>t.click('.palette-option:has-text("2025")'));
  await t.step('year_filtered','check',async()=>{await t.waitCount('#spine-root .entry',1,'year_filter_wrong');
   await t.waitText('#spine-root .entry','Sandbox Memory Three','year_filter_wrong_entry');
   await t.waitText('.archive-chip','2025','filter_chip_missing')});
  await t.step('clear_filter','act',()=>t.click('.archive-chip'));
  await t.step('filter_cleared','check',()=>t.waitCount('#spine-root .entry',3,'filter_not_cleared'));
 }},
 {id:'lm.settings',app:'concerts',areas:['settings','persistence'],storage:{},run:async t=>{
  await lmLoaded(t);
  await t.step('open_settings','act',()=>t.click('#btn-settings'));
  await t.step('form_shown','check',()=>t.waitFor(()=>{const f=document.querySelector('#settings-modal-root .settings-form');return !!f&&!f.hidden},'settings_form_not_shown'));
  await t.step('connect_sandbox_repo','act',async()=>{
   await t.fill('#in-owner',SANDBOX_GITHUB.owner);await t.fill('#in-repo',SANDBOX_GITHUB.repo);await t.fill('#in-token',SANDBOX_GITHUB.token);
   await t.click('#set-save');
  });
  await t.step('connected','check',async()=>{
   await t.waitFor(()=>{const s=document.querySelector('#settings-modal-root .settings-summary');return !!s&&!s.hidden},'not_connected');
   await t.waitText('#settings-modal-root .settings-connected',`${SANDBOX_GITHUB.owner}/${SANDBOX_GITHUB.repo}`,'connected_repo_wrong');
   const c=JSON.parse(await t.evaluate(()=>localStorage.getItem('lm_github_config'))||'null');
   t.expect(c&&c.owner===SANDBOX_GITHUB.owner&&c.repo===SANDBOX_GITHUB.repo,'config_not_stored');
   t.expect(t.writes().length===0,'settings_wrote_to_repo');
  });
  await t.step('close_settings','act',()=>t.click('#set-close'));
  await t.step('closed','check',()=>t.waitFor(()=>document.getElementById('settings-modal-root').childElementCount===0,'settings_not_closed'));
  await t.step('reload','act',()=>t.reload());
  await t.step('connection_persisted','check',async()=>{await t.click('#btn-settings');
   await t.waitFor(()=>{const s=document.querySelector('#settings-modal-root .settings-summary');return !!s&&!s.hidden},'connection_not_persisted')});
 }},
 {id:'lm.isolation',app:'concerts',areas:['isolation','persistence'],storage:lmConfig,run:async t=>{
  await lmLoaded(t);
  await t.step('decide_in_first_browser','act',async()=>{await t.click('.stage-acts .act-yes');await t.waitWrites(1)});
  await t.step('fresh_browser_has_no_storage','check',async()=>{
   const other=await t.isolatedPage();
   t.expect((await other.evaluate(()=>Object.keys(localStorage))).length===0,'storage_leaked_between_browsers');
   // The decision lives in the (fake) repository, so a fresh browser sees it too...
   await other.waitForFunction(()=>(document.querySelector('.stage-artist')||{}).textContent==='Sandbox Artist 2',null,{timeout:8000}).catch(()=>{throw t.fail('repo_state_not_shared')});
   // ...but has no connection, so it cannot write.
   await other.click('.stage-acts .act-yes',{timeout:4000});
   await other.waitForFunction(()=>{const f=document.querySelector('#settings-modal-root .settings-form');return !!f&&!f.hidden},null,{timeout:4000}).catch(()=>{throw t.fail('fresh_browser_not_asked_to_connect')});
   t.expect(t.writes().length===1,'fresh_browser_wrote');
  });
 }},
 // ======================= Friends Edition =======================
 {id:'fe.onboarding',app:'friends',areas:['load','settings','persistence'],storage:{},run:async t=>{
  await t.step('onboarding_shown','fixture',()=>t.waitFor(()=>document.querySelector('.bottom-nav').hidden&&!!document.querySelector('.onboarding-title'),'onboarding_not_shown'));
  await t.step('step_welcome','act',async()=>{await t.fill('input[placeholder="Your name"]','Sandbox Tester');
   await t.fill('input[placeholder="e.g. Athens, Utrecht"]','Utrecht');await t.click('button:has-text("Continue")')});
  await t.step('step_genres','act',async()=>{await t.click('.onboarding-chip:has-text("Rock") >> nth=0');await t.click('button:has-text("Continue")')});
  await t.step('step_styles','act',()=>t.click('button:has-text("Continue")'));
  await t.step('finish','act',()=>t.click('button:has-text("Finish")'));
  await t.step('tonight_shown','check',async()=>{
   await t.waitFor(()=>!document.querySelector('.bottom-nav').hidden&&document.querySelector('#nav-tonight').classList.contains('active'),'tonight_not_shown');
   await t.waitFor(()=>!!document.querySelector('.deck-stage'),'deck_not_filled');
  });
  await t.step('profile_stored','check',async()=>{const s=await feStored(t);
   t.expect(s&&s.profile&&s.profile.name==='Sandbox Tester'&&s.profile.city==='Utrecht'&&s.profile.onboarded===true&&s.profile.genres.includes('Rock'),'profile_not_stored');
   const d=Object.values(s.saved).filter(x=>x.status==='deciding');
   t.expect(d.length>=1&&d.every(x=>x.event.date>='2027-03-10'),'deciding_not_seeded_from_catalogue');
  });
  await t.step('reload','act',()=>t.reload());
  await t.step('no_onboarding_after_reload','check',()=>t.waitFor(()=>!document.querySelector('.bottom-nav').hidden&&!!document.querySelector('#listing'),'onboarding_repeated'));
 }},
 {id:'fe.navigation',app:'friends',areas:['load','navigation'],storage:'friends',run:async t=>{
  await feLoaded(t);
  await t.step('tonight_active','check',()=>t.waitFor(()=>document.querySelector('#nav-tonight').classList.contains('active'),'tonight_not_active'));
  await t.step('open_archive','act',()=>t.click('#nav-archive'));
  await t.step('archive_active','check',()=>t.waitFor(()=>location.hash==='#archive'&&document.querySelector('#nav-archive').classList.contains('active')&&!!document.querySelector('#archive-list'),'archive_not_active'));
  await t.step('open_tonight','act',()=>t.click('#nav-tonight'));
  await t.step('tonight_by_hash','check',()=>t.waitFor(()=>location.hash==='#tonight'&&!!document.querySelector('#listing'),'tonight_not_active'));
  await t.step('back_to_archive','check',async()=>{await t.page.goBack();
   await t.waitFor(()=>location.hash==='#archive'&&!!document.querySelector('#archive-list'),'back_did_not_return_to_archive')});
  await t.step('back_to_start','check',async()=>{await t.page.goBack();
   await t.waitFor(()=>document.querySelector('#nav-tonight').classList.contains('active')&&!!document.querySelector('#listing'),'back_did_not_return_to_tonight')});
  await t.step('no_horizontal_overflow','check',async()=>t.expect(await t.evaluate(()=>document.documentElement.scrollWidth-window.innerWidth<=1),'horizontal_overflow'));
 }},
 {id:'fe.filters',app:'friends',areas:['filters'],storage:'friends',run:async t=>{
  await feLoaded(t);
  await t.step('segment_counts','check',async()=>{
   for(const [label,n] of [['Deciding',3],['All shows',5],['Going',1],['Set aside',1]])
    await t.waitText(`.segments .segment:has-text("${label}")`,`${label} · ${n}`,'segment_count_wrong:'+label.toLowerCase().replace(' ','_'));
  });
  await t.step('open_all_shows','act',()=>segment(t,'All shows'));
  await t.step('all_local_listed','check',()=>t.waitCount('#listing .show',5,'all_shows_count_wrong'));
  await t.step('outside_city','act',()=>t.click('.city-switch-button:has-text("Outside")'));
  await t.step('away_listed','check',()=>t.waitCount('#listing .show',2,'away_count_wrong'));
  await t.step('back_to_city','act',()=>t.click('.city-switch-button:has-text("Utrecht")'));
  await t.step('search','act',()=>t.fill('#app input.search','Jazz'));
  await t.step('search_filters','check',()=>t.waitCount('#listing .show',2,'search_count_wrong'));
  await t.step('search_no_match','act',()=>t.fill('#app input.search','zzzz'));
  await t.step('empty_state','check',()=>t.waitText('#listing','No listings in this area yet','empty_state_missing'));
  await t.step('past_never_listed','check',async()=>{await t.fill('#app input.search','');await t.click('.city-switch-button:has-text("Utrecht")');
   t.expect(!(await t.evaluate(()=>document.querySelector('#listing').innerText.includes('Sandbox Rock 8'))),'past_event_listed')});
 }},
 {id:'fe.decide_deck',app:'friends',areas:['decisions','persistence'],storage:'friends',run:async t=>{
  await feLoaded(t);
  await t.step('first_card','fixture',()=>t.waitText('.deck-stage','Sandbox Rock 1','deck_first_card_not_fixture'));
  await t.step('later','act',()=>t.click('.deck-btn-later'));
  await t.step('later_rotates','check',()=>t.waitText('.deck-stage','Sandbox Rock 2','later_did_not_rotate'));
  await t.step('going','act',()=>t.click('.deck-btn-yes'));
  await t.step('going_stored','check',async()=>{await t.waitText('.deck-stage','Sandbox Rock 4','deck_did_not_advance');
   t.expect((await feStored(t)).saved['sandbox-event-2']?.status==='going','going_not_stored')});
  await t.step('pass','act',()=>t.click('.deck-btn-no'));
  await t.step('pass_stored','check',async()=>{await t.waitText('.deck-stage','Sandbox Rock 1','deck_did_not_advance_after_pass');
   t.expect((await feStored(t)).saved['sandbox-event-4']?.status==='passed','pass_not_stored')});
  await t.step('reload','act',()=>t.reload());
  await t.step('persisted_after_reload','check',async()=>{
   await t.waitText('.segments .segment:has-text("Going")','Going · 2','going_not_persisted');
   await t.waitText('.segments .segment:has-text("Set aside")','Set aside · 2','set_aside_not_persisted');
  });
 }},
 {id:'fe.decide_cards',app:'friends',areas:['decisions','persistence','filters'],storage:'friends',run:async t=>{
  await feLoaded(t);
  await t.step('open_all_shows','act',()=>segment(t,'All shows'));
  await t.step('pass_from_card','act',()=>t.click('#listing .show:has-text("Sandbox Rock 4") button:has-text("Pass")'));
  await t.step('pass_stored','check',async()=>{await t.waitText('.segments .segment:has-text("Set aside")','Set aside · 2','set_aside_count_not_updated');
   t.expect((await feStored(t)).saved['sandbox-event-4']?.status==='passed','pass_not_stored')});
  await t.step('open_set_aside','act',()=>segment(t,'Set aside'));
  await t.step('restore','act',()=>t.click('#listing .show:has-text("Sandbox Jazz 5") button:has-text("Restore")'));
  await t.step('restore_stored','check',async()=>{await t.waitCount('#listing .show',1,'set_aside_not_updated');
   t.expect((await feStored(t)).saved['sandbox-event-5']?.status==='deciding','restore_not_stored')});
  await t.step('open_going','act',()=>segment(t,'Going'));
  await t.step('attended','act',()=>t.click('#listing .show:has-text("Sandbox Jazz 3") button:has-text("Attended")'));
  await t.step('archived','check',async()=>{const s=await feStored(t);
   t.expect(s.archive.some(a=>a.id==='sandbox-event-3')&&!s.saved['sandbox-event-3'],'attended_not_archived')});
  await t.step('open_archive','act',()=>t.click('#nav-archive'));
  await t.step('archive_lists_it','check',async()=>{await t.waitCount('#archive-list .archive-row',1,'archive_row_missing');
   await t.waitText('#archive-list .archive-row','Sandbox Jazz 3','archive_row_wrong')});
  await t.step('archive_filter','act',()=>t.fill('#app input.search','zzzz'));
  await t.step('archive_filter_empty','check',()=>t.waitText('#archive-list','No concerts match your search','archive_filter_wrong'));
  await t.step('reload','act',()=>t.reload());
  await t.step('persisted_after_reload','check',async()=>{await t.waitFor(()=>location.hash==='#archive','archive_hash_lost');
   await t.waitCount('#archive-list .archive-row',1,'archive_not_persisted')});
 }},
 {id:'fe.settings',app:'friends',areas:['settings','persistence'],storage:'friends',run:async t=>{
  await feLoaded(t);
  await t.step('open_settings','act',()=>t.click('#settings-button'));
  await t.step('dialog_shown','check',()=>t.waitText('#dialog-root dialog[open] h2','My music taste','settings_not_opened'));
  await t.step('toggle_genre','act',()=>t.click('#dialog-root .chip-list .chip:text-is("Metal")'));
  await t.step('save','act',()=>t.click('#dialog-root button:has-text("Save taste")'));
  await t.step('saved_and_closed','check',async()=>{await t.waitFor(()=>!document.querySelector('#dialog-root dialog[open]'),'settings_not_closed');
   t.expect((await feStored(t)).profile.genres.includes('Metal'),'genre_not_stored')});
  await t.step('reload','act',()=>t.reload());
  await t.step('persisted_after_reload','check',async()=>{await t.click('#settings-button');
   await t.waitFor(()=>[...document.querySelectorAll('#dialog-root .chip-list .chip')].some(c=>c.textContent==='Metal'&&c.getAttribute('aria-pressed')==='true'),'genre_not_persisted')});
  await t.step('close_without_saving','act',async()=>{await t.click('#dialog-root .close')});
  await t.step('closed','check',()=>t.waitFor(()=>!document.querySelector('#dialog-root dialog[open]'),'settings_not_closed_by_x'));
 }},
 {id:'fe.isolation',app:'friends',areas:['isolation','persistence'],storage:'friends',run:async t=>{
  await feLoaded(t);
  await t.step('decide','act',async()=>{await t.click('.deck-btn-yes');await t.waitText('.segments .segment:has-text("Going")','Going · 2','going_not_counted')});
  await t.step('fresh_browser_starts_clean','check',async()=>{
   const other=await t.isolatedPage();
   t.expect((await other.evaluate(()=>localStorage.getItem('lm_friends_v1')))===null,'storage_leaked_between_browsers');
   await other.waitForFunction(()=>document.querySelector('.bottom-nav').hidden&&!!document.querySelector('.onboarding-title'),null,{timeout:8000})
    .catch(()=>{throw t.fail('fresh_browser_not_onboarding')});
  });
 }},
 {id:'fe.calendar',app:'friends',areas:['calendar'],storage:'friends',run:async t=>{
  await feLoaded(t);
  // Friends Edition has no calendar in this version: reported as unsupported, never as a failure.
  await t.step('calendar_control','probe',async()=>{
   for(const nav of ['#nav-tonight','#nav-archive']){await t.click(nav);await t.page.waitForTimeout(300);
    if(await t.evaluate(()=>!!document.querySelector('[class*="calendar"],[aria-label*="alendar"],[data-layout-toggle]')))return}
   throw t.absent('feature_absent:calendar');
  });
 }}
];
module.exports=Object.freeze({SCENARIOS,LM_TABS});
