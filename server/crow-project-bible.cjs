/* The Lost Wanderer — project context — LEGACY entry point.
 * Step 3 of the Skills Engine moved this text into project knowledge
 * (server/project-knowledge/lost-wanderer.cjs), owner defaults and safety
 * rules. BIBLE and forCrow() are recomposed, byte-identical to before.
 * Reference, not a database dump, unpublished lyric archive or permission to execute tools.
 */
'use strict';
const layout=require('./crow/prompt-layout.cjs');
const {legacyResolve}=require('./crow/crow-context.cjs');
const BIBLE=layout.compose(layout.BIBLE_BODY,legacyResolve);
function forCrow(){return layout.compose(layout.BIBLE_BLOCK,legacyResolve);}
module.exports=Object.freeze({BIBLE,forCrow});
