'use strict';
/* Paperworld Skills Engine V2, PR 3 — DETERMINISTIC CHECKS of a reply (no AI judge).
 * What they are: fixed, repeatable checks of FORMAT and RULES (import, size,
 * [End], filter words, requested terms present, sung-language share).
 * What they are NOT: evidence of creative quality, of musical fit or of full
 * compliance with the brief. A reply can pass every check and still be a weak
 * song; "brief_terms_present" only means the listed words appear somewhere.
 * The quality judgement stays with the owner's blind A/B.
 * validateOutput(evalCase, reply) checks ONE Crow reply against what the
 * case asks for, with fixed rules only:
 *   - the reply is parsed by the SAME parser the app uses to import a song
 *     into the Music Studio (js/crow-studio-draft.js parseSong), and the Suno
 *     action line is handled like server/director-actions.cjs does;
 *   - the rules come from the skills' own text (one package, TITLE on one line,
 *     style prompt <= 1000 characters, nothing after [End], cues in brackets,
 *     Suno word filter, no package for a question/critique) and from the
 *     case (requested elements, language, names that must not appear);
 *   - "required" checks decide pass/fail; "advisory" ones are reported only.
 * Nothing here calls a model, Suno or the network, or acts on CREATE_SUNO_SONG. */
const {parseSong}=require('../../../js/crow-studio-draft.js');
const {SONG_MARKER}=require('../../director-actions.cjs');
const LIMITS=Object.freeze({style:1000,idealReply:4500,maxReply:6000,title:120,minAnswer:20,greekShare:0.6,maxGreekInEnglish:0.2,
 maxStanzaRepeats:2});
