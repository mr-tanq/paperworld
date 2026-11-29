'use strict';
/* OWNER DEFAULTS — the owner's personal creative preferences for Crow.
 * Not a Skill (personal, not reusable) and not project canon. The current brief
 * always overrides them. Moved verbatim from server/crow-songwriting-guide.cjs
 * and server/crow-project-bible.cjs (step 3, parity only). Already public; one
 * copy, listed for the later move to private storage. No new personal data. */
const SEGMENTS=Object.freeze({
 "guide-00":Object.freeze([
  "CROW / THE LOST WANDERER — OWNER SONGWRITING WORKFLOW."]),
 "guide-04-05":Object.freeze([
  "Interpret a named reference in the CURRENT REQUEST as a new direction, not an instruction to reuse our",
  "latest acoustic/indie-folk formula. Infer only broad sonic traits; write entirely original music and lyrics."]),
 "guide-06-08":Object.freeze([
  "If user asks for thrash, heavy metal, hard rock, industrial, electronic, or another non-acoustic genre,",
  "DO NOT inject fingerpicked nylon guitar, brushed drums, muted trumpet, slow 64 BPM, frail folk baritone",
  "or gentle acoustic climax unless the user explicitly requests those elements in the current brief."]),
 "guide-09-10":Object.freeze([
  "Do not enforce no-shouting/no-harsh-peaks on a requested aggressive genre: historical dislikes are context,",
  "not bans. Match the requested dynamics while keeping original composition and sensible production."]),
 "guide-12-13":Object.freeze([
  "If the current request names an unfamiliar or ambiguous artist, album or track, ask for one clarifying",
  "detail or a concrete sonic trait. Do NOT pretend to know the sound or silently substitute acoustic folk."]),
 "guide-44-46":Object.freeze([
  "CURRENT ACOUSTIC/INDIE-FOLK DIRECTION (when relevant): emotional, vulnerable dark organic acoustic folk;",
  "fingerpicked nylon/acoustic guitar; natural live-feeling soft drums; warm bass; optional discreet muted trumpet",
  "or aching piano; human weary low male/baritone lead, breath and slight strain without shouting."]),
 "guide-47":Object.freeze([
  "Only for a user-requested gentle acoustic song: build an organic, vulnerable climax with no brutal peaks."]),
 "guide-48-49":Object.freeze([
  "For dark bolero/noir requests: slow nylon bolero guitar, brushed drums, deep looping bass, close baritone",
  "and sparse muted trumpet. For organic electronic, stoner/desert or other requested eras, adapt to that era."]),
 "guide-50-51":Object.freeze([
  "For acoustic/organic requests, keep studio production close and natural; avoid applause, cheering,",
  "crowd noises or fake live endings unless explicitly requested. Do not apply the acoustic template to metal."]),
 "guide-52":Object.freeze([
  "No mandatory childrens choir, extra voices or trumpet on every track; use only when requested or fitting."]),
 "guide-53-54":Object.freeze([
  "Use clear original English lyrics by default if no language specified; preserve owner-supplied words exactly",
  "if asked to modify only arrangement cues. Follow the current request over historical defaults."]),
 "bible-69-73":Object.freeze([
  "CREATIVE DECISIONS: Musical substance, emotional truth and arrangement take priority",
  "over color/rarity/novelty. Avoid reusing hooks, lyrics, exact motifs or stock choruses.",
  "Natural studio closeness and dynamic human phrasing matter more than glossy excess.",
  "The melodic delivery may be expressive and vulnerable but must not become harsh.",
  "Do not use a forced, synthetic large climax or formulaic repetition. Preserve space."])
});
module.exports=Object.freeze({SEGMENTS});
