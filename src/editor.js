import { DEFAULT_TRANSFORM,EASING_PRESETS,motionAt,aspectDimensions,ASPECTS } from "./motion.js";
import { DEFAULT_KEY,DEFAULT_CAPTION_STYLE,compositeGreen,drawCaptions,parseCaptions,toSrt } from "./overlays.js";
import { SOUND_EFFECTS,loadSoundPCM } from "./sound-effects.js";
import { selectOfflineCodec,renderOffline,readMediaDuration,speechPCM } from "./offline-export.js";
import { classifyMedia } from "./media-types.js";
import { VS_SRC, FS_SRC } from "./shaders.js";
import { wheelToRGB, applyCPUGrade } from "./color-engine.js";
import { clipRate, clipLevel, sourceTime, durationAtNewSpeed } from "./timeline.js";
import { exportSize, recordingChoices } from "./export-config.js";

    (() => {
      "use strict";

      const FPS = 30;
      const FRAME_SEC = 1 / FPS;

      // Default Grade State
      function defaultGrade() {
        return {
          exposure: 0,
          contrast: 0,
          temperature: 0,
          tint: 0,
          saturation: 0,
          vibrance: 0,
          look: 0,
          lookIntensity: 100,
          lift: { x: 0, y: 0, m: 0 },
          gamma: { x: 0, y: 0, m: 0 },
          gain: { x: 0, y: 0, m: 0 },
          offset: { x: 0, y: 0, m: 0 }
        };
      }

      const state = {
        mode: "edit",
        assets: [],
        clips: [],
        selectedClipId: null,
        currentTime: 0,
        isPlaying: false,
        isExporting: false,
        pxPerSec: 80,
        snap: true,
        locked: false,
        splitEnabled: false,
        splitX: 0.5,
        grade: defaultGrade(),
        captions: [], sfx: [], captionStyle: {...DEFAULT_CAPTION_STYLE}, aspect:"source",
        history: [],
        redoStack: []
      };

      // DOM References
      const els = {
        workspace: document.getElementById("workspace"),
        leftPanel: document.getElementById("leftPanel"),
        rightPanel: document.getElementById("rightPanel"),
        toggleLeftBtn: document.getElementById("toggleLeftBtn"),
        toggleRightBtn: document.getElementById("toggleRightBtn"),
        importBtn: document.getElementById("importBtn"),
        fileInput: document.getElementById("fileInput"),
        undoBtn: document.getElementById("undoBtn"),
        redoBtn: document.getElementById("redoBtn"),
        modeEditBtn: document.getElementById("modeEditBtn"),
        modeColorBtn: document.getElementById("modeColorBtn"),
        gpuBadge: document.getElementById("gpuBadge"),
        themeToggleBtn: document.getElementById("themeToggleBtn"),
        exportOpenBtn: document.getElementById("exportOpenBtn"),
        mediaDropzone: document.getElementById("mediaDropzone"),
        mediaList: document.getElementById("mediaList"),
        monitorFrame: document.getElementById("monitorFrame"),
        stageDropzone: document.getElementById("stageDropzone"),
        loadSampleBtn: document.getElementById("loadSampleBtn"),
        glCanvas: document.getElementById("glCanvas"),
        splitToggleBtn: document.getElementById("splitToggleBtn"),
        fullscreenBtn: document.getElementById("fullscreenBtn"),
        resetGradeBtn: document.getElementById("resetGradeBtn"),
        unmuteBtn: document.getElementById("unmuteBtn"),
        splitDivider: document.getElementById("splitDivider"),
        tagBefore: document.getElementById("tagBefore"),
        tagAfter: document.getElementById("tagAfter"),
        colorDeck: document.getElementById("colorDeck"),
        collapseColorBtn: document.getElementById("collapseColorBtn"),
        wheelsRow: document.getElementById("wheelsRow"),
        scopeCanvas: document.getElementById("scopeCanvas"),
        statHiClip: document.getElementById("statHiClip"),
        statLoClip: document.getElementById("statLoClip"),
        statAvgIre: document.getElementById("statAvgIre"),
        splitClipBtn: document.getElementById("splitClipBtn"),
        dupClipBtn: document.getElementById("dupClipBtn"),
        delClipBtn: document.getElementById("delClipBtn"),
        snapBtn: document.getElementById("snapBtn"),
        lockBtn: document.getElementById("lockBtn"),
        stepBack10Btn: document.getElementById("stepBack10Btn"),
        stepBack1Btn: document.getElementById("stepBack1Btn"),
        playPauseBtn: document.getElementById("playPauseBtn"),
        stepFwd1Btn: document.getElementById("stepFwd1Btn"),
        stepFwd10Btn: document.getElementById("stepFwd10Btn"),
        timecodeEl: document.getElementById("timecodeEl"),
        frameEl: document.getElementById("frameEl"),
        tlModePill: document.getElementById("tlModePill"),
        zoomSlider: document.getElementById("zoomSlider"),
        timelineViewport: document.getElementById("timelineViewport"),
        timelineScroll: document.getElementById("timelineScroll"),
        timelineCanvasWrap: document.getElementById("timelineCanvasWrap"),
        fixedKeyline: document.getElementById("fixedKeyline"),
        movableKeyline: document.getElementById("movableKeyline"),
        rulerRow: document.getElementById("rulerRow"),
        rulerCanvas: document.getElementById("rulerCanvas"),
        trackV1: document.getElementById("trackV1"),
        exportModal: document.getElementById("exportModal"),
        exportCloseBtn: document.getElementById("exportCloseBtn"),
        exportCancelBtn: document.getElementById("exportCancelBtn"),
        exportStartBtn: document.getElementById("exportStartBtn"),
        expRes: document.getElementById("expRes"),
        expFps: document.getElementById("expFps"),
        expBitrate: document.getElementById("expBitrate"),
        exportProgressBox: document.getElementById("exportProgressBox"),
        exportStatusText: document.getElementById("exportStatusText"),
        exportPctText: document.getElementById("exportPctText"),
        exportProgressFill: document.getElementById("exportProgressFill"),
        videoPool: document.getElementById("videoPool"),
        toast: document.getElementById("toast")
      };

      const uid = (p) => `${p}_${globalThis.crypto?.randomUUID?.() || Math.random().toString(36).slice(2)}`;

      let toastTimer = null;
      function showToast(msg) {
        els.toast.textContent = msg;
        els.toast.classList.add("show");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => els.toast.classList.remove("show"), 2600);
      }

      function formatTimecode(sec) {
        const s = Math.max(0, sec);
        const totalFrames = Math.floor(s * FPS + 0.0001);
        const frames = totalFrames % FPS;
        const totalSec = Math.floor(totalFrames / FPS);
        const secs = totalSec % 60;
        const mins = Math.floor(totalSec / 60) % 60;
        const hrs = Math.floor(totalSec / 3600);
        const pad = (n) => String(n).padStart(2, "0");
        return `${pad(hrs)}:${pad(mins)}:${pad(secs)}:${pad(frames)}`;
      }

      function getTotalDuration() {
        if (!state.clips.length) return 0;
        return state.clips.reduce((m, c) => Math.max(m, c.start + c.duration), 0);
      }

      function getActiveClipAt(t) {
        // The uppermost (most recently placed) clip wins in an overlap.
        for (let i = state.clips.length - 1; i >= 0; i--) {
          const c = state.clips[i];
          if (t >= c.start && t < c.start + c.duration) return c;
        }
        return null;
      }

      // Undo / Redo
      function snapshot() {
        return JSON.stringify({
          clips: state.clips,
          selectedClipId: state.selectedClipId,
          grade: state.grade, captions:state.captions,sfx:state.sfx,captionStyle:state.captionStyle,aspect:state.aspect
        });
      }

      function pushHistory() {
        state.history.push(snapshot());
        if (state.history.length > 50) state.history.shift();
        state.redoStack.length = 0;
        updateHistoryButtons();
      }

      function updateHistoryButtons() {
        els.undoBtn.disabled = state.history.length === 0;
        els.redoBtn.disabled = state.redoStack.length === 0;
      }

      function restoreSnapshot(snapStr) {
        const data = JSON.parse(snapStr);
        if(state.isPlaying)setPlaying(false);
        state.clips = data.clips;
        state.selectedClipId = data.selectedClipId;
        state.grade = data.grade;
        state.captions=data.captions||[];state.sfx=data.sfx||[];state.captionStyle=data.captionStyle||{...DEFAULT_CAPTION_STYLE};state.aspect=data.aspect||"source";document.getElementById("projectAspect").value=state.aspect;
        state.currentTime = Math.min(state.currentTime, getTotalDuration());
        syncGradeControlsUI();
        renderTimeline();
        renderCurrentFrame();
      }

      els.undoBtn.addEventListener("click", () => {
        if (!state.history.length) return;
        state.redoStack.push(snapshot());
        restoreSnapshot(state.history.pop());
        updateHistoryButtons();
      });

      els.redoBtn.addEventListener("click", () => {
        if (!state.redoStack.length) return;
        state.history.push(snapshot());
        restoreSnapshot(state.redoStack.pop());
        updateHistoryButtons();
      });

      // ============================================================
      // 1. VERIFIED SINGLE-PASS WEBGL GPU COLOR PIPELINE
      // ============================================================
      let gl = null;
      let glProg = null;
      let glTex = null;
      let glUniforms = {};
      let fallback2D = null;
      const gpuCanvas=document.createElement("canvas"),keyCanvas=document.createElement("canvas"),keySubject=document.createElement("canvas"),motionCanvas=document.createElement("canvas"),motionCtx=motionCanvas.getContext("2d");
      const cpuScratch=document.createElement("canvas"),cpuScratchCtx=cpuScratch.getContext("2d",{willReadFrequently:true});

      function initWebGL() {
        try {
          fallback2D=els.glCanvas.getContext("2d",{willReadFrequently:true});
          gl = gpuCanvas.getContext("webgl", { preserveDrawingBuffer: true, antialias: false });
          if (!gl) throw new Error("WebGL context unavailable");

          const compile = (type, src) => {
            const sh = gl.createShader(type);
            gl.shaderSource(sh, src);
            gl.compileShader(sh);
            if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
              throw new Error(gl.getShaderInfoLog(sh) || "Shader compile error");
            }
            return sh;
          };

          const vs = compile(gl.VERTEX_SHADER, VS_SRC);
          const fs = compile(gl.FRAGMENT_SHADER, FS_SRC);
          glProg = gl.createProgram();
          gl.attachShader(glProg, vs);
          gl.attachShader(glProg, fs);
          gl.linkProgram(glProg);
          if (!gl.getProgramParameter(glProg, gl.LINK_STATUS)) {
            throw new Error(gl.getProgramInfoLog(glProg) || "Program link error");
          }

          gl.useProgram(glProg);
          const buf = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, buf);
          gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([
            -1, -1, 0, 1,
             1, -1, 1, 1,
            -1,  1, 0, 0,
             1,  1, 1, 0
          ]), gl.STATIC_DRAW);

          const aPos = gl.getAttribLocation(glProg, "a_pos");
          const aUv = gl.getAttribLocation(glProg, "a_uv");
          gl.enableVertexAttribArray(aPos);
          gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 16, 0);
          gl.enableVertexAttribArray(aUv);
          gl.vertexAttribPointer(aUv, 2, gl.FLOAT, false, 16, 8);

          const uNames = [
            "u_tex", "u_exposure", "u_contrast", "u_temp", "u_tint", "u_sat", "u_vib",
            "u_lift", "u_gamma", "u_gain", "u_offset", "u_look", "u_lookIntensity",
            "u_splitEnabled", "u_splitX"
          ];
          uNames.forEach((n) => { glUniforms[n] = gl.getUniformLocation(glProg, n); });

          glTex = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, glTex);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

          els.gpuBadge.textContent = "WebGL · 8-bit SDR";
          document.querySelector('#expRes option[value="2160"]').disabled=gl.getParameter(gl.MAX_TEXTURE_SIZE)<3840;
          gpuCanvas.addEventListener("webglcontextlost", (e) => {
            e.preventDefault();
            if (state.isExporting) failExport("GPU context lost; retry export in CPU mode.");
            setPlaying(false);
            gl = null;
            fallback2D=els.glCanvas.getContext("2d",{willReadFrequently:true});
            els.gpuBadge.textContent="CPU grading · 8-bit SDR";
            document.querySelector('#expRes option[value="2160"]').disabled=true;
            if(els.expRes.value==="2160")els.expRes.value="1080";
            showToast("GPU context lost. Switched to CPU grading.");
            renderCurrentFrame(true);
          }, {once:true});
        } catch (err) {
          console.error("WebGL init failed, using 2D fallback:", err);
          gl = null;
          fallback2D = els.glCanvas.getContext("2d", {willReadFrequently:true});
          els.gpuBadge.textContent = "CPU grading · 8-bit SDR";
          document.querySelector('#expRes option[value="2160"]').disabled = true;
          showToast("GPU unavailable. CPU grading active; Full HD export available.");
        }
      }

      // Scope sampling canvas
      const scopeReadCanvas = document.createElement("canvas");
      scopeReadCanvas.width = 160;
      scopeReadCanvas.height = 90;
      const scopeReadCtx = scopeReadCanvas.getContext("2d", { willReadFrequently: true });
      const scopeCtx = els.scopeCanvas.getContext("2d");
      let lastScopeTime = 0;

      function updateHistogram(force = false) {
        const now = performance.now();
        if (!force && now - lastScopeTime < 55) return;
        lastScopeTime = now;

        const w = scopeReadCanvas.width;
        const h = scopeReadCanvas.height;
        scopeReadCtx.drawImage(els.glCanvas, 0, 0, w, h);
        const data = scopeReadCtx.getImageData(0, 0, w, h).data;

        const rBins = new Uint32Array(256);
        const gBins = new Uint32Array(256);
        const bBins = new Uint32Array(256);
        let hiClip = 0, loClip = 0, ireSum = 0;
        const pxCount = w * h;

        for (let i = 0; i < data.length; i += 4) {
          const r = data[i], g = data[i + 1], b = data[i + 2];
          rBins[r]++; gBins[g]++; bBins[b]++;
          const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          ireSum += (y / 255) * 100;
          if (r >= 253 || g >= 253 || b >= 253) hiClip++;
          if (r <= 2 && g <= 2 && b <= 2) loClip++;
        }

        let maxBin = 1;
        for (let i = 4; i < 252; i++) {
          if (rBins[i] > maxBin) maxBin = rBins[i];
          if (gBins[i] > maxBin) maxBin = gBins[i];
          if (bBins[i] > maxBin) maxBin = bBins[i];
        }

        const cw = els.scopeCanvas.width;
        const ch = els.scopeCanvas.height;
        scopeCtx.fillStyle = "#07080B";
        scopeCtx.fillRect(0, 0, cw, ch);

        // Subtle grid
        scopeCtx.strokeStyle = "rgba(255,255,255,0.06)";
        scopeCtx.lineWidth = 1;
        for (let g = 1; g <= 3; g++) {
          const gx = (cw / 4) * g;
          scopeCtx.beginPath(); scopeCtx.moveTo(gx, 0); scopeCtx.lineTo(gx, ch); scopeCtx.stroke();
        }

        scopeCtx.globalCompositeOperation = "lighter";
        const drawCh = (bins, color) => {
          scopeCtx.fillStyle = color;
          scopeCtx.beginPath();
          scopeCtx.moveTo(0, ch);
          for (let i = 0; i < 256; i++) {
            const x = (i / 255) * cw;
            const norm = Math.min(1, bins[i] / (maxBin * 1.15));
            const y = ch - norm * (ch - 8);
            scopeCtx.lineTo(x, y);
          }
          scopeCtx.lineTo(cw, ch);
          scopeCtx.closePath();
          scopeCtx.fill();
        };

        drawCh(rBins, "rgba(239, 68, 68, 0.55)");
        drawCh(gBins, "rgba(34, 197, 94, 0.55)");
        drawCh(bBins, "rgba(59, 130, 246, 0.55)");
        scopeCtx.globalCompositeOperation = "source-over";

        els.statHiClip.textContent = `${((hiClip / pxCount) * 100).toFixed(1)}%`;
        els.statLoClip.textContent = `${((loClip / pxCount) * 100).toFixed(1)}%`;
        els.statAvgIre.textContent = `${(ireSum / pxCount).toFixed(1)}`;
      }

      // Procedural 12s Cinema Test Sequence
      const procCanvas = document.createElement("canvas");
      procCanvas.width = 1280;
      procCanvas.height = 720;
      const procCtx = procCanvas.getContext("2d");

      function drawProceduralFrame(t) {
        const w = procCanvas.width, h = procCanvas.height;
        const grad = procCtx.createLinearGradient(0, 0, w, h);
        const shift = Math.sin(t * 0.45) * 0.5 + 0.5;
        grad.addColorStop(0, `rgb(${Math.round(28 + shift * 30)}, ${Math.round(36 + shift * 22)}, ${Math.round(58 + shift * 28)})`);
        grad.addColorStop(0.55, `rgb(${Math.round(145 + shift * 40)}, ${Math.round(92 + shift * 25)}, ${Math.round(74 + shift * 15)})`);
        grad.addColorStop(1, `rgb(${Math.round(230 - shift * 20)}, ${Math.round(172 + shift * 25)}, ${Math.round(120 + shift * 20)})`);
        procCtx.fillStyle = grad;
        procCtx.fillRect(0, 0, w, h);

        // Moving warm sun disc
        const sunX = w * (0.22 + (t / 12) * 0.56);
        const sunY = h * (0.34 + Math.sin(t * 0.7) * 0.08);
        const sunG = procCtx.createRadialGradient(sunX, sunY, 12, sunX, sunY, 220);
        sunG.addColorStop(0, "rgba(255, 245, 225, 0.95)");
        sunG.addColorStop(0.35, "rgba(255, 190, 125, 0.55)");
        sunG.addColorStop(1, "rgba(255, 140, 90, 0)");
        procCtx.fillStyle = sunG;
        procCtx.fillRect(0, 0, w, h);

        // Architectural silhouette bars
        procCtx.fillStyle = "rgba(14, 16, 22, 0.78)";
        for (let i = 0; i < 5; i++) {
          const bx = ((i * 290 - t * 42) % (w + 260) + (w + 260)) % (w + 260) - 130;
          const bh = 160 + (i % 3) * 70;
          procCtx.fillRect(bx, h - bh, 110, bh);
        }

        // Neutral gray & skin tone calibration chips at bottom-left
        const chips = ["#181A1F", "#4A4E57", "#8C919C", "#D6D9DF", "#E5B798", "#C58C6B", "#7B4F37"];
        chips.forEach((col, i) => {
          procCtx.fillStyle = col;
          procCtx.fillRect(36 + i * 34, h - 54, 28, 22);
        });

        // Subtle timecode slate
        procCtx.fillStyle = "rgba(255,255,255,0.85)";
        procCtx.font = '600 18px "JetBrains Mono", monospace';
        procCtx.fillText(`SAMPLE CINEMA SEQUENCE  ·  ${formatTimecode(t)}`, 36, 46);
        return procCanvas;
      }

      // Render Current Frame to WebGL Canvas
      function renderCurrentFrame(forceScope = false) {
        const hasMedia = state.clips.length > 0;
        els.monitorFrame.classList.toggle("has-media", hasMedia);
        if (!hasMedia) {
          if (gl) { gl.clearColor(0,0,0,1); gl.clear(gl.COLOR_BUFFER_BIT); }
          if (fallback2D) fallback2D.clearRect(0,0,els.glCanvas.width,els.glCanvas.height);
          updateHistogram(true);
          return;
        }

        const clip = getActiveClipAt(Math.min(state.currentTime, Math.max(0, getTotalDuration() - 0.00001)));
        let sourceEl = null;
        let srcW = 1280, srcH = 720;

        if (clip) {
          const asset = state.assets.find((a) => a.id === clip.assetId);
          const localTime = sourceTime(clip,state.currentTime);
          if (asset) {
            if (asset.kind === "video" && asset.el) {
              if (!state.isPlaying && !state.isExporting) {
                requestVideoSeek(asset, localTime);
              }
              if (asset.el.readyState >= 2 && asset.el.videoWidth > 0) {
                sourceEl = asset.el;
                srcW = asset.el.videoWidth;
                srcH = asset.el.videoHeight;
              }
            } else if (asset.kind === "image" && asset.el) {
              sourceEl = asset.el;
              srcW = asset.el.naturalWidth || 1280;
              srcH = asset.el.naturalHeight || 720;
            } else if (asset.kind === "procedural") {
              sourceEl = drawProceduralFrame(localTime);
              srcW = 1280;
              srcH = 720;
            }
          }
        }

        // Resize canvas only when source aspect/size changes (unless exporting at fixed size)
        if (!state.isExporting) {
          const limit = gl ? Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE)) : 1280;
          const scale = gl ? Math.min(1,limit/Math.max(srcW,srcH)) : Math.min(1,1280/srcW,720/srcH);
          const baseW=Math.max(2,Math.round(srcW*scale)),baseH=Math.max(2,Math.round(srcH*scale));
          const d=aspectDimensions(state.aspect,baseW,baseH);
          const fitPreview=Math.min(1,limit/Math.max(d.width,d.height));
          const w=Math.max(2,Math.round(d.width*fitPreview)),h=Math.max(2,Math.round(d.height*fitPreview));
          if (els.glCanvas.width !== w || els.glCanvas.height !== h) {
            els.glCanvas.width = w; els.glCanvas.height = h;
          }
        }
        const cw = els.glCanvas.width, ch = els.glCanvas.height;
        const fit = clip?.transform?.fit==="cover"?Math.max(cw/srcW,ch/srcH):Math.min(cw/srcW,ch/srcH);
        const dw = Math.max(1, Math.round(srcW*fit)), dh = Math.max(1, Math.round(srcH*fit));
        const x = Math.floor((cw-dw)/2), y = Math.floor((ch-dh)/2);

        if(sourceEl&&clip?.chroma?.enabled){
          const kw=Math.max(1,Math.min(srcW,dw)),kh=Math.max(1,Math.min(srcH,dh));
          const bg=state.assets.find(a=>a.id===clip.chroma.backgroundAssetId&&a.kind==="image")?.el;
          sourceEl=compositeGreen(sourceEl,kw,kh,{...DEFAULT_KEY,...clip.chroma},bg,keyCanvas,keySubject);
        }
        if (gl && glProg) {
          if(gpuCanvas.width!==cw||gpuCanvas.height!==ch){gpuCanvas.width=cw;gpuCanvas.height=ch;}
          gl.clearColor(0, 0, 0, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
          if (!sourceEl) {fallback2D.fillStyle="#000";fallback2D.fillRect(0,0,cw,ch);if(!state.isExporting||forceScope)updateHistogram(forceScope);drawCaptions(fallback2D,state.captions,state.captionStyle,state.currentTime);return;}
          gl.viewport(x, y, dw, dh);

          gl.useProgram(glProg);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, glTex);
          try {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sourceEl);
          } catch (err) {
            if (state.isExporting) failExport("Unable to upload a decoded frame to the GPU");
            return;
          }

          const g = state.grade;
          const liftRGB = wheelToRGB(g.lift, 0.32);
          const gammaRGB = wheelToRGB(g.gamma, 0.55);
          const gainRGB = wheelToRGB(g.gain, 0.55);
          const offsetRGB = wheelToRGB(g.offset, 0.28);

          gl.uniform1i(glUniforms.u_tex, 0);
          gl.uniform1f(glUniforms.u_exposure, g.exposure);
          gl.uniform1f(glUniforms.u_contrast, g.contrast / 100);
          gl.uniform1f(glUniforms.u_temp, g.temperature / 100);
          gl.uniform1f(glUniforms.u_tint, g.tint / 100);
          gl.uniform1f(glUniforms.u_sat, g.saturation / 100);
          gl.uniform1f(glUniforms.u_vib, g.vibrance / 100);
          gl.uniform3fv(glUniforms.u_lift, liftRGB);
          gl.uniform3fv(glUniforms.u_gamma, gammaRGB);
          gl.uniform3fv(glUniforms.u_gain, gainRGB);
          gl.uniform3fv(glUniforms.u_offset, offsetRGB);
          gl.uniform1f(glUniforms.u_look, g.look);
          gl.uniform1f(glUniforms.u_lookIntensity, g.lookIntensity / 100);
          gl.uniform1f(glUniforms.u_splitEnabled, (!state.isExporting && state.splitEnabled) ? 1.0 : 0.0);
          gl.uniform1f(glUniforms.u_splitX, state.splitX);

          gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
          fallback2D.clearRect(0,0,cw,ch);fallback2D.drawImage(gpuCanvas,0,0);
        } else if (fallback2D) {
          fallback2D.fillStyle = "#000";
          fallback2D.fillRect(0, 0, els.glCanvas.width, els.glCanvas.height);
          if (sourceEl) {
            // Grade at source resolution when it is below the requested output dimensions;
            // do not burn CPU resampling every upscaled pixel.
            const cw=Math.max(1,Math.min(srcW,dw)),ch=Math.max(1,Math.min(srcH,dh));
            if(cpuScratch.width!==cw||cpuScratch.height!==ch){cpuScratch.width=cw;cpuScratch.height=ch;}
            cpuScratchCtx.drawImage(sourceEl,0,0,cw,ch);
            applyCPUGrade(cpuScratchCtx,0,0,cw,ch,state.grade,(!state.isExporting&&state.splitEnabled)?state.splitX:0);
            fallback2D.drawImage(cpuScratch,x,y,dw,dh);
          }
        }

        if(clip?.transform&&fallback2D){
          const local=Math.max(0,state.currentTime-clip.start),m=motionAt(clip.transform,local,clip.duration);
          if(m.scale!==1||m.x!==0||m.y!==0||m.angle!==0||m.opacity!==1||m.flipX||m.flipY){
            if(motionCanvas.width!==cw||motionCanvas.height!==ch){motionCanvas.width=cw;motionCanvas.height=ch;}
            motionCtx.clearRect(0,0,cw,ch);motionCtx.drawImage(els.glCanvas,0,0);
            fallback2D.fillStyle="#000";fallback2D.fillRect(0,0,cw,ch);fallback2D.save();
            fallback2D.translate(cw/2+m.x*cw,ch/2+m.y*ch);fallback2D.rotate(m.angle);
            fallback2D.scale(m.scale*(m.flipX?-1:1),m.scale*(m.flipY?-1:1));fallback2D.globalAlpha=m.opacity;
            fallback2D.drawImage(motionCanvas,-cw/2,-ch/2);fallback2D.restore();
          }
        }
        if(!state.isExporting||forceScope)updateHistogram(forceScope);
        if(fallback2D)drawCaptions(fallback2D,state.captions,state.captionStyle,state.currentTime);
      }

      // ============================================================
      // 2. ROCK-SOLID VIDEO IMPORT, SEEK COALESCING & PLAYBACK
      // ============================================================
      async function resolveVideoDuration(vid,file,cb) {
        if(Number.isFinite(vid.duration)&&vid.duration>0){cb(vid.duration);return;}
        // Read WebM packet timing without inventing a duration or seeking to infinity.
        try{const d=await readMediaDuration(file);cb(d);}
        catch(_){
          let done=false;
          const finish=()=>{if(done)return;done=true;clearTimeout(timer);vid.removeEventListener("durationchange",onFix);try{vid.currentTime=0;}catch(_){}cb(Number.isFinite(vid.duration)?vid.duration:NaN);};
          const onFix=()=>{if(Number.isFinite(vid.duration)&&vid.duration>0)finish();};
          const timer=setTimeout(finish,5000);
          vid.addEventListener("durationchange",onFix);
          try{vid.currentTime=1e101;}catch(_){finish();}
        }
      }

      function bindVideoDecoder(asset) {
        const vid = asset.el;
        if (!vid || asset._bound) return;
        asset._bound = true;
        asset._isSeeking = false;
        asset._pendingSeekTime = null;
        asset._seekWatchdog = null;

        const onFrameReady = () => {
          if (!state.isExporting) renderCurrentFrame(true);
        };

        vid.addEventListener("loadeddata", onFrameReady);
        vid.addEventListener("canplay", onFrameReady);
        vid.addEventListener("seeked", () => {
          clearTimeout(asset._seekWatchdog);
          asset._isSeeking = false;
          if (!state.isExporting) renderCurrentFrame(true);
          if (!state.isPlaying && asset._pendingSeekTime !== null) {
            const nextT = asset._pendingSeekTime;
            asset._pendingSeekTime = null;
            if (Math.abs(vid.currentTime - nextT) > 0.004) {
              issueSeek(asset, nextT);
            }
          }
        });

        if (typeof vid.requestVideoFrameCallback === "function") {
          const onVFC = () => {
            if (state.isPlaying && !state.isExporting) renderCurrentFrame(false);
            vid.requestVideoFrameCallback(onVFC);
          };
          vid.requestVideoFrameCallback(onVFC);
        }
      }

      function issueSeek(asset, targetTime) {
        const vid = asset.el;
        if (!vid || vid.readyState < 1) return;
        asset._isSeeking = true;
        clearTimeout(asset._seekWatchdog);
        asset._seekWatchdog = setTimeout(() => {
          asset._isSeeking = false;
          if (!state.isPlaying && !state.isExporting) renderCurrentFrame(true);
        }, 250);
        try {
          vid.currentTime = targetTime;
        } catch (_) {
          clearTimeout(asset._seekWatchdog);
          asset._isSeeking = false;
        }
      }

      function requestVideoSeek(asset, targetTime) {
        const vid = asset.el;
        if (!vid || vid.readyState < 1) return;
        const maxDur = Number.isFinite(vid.duration) && vid.duration > 0 ? vid.duration : targetTime + 1;
        const clamped = Math.max(0, Math.min(Math.max(0, maxDur - 0.004), targetTime));

        if (asset._isSeeking || vid.seeking) {
          asset._pendingSeekTime = clamped;
          return;
        }
        asset._pendingSeekTime=null;
        if (Math.abs(vid.currentTime - clamped) > 0.004 || vid.readyState < 2) {
          issueSeek(asset, clamped);
        }
      }

      // Separate detached clone <video> for filmstrip extraction
      function extractFilmstrip(url, duration, onDone) {
        const v = document.createElement("video");
        v.muted = true;
        v.playsInline = true;
        v.preload = "auto";
        const count = Math.min(16, Math.max(4, Math.ceil(duration / 1.5)));
        const frames = [];
        const c = document.createElement("canvas");
        c.width = 128;
        c.height = 72;
        const ctx = c.getContext("2d");
        let idx = 0, finished = false;
        let timer;
        const cleanup = () => {
          if (finished) return;
          finished = true; clearTimeout(timer);
          v.onloadeddata = null;
          v.onseeked = null;
          v.onerror = null;
          v.pause();
          v.removeAttribute("src");
          v.load();
          onDone(frames);
        };

        const grab = () => {
          if (idx >= count) { cleanup(); return; }
          const t = Math.min(Math.max(0.05, (idx / count) * duration), Math.max(0.05, duration - 0.05));
          try { v.currentTime = t; } catch (_) { cleanup(); }
        };

        v.onloadeddata = () => grab();
        v.onseeked = () => {
          if (v.videoWidth > 0) {
            ctx.drawImage(v, 0, 0, 128, 72);
            frames.push(c.toDataURL("image/jpeg", 0.62));
          }
          idx++;
          grab();
        };
        v.onerror = cleanup;
        timer = setTimeout(cleanup, 15000);
        v.src = url;
      }

      function addAssetToTimeline(asset) {
        pushHistory();
        const start = getTotalDuration();
        const clip = {
          id: uid("clip"),
          assetId: asset.id,
          name: asset.name,
          start,
          duration: asset.duration,
          sourceOffset: 0, speed: 1, volume: 1, muted: false
        };
        state.clips.push(clip);
        state.selectedClipId = clip.id;
        renderTimeline();
        syncPlayheadUI();
        renderCurrentFrame(true);
      }

      const mediaUrls = new Set();
      function releaseMediaURL(url) { URL.revokeObjectURL(url); mediaUrls.delete(url); }
      window.addEventListener("pagehide", (e) => {
        if (!e.persisted) mediaUrls.forEach(url => URL.revokeObjectURL(url));
      });
      function handleFiles(fileList) {
        const files = Array.from(fileList || []);
        if (!files.length) return;

        files.forEach(async (file) => {
          let kind;
          try{kind=await classifyMedia(file);}catch(_){showToast("Cannot read "+file.name);return;}
          const isVideo=kind==="video",isImage=kind==="image";
          if ((!isVideo && !isImage) || !file.size) { showToast("Unsupported or empty file: " + file.name); return; }
          const url = URL.createObjectURL(file);
          mediaUrls.add(url);
          if (isVideo) {
            const vid = document.createElement("video");
            vid.playsInline = true;
            vid.setAttribute("playsinline", "");
            vid.preload = "auto";
            els.videoPool.appendChild(vid);
            vid.addEventListener("error", () => {
              showToast("Cannot decode " + file.name + ". Try MP4 (H.264) or WebM.");
              state.clips = state.clips.filter(c => c.assetId !== asset.id);
              state.assets = state.assets.filter(a => a !== asset);
              state.currentTime = Math.min(state.currentTime,getTotalDuration());
              vid.remove(); releaseMediaURL(url);
              renderMediaLibrary(); renderTimeline(); renderCurrentFrame(true);
            }, {once:true});

            const asset = {
              id: uid("asset"),
              name: file.name,
              kind: "video",
              file, url,
              el: vid,
              duration: 0,
              thumb: "",
              strip: []
            };
            bindVideoDecoder(asset);

            vid.addEventListener("loadedmetadata", () => {
              resolveVideoDuration(vid,file, (realDur) => {
                if (!(Number.isFinite(realDur) && realDur > 0) || !vid.videoWidth) {
                  showToast("Unable to read video duration or decode video track: " + file.name);
                  vid.remove(); releaseMediaURL(url); return;
                }
                asset.duration = realDur;
                const wasEmpty = state.clips.length === 0;
                state.assets.unshift(asset);
                renderMediaLibrary();

                // Force immediate Frame 0 decode
                if (vid.readyState < 2) {
                  issueSeek(asset, 0.001);
                }

                if (wasEmpty) {
                  state.currentTime = 0;
                  addAssetToTimeline(asset);
                } else {
                  showToast(`Imported ${file.name} (${asset.duration.toFixed(1)}s)`);
                }

                // Extract filmstrip in background using detached clone
                setTimeout(() => {
                  extractFilmstrip(url, asset.duration, (frames) => {
                    asset.strip = frames;
                    if (frames.length) asset.thumb = frames[0];
                    renderMediaLibrary();
                    renderTimeline();
                  });
                }, 150);
              });
            }, { once: true });

            vid.src = url;
            vid.load();
          } else if (isImage) {
            const img = new Image();
            img.onload = () => {
              const asset = {
                id: uid("asset"),
                name: file.name,
                kind: "image",
                file, url,
                el: img,
                duration: 5.0,
                thumb: url,
                strip: [url]
              };
              const wasEmpty = state.clips.length === 0;
              state.assets.unshift(asset);
              renderMediaLibrary();
              if (wasEmpty) {
                state.currentTime = 0;
                addAssetToTimeline(asset);
              } else {
                showToast(`Imported ${file.name} (5.0s)`);
              }
            };
            img.onerror = () => { releaseMediaURL(url); showToast("Cannot decode image: " + file.name); };
            img.src = url;
          }
        });
      }

      function renderMediaLibrary() {
        els.mediaList.innerHTML = "";syncEffects();
        state.assets.forEach((asset) => {
          const card = document.createElement("div");
          card.className = "media-card";
          const thumbSrc = asset.thumb || "";
          const thumb = document.createElement(thumbSrc ? "img" : "div");
          thumb.className = "media-thumb";
          if (thumbSrc) { thumb.src=thumbSrc; thumb.alt=""; }
          card.appendChild(thumb);
          const meta=document.createElement("div"); meta.className="media-meta";
          const info=document.createElement("div"); info.className="media-info";
          const name=document.createElement("div"); name.className="media-name";
          name.textContent=asset.name; name.title=asset.name;
          const duration=document.createElement("div"); duration.className="media-dur mono";
          duration.textContent=asset.duration.toFixed(1)+"s";
          info.append(name,duration);
          const add=document.createElement("button"); add.className="btn-ghost";
          add.style.cssText="height:24px;padding:0 8px;font-size:11px"; add.textContent="+ Add";
          add.addEventListener("click", () => addAssetToTimeline(asset));
          meta.append(info,add); card.appendChild(meta);
          els.mediaList.appendChild(card);
        });
      }

      // Load Sample 12s Procedural Sequence
      els.loadSampleBtn.addEventListener("click", () => {
        drawProceduralFrame(2.5);
        const thumb = procCanvas.toDataURL("image/jpeg", 0.72);
        const strip = [];
        for (let i = 0; i < 8; i++) {
          drawProceduralFrame((i / 8) * 12);
          strip.push(procCanvas.toDataURL("image/jpeg", 0.55));
        }
        const asset = {
          id: uid("asset"),
          name: "Sample Cinema Sequence",
          kind: "procedural",
          el: null,
          duration: 12.0,
          thumb,
          strip
        };
        state.assets.unshift(asset);
        state.currentTime = 0;
        renderMediaLibrary();
        addAssetToTimeline(asset);
        showToast("Loaded 12.0s Sample Cinema Sequence");
      });

      // Playback Engine
      let activePlayingClipId = null;
      let lastRafTs = performance.now();

      let audioContext = null, exportBus = null, monitorBus = null;
      let effectNodes=[],effectGeneration=0;
      function stopEffects(){effectGeneration++;for(const n of effectNodes){try{n.stop();}catch(_){}}effectNodes=[];}
      async function makeEffectBuffer(sound){
        const pcm=await loadSoundPCM(sound,audioContext.sampleRate);const buffer=audioContext.createBuffer(1,pcm.length,audioContext.sampleRate);
        buffer.copyToChannel(pcm,0);return buffer;
      }
      async function scheduleEffects(){
        stopEffects();if(!state.sfx.length)return;
        ensureAudioGraph();const token=effectGeneration;
        const sounds=await Promise.all(state.sfx.map(async effect=>({effect,buffer:await makeEffectBuffer(effect.sound)})));
        if(token!==effectGeneration||!state.isPlaying&&!state.isExporting)return;
        const now=audioContext.currentTime+.025,total=getTotalDuration(),head=state.currentTime;
        for(const {effect,buffer} of sounds){
          const spec=SOUND_EFFECTS.find(x=>x.id===effect.sound);if(!spec)continue;
          const end=Math.min(total,effect.start+buffer.duration);if(end<=head)continue;
          const offset=Math.max(0,head-effect.start),duration=end-Math.max(head,effect.start);
          if(duration<=0)continue;
          const node=audioContext.createBufferSource(),gain=audioContext.createGain();node.buffer=buffer;
          gain.gain.value=effect.volume;node.connect(gain);gain.connect(monitorBus);gain.connect(exportBus);
          node.start(now+Math.max(0,effect.start-head),offset,duration);effectNodes.push(node);
        }
      }
      let auditionNode=null;
      async function auditionSound(sound){
        try{ensureAudioGraph();await audioContext.resume();const buffer=await makeEffectBuffer(sound);
          try{auditionNode?.stop();}catch(_){}const node=audioContext.createBufferSource(),gain=audioContext.createGain();
          auditionNode=node;node.buffer=buffer;gain.gain.value=.7;node.connect(gain);gain.connect(audioContext.destination);node.start();
        }catch(err){showToast("Sound preview unavailable: "+err.message);}
      }
      function ensureAudioGraph() {
        if (audioContext) return;
        const Context = window.AudioContext || window.webkitAudioContext;
        if (!Context) throw new Error("Web Audio is unavailable");
        audioContext = new Context();
        monitorBus = audioContext.createGain();
        monitorBus.connect(audioContext.destination);
        exportBus = audioContext.createMediaStreamDestination();
      }
      function routeAudio(asset) {
        if (asset.audioSource) return;
        const source = audioContext.createMediaElementSource(asset.el);
        const gain = audioContext.createGain();
        gain.gain.value=0;
        source.connect(gain); gain.connect(monitorBus); gain.connect(exportBus);
        asset.audioSource=source; asset.audioGain=gain;
      }
      function syncActiveVideosForPlay(playing, exporting = false) {
        const activeClip = getActiveClipAt(state.currentTime);
        if (monitorBus) monitorBus.gain.value = exporting ? 0 : 1;
        state.assets.forEach((asset) => {
          if (asset.kind !== "video" || !asset.el) return;
          const vid = asset.el;
          const active = playing && activeClip && activeClip.assetId === asset.id;
          const level=active?clipLevel(activeClip):0;
          if (asset.audioGain) asset.audioGain.gain.value=level;
          if (active) {
            const target = sourceTime(activeClip,state.currentTime);
            vid.playbackRate=clipRate(activeClip); vid.preservesPitch=false; vid.volume=asset.audioGain?1:level;
            if (Math.abs(vid.currentTime-target)>0.08) try { vid.currentTime=target; } catch (_) {}
            // Export audio is routed to the recorder, not the speakers.
            vid.muted=exporting ? !asset.audioGain : false;
            vid.play().catch(err => {
              if (state.isExporting) { failExport("Video playback blocked: "+err.message); return; }
              if (!state.isPlaying) return;
              vid.muted=true; els.unmuteBtn.classList.add("show");
              vid.play().catch(() => { setPlaying(false); showToast("Playback unavailable. Try another video."); });
            });
          } else {
            vid.pause(); asset._pendingSeekTime=null;
            clearTimeout(asset._seekWatchdog); asset._isSeeking=false;
          }
        });
      }
      els.unmuteBtn.addEventListener("click", async () => {
        try { if (audioContext?.state==="suspended") await audioContext.resume(); } catch (_) {}
        state.assets.forEach(a=>{if(a.kind==="video"&&a.el) a.el.muted=false;});
        els.unmuteBtn.classList.remove("show");
      });

      function setPlaying(play) {
        const total = getTotalDuration();
        if (play && total <= 0) return;
        state.isPlaying = play;
        if (play && audioContext?.state==="suspended") audioContext.resume().catch(()=>{});
        if (play && state.currentTime >= total - 0.03) state.currentTime = 0;
        activePlayingClipId = play ? getActiveClipAt(state.currentTime)?.id || null : null;
        els.playPauseBtn.textContent = play ? "Pause" : "Play";
        syncActiveVideosForPlay(play);
        if(play&&state.sfx.length){try{ensureAudioGraph();audioContext.resume().then(()=>{if(state.isPlaying)return scheduleEffects();}).catch(e=>showToast("Sound playback unavailable: "+e.message));}catch(err){showToast("Audio effects unavailable: "+err.message);}}
        if (!play) {stopEffects();renderCurrentFrame(true);}
      }

      function rafLoop(now) {
        const dt = Math.min(0.1, (now - lastRafTs) / 1000);
        lastRafTs = now;

        if (state.isPlaying && !state.isExporting) {
          const total = getTotalDuration();
          const clip = getActiveClipAt(state.currentTime);
          let droveFromVideo = false;

          if (clip) {
            const asset = state.assets.find((a) => a.id === clip.assetId);
            if (asset && asset.kind === "video" && asset.el && !asset.el.paused && !asset.el.ended && asset.el.readyState >= 2) {
              const vt = clip.start + (asset.el.currentTime - clip.sourceOffset)/clipRate(clip);
              if (Number.isFinite(vt) && vt >= clip.start - 0.05 && vt <= clip.start + clip.duration + 0.08) {
                state.currentTime = Math.min(clip.start + clip.duration, Math.max(clip.start, vt));
                droveFromVideo = true;
              }
            }
          }
          if (!droveFromVideo) state.currentTime += dt;

          if (state.currentTime >= total) {
            state.currentTime = total;
            setPlaying(false);
          } else {
            const curClip = getActiveClipAt(state.currentTime);
            const curId = curClip ? curClip.id : null;
            if (curId !== activePlayingClipId) {
              activePlayingClipId = curId;
              syncActiveVideosForPlay(true);
            }
          }

          syncPlayheadUI();
          renderCurrentFrame(false);
        }
        requestAnimationFrame(rafLoop);
      }

      // ============================================================
      // 3. HORIZONTAL COLOR LAB (4-WAY WHEELS + SLIDERS)
      // ============================================================
      const wheelConfigs = [
        { key: "lift", label: "Lift" },
        { key: "gamma", label: "Gamma" },
        { key: "gain", label: "Gain" },
        { key: "offset", label: "Offset" }
      ];
      const wheelDrawers = {};

      function buildColorWheels() {
        els.wheelsRow.innerHTML = "";
        wheelConfigs.forEach(({ key, label }) => {
          const card = document.createElement("div");
          card.className = "wheel-card";
          card.innerHTML = `
            <span class="wheel-label" title="Double-click to reset">${label}</span>
            <canvas class="wheel-canvas" width="82" height="82"></canvas>
            <input class="wheel-master" type="range" min="-1" max="1" step="0.01" value="0" title="${label} Master" />
          `;
          const canvas = card.querySelector("canvas");
          canvas.tabIndex=0; canvas.setAttribute("aria-label",label+" color wheel. Arrow keys adjust color, Home resets.");
          canvas.setAttribute("role","group");
          const ctx = canvas.getContext("2d");
          const slider = card.querySelector("input");
          const lbl = card.querySelector(".wheel-label");

          const draw = () => {
            const w = canvas.width, h = canvas.height, r = w / 2 - 2, cx = w / 2, cy = h / 2;
            ctx.clearRect(0, 0, w, h);

            // Subtle neutral color ring
            for (let a = 0; a < 360; a += 4) {
              const rad = (a * Math.PI) / 180;
              ctx.beginPath();
              ctx.moveTo(cx, cy);
              ctx.arc(cx, cy, r, rad, rad + 0.09);
              ctx.closePath();
              ctx.fillStyle = `hsla(${a}, 62%, 52%, 0.22)`;
              ctx.fill();
            }

            // Crosshair
            ctx.strokeStyle = "rgba(156,163,175,0.35)";
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy);
            ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r);
            ctx.stroke();

            // Puck
            const st = state.grade[key];
            const px = cx + st.x * (r - 6);
            const py = cy + st.y * (r - 6);
            ctx.beginPath();
            ctx.arc(px, py, 5, 0, Math.PI * 2);
            ctx.fillStyle = "#FFFFFF";
            ctx.fill();
            ctx.lineWidth = 1.5;
            ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim();
            ctx.stroke();
          };

          wheelDrawers[key] = { draw, slider };

          const updateFromPointer = (e) => {
            const rect = canvas.getBoundingClientRect();
            const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
            const ny = ((e.clientY - rect.top) / rect.height) * 2 - 1;
            const dist = Math.hypot(nx, ny);
            const clamped = dist > 1 ? 1 / dist : 1;
            state.grade[key].x = nx * clamped;
            state.grade[key].y = ny * clamped;
            draw();
            renderCurrentFrame(false);
          };

          canvas.addEventListener("pointerdown", (e) => {
            pushHistory();
            canvas.setPointerCapture(e.pointerId);
            updateFromPointer(e);
            const onMove = (ev) => updateFromPointer(ev);
            const onUp = () => {
              canvas.removeEventListener("pointermove", onMove);
              canvas.removeEventListener("pointerup", onUp);
              renderCurrentFrame(true);
            };
            canvas.addEventListener("pointermove", onMove);
            canvas.addEventListener("pointerup", onUp);
          });

          const resetWheel = () => {
            pushHistory();
            state.grade[key] = { x: 0, y: 0, m: 0 };
            slider.value = "0";
            draw();
            renderCurrentFrame(true);
          };

          canvas.addEventListener("keydown", e=>{
            const d={ArrowLeft:[-.05,0],ArrowRight:[.05,0],ArrowUp:[0,-.05],ArrowDown:[0,.05]}[e.key];
            if(e.key==="Home"){e.preventDefault();e.stopPropagation();resetWheel();return;}
            if(!d)return;
            e.preventDefault();e.stopPropagation();pushHistory();
            const w=state.grade[key]; let x=w.x+d[0],y=w.y+d[1],r=Math.max(1,Math.hypot(x,y));
            w.x=x/r;w.y=y/r;draw();renderCurrentFrame(true);
          });
          canvas.addEventListener("dblclick", resetWheel);
          lbl.addEventListener("dblclick", resetWheel);
          slider.addEventListener("pointerdown", () => pushHistory());
          slider.addEventListener("keydown", e=>{if(e.key.startsWith("Arrow")||e.key==="Home"||e.key==="End")pushHistory();});
          slider.addEventListener("input", () => {
            state.grade[key].m = parseFloat(slider.value);
            renderCurrentFrame(false);
          });
          slider.addEventListener("dblclick", () => {
            pushHistory();
            state.grade[key].m = 0;
            slider.value = "0";
            renderCurrentFrame(true);
          });

          draw();
          els.wheelsRow.appendChild(card);
        });
      }

      const sliderDefs = [
        { id: "slExposure", valId: "valExposure", key: "exposure", fmt: (v) => v.toFixed(2), def: 0 },
        { id: "slContrast", valId: "valContrast", key: "contrast", fmt: (v) => String(Math.round(v)), def: 0 },
        { id: "slTemperature", valId: "valTemperature", key: "temperature", fmt: (v) => String(Math.round(v)), def: 0 },
        { id: "slTint", valId: "valTint", key: "tint", fmt: (v) => String(Math.round(v)), def: 0 },
        { id: "slSaturation", valId: "valSaturation", key: "saturation", fmt: (v) => String(Math.round(v)), def: 0 },
        { id: "slVibrance", valId: "valVibrance", key: "vibrance", fmt: (v) => String(Math.round(v)), def: 0 },
        { id: "slLookIntensity", valId: "valLookIntensity", key: "lookIntensity", fmt: (v) => `${Math.round(v)}%`, def: 100 }
      ];

      function syncGradeControlsUI() {
        sliderDefs.forEach((d) => {
          const inp = document.getElementById(d.id);
          const out = document.getElementById(d.valId);
          inp.value = String(state.grade[d.key]);
          out.textContent = d.fmt(state.grade[d.key]);
        });
        document.getElementById("lookSelect").value = String(state.grade.look);
        wheelConfigs.forEach(({ key }) => {
          if (wheelDrawers[key]) {
            wheelDrawers[key].slider.value = String(state.grade[key].m);
            wheelDrawers[key].draw();
          }
        });
      }

      sliderDefs.forEach((d) => {
        const inp = document.getElementById(d.id);
        const out = document.getElementById(d.valId);
        inp.addEventListener("pointerdown", () => pushHistory());
        inp.addEventListener("keydown", e=>{if(e.key.startsWith("Arrow")||e.key==="Home"||e.key==="End")pushHistory();});
        inp.addEventListener("input", () => {
          const v = parseFloat(inp.value);
          state.grade[d.key] = v;
          out.textContent = d.fmt(v);
          renderCurrentFrame(false);
        });
        inp.addEventListener("change", () => renderCurrentFrame(true));
        inp.addEventListener("dblclick", () => {
          pushHistory();
          state.grade[d.key] = d.def;
          syncGradeControlsUI();
          renderCurrentFrame(true);
        });
      });

      document.querySelectorAll("[data-reset]").forEach((lbl) => {
        lbl.addEventListener("dblclick", () => {
          const key = lbl.getAttribute("data-reset");
          const defObj = sliderDefs.find((d) => d.key === key);
          if (!defObj) return;
          pushHistory();
          state.grade[key] = defObj.def;
          syncGradeControlsUI();
          renderCurrentFrame(true);
        });
      });

      document.getElementById("lookSelect").addEventListener("change", (e) => {
        pushHistory();
        state.grade.look = parseInt(e.target.value, 10) || 0;
        renderCurrentFrame(true);
      });

      els.resetGradeBtn.addEventListener("click", () => {
        pushHistory();
        state.grade = defaultGrade();
        syncGradeControlsUI();
        renderCurrentFrame(true);
        showToast("Color grade reset");
      });

      // Before / After Split Wipe
      function updateSplitUI() {
        els.splitToggleBtn.classList.toggle("active", state.splitEnabled);
        els.splitDivider.classList.toggle("active", state.splitEnabled);
        els.tagBefore.classList.toggle("show", state.splitEnabled);
        els.tagAfter.classList.toggle("show", state.splitEnabled);
        els.splitDivider.style.left = `${state.splitX * 100}%`;
      }

      els.splitToggleBtn.addEventListener("click", () => {
        state.splitEnabled = !state.splitEnabled;
        updateSplitUI();
        renderCurrentFrame(true);
      });

      els.splitDivider.addEventListener("pointerdown", (e) => {
        e.preventDefault();
        els.splitDivider.setPointerCapture(e.pointerId);
        const onMove = (ev) => {
          const rect = els.monitorFrame.getBoundingClientRect();
          state.splitX = Math.max(0.05, Math.min(0.95, (ev.clientX - rect.left) / rect.width));
          updateSplitUI();
          renderCurrentFrame(false);
        };
        const onUp = () => {
          els.splitDivider.removeEventListener("pointermove", onMove);
          els.splitDivider.removeEventListener("pointerup", onUp);
        };
        els.splitDivider.addEventListener("pointermove", onMove);
        els.splitDivider.addEventListener("pointerup", onUp);
      });

      // ============================================================
      // 4. TRADITIONAL NLE TIMELINE (FIXED KEYLINE + LOCK MODE)
      // ============================================================
      let isProgrammaticScroll = false;
      let lastProgrammaticLeft = -Infinity;
      let spacerPx = 0;

      function getTimelineSpanSec() {
        return Math.max(30, getTotalDuration() + 12);
      }

      function renderRuler() {
        const span = getTimelineSpanSec();
        const contentW = Math.ceil(span * state.pxPerSec);
        const vpW = els.timelineViewport.clientWidth || 800;
        spacerPx = state.locked ? 0 : Math.floor(vpW / 2);
        const totalW = contentW + (state.locked ? 0 : spacerPx * 2);

        els.timelineCanvasWrap.style.width = `${totalW}px`;
        els.rulerCanvas.hidden = true;
        renderVisibleRuler();
      }

      function renderVisibleRuler() {
        const left = els.timelineScroll.scrollLeft;
        const width = els.timelineViewport.clientWidth || 800;
        const step = state.pxPerSec >= 120 ? 1 : state.pxPerSec >= 55 ? 2 : 5;
        const from = Math.max(0,Math.floor((left-spacerPx)/state.pxPerSec/step)*step);
        const to = Math.min(getTimelineSpanSec(), (left+width-spacerPx)/state.pxPerSec+step);
        const ticks = document.createDocumentFragment();
        for(let t=from;t<=to;t+=step) {
          const tick=document.createElement("span"); tick.className="ruler-tick";
          tick.style.left = (spacerPx+t*state.pxPerSec)+"px";
          tick.textContent = String(Math.floor(t/60)).padStart(2,"0")+":"+String(t%60).padStart(2,"0");
          ticks.appendChild(tick);
        }
        els.rulerRow.querySelectorAll(".ruler-tick").forEach(n=>n.remove());
        els.rulerRow.appendChild(ticks);
      }

      const clipSpeedInput=document.getElementById("clipSpeed"),clipVolumeInput=document.getElementById("clipVolume"),clipMuteBtn=document.getElementById("clipMute");
      function selectedClip(){return state.clips.find(c=>c.id===state.selectedClipId);}
      function syncInspector(){
        const c=selectedClip(), a=c?state.assets.find(x=>x.id===c.assetId):null;
        document.getElementById("clipInspectorEmpty").hidden=!!c;
        document.getElementById("clipInspectorFields").hidden=!c;
        document.getElementById("clipKind").textContent=a?.kind==="video"?"VIDEO":a?"IMAGE":"—";
        if(!c)return;
        document.getElementById("clipInspectorName").textContent=c.name;
        document.getElementById("clipStartReadout").textContent=formatTimecode(c.start);
        document.getElementById("clipLengthReadout").textContent=c.duration.toFixed(2)+"s";
        clipSpeedInput.value=String(clipRate(c)).replace(/^0\./,".");
        clipVolumeInput.value=String(Math.round((c.volume??1)*100));
        document.getElementById("clipVolumeValue").textContent=clipVolumeInput.value+"%";
        clipMuteBtn.textContent=c.muted?"Unmute clip":"Mute clip";
        clipMuteBtn.setAttribute("aria-pressed",String(!!c.muted));
        clipSpeedInput.disabled=clipVolumeInput.disabled=clipMuteBtn.disabled=state.locked||a?.kind!=="video";
      }
      function refreshClipAudio(){
        const active=getActiveClipAt(state.currentTime);
        for(const a of state.assets)if(a.kind==="video"&&active?.assetId===a.id){
          const level=clipLevel(active);if(a.audioGain)a.audioGain.gain.value=level;else a.el.volume=level;
        }
      }
      clipSpeedInput.addEventListener("change",()=>{
        const c=selectedClip(),rate=Number(clipSpeedInput.value);
        if(!c||state.locked||![.5,.75,1,1.25,1.5,2].includes(rate))return;
        if(state.isPlaying)setPlaying(false);pushHistory();
        const oldEnd=c.start+c.duration,oldDur=c.duration;
        c.duration=durationAtNewSpeed(c,rate);c.speed=rate;
        const delta=c.duration-oldDur;
        state.clips.forEach(o=>{if(o!==c&&o.start>=oldEnd-.0001)o.start=Math.max(0,o.start+delta);});
        state.currentTime=Math.min(state.currentTime,getTotalDuration());renderTimeline();renderCurrentFrame(true);
      });
      clipVolumeInput.addEventListener("pointerdown",()=>pushHistory());
      clipVolumeInput.addEventListener("keydown",e=>{if(e.key.startsWith("Arrow")||e.key==="Home"||e.key==="End")pushHistory();});
      clipVolumeInput.addEventListener("input",()=>{
        const c=selectedClip();if(!c||state.locked)return;
        c.volume=Number(clipVolumeInput.value)/100;document.getElementById("clipVolumeValue").textContent=clipVolumeInput.value+"%";refreshClipAudio();
      });
      clipMuteBtn.addEventListener("click",()=>{const c=selectedClip();if(!c||state.locked)return;pushHistory();c.muted=!c.muted;refreshClipAudio();renderTimeline();});
      document.getElementById("fitTimeline").addEventListener("click",()=>{
        const total=getTotalDuration();if(!total)return;
        state.pxPerSec=Math.max(1,Math.min(240,(els.timelineViewport.clientWidth*.9)/total));
        els.zoomSlider.min=String(Math.min(25,Math.floor(state.pxPerSec)));els.zoomSlider.value=String(Math.round(state.pxPerSec));
        renderTimeline();
      });
      document.getElementById("rippleDelete").addEventListener("click",()=>{
        const c=selectedClip();if(!c||state.locked)return;
        if(state.isPlaying)setPlaying(false);
        // Refuse ambiguous overlapping tracks instead of destroying clips.
        if(state.clips.some(x=>x!==c&&x.start<c.start+c.duration&&x.start+x.duration>c.start)){showToast("Resolve overlapping clips before ripple deleting");return;}
        pushHistory();state.clips=state.clips.filter(x=>x!==c);
        state.clips.forEach(x=>{if(x.start>=c.start+c.duration-.0001)x.start=Math.max(c.start,x.start-c.duration);});
        state.selectedClipId=state.clips[0]?.id||null;state.currentTime=Math.min(state.currentTime,getTotalDuration());
        renderTimeline();renderCurrentFrame(true);
      });
      function renderTimeline() {
        syncInspector();syncTools();
        renderRuler();
        els.trackV1.innerHTML = "";

        state.clips.forEach((clip) => {
          const asset = state.assets.find((a) => a.id === clip.assetId);
          const el = document.createElement("div");
          el.className = `tl-clip${clip.id === state.selectedClipId ? " selected" : ""}`;
          el.style.left = `${spacerPx + clip.start * state.pxPerSec}px`;
          el.style.width = `${Math.max(12, clip.duration * state.pxPerSec)}px`;

          // Filmstrip mapped proportionally
          if (asset && asset.strip && asset.strip.length) {
            const stripDiv = document.createElement("div");
            stripDiv.className = "clip-strip";
            const tiles = Math.max(1, Math.min(16, Math.round((clip.duration * state.pxPerSec) / 64)));
            for (let i = 0; i < tiles; i++) {
              const frac = (clip.sourceOffset + ((i + 0.5) / tiles) * clip.duration*clipRate(clip)) / Math.max(0.1, asset.duration);
              const idx = Math.max(0, Math.min(asset.strip.length - 1, Math.floor(frac * asset.strip.length)));
              const img = document.createElement("img");
              img.src = asset.strip[idx];
              img.draggable = false;
              stripDiv.appendChild(img);
            }
            el.appendChild(stripDiv);
          }

          const lbl = document.createElement("div");
          lbl.className = "clip-label";
          lbl.textContent = `${clip.name} (${clip.duration.toFixed(1)}s)${clipRate(clip)!==1?" · "+clipRate(clip)+"×":""}${clip.muted?" · Muted":""}`;
          el.appendChild(lbl);

          const hLeft = document.createElement("div");
          hLeft.className = "trim-handle left";
          const hRight = document.createElement("div");
          hRight.className = "trim-handle right";
          el.appendChild(hLeft);
          el.appendChild(hRight);

          // Select & Drag Clip
          el.addEventListener("pointerdown", (e) => {
            e.stopPropagation();
            if(state.isPlaying)setPlaying(false);
            state.selectedClipId = clip.id;
            renderTimeline();
            if (state.locked) return;

            const isLeft = e.target === hLeft;
            const isRight = e.target === hRight;
            const startX = e.clientX;
            const origStart = clip.start;
            const origDur = clip.duration;
            const origOff = clip.sourceOffset;
            const rate=clipRate(clip);
            const maxAssetDur = asset ? asset.duration : 9999;
            let moved = false;

            const onMove = (ev) => {
              const dxSec = (ev.clientX - startX) / state.pxPerSec;
              if (!moved && Math.abs(ev.clientX - startX) > 3) {
                pushHistory();
                moved = true;
              }
              if (!moved) return;

              if (isLeft) {
                const maxShift = origDur - 0.1;
                const minShift = Math.max(-origStart,-origOff/rate);
                const shift = Math.max(minShift, Math.min(maxShift, dxSec));
                clip.start = Math.max(0, origStart + shift);
                clip.sourceOffset = origOff + (clip.start - origStart)*rate;
                clip.duration = origDur - (clip.start - origStart);
              } else if (isRight) {
                const maxDur = asset && asset.kind === "video" ? Math.max(0.1, (maxAssetDur - origOff)/rate) : 600;
                clip.duration = Math.max(0.1, Math.min(maxDur, origDur + dxSec));
              } else {
                let nextStart = Math.max(0, origStart + dxSec);
                if (state.snap) {
                  const snapPts = [0];
                  state.clips.forEach((o) => {
                    if (o.id !== clip.id) snapPts.push(o.start, o.start + o.duration);
                  });
                  const thresh = 10 / state.pxPerSec;
                  for (const pt of snapPts) {
                    if (Math.abs(nextStart - pt) < thresh) { nextStart = pt; break; }
                    if (Math.abs(nextStart + clip.duration - pt) < thresh) { nextStart = Math.max(0, pt - clip.duration); break; }
                  }
                }
                clip.start = nextStart;
              }
              renderTimeline();
              renderCurrentFrame(false);
            };

            const onUp = () => {
              window.removeEventListener("pointermove", onMove);
              window.removeEventListener("pointerup", onUp);
              if (moved) renderCurrentFrame(true);
            };
            window.addEventListener("pointermove", onMove);
            window.addEventListener("pointerup", onUp);
          });

          els.trackV1.appendChild(el);
        });

        renderAuxTracks();syncPlayheadUI();
      }

      function syncPlayheadUI(skipScroll = false) {
        els.timecodeEl.textContent = formatTimecode(state.currentTime);
        els.frameEl.textContent = `F ${String(Math.floor(state.currentTime * FPS + 0.0001)).padStart(4, "0")}`;

        if (state.locked) {
          els.fixedKeyline.style.display = "none";
          els.movableKeyline.style.display = "block";
          els.movableKeyline.style.left = `${state.currentTime * state.pxPerSec}px`;
        } else {
          els.fixedKeyline.style.display = "block";
          els.movableKeyline.style.display = "none";
          if (!skipScroll) {
            isProgrammaticScroll = true;
            els.timelineScroll.scrollLeft = state.currentTime * state.pxPerSec;
            lastProgrammaticLeft = els.timelineScroll.scrollLeft;
            requestAnimationFrame(() => { isProgrammaticScroll = false; });
          }
        }
      }

      // Unlocked mode: scrolling slides timeframes under fixed center keyline
      els.timelineScroll.addEventListener("scroll", () => {
        renderVisibleRuler();
        if (state.locked || isProgrammaticScroll || Math.abs(els.timelineScroll.scrollLeft-lastProgrammaticLeft)<1) return;
        if (state.isPlaying) setPlaying(false);
        const maxT = Math.max(getTotalDuration(), 0);
        state.currentTime = Math.max(0, Math.min(maxT, els.timelineScroll.scrollLeft / state.pxPerSec));
        syncPlayheadUI(true);
        renderCurrentFrame(false);
      });

      // Dragging on ruler / empty track area
      els.timelineScroll.addEventListener("pointerdown", (e) => {
        if (e.target.closest(".tl-clip")) return;
        if (state.isPlaying) setPlaying(false);

        if (state.locked) {
          // Movable keyline scrub
          const scrub = (ev) => {
            const rect = els.timelineCanvasWrap.getBoundingClientRect();
            const x = Math.max(0, ev.clientX - rect.left);
            state.currentTime = Math.max(0, Math.min(getTotalDuration(), x / state.pxPerSec));
            syncPlayheadUI();
            renderCurrentFrame(false);
          };
          scrub(e);
          const onUp = () => {
            window.removeEventListener("pointermove", scrub);
            window.removeEventListener("pointerup", onUp);
            renderCurrentFrame(true);
          };
          window.addEventListener("pointermove", scrub);
          window.addEventListener("pointerup", onUp);
        } else {
          // Drag timeframes horizontally under fixed center keyline
          const startX = e.clientX;
          const startScroll = els.timelineScroll.scrollLeft;
          const onMove = (ev) => {
            const dx = ev.clientX - startX;
            els.timelineScroll.scrollLeft = Math.max(0, startScroll - dx);
          };
          const onUp = () => {
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            renderCurrentFrame(true);
          };
          window.addEventListener("pointermove", onMove);
          window.addEventListener("pointerup", onUp);
        }
      });

      // Wheel pan & Ctrl+Wheel zoom
      els.timelineScroll.addEventListener("wheel", (e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          state.pxPerSec = Math.max(25, Math.min(240, state.pxPerSec - e.deltaY * 0.15));
          els.zoomSlider.value = String(Math.round(state.pxPerSec));
          renderTimeline();
        } else if (!state.locked) {
          e.preventDefault();
          els.timelineScroll.scrollLeft += e.deltaY + e.deltaX;
        }
      }, { passive: false });

      // Step Frames
      function stepFrames(delta) {
        if (state.isPlaying) setPlaying(false);
        const total = getTotalDuration();
        state.currentTime = Math.max(0, Math.min(total, state.currentTime + delta * FRAME_SEC));
        syncPlayheadUI();
        renderCurrentFrame(true);
      }

      els.stepBack10Btn.addEventListener("click", () => stepFrames(-10));
      els.stepBack1Btn.addEventListener("click", () => stepFrames(-1));
      els.stepFwd1Btn.addEventListener("click", () => stepFrames(1));
      els.stepFwd10Btn.addEventListener("click", () => stepFrames(10));
      els.playPauseBtn.addEventListener("click", () => setPlaying(!state.isPlaying));

      // Timeline Edit Actions
      function splitSelectedClip() {
        if (state.locked) return;
        if(state.isPlaying)setPlaying(false);
        const clip = state.clips.find((c) => c.id === state.selectedClipId) || getActiveClipAt(state.currentTime);
        if (!clip) return;
        const rel = state.currentTime - clip.start;
        if (rel <= 0.08 || rel >= clip.duration - 0.08) {
          showToast("Move playhead inside a clip to split");
          return;
        }
        pushHistory();
        const second = {
          id: uid("clip"),
          assetId: clip.assetId,
          name: clip.name,
          start: state.currentTime,
          duration: clip.duration - rel,
          sourceOffset: clip.sourceOffset + rel*clipRate(clip), speed:clipRate(clip), volume:clip.volume??1, muted:!!clip.muted, chroma:clip.chroma?{...clip.chroma}:undefined,transform:clip.transform?{...clip.transform}:undefined
        };
        clip.duration = rel;
        state.clips.push(second);
        state.selectedClipId = second.id;
        renderTimeline();
        renderCurrentFrame(true);
      }

      function duplicateSelectedClip() {
        if (state.locked || !state.selectedClipId) return;
        if(state.isPlaying)setPlaying(false);
        const clip = state.clips.find((c) => c.id === state.selectedClipId);
        if (!clip) return;
        pushHistory();
        const copy = { ...clip, id: uid("clip"), start: getTotalDuration() };
        state.clips.push(copy);
        state.selectedClipId = copy.id;
        renderTimeline();
      }

      function deleteSelectedClip() {
        if (state.locked || !state.selectedClipId) return;
        if(state.isPlaying)setPlaying(false);
        pushHistory();
        state.clips = state.clips.filter((c) => c.id !== state.selectedClipId);
        state.selectedClipId = state.clips[0] ? state.clips[0].id : null;
        state.currentTime = Math.min(state.currentTime,getTotalDuration());
        renderTimeline();
        renderCurrentFrame(true);
      }

      function toggleLock() {
        state.locked = !state.locked;
        els.lockBtn.classList.toggle("active", state.locked);
        els.timelineScroll.classList.toggle("locked", state.locked);
        els.tlModePill.textContent = state.locked ? "Locked · Movable keyline" : "Fixed Keyline · Drag timeframes";
        els.splitClipBtn.disabled = state.locked;
        els.dupClipBtn.disabled = state.locked;
        els.delClipBtn.disabled = state.locked;
        document.getElementById("rippleDelete").disabled=state.locked;
        renderTimeline();
      }

      els.splitClipBtn.addEventListener("click", splitSelectedClip);
      els.dupClipBtn.addEventListener("click", duplicateSelectedClip);
      els.delClipBtn.addEventListener("click", deleteSelectedClip);
      els.snapBtn.addEventListener("click", () => {
        state.snap = !state.snap;
        els.snapBtn.classList.toggle("active", state.snap);
      });
      els.lockBtn.addEventListener("click", toggleLock);
      els.zoomSlider.addEventListener("input", () => {
        state.pxPerSec = parseFloat(els.zoomSlider.value);
        renderTimeline();
      });

      // ============================================================
      // 5. CLIENT-SIDE WEBM EXPORT
      // ============================================================
      let exportJob = null;
      const appShell = document.querySelector(".app-shell");
      function openExportModal() {
        if (!state.clips.length) { showToast("Import media or load the sample sequence first"); return; }
        if (!gl&&!fallback2D) { showToast("No rendering context available."); return; }
        if (state.isPlaying) setPlaying(false);
        const format=document.getElementById("expFormat");
        for(const name of ["webm","mp4"]) format.querySelector(`option[value="${name}"]`).disabled=typeof VideoEncoder==="undefined"&&(!window.MediaRecorder||!recordingChoices(name,true).some(t=>MediaRecorder.isTypeSupported(t)));
        if(format.selectedOptions[0]?.disabled)format.value="auto";
        const base=state.assets.find(a=>a.id===[...state.clips].sort((x,y)=>x.start-y.start)[0]?.assetId);
        const bw=base?.el?.videoWidth||base?.el?.naturalWidth||1280,bh=base?.el?.videoHeight||base?.el?.naturalHeight||720,lim=gl?gl.getParameter(gl.MAX_TEXTURE_SIZE):0;
        for(const [value,label] of [["720","720p"],["1080","1080p Full HD"],["2160","4K UHD"]]){
          const option=els.expRes.querySelector(`option[value="${value}"]`);
          try{const d=exportSize(value,bw,bh,lim,state.aspect);option.textContent=label+" ("+d.width+" × "+d.height+")";option.disabled=false;}
          catch(_){option.disabled=true;}
        }
        if(els.expRes.selectedOptions[0]?.disabled)els.expRes.value="1080";
        const mode=document.getElementById("expMode");
        const preciseAvailable=typeof VideoEncoder!=="undefined";
        mode.querySelector('option[value="precise"]').disabled=!preciseAvailable;
        if(mode.selectedOptions[0]?.disabled)mode.value="auto";
        document.getElementById("exportNote").textContent=preciseAvailable?"Precision export renders every requested frame without a realtime deadline when codecs are supported. Realtime mode is also available.":"1080p realtime export. This browser does not expose WebCodecs; slower devices may drop frames. 24 fps is recommended.";
        appShell.inert=true;
        els.exportModal.classList.add("open");
        els.exportStartBtn.focus();
      }
      function closeExportModal() {
        if (exportJob) return;
        appShell.inert=false;
        els.exportModal.classList.remove("open");
        els.exportProgressBox.style.display="none";
        els.exportOpenBtn.focus();
      }
      function finishExport(job, ok, message) {
        if (exportJob!==job) return;
        exportJob=null; state.isExporting=false;
        syncActiveVideosForPlay(false);stopEffects();
        if (monitorBus) monitorBus.gain.value=1;
        job.stream?.getVideoTracks().forEach(track=>track.stop());
        els.glCanvas.width=job.width; els.glCanvas.height=job.height;
        state.currentTime=Math.min(job.playhead,getTotalDuration());
        els.exportStartBtn.disabled=false;
        els.exportProgressBox.style.display="none";
        syncPlayheadUI(); renderCurrentFrame(true);
        closeExportModal();
        if (ok && job.chunks.length) {
          const type=job.recorder?.mimeType || job.mimeType;
          const blob=new Blob(job.chunks,{type});
          const url=URL.createObjectURL(blob);
          const a=document.createElement("a"); a.href=url;
          a.download="frameflow-export."+(type.includes("mp4")?"mp4":"webm");
          document.body.appendChild(a); a.click(); a.remove();
          setTimeout(()=>URL.revokeObjectURL(url),60000);
          showToast((job.mode==="precision"?"Precision":"Realtime")+" export complete · "+a.download);
        } else showToast(message || "Export cancelled");
      }
      function failExport(message) {
        const job=exportJob; if(!job) return;
        job.cancelled=true; job.message=message;
        if(job.offlineOutput&&!job.recorder){job.offlineOutput.cancel().catch(()=>{});finishExport(job,false,message);return;}
        if(job.recorder && job.recorder.state!=="inactive") {
          try { job.recorder.stop(); } catch (_) { finishExport(job,false,message); }
        } else finishExport(job,false,message);
      }
      els.exportOpenBtn.addEventListener("click",openExportModal);
      els.exportCloseBtn.addEventListener("click",()=>exportJob?failExport("Export cancelled"):closeExportModal());
      els.exportCancelBtn.addEventListener("click",()=>exportJob?failExport("Export cancelled"):closeExportModal());
      document.addEventListener("visibilitychange",()=>{if(document.hidden&&exportJob) failExport("Export stopped: keep the editor tab visible.");});
      window.addEventListener("keydown",e=>{if(e.key==="Escape" && els.exportModal.classList.contains("open")){e.preventDefault();exportJob?failExport("Export cancelled"):closeExportModal();}});
      function waitForVideo(asset, time) {
        return new Promise((resolve,reject)=>{
          const v=asset.el;
          let timer;
          const done=(err)=>{clearTimeout(timer);v.removeEventListener("seeked",check);v.removeEventListener("loadeddata",check);v.removeEventListener("error",error);err?reject(err):resolve();};
          const check=()=>{if(v.readyState>=2&&!v.seeking&&Math.abs(v.currentTime-time)<0.075)done();};
          const error=()=>done(new Error("Cannot decode "+asset.name));
          v.addEventListener("seeked",check);v.addEventListener("loadeddata",check);v.addEventListener("error",error);
          timer=setTimeout(()=>done(new Error("Timed out decoding "+asset.name)),8000);
          try {v.pause(); if(Math.abs(v.currentTime-time)>0.002||v.readyState<2)v.currentTime=time;check();}catch(err){done(err);}
        });
      }
      els.exportStartBtn.addEventListener("click",async()=>{
        if(exportJob||(!gl&&!fallback2D))return;
        const total=getTotalDuration(); if(!(total>0))return;
        const fps=Number(els.expFps.value)||30, bitrate=Number(els.expBitrate.value)||8000000;
        const res=els.expRes.value;
        const job={width:els.glCanvas.width,height:els.glCanvas.height,playhead:state.currentTime,cancelled:false,chunks:[]};
        exportJob=job; state.isExporting=true; els.exportStartBtn.disabled=true;
        els.exportProgressBox.style.display="flex"; els.exportStatusText.textContent="Preparing media…";
        els.exportPctText.textContent="0%";els.exportProgressFill.style.width="0%";
        try {
          const ids=new Set(state.clips.map(c=>c.assetId));
          const videos=state.assets.filter(a=>ids.has(a.id)&&a.kind==="video");
          const hasAudio=videos.length>0||state.sfx.length>0;
          if(exportJob!==job||job.cancelled)return;
          const first=[...state.clips].sort((a,b)=>a.start-b.start)[0];
          const asset=state.assets.find(a=>a.id===first.assetId);
          const w=asset?.el?.videoWidth||asset?.el?.naturalWidth||1280;
          const h=asset?.el?.videoHeight||asset?.el?.naturalHeight||720;
          const size=exportSize(res,w,h,gl?gl.getParameter(gl.MAX_TEXTURE_SIZE):0,state.aspect);
          els.glCanvas.width=size.width;els.glCanvas.height=size.height;
          const mode=document.getElementById("expMode").value;
          const format=document.getElementById("expFormat").value;
          let codec=null;
          if(mode!=="realtime"&&total<=300){
            els.exportStatusText.textContent="Checking precise codecs…";
            codec=await selectOfflineCodec({format,width:size.width,height:size.height,fps,bitrate,hasAudio});
          }
          if(exportJob!==job||job.cancelled)return;
          if(codec){
            job.mode="precision";
            const check=()=>{if(exportJob!==job||job.cancelled)throw new Error("Export cancelled");};
            const progress=(pct,label)=>{if(exportJob===job){els.exportStatusText.textContent=label;els.exportPctText.textContent=Math.round(pct)+"%";els.exportProgressFill.style.width=pct+"%";}};
            const drawFrame=async t=>{
              state.currentTime=t;
              const clip=getActiveClipAt(t),a=state.assets.find(v=>v.id===clip?.assetId);
              if(a?.kind==="video"){const target=Math.min(Math.max(0,a.duration-.004),sourceTime(clip,t));await waitForVideo(a,target);}
              check();renderCurrentFrame(false);
            };
            const result=await renderOffline({codec,canvas:els.glCanvas,fps,bitrate,total,clips:state.clips,assets:state.assets,hasAudio,job,check,drawFrame,progress,sfx:state.sfx});
            check();job.mimeType=result.mimeType;job.chunks=[result.buffer];
            finishExport(job,true);return;
          }
          if(mode==="precise")throw new Error(total>300?"Precision export supports projects up to five minutes. Use realtime for longer projects.":"Precision codecs unavailable. Select realtime or another format.");
          job.mode="realtime";
          if(!window.MediaRecorder||!els.glCanvas.captureStream)throw new Error("Browser does not support local video recording");
          if(hasAudio){
            ensureAudioGraph(); await audioContext.resume();
            if(audioContext.state!=="running")throw new Error("Audio engine could not start");
            monitorBus.gain.value=0;
            for(const a of videos) routeAudio(a);
          }
          if(exportJob!==job||job.cancelled)return;
          state.currentTime=0;
          const active=getActiveClipAt(0);
          const firstAsset=state.assets.find(a=>a.id===active?.assetId);
          if(firstAsset?.kind==="video")await waitForVideo(firstAsset,active.sourceOffset);
          if(exportJob!==job||job.cancelled)return;
          renderCurrentFrame(true);
          if(exportJob!==job||job.cancelled)return;
          job.stream=els.glCanvas.captureStream(fps);
          if(hasAudio) exportBus.stream.getAudioTracks().forEach(track=>job.stream.addTrack(track));
          let choices=recordingChoices(document.getElementById("expFormat").value,hasAudio);
          // VP8 is usually lighter in software than VP9; favor it on CPU realtime.
          if(!gl)choices=[...choices].sort((a,b)=>Number(!a.includes("vp8"))-Number(!b.includes("vp8")));
          job.mimeType=choices.find(m=>MediaRecorder.isTypeSupported(m));
          if(!job.mimeType)throw new Error("No supported recording format");
          job.recorder=new MediaRecorder(job.stream,{mimeType:job.mimeType,videoBitsPerSecond:bitrate,audioBitsPerSecond:192000});
          job.recorder.ondataavailable=e=>{if(e.data?.size&&!job.cancelled)job.chunks.push(e.data);};
          job.recorder.onerror=e=>failExport(e.error?.message||"Recorder failed");
          job.recorder.onstop=()=>finishExport(job,!job.cancelled,job.message);
          if(state.sfx.length)await Promise.all(state.sfx.map(e=>loadSoundPCM(e.sound,audioContext.sampleRate)));
          if(exportJob!==job||job.cancelled)return;
          job.recorder.start(250);
          syncActiveVideosForPlay(true,true);if(state.sfx.length)await scheduleEffects();
          els.exportStatusText.textContent="Realtime encoding · keep tab visible…";
          const wallStart=performance.now(); let lastClip=active?.id||null;
          const tick=now=>{
            if(exportJob!==job||job.cancelled)return;
            const elapsed=(now-wallStart)/1000;
            state.currentTime=Math.min(total,elapsed);
            const id=getActiveClipAt(state.currentTime)?.id||null;
            if(id!==lastClip){lastClip=id;syncActiveVideosForPlay(true,true);}
            renderCurrentFrame(false);
            if(exportJob!==job||job.cancelled)return;
            const pct=Math.min(100,Math.round(state.currentTime/total*100));
            els.exportPctText.textContent=pct+"%";els.exportProgressFill.style.width=pct+"%";
            if(elapsed>=total) {job.recorder.stop();} else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }catch(err){failExport("Export unavailable: "+err.message);}
      });

      // ============================================================
      // 6. UI EVENTS, DROPZONES, MODE SWITCHER & SHORTCUTS
      // ============================================================
      function setMode(m) {
        state.mode=m;
        for(const [name,id] of [["edit","modeEditBtn"],["color","modeColorBtn"],["effects","modeEffectsBtn"],["audio","modeAudioBtn"],["captions","modeCaptionsBtn"]]){
          const el=document.getElementById(id);el.classList.toggle("active",m===name);el.setAttribute("aria-selected",String(m===name));
        }
        els.colorDeck.classList.toggle("visible",m==="color");
        document.getElementById("clipInspector").hidden=!["edit","color"].includes(m);
        for(const name of ["effects","audio","captions"])document.getElementById(name+"Panel").hidden=m!==name;
        syncTools();
      }
      for(const name of ["edit","color","effects","audio","captions"])document.getElementById("mode"+name[0].toUpperCase()+name.slice(1)+"Btn").addEventListener("click",()=>setMode(name));
      els.collapseColorBtn.addEventListener("click", () => {
        const collapsed = els.colorDeck.classList.toggle("collapsed");
        els.collapseColorBtn.textContent = collapsed ? "Show" : "Hide";
      });

      els.toggleLeftBtn.addEventListener("click", () => {
        const c = els.leftPanel.classList.toggle("collapsed");
        els.workspace.classList.toggle("left-collapsed", c);
        els.toggleLeftBtn.textContent = c ? "›" : "‹";
        renderTimeline();
      });

      els.toggleRightBtn.addEventListener("click", () => {
        const c = els.rightPanel.classList.toggle("collapsed");
        els.workspace.classList.toggle("right-collapsed", c);
        els.toggleRightBtn.textContent = c ? "‹" : "›";
        renderTimeline();
      });

      els.themeToggleBtn.addEventListener("click", () => {
        const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
        document.documentElement.setAttribute("data-theme", next);
        try{localStorage.setItem("frameflow-theme",next);}catch(_){}
        for(const k of Object.keys(wheelDrawers))wheelDrawers[k].draw();
        renderRuler();
      });

      els.fullscreenBtn.addEventListener("click", () => {
        if (!document.fullscreenElement) {
          els.monitorFrame.requestFullscreen?.().catch(() => {});
        } else {
          document.exitFullscreen?.().catch(() => {});
        }
      });

      // File Input & Drag-and-Drop
      els.importBtn.addEventListener("click", () => els.fileInput.click());
      els.stageDropzone.addEventListener("click", () => els.fileInput.click());
      els.mediaDropzone.addEventListener("click", () => els.fileInput.click());
      els.fileInput.addEventListener("change", (e) => {
        handleFiles(e.target.files);
        e.target.value = "";
      });

      [els.stageDropzone, els.mediaDropzone].forEach((zone) => {
        zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("drag-over"); });
        zone.addEventListener("dragleave", () => zone.classList.remove("drag-over"));
        zone.addEventListener("drop", (e) => {
          e.preventDefault();
          zone.classList.remove("drag-over");
          handleFiles(e.dataTransfer.files);
        });
      });

      // Portable local project: no transcoding, uploads or external dependencies.
      const saveProjectBtn=document.getElementById("saveProjectBtn");
      const openProjectBtn=document.getElementById("openProjectBtn");
      const projectInput=document.getElementById("projectInput");
      const LIMIT=1024*1024*1024, MAX_HEADER=2*1024*1024;
      function saveProject(){
        if(state.isExporting)return;
        if(!state.assets.length){showToast("Import media before saving a project");return;}
        const assets=state.assets.map(a=>({id:a.id,name:a.name,kind:a.kind,duration:a.duration,mime:a.file?.type||"",size:a.file?.size||0}));
        const blobs=state.assets.filter(a=>a.file).map(a=>a.file);
        const manifest={version:1,assets,clips:state.clips,grade:state.grade,currentTime:state.currentTime,captions:state.captions,sfx:state.sfx,captionStyle:state.captionStyle,aspect:state.aspect};
        const header=new TextEncoder().encode(JSON.stringify(manifest));
        const payload=assets.reduce((sum,a)=>sum+a.size,0);
        if(header.length>MAX_HEADER||payload+header.length+12>LIMIT){showToast("Project exceeds 1 GB. Save a smaller sequence.");return;}
        const prefix=new Uint8Array(12);prefix.set(new TextEncoder().encode("FRAMEFL1"),0);
        new DataView(prefix.buffer).setUint32(8,header.length,false);
        const file=new Blob([prefix,header,...blobs],{type:"application/octet-stream"});
        const url=URL.createObjectURL(file);
        const a=document.createElement("a");a.href=url;a.download="frameflow-project.frameflow";document.body.appendChild(a);a.click();a.remove();
        setTimeout(()=>URL.revokeObjectURL(url),60000);
        showToast("Project saved with original media");
      }
      function validGrade(grade){
        if(!grade||typeof grade!=="object")return false;
        const limits={exposure:[-5,5],contrast:[-100,100],temperature:[-100,100],tint:[-100,100],saturation:[-100,100],vibrance:[-100,100],look:[0,5],lookIntensity:[0,100]};
        if(!Object.entries(limits).every(([k,[lo,hi]])=>Number.isFinite(grade[k])&&grade[k]>=lo&&grade[k]<=hi))return false;
        if(!Number.isInteger(grade.look))return false;
        return ["lift","gamma","gain","offset"].every(k=>grade[k]&&["x","y","m"].every(v=>Number.isFinite(grade[k][v])&&Math.abs(grade[k][v])<=1.001));
      }
      async function decodeProjectAsset(a,file){
        if(a.kind==="procedural"){
          const strip=[];for(let i=0;i<8;i++){drawProceduralFrame(i/8*12);strip.push(procCanvas.toDataURL("image/jpeg",.58));}
          return {id:a.id,name:a.name,duration:12,kind:"procedural",el:null,thumb:strip[0],strip};
        }
        const url=URL.createObjectURL(file);mediaUrls.add(url);
        try{
          const el=a.kind==="video"?document.createElement("video"):new Image();
          if(a.kind==="video"){el.playsInline=true;el.preload="auto";el.muted=true;}
          await new Promise((resolve,reject)=>{
            const ready=a.kind==="video"?"loadeddata":"load";
            const cleanup=()=>{clearTimeout(timer);el.removeEventListener(ready,ok);el.removeEventListener("error",bad);};
            const ok=()=>{cleanup();resolve();};
            const bad=()=>{cleanup();reject(new Error("Cannot decode "+a.name));};
            const timer=setTimeout(bad,15000);
            el.addEventListener(ready,ok);el.addEventListener("error",bad);el.src=url;
            if(a.kind==="video")el.load();
          });
          if(a.kind==="video"&&!el.videoWidth)throw new Error("Missing video track: "+a.name);
          const duration=a.kind==="video"&&Number.isFinite(el.duration)?el.duration:a.duration;
          const c=document.createElement("canvas");c.width=160;c.height=90;c.getContext("2d").drawImage(el,0,0,160,90);
          return {id:a.id,name:a.name,kind:a.kind,duration,el,file,url,thumb:c.toDataURL("image/jpeg",.72),strip:[]};
        }catch(err){releaseMediaURL(url);throw err;}
      }
      async function openProject(file){
        if(state.isExporting||!file)return;
        if(state.assets.length&&!confirm("Replace the current project? Save your changes first if needed.")){projectInput.value="";return;}
        if(state.isPlaying)setPlaying(false);
        let staged=[];
        saveProjectBtn.disabled=openProjectBtn.disabled=true; appShell.inert=true;
        try{
          if(file.size<12||file.size>LIMIT)throw new Error("Invalid or oversized project");
          const prefix=new Uint8Array(await file.slice(0,12).arrayBuffer());
          if(new TextDecoder().decode(prefix.slice(0,8))!=="FRAMEFL1")throw new Error("Not a Frameflow project");
          const len=new DataView(prefix.buffer).getUint32(8,false);
          if(!len||len>MAX_HEADER||12+len>file.size)throw new Error("Invalid manifest");
          const m=JSON.parse(await file.slice(12,12+len).text());
          if(m.version!==1||!Array.isArray(m.assets)||m.assets.length>200||!Array.isArray(m.clips)||m.clips.length>2000||!validGrade(m.grade)||!Number.isFinite(m.currentTime))throw new Error("Unsupported project manifest");
          const ids=new Set();let off=12+len;
          for(const a of m.assets){
            if(!a||typeof a.id!=="string"||ids.has(a.id)||typeof a.name!=="string"||a.name.length>1000||!["image","video","procedural"].includes(a.kind)||!Number.isFinite(a.duration)||a.duration<=0||!Number.isSafeInteger(a.size)||a.size<0||off+a.size>file.size||typeof a.mime!=="string"||(a.kind==="procedural"?a.size!==0:a.size===0))throw new Error("Invalid media manifest");
            ids.add(a.id);
            const f=new File([file.slice(off,off+a.size)],a.name,{type:a.mime});
            staged.push(await decodeProjectAsset(a,f));off+=a.size;
          }
          if(off!==file.size)throw new Error("Project payload length mismatch");
          const clipIds=new Set();
          for(const c of m.clips){
            const a=staged.find(x=>x.id===c?.assetId);
            if(!a||typeof c.id!=="string"||clipIds.has(c.id)||typeof c.name!=="string"||!Number.isFinite(c.start)||c.start<0||c.start>86400||!Number.isFinite(c.duration)||c.duration<=0||c.duration>86400||!Number.isFinite(c.sourceOffset)||c.sourceOffset<0||(a.kind==="video"&&c.sourceOffset+c.duration*clipRate(c)>a.duration+.1))throw new Error("Invalid timeline clip");
            if(c.speed!==undefined&&(![.5,.75,1,1.25,1.5,2].includes(c.speed)||a.kind!=="video"&&c.speed!==1))throw new Error("Invalid clip speed");
            if(c.volume!==undefined&&(!Number.isFinite(c.volume)||c.volume<0||c.volume>1))throw new Error("Invalid clip volume");
            if(c.muted!==undefined&&typeof c.muted!=="boolean")throw new Error("Invalid clip mute");
            if(c.chroma!==undefined){const k=c.chroma;if(!k||typeof k.enabled!=="boolean"||!/^#[0-9a-f]{6}$/i.test(k.color)||![k.threshold,k.softness,k.spill].every(n=>Number.isFinite(n)&&n>=0&&n<=1)||typeof k.backgroundAssetId!=="string")throw new Error("Invalid chroma effect");}
            if(c.transform!==undefined){const t=c.transform;if(!t||!Number.isFinite(t.scale)||t.scale<25||t.scale>300||![t.x,t.y].every(n=>Number.isFinite(n)&&Math.abs(n)<=100)||!Number.isFinite(t.rotation)||Math.abs(t.rotation)>180||!Number.isFinite(t.opacity)||t.opacity<0||t.opacity>100||typeof t.flipX!=="boolean"||typeof t.flipY!=="boolean"||!["contain","cover"].includes(t.fit)||!["none","push-in","pull-out","slide-left","slide-right","meme-punch","meme-shake","meme-wobble","meme-bounce"].includes(t.motion)||!EASING_PRESETS.some(e=>e.id===t.easing)||![t.fadeIn,t.fadeOut].every(n=>Number.isFinite(n)&&n>=0&&n<=3))throw new Error("Invalid clip transform");}
            clipIds.add(c.id);
          }
          const cues=m.captions??[],effects=m.sfx??[],captionStyle={...DEFAULT_CAPTION_STYLE,...m.captionStyle},aspect=m.aspect||"source";
          if(!(aspect in ASPECTS))throw new Error("Invalid project aspect");
          if(!Array.isArray(cues)||cues.length>1000||cues.some(c=>!c||typeof c.id!=="string"||typeof c.text!=="string"||c.text.length>1000||!Number.isFinite(c.start)||!Number.isFinite(c.end)||c.start<0||c.end<=c.start||c.end>86400||c.position!==undefined&&!["top","bottom"].includes(c.position)))throw new Error("Invalid captions");
          if(!Array.isArray(effects)||effects.length>1000||effects.some(e=>!e||typeof e.id!=="string"||!SOUND_EFFECTS.some(x=>x.id===e.sound)||!Number.isFinite(e.start)||e.start<0||e.start>86400||!Number.isFinite(e.volume)||e.volume<0||e.volume>1))throw new Error("Invalid sound effects");
          if(!["boxed","outline","bold","highlight","meme","comic","reaction","retro"].includes(captionStyle.preset)||!["top","bottom"].includes(captionStyle.position)||!["fade","none","pop","bounce","shake"].includes(captionStyle.animation)||!Number.isFinite(captionStyle.size)||captionStyle.size<20||captionStyle.size>100||!/^#[0-9a-f]{6}$/i.test(captionStyle.color))throw new Error("Invalid caption style");
          if(transcriptionJob)stopTranscription();
          for(const a of state.assets){
            if(a.kind==="video"){a.el.pause();a.audioSource?.disconnect();a.audioGain?.disconnect();a.el.remove();clearTimeout(a._seekWatchdog);}
            if(a.url)releaseMediaURL(a.url);
          }
          state.assets=staged;staged=[];
          for(const a of state.assets)if(a.kind==="video"){els.videoPool.appendChild(a.el);bindVideoDecoder(a);extractFilmstrip(a.url,a.duration,frames=>{a.strip=frames;renderTimeline();});}
          state.clips=m.clips;state.grade=m.grade;state.captions=cues;state.sfx=effects;state.captionStyle=captionStyle;state.aspect=aspect;document.getElementById("projectAspect").value=aspect;state.selectedClipId=state.clips[0]?.id||null;
          state.currentTime=Math.max(0,Math.min(m.currentTime,getTotalDuration()));
          state.history=[];state.redoStack=[];updateHistoryButtons();syncGradeControlsUI();renderMediaLibrary();renderTimeline();renderCurrentFrame(true);
          showToast("Project restored locally");
        }catch(err){
          for(const a of staged){a.el?.pause?.();if(a.url)releaseMediaURL(a.url);}
          showToast("Cannot open project: "+err.message);
        }finally{appShell.inert=false;saveProjectBtn.disabled=openProjectBtn.disabled=false;projectInput.value="";}
      }
      saveProjectBtn.addEventListener("click",saveProject);
      openProjectBtn.addEventListener("click",()=>projectInput.click());
      projectInput.addEventListener("change",()=>openProject(projectInput.files[0]));

      // Advanced tool panels: keyed backgrounds, audio effects and captions.
      const byId=id=>document.getElementById(id);
      const motionRanges=[["motionScale","scale","%"],["motionX","x","%"],["motionY","y","%"],["motionRotation","rotation","°"],["motionOpacity","opacity","%"],["motionFadeIn","fadeIn","s"],["motionFadeOut","fadeOut","s"]];
      for(const preset of EASING_PRESETS)byId("motionEasing").appendChild(new Option(preset.label,preset.id));
      function syncMotion(){
        const c=selectedClip(),t={...DEFAULT_TRANSFORM,...c?.transform};
        for(const [id,prop,suffix] of motionRanges){byId(id).disabled=!c||state.locked;byId(id).value=t[prop];byId(id+"Val").textContent=t[prop]+suffix;}
        for(const [id,prop] of [["motionFit","fit"],["motionPreset","motion"],["motionEasing","easing"]]){byId(id).disabled=!c||state.locked;byId(id).value=t[prop];}
        for(const [id,prop] of [["motionFlipX","flipX"],["motionFlipY","flipY"]]){byId(id).disabled=!c||state.locked;byId(id).setAttribute("aria-pressed",String(t[prop]));byId(id).classList.toggle("active",t[prop]);}
        byId("motionReset").disabled=!c||state.locked;
      }
      function changeMotion(prop,value,history){
        const c=selectedClip();if(!c||state.locked)return;
        if(history)pushHistory();c.transform={...DEFAULT_TRANSFORM,...c.transform,[prop]:value};renderCurrentFrame(true);
      }
      for(const [id,prop,suffix] of motionRanges){byId(id).addEventListener("pointerdown",()=>pushHistory());byId(id).addEventListener("input",e=>{const v=Number(e.target.value);byId(id+"Val").textContent=v+suffix;changeMotion(prop,v,false);});}
      for(const [id,prop] of [["motionFit","fit"],["motionPreset","motion"],["motionEasing","easing"]])byId(id).addEventListener("change",e=>changeMotion(prop,e.target.value,true));
      for(const [id,prop] of [["motionFlipX","flipX"],["motionFlipY","flipY"]])byId(id).addEventListener("click",()=>{changeMotion(prop,!selectedClip()?.transform?.[prop],true);syncMotion();});
      byId("motionReset").addEventListener("click",()=>{const c=selectedClip();if(!c)return;pushHistory();c.transform={...DEFAULT_TRANSFORM};syncMotion();renderCurrentFrame(true);});
      byId("projectAspect").addEventListener("change",e=>{if(!(e.target.value in ASPECTS))return;pushHistory();state.aspect=e.target.value;renderCurrentFrame(true);});
      function syncEffects(){
        syncMotion();
        const c=selectedClip(),k={...DEFAULT_KEY,...c?.chroma};
        for(const id of ["keyEnabled","keyThreshold","keySoftness","keySpill","keyColor","keyBackground"])byId(id).disabled=!c||state.locked;
        byId("keyEnabled").checked=k.enabled;byId("keyThreshold").value=Math.round(k.threshold*100);byId("keySoftness").value=Math.round(k.softness*100);byId("keySpill").value=Math.round(k.spill*100);byId("keyColor").value=k.color;
        byId("keyThresholdVal").textContent=byId("keyThreshold").value+"%";byId("keySoftnessVal").textContent=byId("keySoftness").value+"%";byId("keySpillVal").textContent=byId("keySpill").value+"%";
        const bg=byId("keyBackground");bg.replaceChildren(new Option("Solid color",""));
        for(const a of state.assets)if(a.kind==="image")bg.appendChild(new Option(a.name,a.id));
        bg.value=k.backgroundAssetId||"";
        byId("keyStatus").textContent=c?"Selected: "+c.name:"Select a video or image clip to remove its green backdrop.";
      }
      function updateKey(prop,value,history){
        const c=selectedClip();if(!c||state.locked)return;
        if(history)pushHistory();
        c.chroma={...DEFAULT_KEY,...c.chroma,[prop]:value};
        renderCurrentFrame(true);
      }
      byId("keyEnabled").addEventListener("change",e=>updateKey("enabled",e.target.checked,true));
      byId("keyColor").addEventListener("change",e=>updateKey("color",e.target.value,true));
      byId("keyBackground").addEventListener("change",e=>updateKey("backgroundAssetId",e.target.value,true));
      for(const [id,prop] of [["keyThreshold","threshold"],["keySoftness","softness"],["keySpill","spill"]]){
        byId(id).addEventListener("pointerdown",()=>pushHistory());
        byId(id).addEventListener("input",e=>{byId(id+"Val").textContent=e.target.value+"%";updateKey(prop,Number(e.target.value)/100,false);});
      }
      const make=(tag,text,cls)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(cls)el.className=cls;return el;};
      const button=(text,handler,title)=>{const b=make("button",text,"btn-ghost");if(title)b.title=title;b.addEventListener("click",handler);return b;};
      let soundLimit=36;
      const categorySelect=byId("soundCategory");
      for(const category of [...new Set(SOUND_EFFECTS.map(s=>s.category))].sort())categorySelect.appendChild(new Option(category,category));
      for(const id of ["soundSearch","soundCategory"])byId(id).addEventListener(id==="soundSearch"?"input":"change",()=>{soundLimit=36;renderSoundLibrary();});
      byId("moreSounds").addEventListener("click",()=>{soundLimit+=48;renderSoundLibrary();});
      byId("memeSounds").addEventListener("click",()=>{categorySelect.value="__memes";byId("soundSearch").value="";soundLimit=36;renderSoundLibrary();});
      byId("allSounds").addEventListener("click",()=>{categorySelect.value="";byId("soundSearch").value="";soundLimit=36;renderSoundLibrary();});
      function renderSoundLibrary(){
        const host=byId("soundLibrary");host.replaceChildren();
        const category=categorySelect.value,query=byId("soundSearch").value.toLowerCase().trim();
        const list=SOUND_EFFECTS.filter(s=>(!category||category==="__memes"&&s.category.startsWith("Meme")||s.category===category)&&(!query||(s.name+" "+s.category+" "+(s.description||"")).toLowerCase().includes(query)));
        byId("soundCount").textContent=list.length+" effects · "+SOUND_EFFECTS.length+" total";
        byId("moreSounds").hidden=list.length<=soundLimit;
        for(const sound of list.slice(0,soundLimit)){
          const row=make("div",undefined,"sound-row"),info=make("div",sound.name,"name");info.title=sound.name+" · "+sound.category;info.append(make("small",sound.duration.toFixed(2)+"s · "+sound.category));
          row.append(info,button("▶",()=>auditionSound(sound.id),"Preview "+sound.name),button("+",async()=>{
            const total=getTotalDuration();if(total<=0){showToast("Add a clip to your timeline first");return;}
            if(state.isPlaying)setPlaying(false);
            const start=Math.min(state.currentTime,Math.max(0,total-.05));
            try{await loadSoundPCM(sound.id,48000);if(state.isExporting)return;pushHistory();state.sfx.push({id:uid("sfx"),sound:sound.id,start,volume:.7});renderTimeline();showToast(sound.name+" added");}
            catch(e){showToast(e.message);}
          },"Add "+sound.name+" at playhead"));host.append(row);
        }
        if(!list.length)host.append(make("p","No matching sounds.","inspector-empty"));
      }
      function numberInput(value,min,max,step,handler){
        const el=document.createElement("input");el.type="number";el.value=String(value);el.min=String(min);el.max=String(max);el.step=String(step);
        el.addEventListener("change",()=>{const n=Number(el.value);if(Number.isFinite(n)&&el.value!=="")handler(Math.max(min,Math.min(max,n)));});return el;
      }
      function renderSoundList(){
        const host=byId("soundList");host.replaceChildren();
        if(!state.sfx.length){host.append(make("p","No effects on the timeline.","inspector-empty"));return;}
        for(const effect of state.sfx){
          const spec=SOUND_EFFECTS.find(x=>x.id===effect.sound);if(!spec)continue;
          const card=make("div",undefined,"sound-item"),row=make("div",undefined,"row");
          row.append(make("strong",spec.name),button("×",()=>{if(state.isPlaying)setPlaying(false);pushHistory();state.sfx=state.sfx.filter(e=>e.id!==effect.id);renderTimeline();},"Remove sound"));
          const fields=make("div",undefined,"row"),a=make("label","Start (s)"),b=make("label","Volume %");
          a.append(numberInput(effect.start.toFixed(2),0,Math.max(0,getTotalDuration()),.1,v=>{if(state.isPlaying)setPlaying(false);pushHistory();effect.start=v;renderTimeline();}));
          b.append(numberInput(Math.round(effect.volume*100),0,100,1,v=>{if(state.isPlaying)setPlaying(false);pushHistory();effect.volume=v/100;renderTimeline();}));
          fields.append(a,b);card.append(row,fields);host.append(card);
        }
      }
      function renderCaptionList(){
        const host=byId("captionList");host.replaceChildren();
        if(!state.captions.length){host.append(make("p","Add text, import SRT/VTT or generate a transcript.","inspector-empty"));return;}
        for(const cue of [...state.captions].sort((a,b)=>a.start-b.start)){
          const card=make("div",undefined,"caption-item"),row=make("div",undefined,"row");
          row.append(make("span",formatTimecode(cue.start),"mono"),button("×",()=>{pushHistory();state.captions=state.captions.filter(x=>x.id!==cue.id);renderTimeline();renderCurrentFrame(true);},"Remove caption"));
          const text=document.createElement("textarea");text.value=cue.text;text.maxLength=1000;text.setAttribute("aria-label","Caption text");
          text.addEventListener("focus",()=>pushHistory(),{once:true});text.addEventListener("input",()=>{cue.text=text.value;renderAuxTracks();renderCurrentFrame(true);});
          const fields=make("div",undefined,"row"),a=make("label","Start (s)"),b=make("label","End (s)");
          a.append(numberInput(cue.start.toFixed(2),0,Math.max(0,cue.end-.05),.1,v=>{pushHistory();cue.start=v;renderTimeline();renderCurrentFrame(true);}));
          b.append(numberInput(cue.end.toFixed(2),cue.start+.05,Math.max(cue.start+.05,getTotalDuration()),.1,v=>{pushHistory();cue.end=v;renderTimeline();renderCurrentFrame(true);}));
          const pos=document.createElement("select");pos.setAttribute("aria-label","Caption position");for(const [label,value] of [["Inherit position",""],["Top","top"],["Bottom","bottom"]])pos.appendChild(new Option(label,value));
          pos.value=cue.position||"";pos.addEventListener("change",()=>{pushHistory();cue.position=pos.value||undefined;renderCurrentFrame(true);});
          fields.append(a,b);card.append(row,text,fields,pos);host.append(card);
        }
      }
      function renderAuxTracks(){
        const tracks=[["trackA1",state.sfx,"audio-marker"],["trackT1",state.captions,"caption-marker"]];
        for(const [id,items,cls] of tracks){
          const host=byId(id);host.replaceChildren();
          for(const item of items){
            const spec=SOUND_EFFECTS.find(x=>x.id===item.sound),duration=spec?spec.duration:item.end-item.start;
            const marker=button(spec?spec.name:item.text,()=>{if(state.isPlaying)setPlaying(false);state.currentTime=Math.min(getTotalDuration(),item.start);setMode(spec?"audio":"captions");syncPlayheadUI();renderCurrentFrame(true);});
            marker.className="aux-marker "+cls;marker.style.left=(spacerPx+item.start*state.pxPerSec)+"px";marker.style.width=Math.max(12,Math.min(duration,Math.max(.05,getTotalDuration()-item.start))*state.pxPerSec)+"px";marker.title=spec?spec.name:item.text;
            marker.addEventListener("pointerdown",e=>e.stopPropagation());host.append(marker);
          }
        }
      }
      function syncCaptionStyle(){
        const st=state.captionStyle;
        byId("captionPreset").value=st.preset;byId("captionPosition").value=st.position;byId("captionAnimation").value=st.animation;byId("captionSize").value=st.size;byId("captionSizeValue").textContent=st.size;byId("captionColor").value=st.color;
      }
      function syncTools(){syncEffects();syncCaptionStyle();renderSoundList();renderCaptionList();}
      for(const [id,prop] of [["captionPreset","preset"],["captionPosition","position"],["captionAnimation","animation"],["captionColor","color"]])byId(id).addEventListener("change",e=>{pushHistory();state.captionStyle[prop]=e.target.value;renderCurrentFrame(true);});
      byId("captionSize").addEventListener("pointerdown",()=>pushHistory());
      byId("captionSize").addEventListener("input",e=>{state.captionStyle.size=Number(e.target.value);byId("captionSizeValue").textContent=e.target.value;renderCurrentFrame(true);});
      byId("addCaption").addEventListener("click",()=>{
        const total=getTotalDuration();if(!total){showToast("Add a timeline clip before captions");return;}
        const start=Math.min(Math.max(0,total-.05),state.currentTime);pushHistory();state.captions.push({id:uid("cue"),start,end:Math.min(total,start+2.5),text:"Your text here"});renderTimeline();renderCurrentFrame(true);
      });
      byId("addMemeCaption").addEventListener("click",()=>{
        const total=getTotalDuration();if(total<=0){showToast("Add a timeline clip first");return;}
        const start=Math.min(Math.max(0,total-.05),state.currentTime),end=Math.min(total,start+3);pushHistory();
        state.captionStyle={...state.captionStyle,preset:"meme",size:68,animation:"none",color:"#ffffff"};
        state.captions.push({id:uid("cue"),start,end,text:"WHEN...",position:"top"},{id:uid("cue"),start,end,text:"BUT THEN...",position:"bottom"});
        renderTimeline();renderCurrentFrame(true);showToast("Two editable meme titles added");
      });
      byId("importCaptions").addEventListener("click",()=>byId("captionInput").click());
      byId("captionInput").addEventListener("change",async e=>{
        const f=e.target.files[0];e.target.value="";if(!f)return;
        if(f.size>1024*1024){showToast("Subtitle file too large");return;}
        try{const total=getTotalDuration();const cues=parseCaptions(await f.text()).filter(c=>c.start<total).map(c=>({...c,end:Math.min(total,c.end),id:uid("cue")}));
          if(!cues.length){showToast("No valid cues inside the timeline");return;}
          pushHistory();state.captions.push(...cues);renderTimeline();renderCurrentFrame(true);showToast("Imported "+cues.length+" captions");
        }catch(err){showToast("Subtitle import failed: "+err.message);}
      });
      byId("exportCaptions").addEventListener("click",()=>{
        if(!state.captions.length){showToast("No captions to export");return;}
        const url=URL.createObjectURL(new Blob([toSrt(state.captions)],{type:"text/plain;charset=utf-8"}));const a=make("a");a.href=url;a.download="frameflow-captions.srt";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
      });
      let speechWorker=null,transcriptionJob=null;
      function transcriptStatus(message){byId("transcriptStatus").textContent=message;}
      function stopTranscription(message){if(speechWorker){speechWorker.terminate();speechWorker=null;}transcriptionJob=null;byId("transcribeBtn").disabled=false;byId("cancelTranscript").hidden=true;if(message)transcriptStatus(message);}
      byId("cancelTranscript").addEventListener("click",()=>stopTranscription("Transcription cancelled."));
      byId("transcribeBtn").addEventListener("click",async()=>{
        if(transcriptionJob)return;
        const clip=selectedClip(),asset=state.assets.find(a=>a.id===clip?.assetId);
        if(!clip||asset?.kind!=="video"){transcriptStatus("Select an imported video clip containing speech.");return;}
        if(state.isPlaying)setPlaying(false);const job={id:clip.id,start:clip.start,duration:clip.duration};transcriptionJob=job;
        byId("transcribeBtn").disabled=true;byId("cancelTranscript").hidden=false;
        transcriptStatus("Decoding selected clip audio locally…");
        const check=()=>{if(transcriptionJob!==job)throw new Error("Transcription cancelled");};
        try{
          const pcm=await speechPCM(clip,asset,check);check();
          if(!speechWorker)speechWorker=new Worker(new URL("./transcription-worker.js",import.meta.url),{type:"module"});
          speechWorker.onerror=e=>{if(transcriptionJob===job)stopTranscription("Speech engine unavailable: "+(e.message||"model download failed"));};
          speechWorker.onmessage=({data})=>{
            if(transcriptionJob!==job)return;
            if(data.type==="progress"){let pct=Number.isFinite(data.progress)?" "+Math.round(data.progress)+"%":"";transcriptStatus("Downloading local Whisper model"+pct+" · "+(data.file||"initializing"));}
            else if(data.type==="stage")transcriptStatus(data.message);
            else if(data.type==="error")stopTranscription("Transcription unavailable: "+data.message+" · SRT import remains available.");
            else if(data.type==="result"){
              const current=state.clips.find(c=>c.id===job.id);
              if(!current||current.start!==job.start||current.duration!==job.duration){stopTranscription("Clip changed while processing; generate again.");return;}
              const cues=(data.chunks||[]).map(c=>({id:uid("cue"),start:job.start+Math.max(0,c.timestamp?.[0]||0),end:job.start+Math.min(job.duration,c.timestamp?.[1]??job.duration),text:String(c.text||"").trim().slice(0,1000)})).filter(c=>c.end>c.start&&c.text);
              if(cues.length){pushHistory();state.captions.push(...cues);renderTimeline();renderCurrentFrame(true);}
              transcriptionJob=null;byId("transcribeBtn").disabled=false;byId("cancelTranscript").hidden=true;
              transcriptStatus(cues.length?"Generated "+cues.length+" captions. Review and edit the text.":"No timed speech detected.");
            }
          };
          speechWorker.postMessage({pcm},[pcm.buffer]);transcriptStatus("Loading Whisper locally (first use downloads model weights) …");
        }catch(err){if(transcriptionJob===job)stopTranscription(err.message);}
      });
      renderSoundLibrary();
      byId("loadSpeechDemo").addEventListener("click",async()=>{
        try{const r=await fetch("./assets/caption-demo.webm");if(!r.ok)throw new Error("Unable to load demo");
          handleFiles([new File([await r.blob()],"Spoken chroma demo.webm",{type:"video/webm"})]);
        }catch(e){showToast(e.message);}
      });

      // Keyboard Shortcuts
      window.addEventListener("keydown", (e) => {
        if (state.isExporting || els.exportModal.classList.contains("open")) return;
        if (["INPUT", "SELECT", "TEXTAREA", "BUTTON"].includes(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return;
        const k = e.key.toLowerCase();
        if ((e.ctrlKey || e.metaKey) && !["z","y"].includes(k)) return;
        if (e.altKey) return;
        if (e.code === "Space") { e.preventDefault(); setPlaying(!state.isPlaying); }
        else if (k === "s") splitSelectedClip();
        else if (k === "d") duplicateSelectedClip();
        else if (k === "delete" || k === "backspace") deleteSelectedClip();
        else if (k === "n") { state.snap = !state.snap; els.snapBtn.classList.toggle("active", state.snap); }
        else if (k === "l") toggleLock();
        else if (k === "\\") { state.splitEnabled = !state.splitEnabled; updateSplitUI(); renderCurrentFrame(true); }
        else if (k === "f") els.fullscreenBtn.click();
        else if (e.key === "ArrowLeft") stepFrames(e.shiftKey ? -10 : -1);
        else if (e.key === "ArrowRight") stepFrames(e.shiftKey ? 10 : 1);
        else if ((e.ctrlKey || e.metaKey) && k === "z") { e.preventDefault(); (e.shiftKey ? els.redoBtn : els.undoBtn).click(); }
        else if ((e.ctrlKey || e.metaKey) && k === "y") { e.preventDefault(); els.redoBtn.click(); }
      });

      window.addEventListener("resize", () => renderTimeline());

      // Boot
      window.addEventListener("load", () => {
        try{const theme=localStorage.getItem("frameflow-theme");if(theme==="light"||theme==="dark")document.documentElement.dataset.theme=theme;}catch(_){}
        initWebGL();
        buildColorWheels();
        if(!gl && !fallback2D) { els.modeColorBtn.disabled=true; els.resetGradeBtn.disabled=true; els.splitToggleBtn.disabled=true; els.exportOpenBtn.disabled=true; }
        syncGradeControlsUI();
        renderTimeline();
        requestAnimationFrame(rafLoop);
      });
    })();
  