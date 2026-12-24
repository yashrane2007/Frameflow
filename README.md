# Frameflow Studio

Version 1.5: Meme edition and expanded sound library

**Browser-based video editing and color grading, by Yash Rane.**

Frameflow is a desktop-first, non-destructive, local-media editing workspace. Its graphite and ice-blue interface keeps video monitoring neutral and provides equivalent light and dark workspaces.

## Features

- Import video/images, preview original footage, work with timeline thumbnails, trim, split, duplicate, ripple-delete, lock, snap, zoom and fit.
- Clip inspector with speed (0.5–2×), duration, per-clip volume and mute.
- Lift, gamma, gain and offset wheels, primary adjustments, creative looks, live histogram and before/after comparison.
- GPU-accelerated 8-bit SDR grading and a genuine CPU grading fallback.
- Full HD (1920×1080) export on CPU or GPU. Source resolution and 720p are available; supported GPUs expose an experimental 4K choice.
- Precision offline encoding using WebCodecs and Mediabunny where supported; each timeline frame is evaluated at the chosen output FPS, with mixed original clip audio. Realtime compatibility mode is available.
- MP4 or WebM depending on browser encoder support. 24/30/60 FPS and 4–32 Mbps choices.
- Per-clip green-screen keying: adjustable threshold, edge softness, spill suppression, solid-color or imported-image replacement.
- Project aspect-ratio presets (source, landscape, portrait, square, 4:5, 4:3, ultrawide); per-clip scale, translate, rotate, horizontal/vertical flip, contain/cover, opacity, visual fades and motion presets with OpenCut-adapted easing.
- Dedicated sound-effects lane with 786 searchable sound effects (668 CC0 source sounds, 110 original meme/reaction sounds and eight existing original effects); preview, place, reposition and adjust volume.
- On-device English speech recognition using quantized Whisper Tiny, editable timed captions, SRT/VTT import and SRT export, text style, position, size, color, fade, pop, bounce and shake animation; dual-position classic meme template, comic/reaction/retro styles. Captions and effects are burned into the actual render.
- Portable project files include original media, clip settings, timeline, grade, chroma settings, sound effects and captions. No backend, account, API keys or paid services required.

## Run locally

Requires Node.js 18+ and npm.

```sh
npm ci
npm run dev
```

Open the printed local development address (default `http://localhost:4173`). The ES module project has to be served over HTTP, rather than double-clicking the source HTML. For a build:

```sh
npm test
npm run build
```

The deployment output is `dist/`. Vercel configuration is included; connect the repository at its root with the Other framework preset. Install `npm ci`, build `npm run build`, output `dist`. All footage and speech inference are processed in-browser. Google Fonts requests may occur. Generate captions downloads public Whisper weights on first use from Hugging Face; later use may be cached. Footage is not uploaded by the app.

## Project structure

```text
frameflow-studio/
├── index.html
├── src/
│   ├── editor.js          # UI, import, playback, project & timeline lifecycle
│   ├── styles.css         # Semantic light/dark design tokens
│   ├── color-engine.js     # CPU color math and LUT
│   ├── shaders.js          # WebGL grading
│   ├── timeline.js         # Pure clip timing and audio math
│   ├── media-types.js      # File type detection
│   ├── export-config.js    # Resolution and container selection
│   ├── offline-export.js   # Precision encoding, audio mixing and local speech PCM
│   ├── overlays.js        # Chroma key and caption rendering
│   ├── sound-effects.js   # Original synthesis library
│   └── transcription-worker.js # Local Whisper inference
├── scripts/                # Build and local server
├── test/                   # Automated checks
├── package.json
├── package-lock.json
└── vercel.json
```

## Validation

