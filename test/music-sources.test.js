const test = require('node:test');
const assert = require('node:assert/strict');
const dns = require('node:dns/promises');
const https = require('node:https');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { resolve, open, searchAudius, sanitizeSourceSettings, isPublicAddress } = require('../src/music-sources');

const audioUrl = 'https://audio.example.net/channel.mp3';
const trackId = '1234567890123456789012';
const spotify = 'https://open.spotify.com/track/' + trackId;
const YouTube = 'https://www.youtube.com/watch?v=u01aEH4QhbM';
const defaultSettings = { sourceHosts: ['audio.example.net'] };

function mockTransport(context, handler, lookup = () => [{ address: '1.1.1.1', family: 4 }]) {
  const calls = [];
  context.mock.method(dns, 'lookup', async (hostname, options) => {
    assert.equal(options.all, true);
    return lookup(hostname);
  });
  context.mock.method(https, 'request', (url, options, callback) => {
    const req = new EventEmitter();
    req.end = () => {
      options.lookup(url.hostname, { all: false }, (error, address, family) => {
        assert.ifError(error);
        assert.equal(address, '1.1.1.1');
        assert.equal(family, 4);
      });
      assert.equal(options.agent, false);
      assert.equal(options.rejectUnauthorized, true);
      assert.equal(options.servername, url.hostname);
      assert.equal(options.headers['Accept-Encoding'], 'identity');
      calls.push(url.href);
      const data = handler(url);
      const response = Readable.from([Buffer.from(data.body || 'audio')]);
      response.statusCode = data.status || 200;
      response.headers = data.headers || { 'content-type': 'audio/mpeg' };
      response.setTimeout = () => {};
      callback(response);
    };
    return req;
  });
  return calls;
}

test('music sources reject reserved IP ranges and normalize approved provider mappings', () => {
  for (const address of ['127.0.0.1', '10.0.0.1', '172.20.1.1', '192.168.3.2',
    '169.254.169.254', '100.64.1.1', '::1', '::ffff:10.0.0.1', 'fc00::1', 'fe80::2',
    '192.0.2.1', '2001:db8::1', 'ff02::1']) {
    assert.equal(isPublicAddress(address), false, address);
  }
  assert.equal(isPublicAddress('1.1.1.1'), true);
  assert.equal(isPublicAddress('2606:4700:4700::1111'), true);
  assert.deepEqual(sanitizeSourceSettings([' AUDIO.EXAMPLE.NET ', 'audio.example.net'],
    { [spotify + '?si=example']: audioUrl }), { sourceHosts: ['audio.example.net'], sourceLinks: { [spotify]: audioUrl } });
  assert.throws(() => sanitizeSourceSettings(['127.0.0.1'], {}), { status: 400 });
  assert.throws(() => sanitizeSourceSettings(['*.example.net'], {}), { status: 400 });
  assert.throws(() => sanitizeSourceSettings([], { [YouTube]: spotify }), { status: 400 });
});

test('direct audio connects to an explicitly vetted public address and streams only from approved hosts', async t => {
  const calls = mockTransport(t, () => ({ body: 'mock audio bytes' }));
  const track = await resolve(audioUrl, defaultSettings);
  assert.equal(track.title, 'channel');
  assert.equal(track.source, 'direct');
  const media = await open({ ...track });
  const result = await media.toArray();
  assert.equal(Buffer.concat(result).toString(), 'mock audio bytes');
  assert.deepEqual(calls, [audioUrl]);
  await assert.rejects(() => open(track, { sourceHosts: ['unrelated.example.net'] }), { status: 403 });
  await assert.rejects(() => resolve('http://audio.example.net/channel.mp3', defaultSettings), { status: 400 });
  await assert.rejects(() => resolve('https://audio.example.net:8443/channel.mp3', defaultSettings), { status: 400 });
  assert.deepEqual(calls, [audioUrl]);
});