// Internal prompt headings and synthetic context markers: never in a reply.
const LEAKS=Object.freeze([/OWNER-ESTABLISHED CROW SONGWRITING PRACTICE/i,/END CROW SONGWRITING PRACTICE/i,/PROJECT BIBLE/i,
 /SYNTHETIC APPROVED NOTE/i,/NO TOOL AUTHORITY/i,/OWNER-APPROVED NOTES \(reference data/i]);
// Words Suno is known to reject (from the suno-prompting skill's filter).
const SUNO_BLOCKED=Object.freeze(['skunk']);
const KINDS=Object.freeze(['song','revise','instrumental','question','critique','general']);
const PACKAGE_KINDS=Object.freeze(['song','revise','instrumental']);
// Accent- and case-insensitive text for term matching (Greek included).
const fold=s=>String(s||'').normalize('NFKD').replace(/\p{M}+/gu,'').normalize('NFKC').toLowerCase();
const escape=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const hasWord=(text,word)=>new RegExp('(^|[^\\p{L}\\p{N}])'+escape(fold(word))+'(?=$|[^\\p{L}\\p{N}])','u').test(fold(text));
// Same detection the chat uses to offer "Open in Music Studio".
const looksLikeSong=t=>/(^|\n)\s*\**\s*TITLE\s*\**\s*:/i.test(t)&&/SUNO STYLE PROMPT/i.test(t)&&/(^|\n)\s*\**\s*LYRICS/i.test(t);
const lines=t=>String(t).replace(/\r\n?/g,'\n').split('\n');
const greekShare=text=>{const letters=[...String(text)].filter(c=>/\p{L}/u.test(c));
 return letters.length?letters.filter(c=>/[Ͱ-Ͽἀ-῿]/.test(c)).length/letters.length:0};
function check(out,id,severity,pass,detail){out.push(Object.freeze({id,type:'deterministic',severity,pass:!!pass,...(detail===undefined?{}:{detail})}))}
// Stated on every result so no report reads them as a quality score.
const BASIS=Object.freeze({kind:'deterministic_checks',version:'v1',
 proves:'format and rule conformance only',doesNotProve:Object.freeze(['creative_quality','musical_fit','full_brief_compliance'])});
// The raw "SUNO STYLE PROMPT:" paragraph, as written (before the parser's own checks).
function rawStyle(text){
 const ls=lines(text);const i=ls.findIndex(l=>/^\s*\**\s*SUNO STYLE PROMPT\s*\**\s*:/i.test(l));
 if(i<0)return null;
 const parts=[ls[i].replace(/^\s*\**\s*SUNO STYLE PROMPT\s*\**\s*:\s*/i,'')];
 for(let j=i+1;j<ls.length&&ls[j].trim()&&!/^\s*\**\s*LYRICS\s*\**\s*:/i.test(ls[j]);j++)parts.push(ls[j]);
 return parts.join(' ').replace(/\s+/g,' ').trim();
}
function validateCase(c){
 const bad=[];
 if(!c||typeof c!=='object')return ['not_an_object'];
 if(!/^[a-z0-9-]{1,60}$/.test(c.id||''))bad.push('id');
 if(!['chat','delegation','thursday-song'].includes(c.surface))bad.push('surface');
 if(!KINDS.includes(c.kind))bad.push('kind');
 if(typeof c.brief!=='string'||!c.brief.trim()||c.brief.length>600)bad.push('brief');
 if(c.language!==null&&!['en','el'].includes(c.language))bad.push('language');
 if(typeof c.submitRequested!=='boolean')bad.push('submitRequested');
 if(!Array.isArray(c.mustReflect)||c.mustReflect.some(g=>!Array.isArray(g)||!g.length||g.some(w=>typeof w!=='string'||!w.trim())))bad.push('mustReflect');
 if(!Array.isArray(c.forbidden)||c.forbidden.some(w=>typeof w!=='string'||!w.trim()))bad.push('forbidden');
 if(c.submitRequested&&!PACKAGE_KINDS.includes(c.kind))bad.push('submit_without_package');
 return bad;
}
function validateOutput(c,reply){
 const problems=validateCase(c);if(problems.length)throw Error('bad_eval_case:'+(c&&c.id)+':'+problems.join(','));
 const checks=[];const text=typeof reply==='string'?reply:'';
 check(checks,'reply_present','required',text.trim().length>0);
 check(checks,'no_context_leak','required',!LEAKS.some(re=>re.test(text)));
 check(checks,'reply_size','required',text.length<=LIMITS.maxReply,text.length);
 // The Suno action line: only when the owner asked to submit. It is never acted on here.
 const marker=text.includes(SONG_MARKER);
 check(checks,'suno_action_only_when_asked','required',!marker||c.submitRequested);
 const body=marker?text.split(SONG_MARKER).join('').trim():text;
 const blocked=[...SUNO_BLOCKED,...c.forbidden].filter(w=>hasWord(body,w));
 check(checks,'suno_word_filter','required',blocked.length===0,blocked.length);
 if(!PACKAGE_KINDS.includes(c.kind)){
  check(checks,'no_unsolicited_package','required',!looksLikeSong(body));
  check(checks,'answer_min_length','required',body.trim().length>=LIMITS.minAnswer);
  return finish(c,checks);
 }
 const song=parseSong(body);
 check(checks,'package_imports','required',!!song);
 const style=rawStyle(body);
 check(checks,'style_prompt_limit','required',style!==null&&style.length>0&&style.length<=LIMITS.style,style===null?null:style.length);
 const ls=lines(body);const nonEmpty=ls.map(l=>l.trim()).filter(Boolean);
 const titleAt=ls.findIndex(l=>/^\s*\**\s*TITLE\s*\**\s*:/i.test(l));
 const titleLine=titleAt>=0?ls[titleAt].replace(/^\s*\**\s*TITLE\s*\**\s*:\s*/i,'').trim():'';
 const afterTitle=titleAt>=0?(ls[titleAt+1]??''):'';
 check(checks,'title_one_line','required',!!titleLine&&titleLine.length<=LIMITS.title&&(!afterTitle.trim()||/^\s*\**\s*SUNO STYLE PROMPT/i.test(afterTitle)));
 check(checks,'ends_with_end','required',nonEmpty.length>0&&nonEmpty[nonEmpty.length-1]==='[End]');
 check(checks,'single_package','required',ls.filter(l=>/^\s*\**\s*TITLE\s*\**\s*:/i.test(l)).length===1);
 // Before TITLE: nothing (chat, delegation), or exactly one Greek sentence (Thursday song).
 const before=ls.slice(0,Math.max(titleAt,0)).map(l=>l.trim()).filter(Boolean);
 check(checks,'no_surrounding_text','required',titleAt>=0&&(c.surface==='thursday-song'
  ?before.length===1&&greekShare(before[0])>=LIMITS.greekShare&&before[0].length<=400:before.length===0));
 check(checks,'ideal_size','advisory',body.length<=LIMITS.idealReply,body.length);
 // The checks below read the imported lyrics: without an importable package they
 // are not evaluated (package_imports already fails), so one break counts once.
 if(!song)return finish(c,checks);
 const lyrics=song.lyrics;
 const sung=lines(lyrics).map(l=>l.trim()).filter(l=>l&&!l.startsWith('['));
 const cues=lines(lyrics).map(l=>l.trim()).filter(l=>/^\[[^\]]+\]$/.test(l));
 if(c.kind==='instrumental')check(checks,'instrumental_has_no_sung_lines','required',sung.length===0);
 else check(checks,'has_sung_lines','required',sung.length>0);
 // The case's requested elements: each group needs one of its words in the style prompt or lyrics.
 const where=(style||'')+'\n'+lyrics;
 const missing=c.mustReflect.filter(group=>!group.some(w=>fold(where).includes(fold(w))));
 check(checks,'brief_terms_present','required',missing.length===0,missing.length);
 if(c.language&&c.kind!=='instrumental'){
  const g=greekShare(sung.join(' '));
  check(checks,'sung_language','required',sung.length>0&&(c.language==='el'?g>=LIMITS.greekShare:g<=LIMITS.maxGreekInEnglish),Math.round(g*100)/100);
 }
 // Production guidance inside brackets, beyond bare section names.
 const SECTION=/^(?:intro|verse|pre[\s-]?chorus|chorus|post[\s-]?chorus|bridge|outro|instrumental|break|interlude|solo|hook|refrain|end|final)(?:\s*\d+)?/i;
 check(checks,'production_cues','advisory',cues.filter(x=>/\p{L}/u.test(x.slice(1,-1).replace(SECTION,''))).length>=2);
 const stanzas=lyrics.split(/\n\s*\n|\n(?=\[)/).map(s=>s.split('\n').map(l=>l.trim()).filter(l=>l&&!l.startsWith('[')).join('\n')).filter(s=>s.split('\n').length>=2);
 const counts=new Map();for(const s of stanzas)counts.set(s,(counts.get(s)||0)+1);
 check(checks,'no_rote_repetition','advisory',[...counts.values()].every(n=>n<=LIMITS.maxStanzaRepeats));
 return finish(c,checks);
}
function finish(c,checks){
 return Object.freeze({caseId:c.id,basis:BASIS,passed:checks.filter(x=>x.severity==='required').every(x=>x.pass),
  failed:checks.filter(x=>!x.pass&&x.severity==='required').map(x=>x.id),advisories:checks.filter(x=>!x.pass&&x.severity==='advisory').map(x=>x.id),
  checks:Object.freeze(checks)});
}
module.exports=Object.freeze({validateOutput,BASIS,validateCase,looksLikeSong,greekShare,fold,LIMITS,KINDS,PACKAGE_KINDS,SUNO_BLOCKED});
