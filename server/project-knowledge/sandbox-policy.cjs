'use strict';
/* Luna 2.0, L7 — Sandbox Inspector: the network policy (pure; no AI, no I/O). DEFAULT: DENY.
 * In the sandbox NO request leaves the machine. Every request a page makes is decided here and
 * then ANSWERED LOCALLY by the runner (Playwright route.fulfill) or aborted; nothing is ever
 * passed on to the network (the runner never calls route.continue / route.fetch).
 * Answers:
 *  - app_file      the REAL application code (index.html, js/, css/, assets/, manifest) from the
 *                  app's checkout, under the app's own base path on the sandbox origin;
 *  - fixture       data/*.json of the app: synthetic fixtures (never the checkout's data/);
 *  - mock_github   api.github.com: the in-memory fake GitHub (sandbox-github.cjs);
 *  - mock_raw      the one raw.githubusercontent.com file Listening Mirror reads (its schedule
 *                  refresh of data/planned.json): served from the fake repository's HEAD;
 *  - stub_font_css Google Fonts stylesheets: an empty stylesheet (no font is fetched);
 *  - stub_image    images on the synthetic image host: a 1x1 PNG.
 * Everything else is DENIED and recorded by category: auth/write services (Spotify, Supabase,
 * github.com, the Android relay), WebSockets, plain http, unknown hosts, other paths. */
const SANDBOX_ORIGIN='https://apps.sandbox.invalid';
const APPS=Object.freeze({
 concerts:Object.freeze({base:'/concerts/',repository:'mr-tanq/concerts'}),
 friends:Object.freeze({base:'/listening-mirror-friends/',repository:'mr-tanq/listening-mirror-friends'})
});
const CODE_FILES=Object.freeze(['index.html','manifest.webmanifest']);
const CODE_DIRS=Object.freeze(['js/','css/','assets/']);
const IMAGE_HOST='images.sandbox.invalid';
const AUTH_HOSTS=Object.freeze(['accounts.spotify.com','api.spotify.com','open.spotify.com','github.com','test-0k.onrender.com']);
const DENY=Object.freeze(['bad_url','websocket','non_https','method_not_allowed','auth_service','unknown_host','outside_app','app_path_not_allowed','mock_path_not_allowed']);
const ACTIONS=Object.freeze(['app_file','fixture','mock_github','mock_raw','stub_font_css','stub_image','deny']);
const safePath=p=>!p.split('/').some(s=>s==='..'||s==='.'||s.startsWith('.'))&&!p.includes('\\')&&!p.includes('\0');

function decide({url,method='GET',app}){
 let u;try{u=new URL(url)}catch{return {action:'deny',reason:'bad_url',host:''}}
 const host=u.hostname.toLowerCase(),m=String(method).toUpperCase();
 const deny=reason=>({action:'deny',reason,host});
 if(u.protocol==='ws:'||u.protocol==='wss:')return deny('websocket');
 if(u.protocol!=='https:')return deny('non_https');
 if(u.username||u.password||u.port)return deny('unknown_host');
 if(u.origin===SANDBOX_ORIGIN){
  const a=APPS[app];if(!a||!u.pathname.startsWith(a.base)){
   // The base path without its slash is the same page (GitHub Pages redirects it).
   if(a&&u.pathname===a.base.slice(0,-1))return {action:'app_file',path:'index.html',host};
   return deny('outside_app');
  }
  if(!['GET','HEAD'].includes(m))return deny('method_not_allowed');
  let p;try{p=decodeURIComponent(u.pathname.slice(a.base.length))}catch{return deny('app_path_not_allowed')}
  if(p==='')p='index.html';
  if(!safePath(p))return deny('app_path_not_allowed');
  if(/^data\/[a-z0-9-]+(\/[a-z0-9-]+)?\.json$/i.test(p))return {action:'fixture',path:p,host};
  if(CODE_FILES.includes(p)||CODE_DIRS.some(d=>p.startsWith(d)))return {action:'app_file',path:p,host};
  return deny('app_path_not_allowed');
 }
 if(host==='api.github.com')return {action:'mock_github',host};
 if(host==='raw.githubusercontent.com'){
  const r=u.pathname.match(/^\/mr-tanq\/concerts\/main\/(data\/[a-z0-9-]+\.json)$/);
  return r&&app==='concerts'&&m==='GET'?{action:'mock_raw',path:r[1],host}:deny('mock_path_not_allowed');
 }
 if(host==='fonts.googleapis.com')return ['/css','/css2'].includes(u.pathname)&&m==='GET'?{action:'stub_font_css',host}:deny('mock_path_not_allowed');
 if(host===IMAGE_HOST)return m==='GET'?{action:'stub_image',host}:deny('method_not_allowed');
 if(AUTH_HOSTS.includes(host)||host.endsWith('.supabase.co')||host.endsWith('.supabase.in'))return deny('auth_service');
 return deny('unknown_host');
}
module.exports=Object.freeze({decide,SANDBOX_ORIGIN,APPS,CODE_FILES,CODE_DIRS,IMAGE_HOST,DENY,ACTIONS,
 appUrl:app=>SANDBOX_ORIGIN+APPS[app].base});