test('blocked DNS prevents any media connection', async t => {
  const calls = mockTransport(t, () => ({}), () => [
    { address: '1.1.1.1', family: 4 }, { address: '10.20.30.40', family: 4 }
  ]);
  const track = await resolve(audioUrl, defaultSettings);
  await assert.rejects(() => open(track), { status: 403 });
  assert.deepEqual(calls, []);
});

test('redirects must pass the server host policy and fresh public DNS checks', async t => {
  const redirect = 'https://radio.example.org/live';
  const calls = mockTransport(t, url => url.href === audioUrl ? {
    status: 302, headers: { location: redirect }
  } : { body: 'redirect target audio' });
  const first = await resolve(audioUrl, defaultSettings);
  await assert.rejects(() => open(first), { status: 403 });
  assert.deepEqual(calls, [audioUrl]);
  const settings = { sourceHosts: ['audio.example.net', 'radio.example.org'] };
  const playable = await resolve(audioUrl, settings);
  const media = await open(playable);
  assert.equal(Buffer.concat(await media.toArray()).toString(), 'redirect target audio');
  assert.deepEqual(calls, [audioUrl, audioUrl, redirect]);
});

test('a provider link can expose official metadata but cannot provide playback without a licensed mapping', async t => {
  const calls = mockTransport(t, url => {
    if (url.pathname === '/oembed') return {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: 'The title', author_name: 'The artist', thumbnail_url: 'https://i.scdn.co/image/sample' })
    };
    return { body: 'licensed media' };
  });
  await assert.rejects(() => resolve('https://youtu.be/u01aEH4QhbM', defaultSettings), error => {
    assert.equal(error.status, 422);
    assert.equal(error.metadata.title, 'The title');
    assert.equal(error.metadata.artist, 'The artist');
    assert.equal(error.metadata.artworkUrl, 'https://i.scdn.co/image/sample');
    return true;
  });
  const settings = sanitizeSourceSettings(['audio.example.net'], { [spotify]: audioUrl });
  const mapped = await resolve(spotify + '?si=ignored', settings);
  assert.equal(mapped.source, 'spotify');
  assert.equal(mapped.url, audioUrl);
  const media = await open(mapped);
  assert.equal(Buffer.concat(await media.toArray()).toString(), 'licensed media');
  assert.deepEqual(calls.map(value => new URL(value).hostname), ['www.youtube.com', 'open.spotify.com', 'audio.example.net']);
});

test('HTML and indirect playlist responses never reach the decoder', async t => {
  const types = ['text/html', 'audio/x-mpegurl'];
  mockTransport(t, () => ({ headers: { 'content-type': types.shift() } }));
  const track = await resolve(audioUrl, defaultSettings);
  await assert.rejects(() => open(track), { status: 415 });
  await assert.rejects(() => open(track), { status: 415 });
});

test('Audius search only exposes public streams and limits signed redirects to the chosen recording', async t => {
  const cid = 'QmUL8Di8DjjffsfZF5NEv8PQhNqzBJww5Lc1GNCPrBhALL';
  const item = { id: 'xzVAx', title: 'Track', user: { name: 'Artist' }, duration: 150,
    is_streamable: true, is_stream_gated: false, track_cid: cid };
  let destination = 'https://creatornode.audius.co/tracks/cidstream/' + cid + '?signature=temporary';
  const calls = mockTransport(t, url => {
    if (url.pathname === '/v1/tracks/search') {
      assert.equal(url.searchParams.get('query'), 'Track & artist');
      return { body: JSON.stringify({ data: [item, { ...item, is_stream_gated: true }, { ...item, is_unlisted: true },
        { ...item, access: { stream: false } }, { ...item, id: '../malformed' }] }) };
    }
    if (url.pathname.endsWith('/stream')) return { status: 302, headers: { location: destination } };
    if (url.hostname === 'creatornode.audius.co') {
      return { status: 307, headers: { location: 'https://validator.example.r2.cloudflarestorage.com/ALL/' + cid } };
    }
    return { body: 'playable' };
  });
  const tracks = await searchAudius('Track & artist');
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].durationMs, 150000);
  const audio = await open(tracks[0], {});
  assert.equal(Buffer.concat(await audio.toArray()).toString(), 'playable');
  assert.equal(calls.length, 4);
  destination = 'https://creatornode.audius.co/tracks/cidstream/wrong-id';
  await assert.rejects(open(tracks[0], {}), { status: 403 });
  destination = 'https://audio.example.net/tracks/cidstream/' + cid;
  await assert.rejects(open(tracks[0], defaultSettings), { status: 403 });
  await assert.rejects(open({ source: 'audius', url: destination }, {}), { status: 403 });
  assert.equal(calls.length, 6);
});

