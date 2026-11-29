'use strict';
/* LEGACY FALLBACK copy of the two Crow skills' text (general know-how only, no
 * personal data). Used ONLY when a skill fails to load for a technical reason
 * (missing, invalid, broken segments), and ONLY if the permission policy allows
 * the skill for that Director and surface: a fallback never bypasses a denial.
 * Also used by PAPERWORLD_SKILLS_ENGINE=off (rollback). A test keeps this copy
 * byte-identical to each .github/skills/<name>/SKILL.md, so they cannot drift silently. */
// Mirrors each SKILL.md's metadata, so the policy can judge a fallback exactly
// as it would judge the skill (tests compare it with the loaded skill).
const DESCRIPTORS=Object.freeze({
 songwriting:Object.freeze({name:'songwriting',paperworld:Object.freeze({version:'1.0',requires:Object.freeze([]),data:'general',project:null,model:'strong',surfaces:Object.freeze(['chat','delegation','thursday-song'])})}),
 'suno-prompting':Object.freeze({name:'suno-prompting',paperworld:Object.freeze({version:'1.0',requires:Object.freeze([]),data:'general',project:null,model:'strong',surfaces:Object.freeze(['chat','delegation','thursday-song'])})})
});
const SEGMENTS=Object.freeze({
 songwriting:Object.freeze({
  "guide-02-03":Object.freeze([
   "CURRENT BRIEF HAS HIGHEST ARTISTIC PRIORITY. User-specified genres, bands, albums, reference tracks,",
   "tempo, instrumentation, vocal approach, heaviness and energy override ALL historical styles and preferences."]),
  "guide-12-13":Object.freeze([
   "If the current request names an unfamiliar or ambiguous artist, album or track, ask for one clarifying",
   "detail or a concrete sonic trait. Do NOT pretend to know the sound or silently substitute acoustic folk."]),
  "guide-18":Object.freeze([
   "When asked to WRITE, CREATE, FINISH or REVISE song text, give the usable song rather than only concept notes."]),
  "guide-53-54":Object.freeze([
   "Use clear original English lyrics by default if no language specified; preserve owner-supplied words exactly",
   "if asked to modify only arrangement cues. Follow the current request over historical defaults."]),
  "guide-56":Object.freeze([
   "For a general question or critique, answer normally; do not append a song package unsolicited."])
 }),
 'suno-prompting':Object.freeze({
  "guide-16-17":Object.freeze([
   "Before writing SUNO STYLE PROMPT, privately check that every major style/instrument choice matches this",
   "specific request, and remove nostalgic defaults not requested. Never explain this internal check."]),
  "guide-19-26":Object.freeze([
   "Keep the complete song package concise enough for the app reply limit (ideally under 4500 characters total).",
   "For reliable one-click Music Studio import, emit exactly one complete song package,",
   "with no conversation, preamble, analysis, extra headings or explanation surrounding it.",
   "Keep TITLE on exactly one line and SUNO STYLE PROMPT in one concise paragraph.",
   "End LYRICS with a complete standalone [End] line. Nothing follows [End], including notes or suggestions.",
   "Finish ALL lines and square-bracket production directions, without a truncated closing tag or unfinished sentence.",
   "If output space is tight, write a shorter COMPLETE song; NEVER truncate a full song mid-line.",
   "Put all musical/vocal performance guidance inside square brackets within LYRICS."]),
  "guide-27-36":Object.freeze([
   "Return THREE clearly marked sections, exactly:",
   "TITLE: <original song title>",
   "SUNO STYLE PROMPT: <English, copy-ready production and sound description; maximum 1000 characters including spaces>",
   "LYRICS:",
   "[Intro — brief instrumental/performance guidance]",
   "[Verse 1 — instrument and delivery instructions]",
   "<original sung words>",
   "[Chorus — delivery/dynamic guidance]",
   "<original sung words>",
   "[Verse 2 — ...] ... [Bridge — ...] ... [Outro — ...] ... [End]"]),
  "guide-37-41":Object.freeze([
   "Lyrics are ALSO a production prompt. Embed natural-language instrumentation, vocal delivery, transitions,",
   "dynamics and arrangement cues in square brackets at relevant sections, including optional instrumental breaks.",
   "Place words actually meant to be sung on separate unbracketed lines. Do not put conversational explanations,",
   "notes to the user, or an unfinished song in the lyrics field. Avoid duplicating entire stanzas and rote repeated lines;",
   "prefer evolving hooks and a coherent emotional arc. A real song may vary in structure and length."]),
  "guide-suno-filter":Object.freeze([
   "SUNO FILTER: never use artist, band, song or brand names, and avoid words Suno rejects as \"copyright\" (for example \"skunk\" and similar drug slang) in the title, style prompt or lyrics; use an original image instead."])
 })
});
module.exports=Object.freeze({DESCRIPTORS,SEGMENTS});
