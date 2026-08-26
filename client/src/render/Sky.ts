import * as THREE from "three";
import { MAP_H, MAP_W } from "@worldclaim/shared";
import { GLSL_NOISE } from "./shaders.ts";
import { DAY_SECONDS, HEIGHT_SCALE } from "./world3d.ts";

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = clip.xyww;
  vDir = position;
}
`;

const SKY_FRAG = /* glsl */ `
uniform vec3 sunDir;
uniform float dayFactor;
varying vec3 vDir;

void main() {
  vec3 dir = normalize(vDir);
  float h = clamp(dir.y * 0.5 + 0.5, 0.0, 1.0);
  vec3 dayZenith = vec3(0.23, 0.48, 0.82);
  vec3 dayHorizon = vec3(0.62, 0.78, 0.92);
  vec3 duskHorizon = vec3(0.92, 0.48, 0.22);
  vec3 nightZenith = vec3(0.02, 0.04, 0.1);
  vec3 nightHorizon = vec3(0.07, 0.09, 0.16);
  vec3 day = mix(dayHorizon, dayZenith, pow(h, 0.85));
  vec3 night = mix(nightHorizon, nightZenith, h);
  float dusk = smoothstep(0.35, 0.0, dayFactor) * smoothstep(-0.15, 0.12, sunDir.y);
  vec3 color = mix(night, day, dayFactor);
  color = mix(color, duskHorizon, dusk * (1.0 - h) * 0.65);
  float sun = pow(max(dot(dir, normalize(sunDir)), 0.0), 180.0);
  color += vec3(1.0, 0.92, 0.7) * sun * dayFactor;
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}
`;

const CLOUD_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const CLOUD_FRAG = /* glsl */ `
uniform float time;
uniform float dayFactor;
uniform vec2 cloudOffset;
varying vec2 vUv;
${GLSL_NOISE}

void main() {
  float c = cloudField(vUv * vec2(1.8, 1.15), cloudOffset);
  float a = smoothstep(0.62, 0.86, c) * mix(0.06, 0.22, dayFactor);
  if (a < 0.01) discard;
  vec3 col = mix(vec3(0.55, 0.58, 0.7), vec3(0.96, 0.97, 0.99), dayFactor);
  gl_FragColor = vec4(col, a);
  #include <colorspace_fragment>
}
`;

export class WorldSky {
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  skyMesh: THREE.Mesh;
  cloudMesh: THREE.Mesh;
  sunDir = new THREE.Vector3(0.35, 0.85, 0.25);
  sunColor = new THREE.Color(1, 0.95, 0.85);
  ambientColor = new THREE.Color(0.22, 0.26, 0.34);
  dayFactor = 1;
  cloudOffset = new THREE.Vector2();
  private skyUniforms: { sunDir: { value: THREE.Vector3 }; dayFactor: { value: number } };
  private cloudUniforms: {
    time: { value: number };
    dayFactor: { value: number };
    cloudOffset: { value: THREE.Vector2 };
  };

  constructor(scene: THREE.Scene) {
    this.sun = new THREE.DirectionalLight(0xfff2d8, 1.15);
    this.sun.position.set(400, 700, 220);
    scene.add(this.sun);
    this.hemi = new THREE.HemisphereLight(0x9ecbff, 0x2a241c, 0.55);
    scene.add(this.hemi);
    const skyGeo = new THREE.SphereGeometry(2400, 24, 16);
    this.skyUniforms = {
      sunDir: { value: this.sunDir },
      dayFactor: { value: 1 },
    };
    const skyMat = new THREE.ShaderMaterial({
      uniforms: this.skyUniforms,
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
      toneMapped: false,
    });
    this.skyMesh = new THREE.Mesh(skyGeo, skyMat);
    this.skyMesh.frustumCulled = false;
    this.skyMesh.renderOrder = -2;
    scene.add(this.skyMesh);

    const cloudGeo = new THREE.PlaneGeometry(MAP_W * 1.35, MAP_H * 1.35, 1, 1);
    cloudGeo.rotateX(-Math.PI / 2);
    cloudGeo.translate(MAP_W / 2, HEIGHT_SCALE + 48, MAP_H / 2);
    this.cloudUniforms = {
      time: { value: 0 },
      dayFactor: { value: 1 },
      cloudOffset: { value: this.cloudOffset },
    };
    const cloudMat = new THREE.ShaderMaterial({
      uniforms: this.cloudUniforms,
      vertexShader: CLOUD_VERT,
      fragmentShader: CLOUD_FRAG,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    this.cloudMesh = new THREE.Mesh(cloudGeo, cloudMat);
    this.cloudMesh.renderOrder = 3;
    this.cloudMesh.frustumCulled = false;
    scene.add(this.cloudMesh);
  }

  update(time: number, camera: THREE.Camera): void {
    const dayT = (time / DAY_SECONDS) % 1;
    const ang = dayT * Math.PI * 2;
    const elevation = Math.cos(ang);
    this.sunDir.set(Math.sin(ang) * 0.85, elevation, Math.cos(ang) * 0.35).normalize();
    this.dayFactor = THREE.MathUtils.smoothstep(elevation, -0.12, 0.18);
    const warm = THREE.MathUtils.smoothstep(Math.abs(elevation), 0, 0.28);
    this.sunColor.setRGB(1, 0.78 + 0.17 * warm, 0.55 + 0.3 * warm);
    this.ambientColor.setRGB(0.1 + 0.14 * this.dayFactor, 0.12 + 0.16 * this.dayFactor, 0.2 + 0.16 * this.dayFactor);
    this.sun.position.copy(this.sunDir).multiplyScalar(900).add(camera.position);
    this.sun.color.copy(this.sunColor);
    this.sun.intensity = 0.15 + 1.05 * this.dayFactor;
    this.hemi.intensity = 0.18 + 0.42 * this.dayFactor;
    this.cloudOffset.set(time * 0.0075, time * 0.0032);
    this.skyUniforms.dayFactor.value = this.dayFactor;
    this.cloudUniforms.time.value = time;
    this.cloudUniforms.dayFactor.value = this.dayFactor;
    this.skyMesh.position.copy(camera.position);
  }

  dispose(): void {
    this.skyMesh.geometry.dispose();
    (this.skyMesh.material as THREE.Material).dispose();
    this.cloudMesh.geometry.dispose();
    (this.cloudMesh.material as THREE.Material).dispose();
  }
}