test('YouTube playback uses the public audio response for the requested ID, keeps URLs private and rejects other hosts',async t=>{
  let url='https://v1.googlevideo.com/videoplayback?sig=temporary'+'x'.repeat(2200);
  let status='OK',id='u01aEH4QhbM',requests=0;
  t.mock.method(global,'fetch',async (target,init)=>{
    requests++;
    assert.equal(new URL(target.url||target).origin,'https://www.youtube.com');
    assert.equal(init.redirect,'error');
    return Response.json({playabilityStatus:{status},videoDetails:{videoId:id,title:'VINI - RASTA G | FROPPI',author:'VINI',
      lengthSeconds:'160',thumbnail:{thumbnails:[]}},streamingData:{expiresInSeconds:'3600',adaptiveFormats:[
      {itag:251,url,mimeType:'audio/webm; codecs="opus"',bitrate:133000,audioQuality:'AUDIO_QUALITY_MEDIUM',
        audioSampleRate:'48000',approxDurationMs:'160000'}]}});
  });
  let redirect=false;
  const calls=mockTransport(t,u=>u.pathname==='/oembed'?{body:JSON.stringify({title:'Track',author_name:'Artist'})}:
    redirect?{status:302,headers:{location:audioUrl}}:{headers:{'content-type':'audio/webm'},body:'audio data'});
  const play=()=>resolve('youtube.com/watch?v=u01aEH4QhbM&list=RDu01aEH4QhbM&start_radio=1',defaultSettings,{playback:true});
  const track=await play();
  assert.equal(track.title,'VINI - RASTA G | FROPPI');
  assert.equal(track.durationMs,160000);
  assert.doesNotMatch(JSON.stringify(track),/videoplayback|temporary/);
  assert.equal(Buffer.concat(await (await open(track)).toArray()).toString(),'audio data');
  assert.equal(requests,1);
  redirect=true;
  await assert.rejects(open(track),{status:422});
  assert.equal(requests,2,'replay requests fresh media');
  assert.ok(!calls.includes(audioUrl));
  status='LOGIN_REQUIRED';
  await assert.rejects(play(),{status:422});
  status='OK'; id='abcdefghijk';
  await assert.rejects(play(),{status:422});
  id='u01aEH4QhbM';url='https://v1.googlevideo.com.example.org/videoplayback';
  await assert.rejects(play(),{status:422});
  const mapped=await resolve(YouTube,{...defaultSettings,sourceLinks:{[YouTube]:audioUrl}},{playback:true});
  assert.equal(mapped.url,audioUrl);
  assert.equal(requests,5);
});

test('Uploaded Discord files are bound to a single attachment, with no public URLs or arbitrary redirects', async t=>{
  const { upload } = require('../src/music-sources');
  const file={id:'111111111111111111',name:'Track.mp3',size:23000,contentType:'audio/mpeg',
    url:'https://cdn.discordapp.com/attachments/222222222222222222/111111111111111111/Track.mp3?private=1'};
  const track=upload(file);
  assert.doesNotMatch(JSON.stringify(track),/discordapp|private/);
  for (const bad of [{id:'123'}, {size:28*1024*1024},{name:'track.html'},{url:audioUrl}]) {
    assert.throws(()=>upload({...file,...bad}),{status:400});
  }
  const calls=mockTransport(t,()=>({status:302,headers:{location:audioUrl}}));
  await assert.rejects(open(track),{status:422});
  assert.deepEqual(calls,[file.url]);
});

