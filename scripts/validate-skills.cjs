#!/usr/bin/env node
'use strict';
/* Validates every skill under .github/skills (or the directory given) with the
 * same loader the server will use: spec, metadata, filesystem safety, size and
 * integrity. Then a SUPPLEMENTARY personal-data pattern scan (e-mail, phone,
 * IBAN, card-like numbers). The scan is a safety net, not a privacy guarantee:
 * skills must be written without personal data in the first place.
 * Prints skill names, codes and line numbers only, never file content. */
const fs=require('node:fs'),path=require('node:path');
const {loadCatalog}=require('../server/skills/skill-loader.cjs');
const PATTERNS=Object.freeze([
 ['email',/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
 ['phone',/(?:\+|00)\d{1,3}[\s-]?\d{2,4}[\s-]?\d{3,4}[\s-]?\d{3,4}/],
 ['iban',/\b[A-Z]{2}\d{2}(?:\s?[A-Z0-9]){11,30}\b/],
 ['card',/\b(?:\d[ -]?){13,19}\b/]
]);
function scanText(text){
 const hits=[];
 text.split('\n').forEach((line,i)=>{for(const [code,re] of PATTERNS)if(re.test(line))hits.push(code+'@'+(i+1))});
 return hits;
}
function validate(root){
 const catalog=loadCatalog(root),problems=[];
 for(const e of catalog.errors)problems.push(e.entry+': '+e.code);
 for(const s of catalog.skills.values()){
  // The WHOLE SKILL.md: frontmatter (name, description, license, compatibility,
  // metadata, allowed-tools) and body. The loader has already checked it is a
  // regular, non-symlinked UTF-8 file inside the root.
  const raw=fs.readFileSync(path.join(root,s.name,'SKILL.md'),'utf8');
  for(const h of scanText(raw))problems.push(s.name+': personal_pattern:'+h+' (SKILL.md)');
  for(const r of s.references)for(const h of scanText(r.text))problems.push(s.name+': personal_pattern:'+h+' ('+r.path+')');
 }
 return {count:catalog.skills.size,problems};
}
if(require.main===module){
 const root=path.resolve(process.argv[2]||path.join(__dirname,'..','.github','skills'));
 const {count,problems}=validate(root);
 if(problems.length){console.error(problems.join('\n'));process.exit(1)}
 console.log('skills OK:',count);
}
module.exports=Object.freeze({validate,scanText});
