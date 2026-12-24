import { pipeline, env } from "../vendor/transformers.min.js";
env.allowLocalModels=false;
env.useBrowserCache=true;
env.backends.onnx.wasm.numThreads=1;
env.backends.onnx.wasm.wasmPaths=new URL("../vendor/",import.meta.url).href;
let transcriber;
self.onmessage=async({data})=>{
 try{
  if(!transcriber)transcriber=await pipeline("automatic-speech-recognition","onnx-community/whisper-tiny.en",{dtype:"q8",device:"wasm",progress_callback:p=>self.postMessage({type:"progress",status:p.status,file:p.file,progress:p.progress})});
  self.postMessage({type:"stage",message:"Transcribing audio locally…"});
  const result=await transcriber(data.pcm,{return_timestamps:true,chunk_length_s:20,stride_length_s:4});
  self.postMessage({type:"result",chunks:result.chunks||[],text:result.text||""});
 }catch(e){self.postMessage({type:"error",message:e.message||String(e)});}
};