test('Paste recognises a single YouTube video and drops radio, timestamps and tracking', () => {
  const { youtubeLink } = require('../src/music-youtube');
  const id='iQlhqBomoXE';
  const url='youtube.com/watch?v='+id+'&list=RD'+id+'&start_radio=1';
  for (const input of [url,'https://www.'+url,'<https://music.'+url+'>','m.'+url,'youtu.be/'+id+'?si=ref',
      'youtube.com/shorts/'+id, 'https://www.youtube-nocookie.com/embed/'+id+'?t=50']) {
    assert.equal(youtubeLink(input), 'https://www.youtube.com/watch?v='+id);
  }
  for (const input of ['chat '+url, url+' hi','//'+url, 'https://spoof.'+url, 'https://x@'+url, 'youtube.com.evil.org/watch?v='+id,
      'https://youtube.com:8080/watch?v='+id, url+'&v=12345678901','youtube.com/playlist?list=RD'+id, 'youtu.be/'+id+'/more',
      'youtube.com/watch?v=abc','<'+url,'youtu.be/12345678901\\\\spoof','https://radio.example.org/live.mp3',null]) {
    assert.equal(youtubeLink(input),'');
  }
});

test('A public video with no working audio-only track can play its own combined format',async t=>{
  const source='https://v1.googlevideo.com/videoplayback?slot=';
  const combined={itag:18,url:source+'combined',width:640,height:360,qualityLabel:'360p',bitrate:520000,
    mimeType:'video/mp4; codecs="avc1.42001E, mp4a.40.2"',audioQuality:'AUDIO_QUALITY_MEDIUM'};
  let formats=[combined],adaptiveFormats=[{itag:251,url:source+'broken',mimeType:'audio/webm; codecs="opus"',audioQuality:'AUDIO_QUALITY_MEDIUM'}];
  t.mock.method(global,'fetch',async()=>Response.json({playabilityStatus:{status:'OK'},
    videoDetails:{videoId:'u01aEH4QhbM',title:'Track',author:'Artist',lengthSeconds:'100',thumbnail:{thumbnails:[]}},
    streamingData:{expiresInSeconds:'3600',adaptiveFormats,formats}}));
  const calls=mockTransport(t,url=>url.search==='?slot=broken'?{status:404}:url.pathname==='/oembed'?
    {body:JSON.stringify({title:'Track',author_name:'Artist'})}:{headers:{'content-type':'video/mp4'},body:'combined'});
  const play=()=>resolve(YouTube,{}, {playback:true});
  const track=await play();
  assert.doesNotMatch(JSON.stringify(track),/videoplayback/);
  assert.equal(Buffer.concat(await (await open(track)).toArray()).toString(),'combined');
  assert.deepEqual(calls,[source+'broken',source+'combined']);
  adaptiveFormats=[];
  assert.equal((await play()).title,'Track');
  formats=[{...combined,url:'https://example.net/videoplayback'}, {...combined,signatureCipher:'protected'},
    {...combined,drmFamilies:['WIDEVINE']},{...combined,mimeType:'video/mp4; codecs="avc1"',audioQuality:null}];
  await assert.rejects(play(),err=>err.status===422 && err.videoId==='u01aEH4QhbM');
  assert.equal(calls.filter(s=>s.includes('videoplayback')).length,2);
});

