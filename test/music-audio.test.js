const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { Readable } = require('node:stream');
const { createAudioResource, StreamType } = require('@discordjs/voice');
const OpusScript = require('opusscript');
const ffmpeg = require('ffmpeg-static');

function sineWave() {
  const rate = 48_000;
  const samples = 14_400;
  const size = samples * 2;
  const wave = Buffer.alloc(44 + size);
  wave.write('RIFF', 0);
  wave.writeUInt32LE(36 + size, 4);
  wave.write('WAVEfmt ', 8);
  wave.writeUInt32LE(16, 16);
  wave.writeUInt16LE(1, 20);
  wave.writeUInt16LE(1, 22);
  wave.writeUInt32LE(rate, 24);
  wave.writeUInt32LE(rate * 2, 28);
  wave.writeUInt16LE(2, 32);
  wave.writeUInt16LE(16, 34);
  wave.write('data', 36);
  wave.writeUInt32LE(size, 40);
  for (let i = 0; i < samples; i++) {
    wave.writeInt16LE(Math.round(12_000 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + i * 2);
  }
  return wave;
}

async function rmsAtVolume(pcm, level) {
  const resource = createAudioResource(Readable.from([pcm]), { inputType: StreamType.Raw, inlineVolume: true });
  assert.ok(resource.volume, 'The voice codec exposes inline volume.');
  resource.volume.setVolume(level);
  const decoder = new OpusScript(48_000, 2, OpusScript.Application.AUDIO);
  let sampleCount = 0;
  let squareSum = 0;
  try {
    for await (const packet of resource.playStream) {
      const samples = decoder.decode(packet);
      for (let offset = 0; offset < samples.length; offset += 2) {
        const sample = samples.readInt16LE(offset);
        squareSum += sample * sample;
        sampleCount++;
      }
    }
  } finally {
    decoder.delete();
  }
  assert.ok(sampleCount > 10_000, 'The encoder emitted audio packets.');
  return Math.sqrt(squareSum / sampleCount);
}

test('the installed FFmpeg and Discord Opus pipeline process actual waveforms and apply independent volume', async () => {
  assert.ok(ffmpeg, 'FFmpeg binary was installed by npm ci.');
  const { localAudio,open }=require('../src/music-sources');
  const track=localAudio({name:'Audio.wav',bytes:sineWave()});
  assert.equal(track.title,'Audio');
  assert.doesNotMatch(JSON.stringify(track),/RIFF|Buffer|bytes/);
  const bytes=Buffer.concat(await (await open(track)).toArray());
  assert.deepEqual(bytes,sineWave());
  const result = spawnSync(ffmpeg, [
    '-nostdin', '-hide_banner', '-loglevel', 'error', '-protocol_whitelist', 'pipe', '-format_whitelist', 'wav',
    '-i', 'pipe:0', '-map', '0:a:0', '-f', 's16le', '-ar', '48000', '-ac', '2', 'pipe:1'
  ], { input: bytes, timeout: 10_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, String(result.stderr));
  assert.equal(result.stdout.length, 14_400 * 4);
  const [full, quiet] = await Promise.all([rmsAtVolume(result.stdout, 1), rmsAtVolume(result.stdout, 0.5)]);
  assert.ok(full > 1_000);
  assert.ok(quiet / full > 0.35 && quiet / full < 0.65, 'Half gain substantially lowers decoded audio amplitude.');
});

test('Pasted YouTube radio URL delivers one WebM stream through FFmpeg and the Discord Opus codec', async t => {
  const sources = require('../src/music-sources');
  const { EventEmitter } = require('node:events');
  const encode = spawnSync(ffmpeg, ['-loglevel','error','-i','pipe:0','-c:a','libopus','-f','webm','pipe:1'],
    { input:sineWave(),timeout:10000 });
  assert.equal(encode.status,0,String(encode.stderr));
  // Simulate only the external service and DNS. Use real binary media and codecs.
  const calls = [];
  t.mock.method(require('../src/music-youtube'),'publicAudio',async id=>{
    calls.push(id);
    return {title:'Wave',artist:'Test',url:'https://test.googlevideo.com/videoplayback'};
  });
  t.mock.method(require('node:dns/promises'),'lookup',async()=>[{address:'1.1.1.1',family:4}]);
  t.mock.method(require('node:https'),'request',(url,options,callback)=>{
    const req = new EventEmitter();
    req.end = () => {
      const response = Readable.from([encode.stdout]);
      Object.assign(response,{statusCode:200,headers:{'content-type':'audio/webm'},setTimeout(){}});
      callback(response);
    };
    return req;
  });
  const track = await sources.resolve('youtube.com/watch?v=iQlhqBomoXE&list=RDiQlhqBomoXE&start_radio=1',{}, {playback:true});
  const input = Buffer.concat(await (await sources.open(track)).toArray());
  assert.deepEqual(calls,['iQlhqBomoXE']);
  const pcm = spawnSync(ffmpeg,['-loglevel','error','-protocol_whitelist','pipe','-format_whitelist','matroska,webm',
    '-i','pipe:0','-map','0:a:0','-f','s16le','-ar','48000','-ac','2','pipe:1'], {input,timeout:10000});
  assert.equal(pcm.status,0,String(pcm.stderr));
  assert.ok(await rmsAtVolume(pcm.stdout,1)>1000);
});

test('Short YouTube share URLs use only the selected ID and deliver audio from a combined MP4',async t=>{
  const sources=require('../src/music-sources');
  const media=spawnSync(ffmpeg, ['-loglevel','error','-f','lavfi','-i','color=blue:s=320x180:r=15',
    '-i','pipe:0','-shortest','-c:v','mpeg4','-c:a','aac','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'],
    {input:sineWave(),timeout:10000});
  assert.equal(media.status,0,String(media.stderr));
  const calls=[];
  let outage=false, pinnedBody;
  t.mock.method(global,'fetch',async target=>{
    assert.equal(new URL(target.url||target).origin,'https://www.youtube.com');
    if(target.clone) {
      calls.push((await target.clone().json()).videoId);
      if(outage==='page') return new Response('',{status:503});
    }
    const video={playabilityStatus:{status:'OK'},
      videoDetails:{videoId:'9y_Qf_0inKk',title:'T. Danny - Padka (Official Music Video)',author:'T. Danny',lengthSeconds:'123',thumbnail:{thumbnails:[]}},
      streamingData:{expiresInSeconds:'3600',adaptiveFormats:[],formats:[{
        itag:18,url:'https://test.googlevideo.com/videoplayback',width:320,height:180,
        audioQuality:'AUDIO_QUALITY_MEDIUM',qualityLabel:'180p',mimeType:'video/mp4; codecs="mp4v, mp4a.40.2"'}]}};
    if(outage==='timeout') {
      pinnedBody=Buffer.from(JSON.stringify(video));
      throw new DOMException('timeout','TimeoutError');
    }
    if(target.clone) return Response.json(video);
    assert.equal(target,'https://www.youtube.com/watch?v=9y_Qf_0inKk');
    return new Response('<script>var ytInitialPlayerResponse = '+JSON.stringify(video)+';</script>',
      {headers:{'content-type':'text/html'}});
  });
  t.mock.method(require('node:dns/promises'),'lookup',async()=>[{address:'1.1.1.1',family:4}]);
  t.mock.method(require('node:https'),'request',(url,options,callback)=>{
    const req = new (require('node:events').EventEmitter)();
    const player=url.pathname==='/youtubei/v1/player';
    req.end = () => callback(Object.assign(Readable.from([player?pinnedBody:media.stdout]),{
      statusCode:200,headers:{'content-type':player?'application/json':'video/mp4'},setTimeout(){}
    }));
    return req;
  });
  const pasted='https://youtu.be/9y_Qf_0inKk?si=share';
  assert.equal(require('../src/music-youtube').youtubeLink(pasted),'https://www.youtube.com/watch?v=9y_Qf_0inKk');
  const song=await sources.resolve(pasted,{}, {playback:true});
  assert.match(song.title,/Padka/);
  assert.deepEqual(calls,['9y_Qf_0inKk']);
  const input=Buffer.concat(await (await sources.open(song)).toArray());
  const pcm=spawnSync(ffmpeg, ['-loglevel','error','-protocol_whitelist','pipe','-format_whitelist','mov,mp4,m4a,3gp,3g2,mj2',
    '-i','pipe:0','-map','0:a:0','-vn','-sn','-dn','-f','s16le','-ar','48000','-ac','2','pipe:1'],
    {input,timeout:10000});
  assert.equal(pcm.status,0,String(pcm.stderr));
  assert.ok(await rmsAtVolume(pcm.stdout,1)>1000);
  outage='page';
  const setting='9y_Qf_0inKk@'+Math.floor(Date.now()/1000);
  assert.equal(await require('../src/music-player').checkPublicAudio(setting),'decoded-audio');
  outage='timeout';
  assert.equal(await require('../src/music-player').checkPublicAudio(setting),'decoded-audio');
  assert.equal(calls.length,3);
});

test('optional source check expires and requires real non-silent PCM without joining Discord',async t=>{
  const {checkPublicAudio}=require('../src/music-player');
  const sources=require('../src/music-sources');
  const now=Math.floor(Date.now()/1000);
  const id='9y_Qf_0inKk';
  let wave=sineWave();
  const calls=t.mock.method(sources,'resolve',async()=>sources.localAudio({name:'Audio.wav',bytes:wave}));
  for (const setting of ['',id,id+'@'+(now-901),id+'@'+(now+300),'https://example.net@'+now]) {
    assert.equal(await checkPublicAudio(setting),undefined);
  }
  assert.equal(calls.mock.calls.length,0);
  assert.equal(await checkPublicAudio(id+'@'+now),'decoded-audio');
  assert.deepEqual(calls.mock.calls[0].arguments,['https://www.youtube.com/watch?v='+id,{}, {playback:true}]);
  wave.fill(0,44);
  assert.equal(await checkPublicAudio(id+'@'+now),'insufficient-audio');
  calls.mock.mockImplementation(async()=>{throw Error('SECRET');});
  assert.equal(await checkPublicAudio(id+'@'+now),'lookup-failed');
});
