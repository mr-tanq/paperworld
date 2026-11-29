'use strict';
/* Restricted, fail-closed YAML frontmatter parser for SKILL.md (Agent Skills
 * standard: https://agentskills.io/specification).
 *
 * Accepted shape, nothing else:
 *   ---
 *   name: plain-or-"quoted"-or-'quoted' scalar
 *   description: ...
 *   license: ...            (optional)
 *   compatibility: ...      (optional)
 *   allowed-tools: ...      (optional, experimental; recorded, never honoured)
 *   metadata:               (optional; one level of string -> string)
 *     key: value
 *   ---
 * Rejected: duplicate keys (top level or in metadata), unknown top-level keys,
 * tabs, anchors/aliases/tags (& * !), flow collections ({ [), block scalars
 * (| >), multi-line plain scalars, comments, sequences, nesting deeper than
 * metadata, control characters, a BOM. No dependency: no YAML library means no
 * library-specific feature (type coercion, merge keys, custom tags) to exploit. */
const TOP=new Set(['name','description','license','compatibility','metadata','allowed-tools']);
const KEY=/^[a-z][a-z0-9-]{0,63}$/;
const MAX_FRONTMATTER=8192;
function fail(code,line){const e=new Error(code);e.code=code;if(line)e.line=line;throw e}
function scalar(raw,line){
 const v=raw.trim();
 if(!v)fail('empty_value',line);
 if(/^["']/.test(v)){
  const q=v[0];
  if(v.length<2||v[v.length-1]!==q)fail('unterminated_quote',line);
  const inner=v.slice(1,-1);
  if(q==="'"){
   // YAML single quotes: '' is an escaped quote; a lone ' inside is an error.
   if(/'(?!')/.test(inner.replace(/''/g,'')))fail('bad_single_quote',line);
   return inner.replace(/''/g,"'");
  }
  // Double quotes: only \" and \\ escapes are allowed (no \n, \u, ...).
  if(/\\(?!["\\])/.test(inner))fail('unsupported_escape',line);
  if(/(^|[^\\])"/.test(inner.replace(/\\\\/g,'')))fail('bad_double_quote',line);
  return inner.replace(/\\(["\\])/g,'$1');
 }
 if(/^[&*!{[\]|>%@`#]/.test(v)||/^-(\s|$)/.test(v))fail('unsupported_syntax',line);
 if(/\s#/.test(v))fail('unsupported_comment',line);
 if(/:\s/.test(v)||/:$/.test(v))fail('ambiguous_colon',line);
 return v;
}
function parseFrontmatter(text){
 if(typeof text!=='string')fail('not_text');
 if(text.charCodeAt(0)===0xfeff)fail('bom_not_allowed');
 const lines=text.split('\n');
 if(lines[0].replace(/\r$/,'')!=='---')fail('frontmatter_missing');
 let end=-1;
 for(let i=1;i<lines.length;i++)if(lines[i].replace(/\r$/,'')==='---'){end=i;break}
 if(end<0)fail('frontmatter_unterminated');
 const block=lines.slice(1,end);
 if(block.join('\n').length>MAX_FRONTMATTER)fail('frontmatter_too_large');
 const out={},metadata={};let inMeta=false;
 block.forEach((rawLine,idx)=>{
  const line=idx+2,l=rawLine.replace(/\r$/,'');
  if(/[\u0000-\u0008\u000b-\u001f\u007f]/.test(l)||l.includes('\t'))fail('control_or_tab',line);
  if(!l.trim())fail('blank_line_in_frontmatter',line);
  if(/^\s*#/.test(l))fail('unsupported_comment',line);
  const nested=/^ {2}(\S.*)$/.exec(l);
  if(nested){
   if(!inMeta)fail('unexpected_indent',line);
   const m=/^([a-z][a-z0-9-]{0,63}):(?: (.*))?$/.exec(nested[1]);
   if(!m||m[2]===undefined)fail('bad_metadata_entry',line);
   if(Object.hasOwn(metadata,m[1]))fail('duplicate_key',line);
   metadata[m[1]]=scalar(m[2],line);return;
  }
  if(/^\s/.test(l))fail('unexpected_indent',line);
  const m=/^([a-z][a-z0-9-]*):(?: (.*))?$/.exec(l);
  if(!m||!KEY.test(m[1]))fail('bad_key',line);
  const key=m[1];
  if(!TOP.has(key))fail('unknown_key:'+key,line);
  if(Object.hasOwn(out,key))fail('duplicate_key',line);
  if(key==='metadata'){
   if(m[2]!==undefined&&m[2].trim())fail('metadata_must_be_a_map',line);
   out.metadata=metadata;inMeta=true;return;
  }
  inMeta=false;
  if(m[2]===undefined)fail('empty_value',line);
  out[key]=scalar(m[2],line);
 });
 if(out.metadata)Object.freeze(out.metadata);
 return {data:Object.freeze(out),body:lines.slice(end+1).join('\n')};
}
module.exports=Object.freeze({parseFrontmatter,TOP_KEYS:TOP});