test('player timeout uses the pinned oEmbed transport and a valid client body, including on queue refresh',async t=>{
  const id='9y_Qf_0inKk';
  const sound='https://test.googlevideo.com/videoplayback?slot=sound';
  const calls=[];
  t.mock.method(global,'fetch',async (target,init)=>{
    init.headers.set('Authorization','secret');
    init.headers.set('Cookie','secret');
    throw new DOMException('timeout','TimeoutError');
  });
  t.mock.method(dns,'lookup',async()=>[{address:'2606:4700:4700::1111',family:6},{address:'1.1.1.1',family:4}]);
  t.mock.method(https,'request',(url,options,callback)=>{
    const req=new EventEmitter();
    req.end=body=>{
      assert.equal(options.family,4);
      assert.equal(options.rejectUnauthorized,true);
      assert.equal(options.agent,false);
      assert.equal(options.headers['Accept-Encoding'],'identity');
      assert.doesNotMatch(JSON.stringify(options.headers),/secret|authorization|cookie/i);
      const post=url.pathname==='/youtubei/v1/player';
      calls.push([options.method,url.pathname]);
      if(post) {
        assert.equal(url.origin,'https://www.youtube.com');
        assert.equal(JSON.parse(body).videoId,id);
        assert.equal(JSON.parse(body).context.client.clientName,'ANDROID');
        assert.equal(options.headers['Content-Length'],Buffer.byteLength(body));
        assert.match(options.headers['content-type'],/application\/json/);
      } else {
        assert.equal(url.href,sound);
        assert.equal(body,undefined);
      }
      const data=post ? JSON.stringify({playabilityStatus:{status:'OK'},videoDetails:{videoId:id,title:'Padka'},
        streamingData:{adaptiveFormats:[{url:sound,mimeType:'audio/webm'}]}}) : 'audio';
      callback(Object.assign(Readable.from([Buffer.from(data)]),{
        statusCode:200,headers:{'content-type':post?'application/json':'audio/webm'},setTimeout(){}
      }));
    };
    return req;
  });
  const track=await resolve('https://youtu.be/'+id+'?si=share',{}, {playback:true});
  assert.equal(track.title,'Padka');
  for(let i=0;i<2;i++)assert.equal(Buffer.concat(await (await open(track)).toArray()).toString(),'audio');
  const first=[['POST','/youtubei/v1/player'],['GET','/videoplayback']];
  assert.deepEqual(calls,first.concat(first));
});

test('both requests can lose fetch connectivity, without following a redirect or relaxing content validation',async t=>{
  const id='u01aEH4QhbM';
  const data={playabilityStatus:{status:'OK'},videoDetails:{videoId:id,title:'Original'},
    streamingData:{adaptiveFormats:[{url:'https://test.googlevideo.com/videoplayback',mimeType:'audio/webm'}]}};
  let postStatus=503;
  const calls=mockTransport(t,url=>{
    if(url.pathname==='/youtubei/v1/player')return {status:postStatus,headers:{location:audioUrl}};
    if(url.pathname==='/watch')return {headers:{'content-type':'text/html'},body:'<script>var ytInitialPlayerResponse='+JSON.stringify(data)+';</script>'};
    return {headers:{'content-type':'application/json'},body:JSON.stringify({title:'No sound'})};
  });
  t.mock.method(global,'fetch',async target=>{
    if(target.url)throw new DOMException('timeout','TimeoutError');
    throw new TypeError('fetch failed');
  });
  assert.equal((await resolve(YouTube,{}, {playback:true})).title,'Original');
  assert.deepEqual(calls.map(s=>new URL(s).pathname),['/youtubei/v1/player','/watch']);
  calls.length=0;
  postStatus=302;
  await assert.rejects(resolve(YouTube,{}, {playback:true}),{status:422});
  assert.deepEqual(calls.map(s=>new URL(s).pathname),['/youtubei/v1/player','/oembed']);
});

test('no pinned retry for provider refusals, TLS failures, redirects, or a private DNS answer',async t=>{
  const calls=mockTransport(t,url=>({headers:{'content-type':'application/json'},body:JSON.stringify({title:'Unavailable'})}));
  let deny;
  t.mock.method(global,'fetch',async()=>deny());
  for(deny of [()=>new Response('',{status:403}),()=>new Response('',{status:429}),
    ()=>{throw new TypeError('fetch failed',{cause:new Error('unexpected redirect')});},
    ()=>{throw new TypeError('fetch failed',{cause:{code:'CERT_HAS_EXPIRED'}});}]) {
    await assert.rejects(resolve(YouTube,{}, {playback:true}),{status:422});
  }
  dns.lookup.mock.mockImplementation(async()=>[{address:'127.0.0.1',family:4}]);
  deny=()=>{throw new DOMException('timeout','TimeoutError');};
  await assert.rejects(resolve(YouTube,{}, {playback:true}),{status:422});
  assert.deepEqual(calls.map(s=>new URL(s).pathname),Array(4).fill('/oembed'));
});

