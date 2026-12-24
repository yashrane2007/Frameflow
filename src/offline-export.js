import { loadSoundPCM } from "./sound-effects.js";
import {clipRate,clipLevel,sourceTime} from "./timeline.js";
let modulePromise;
const toolkit=()=>modulePromise||=(import("../vendor/mediabunny.min.mjs"));
const options=(format)=>format==="mp4"?[["mp4","avc","aac"]]:format==="webm"?[["webm","vp8","opus"],["webm","vp9","opus"]]:[["webm","vp8","opus"],["webm","vp9","opus"],["mp4","avc","aac"]];
export async function selectOfflineCodec({format,width,height,fps,bitrate,hasAudio}){
  if(typeof VideoEncoder==="undefined"||hasAudio&&typeof AudioEncoder==="undefined")return null;
  try{
    const lib=await toolkit();
    for(const [container,video,audio] of options(format)){
      if(!await lib.canEncodeVideo(video,{width,height,frameRate:fps,bitrate}))continue;
      if(hasAudio&&!await lib.canEncodeAudio(audio,{numberOfChannels:2,sampleRate:48000,bitrate:192000}))continue;
      return {container,video,audio};
    }
  }catch(_){}
  return null;
}
/** Render only visible intervals, so audio agrees with the topmost clip. */
function visibleSegments(clips,total){
  const bounds=[...new Set([0,total,...clips.flatMap(c=>[c.start,c.start+c.duration])])].sort((a,b)=>a-b);
  const segments=[];
  for(let i=0;i<bounds.length-1;i++){
    const lo=bounds[i],hi=bounds[i+1],mid=(lo+hi)/2;
    const c=[...clips].reverse().find(c=>mid>=c.start&&mid<c.start+c.duration);
    if(c&&clipLevel(c)>0)segments.push({clip:c,lo,hi});
  }
  return segments;
}
async function mixAudio(lib,clips,assets,total,check,progress,sfx=[]){
  // Keep local encoding memory bounded; larger projects retain realtime mode.
  const sr=48000,len=Math.ceil(total*sr);
  const result=new AudioBuffer({numberOfChannels:2,length:len,sampleRate:sr});
  const l=result.getChannelData(0),r=result.getChannelData(1);
  const segments=visibleSegments(clips,total);
  let done=0;
  for(const {clip,lo,hi} of segments){
    check();
    const asset=assets.find(a=>a.id===clip.assetId);
    if(asset?.kind!=="video"||!asset.file){done++;continue;}
    const input=new lib.Input({source:new lib.BlobSource(asset.file),formats:lib.ALL_FORMATS});
    try{
      const track=await input.getPrimaryAudioTrack();
      if(!track){done++;continue;}
      const first=await input.getFirstTimestamp(),rate=clipRate(clip),gain=clipLevel(clip);
      const from=first+sourceTime(clip,lo),to=from+(hi-lo)*rate;
      const sink=new lib.AudioBufferSink(track);
      for await(const chunk of sink.buffers(Math.max(0,from-.25),to)){
        check();
        const buf=chunk.buffer,start=chunk.timestamp,end=start+buf.duration;
        const a=Math.max(from,start),b=Math.min(to,end);
        if(b<=a)continue;
        const dstStart=Math.max(0,Math.ceil((lo+(a-from)/rate)*sr-1e-6));
        const dstEnd=Math.min(len,Math.ceil((lo+(b-from)/rate)*sr-1e-6));
        const s0=buf.getChannelData(0),s1=buf.numberOfChannels>1?buf.getChannelData(1):s0;
        for(let j=dstStart;j<dstEnd;j++){
          const at=(from+(j/sr-lo)*rate-start)*buf.sampleRate;
          if(at<0||at>=s0.length)continue;
          const k=Math.floor(at),k1=Math.min(k+1,s0.length-1),f=at-k;
          l[j]=(s0[k]+(s0[k1]-s0[k])*f)*gain;r[j]=(s1[k]+(s1[k1]-s1[k])*f)*gain;
        }
      }
    }finally{input.dispose();}
    progress(++done/Math.max(1,segments.length)*15,"Preparing clip audio…");
  }
  for(const effect of sfx){
    check();const pcm=await loadSoundPCM(effect.sound,sr),start=Math.round(effect.start*sr),gain=effect.volume??.7;
    for(let i=0;i<pcm.length&&start+i<len;i++)if(start+i>=0){l[start+i]=Math.max(-1,Math.min(1,l[start+i]+pcm[i]*gain));r[start+i]=Math.max(-1,Math.min(1,r[start+i]+pcm[i]*gain));}
  }
  return result;
}
export async function speechPCM(clip,asset,check=()=>{}){
  if(!asset?.file||asset.kind!=="video")throw new Error("Select an imported video with speech");
  if(clip.duration>180)throw new Error("Select or trim a clip to three minutes or less");
  const lib=await toolkit();
  const input=new lib.Input({source:new lib.BlobSource(asset.file),formats:lib.ALL_FORMATS});
  try{if(!await input.getPrimaryAudioTrack())throw new Error("The selected video has no audio track");}finally{input.dispose();}
  const audio=await mixAudio(lib,[{...clip,start:0,volume:1,muted:false}],[asset],clip.duration,check,()=>{});
  check();const left=audio.getChannelData(0),right=audio.getChannelData(1),out=new Float32Array(Math.floor(left.length/3));
  for(let i=0;i<out.length;i++){const j=i*3;out[i]=(left[j]+left[j+1]+left[j+2]+right[j]+right[j+1]+right[j+2])/6;}
  return out;
}
export async function renderOffline({codec,canvas,fps,bitrate,total,clips,assets,hasAudio,job,check,drawFrame,progress,sfx=[]}){
  const lib=await toolkit();check();
  const audio=hasAudio?await mixAudio(lib,clips,assets,total,check,progress,sfx):null;check();
  const format=codec.container==="mp4"?new lib.Mp4OutputFormat():new lib.WebMOutputFormat();
  const target=new lib.BufferTarget();
  const output=new lib.Output({format,target});job.offlineOutput=output;
  const video=new lib.CanvasSource(canvas,{codec:codec.video,bitrate,hardwareAcceleration:"no-preference"});
  output.addVideoTrack(video,{frameRate:fps});
  let audioSource;
  if(audio){audioSource=new lib.AudioBufferSource({codec:codec.audio,bitrate:192000});output.addAudioTrack(audioSource);}
  try{
    await output.start();check();
    if(audioSource){await audioSource.add(audio);audioSource.close();check();}
    const count=Math.max(1,Math.ceil(total*fps));
    for(let i=0;i<count;i++){
      check();const t=i/fps;
      await drawFrame(t);check();
      await video.add(t,1/fps,{keyFrame:i%Math.max(1,Math.round(fps*2))===0});
      progress(15+Math.round((i+1)/count*84),"Encoding frame "+(i+1)+" / "+count);
      if(i%2===0)await new Promise(r=>setTimeout(r,0));
    }
    video.close();check();await output.finalize();check();
    if(!target.buffer?.byteLength)throw new Error("Encoder returned no video");
    return {buffer:target.buffer,mimeType:codec.container==="mp4"?"video/mp4":"video/webm"};
  }catch(err){try{await output.cancel();}catch(_){}throw err;}
}
/** Browser-generated WebM may omit duration metadata; inspect its actual packets. */
export async function readMediaDuration(file){
  const lib=await toolkit();
  const input=new lib.Input({source:new lib.BlobSource(file),formats:lib.ALL_FORMATS});
  try{
    const first=await input.getFirstTimestamp();
    const end=await input.computeDuration();
    const value=end-first;
    if(!Number.isFinite(value)||value<=0)throw new Error("Invalid media duration");
    return value;
  }finally{input.dispose();}
}
