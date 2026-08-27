import * as THREE from "three";
import { MAP_H, MAP_W } from "@worldclaim/shared";
import { GLSL_CLOUDS, GLSL_NOISE } from "./shaders.ts";
import { CLOUD_Y, DAY_SECONDS, clamp } from "./world3d.ts";

/**
 * Lighting and atmosphere uniforms, shared by reference with the terrain and water
 * materials so the day-night cycle only has to be computed once per frame.
 */
export type WorldUniforms = {
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uSunColor: { value: THREE.Color };
  uAmbient: { value: THREE.Color };
  uHorizon: { value: THREE.Color };
  uZenith: { value: THREE.Color };
  uNight: { value: number };
  uCloudOffset: { value: THREE.Vector2 };
  /** Rebuilt per frame from the camera distance so haze does not scale with zoom. */
  uFog: { value: number };
};

export function createWorldUniforms(): WorldUniforms {
  return {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.2, 0.9, -0.38).normalize() },
    uSunColor: { value: new THREE.Color(1, 0.97, 0.92) },
    uAmbient: { value: new THREE.Color(0.16, 0.19, 0.24) },
    uHorizon: { value: new THREE.Color(0.62, 0.74, 0.86) },
    uZenith: { value: new THREE.Color(0.22, 0.45, 0.78) },
    uNight: { value: 0 },
    uCloudOffset: { value: new THREE.Vector2() },
    uFog: { value: 0.0002 },
  };
}

/**
 * Night is moonlight, not darkness. A physically dark night sinks open sea and
 * unowned land into the same black, and this is a strategy map before it is a
 * landscape, so the cycle bottoms out where coastlines still read.
 */
const DAY_SUN = new THREE.Color(1.0, 0.97, 0.92);
const DUSK_SUN = new THREE.Color(1.0, 0.6, 0.34);
const NIGHT_SUN = new THREE.Color(0.30, 0.38, 0.58);
const DAY_AMBIENT = new THREE.Color(0.17, 0.2, 0.25);
const NIGHT_AMBIENT = new THREE.Color(0.20, 0.24, 0.34);
const DAY_HORIZON = new THREE.Color(0.63, 0.75, 0.87);
const DUSK_HORIZON = new THREE.Color(0.93, 0.53, 0.34);
const NIGHT_HORIZON = new THREE.Color(0.10, 0.14, 0.26);
const DAY_ZENITH = new THREE.Color(0.21, 0.44, 0.77);
const NIGHT_ZENITH = new THREE.Color(0.04, 0.06, 0.16);

/** Reconstructs a world-space view ray per pixel, so no dome geometry can clip. */
const SKY_VERT = /* glsl */ `
varying vec2 vNdc;
void main() {
  vNdc = position.xy;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`;

const SKY_FRAG = /* glsl */ `
${GLSL_NOISE}

uniform mat4 uInvProjView;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uHorizon;
uniform vec3 uZenith;
uniform float uNight;
varying vec2 vNdc;

void main() {
  vec4 far = uInvProjView * vec4(vNdc, 1.0, 1.0);
  vec3 dir = normalize(far.xyz / far.w - cameraPosition);

  float up = dir.y;
  vec3 col = mix(uHorizon, uZenith, pow(clamp(up, 0.0, 1.0), 0.55));
  col = mix(uHorizon * 0.55, col, smoothstep(-0.30, 0.02, up));

  float sd = max(dot(dir, uSunDir), 0.0);
  col += uSunColor * pow(sd, 260.0) * 2.6;
  col += uSunColor * pow(sd, 7.0) * 0.26;

  float star = step(0.9978, hash21(floor(dir.xz * 1400.0 + dir.y * 420.0)));
  col += vec3(star) * uNight * 0.85 * smoothstep(0.03, 0.35, up);

  gl_FragColor = vec4(col, 1.0);
}
`;

const CLOUD_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vWorld = world.xyz;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`;

const CLOUD_FRAG = /* glsl */ `
${GLSL_NOISE}
${GLSL_CLOUDS}

uniform float uTime;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
uniform vec3 uHorizon;
uniform float uFade;
varying vec3 vWorld;

