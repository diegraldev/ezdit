/**
 * GLSL ES 3.0 sources for the WebGL2 compositor. Backgrounds are procedural
 * (or sampled), clips go through a rounded-rect SDF with an inline soft shadow,
 * and a final tap pass adds directional motion blur gated by camera velocity.
 */

/** Fullscreen quad with top-left UV origin (matches TexImageSource rows). */
export const FULLSCREEN_VERTEX = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x, 1.0 - a_pos.y);
  gl_Position = vec4(a_pos * 2.0 - 1.0, 0.0, 1.0);
}
`;

/** Fullscreen quad sampling a framebuffer texture without flipping. */
export const FRAMEBUFFER_VERTEX = `#version 300 es
in vec2 a_pos;
out vec2 v_uv;
void main() {
  v_uv = a_pos;
  gl_Position = vec4(a_pos * 2.0 - 1.0, 0.0, 1.0);
}
`;

export const BACKGROUND_FRAGMENT = `#version 300 es
precision highp float;

in vec2 v_uv;
uniform int u_kind;          // 0 solid, 1 gradient, 2 image/video
uniform vec3 u_from;
uniform vec3 u_to;
uniform float u_angle;
uniform float u_time;
uniform int u_preset;        // -1 none, 0..5 animated preset
uniform bool u_radial;
uniform sampler2D u_texture;
uniform vec4 u_uvRect;
out vec4 out_color;

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float value = 0.0;
  float amplitude = 0.5;
  for (int i = 0; i < 4; i++) {
    value += amplitude * noise(p);
    p *= 2.03;
    amplitude *= 0.5;
  }
  return value;
}

vec3 accentColor(vec3 from, vec3 to) {
  return mix(from, to, 0.5) * 1.35 + vec3(0.02, 0.04, 0.05);
}

vec3 presetColor(int preset, vec2 uv, vec3 from, vec3 to, float time) {
  vec3 accent = accentColor(from, to);
  vec2 p = uv * vec2(1.7, 1.0);

  if (preset == 0) {
    // Aurora: slow vertical curtains with a soft horizon glow.
    float n = fbm(p * 1.4 + vec2(time * 0.045, -time * 0.03));
    float band = smoothstep(0.15, 0.85, uv.y + 0.55 * (n - 0.5) + 0.12 * sin(uv.x * 3.0 + time * 0.2));
    vec3 color = mix(from * 0.62, to, band);
    float ribbon = smoothstep(0.28, 0.0, abs(uv.y - (0.58 + 0.16 * sin(uv.x * 2.4 + time * 0.14))));
    return color + accent * ribbon * 0.42;
  }

  if (preset == 1) {
    // Mesh: four drifting radial blobs.
    vec3 color = from * 0.68;
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      vec2 center = vec2(
        0.5 + 0.34 * sin(time * 0.11 + fi * 1.7),
        0.5 + 0.30 * cos(time * 0.09 + fi * 2.3)
      );
      float d = distance(p, center);
      vec3 tint = mix(accent, to, fi / 3.0);
      color += tint * smoothstep(0.62, 0.0, d) * 0.34;
    }
    return color;
  }

  if (preset == 2) {
    // Waves: layered horizontal bands.
    float wave = sin(uv.x * 5.0 + time * 0.35) * 0.05
               + sin(uv.x * 2.2 - time * 0.22) * 0.07;
    float bands = smoothstep(0.0, 1.0, uv.y + wave + 0.1 * sin(uv.x * 3.5 - time * 0.18));
    vec3 color = mix(from * 0.7, to, bands);
    float crest = smoothstep(0.06, 0.0, abs(uv.y + wave - 0.55));
    return color + accent * crest * 0.22;
  }

  if (preset == 3) {
    // Plasma: interference of three waves.
    float v = sin(p.x * 4.0 + time * 0.3)
            + sin(p.y * 5.0 - time * 0.22)
            + sin((p.x + p.y) * 3.2 + time * 0.17);
    float t = clamp(v / 6.0 + 0.5, 0.0, 1.0);
    vec3 color = mix(from, to, smoothstep(0.1, 0.9, t));
    return color + accent * smoothstep(0.75, 1.0, t) * 0.18;
  }

  if (preset == 4) {
    // Sunset: deep vertical gradient with a slow sun.
    float horizon = smoothstep(1.0, 0.15, uv.y);
    vec3 color = mix(from * 0.35, to, horizon);
    vec2 sun = vec2(0.62 + 0.06 * sin(time * 0.07), 0.28 + 0.02 * cos(time * 0.05));
    float glow = smoothstep(0.55, 0.0, distance(uv, sun));
    color += accent * glow * 0.55;
    float haze = smoothstep(0.08, 0.0, abs(uv.y - 0.52));
    return color + accent * haze * 0.16;
  }

  // Silk: domain-warped fbm.
  vec2 warp = vec2(
    fbm(p * 1.1 + time * 0.03),
    fbm(p * 1.1 + vec2(5.2, 1.3) - time * 0.025)
  );
  float silk = fbm(p * 1.8 + warp * 2.4 + time * 0.04);
  float folds = smoothstep(0.18, 0.82, silk);
  vec3 color = mix(from * 0.6, to, folds);
  return color + accent * pow(folds, 3.0) * 0.2;
}

