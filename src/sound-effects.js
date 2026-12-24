import {STOCK_SOUNDS} from "./stock-sounds.js";
// Original, deterministic synthesised sound effects. No third-party recordings.
export const SYNTH_EFFECTS=Object.freeze([
 {id:"whoosh",name:"Air whoosh",duration:.85,category:"Motion"},
 {id:"impact",name:"Cinematic impact",duration:1.3,category:"Motion"},
 {id:"pop",name:"Soft pop",duration:.18,category:"Interface"},
 {id:"click",name:"Camera click",duration:.14,category:"Interface"},
 {id:"chime",name:"Bright chime",duration:1.1,category:"Tonal"},
 {id:"riser",name:"Transition riser",duration:1.8,category:"Motion"},
 {id:"shutter",name:"Shutter snap",duration:.22,category:"Interface"},
 {id:"notification",name:"Notification",duration:.65,category:"Tonal"}
]);
export const SOUND_EFFECTS=Object.freeze([...SYNTH_EFFECTS,...STOCK_SOUNDS]);
export function synthSound(id,sampleRate=48000){
 const spec=SYNTH_EFFECTS.find(s=>s.id===id);if(!spec)throw new Error("Unknown sound effect");
 const n=Math.ceil(sampleRate*spec.duration),out=new Float32Array(n);let seed=61813,lp=0;
 const sine=(f,t)=>Math.sin(2*Math.PI*f*t);
 for(let i=0;i<n;i++){
  const t=i/sampleRate,p=t/spec.duration;seed=(Math.imul(seed,1664525)+1013904223)>>>0;
  const noise=seed/2147483648-1;lp+=.09*(noise-lp);let v=0;
  switch(id){
   case "whoosh":v=(noise-lp)*Math.sin(Math.PI*p)**2*.48;break;
   case "impact":v=(sine(62,t)+.35*sine(41,t))*.48*Math.exp(-6.4*t)+noise*.28*Math.exp(-35*t);break;
   case "pop":v=sine(350-180*p,t)*Math.exp(-23*t)*.6;break;
   case "click":v=(noise*.58+sine(1800,t)*.2)*Math.exp(-55*t);break;
   case "chime":v=(sine(660,t)+sine(990,t)*.45+sine(1320,t)*.25)*Math.exp(-4.8*t)*.40;break;
   case "riser":v=(Math.sin(2*Math.PI*(160*t+420*t*t))*.40+(noise-lp)*.35)*p*p;break;
   case "shutter":v=noise*.65*(Math.exp(-90*t)+(t>.08?.65*Math.exp(-90*(t-.08)):0));break;
   case "notification":v=(sine(t<.17?740:930,t)*.5+sine(t<.17?1480:1860,t)*.12)*Math.exp(-5.5*t);break;
  }
  const envelope=Math.min(1,t/.004,(spec.duration-t)/.014);
  out[i]=Math.max(-.9,Math.min(.9,v*envelope));
 }
 return out;
}

const cache=new Map();
function decodePCM(bytes,sampleRate){
  const view=new DataView(bytes),len=Math.floor(view.byteLength/2),count=Math.round(len*sampleRate/24000),out=new Float32Array(count);
  for(let i=0;i<count;i++){const at=i*24000/sampleRate,j=Math.min(len-1,Math.floor(at)),k=Math.min(len-1,j+1),f=at-j;
    out[i]=(view.getInt16(j*2,true)*(1-f)+view.getInt16(k*2,true)*f)/32768;
  }return out;
}
export async function loadSoundPCM(id,sampleRate=48000){
 const spec=SOUND_EFFECTS.find(s=>s.id===id);if(!spec)throw new Error("Unknown sound effect");
 if(!spec.path)return synthSound(id,sampleRate);
 const key=id+":"+sampleRate;
 if(!cache.has(key)){
  const promise=(async()=>{const response=await fetch(new URL("../"+spec.path,import.meta.url));
   if(!response.ok)throw new Error("Sound effect download failed: "+spec.name);
   const bytes=await response.arrayBuffer();if(bytes.byteLength<2)throw new Error("Invalid sound data");
   if(spec.format==="mp3"||spec.path.endsWith(".mp3")){
     const Context=globalThis.OfflineAudioContext||globalThis.webkitOfflineAudioContext;
     if(!Context)throw new Error("This browser cannot decode stock audio");
     const ctx=new Context(1,1,sampleRate),audio=await ctx.decodeAudioData(bytes);
     const out=new Float32Array(Math.max(1,Math.round(spec.duration*sampleRate)));
     for(let ch=0;ch<audio.numberOfChannels;ch++){const samples=audio.getChannelData(ch);for(let i=0;i<Math.min(out.length,samples.length);i++)out[i]+=samples[i]/audio.numberOfChannels;}
     return out;
   }
   if(bytes.byteLength%2)throw new Error("Invalid PCM data");return decodePCM(bytes,sampleRate);
  })();
  cache.set(key,promise);promise.catch(()=>cache.delete(key));
  if(cache.size>100)cache.delete(cache.keys().next().value);
 }
 return cache.get(key);
}
export {decodePCM};
