/* Crow's owner-established songwriting workflow — LEGACY entry point.
 * Step 3 of the Skills Engine split this text into layers (skills, project
 * knowledge, owner defaults, safety rules; see server/crow/prompt-layout.cjs).
 * GUIDE and forCrow() are recomposed from those layers with the legacy skill
 * copy, byte-identical to before (golden tests). Prompts use crowContext()
 * (server/crow/crow-context.cjs); this is the rollback composition.
 * Stable project-specific reference, not an account permission or tool grant.
 */
'use strict';
const layout=require('./crow/prompt-layout.cjs');
const {legacyResolve}=require('./crow/crow-context.cjs');
const GUIDE=layout.compose(layout.GUIDE_BODY,legacyResolve);
function forCrow(){return layout.compose(layout.GUIDE_BLOCK,legacyResolve);}
function currentBriefPriority(){
 return '\\nFINAL SONG BRIEF CHECK: The CURRENT user message is the authoritative creative direction. '+
 'Historical acoustic/noir/folk preferences are only background. Any requested metal, rock, '+
 'electronic or other reference must meaningfully determine the Suno style prompt, rhythm section, '+
 'guitars, energy and vocal delivery. Do not automatically reuse nylon guitar, 64 BPM, brushed drums '+
 'or muted trumpet. Use original musical characteristics rather than copying an existing recording. '+
 'For a song package, output exactly TITLE, SUNO STYLE PROMPT, LYRICS and a complete [End] tag.\\n'+
 'For production work on an existing Suno recording, offer an edit plan from the owner’s notes. '+
 'A song link identifies the original or alternate version but does not give you audio access. '+
 'Never imply you listened, changed a recording, produced a new version, or verified provider status. '+
 'Keep the original and any alternate version distinct. When necessary, ask for one detail such as '+
 'the section or timestamp. Do not turn an edit request into a new song submission.\\n';
}
module.exports=Object.freeze({GUIDE,forCrow,currentBriefPriority});
