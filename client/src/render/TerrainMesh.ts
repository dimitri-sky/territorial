import * as THREE from "three";
import { MAP_H, MAP_W } from "@worldclaim/shared";
import { GLSL_NOISE, GLSL_OWNER } from "./shaders.ts";
import { HEIGHT_SCALE, TERRAIN_SEG_X, TERRAIN_SEG_Y } from "./world3d.ts";

export function createTerrainGeometry(segX: number, segY: number): THREE.BufferGeometry {
  const vertsX = segX + 1;
  const vertsY = segY + 1;
  const positions = new Float32Array(vertsX * vertsY * 3);
  const uvs = new Float32Array(vertsX * vertsY * 2);
  const indices = new Uint32Array(segX * segY * 6);
  let p = 0;
  let u = 0;
  for (let y = 0; y < vertsY; y++) {
    const v = y / segY;
    for (let x = 0; x < vertsX; x++) {
      const uu = x / segX;
      positions[p++] = uu * MAP_W;
      positions[p++] = 0;
      positions[p++] = v * MAP_H;
      uvs[u++] = uu;
      uvs[u++] = v;
    }
  }
  let i = 0;
  for (let y = 0; y < segY; y++) {
    for (let x = 0; x < segX; x++) {
      const a = y * vertsX + x;
      const b = a + 1;
      const c = a + vertsX;
      const d = c + 1;
      indices[i++] = a;
      indices[i++] = c;
      indices[i++] = b;
      indices[i++] = b;
      indices[i++] = c;
      indices[i++] = d;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  geo.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(new THREE.BufferAttribute(indices, 1));
  geo.computeBoundingSphere();
  return geo;
}

const TERRAIN_VERT = /* glsl */ `
uniform sampler2D heightMap;
uniform float heightScale;
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  float h = texture2D(heightMap, uv).r * heightScale + 0.2;
  vec3 pos = vec3(position.x, h, position.z);
  vec4 world = modelMatrix * vec4(pos, 1.0);
  vWorldPos = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const TERRAIN_FRAG = /* glsl */ `
uniform sampler2D heightMap;
uniform sampler2D albedoMap;
uniform sampler2D ownerMap;
uniform sampler2D paletteMap;
uniform sampler2D landMap;
uniform vec2 mapSize;
uniform float heightScale;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform vec3 ambientColor;
uniform float dayFactor;
uniform vec2 cloudOffset;
varying vec2 vUv;
varying vec3 vWorldPos;
${GLSL_NOISE}
${GLSL_OWNER}

void main() {
  float land = texture2D(landMap, vUv).r;
  if (land < 0.5) discard;
  vec2 texel = 1.0 / mapSize;
  float hL = texture2D(heightMap, vUv - vec2(texel.x, 0.0)).r * heightScale;
  float hR = texture2D(heightMap, vUv + vec2(texel.x, 0.0)).r * heightScale;
  float hD = texture2D(heightMap, vUv - vec2(0.0, texel.y)).r * heightScale;
  float hU = texture2D(heightMap, vUv + vec2(0.0, texel.y)).r * heightScale;
  vec3 normal = normalize(vec3(hL - hR, 2.0, hD - hU));
  vec3 albedo = texture2D(albedoMap, vUv).rgb;
  float ownerId = decodeOwner(ownerMap, vUv);
  vec3 color = albedo;
  if (ownerId < 0.5) {
    color = mix(color, vec3(0.66, 0.62, 0.54), 0.28);
  } else if (ownerId < 65534.5) {
    vec3 pc = texture2D(paletteMap, vec2((ownerId + 0.5) / 256.0, 0.5)).rgb;
    vec3 fill = mix(pc, vec3(1.0), 0.48);
    color = mix(color, fill, 0.52);
    float b = 0.0;
    b += float(decodeOwner(ownerMap, vUv + vec2(texel.x, 0.0)) != ownerId);
    b += float(decodeOwner(ownerMap, vUv - vec2(texel.x, 0.0)) != ownerId);
    b += float(decodeOwner(ownerMap, vUv + vec2(0.0, texel.y)) != ownerId);
    b += float(decodeOwner(ownerMap, vUv - vec2(0.0, texel.y)) != ownerId);
    float edge =
      float(vUv.x < texel.x || vUv.y < texel.y || vUv.x > 1.0 - texel.x || vUv.y > 1.0 - texel.y);
    b += edge;
    color = mix(color, pc, min(1.0, b) * 0.72);
    color += pc * 0.2 * (1.0 - dayFactor);
  }
  float ndl = max(dot(normal, normalize(sunDir)), 0.0);
  float wrap = ndl * 0.62 + 0.38;
  vec3 lit = color * (ambientColor + sunColor * wrap);
  float clouds = cloudField(vUv, cloudOffset);
  float shadow = mix(1.0, 0.58, smoothstep(0.46, 0.74, clouds) * dayFactor);
  lit *= shadow * mix(0.22, 1.0, dayFactor);
  gl_FragColor = vec4(lit, 1.0);
  #include <colorspace_fragment>
}
`;

const BORDER_VERT = /* glsl */ `
uniform sampler2D heightMap;
uniform float heightScale;
varying vec2 vUv;
void main() {
  vUv = uv;
  float h = texture2D(heightMap, uv).r * heightScale + 1.35;
  vec3 pos = vec3(position.x, h, position.z);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(pos, 1.0);
}
`;

const BORDER_FRAG = /* glsl */ `
uniform sampler2D ownerMap;
uniform sampler2D paletteMap;
uniform sampler2D landMap;
uniform vec2 mapSize;
uniform float dayFactor;
varying vec2 vUv;
${GLSL_OWNER}

void main() {
  if (texture2D(landMap, vUv).r < 0.5) discard;
  float ownerId = decodeOwner(ownerMap, vUv);
  if (ownerId < 0.5 || ownerId > 65534.0) discard;
  vec2 texel = 1.0 / mapSize;
  float b = 0.0;
  b += float(decodeOwner(ownerMap, vUv + vec2(texel.x, 0.0)) != ownerId);
  b += float(decodeOwner(ownerMap, vUv - vec2(texel.x, 0.0)) != ownerId);
  b += float(decodeOwner(ownerMap, vUv + vec2(0.0, texel.y)) != ownerId);
  b += float(decodeOwner(ownerMap, vUv - vec2(0.0, texel.y)) != ownerId);
  if (b < 0.5) discard;
  vec3 pc = texture2D(paletteMap, vec2((ownerId + 0.5) / 256.0, 0.5)).rgb;
  float glow = min(1.0, b * 0.55);
  float a = glow * mix(0.95, 0.72, dayFactor);
  gl_FragColor = vec4(pc * mix(1.35, 1.05, dayFactor), a);
  #include <colorspace_fragment>
}
`;

export type TerrainUniforms = {
  heightMap: { value: THREE.Texture };
  albedoMap: { value: THREE.Texture };
  ownerMap: { value: THREE.Texture };
  paletteMap: { value: THREE.Texture };
  landMap: { value: THREE.Texture };
  mapSize: { value: THREE.Vector2 };
  heightScale: { value: number };
  sunDir: { value: THREE.Vector3 };
  sunColor: { value: THREE.Color };
  ambientColor: { value: THREE.Color };
  dayFactor: { value: number };
  cloudOffset: { value: THREE.Vector2 };
};

export function createTerrain(opts: {
  heightTex: THREE.Texture;
  albedoTex: THREE.Texture;
  ownerTex: THREE.Texture;
  paletteTex: THREE.Texture;
  landTex: THREE.Texture;
}): { mesh: THREE.Mesh; borderMesh: THREE.Mesh; uniforms: TerrainUniforms; geometry: THREE.BufferGeometry } {
  const geometry = createTerrainGeometry(TERRAIN_SEG_X, TERRAIN_SEG_Y);
  const uniforms: TerrainUniforms = {
    heightMap: { value: opts.heightTex },
    albedoMap: { value: opts.albedoTex },
    ownerMap: { value: opts.ownerTex },
    paletteMap: { value: opts.paletteTex },
    landMap: { value: opts.landTex },
    mapSize: { value: new THREE.Vector2(MAP_W, MAP_H) },
    heightScale: { value: HEIGHT_SCALE },
    sunDir: { value: new THREE.Vector3(0.35, 0.85, 0.25) },
    sunColor: { value: new THREE.Color(1.0, 0.95, 0.85) },
    ambientColor: { value: new THREE.Color(0.22, 0.26, 0.34) },
    dayFactor: { value: 1 },
    cloudOffset: { value: new THREE.Vector2() },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: TERRAIN_VERT,
    fragmentShader: TERRAIN_FRAG,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  const borderMat = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: BORDER_VERT,
    fragmentShader: BORDER_FRAG,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    toneMapped: false,
  });
  const borderMesh = new THREE.Mesh(geometry, borderMat);
  borderMesh.frustumCulled = false;
  borderMesh.renderOrder = 2;
  return { mesh, borderMesh, uniforms, geometry };
}
