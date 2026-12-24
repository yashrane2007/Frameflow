// Cubic Bézier interpolation and preset controls adapted from OpenCut Classic,
// commit cf5e79e919144200294fb9fed22a222592a0aeea. MIT, see licenses/OPENCUT-LICENSE.txt.
export const EASING_PRESETS=Object.freeze([
 {id:"smooth",label:"Smooth",value:[.25,.1,.25,1]},
 {id:"ease-out",label:"Ease out",value:[0,0,.2,1]},
 {id:"ease-in",label:"Ease in",value:[.8,0,1,1]},
 {id:"ease-in-out",label:"In out",value:[.4,0,.2,1]},
 {id:"pop",label:"Pop",value:[.175,.885,.32,1.275]},
 {id:"linear",label:"Linear",value:[0,0,1,1]}
]);
export function getBezierPoint({progress,p0,p1,p2,p3}){
 const mt=1-progress;
 return mt*mt*mt*p0+3*mt*mt*progress*p1+3*mt*progress*progress*p2+progress*progress*progress*p3;
}
export function easeProgress(progress,preset="smooth"){
 const p=Math.max(0,Math.min(1,progress));if(p===0||p===1)return p;
 const [x1,y1,x2,y2]=(EASING_PRESETS.find(x=>x.id===preset)||EASING_PRESETS[0]).value;
 let lower=0,upper=1;
 for(let i=0;i<20;i++){const mid=(lower+upper)/2;
  const x=getBezierPoint({progress:mid,p0:0,p1:x1,p2:x2,p3:1});
  if(x<p)lower=mid;else upper=mid;
 }
 return getBezierPoint({progress:(lower+upper)/2,p0:0,p1:y1,p2:y2,p3:1});
}
export const DEFAULT_TRANSFORM=Object.freeze({scale:100,x:0,y:0,rotation:0,opacity:100,flipX:false,flipY:false,fit:"contain",motion:"none",easing:"smooth",fadeIn:0,fadeOut:0});
export function motionAt(transform,elapsed,duration){
 const t={...DEFAULT_TRANSFORM,...transform},p=easeProgress(elapsed/Math.max(.001,duration),t.easing);
 let scale=t.scale/100,x=t.x/100,y=t.y/100,rotation=t.rotation;
 if(t.motion==="push-in")scale*=1+.18*p;
 if(t.motion==="pull-out")scale*=1.18-.18*p;
 if(t.motion==="slide-left"){scale*=1.15;x+=.07-.14*p;}
 if(t.motion==="slide-right"){scale*=1.15;x+=-.07+.14*p;}
 if(t.motion==="meme-punch"){const hit=Math.min(1,Math.max(0,elapsed/.16));scale*=1+.32*Math.sin(hit*Math.PI/2);}
 if(t.motion==="meme-shake"){const d=Math.max(0,1-elapsed/.65);scale*=1.08;x+=.025*Math.sin(elapsed*75)*d;y+=.018*Math.cos(elapsed*91)*d;}
 if(t.motion==="meme-wobble"){scale*=1.08;rotation+=Math.sin(elapsed*9)*4;}
 if(t.motion==="meme-bounce"){const d=Math.max(0,1-elapsed/.65);scale*=1+Math.abs(Math.sin(elapsed*16))*.17*d;}
 let opacity=t.opacity/100;
 if(t.fadeIn>0)opacity*=Math.min(1,Math.max(0,elapsed/t.fadeIn));
 if(t.fadeOut>0)opacity*=Math.min(1,Math.max(0,(duration-elapsed)/t.fadeOut));
 return {scale,x,y,angle:rotation*Math.PI/180,opacity,flipX:t.flipX,flipY:t.flipY};
}
export const ASPECTS=Object.freeze({source:null,"16:9":[16,9],"9:16":[9,16],"1:1":[1,1],"4:5":[4,5],"4:3":[4,3],"21:9":[21,9]});
export function aspectDimensions(aspect,baseW,baseH,shortEdge){
 const ratio=ASPECTS[aspect];if(!ratio)return {width:baseW,height:baseH};
 const [a,b]=ratio;
 const even=n=>Math.max(2,Math.round(n/2)*2);
 const short=shortEdge||Math.min(baseW,baseH);
 return a>=b?{width:even(short*a/b),height:even(short)}:{width:even(short),height:even(short*b/a)};
}