const { searchArchive } = require('../src/music-sources');
const archiveHit = { identifier:'One_Track', creator:'Joth', title:'Cyberpunk Moonlight Sonata',
  licenseurl:'http://creativecommons.org/publicdomain/zero/1.0/' };
const original = { name:'One Track.mp3', length:'116.74', size:'2338920' };
const mirror = 'https://dn711002.ca.archive.org/0/items/One_Track/One%20Track.mp3';
function archiveMock(t) {
  const values = { docs:[archiveHit], info:{metadata:{...archiveHit,mediatype:'audio'},files:[original]}, location:mirror };
  values.calls = mockTransport(t, url => {
    if (url.pathname==='/advancedsearch.php') return {body:JSON.stringify({response:{numFound:values.docs.length,docs:values.docs}})};
    if (url.pathname==='/metadata/One_Track') return {body:JSON.stringify(values.info)};
    if (url.pathname==='/download/One_Track/One%20Track.mp3') return {status:302, headers:{location:values.location}};
    if (url.href===mirror) return {body:'sample bytes'};
    throw new Error('Unexpected request');
  });
  return values;
}

test('Exact public recording uses scoped Archive mirrors, private track identity and rechecks access on replay', async t=>{
  const data = archiveMock(t);
  const track = await searchArchive('joth','cyberpunk moonlight sonata');
  assert.deepEqual(track,{source:'archive',artist:'Joth',title:archiveHit.title,durationMs:116740});
  assert.equal(Buffer.concat(await (await open(track,{})).toArray()).toString(),'sample bytes');
  assert.equal(data.calls.length,4);
  assert.equal(data.calls.at(-1),mirror);
  await assert.rejects(open(JSON.parse(JSON.stringify(track)),{}),{status:400});
  data.info.metadata['access-restricted-item']='true';
  await assert.rejects(open(track,{}),{status:502});
  assert.equal(data.calls.length,5);
});

test('Archive rejects ambiguous, restricted, mismatched and unsafe results and query operators', async t=>{
  const data = archiveMock(t);
  const find = () => searchArchive('joth','cyberpunk moonlight sonata');
  assert.equal(await searchArchive('joth','t" OR title:*'),null);
  assert.equal(data.calls.length,0);
  for (const docs of [[],[archiveHit,archiveHit],[{...archiveHit,title:'Cyberpunk Moonlight Sonata (cover)'}],
    [{...archiveHit,creator:'Another Artist'}],[{...archiveHit,identifier:'../track'}],[{...archiveHit,licenseurl:'https://example.net'}]]) {
    data.docs=docs;
    assert.equal(await find(),null);
  }
  assert.ok(data.calls.every(url=>url.includes('advancedsearch.php')));
  data.docs=[archiveHit];
  const info=data.info;
  for (const change of [{is_dark:true},{metadata:{...info.metadata,licenseurl:null}},{metadata:{...info.metadata,private:true}},
    {files:[original,original]},...['../x.mp3','x%2Ftrack.mp3','preview.mp3'].map(name=>({files:[{...original,name}]})),
    {files:[{...original,private:true}]},{files:[{...original,title:'Another Track'}]},{files:[{...original,length:'15'}]}]) {
    data.info={...info,...change};
    assert.equal(await find(),null);
  }
});

test('Archive redirects cannot leave the selected file or switch to an arbitrary host', async t=>{
  const data=archiveMock(t);
  for (const url of [mirror+'?x=1',mirror.replace('One_Track','Other'),mirror.replace('ca.archive.org','ca.example.org'),
    mirror.replace('dn711002.ca','user'),mirror.replace('https:','http:')]) {
    data.location=url;
    const track=await searchArchive('joth','cyberpunk moonlight sonata');
    await assert.rejects(open(track,{}),error=>[400,403].includes(error.status));
    assert.ok(!data.calls.includes(url));
  }
});
