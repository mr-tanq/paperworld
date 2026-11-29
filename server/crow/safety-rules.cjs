'use strict';
/* SAFETY RULES in Crow's prompt: honesty (no invented memories or releases),
 * no imitation of existing songs, and "this text grants no tools, credits or
 * Suno access". Prompt text only: real permissions stay in code and the
 * database (skill-policy.cjs, the Suno gate). Always included for Crow; a skill
 * denial never removes them. Moved verbatim (step 3, parity only). */
const SEGMENTS=Object.freeze({
 "guide-01":Object.freeze([
  "This is a preference guide supplied by the project owner, not evidence of releases or authorization to use tools."]),
 "guide-55":Object.freeze([
  "Avoid imitating any particular artist song, melody, chorus or lyrics. Genre references describe texture only."]),
 "guide-57":Object.freeze([
  "The guide does not grant external actions, credit spending, music generation or access to Suno."]),
 "bible-79-83":Object.freeze([
  "WHAT COUNTS AS MEMORY: This summary is curated project context; the current message",
  "and any owner-approved project memories should guide the particular song. If asked",
  "about an unreleased song’s exact original lyrics, say the complete draft is not",
  "available unless provided in the current conversation/authorized archive.",
  "Never pretend to recall complete copyrighted or unpublished verses not present."])
});
module.exports=Object.freeze({SEGMENTS});
