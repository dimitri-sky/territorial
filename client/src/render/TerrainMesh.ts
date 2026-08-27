import * as THREE from "three";
import { MAP_H, MAP_W } from "@worldclaim/shared";
import { GLSL_CLOUDS, GLSL_NOISE, GLSL_OWNER } from "./shaders.ts";
import { HEIGHT_SCALE, TERRAIN_SEG_X, TERRAIN_SEG_Y } from "./world3d.ts";
import type { WorldUniforms } from "./Sky.ts";

/**
 * The border pass duplicates the terrain surface, so it needs to win the depth test
 * against the very geometry it traces. Lifting it far enough to clear neighbouring
 * relief would leave it visibly floating, so it hugs the ground and takes a depth
 * bias instead; without that, low camera angles shred every border into a sawtooth.
 */
const BORDER_LIFT = 1.5;

/**
 * A plane spanning MAP_W x MAP_H world units. The vertex shader displaces Y from
 * the height texture; the fragment shader derives normals from neighbouring height
 * texels, so the half-resolution mesh still shows full-resolution relief.
 */
export function buildTerrainGrid(segX: number, segY: number): THREE.BufferGeometry {
  const vx = segX + 1;
  const vy = segY + 1;
  const pos = new Float32Array(vx * vy * 3);
  let p = 0;
  for (let j = 0; j < vy; j++) {
    const z = (j / segY) * MAP_H;
    for (let i = 0; i < vx; i++) {
      pos[p++] = (i / segX) * MAP_W;
      pos[p++] = 0;
      pos[p++] = z;
    }
  }
  const index = new Uint32Array(segX * segY * 6);
  let k = 0;
  for (let j = 0; j < segY; j++) {
    for (let i = 0; i < segX; i++) {
      const a = j * vx + i;
      const b = a + 1;
      const c = a + vx;
      const d = c + 1;
      index[k++] = a;
      index[k++] = c;
      index[k++] = b;
      index[k++] = b;
      index[k++] = c;
      index[k++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.boundingSphere = new THREE.Sphere(
    new THREE.Vector3(MAP_W / 2, HEIGHT_SCALE / 2, MAP_H / 2),
    Math.hypot(MAP_W, MAP_H) / 2 + HEIGHT_SCALE,
  );
  return geo;
}

const TERRAIN_VERT = /* glsl */ `
uniform sampler2D uTerrain;
uniform vec2 uMapSize;
uniform vec2 uTexel;
uniform float uHeightScale;
uniform float uLift;
varying vec2 vUv;
varying vec3 vWorld;

void main() {
  vUv = position.xz / uMapSize;
  float h = texture2D(uTerrain, vUv + uTexel * 0.5).r * uHeightScale;
  vec3 p = vec3(position.x, h + uLift, position.z);
  vWorld = p;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
}
`;

const TERRAIN_FRAG = /* glsl */ `
${GLSL_NOISE}
${GLSL_CLOUDS}
${GLSL_OWNER}

uniform sampler2D uTerrain;
uniform sampler2D uOwner;
uniform sampler2D uPalette;
uniform sampler2D uAlbedo;
uniform vec2 uTexel;
uniform float uHeightScale;
uniform float uTime;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform vec3 uHorizon;
uniform float uNight;
uniform vec2 uCloudOffset;
uniform float uFog;
varying vec2 vUv;
varying vec3 vWorld;

/** Shading normals use a 3-texel radius, one geometry quad, so they track the silhouette. */
const float NRAD = 3.0;
/**
 * A tile is ~23km wide but only ~35m tall per height step, so the 132-unit relief is
 * a ~300x exaggeration. Read literally every tile is a cliff, which turns lighting
 * into per-texel noise, so shading uses a gentler gradient than the silhouette does.
 */
const float SHADE_DAMP = 1.0;

float heightAt(vec2 uv) {
  return texture2D(uTerrain, uv).r * uHeightScale;
}

float differs(vec2 uv, float id) {
  return step(0.5, abs(ownerAt(uOwner, uv) - id));
}

void main() {
  float id = ownerAt(uOwner, vUv);
  if (id > 60000.0) discard;

  vec2 huv = vUv + uTexel * 0.5;
  vec2 step2 = uTexel * NRAD;
  float hl = heightAt(huv - vec2(step2.x, 0.0));
  float hr = heightAt(huv + vec2(step2.x, 0.0));
  float hd = heightAt(huv - vec2(0.0, step2.y));
  float hu = heightAt(huv + vec2(0.0, step2.y));
  vec3 n = normalize(vec3((hl - hr) * SHADE_DAMP, 2.0 * NRAD, (hd - hu) * SHADE_DAMP));

  float elev = heightAt(huv) / uHeightScale;
  float slope = clamp(1.0 - n.y, 0.0, 1.0);
  float shore = texture2D(uTerrain, huv).b;

  vec3 base = texture2D(uAlbedo, huv).rgb;
  base = mix(base, vec3(0.44, 0.41, 0.38), smoothstep(0.35, 0.85, slope) * 0.5);
  // The blur that tames the relief also shaves the peaks, so the snow line sits at
  // ~3km of the surviving 5.5km range rather than at the raw DEM's ceiling.
  base = mix(base, vec3(0.95, 0.96, 0.99), smoothstep(0.34, 0.58, elev));
  base = mix(vec3(0.80, 0.73, 0.56), base, smoothstep(0.0, 0.045, shore));

  vec3 terrCol;
  float terrAlpha;
  if (id < 0.5) {
    terrCol = vec3(0.659, 0.620, 0.541);
    terrAlpha = 0.275;
  } else {
    vec3 c = ownerColor(uPalette, id);
    float d = max(
      max(differs(vUv + vec2(uTexel.x, 0.0), id), differs(vUv - vec2(uTexel.x, 0.0), id)),
      max(differs(vUv + vec2(0.0, uTexel.y), id), differs(vUv - vec2(0.0, uTexel.y), id))
    );
    float edge = step(vUv.x, uTexel.x) + step(1.0 - uTexel.x, vUv.x)
               + step(vUv.y, uTexel.y) + step(1.0 - uTexel.y, vUv.y);
    float border = max(d, step(0.5, edge));
    terrCol = mix(mix(c, vec3(1.0), 0.48), c, border);
    terrAlpha = mix(0.608, 0.961, border);
  }

  float shade = 1.0 - 0.42 * cloudCover(vWorld.xz + uCloudOffset, uTime);
  float lambert = 0.34 + 0.66 * max(dot(n, uSunDir), 0.0);
  vec3 light = uSunColor * lambert * shade + uAmbient;

  // Territory paint takes the full lighting term, otherwise 60% coverage flattens
  // every mountain range the moment a nation claims it.
  vec3 col = mix(base * light, terrCol * (light * 0.96 + 0.06), terrAlpha);
  col += terrCol * terrAlpha * uNight * 0.24 * step(0.5, id);

  float dist = length(vWorld - cameraPosition);
  col = mix(col, uHorizon, (1.0 - exp(-dist * uFog)) * 0.55);

  gl_FragColor = vec4(col, 1.0);
}
`;

const BORDER_FRAG = /* glsl */ `
${GLSL_OWNER}

uniform sampler2D uOwner;
uniform sampler2D uPalette;
uniform vec2 uTexel;
uniform float uNight;
uniform float uBorderAlpha;
varying vec2 vUv;
varying vec3 vWorld;

float differs(vec2 uv, float id) {
  float o = ownerAt(uOwner, uv);
  // A coast is not a frontier. The shoreline foam already draws it, and a 1-texel
  // land/water boundary shreds into a sawtooth once it is lit additively.
  if (o > 60000.0) return 0.0;
  return step(0.5, abs(o - id));
}

void main() {
  float id = ownerAt(uOwner, vUv);
  if (id < 0.5 || id > 60000.0) discard;

  float near = max(
    max(differs(vUv + vec2(uTexel.x, 0.0), id), differs(vUv - vec2(uTexel.x, 0.0), id)),
    max(differs(vUv + vec2(0.0, uTexel.y), id), differs(vUv - vec2(0.0, uTexel.y), id))
  );
  float far = max(
    max(differs(vUv + vec2(uTexel.x * 2.0, 0.0), id), differs(vUv - vec2(uTexel.x * 2.0, 0.0), id)),
    max(differs(vUv + vec2(0.0, uTexel.y * 2.0), id), differs(vUv - vec2(0.0, uTexel.y * 2.0), id))
  );
  float strength = max(near, far * 0.42);
  if (strength < 0.02) discard;

  vec3 c = ownerColor(uPalette, id);
  gl_FragColor = vec4(c * (1.0 + uNight * 0.7), strength * uBorderAlpha);
}
`;

export class TerrainMesh {
  readonly geometry: THREE.BufferGeometry;
  readonly mesh: THREE.Mesh;
  readonly borderMesh: THREE.Mesh;
  private readonly material: THREE.ShaderMaterial;
  private readonly borderMaterial: THREE.ShaderMaterial;

  constructor(
    terrainTex: THREE.DataTexture,
    albedoTex: THREE.Texture,
    ownerTex: THREE.DataTexture,
    paletteTex: THREE.DataTexture,
    shared: WorldUniforms,
  ) {
    this.geometry = buildTerrainGrid(TERRAIN_SEG_X, TERRAIN_SEG_Y);
    const texel = new THREE.Vector2(1 / MAP_W, 1 / MAP_H);
    const mapSize = new THREE.Vector2(MAP_W, MAP_H);

    this.material = new THREE.ShaderMaterial({
      vertexShader: TERRAIN_VERT,
      fragmentShader: TERRAIN_FRAG,
      toneMapped: false,
      uniforms: {
        uTerrain: { value: terrainTex },
        uOwner: { value: ownerTex },
        uPalette: { value: paletteTex },
        uAlbedo: { value: albedoTex },
        uTexel: { value: texel },
        uMapSize: { value: mapSize },
        uHeightScale: { value: HEIGHT_SCALE },
        uLift: { value: 0 },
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

    this.borderMaterial = new THREE.ShaderMaterial({
      vertexShader: TERRAIN_VERT,
      fragmentShader: BORDER_FRAG,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -12,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uTerrain: { value: terrainTex },
        uOwner: { value: ownerTex },
        uPalette: { value: paletteTex },
        uTexel: { value: texel },
        uMapSize: { value: mapSize },
        uHeightScale: { value: HEIGHT_SCALE },
        uLift: { value: BORDER_LIFT },
        uBorderAlpha: { value: 0.42 },
        uNight: shared.uNight,
      },
    });
    this.borderMesh = new THREE.Mesh(this.geometry, this.borderMaterial);
    this.borderMesh.frustumCulled = false;
    this.borderMesh.renderOrder = 3;
  }

  /** Border glow leans brighter after dark, when it is the main readable cue. */
  update(night: number): void {
    this.borderMaterial.uniforms.uBorderAlpha.value = 0.36 + night * 0.34;
  }
}
