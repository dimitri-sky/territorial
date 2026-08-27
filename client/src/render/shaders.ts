/** GLSL fragments shared between the terrain, water, sky and cloud materials. */

export const GLSL_NOISE = /* glsl */ `
float hash21(vec2 p) {
  p = fract(p * vec2(127.31, 311.7));
  p += dot(p, p + 41.53);
  return fract(p.x * p.y);
}

float vnoise(vec2 p) {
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
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * vnoise(p);
    p *= 2.07;
    a *= 0.5;
  }
  return v;
}
`;

/**
 * Continental weather over world XZ. The terrain samples this offset along the sun
 * direction so the shadow lands where the cloud actually is, not directly beneath.
 */
export const GLSL_CLOUDS = /* glsl */ `
float cloudCover(vec2 world, float t) {
  vec2 q = world + vec2(t * 7.0, t * 2.6);
  float n = fbm(q * 0.0034) * 0.66 + fbm(q * 0.0091 + vec2(19.0, 7.0)) * 0.34;
  return smoothstep(0.44, 0.78, n);
}
`;

/** Owner IDs travel as two bytes in an RG texture; 0xffff means water. */
export const GLSL_OWNER = /* glsl */ `
float ownerAt(sampler2D tex, vec2 uv) {
  vec2 rg = texture2D(tex, uv).rg;
  return floor(rg.r * 255.0 + 0.5) + floor(rg.g * 255.0 + 0.5) * 256.0;
}

vec3 ownerColor(sampler2D palette, float id) {
  return texture2D(palette, vec2((id + 0.5) / 256.0, 0.5)).rgb;
}
`;
