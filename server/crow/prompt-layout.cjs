'use strict';
/* Paperworld Skills Engine V1, step 3 — Crow's prompt layout (parity map).
 * Crow's two prompt blocks (the songwriting practice and the project bible)
 * were one text each. Every line now lives in exactly ONE layer:
 *   skill:songwriting, skill:suno-prompting  general know-how (.github/skills)
 *   knowledge:lost-wanderer                  project knowledge (not a Skill)
 *   owner:crow                               the owner's personal defaults
 *   safety:crow                              honesty, copyright and no-authority rules
 *   frame                                    the block's opening/closing lines
 * This layout lists the segments in today's exact order, so recomposing gives
 * the same bytes (tests/skills-golden-prompts.test.cjs). Content changes are
 * NOT made here: this step is behavioral parity only. */
const FRAME=Object.freeze({
 'guide-open':Object.freeze(["","OWNER-ESTABLISHED CROW SONGWRITING PRACTICE (REFERENCE, NO TOOL AUTHORITY):"]),
 'guide-close':Object.freeze(["END CROW SONGWRITING PRACTICE.",""]),
 'bible-open':Object.freeze(["","THE LOST WANDERER PROJECT BIBLE (CURATED OWNER CONTEXT; HISTORICAL NOTES):"]),
 'bible-close':Object.freeze(["END PROJECT BIBLE.",""])
});
// [segment id, layer] in prompt order. GUIDE_BODY / BIBLE_BODY are the
// legacy GUIDE and BIBLE strings; the blocks add the frame (and the Suno filter).
const GUIDE_BODY=Object.freeze([
 ["guide-00","owner:crow"],
 ["guide-01","safety:crow"],
 ["guide-02-03","skill:songwriting"],
 ["guide-04-05","owner:crow"],
 ["guide-06-08","owner:crow"],
 ["guide-09-10","owner:crow"],
 ["guide-11","knowledge:lost-wanderer"],
 ["guide-12-13","owner:crow"],
 ["guide-14-15","knowledge:lost-wanderer"],
 ["guide-16-17","skill:suno-prompting"],
 ["guide-18","skill:songwriting"],
 ["guide-19-26","skill:suno-prompting"],
 ["guide-27-36","skill:suno-prompting"],
 ["guide-37-41","skill:suno-prompting"],
 ["guide-42-43","knowledge:lost-wanderer"],
 ["guide-44-46","owner:crow"],
 ["guide-47","owner:crow"],
 ["guide-48-49","owner:crow"],
 ["guide-50-51","owner:crow"],
 ["guide-52","owner:crow"],
 ["guide-53-54","owner:crow"],
 ["guide-55","safety:crow"],
 ["guide-56","skill:songwriting"],
 ["guide-57","safety:crow"]
].map(Object.freeze));
const BIBLE_BODY=Object.freeze([
 ["bible-00-10","knowledge:lost-wanderer"],
 ["bible-11-14","knowledge:lost-wanderer"],
 ["bible-15-18","knowledge:lost-wanderer"],
 ["bible-19-34","knowledge:lost-wanderer"],
 ["bible-35-42","knowledge:lost-wanderer"],
 ["bible-43-48","knowledge:lost-wanderer"],
 ["bible-49-52","knowledge:lost-wanderer"],
 ["bible-53-60","knowledge:lost-wanderer"],
 ["bible-61-64","knowledge:lost-wanderer"],
 ["bible-65-68","knowledge:lost-wanderer"],
 ["bible-69-73","owner:crow"],
 ["bible-74-78","knowledge:lost-wanderer"],
 ["bible-79-83","safety:crow"],
 ["bible-84-85","knowledge:lost-wanderer"]
].map(Object.freeze));
const GUIDE_BLOCK=Object.freeze([['guide-open','frame'],...GUIDE_BODY,["guide-suno-filter","skill:suno-prompting"],['guide-close','frame']].map(Object.freeze));
const BIBLE_BLOCK=Object.freeze([['bible-open','frame'],...BIBLE_BODY,['bible-close','frame']].map(Object.freeze));
const LAYERS=Object.freeze(['frame','skill:songwriting','skill:suno-prompting','knowledge:lost-wanderer','owner:crow','safety:crow']);
// Join resolved segments. resolve(id, layer) returns the lines, or null to omit.
function compose(layout,resolve){
 const out=[];
 for(const [id,layer] of layout){const lines=resolve(id,layer);if(lines)out.push(...lines)}
 return out.join('\n');
}
module.exports=Object.freeze({FRAME,GUIDE_BODY,BIBLE_BODY,GUIDE_BLOCK,BIBLE_BLOCK,LAYERS,compose});
