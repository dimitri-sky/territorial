import * as THREE from "three";
import { MAP_H, MAP_W } from "@worldclaim/shared";
import { GLSL_CLOUDS, GLSL_NOISE, GLSL_OWNER } from "./shaders.ts";
import { WATER_SEG } from "./world3d.ts";
import type { WorldUniforms } from "./Sky.ts";

/** The sea reaches past the map edges so a tilted camera still sees open water. */
const OCEAN_SPAN = 4;

/** Directional sine trains, shared by the swell and its analytic normal. */
const GLSL_WAVES = /* glsl */ `
float swell(vec2 p, float t) {
  return sin(p.x * 0.075 + p.y * 0.020 + t * 1.30) * 0.62
       + sin(-p.x * 0.031 + p.y * 0.088 + t * 1.05) * 0.44;
}

/**
 * The detail factor fades the short chop out with distance. Without it the high
 * frequency terms alias into a shimmering dot grid wherever the sea is seen edge-on.
 */
vec3 waterNormal(vec2 p, float t, float detail, float macro) {
  float dx = 0.0;
  float dz = 0.0;
  float c1 = cos(p.x * 0.075 + p.y * 0.020 + t * 1.30) * 0.62 * macro;
  dx += c1 * 0.075;
  dz += c1 * 0.020;
  float c2 = cos(-p.x * 0.031 + p.y * 0.088 + t * 1.05) * 0.44 * macro;
  dx += c2 * -0.031;
  dz += c2 * 0.088;
  float c3 = cos(p.x * 0.210 - p.y * 0.160 - t * 2.60) * 0.17 * detail;
  dx += c3 * 0.210;
  dz += c3 * -0.160;
  float c4 = cos(p.x * 0.330 + p.y * 0.290 + t * 3.40) * 0.11 * detail * detail;
  dx += c4 * 0.330;
  dz += c4 * 0.290;
  return normalize(vec3(-dx, 1.0, -dz));
}
`;

const WATER_VERT = /* glsl */ `
${GLSL_WAVES}

uniform sampler2D uTerrain;
uniform vec2 uMapSize;
uniform float uTime;
varying vec3 vWorld;
varying vec2 vUv;
varying float vInside;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vUv = world.xz / uMapSize;
  vInside = (vUv.x >= 0.0 && vUv.x <= 1.0 && vUv.y >= 0.0 && vUv.y <= 1.0) ? 1.0 : 0.0;
  float shore = vInside > 0.5 ? texture2D(uTerrain, vUv).g : 1.0;
  // Damped at the shoreline so the swell cannot poke through beach tiles.
  world.y += swell(world.xz, uTime) * smoothstep(0.0, 0.09, shore);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const WATER_FRAG = /* glsl */ `
${GLSL_NOISE}
${GLSL_CLOUDS}
${GLSL_OWNER}
${GLSL_WAVES}

uniform sampler2D uTerrain;
uniform sampler2D uOwner;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform vec3 uHorizon;
uniform float uNight;
uniform vec2 uCloudOffset;
uniform float uFog;
varying vec3 vWorld;
varying vec2 vUv;
varying float vInside;

const vec3 DEEP = vec3(0.030, 0.095, 0.215);
const vec3 SHELF = vec3(0.070, 0.245, 0.330);
const vec3 FOAM = vec3(0.92, 0.96, 0.98);

void main() {
  float shore = 1.0;
  if (vInside > 0.5) {
    // The owner grid already encodes the land mask exactly, so the coastline the
    // ocean carves matches the one the simulation plays on.
    if (ownerAt(uOwner, vUv) < 60000.0) discard;
    shore = texture2D(uTerrain, vUv).g;
  }

  float dist = length(vWorld - cameraPosition);
  float detail = exp(-dist * 0.0016);
  float macro = exp(-dist * 0.00035);
  vec3 n = waterNormal(vWorld.xz, uTime, detail, macro);
  vec3 viewDir = normalize(cameraPosition - vWorld);
  vec3 halfDir = normalize(uSunDir + viewDir);

  float shallow = 1.0 - smoothstep(0.0, 0.20, shore);
  vec3 base = mix(DEEP, SHELF, shallow);

  float ndl = max(dot(n, uSunDir), 0.0);
  vec3 col = base * (uAmbient + uSunColor * (0.30 + 0.55 * ndl));
  col = mix(col, uHorizon, pow(1.0 - max(dot(n, viewDir), 0.0), 4.0) * 0.55);
  // Broaden and dim the glint as the chop fades, so it settles into one sun streak.
  float gloss = mix(26.0, 140.0, detail);
  col += uSunColor * pow(max(dot(n, halfDir), 0.0), gloss) * (0.35 + 1.25 * detail)
       * macro * (1.0 - uNight * 0.65);
  col *= 1.0 - 0.26 * cloudCover(vWorld.xz + uCloudOffset, uTime);

  float band = smoothstep(0.060, 0.0, shore);
  float pulse = 0.5 + 0.5 * sin(shore * 240.0 - uTime * 2.6 + fbm(vWorld.xz * 0.06) * 4.0);
  col = mix(col, FOAM * (uAmbient + uSunColor * 0.85), clamp(band * pulse, 0.0, 1.0) * 0.55);
  // Water mirrors the sky, so after dark it settles on the night horizon instead of
  // multiplying an already-dark blue down into an unreadable void.
  col = mix(col, uHorizon * 0.9, uNight * 0.5);
  col = mix(col, uHorizon, (1.0 - exp(-dist * uFog)) * 0.55);

  gl_FragColor = vec4(col, 1.0);
}
`;

export class Water {
  readonly mesh: THREE.Mesh;
  private readonly geometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;

  constructor(terrainTex: THREE.DataTexture, ownerTex: THREE.DataTexture, shared: WorldUniforms) {
    this.geometry = new THREE.PlaneGeometry(
      MAP_W * OCEAN_SPAN,
      MAP_H * OCEAN_SPAN,
      WATER_SEG,
      WATER_SEG,
    );
    this.geometry.rotateX(-Math.PI / 2);
    this.geometry.translate(MAP_W / 2, 0, MAP_H / 2);

    this.material = new THREE.ShaderMaterial({
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      toneMapped: false,
      uniforms: {
        uTerrain: { value: terrainTex },
        uOwner: { value: ownerTex },
        uMapSize: { value: new THREE.Vector2(MAP_W, MAP_H) },
        uFog: shared.uFog,
        uTime: shared.uTime,
        uSunDir: shared.uSunDir,
        uSunColor: shared.uSunColor,
        uAmbient: shared.uAmbient,
        uHorizon: shared.uHorizon,
        uNight: shared.uNight,
        uCloudOffset: shared.uCloudOffset,
      },
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
  }
}
