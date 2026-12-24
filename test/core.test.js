import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {clipRate,clipLevel,sourceTime,durationAtNewSpeed} from '../src/timeline.js';
import {exportSize,recordingChoices} from '../src/export-config.js';
import {cpuGrade,applyCPUGrade} from '../src/color-engine.js';
const grade=()=>({exposure:0,contrast:0,temperature:0,tint:0,saturation:0,vibrance:0,look:0,lookIntensity:100,...Object.fromEntries(['lift','gamma','gain','offset'].map(k=>[k,{x:0,y:0,m:0}]))});
test('CPU Full HD exact dimensions; supported GPU gets 4K and source ratio preserved',()=>{
 assert.deepEqual(exportSize('1080',640,360,0),{width:1920,height:1080});
 assert.deepEqual(exportSize('source',3840,2160,0),{width:1920,height:1080});
 assert.deepEqual(exportSize('source',1080,1920,0),{width:606,height:1080});
 assert.deepEqual(exportSize('2160',1280,720,4096),{width:3840,height:2160});
 assert.throws(()=>exportSize('2160',1280,720,0));
});
test('recording options request source audio and chosen format',()=>{
 assert.ok(recordingChoices('webm',true)[0].includes('opus'));
 assert.ok(recordingChoices('mp4',true).every(x=>x.startsWith('video/mp4')));
 assert.ok(recordingChoices('auto',false).some(x=>x.startsWith('video/webm')));
});
test('clip speed, source-time, mute and old project defaults',()=>{
 const clip={start:4,duration:6,sourceOffset:2,speed:.75,volume:.4};
 assert.equal(sourceTime(clip,8),5);
 assert.equal(durationAtNewSpeed(clip,1.5),3);
 assert.equal(clipLevel(clip),.4);assert.equal(clipLevel({...clip,muted:true}),0);
 assert.equal(clipRate({}),1);assert.equal(clipLevel({}),1);
});
test('neutral CPU grade preserves input; full desaturation yields monochrome',()=>{
 const input=[.4,.2,.7],out=cpuGrade(input,grade());
 out.forEach((x,i)=>assert.ok(Math.abs(x-input[i])<1e-6));
 const gray=cpuGrade(input,{...grade(),saturation:-100});
 assert.ok(Math.abs(gray[0]-gray[1])<1e-8);
 assert.ok(Math.abs(gray[1]-gray[2])<1e-8);
});
test('CPU fallback makes real pixel changes and preserves before/after region',()=>{
 const d=new Uint8ClampedArray([220,80,40,255,220,80,40,255]);
 const ctx={getImageData(x,y,w,h){return {data:d.slice(x*4,(x+w)*4)};},putImageData(m,x){d.set(m.data,x*4);}};
 applyCPUGrade(ctx,0,0,2,1,{...grade(),saturation:-100},.5);
 assert.deepEqual([...d.slice(0,4)],[220,80,40,255]);
 assert.ok(Math.abs(d[4]-d[5])<=1&&Math.abs(d[5]-d[6])<=1);
});
test('all editor DOM ids are present and unique; source is modular',()=>{
 const html=readFileSync(new URL('../index.html',import.meta.url),'utf8'),js=readFileSync(new URL('../src/editor.js',import.meta.url),'utf8');
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);assert.equal(new Set(ids).size,ids.length);
 for(const m of js.matchAll(/document\.getElementById\("([^"]+)"\)/g))assert.ok(ids.includes(m[1]),m[1]);
 assert.ok(html.includes('type="module" src="./src/editor.js"'));
});
test('extensionless WebM is detected by EBML header',async()=>{
 const {classifyMedia}=await import('../src/media-types.js');
 const data=new Blob([Uint8Array.from([0x1a,0x45,0xdf,0xa3,0,0,0,0])]);
 Object.defineProperty(data,'name',{value:'unnamed'});
 assert.equal(await classifyMedia(data),'video');
});
test("chroma key removes green while preserving non-green subject",async()=>{
 const {greenAlpha}=await import("../src/overlays.js");
 assert.equal(greenAlpha(0,255,0),0);
 assert.equal(greenAlpha(220,130,80),1);
 assert.ok(greenAlpha(60,120,60,.12,.2)>0&&greenAlpha(60,120,60,.12,.2)<1);
});
test("subtitle SRT and VTT parse and export roundtrip",async()=>{
 const {parseCaptions,toSrt}=await import("../src/overlays.js");
 const cues=parseCaptions("WEBVTT\n\n00:00:00.250 --> 00:00:01.750\nHello world\n");
 assert.deepEqual(cues,[{start:.25,end:1.75,text:"Hello world"}]);
 assert.deepEqual(parseCaptions(toSrt(cues)),cues);
});
test("stock sounds are deterministic bounded and non-silent",async()=>{
 const {SYNTH_EFFECTS,synthSound}=await import("../src/sound-effects.js");
 assert.equal(SYNTH_EFFECTS.length,8);
 for(const e of SYNTH_EFFECTS){const a=synthSound(e.id,8000),b=synthSound(e.id,8000);assert.equal(a.length,Math.ceil(e.duration*8000));assert.deepEqual(a,b);assert.ok(a.some(x=>Math.abs(x)>.03));assert.ok(a.every(v=>Number.isFinite(v)&&Math.abs(v)<=.91));}
});
test("OpenCut-adapted easing and real transform endpoints",async()=>{
 const {easeProgress,motionAt,DEFAULT_TRANSFORM}=await import("../src/motion.js");
 assert.equal(easeProgress(0,"smooth"),0);assert.equal(easeProgress(1,"smooth"),1);
 assert.ok(Math.abs(easeProgress(.5,"linear")-.5)<1e-5);
 assert.equal(motionAt({...DEFAULT_TRANSFORM,motion:"push-in"},0,2).scale,1);
 assert.ok(Math.abs(motionAt({...DEFAULT_TRANSFORM,motion:"push-in"},2,2).scale-1.18)<1e-8);
});
test("portrait and square export dimensions",()=>{
 assert.deepEqual(exportSize("1080",1920,1080,0,"9:16"),{width:1080,height:1920});
 assert.deepEqual(exportSize("1080",1920,1080,0,"1:1"),{width:1080,height:1080});
 assert.deepEqual(exportSize("720",1920,1080,0,"4:5"),{width:720,height:900});
});
test("each stock bank file is present, uniquely identified and compressed; meme library is substantial",async()=>{
 const {STOCK_SOUNDS}=await import("../src/stock-sounds.js");
 const {decodePCM,SOUND_EFFECTS}=await import("../src/sound-effects.js");
 assert.ok(STOCK_SOUNDS.length>=750);assert.equal(new Set(SOUND_EFFECTS.map(x=>x.id)).size,SOUND_EFFECTS.length);
 assert.ok(STOCK_SOUNDS.filter(s=>s.category.startsWith("Meme")).length>=110);
 for(const entry of STOCK_SOUNDS){
  const b=readFileSync(new URL("../"+entry.path,import.meta.url));
  assert.ok(b.length>100);assert.ok(entry.duration>0);assert.ok(b.subarray(0,3).toString()==="ID3"||(b[0]===255&&(b[1]&224)===224));assert.equal(entry.format,"mp3");
 }
 const test=Int16Array.from([0,16384,-16384,4096]);const decoded=decodePCM(test.buffer,24000);assert.equal(decoded[1],.5);assert.equal(decoded[2],-.5);
});
test("meme punch and shake are actual animated transforms",async()=>{
 const {DEFAULT_TRANSFORM,motionAt}=await import("../src/motion.js");
 assert.ok(motionAt({...DEFAULT_TRANSFORM,motion:"meme-punch"},.2,1).scale>1.25);
 assert.notEqual(motionAt({...DEFAULT_TRANSFORM,motion:"meme-shake"},.1,1).x,0);
});
