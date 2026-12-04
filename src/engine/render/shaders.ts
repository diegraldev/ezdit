export const BACKGROUND_VERTEX = `#version 300 es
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
uniform vec3 u_from;
uniform vec3 u_to;
uniform float u_angle;
uniform float u_time;
out vec4 out_color;

void main() {
  vec2 dir = vec2(cos(u_angle), sin(u_angle));
  float t = clamp(dot(v_uv - 0.5, dir) + 0.5, 0.0, 1.0);
  vec3 color = mix(u_from, u_to, smoothstep(0.0, 1.0, t));

  // Soft moving light keeps the backdrop alive without a texture fetch.
  vec2 glowPos = vec2(0.72 + 0.05 * sin(u_time * 0.21), 0.22 + 0.04 * cos(u_time * 0.17));
  float glow = smoothstep(0.55, 0.0, distance(v_uv, glowPos));
  color += vec3(0.05, 0.12, 0.10) * glow * 0.55;

  float vignette = smoothstep(0.95, 0.35, distance(v_uv, vec2(0.5)));
  color *= 0.78 + 0.22 * vignette;

  out_color = vec4(color, 1.0);
}
`;

export const LAYER_VERTEX = `#version 300 es
in vec2 a_pos;
uniform vec4 u_rect;        // x, y, width, height in device pixels
uniform vec2 u_resolution;  // device pixels
uniform float u_rotation;
out vec2 v_uv;

void main() {
  vec2 local = a_pos * u_rect.zw;
  vec2 centered = local - u_rect.zw * 0.5;
  float c = cos(u_rotation);
  float s = sin(u_rotation);
  vec2 rotated = vec2(centered.x * c - centered.y * s, centered.x * s + centered.y * c);
  vec2 px = u_rect.xy + u_rect.zw * 0.5 + rotated;
  vec2 clip = vec2(px.x / u_resolution.x * 2.0 - 1.0, 1.0 - px.y / u_resolution.y * 2.0);
  gl_Position = vec4(clip, 0.0, 1.0);
  v_uv = a_pos;
}
`;

export const LAYER_FRAGMENT = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_texture;
uniform vec2 u_size;     // device pixels
uniform float u_radius;  // device pixels
uniform float u_opacity;
out vec4 out_color;

float roundedBox(vec2 p, vec2 halfSize, float radius) {
  vec2 q = abs(p) - halfSize + radius;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - radius;
}

void main() {
  vec2 p = (v_uv - 0.5) * u_size;
  float radius = min(u_radius, min(u_size.x, u_size.y) * 0.5);
  float distanceToEdge = roundedBox(p, u_size * 0.5, radius);
  float mask = 1.0 - smoothstep(-1.0, 0.5, distanceToEdge);

  // Canvas and VideoFrame rows upload top-left first, so v=0 is the top row.
  vec4 texel = texture(u_texture, v_uv);
  float alpha = texel.a * mask * u_opacity;
  if (alpha <= 0.001) discard;
  out_color = vec4(texel.rgb * mask * u_opacity, alpha);
}
`;
