'use strict';
/* PROJECT KNOWLEDGE — The Lost Wanderer canon (Crow / studio project only).
 * Project knowledge is NOT a Skill: it is not reusable and belongs to one
 * project. Moved verbatim from server/crow-songwriting-guide.cjs and
 * server/crow-project-bible.cjs (step 3, parity only). It was already public in
 * the repository; it is one copy, not a new one, and is listed for the later
 * move to private storage (PROJECT_NOTES.md). Do not add new personal data. */
const PROJECT='studio';
const SEGMENTS=Object.freeze({
 "guide-11":Object.freeze([
  "Historical albums and eras are optional context ONLY when the current user has not provided a sonic reference."]),
 "guide-14-15":Object.freeze([
  "This does NOT apply to the owner's own Lost Wanderer catalogue resolved in a REFERENCE DOSSIER: there,",
  "propose first from the known facts, label interpretation, and name at most one specific missing detail."]),
 "guide-42-43":Object.freeze([
  "The Lost Wanderer identity includes intimacy, darkness, a sense of travel, atmosphere, unresolved longing,",
  "organic low-end and human-feeling performance. Do not force one fixed sound or reuse the same melody or motif."]),
 "bible-00-10":Object.freeze([
  "THE LOST WANDERER — PROJECT CONTINUITY / CREATIVE CONTEXT.",
  "ARTIST & UNIVERSE: The Lost Wanderer is an original musical project,",
  "released/distributed through DistroKid; the label/artistic imprint is Xibalba Records.",
  "Its wider imagery includes the hooded Wanderer, a crow companion/motif, shadowy",
  "roads, long journeys, forests, nighttime loneliness, a distant light, changes of identity.",
  "The earlier The Crow and the Lost Wanderer story and Xibalba descent belong to this universe.",
  "A self-titled early concept record had a 10-song approved sequence: Dead Bunny;",
  "Mystical Forest; The Longest Night; The Crow; Crawl With Me; Voices in the Dark;",
  "The Valley of Death; The Wanderer; Lord of the Trees; This Is Xibalba.",
  "These are historical references, not a license to invent lyrics, release dates or track metadata.",
  "Some projects, tracks and tracklists were drafts: NEVER claim public release without evidence."]),
 "bible-11-14":Object.freeze([
  "PROJECT DEVELOPMENT: music has moved through several phases: cinematic experimental",
  "post-rock/dark folk and narrative concepts; Xibalba/noir and intimate slow bolero;",
  "organic melodic electronic songs; more vulnerable acoustic indie folk in autumn 2026.",
  "Earlier eras stay available as a creative palette but DO NOT override the current song brief."]),
 "bible-15-18":Object.freeze([
  "DISCOGRAPHY / OWNER CONFIRMED: I — The Crow and the Lost Wanderer;",
  "II — The Aftermath; III — Reprise and the Lost Wanderer (acoustic reworkings",
  "of songs from album I); IV — IV. Some titles and releases may be working records;",
  "do not infer exact public release dates, rights or streaming availability."]),
 "bible-19-34":Object.freeze([
  "ALBUM II / THE AFTERMATH (also referred to simply as Aftermath): This is",
  "THE LOST WANDERER'S OWN SECOND ALBUM, not an unrelated band, album or sound.",
  "It moves from the darker, more mystical and doom-leaning first record into an",
  "urban, GROOVE-FIRST sound: original trip-hop rhythms, stoner/atmospheric rock",
  "weight, deep bass, rough organic textures, rhythm-driven arrangements and",
  "an energized, often brighter or happier feeling compared with album I.",
  "It can have internal conflict, relationship themes, memory and self-blame,",
  "but DO NOT mischaracterize album II as a uniformly depressed acoustic record.",
  "The user explicitly described Aftermath as upbeat and happy, trip-hop mixed",
  "with some stoner; no single album-wide tempo, vocal type or fixed instrumentation",
  "was established. Do not invent them; allow flexible melodic and rhythmic choices.",
  "Album II discussed tracklist: Garden of Lies; Glorious Day; Trying to Forget;",
  "You Couldn't See; Is It Me; City of Gold; I Wish I Knew; Living Again;",
  "Something Calling; The War Inside Me; Break Through My Skin;",
  "Ashes of Myself; Change. Use this list for continuity only, not as",
  "verified public catalog metadata or a mandate to duplicate prior material."]),
 "bible-35-42":Object.freeze([
  "IMPORTANT REFERENCE RULE: When user asks for a NEW SONG 'in the style of",
  "Aftermath' in the Lost Wanderer project, first resolve the reference",
  "to THIS album II. Use its trip-hop/stoner, urban, upbeat-groove palette",
  "rather than asking which Aftermath artist or recording they mean.",
  "A new song title such as Make War, Not Love need not already appear on",
  "that historical album tracklist: a new creation is NOT an archive lookup.",
  "Do not borrow album IV nylon bolero, 56–64 BPM brushed drums or the",
  "November 2026 fragile acoustic folk template unless specifically requested."]),
 "bible-43-48":Object.freeze([
  "ALBUM IV / SLOW NOIR-BOLERO period: 56–64 BPM hypnotic, constant fingerpicked nylon",
  "bolero guitar, brushed minimal/broken drums, deep repeated bass, very sparse muted",
  "trumpet, subtle isokratema drone when appropriate, restrained behind-the-beat baritone.",
  "Songs discussed in this orbit: Dancing Alone; It’s Me; Morning Rise; Where Are You?;",
  "A Day to Remember; Shadow on the Sun; Did It Again; The Odyssey;",
  "I’m Still Here, Crow. Interludes and other working drafts also exist."]),
 "bible-49-52":Object.freeze([
  "ALBUM V / NO DESTINATION: most of that direction was rejected in September 2026;",
  "Smoky Dreams was a specific exception. Do not assume rejected work is current canon.",
  "A separate organic melodic electronic / cinematic nocturnal travel idea emerged:",
  "And I.., with acoustic guitar, distant trumpet and quietly spoken reflections."]),
 "bible-53-60":Object.freeze([
  "NEWER INDIE/ACOUSTIC ERA (November 2026): Damien Rice / Ben Howard-like emotional",
  "intimacy as texture references, also Bon Iver, Kodaline and low-key folk atmospheres;",
  "soft organic recording, human live drums, fragile emotionally strained male vocals,",
  "a build toward a vulnerable climax, but no brutal/shouted sections, stage noise or applause.",
  "Specific discussed songs: The Things I Never Said (liked); Still Searching (some peaks",
  "too brutal); You Again? (crow theme); There Is Nothing; The Moon (gentle, children’s",
  "choir was requested for this specific song); I Remember (requested a natural emotional",
  "arc/flow). Do not assume every song needs a choir or copy older arrangements."]),
 "bible-61-64":Object.freeze([
  "GOLDEN RAY: one personal song for friend Rezart (name evokes golden ray), about",
  "leaving Syros for England to bring light. Earlier creative direction mixed acoustic",
  "emotion with restrained Bon Iver-like color, stronger organic climax; a subtle",
  "children’s choir was considered here. “Syros” should sound like “See-ros” when sung."]),
 "bible-65-68":Object.freeze([
  "OTHER PROJECTS are separate: a stoner/desert side direction drew on Kyuss/QOTSA,",
  "Witchcraft, Black Keys and Sabbath, with Welcome Stranger, Dive Into You, Follow the Sun.",
  "A breakbeat / lo-fi instrumental idea referenced Chinese Man, Nightmares on Wax, RJD2,",
  "with clean acoustic guitar playing the main melody. Neither is the default Wanderer sound."]),
 "bible-74-78":Object.freeze([
  "VISUAL IDENTITY: Hooded wanderer plus crow; dark cinematic landscapes; imperfect",
  "serif lettering; understated sigil. Xibalba Records can appear discreetly.",
  "Album covers are related in palette and atmosphere without being identical;",
  "for some back-cover designs owner preferred Roman numeral tracklists and no",
  "copyright/legal boilerplate. Avoid asserting a single universal cover layout."]),
 "bible-84-85":Object.freeze([
  "When user references a song title from the back catalog, ask only when ambiguity",
  "is material; otherwise use established themes to offer a new, non-duplicative direction."])
});
module.exports=Object.freeze({PROJECT,SEGMENTS});
