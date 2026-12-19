'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'..');
const readme=fs.readFileSync(path.join(root,'README.md'),'utf8');
const links=[...readme.matchAll(/\[[^\]\n]+\]\(([^)\s]+)\)/g)].map(match=>match[1]);
const localLinks=links.filter(link=>!/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(link))
  .map(link=>link.split('#')[0].replace(/^\.\//,''));

test('README links to the active entrypoint, historical prototype and operational references',()=>{
  for(const target of ['index.html','archive/prototype-002/index.html','PROJECT_NOTES.md',
    'docs/SHARED_AUTONOMY_V1.md','docs/SHARED_AUTONOMY_A1_PLAN.md',
    '.github/workflows/private-agent-chat-tests.yml']){
    assert.ok(localLinks.includes(target),'README missing navigation link: '+target);
  }
});

test('README relative links resolve within the repository',()=>{
  for(const target of localLinks){
    const resolved=path.resolve(root,target);
    assert.ok(resolved.startsWith(root+path.sep),'README link leaves repository: '+target);
    assert.ok(fs.existsSync(resolved),'README link target missing: '+target);
  }
});
