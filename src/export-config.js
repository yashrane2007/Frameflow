import {aspectDimensions} from "./motion.js";
export function exportSize(res,w,h,maxTexture=0,aspect="source"){
  const gpu=maxTexture>0, maxW=gpu?Math.min(4096,maxTexture):1920,maxH=gpu?Math.min(4096,maxTexture):1080;
  if(res==="2160"){if(!gpu||maxTexture<3840)throw new Error("4K requires a compatible GPU");const d=aspectDimensions(aspect,3840,2160,2160);if(Math.max(d.width,d.height)>maxTexture)throw new Error("Selected 4K aspect exceeds GPU texture limits");return d;}
  if(res==="1080"){if(gpu&&maxTexture<1920)throw new Error("GPU does not support Full HD textures");const d=aspectDimensions(aspect,1920,1080,1080);if(gpu&&Math.max(d.width,d.height)>maxTexture)throw new Error("Selected aspect exceeds GPU texture limits");return d;}
  if(res==="720")return aspectDimensions(aspect,1280,720,720);
  if(!(Number.isFinite(w)&&Number.isFinite(h)&&w>0&&h>0))throw new Error("Invalid source dimensions");
  const scale=Math.min(1,maxW/w,maxH/h), even=n=>Math.max(2,Math.floor(n/2)*2);
  const d=aspectDimensions(aspect,even(w*scale),even(h*scale));const maxDim=gpu?Math.min(4096,maxTexture):1920;const fit=Math.min(1,maxDim/Math.max(d.width,d.height));return {width:even(d.width*fit),height:even(d.height*fit)};
}
export function recordingChoices(format,hasAudio){
  const webm=hasAudio?["video/webm;codecs=vp9,opus","video/webm;codecs=vp8,opus","video/webm"]:["video/webm;codecs=vp9","video/webm;codecs=vp8","video/webm"];
  const mp4=hasAudio?["video/mp4;codecs=avc1.420034,mp4a.40.2","video/mp4"]:["video/mp4;codecs=avc1.420034","video/mp4"];
  return format==="webm"?webm:format==="mp4"?mp4:[...webm,...mp4];
}
