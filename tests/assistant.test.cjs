'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const root = path.join(__dirname,'..');
const source = fs.readFileSync(path.join(root,'apps-script/Code.gs'),'utf8');
const html = fs.readFileSync(path.join(root,'index.html'),'utf8');
const good = 'owner@example.invalid';
const other = 'other@example.invalid';

function setup(overrides = {}) {
  const props = new Map(Object.entries({
    GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com', ACCESS_EMAILS: good+','+other,
    AI_ENABLED: 'true', AI_ALLOWED_EMAILS: good, OPENAI_API_KEY:'fake-openai-test-secret', OPENAI_MODEL:'gpt-test',
    ANTHROPIC_API_KEY:'fake-anthropic-test-secret', ANTHROPIC_MODEL:'claude-test',
    ...overrides
  }));
  const outbound = [];
  let held = false, status = 200;
  const propertyService = {getProperty:k=>props.get(k)||null,setProperty:(k,v)=>props.set(k,v)};
  const context = vm.createContext({
    console,
    PropertiesService: {getScriptProperties:()=>propertyService},
    LockService: {getScriptLock:()=>({tryLock:()=>{assert.equal(held,false);held=true;return true;},releaseLock:()=>{held=false;},waitLock:()=>{held=true;}})},
    ContentService: {MimeType:{JSON:'json'},createTextOutput:s=>({setMimeType:()=>JSON.parse(s)})},
    Utilities: {formatDate:()=> '2026-12-24',DigestAlgorithm:{SHA_256:'sha256'},Charset:{UTF_8:'utf8'},computeDigest:(a,v)=>[...createHash('sha256').update(v).digest()]},
    UrlFetchApp: {fetch:(url, opts)=>{
      assert.equal(held,false,'provider fetch must not hold shared writer lock');
      outbound.push({url,opts,body:JSON.parse(opts.payload)});
      const res = url.includes('openai') ? {status:'completed',output:[{type:'reasoning'},{type:'message',content:[{type:'output_text',text:'GPT response'}]}]} : {stop_reason:'end_turn',content:[{type:'text',text:'Claude response'}]};
      return {getResponseCode:()=>status,getContentText:()=>JSON.stringify(status===200?res:{error:{message:'private token detail'}})};
    }}
  });
  vm.runInContext(source,context);
  // Stub only the underlying Google token verification. The actual dashboard and AI membership gates run.
  context.verifyIdToken_ = token => token==='owner-token' ? good : token==='other-token' ? other : '';
  const get = token => context.doGet({parameter:{action:'aiConfig',idToken:token}});
  const post = (token,provider='gpt',messages=[{role:'user',content:'Example prompt'}]) =>
    context.doPost({postData:{contents:JSON.stringify({action:'aiChat',idToken:token,provider,messages})}});
  return {context,props,outbound,get,post,setStatus:n=>status=n};
}
test('configuration endpoint discloses models, never keys; no provider calls',()=>{
  const s=setup(), result=s.get('owner-token');
  assert.equal(result.ok,true);
  assert.deepEqual(result.providers,{gpt:{configured:true,model:'gpt-test'},claude:{configured:true,model:'claude-test'}});
  assert.doesNotMatch(JSON.stringify(result),/secret|owner-token/);
  assert.equal(s.outbound.length,0);
});
test('AI refuses unauthenticated, unlisted, disabled or unconfigured requests without charging',()=>{
  const s=setup();
  assert.equal(s.post('bad-token').code,'AUTH');
  assert.equal(s.post('other-token').code,'AI_FORBIDDEN');
  assert.equal(s.post('owner-token','constructor').code,'AI_NOT_CONFIGURED');
  s.props.set('AI_ENABLED','false');
  assert.equal(s.post('owner-token').code,'AI_DISABLED');
  s.props.set('AI_ENABLED','true');
  s.props.delete('GOOGLE_CLIENT_ID');
  assert.equal(s.post('owner-token').code,'AI_DISABLED');
  assert.equal(s.outbound.length,0);
});
test('both providers use fixed server-side endpoints and correct request/response formats',()=>{
  const s=setup();
  assert.equal(s.post('owner-token','gpt').text,'GPT response');
  assert.equal(s.post('owner-token','claude').text,'Claude response');
  assert.equal(s.outbound.length,2);
  const [g,c] = s.outbound;
  assert.equal(g.url,'https://api.openai.com/v1/responses');
  assert.equal(g.opts.headers.Authorization,'Bearer fake-openai-test-secret');
  assert.equal(g.body.store,false);
  assert.equal(g.body.input[0].content,'Example prompt');
  assert.equal(g.body.max_output_tokens,1000);
  assert.equal(g.opts.followRedirects,false);
  assert.equal(c.url,'https://api.anthropic.com/v1/messages');
  assert.equal(c.opts.headers['x-api-key'],'fake-anthropic-test-secret');
  assert.equal(c.opts.headers['anthropic-version'],'2023-06-01');
  assert.equal(c.body.messages[0].content,'Example prompt');
  assert.equal(c.body.max_tokens,1000);
  assert.equal(c.opts.followRedirects,false);
  assert.doesNotMatch(JSON.stringify(s.props.get('AI_RATE_STATE')),/owner@example/);
});
test('daily budget and message limits fail before provider outbound request',()=>{
  const s=setup({AI_DAILY_LIMIT:'1'});
  assert.equal(s.post('owner-token','gpt',[{role:'system',content:'invalid'}]).code,'AI_INPUT');
  assert.equal(s.post('owner-token','gpt',[{role:'user',content:'x'.repeat(6001)}]).code,'AI_INPUT');
  assert.equal(s.post('owner-token').ok,true);
  assert.equal(s.post('owner-token','claude').code,'AI_LIMIT');
  assert.equal(s.outbound.length,1);
});
test('provider failure is safe and never falls back to another paid model',()=>{
  const s=setup();
  s.setStatus(429);
  const result=s.post('owner-token','claude');
  assert.equal(result.code,'AI_PROVIDER_LIMIT');
  assert.doesNotMatch(JSON.stringify(result),/private token detail|test-secret/);
  assert.equal(s.outbound.length,1);
});
function deferred(){let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};}
function frontend() {
  const reqs=[], els = new Map();
  const el=()=>({textContent:'',value:'',disabled:false,scrollTop:0,scrollHeight:0,children:[],className:'',
    append(...x){this.children.push(...x)},replaceChildren(){this.children=[]},addEventListener(){},focus(){}});
  const context = vm.createContext({console, AUTH:{token:'test',verifiedToken:'test',allowed:true},
    gateOn:()=>true,T:s=>s,SETTINGS:{apiUrl:'https://example.invalid/exec'},apiUrlFor:a=>'config:'+a,
    $: s=>{ if(!els.has(s))els.set(s,el());return els.get(s); },
    document:{createElement:el,querySelectorAll:()=>[]},navigator:{clipboard:{writeText:async()=>{}}},
    fetch:(url,opts)=>{const d=deferred(); reqs.push({url,opts,d});return d.promise;}
  });
  const js = html.slice(html.indexOf('const AI ='), html.indexOf('/* ---------- Design drive:',html.indexOf('const AI =')));
  vm.runInContext(js,context);
  const call = s=>vm.runInContext(s,context);
  const reply=(i,j)=>reqs[i].d.resolve({json:async()=>j});
  return {context,reqs,els,call,reply};
}
test('UI routes GPT and Claude separately and renders plain text, never HTML',async()=>{
  const f=frontend();
  const config=f.call('aiLoadConfig()');
  f.reply(0,{ok:true,providers:{gpt:{configured:true,model:'gpt-test'},claude:{configured:true,model:'claude-test'}}});
  await config;
  f.els.get('#aiPrompt').value='GPT question';
  const a=f.call('aiSend({preventDefault(){}})');
  const post=JSON.parse(f.reqs[1].opts.body);
  assert.equal(post.provider,'gpt');assert.equal(post.messages.length,1);
  f.reply(1,{ok:true,provider:'gpt',text:'<img onerror=alert(1)>'}); await a;
  assert.equal(f.els.get('#aiTranscript').children[1].children[1].textContent,'<img onerror=alert(1)>');
  f.call('aiSelectProvider("claude")');
  f.els.get('#aiPrompt').value='Claude question';
  const b=f.call('aiSend({preventDefault(){}})');
  const next=JSON.parse(f.reqs[2].opts.body);
  assert.equal(next.provider,'claude');assert.deepEqual(next.messages,[{role:'user',content:'Claude question'}]);
  f.reply(2,{ok:true,provider:'claude',text:'Claude answer'});await b;
  f.call('aiSelectProvider("gpt")');
  assert.equal(f.call('AI.history.gpt[1].content'),'<img onerror=alert(1)>');
});
test('sign-out during API request clears history and ignores late responses',async()=>{
  const f=frontend();
  f.call('AI.providers={gpt:{configured:true,model:"test"}}; aiRender()');
  f.els.get('#aiPrompt').value='Do not persist';
  const run=f.call('aiSend({preventDefault(){}})');
  f.call('AUTH.allowed=false; AUTH.token=""; AUTH.verifiedToken=""; aiClear()');
  f.reply(0,{ok:true,provider:'gpt',text:'Late private reply'});await run;
  assert.equal(f.call('AI.history.gpt.length'),0);assert.equal(f.call('AI.pending'),false);
  assert.equal(f.els.get('#aiSend').disabled,true);
});
test('UI does not submit without verified authentication or configured provider',async()=>{
  const f=frontend();
  await f.call('aiSend({preventDefault(){}})');
  assert.equal(f.reqs.length,0);
  f.call('AUTH.token="unverified"; AI.providers={gpt:{configured:true}};');
  await f.call('aiSend({preventDefault(){}})');
  assert.equal(f.reqs.length,0);
});
