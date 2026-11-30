#!/usr/bin/env node
'use strict';
/* Skills Engine V2 PR 5 — draft a Developer-authored skill proposal (offline; CLOSED by default).
 *   PAPERWORLD_SKILL_PROPOSALS=on node scripts/skill-proposal.cjs <spec.json>
 * spec.json (LOCAL, never committed): {directorId, skill, candidateRoot,
 *   analysis (one analysis from the Skill Evolution view), proposals (the
 *   owner's existing ones), weakness:{reason,hypothesis},
 *   expected:{targetShareAtMost,text}, risks:[{risk,mitigation}],
 *   replies?:{old:"file.json",new:"file.json"} (synthetic-case replies only)}
 * It prints the PRIVATE document (owner only), the PUBLIC DRAFT (needs a human
 * review before publishing) and the v4 row shape. It writes nothing,
 * opens no PR, calls no model or Suno and changes no skill. Without
 * PAPERWORLD_SKILL_PROPOSALS=on it refuses: the mechanism stays closed until
 * Phase 0 is complete and the owner approves its activation. */
const fs=require('node:fs');
const {buildProposal,isEnabled}=require('../server/skills/proposals/proposal-engine.cjs');
if(!isEnabled(process.env)){console.error('proposals_disabled: the proposal engine is closed (needs Phase 0 and the owner\'s activation approval)');process.exit(2)}
try{
 const file=process.argv[2];if(!file)throw Error('usage: skill-proposal.cjs <spec.json>');
 const spec=JSON.parse(fs.readFileSync(file,'utf8'));
 const read=f=>JSON.parse(fs.readFileSync(f,'utf8'));
 const replies=spec.replies?{old:read(spec.replies.old),new:read(spec.replies.new)}:null;
 const r=buildProposal({env:process.env,enabled:true,directorId:spec.directorId,skill:spec.skill,candidateRoot:spec.candidateRoot,analysis:spec.analysis,
  proposals:spec.proposals||[],weakness:spec.weakness,expected:spec.expected,risks:spec.risks||[],replies});
 if(!r.ok){console.error('refused: '+r.problems.join(', '));process.exit(1)}
 process.stdout.write('<!-- private: owner only, never published -->\n'+r.privateDocument+'\n\n<!-- public draft: human review required before publishing -->\n'+
  r.publicDraft+'\n\n<!-- row (not storable: unverified offline) -->\n'+JSON.stringify(r.row,null,1)+'\n');
}catch(e){console.error(e.message);process.exit(1)}