void main() {
  float cover = cloudCover(vWorld.xz, uTime);
  if (cover < 0.01) discard;
  float body = fbm(vWorld.xz * 0.012 + uTime * 0.9);
  vec3 col = mix(uHorizon * 0.85, uSunColor * 0.96 + uAmbient, 0.35 + body * 0.5);
  gl_FragColor = vec4(col, cover * uFade * 0.40);
}
`;

/**
 * Owns the day-night cycle. Nothing here uses three's light objects, because the
 * terrain and water run custom shaders; the cycle is published through uniforms.
 */
export class Sky {
  readonly uniforms: WorldUniforms;
  readonly skyMesh: THREE.Mesh;
  readonly cloudMesh: THREE.Mesh;
  night = 0;
  private readonly skyMaterial: THREE.ShaderMaterial;
  private readonly cloudMaterial: THREE.ShaderMaterial;
  private readonly skyGeo: THREE.BufferGeometry;
  private readonly cloudGeo: THREE.BufferGeometry;
  private readonly invProjView = new THREE.Matrix4();

  constructor(uniforms: WorldUniforms) {
    this.uniforms = uniforms;

    this.skyGeo = new THREE.PlaneGeometry(2, 2);
    this.skyMaterial = new THREE.ShaderMaterial({
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uInvProjView: { value: this.invProjView },
        uSunDir: uniforms.uSunDir,
        uSunColor: uniforms.uSunColor,
        uHorizon: uniforms.uHorizon,
        uZenith: uniforms.uZenith,
        uNight: uniforms.uNight,
      },
    });
    this.skyMesh = new THREE.Mesh(this.skyGeo, this.skyMaterial);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -1;

    this.cloudGeo = new THREE.PlaneGeometry(MAP_W * 3, MAP_H * 3);
    this.cloudGeo.rotateX(-Math.PI / 2);
    this.cloudGeo.translate(MAP_W / 2, CLOUD_Y, MAP_H / 2);
    this.cloudMaterial = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERT,
      fragmentShader: CLOUD_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      uniforms: {
        uTime: uniforms.uTime,
        uSunColor: uniforms.uSunColor,
        uAmbient: uniforms.uAmbient,
        uHorizon: uniforms.uHorizon,
        uFade: { value: 1 },
      },
    });
    this.cloudMesh = new THREE.Mesh(this.cloudGeo, this.cloudMaterial);
    this.cloudMesh.frustumCulled = false;
    this.cloudMesh.renderOrder = 4;
  }

  update(elapsed: number, camera: THREE.PerspectiveCamera): void {
    const u = this.uniforms;
    u.uTime.value = elapsed;

    // Phase 0 is local noon, so a fresh match opens in daylight.
    const a = (elapsed / DAY_SECONDS) * Math.PI * 2;
    const elev = Math.cos(a);
    const horiz = Math.sin(a);
    u.uSunDir.value.set(horiz * 0.94, elev, horiz * -0.34).normalize();

    const day = clamp((elev + 0.06) / 0.28, 0, 1);
    const dusk = Math.exp(-Math.pow((elev - 0.04) / 0.15, 2));
    this.night = 1 - day;
    u.uNight.value = this.night;

    u.uSunColor.value.copy(NIGHT_SUN).lerp(DAY_SUN, day).lerp(DUSK_SUN, dusk * 0.8);
    u.uSunColor.value.multiplyScalar(0.4 + day * 0.68);
    u.uAmbient.value.copy(NIGHT_AMBIENT).lerp(DAY_AMBIENT, day);
    u.uHorizon.value.copy(NIGHT_HORIZON).lerp(DAY_HORIZON, day).lerp(DUSK_HORIZON, dusk * 0.75);
    u.uZenith.value.copy(NIGHT_ZENITH).lerp(DAY_ZENITH, day);

    // Shadows land where the cloud actually is rather than straight below it.
    const sun = u.uSunDir.value;
    const drop = CLOUD_Y / Math.max(0.25, sun.y);
    u.uCloudOffset.value.set(sun.x * drop, sun.z * drop);

    camera.updateMatrixWorld();
    this.invProjView
      .multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      .invert();

    // The sheet is only drawn from well under the layer, where it reads as weather
    // drifting overhead. Any higher and it is just a veil between the camera and the
    // board, so it is gone before the strategic zoom and only the shadows remain.
    const rise = (camera.position.y - (CLOUD_Y - 190)) / 190;
    this.cloudMaterial.uniforms.uFade.value = 1 - clamp(rise, 0, 1);
  }
}
