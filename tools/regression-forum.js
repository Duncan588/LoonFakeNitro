'use strict';
const fs = require('fs'), vm = require('vm'), assert = require('assert').strict;
const code = fs.readFileSync(__dirname + '/../loon/forum-onboarding.js', 'utf8');
const rules = fs.readFileSync(__dirname + '/../loon/Discord.Translate.plugin', 'utf8')
  .split('\n').filter(x => x.startsWith('http-')).map(x => x.split(' '));
const store = {};
function replay(path, data, options = {}) {
  const url = 'https://discord.com/api/v9/' + path, body = JSON.stringify(data);
  const method = options.put ? 'PUT' : 'GET';
  const matches = rules.filter(([kind, pattern]) =>
    kind === (options.put ? 'http-request' : 'http-response') && new RegExp(pattern).test(url));
  assert.equal(matches.length, options.skip ? 0 : 1);
  const queue = [], sent = [], results = [];
  let expire, peak = 0;
  vm.runInNewContext(code, {
    $request:{url, method, body: options.put ? body : undefined},
    $response:options.put ? undefined : {status:options.status || 200, body},
    $argument:{concurrency:3, ...options.args},
    $done:d => results.push(d),
    $persistentStore:{read:k => store[k], write:(v,k) => options.readOnly ? false : !!(store[k]=v)},
    setTimeout:f => { expire=f; },
    $httpClient:{get:(opts,cb) => {
      const text = new URL(opts.url).searchParams.get('q');
      sent.push(text);
      queue.push(() => cb(null,{status:200}, JSON.stringify([[['译'+text]]])));
      peak = Math.max(peak,queue.length);
    }}
  });
  if (options.timeout) expire();
  while (queue.length) queue.pop()();
  assert.equal(results.length,1);
  assert(peak <= 3);
  if (options.put || options.skip) assert.equal(sent.length,0);
  return {out:JSON.parse(results[0].body || body), sent};
}
const form = {version:'rev',form_fields:[{field_type:'TERMS',label:'Read rules',
  required:true,values:Array.from({length:9},(_,i)=>'Rule '+i),response:false},
  {field_type:'TEXT_INPUT',response:'private answer'}]};
const read = 'guilds/42/member-verification?with_guild=false';
const shown = replay(read,form);
assert.equal(shown.sent.length,10);
assert(shown.out.form_fields[0].values.every(v=>v.startsWith('译')));
assert(!JSON.stringify(store).includes('private answer'));
shown.out.form_fields[0].response = true;
form.form_fields[0].response = true;
assert.deepEqual(replay('guilds/42/requests/@me',shown.out,{put:true}).out,form);
assert.deepEqual(replay('guilds/43/requests/@me',shown.out,{put:true}).out,shown.out);
assert.deepEqual(replay(read,form,{readOnly:true}).out,form);
const intro = {prompts:[{title:'Pick',options:[{id:'7',title:'Books',description:'Reading'}]}]};
assert.equal(replay('guilds/42/onboarding',intro).out.prompts[0].options[0].title,'译Books');
const search = 'channels/1/threads/search?limit=25';
const forum = {threads:Array.from({length:25},(_,i)=>({id:String(i+100),name:'Topic '+i})),
  first_messages:[{content:'First post'},{content:'First post'}]};
const translated = replay(search,forum);
assert.equal(translated.sent.length,26);
assert(translated.out.threads.every(t=>t.name.startsWith('译')));
assert.equal(replay(search,forum).sent.length,0);
const post = {threads:{100:{first_message:{channel_id:'100',content:'First post'}}}};
assert.equal(replay('channels/1/post-data',post).out.threads[100].first_message.content,'译Topic 0\n译First post');
assert.equal(replay('channels/2',{type:11,name:'Title'}).out.name,'译Title');
assert.equal(replay('channels/2',{type:0,name:'General'}).out.name,'General');
for (const path of ['channels/2/threads/archived/public','channels/2/threads/archived/private','channels/2/users/@me/threads/archived/private','guilds/42/threads/active']) {
  assert.equal(replay(path,{threads:[{name:'Archived topic'}]}).out.threads[0].name,'译Archived topic');
}
assert.equal(replay('channels/2/messages',[{content:'Example'}]).sent.length,0);
assert.equal(replay('guilds/42/requests/@me',{...shown.out,version:'other'},{put:true}).out.form_fields[0].label, shown.out.form_fields[0].label);
assert.equal(replay(search,forum,{args:{target_lang:'ja',maxcalls:2}}).sent.length,2);
assert.deepEqual(replay(search,forum,{args:{cache_on:false},timeout:true}).out,forum);
assert.deepEqual(replay(search,forum,{status:403}).out,forum);

replay('guilds/42/onboarding-responses',intro,{skip:true});
console.log('Forum, onboarding, submission, limits and timeout replay passed');