void main() {
  if (u_kind == 2) {
    vec2 uv = u_uvRect.xy + clamp(v_uv, 0.0, 1.0) * u_uvRect.zw;
    vec4 texel = texture(u_texture, uv);
    vec3 straight = texel.a > 0.0001 ? texel.rgb / texel.a : vec3(0.0);
    out_color = vec4(straight, 1.0);
    return;
  }

  vec3 color;
  if (u_kind == 0) {
    color = u_from;
  } else if (u_preset >= 0) {
    color = presetColor(u_preset, v_uv, u_from, u_to, u_time);
  } else {
    float t;
    if (u_radial) {
      float d = length((v_uv - 0.5) * vec2(1.35, 1.0));
      t = clamp(d * 1.5, 0.0, 1.0);
    } else {
      // CSS angles: 0deg points up, 90deg right. v_uv has a top-left origin.
      vec2 dir = vec2(sin(u_angle), -cos(u_angle));
      t = clamp(dot(v_uv - 0.5, dir) + 0.5, 0.0, 1.0);
    }
    color = mix(u_from, u_to, smoothstep(0.0, 1.0, t));
  }

  // Subtle vignette keeps the frame grounded without a texture fetch.
  float vignette = smoothstep(1.08, 0.22, length((v_uv - 0.5) * vec2(1.1, 1.0)));
  color *= 0.84 + 0.16 * vignette;
  out_color = vec4(color, 1.0);
}
`;

export const LAYER_VERTEX = `#version 300 es
in vec2 a_pos;
uniform vec4 u_rect;        // x, y, width, height in device pixels
uniform vec2 u_resolution;  // device pixels
uniform float u_rotation;   // radians
uniform float u_expand;     // shadow/frame expansion in device pixels
out vec2 v_local;

