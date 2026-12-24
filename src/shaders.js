      export const VS_SRC = `
        attribute vec2 a_pos;
        attribute vec2 a_uv;
        varying vec2 v_uv;
        void main() {
          v_uv = a_uv;
          gl_Position = vec4(a_pos, 0.0, 1.0);
        }
      `;

      export const FS_SRC = `
        #ifdef GL_FRAGMENT_PRECISION_HIGH
        precision highp float;
        #else
        precision mediump float;
        #endif
        varying vec2 v_uv;
        uniform sampler2D u_tex;
        uniform float u_exposure;
        uniform float u_contrast;
        uniform float u_temp;
        uniform float u_tint;
        uniform float u_sat;
        uniform float u_vib;
        uniform vec3 u_lift;
        uniform vec3 u_gamma;
        uniform vec3 u_gain;
        uniform vec3 u_offset;
        uniform float u_look;
        uniform float u_lookIntensity;
        uniform float u_splitEnabled;
        uniform float u_splitX;

        float luma(vec3 c) {
          return dot(c, vec3(0.2126, 0.7152, 0.0722));
        }

        vec3 applyLook(vec3 c, float lookId) {
          if (lookId < 0.5) return c;
          if (lookId < 1.5) {
            // Amber Daylight
            c = vec3(c.r * 1.06 + 0.015, c.g * 1.02, c.b * 0.91);
            c = mix(vec3(luma(c)), c, 1.08);
            return clamp(c, 0.0, 1.0);
          }
          if (lookId < 2.5) {
            // Halogen Dusk
            vec3 sh = vec3(0.0, 0.03, 0.06) * (1.0 - luma(c));
            vec3 hi = vec3(0.06, 0.02, -0.02) * luma(c);
            return clamp(c + sh + hi, 0.0, 1.0);
          }
          if (lookId < 3.5) {
            // Slate Coastal
            c = vec3(c.r * 0.93, c.g * 1.01, c.b * 1.07 + 0.01);
            return clamp(mix(vec3(luma(c)), c, 0.88), 0.0, 1.0);
          }
          if (lookId < 4.5) {
            // Matte Chronicle
            c = c * 0.88 + 0.055;
            c = vec3(c.r * 1.02, c.g * 1.0, c.b * 0.95);
            return clamp(mix(vec3(luma(c)), c, 0.84), 0.0, 1.0);
          }
          // Silver Gelatin
          float y = luma(c);
          y = clamp((y - 0.5) * 1.18 + 0.5, 0.0, 1.0);
          return vec3(y * 1.01, y, y * 0.98);
        }

        void main() {
          vec4 src = texture2D(u_tex, v_uv);
          vec3 orig = src.rgb;
          if (u_splitEnabled > 0.5 && v_uv.x < u_splitX) {
            gl_FragColor = vec4(orig, 1.0);
            return;
          }

          vec3 c = orig;

          // Exposure with gentle photographic highlight rolloff
          float expMult = pow(2.0, u_exposure);
          c = c * expMult;
          c = c / (1.0 + max(c - 0.85, vec3(0.0)) * 0.35 * clamp(u_exposure, 0.0, 1.0));
          c = clamp(c, 0.0, 1.0);

          // Temperature & Tint
          c.r += u_temp * 0.14;
          c.b -= u_temp * 0.14;
          c.g += u_tint * 0.12;
          c.r -= u_tint * 0.06;
          c.b -= u_tint * 0.06;
          c = clamp(c, 0.0, 1.0);

          // Lift (shadow weighted), Gain (highlights), Offset (global), Gamma (midtones)
          float y0 = luma(c);
          c = c + u_lift * (1.0 - y0);
          c = c * max(vec3(0.05), vec3(1.0) + u_gain);
          c = c + u_offset;
          c = clamp(c, 0.0, 1.0);
          vec3 gammaExp = max(vec3(0.25), vec3(1.0) - u_gamma * 0.65);
          c = pow(max(vec3(0.0), c), gammaExp);

          // Smooth S-curve Contrast around 0.5 pivot
          float cf = 1.0 + u_contrast * 0.75;
          vec3 lin = (c - 0.5) * cf + 0.5;
          vec3 sc = c * c * (3.0 - 2.0 * c);
          c = clamp(mix(lin, mix(c, sc, clamp(u_contrast, 0.0, 1.0)), 0.35), 0.0, 1.0);

          // Skin-tone-aware Vibrance & Saturation
          float y1 = luma(c);
          float maxC = max(c.r, max(c.g, c.b));
          float minC = min(c.r, min(c.g, c.b));
          float satNow = maxC - minC;
          float skinMask = clamp((c.r - c.b) * 2.2, 0.0, 1.0) * clamp((c.r - c.g) * 3.0, 0.0, 1.0);
          float vibBoost = u_vib * (1.0 - satNow) * (1.0 - skinMask * 0.65);
          c = mix(vec3(y1), c, max(0.0, 1.0 + u_sat + vibBoost));
          c = clamp(c, 0.0, 1.0);

          // Look blend
          vec3 looked = applyLook(c, u_look);
          c = mix(c, looked, u_lookIntensity);

          gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);
        }
      `;

