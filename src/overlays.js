const clamp=(x,min=0,max=1)=>Math.max(min,Math.min(max,x));
export const DEFAULT_KEY=Object.freeze({enabled:false,threshold:.15,softness:.14,spill:.6,color:"#1e2a3a",backgroundAssetId:""});
export const DEFAULT_CAPTION_STYLE=Object.freeze({preset:"boxed",position:"bottom",size:48,color:"#ffffff",animation:"fade"});
export function greenAlpha(r,g,b,threshold=.15,softness=.14){
  const green=(g-Math.max(r,b))/255;
  const x=clamp((green-threshold)/Math.max(.01,softness));
  return 1-x*x*(3-2*x);
}
export function compositeGreen(source,width,height,key,background,canvas,subject){
  if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height;subject.width=width;subject.height=height;}
  const a=subject.getContext("2d",{willReadFrequently:true}),out=canvas.getContext("2d");
  a.clearRect(0,0,width,height);a.drawImage(source,0,0,width,height);
  const im=a.getImageData(0,0,width,height),d=im.data;
  for(let i=0;i<d.length;i+=4){
    const alpha=greenAlpha(d[i],d[i+1],d[i+2],key.threshold,key.softness);
    const excess=Math.max(0,d[i+1]-Math.max(d[i],d[i+2]));
    d[i+1]-=excess*key.spill*(1-alpha);d[i+3]*=alpha;
  }
  a.putImageData(im,0,0);out.fillStyle=key.color;out.fillRect(0,0,width,height);
  if(background){const bw=background.naturalWidth||background.width,bh=background.naturalHeight||background.height;if(bw&&bh){const scale=Math.max(width/bw,height/bh);out.drawImage(background,(width-bw*scale)/2,(height-bh*scale)/2,bw*scale,bh*scale);}}
  out.drawImage(subject,0,0);return canvas;
}
function timestamp(text){
 const m=String(text).trim().match(/^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/);
 if(!m) return NaN;
 return Number(m[1]||0)*3600+Number(m[2])*60+Number(m[3])+Number(m[4].padEnd(3,"0"))/1000;
}
export function parseCaptions(raw){
 const cues=[];let lines=String(raw).replace(/^\uFEFF/,"").replace(/\r/g,"").split("\n");
 for(let i=0;i<lines.length;i++){if(!lines[i].includes("-->"))continue;
  let [left,right]=lines[i].split("-->");right=right.trim().split(/\s+/)[0];
  const start=timestamp(left),end=timestamp(right);const text=[];
  while(i+1<lines.length&&lines[i+1].trim()&&!lines[i+1].includes("-->"))text.push(lines[++i]);
  const body=text.join("\n").replace(/<[^>]*>/g,"").trim().slice(0,1000);
  if(Number.isFinite(start)&&Number.isFinite(end)&&start>=0&&end>start&&body)cues.push({start,end,text:body});
  if(cues.length>=1000)break;
 }
 return cues;
}
function stamp(t){const ms=Math.round(Math.max(0,t)*1000),p=(n,len=2)=>String(n).padStart(len,"0");return p(Math.floor(ms/3600000))+":"+p(Math.floor(ms/60000)%60)+":"+p(Math.floor(ms/1000)%60)+","+p(ms%1000,3);}
export function toSrt(cues){return [...cues].sort((a,b)=>a.start-b.start).map((c,i)=>i+1+"\n"+stamp(c.start)+" --> "+stamp(c.end)+"\n"+c.text+"\n").join("\n");}
function wrap(ctx,text,maxWidth){
 const lines=[];for(const paragraph of String(text).split("\n")){
  let line="";for(const word of paragraph.split(/\s+/)){if(!word)continue;const next=line?line+" "+word:word;
   if(line&&ctx.measureText(next).width>maxWidth){lines.push(line);line=word;}else line=next;
   while(ctx.measureText(line).width>maxWidth&&line.length>1){let cut=line.length-1;while(cut>1&&ctx.measureText(line.slice(0,cut)).width>maxWidth)cut--;lines.push(line.slice(0,cut));line=line.slice(cut);}
  }if(line)lines.push(line);
 }return lines.slice(0,5);
}
export function drawCaptions(ctx,cues,style,t){
 const active=cues.filter(c=>t>=c.start&&t<c.end);if(!active.length)return;
 // Allow one active title at each edge, e.g. classic top and bottom meme text.
 const chosen=new Map();
 for(const cue of active)chosen.set(cue.position==="top"||cue.position==="bottom"?cue.position:style.position,cue);
 for(const [position,cue] of chosen){
  const w=ctx.canvas.width,h=ctx.canvas.height;
  const base=Math.max(12,style.size*Math.min(h,w*16/9)/1080);
  const s=style.preset==="meme"?base*1.1:base,lineHeight=s*1.22;ctx.save();
  const elapsed=t-cue.start,edge=Math.min(elapsed,cue.end-t);
  ctx.globalAlpha=style.animation==="fade"?clamp(edge/.18):1;
  const meme=style.preset==="meme",upper=meme||style.preset==="reaction";
  const font=meme?"Impact, Haettenschweiler, Plus Jakarta Sans, sans-serif":style.preset==="retro"?"JetBrains Mono, monospace":"Plus Jakarta Sans, sans-serif";
  ctx.font=(meme||style.preset==="bold"||style.preset==="reaction"?900:600)+" "+s+"px "+font;
  ctx.textAlign="center";ctx.textBaseline="middle";
  const lines=wrap(ctx,upper?cue.text.toUpperCase():cue.text,w*.86);
  const center=position==="top"?h*.12:h*.88;
  let y=center-(lines.length-1)*lineHeight/2;
  if(style.animation==="pop"||style.animation==="bounce"){
   const f=style.animation==="pop"?.85+.15*clamp(elapsed/.15):1+.18*Math.abs(Math.sin(elapsed*16))*Math.max(0,1-elapsed/.6);
   ctx.translate(w/2,center);ctx.scale(f,f);ctx.translate(-w/2,-center);
  }
  if(style.animation==="shake")ctx.translate(Math.sin(elapsed*70)*s*.11*Math.max(0,1-elapsed/.5),0);
  for(const line of lines){
   const width=Math.min(w*.94,ctx.measureText(line).width+s*.8),x=(w-width)/2,top=y-lineHeight/2;
   if(["boxed","highlight","comic","reaction","retro"].includes(style.preset)){
    ctx.fillStyle=style.preset==="highlight"?"#f5d04c":style.preset==="comic"?"#fff5dc":style.preset==="reaction"?"#ffdf43":style.preset==="retro"?"#05090d":"rgba(0,0,0,.78)";
    ctx.fillRect(x,top,width,lineHeight);
    if(style.preset==="comic"||style.preset==="reaction"){ctx.lineWidth=Math.max(2,s*.055);ctx.strokeStyle="#101010";ctx.strokeRect(x,top,width,lineHeight);}
   }
   if(["outline","bold","meme"].includes(style.preset)){ctx.lineJoin="round";ctx.lineWidth=Math.max(2,s*(meme?.13:.10));ctx.strokeStyle="rgba(0,0,0,.96)";ctx.strokeText(line,w/2,y,w*.86);}
   ctx.fillStyle=["highlight","comic","reaction"].includes(style.preset)?"#141414":style.preset==="retro"?"#70e8bd":meme?"#ffffff":style.color;
   ctx.fillText(line,w/2,y,w*.86);y+=lineHeight;
  }
  ctx.restore();
 }
}
