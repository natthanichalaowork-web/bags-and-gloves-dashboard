'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
function fixture(clipboard = async () => {}) {
  const elements = new Map(), calls = [];
  const make = () => ({value:'',textContent:'',disabled:false,focus(){this.focused=true},select(){this.selected=true},addEventListener(){}});
  const context = vm.createContext({AUTH:{allowed:true,token:'mock'},gateOn:()=>true,T:v=>v,
    $:id=>{if(!elements.has(id))elements.set(id,make());return elements.get(id)},
    navigator:{clipboard:{writeText:async t=>{calls.push(t);return clipboard(t)}}},document:{querySelectorAll:()=>[]}});
  vm.runInContext(html.slice(html.indexOf('const WEB_AI_TEMPLATES ='),html.indexOf('/* ---------- Design drive: storage cards + table of contents ----------')),context);
  vm.runInContext('webAiVerifiedToken="mock"',context);
  return {elements,calls,run:s=>vm.runInContext(s,context)};
}
test('web workspace templates and clipboard transfer only explicitly selected text',async()=>{
  const f=fixture(); f.run('webAiTemplate("performance")');
  const q=f.elements.get('#webAiPrompt'); assert.match(q.value,/verified outcomes/);
  q.value='sanitised input'; await f.run('webAiCopy()');
  assert.deepEqual(f.calls,['sanitised input']); assert.match(f.elements.get('#webAiStatus').textContent,/Prompt copied/);
  assert.equal(f.run('Object.keys(WEB_AI_TEMPLATES).length'),6);
  f.run('webAiTemplate("constructor")'); assert.equal(q.value,'sanitised input');
});
test('prompt clears on access loss and unauthorised copy is blocked',async()=>{
  const f=fixture(); f.run('webAiTemplate("leads")'); f.run('AUTH.allowed=false; webAiClear()');
  assert.equal(f.elements.get('#webAiPrompt').value,''); assert.equal(f.elements.get('#webAiCopy').disabled,true);
  f.elements.get('#webAiPrompt').value='not authorised'; await f.run('webAiCopy()');
  assert.deepEqual(f.calls,[]);
});
test('a replaced token cannot use the workspace before verification',async()=>{
  const f=fixture(); f.run('AUTH.token="other"; webAiTemplate("seo")');
  assert.equal(f.elements.has('#webAiPrompt'),false);
  await f.run('webAiCopy()'); assert.deepEqual(f.calls,[]);
});
test('clipboard denial falls back to selecting text, without network',async()=>{
  const f=fixture(async()=>{throw new Error('denied')});f.run('webAiTemplate("content")'); await f.run('webAiCopy()');
  assert.equal(f.elements.get('#webAiPrompt').selected,true);
  assert.match(f.elements.get('#webAiStatus').textContent,/manually/);
});
test('late copy status cannot restore text after sign out',async()=>{
  let finish;
  const f=fixture(()=>new Promise(r=>{finish=r}));
  f.run('webAiTemplate("seo")'); const task=f.run('webAiCopy()');
  f.run('AUTH.allowed=false;webAiClear()'); finish(); await task;
  assert.equal(f.elements.get('#webAiPrompt').value,''); assert.equal(f.elements.get('#webAiStatus').textContent,'');
});
test('official browser links have no input or referrer; no API paid pathway',()=>{
  const section=html.split('<section id="tab-webai"')[1].split('</section>')[0];
  assert.match(section,/href="https:\/\/chatgpt\.com\/" target="_blank" rel="noopener noreferrer"/);
  assert.match(section,/href="https:\/\/claude\.ai\/" target="_blank" rel="noopener noreferrer"/);
  assert.match(section,/href="https:\/\/claude\.ai\/code" target="_blank" rel="noopener noreferrer"/);
  assert.doesNotMatch(section,/api\.openai|api\.anthropic|<form|\?prompt=/);
  const js=html.slice(html.indexOf('const WEB_AI_TEMPLATES ='),html.indexOf('/* ---------- Design drive: storage cards + table of contents ----------'));
  assert.doesNotMatch(js,/fetch\(|localStorage|sessionStorage|window\.open/);
});
