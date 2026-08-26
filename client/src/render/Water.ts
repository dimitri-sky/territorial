import * as THREE from "three";
import { MAP_H, MAP_W } from "@worldclaim/shared";
import { GLSL_NOISE } from "./shaders.ts";
import { WATER_SEG_X, WATER_SEG_Y } from "./world3d.ts";

function createWaterGeometry(segX: number, segY: number, pad: number): THREE.BufferGeometry {
  const vertsX = segX + 1;
  const vertsY = segY + 1;
  const positions = new Float32Array(vertsX * vertsY * 3);
  const uvs = new Float32Array(vertsX * vertsY * 2);
  const indices = new Uint32Array(segX * segY * 6);
  const spanX = MAP_W + pad * 2;
  const spanZ = MAP_H + pad * 2;
  let p = 0;
  let u = 0;
  for (let y = 0; y < vertsY; y++) {
    const z = -pad + (y / segY) * spanZ;
    for (let x = 0; x < vertsX; x++) {
      const xx = -pad + (x / segX) * spanX;
      positions[p++] = xx;
      positions[p++] = 0;
      positions[p++] = z;
      uvs[u++] = xx / MAP_W;
      uvs[u++] = z / MAP_H;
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

const WATER_VERT = /* glsl */ `
uniform float time;
varying vec2 vUv;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  float swell = sin(position.x * 0.07 + time * 0.55) * 0.28
    + sin(position.z * 0.095 + time * 0.41) * 0.2;
  vec3 pos = vec3(position.x, swell, position.z);
  vec4 world = modelMatrix * vec4(pos, 1.0);
  vWorldPos = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const WATER_FRAG = /* glsl */ `
uniform sampler2D coastMap;
uniform vec2 mapSize;
uniform float time;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform vec3 ambientColor;
uniform float dayFactor;
uniform vec2 cloudOffset;
varying vec2 vUv;
varying vec3 vWorldPos;
${GLSL_NOISE}

void main() {
  vec2 uv = vUv;
  float coast = texture2D(coastMap, clamp(uv, 0.0, 1.0)).r * 255.0;
  float deep = smoothstep(6.0, 48.0, coast);
  vec3 shallow = vec3(0.08, 0.32, 0.44);
  vec3 ocean = vec3(0.02, 0.07, 0.18);
  vec3 nightOcean = vec3(0.01, 0.02, 0.06);
  vec3 base = mix(shallow, mix(ocean, nightOcean, 1.0 - dayFactor), deep);
  vec2 nUv = uv * vec2(mapSize.x, mapSize.y) * 0.045;
  float n1 = noise2(nUv + vec2(time * 0.07, time * 0.03));
  float n2 = noise2(nUv * 1.7 + vec2(-time * 0.04, time * 0.06));
  vec3 normal = normalize(vec3((n1 - 0.5) * 0.55, 1.0, (n2 - 0.5) * 0.55));
  float ndl = max(dot(normal, normalize(sunDir)), 0.0);
  vec3 view = normalize(cameraPosition - vWorldPos);
  vec3 halfV = normalize(normalize(sunDir) + view);
  float spec = pow(max(dot(normal, halfV), 0.0), 72.0) * dayFactor * 0.35;
  float foam = (1.0 - smoothstep(1.0, 14.0, coast)) * (0.55 + 0.45 * n1);
  vec3 color = base * (ambientColor + sunColor * (0.28 + ndl * 0.55));
  color += sunColor * spec * 0.22;
  color = mix(color, vec3(0.78, 0.88, 0.92), foam * 0.55);
  float clouds = cloudField(uv, cloudOffset);
  color *= mix(1.0, 0.62, smoothstep(0.48, 0.76, clouds) * dayFactor);
  color *= mix(0.28, 1.0, dayFactor);
  float alpha = 0.92;
  gl_FragColor = vec4(color, alpha);
  #include <colorspace_fragment>
}
`;

export function createWater(coastTex: THREE.Texture): {
  mesh: THREE.Mesh;
  uniforms: {
    coastMap: { value: THREE.Texture };
    mapSize: { value: THREE.Vector2 };
    time: { value: number };
    sunDir: { value: THREE.Vector3 };
    sunColor: { value: THREE.Color };
    ambientColor: { value: THREE.Color };
    dayFactor: { value: number };
    cloudOffset: { value: THREE.Vector2 };
  };
} {
  const geo = createWaterGeometry(WATER_SEG_X, WATER_SEG_Y, 90);
  const uniforms = {
    coastMap: { value: coastTex },
    mapSize: { value: new THREE.Vector2(MAP_W, MAP_H) },
    time: { value: 0 },
    sunDir: { value: new THREE.Vector3(0.35, 0.85, 0.25) },
    sunColor: { value: new THREE.Color(1.0, 0.95, 0.85) },
    ambientColor: { value: new THREE.Color(0.18, 0.24, 0.32) },
    dayFactor: { value: 1 },
    cloudOffset: { value: new THREE.Vector2() },
  };
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader: WATER_VERT,
    fragmentShader: WATER_FRAG,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
  const mesh = new THREE.Mesh(geo, material);
  mesh.renderOrder = 0;
  mesh.frustumCulled = false;
  return { mesh, uniforms };
}