In Chrome with WebGL unavailable:
- Verified 1920×1080 precision rendering with 24 video frames for a 1-second sequence at 24 fps, with VP8 video and non-silent Opus audio on a graded 1.5× speed clip.
- Independently checked streams, timestamps, resolution, duration and decoded audio using FFmpeg/ffprobe.
- Tested media import (including an extensionless MediaRecorder WebM), speed, mute, duplication, ripple deletion, timeline fit, grade look, light/dark themes, and export. The earlier version also passed project save/restore with persisted cuts and grade.
- Previous version 1.3 browser checks: verified green replacement on a synthetic spoken clip, model download and actual English transcript generation, edited caption styling, sound effect placement and combined precision export (1920×1080, 101 frames at 24 FPS, non-silent Opus audio). Inspected decoded video frame: green replaced and highlight caption burned in.
- Version 1.4: verified 368 effect count, search and timeline placement; exported a 1080×1920 precision clip with stock FoleyKit reverse-swell audio and 24/24 video frames. All previous stock assets individually validated for nonempty PCM and declared duration before conversion to MP3.
- Version 1.5: checked 786 catalog entries, 110 meme sounds, decoded MP3 addition to timeline, editable top and bottom meme text, punch zoom, and exported a 1920×1080 one-second clip with all 24 requested frames and non-silent "Bruh" + bass-boom audio.
- Unit tests confirm export dimensions, codec options, clip timing, CPU grade behavior, DOM integrity and media detection.

## Current limits

Precision mode requires WebCodecs and compatible video/audio codecs; it currently supports timelines up to five minutes for bounded local memory. Realtime is the compatibility route for longer timelines or unavailable encoders; actual frame delivery depends on hardware. Audio speed changes pitch. Output dimensions do not create new source detail. 4K, GPU rendering, MP4 encoding and non-Chrome compatibility are not independently verified. One visual track, original-clip audio plus stock SFX and timed text lanes, and one global grade are implemented. No HDR, multitrack video or arbitrary independent music-track import yet. Auto captions use English Whisper Tiny and work on selected clips up to three minutes; first model download requires internet and inference speed varies. Review/edit generated text for accuracy. Timed captions and SFX are timeline-position based, rather than automatically ripple-linked to individual edits. Save projects explicitly before closing. Portable bundles have a 1 GB limit. Browser codec support varies.

## Credits

Created by Yash Rane. Precision media encoding and packet-duration reading use [Mediabunny](https://mediabunny.dev/) by Vanilagy, pinned to version 1.66.8, under MPL-2.0. It is copied unmodified into the built site; the upstream source and license can be obtained via the [exact npm release](https://www.npmjs.com/package/mediabunny/v/1.66.8) or [upstream repository](https://github.com/Vanilagy/mediabunny). The build includes the package's license notice. UI fonts: Plus Jakarta Sans and JetBrains Mono, distributed by Google Fonts.


Speech recognition: [Transformers.js](https://github.com/huggingface/transformers.js) version 3.8.1 and [ONNX Whisper Tiny English](https://huggingface.co/onnx-community/whisper-tiny.en) (Apache-2.0 model card); ONNX Runtime Web is MIT-licensed. model weights are fetched on request, not bundled. Stock effects and the demo graphics are locally synthesized; demo narration was generated with FFmpeg's Flite speech synthesizer.

## Stock audio and OpenCut attribution

- 335 sound files from Kenney Interface Sounds, Impact Sounds, RPG Audio and Sci-Fi Sounds, licensed CC0. Original license notices are retained under `licenses/`. The files were acquired from [Calinou's redistribution](https://github.com/Calinou/kenney-interface-sounds) and [GeorgeQLe's CC0 asset collection](https://github.com/GeorgeQLe/assets-sfx-combat), selected by their included Kenney notices and converted to 24 kHz mono MP3. Source archive SHA-256 values are in `licenses/STOCK-SOURCES.txt`.
- 333 distinct trailer, nature, interface and mechanical sound files synthesized using [FoleyKit](https://github.com/rudqlsdla/foleykit/tree/ae2cefe037a383b02c28be3c02269509e63b6392), with the library's rendered-sound CC0 dedication. Original code is MIT; rendered audio is CC0, generated with seed 47 and duration caps and converted to mono MP3. MIT and sound-license statements are retained.
- 8 original Frameflow synthesized effects remain available. Version 1.5 adds 50 original meme-style sounds (bass booms, comic bonks, stings, scratch, cartoon effects, etc.) and 60 original synthetic spoken reaction lines. All are locally created; no viral recordings, film snippets or copied commercial audio are included.
- The cubic Bézier interpolation solver and easing presets in `src/motion.js` were adapted from [OpenCut Classic's pinned MIT source](https://github.com/OpenCut-app/opencut-classic/tree/cf5e79e919144200294fb9fed22a222592a0aeea); see the original copyright and MIT license under `licenses/OPENCUT-LICENSE.txt`. Frameflow's UI, rendering and timeline remain its own implementation; it does not incorporate the full OpenCut editor.
