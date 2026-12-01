#!/usr/bin/env node
'use strict';
/* Skills Engine V2 PR 8 — check a Git revert PR (offline; no AI, no network).
 *   node scripts/skill-rollback-check.cjs <skill> <version> <content-sha256> [skills-folder]
 * After an APPROVED rollback a person opens a Git revert PR of the change that
 * applied the skill. This proves that the working tree now has EXACTLY the
 * previous version: the same version and the same content sha256 that Crow's
 * prompt uses (the hash the database will observe once it runs). Exit 0 only
 * on an exact match. Nothing is changed, merged or deployed. */
const path=require('node:path');
const {loadCatalog}=require('../server/skills/skill-loader.cjs');
const {skillSegments,contentSha}=require('../server/crow/crow-context.cjs');
function check({skill,version,sha,root=path.join(__dirname,'..','.github','skills')}){
 const s=loadCatalog(root).skills.get(skill);
 if(!s)return {ok:false,problem:'skill_missing'};
 const segs=skillSegments(s);
 if(!segs)return {ok:false,problem:'segment_layout'};
 const now={version:s.version,contentSha256:contentSha(segs)};
 if(now.version!==version)return {ok:false,problem:'version_mismatch',now};
 if(now.contentSha256!==sha)return {ok:false,problem:'content_mismatch',now};
 return {ok:true,now};
}
if(require.main===module){
 const [skill,version,sha,root]=process.argv.slice(2);
 if(!skill||!/^\d+\.\d+(\.\d+)?$/.test(version||'')||!/^[0-9a-f]{64}$/.test(sha||'')){console.error('usage: skill-rollback-check.cjs <skill> <version> <sha256> [folder]');process.exit(2)}
 const r=check({skill,version,sha,...(root?{root}:{})});
 console.log(JSON.stringify(r));process.exit(r.ok?0:1);
}
module.exports={check};
