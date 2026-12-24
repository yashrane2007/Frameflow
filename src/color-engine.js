      export function wheelToRGB(w, scale) {
        // Convert 2D wheel (x,y) + master (m) to RGB delta
        const h = Math.atan2(w.y, w.x);
        const radius = Math.min(1, Math.hypot(w.x, w.y));
        return [0, 2 * Math.PI / 3, 4 * Math.PI / 3].map(a =>
          (Math.cos(h - a) * radius + w.m) * scale);
        // Canvas wheel hue increases clockwise, starting at red on the right.
      }

      // CPU fallback uses a trilinearly interpolated 33³ LUT matching the GPU
      // grade. Neutral grades bypass the pixel loop exactly.
      const clamp01 = v => Math.max(0,Math.min(1,v));
      const mix = (a,b,t) => a+(b-a)*t;
      const lum = (c) => .2126*c[0]+.7152*c[1]+.0722*c[2];
      export function cpuGrade(rgb,g) {
        let c=rgb.map(v=>clamp01(v*Math.pow(2,g.exposure)/(1+Math.max(0,v*Math.pow(2,g.exposure)-.85)*.35*clamp01(g.exposure))));
        const temp=g.temperature/100,tint=g.tint/100;
        c=[clamp01(c[0]+temp*.14-tint*.06),clamp01(c[1]+tint*.12),clamp01(c[2]-temp*.14-tint*.06)];
        const lift=wheelToRGB(g.lift,.32),gain=wheelToRGB(g.gain,.55),gamma=wheelToRGB(g.gamma,.55),offset=wheelToRGB(g.offset,.28);
        const y0=lum(c), contrast=g.contrast/100;
        c=c.map((v,i)=>Math.pow(clamp01((v+lift[i]*(1-y0))*Math.max(.05,1+gain[i])+offset[i]),Math.max(.25,1-gamma[i]*.65)));
        c=c.map(v=>clamp01(mix((v-.5)*(1+contrast*.75)+.5,mix(v,v*v*(3-2*v),clamp01(contrast)),.35)));
        const y=lum(c), sat=Math.max(...c)-Math.min(...c);
        const skin=clamp01((c[0]-c[2])*2.2)*clamp01((c[0]-c[1])*3);
        const boost=g.vibrance/100*(1-sat)*(1-skin*.65);
        c=c.map(v=>clamp01(mix(y,v,Math.max(0,1+g.saturation/100+boost))));
        let look=c;
        if(g.look===1){look=[c[0]*1.06+.015,c[1]*1.02,c[2]*.91];let l=lum(look);look=look.map(v=>clamp01(mix(l,v,1.08)));}
        else if(g.look===2){let l=lum(c);look=c.map((v,i)=>clamp01(v+[0,.03,.06][i]*(1-l)+[.06,.02,-.02][i]*l));}
        else if(g.look===3){look=[c[0]*.93,c[1]*1.01,c[2]*1.07+.01];let l=lum(look);look=look.map(v=>clamp01(mix(l,v,.88)));}
        else if(g.look===4){look=c.map((v,i)=>(v*.88+.055)*[1.02,1,.95][i]);let l=lum(look);look=look.map(v=>clamp01(mix(l,v,.84)));}
        else if(g.look===5){let l=clamp01((lum(c)-.5)*1.18+.5);look=[l*1.01,l,l*.98];}
        return c.map((v,i)=>clamp01(mix(v,look[i],g.lookIntensity/100)));
      }
      let lutKey="",cpuLut=null,packedCache=null;
      const littleEndian=new Uint8Array(new Uint32Array([1]).buffer)[0]===1;
      const lutN=33,lutLast=lutN-1,lutRG=lutN*lutN*3,lutG=lutN*3;
      const lutIndex=new Uint16Array(256),lutFraction=new Float32Array(256);
      for(let i=0;i<256;i++){const v=i*lutLast/255;lutIndex[i]=Math.min(lutLast-1,Math.floor(v));lutFraction[i]=v-lutIndex[i];}
      export function applyCPUGrade(ctx,x,y,w,h,grade,split) {
        const neutral=grade.exposure===0&&grade.contrast===0&&grade.temperature===0&&grade.tint===0&&grade.saturation===0&&grade.vibrance===0&&(grade.look===0||grade.lookIntensity===0)&&["lift","gamma","gain","offset"].every(k=>!grade[k].x&&!grade[k].y&&!grade[k].m);
        if(neutral||!w||!h)return;
        const key=JSON.stringify(grade);
        if(key!==lutKey){
          const lut=new Float32Array(lutN**3*3);
          for(let r=0;r<lutN;r++)for(let g=0;g<lutN;g++)for(let b=0;b<lutN;b++){
            const off=r*lutRG+g*lutG+b*3;
            const out=cpuGrade([r/lutLast,g/lutLast,b/lutLast],grade);
            lut[off]=out[0]*255;lut[off+1]=out[1]*255;lut[off+2]=out[2]*255;
          }
          cpuLut=lut;lutKey=key;
          if(packedCache)packedCache.fill(0);
        }
        const left=Math.min(w,Math.max(0,Math.round(w*split)));
        if(left===w)return;
        const image=ctx.getImageData(x+left,y,w-left,h),d=image.data,L=cpuLut;
        const sample=(r,g,b,k)=>{
          const fr=lutFraction[r],fg=lutFraction[g],fb=lutFraction[b];
          const q=lutIndex[r]*lutRG+lutIndex[g]*lutG+lutIndex[b]*3+k;
          const v0=mix(mix(L[q],L[q+3],fb),mix(L[q+lutG],L[q+lutG+3],fb),fg);
          const v1=mix(mix(L[q+lutRG],L[q+lutRG+3],fb),mix(L[q+lutRG+lutG],L[q+lutRG+lutG+3],fb),fg);
          return Math.max(0,Math.min(255,Math.round(mix(v0,v1,fr))));
        };
        if(littleEndian && d.length>=1280*720*4){
          // 64 MiB allocated once for HD export, exact 8-bit input cache.
          packedCache ||= new Uint32Array(1<<24);
          const pixels=new Uint32Array(d.buffer,d.byteOffset,d.length/4);
          for(let i=0;i<pixels.length;i++){
            const rgb=pixels[i]&0xffffff;
            let out=packedCache[rgb];
            if(!out){const r=rgb&255,g=(rgb>>>8)&255,b=rgb>>>16;
              out=(0xff000000 | sample(r,g,b,0) | (sample(r,g,b,1)<<8) | (sample(r,g,b,2)<<16))>>>0;packedCache[rgb]=out;
            }
            pixels[i]=out;
          }
        }else{
          for(let i=0;i<d.length;i+=4){const r=d[i],g=d[i+1],b=d[i+2];
            d[i]=sample(r,g,b,0);d[i+1]=sample(r,g,b,1);d[i+2]=sample(r,g,b,2);
          }
        }
        ctx.putImageData(image,x+left,y);
      }

