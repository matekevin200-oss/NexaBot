const test = require('node:test');
const assert = require('node:assert/strict');
const { publicAudio } = require('../src/music-youtube');
const id = '9y_Qf_0inKk';
const format = { url:'https://test.googlevideo.com/videoplayback?token=SECRET', mimeType:'audio/webm', approxDurationMs:'42000' };
function record() {
  return {
    playabilityStatus:{status:'OK'},
    videoDetails:{ videoId:id, title:'T. Danny - Padka } " (Official Music Video)', author:'T. Danny' },
    streamingData:{ adaptiveFormats:[format] }
  };
}
function html(data) {
  return new Response('<script nonce="123">var ytInitialPlayerResponse = '+JSON.stringify(data)+
    ';globalThis.mustNotRun = true;</script>', {headers:{'content-type':'text/html; charset=utf-8'}});
}

test('reads public player JSON independently of irrelevant metadata and missing thumbnails', async t => {
  const calls = [];
  t.mock.method(global,'fetch',async (target,init)=>{
    calls.push([new URL(target.url).pathname, (await target.clone().json()).videoId, init.redirect, init.credentials]);
    return Response.json({playerResponse:{...record(),microformat:{playerMicroformatRenderer:{
      thumbnail:null, description:null, isUnlisted:false
    }}}});
  });
  const result = await publicAudio(id);
  assert.deepEqual(calls,[['/youtubei/v1/player',id,'error','omit']]);
  assert.equal(result.url,format.url);
  assert.equal(result.durationMs,42000);
});

test('one API outage retries only the canonical page, reads JSON and never evaluates scripts', async t=>{
  const log = t.mock.method(console,'warn',()=>{});
  const paths = [];
  t.mock.method(global,'fetch',async (target, init)=>{
    paths.push([String(target.url||target).split('?')[0],init.redirect,init.credentials]);
    if (paths.length === 1) throw Object.assign(new TypeError('SECRET'), {cause:{code:'ECONNRESET'}});
    if (target !== 'https://www.youtube.com/watch?v='+id) throw Error('unexpected URL');
    return html(record());
  });
  const result = await publicAudio(id);
  assert.equal(result?.url,format.url);
  assert.equal(result.title,record().videoDetails.title);
  assert.equal(globalThis.mustNotRun,undefined);
  assert.deepEqual(paths,[['https://www.youtube.com/youtubei/v1/player','error','omit'],
    ['https://www.youtube.com/watch','error','omit']]);
  const output = JSON.stringify(log.mock.calls.map(c=>c.arguments));
  assert.match(output,/player-econnreset/);
  assert.doesNotMatch(output,/SECRET|9y_Qf|https/);
});

test('never retries explicit access restrictions, invalid IDs, paid, non-default, live or protected media',async t=>{
  let reply;
  const calls = t.mock.method(global,'fetch',async()=>reply());
  const logs = t.mock.method(console,'warn',()=>{});
  const data = record();
  const cases = [
    ...[401,403,429].map(status=>()=>new Response('SECRET',{status})),
    ...['LOGIN_REQUIRED','AGE_CHECK_REQUIRED','UNPLAYABLE','ERROR'].map(status=>()=>Response.json({
      ...data,playabilityStatus:{status,reason:'SECRET'}
    })),
    ...[{videoId:'12345678901'},{isPrivate:true},{isLive:true},{isUpcoming:true}].map(fields=>()=>Response.json({
      ...data,videoDetails:{...data.videoDetails,...fields}
    })),
    ...[{isUnlisted:true},{hasYpcMetadata:true}].map(fields=>()=>Response.json({
      ...data,microformat:{playerMicroformatRenderer:fields}
    })),
    ...[{signatureCipher:'x'},{cipher:'x'},{audioTrack:{audioIsDefault:false}},{drmFamilies:['WIDEVINE']},
      {fairPlayKeyUri:'x'},{type:'FORMAT_STREAM_TYPE_OTF'},{url:'http://127.0.0.1/'}].map(fields=>()=>Response.json({
        ...data,streamingData:{adaptiveFormats:[{...format,...fields}]}
      })),
    ()=>new Response(' '.repeat(2*1024*1024+1),{headers:{'content-type':'application/json'}})
  ];
  assert.equal(await publicAudio('../bad'),null);
  for (reply of cases) assert.equal(await publicAudio(id),null);
  assert.equal(calls.mock.calls.length,cases.length);
  const output = JSON.stringify(logs.mock.calls.map(c=>c.arguments));
  assert.match(output,/player-http-403/);
  assert.match(output,/player-login-required/);
  assert.match(output,/player-oversize/);
  assert.doesNotMatch(output,/SECRET|9y_Qf|https/);
});

test('a fallback page is bounded and must return the same public unprotected video',async t=>{
  let page;
  const responses = [
    ()=>html({...record(),videoDetails:{videoId:'abcdefghijk'}}),
    ()=>html({...record(),playabilityStatus:{status:'LOGIN_REQUIRED'}}),
    ()=>html({...record(),microformat:{playerMicroformatRenderer:{isUnlisted:true}}}),
    ()=>html({...record(),streamingData:{adaptiveFormats:[{...format,cipher:'SECRET'}]}}),
    ()=>new Response(' '.repeat(3*1024*1024+1),{headers:{'content-type':'text/html'}}),
    ()=>new Response('<script>var ytInitialPlayerResponse = {bad:1};</script>',{headers:{'content-type':'text/html'}})
  ];
  const calls=t.mock.method(global,'fetch', async target=>target.url ? new Response('',{status:503}) : page());
  for (page of responses) assert.equal(await publicAudio(id),null);
  assert.equal(calls.mock.calls.length,2*responses.length);
});
