'use strict';
/* Luna 2.0, L3 — how each real app navigates (reviewed; read from the apps' code).
 * The Inspector never assumes one generic model: a view counts as OPENED only when
 * the app's own "active" markers say so, and its content is measured inside that
 * view's own container (never the whole document).
 *
 * Listening Mirror (mr-tanq/concerts, js/app.js + js/back-nav.js):
 *  - tabs: `#nav-<tab>` click -> setActiveTab(tab, {record:true});
 *  - active: `#panel-<tab>` has class `active` AND `#nav-<tab>` has aria-current="page";
 *  - history: pageChanged() pushes {lmPage:{tab}} (no hash); Back -> popstate -> setActiveTab;
 *  - opens on the Live tab (`concerts`) unless a Spotify `?code=` is present;
 *  - Settings: `#btn-settings` renders into `#settings-modal-root`; `#set-close` ("Done") closes.
 *
 * Friends Edition (mr-tanq/listening-mirror-friends, js/app.js):
 *  - without a saved profile (always, in a clean browser) the onboarding is shown:
 *    `.bottom-nav` and `#settings-button` are hidden; finishing it would SAVE a profile,
 *    so it is never done: tabs, Settings and Back are not tested read-only;
 *  - tabs (with a profile): `#nav-<view>` click -> go(view) -> location.hash = view;
 *    active: location.hash === '#<view>' AND `#nav-<view>` has class `active`;
 *    content is rendered into `#app` (Tonight builds `#listing`, Archive builds `#archive-list`);
 *  - Back: the hash history (hashchange). */
// active(view): every listed marker must hold at once (classes: [selector, class];
// attrs: [selector, attribute, value]; hash: the exact location.hash, or null = not used).
const APPS=Object.freeze({
 concerts:Object.freeze({
  navigation:'history_state',startView:'concerts',
  navButton:v=>`#nav-${v}`,container:v=>`#panel-${v}`,marker:()=>null,
  active:v=>({classes:[[`#panel-${v}`,'active']],attrs:[[`#nav-${v}`,'aria-current','page']],hash:null}),
  onboarding:null,settingsButton:'#btn-settings',settingsRoot:'#settings-modal-root',settingsClose:'#set-close'}),
 friends:Object.freeze({
  navigation:'hash',startView:'tonight',
  navButton:v=>`#nav-${v}`,container:()=>'#app',
  marker:v=>({tonight:'#listing',archive:'#archive-list'})[v]||null,
  active:v=>({classes:[[`#nav-${v}`,'active']],attrs:[],hash:`#${v}`}),
  onboarding:Object.freeze({hiddenSelector:'.bottom-nav',container:'#app'}),settingsButton:'#settings-button',settingsRoot:'#dialog-root',settingsClose:null})
});
module.exports=Object.freeze({APPS});
