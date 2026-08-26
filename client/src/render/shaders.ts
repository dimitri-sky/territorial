export const GLSL_NOISE = /* glsl */ `
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
float noise2(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2(1.0, 0.0)), f.x),
    mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), f.x),
    f.y
  );
}
float fbm(vec2 p) {
  float a = 0.0;
  float b = 0.5;
  for (int i = 0; i < 5; i++) {
    a += b * noise2(p);
    p = p * 2.11 + vec2(17.1, 9.7);
    b *= 0.5;
  }
  return a;
}
float cloudField(vec2 uv, vec2 offset) {
  return fbm(uv * vec2(5.2, 2.7) + offset);
}
`;

export const GLSL_OWNER = /* glsl */ `
float decodeOwner(sampler2D tex, vec2 uv) {
  vec2 rg = texture2D(tex, uv).rg;
  return floor(rg.r * 255.0 + 0.5) + floor(rg.g * 255.0 + 0.5) * 256.0;
}
`;