void main() {
  vec2 content = u_rect.zw;
  vec2 size = content + vec2(u_expand * 2.0);
  vec2 local = (a_pos - 0.5) * size;
  float c = cos(u_rotation);
  float s = sin(u_rotation);
  vec2 rotated = vec2(local.x * c - local.y * s, local.x * s + local.y * c);
  vec2 center = u_rect.xy + content * 0.5;
  vec2 px = center + rotated;
  vec2 clip = vec2(px.x / u_resolution.x * 2.0 - 1.0, 1.0 - px.y / u_resolution.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
  v_local = local;
}
`;

export const LAYER_FRAGMENT = `#version 300 es
precision highp float;

in vec2 v_local;
uniform sampler2D u_texture;
uniform vec2 u_size;         // content size in device pixels
uniform float u_radius;      // device pixels
uniform float u_opacity;
uniform float u_expand;
uniform float u_shadowAlpha;
uniform float u_shadowBlur;
uniform vec2 u_shadowOffset;
uniform vec4 u_uvRect;

uniform int u_frame;         // 0 none, 1 macOS, 2 browser, 3 laptop, 4 phone
uniform float u_framePad;
uniform vec3 u_frameColor;
uniform int u_maskKind;
uniform int u_maskNextKind;
uniform float u_maskMorph;
uniform float u_maskRadius;
uniform float u_maskFeather;
uniform float u_borderWidth;
uniform vec3 u_borderColor;
uniform sampler2D u_matte;
uniform float u_matteEnabled;
uniform float u_matteSoftness;
out vec4 out_color;

float roundedBox(vec2 p, vec2 halfSize, float radius) {
  vec2 q = abs(p) - halfSize + radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}

// 0 rounded rect, 1 circle, 2 rounded square, 3 rectangle, 4 full.
float shapeDistance(vec2 p, vec2 size, float radius, int kind) {
  float shortSide = min(size.x, size.y);
  if (kind == 1) return length(p) - shortSide * 0.5;
  if (kind == 2) {
    float r = radius > 0.0 ? min(radius, shortSide * 0.5) : shortSide * 0.18;
    return roundedBox(p, size * 0.5, r);
  }
  if (kind == 3) return roundedBox(p, size * 0.5, 0.0);
  if (kind == 4) return roundedBox(p, size * 0.5, 0.0);
  return roundedBox(p, size * 0.5, min(radius, shortSide * 0.5));
}

void main() {
  vec2 p = v_local;
  float radius = min(u_radius, min(u_size.x, u_size.y) * 0.5);
  float distanceToEdge = shapeDistance(p, u_size, u_maskRadius, u_maskKind);
  if (u_maskNextKind != u_maskKind && u_maskMorph > 0.0) {
    float nextDistance = shapeDistance(p, u_size, u_maskRadius, u_maskNextKind);
    distanceToEdge = mix(distanceToEdge, nextDistance, u_maskMorph);
  }
  float feather = max(u_maskFeather, 0.75);
  float mask = 1.0 - smoothstep(-feather, 0.75, distanceToEdge);

  vec2 contentUv = clamp(p / max(u_size, vec2(1.0)) + 0.5, 0.0, 1.0);
  vec2 uv = u_uvRect.xy + contentUv * u_uvRect.zw;
  vec4 texel = texture(u_texture, uv);
  vec3 straight = texel.a > 0.0001 ? texel.rgb / texel.a : vec3(0.0);
  float contentAlpha = texel.a * mask * u_opacity;

  // Webcam matte: multiply the person alpha into the layer. The mask is sampled
  // with the same crop/cover UVs as the colour, so the silhouette stays aligned.
  if (u_matteEnabled > 0.5) {
    float confidence = texture(u_matte, uv).r;
    float edge = max(0.001, clamp(u_matteSoftness, 0.0, 1.0) * 0.5);
    contentAlpha *= smoothstep(0.5 - edge, 0.5 + edge, confidence);
  }

  vec3 contentRgb = straight * contentAlpha;

  float frameMask = 0.0;
  vec3 frameRgb = u_frameColor;
  float frameForeground = 0.0;
  vec3 foregroundRgb = vec3(0.0);
  vec2 outerHalf = u_size * 0.5 + vec2(u_framePad);
  float outerRadius = min(radius + u_framePad, min(outerHalf.x, outerHalf.y));

  if (u_frame > 0) {
    float frameDistance = roundedBox(p, outerHalf, outerRadius);
    frameMask = 1.0 - smoothstep(-0.75, 0.75, frameDistance);
    // Keep the bezel as a ring: the content area stays fully transparent so a
    // semi-transparent clip does not tint with the frame colour.
    float contentDistance = roundedBox(p, u_size * 0.5, radius);
    frameMask *= smoothstep(-0.75, 0.75, contentDistance);
    float bar = max(u_framePad, 1.0);

    if (u_frame == 1 || u_frame == 2) {
      float lightRadius = max(1.5, bar * 0.11);
      vec2 base = vec2(-outerHalf.x + bar * 0.6, -outerHalf.y + bar * 0.5);
      for (int i = 0; i < 3; i++) {
        float lightDistance = length(p - (base + vec2(float(i) * lightRadius * 2.8, 0.0))) - lightRadius;
        float lightMask = 1.0 - smoothstep(-0.5, 0.5, lightDistance);
        vec3 lightColor = i == 0
          ? vec3(1.0, 0.37, 0.34)
          : (i == 1 ? vec3(1.0, 0.75, 0.18) : vec3(0.23, 0.90, 0.36));
        frameRgb = mix(frameRgb, lightColor, lightMask);
      }
      if (u_frame == 2) {
        vec2 pillCenter = vec2(0.0, -outerHalf.y + bar * 0.5);
        float pillDistance = roundedBox(
          p - pillCenter,
          vec2(outerHalf.x * 0.55, max(2.0, bar * 0.2)),
          bar * 0.2
        );
        float pillMask = 1.0 - smoothstep(-0.5, 0.5, pillDistance);
        frameRgb = mix(frameRgb, vec3(0.15, 0.18, 0.22), pillMask * 0.9);
      }
    } else if (u_frame == 3) {
      vec2 baseCenter = vec2(0.0, u_size.y * 0.5 + u_framePad * 0.5);
      float baseDistance = roundedBox(
        p - baseCenter,
        vec2(u_size.x * 0.5 + u_framePad * 1.1, max(2.0, u_framePad * 0.28)),
        u_framePad * 0.22
      );
      float baseMask = 1.0 - smoothstep(-0.5, 0.5, baseDistance);
      frameRgb = mix(frameRgb, vec3(0.18, 0.21, 0.26), baseMask);
    } else if (u_frame == 4) {
      vec2 notchCenter = vec2(0.0, -u_size.y * 0.5 + u_framePad * 0.12);
      float notchDistance = roundedBox(
        p - notchCenter,
        vec2(u_size.x * 0.16, max(2.0, u_framePad * 0.22)),
        u_framePad * 0.18
      );
      frameForeground = 1.0 - smoothstep(-0.75, 0.75, notchDistance);
      foregroundRgb = vec3(0.015, 0.02, 0.03);

      vec2 homeCenter = vec2(0.0, u_size.y * 0.5 - u_framePad * 0.16);
      float homeDistance = roundedBox(
        p - homeCenter,
        vec2(u_size.x * 0.18, max(1.0, u_framePad * 0.05)),
        u_framePad * 0.03
      );
      float homeMask = 1.0 - smoothstep(-0.75, 0.75, homeDistance);
      if (homeMask > frameForeground) {
        frameForeground = homeMask;
        foregroundRgb = vec3(0.70, 0.75, 0.80);
      }
    }
  }

  float shadowDistance = roundedBox(p - u_shadowOffset, u_size * 0.5, radius);
  if (u_frame > 0) {
    shadowDistance = roundedBox(p - u_shadowOffset, outerHalf, outerRadius);
  }
  float shadow = 0.0;
  if (u_shadowAlpha > 0.0) {
    shadow = (1.0 - smoothstep(-u_shadowBlur * 0.5, u_shadowBlur, shadowDistance))
           * u_shadowAlpha * (1.0 - max(mask, frameMask));
  }

  float frameAlpha = frameMask * u_opacity;
  vec3 rgb = frameRgb * frameAlpha;
  float alpha = frameAlpha;
  rgb = contentRgb + rgb * (1.0 - contentAlpha);
  alpha = contentAlpha + alpha * (1.0 - contentAlpha);

  if (u_borderWidth > 0.0) {
    float border = 1.0 - smoothstep(u_borderWidth * 0.5, u_borderWidth * 0.5 + 1.0, abs(distanceToEdge));
    float borderAlpha = border * u_opacity;
    rgb = rgb * (1.0 - borderAlpha) + u_borderColor * borderAlpha;
    alpha = alpha + borderAlpha * (1.0 - alpha);
  }

  if (frameForeground > 0.0) {
    float foreground = frameForeground * u_opacity;
    rgb = rgb * (1.0 - foreground) + foregroundRgb * foreground;
  }

  alpha = alpha + shadow * (1.0 - alpha);
  out_color = vec4(rgb, alpha);
}
`;

/** Position a caption texture over the project rect in device pixels. */
export const CAPTION_VERTEX = `#version 300 es
in vec2 a_pos;
uniform vec4 u_rect;        // x, y, width, height in device pixels
uniform vec2 u_resolution;  // device pixels
out vec2 v_uv;
void main() {
  v_uv = a_pos;
  vec2 px = u_rect.xy + a_pos * u_rect.zw;
  vec2 clip = vec2(px.x / u_resolution.x * 2.0 - 1.0, 1.0 - px.y / u_resolution.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
}
`;

/** Premultiplied Canvas2D caption texture with a global fade opacity. */
export const CAPTION_FRAGMENT = `#version 300 es
precision highp float;

in vec2 v_uv;
uniform sampler2D u_texture;
uniform float u_opacity;
out vec4 out_color;

void main() {
  vec4 texel = texture(u_texture, v_uv);
  out_color = texel * u_opacity;
}
`;

export const FILL_FRAGMENT = `#version 300 es
precision highp float;
uniform vec4 u_color;
out vec4 out_color;
void main() {
  out_color = u_color;
}
`;

/**
 * Cursor quad: `a_pos` is the sprite-local 0..1 coordinate, `u_hotspot` the fractional
 * position of the click point inside the sprite. The fragment shader draws both the sprite
 * and the click ripple with SDFs, so no textures or per-frame allocations are involved.
 */
export const CURSOR_VERTEX = `#version 300 es
in vec2 a_pos;
uniform vec2 u_center;   // hotspot in device pixels
uniform vec2 u_size;     // sprite size in device pixels
uniform vec2 u_hotspot;  // hotspot as a fraction of the sprite
uniform vec2 u_resolution;
out vec2 v_local;

void main() {
  vec2 px = u_center + (a_pos - u_hotspot) * u_size;
  v_local = a_pos;
  gl_Position = vec4(
    px.x / u_resolution.x * 2.0 - 1.0,
    1.0 - px.y / u_resolution.y * 2.0,
    0.0,
    1.0
  );
}
`;

export const CURSOR_FRAGMENT = `#version 300 es
precision highp float;

in vec2 v_local;
uniform vec2 u_size;        // sprite size in device pixels
uniform vec2 u_hotspot;     // hotspot fraction, matches the vertex shader
uniform vec2 u_blur;        // directional blur offset in device pixels
uniform float u_opacity;
uniform int u_style;        // 0 precise, 1 soft, 2 outline
uniform int u_shape;        // 0 arrow, 1 text, 2 crosshair, 3 dot/ring
uniform int u_mode;         // 0 cursor, 1 click ripple
uniform float u_rippleProgress;
out vec4 out_color;

const vec3 GRAPHITE = vec3(0.078, 0.075, 0.063);
const vec3 BONE = vec3(0.914, 0.894, 0.847);

float sdSegment(vec2 p, vec2 a, vec2 b) {
  vec2 pa = p - a;
  vec2 ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}

// Classic pointer polygon with the tip at (0, 0), in sprite units.
float sdArrow(vec2 p) {
  const int N = 7;
  vec2 v[7];
  v[0] = vec2(0.0, 0.0);
  v[1] = vec2(0.62, 0.50);
  v[2] = vec2(0.34, 0.52);
  v[3] = vec2(0.47, 0.82);
  v[4] = vec2(0.37, 0.86);
  v[5] = vec2(0.24, 0.56);
  v[6] = vec2(0.06, 0.74);

  float d = dot(p - v[0], p - v[0]);
  float s = 1.0;
  for (int i = 0, j = N - 1; i < N; j = i, i++) {
    vec2 e = v[j] - v[i];
    vec2 w = p - v[i];
    vec2 b = w - e * clamp(dot(w, e) / dot(e, e), 0.0, 1.0);
    d = min(d, dot(b, b));
    bvec3 c = bvec3(p.y >= v[i].y, p.y < v[j].y, e.x * w.y > e.y * w.x);
    if (all(c) || all(not(c))) s *= -1.0;
  }
  return s * sqrt(d);
}

float sdShape(vec2 p, int shape) {
  if (shape == 1) {
    float stem = sdSegment(p, vec2(0.0, -0.34), vec2(0.0, 0.34)) - 0.032;
    float top = sdSegment(p, vec2(-0.20, -0.36), vec2(0.20, -0.36)) - 0.032;
    float bottom = sdSegment(p, vec2(-0.20, 0.36), vec2(0.20, 0.36)) - 0.032;
    return min(min(stem, top), bottom);
  }
  if (shape == 2) {
    float horizontal = sdSegment(p, vec2(-0.34, 0.0), vec2(0.34, 0.0)) - 0.024;
    float vertical = sdSegment(p, vec2(0.0, -0.34), vec2(0.0, 0.34)) - 0.024;
    return min(horizontal, vertical);
  }
  if (shape == 3) {
    return length(p) - 0.20;
  }
  return sdArrow(p);
}

void main() {
  if (u_mode == 1) {
    // Click ripple: one expanding, fading bone ring. The quad is 2.2x the cursor sprite.
    float radius = mix(0.16, 0.95, clamp(u_rippleProgress, 0.0, 1.0));
    float thickness = max(1.25 / max(u_size.x, 1.0), 0.008);
    float distance = abs(length(v_local - u_hotspot) - radius) - thickness;
    float aa = 1.25 / max(u_size.x, 1.0);
    float alpha = (1.0 - smoothstep(-aa, aa, distance)) * u_opacity;
    vec3 color = BONE;
    out_color = vec4(color * alpha, alpha);
    return;
  }

  float unit = max(u_size.x, 1.0);
  float aa = 1.25 / unit;
  float line = (u_style == 2 ? 2.0 : 1.35) / unit;

  if (u_style == 1) {
    // Soft dot: a compact bone core with a faint graphite halo that keeps it readable on light UI.
    vec2 p = v_local - u_hotspot;
    float dist = length(p);
    float core = 1.0 - smoothstep(0.135 - aa, 0.135 + aa, dist);
    float halo = (1.0 - smoothstep(0.0, 0.30, dist)) * 0.26;
    float alpha = max(core, halo) * u_opacity;
    vec3 color = mix(GRAPHITE, BONE, core);
    out_color = vec4(color * alpha, alpha);
    return;
  }

  vec2 p = v_local - u_hotspot;
  vec2 blur = u_blur / unit;
  float fill = 0.0;
  float outline = 0.0;

  if (dot(blur, blur) > 1e-8) {
    float total = 0.0;
    for (int i = 0; i < 5; i++) {
      float u = (float(i) - 2.0) * 0.5;
      float weight = exp(-1.4 * u * u);
      vec2 q = p + blur * u;
      float distance = sdShape(q, u_shape);
      fill += (1.0 - smoothstep(-aa, aa, distance)) * weight;
      outline += (1.0 - smoothstep(line - aa, line + aa, abs(distance))) * weight;
      total += weight;
    }
    fill /= total;
    outline /= total;
  } else {
    float distance = sdShape(p, u_shape);
    fill = 1.0 - smoothstep(-aa, aa, distance);
    outline = 1.0 - smoothstep(line - aa, line + aa, abs(distance));
  }

  float fillAlpha = u_style == 2 ? 0.0 : fill * 0.92;
  float outlineAlpha = u_style == 2 ? outline * 0.96 : outline;
  vec3 color = mix(GRAPHITE, BONE, outlineAlpha);
  float alpha = max(fillAlpha, outlineAlpha) * u_opacity;
  out_color = vec4(color * alpha, alpha);
}
`;

export const POST_FRAGMENT = `#version 300 es
precision highp float;

in vec2 v_uv;
uniform sampler2D u_texture;
uniform vec2 u_velocity;      // normalized UV offset at half a frame
uniform vec2 u_resolution;    // device pixels
uniform vec3 u_spotlight;     // centre px (x, y), radius px
uniform vec3 u_spotlightMeta; // feather px, dim 0..1, enabled
out vec4 out_color;

vec4 motionBlurred(vec2 uv) {
  if (dot(u_velocity, u_velocity) < 1e-12) return texture(u_texture, uv);
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = 0; i < 8; i++) {
    float u = (float(i) + 0.5) / 8.0 * 2.0 - 1.0;
    float weight = exp(-2.0 * u * u);
    sum += texture(u_texture, uv + u_velocity * u) * weight;
    total += weight;
  }
  return sum / total;
}

void main() {
  vec4 base = motionBlurred(v_uv);
  if (u_spotlightMeta.z < 0.5) {
    out_color = base;
    return;
  }

  float distanceToFocus = length(v_uv * u_resolution - u_spotlight.xy) - u_spotlight.z;
  float feather = max(u_spotlightMeta.x, 0.5);
  float mask = 1.0 - smoothstep(-feather, 0.0, distanceToFocus);
  if (mask > 0.999) {
    out_color = base;
    return;
  }

  float blurRadius = max(4.0, feather * 0.5);
  vec4 sum = vec4(0.0);
  for (int i = 0; i < 8; i++) {
    float angle = (float(i) + 0.5) / 8.0 * 6.2831853;
    vec2 offset = vec2(cos(angle), sin(angle)) * blurRadius / u_resolution;
    sum += texture(u_texture, v_uv + offset);
  }
  vec4 blurred = sum / 8.0;
  vec3 dimmed = blurred.rgb * (1.0 - clamp(u_spotlightMeta.y, 0.0, 1.0));
  out_color = vec4(mix(dimmed, base.rgb, mask), 1.0);
}
`;

/** Copy a sub-rect of the scene into the block blur scratch target. */
export const BLUR_CAPTURE_FRAGMENT = `#version 300 es
precision highp float;

in vec2 v_uv;
uniform sampler2D u_texture;
uniform vec4 u_uvRect;  // x, y, width, height in source UV
out vec4 out_color;

void main() {
  out_color = texture(u_texture, u_uvRect.xy + v_uv * u_uvRect.zw);
}
`;

/** One separable Gaussian axis; run twice (horizontal, then vertical). */
export const SEPARABLE_BLUR_FRAGMENT = `#version 300 es
precision highp float;

in vec2 v_uv;
uniform sampler2D u_texture;
uniform vec2 u_step;     // full-texture UV per tap
uniform vec2 u_uvScale;  // active sub-rect of the fixed scratch target
uniform vec2 u_uvMax;    // last valid texel centre inside that sub-rect
out vec4 out_color;

vec4 tap(vec2 uv) {
  return texture(u_texture, clamp(uv, vec2(0.0), u_uvMax));
}

void main() {
  vec2 uv = v_uv * u_uvScale;
  vec4 sum = tap(uv) * 0.2042;
  sum += (tap(uv + u_step) + tap(uv - u_step)) * 0.1802;
  sum += (tap(uv + u_step * 2.0) + tap(uv - u_step * 2.0)) * 0.1238;
  sum += (tap(uv + u_step * 3.0) + tap(uv - u_step * 3.0)) * 0.0663;
  sum += (tap(uv + u_step * 4.0) + tap(uv - u_step * 4.0)) * 0.0276;
  out_color = sum;
}
`;

/** Composite the blurred region back through the rounded, feathered SDF mask. */
export const BLUR_COMPOSITE_FRAGMENT = `#version 300 es
precision highp float;

uniform sampler2D u_texture;
uniform vec2 u_resolution;
uniform vec4 u_aabb;      // capture rect: x, y (top-left px), width, height
uniform vec2 u_uvScale;   // active sub-rect of the scratch texture
uniform vec2 u_uvMax;     // last valid texel centre inside that sub-rect
uniform vec4 u_block;     // centre x, y (top-left px), half width, half height
uniform vec4 u_block2;    // rotation radians, feather px, radius px, opacity
out vec4 out_color;

float roundedBox(vec2 p, vec2 halfSize, float radius) {
  vec2 q = abs(p) - halfSize + radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}

void main() {
  vec2 screen = vec2(gl_FragCoord.x, u_resolution.y - gl_FragCoord.y);
  vec2 offset = screen - u_block.xy;
  float c = cos(-u_block2.x);
  float s = sin(-u_block2.x);
  vec2 local = vec2(offset.x * c - offset.y * s, offset.x * s + offset.y * c);
  float edge = roundedBox(local, u_block.zw, u_block2.z);
  float feather = max(u_block2.y, 0.75);
  float mask = 1.0 - smoothstep(-feather, 0.0, edge);
  if (mask <= 0.002) discard;

  vec2 bottomLeft = vec2(u_aabb.x, u_resolution.y - u_aabb.y - u_aabb.w);
  vec2 uv = (gl_FragCoord.xy - bottomLeft) / u_aabb.zw * u_uvScale;
  vec4 blurred = texture(u_texture, clamp(uv, vec2(0.0), u_uvMax));
  float alpha = mask * clamp(u_block2.w, 0.0, 1.0);
  out_color = vec4(blurred.rgb * alpha, alpha);
}
`;

export const DOWNSAMPLE_FRAGMENT = `#version 300 es
precision highp float;

in vec2 v_uv;
uniform sampler2D u_texture;
uniform vec2 u_texel;  // 1 / source size
out vec4 out_color;

void main() {
  vec4 sum = texture(u_texture, v_uv) * 4.0;
  sum += texture(u_texture, v_uv + vec2(-u_texel.x, -u_texel.y));
  sum += texture(u_texture, v_uv + vec2( u_texel.x, -u_texel.y));
  sum += texture(u_texture, v_uv + vec2(-u_texel.x,  u_texel.y));
  sum += texture(u_texture, v_uv + vec2( u_texel.x,  u_texel.y));
  out_color = sum / 8.0;
}
`;

export const UPSAMPLE_FRAGMENT = `#version 300 es
precision highp float;

in vec2 v_uv;
uniform sampler2D u_texture;
uniform vec2 u_texel;  // 1 / source size
out vec4 out_color;

void main() {
  vec4 sum = texture(u_texture, v_uv) * 4.0;
  sum += texture(u_texture, v_uv + vec2(-u_texel.x, 0.0)) * 2.0;
  sum += texture(u_texture, v_uv + vec2( u_texel.x, 0.0)) * 2.0;
  sum += texture(u_texture, v_uv + vec2(0.0, -u_texel.y)) * 2.0;
  sum += texture(u_texture, v_uv + vec2(0.0,  u_texel.y)) * 2.0;
  sum += texture(u_texture, v_uv + vec2(-u_texel.x, -u_texel.y));
  sum += texture(u_texture, v_uv + vec2( u_texel.x, -u_texel.y));
  sum += texture(u_texture, v_uv + vec2(-u_texel.x,  u_texel.y));
  sum += texture(u_texture, v_uv + vec2( u_texel.x,  u_texel.y));
  out_color = sum / 16.0;
}
`;
