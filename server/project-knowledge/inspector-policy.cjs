'use strict';
/* Luna 2.0, L3 — the Production Inspector's network policy (pure; no AI, no I/O).
 * Every request the inspected page makes is decided HERE, before anything is
 * sent: the browser context routes all traffic through decide(), and only an
 * allowed request is ever passed on. Default: DENY.
 * A request is allowed only when ALL of these match one rule:
 *   - scheme https, exact host (no wildcards), a path prefix, the method (GET
 *     or HEAD only) and the kind of resource;
 *   - for the app itself: inside the target's base path on its GitHub Pages host.
 * Explicitly denied (and reported by category): auth and write endpoints
 * (GitHub API, Spotify accounts/API, Supabase), any other method, WebSockets,
 * service workers, unknown hosts, paths outside the base, and redirects to
 * anything not allowed (each redirect hop is decided again).
 * GET is not assumed to be read-only: only listed static content is allowed. */
const TARGETS=Object.freeze({
 concerts:Object.freeze({repository:'mr-tanq/concerts',origin:'https://mr-tanq.github.io',base:'/concerts/'}),
 friends:Object.freeze({repository:'mr-tanq/listening-mirror-friends',origin:'https://mr-tanq.github.io',base:'/listening-mirror-friends/'})
});
// Static, read-only third-party content the pages show (exact hosts; GET/HEAD only).
const SHARED=Object.freeze([
 {host:'fonts.googleapis.com',paths:['/css','/css2'],types:['stylesheet']},
 {host:'fonts.gstatic.com',paths:['/s/'],types:['font']},
 // Artist and event images (image requests only; never scripts or data).
 {host:'cdn-images.dzcdn.net',paths:['/images/'],types:['image']},
 {host:'e-cdns-images.dzcdn.net',paths:['/images/'],types:['image']},
 {host:'upload.wikimedia.org',paths:['/wikipedia/'],types:['image']},
 {host:'coverartarchive.org',paths:['/release/','/release-group/'],types:['image']},
 {host:'i.scdn.co',paths:['/image/'],types:['image']},
 {host:'r2.theaudiodb.com',paths:['/images/'],types:['image']},
 {host:'www.theaudiodb.com',paths:['/images/'],types:['image']}
]);
// What the app itself may load from its own base path.
const APP_TYPES=Object.freeze(['document','script','stylesheet','image','font','fetch','xhr','manifest','media','other']);
// Hosts that authenticate or write: always denied and reported as such.
const AUTH=Object.freeze(['api.github.com','github.com','accounts.spotify.com','api.spotify.com','open.spotify.com','lsnhmthhtjinyidnojiq.supabase.co']);
const AUTH_SUFFIX=Object.freeze(['.supabase.co','.supabase.in']);
const DENY_REASONS=Object.freeze(['bad_url','scheme_not_allowed','method_not_allowed','auth_endpoint','websocket','service_worker','host_not_allowed',
 'path_not_allowed','type_not_allowed','redirect_not_allowed']);
function decide({method,url,resourceType,target,isRedirect=false}){
 const t=TARGETS[target];if(!t)return {allow:false,reason:'host_not_allowed'};
 let u;try{u=new URL(url)}catch(_){return {allow:false,reason:'bad_url'}}
 const deny=r=>({allow:false,reason:isRedirect?'redirect_not_allowed':r,category:r});
 if(u.protocol==='ws:'||u.protocol==='wss:')return deny('websocket');
 if(u.protocol!=='https:')return deny('scheme_not_allowed');
 if(u.username||u.password||u.port)return deny('host_not_allowed');
 const host=u.hostname.toLowerCase();
 if(AUTH.includes(host)||AUTH_SUFFIX.some(s=>host.endsWith(s)))return deny('auth_endpoint');
 if(!['GET','HEAD'].includes(String(method).toUpperCase()))return deny('method_not_allowed');
 if(resourceType==='serviceworker'||resourceType==='sharedworker')return deny('service_worker');
 if(u.origin===t.origin){
  // GitHub Pages serves the base path without the trailing slash as a redirect to it.
  if(!(u.pathname.startsWith(t.base)||u.pathname===t.base.slice(0,-1)))return deny('path_not_allowed');
  if(!APP_TYPES.includes(resourceType))return deny('type_not_allowed');
  return {allow:true,rule:'app'};
 }
 const rule=SHARED.find(r=>r.host===host);
 if(!rule)return deny('host_not_allowed');
 if(!rule.paths.some(p=>u.pathname.startsWith(p)))return deny('path_not_allowed');
 if(!rule.types.includes(resourceType))return deny('type_not_allowed');
 return {allow:true,rule:host};
}
module.exports=Object.freeze({decide,TARGETS,SHARED,AUTH,DENY_REASONS,APP_TYPES});
