import {
  Color,
  FrontSide,
  Mesh,
  PlaneGeometry,
  RepeatWrapping,
  ShaderMaterial,
  Texture,
  TextureLoader,
  Vector3,
} from "three";
import { MAP_H, MAP_W } from "@worldclaim/shared";
import { WATER_LEVEL } from "./world3d.ts";

const WATER_VERTEX = `
  varying vec4 worldPosition;
  void main() {
    worldPosition = modelMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const WATER_FRAGMENT = `
  precision highp float;
  uniform sampler2D normalSampler;
  uniform float time;
  uniform float size;
  uniform float distortionScale;
  uniform vec3 sunColor;
  uniform vec3 sunDirection;
  uniform vec3 waterColor;
  uniform vec3 skyColor;
  uniform vec3 uFogColor;
  uniform vec3 eye;
  varying vec4 worldPosition;

  vec4 getNoise(vec2 uv) {
    vec2 uv0 = (uv / 103.0) + vec2(time / 17.0, time / 29.0);
    vec2 uv1 = uv / 107.0 - vec2(time / -19.0, time / 31.0);
    vec2 uv2 = uv / vec2(8907.0, 9803.0) + vec2(time / 101.0, time / 97.0);
    vec2 uv3 = uv / vec2(1091.0, 1027.0) - vec2(time / 109.0, time / -113.0);
    vec4 noise = texture2D(normalSampler, uv0) +
      texture2D(normalSampler, uv1) +
      texture2D(normalSampler, uv2) +
      texture2D(normalSampler, uv3);
    return noise * 0.5 - 1.0;
  }

  void main() {
    vec4 noise = getNoise(worldPosition.xz * size);
    vec3 surfaceNormal = normalize(noise.xzy * vec3(1.5, 1.0, 1.5));
    vec3 worldToEye = eye - worldPosition.xyz;
    vec3 eyeDirection = normalize(worldToEye);
    vec3 reflection = normalize(reflect(-sunDirection, surfaceNormal));
    float direction = max(0.0, dot(eyeDirection, reflection));
    vec3 specularLight = pow(direction, 160.0) * sunColor * 0.55;
    vec3 diffuseLight = max(dot(sunDirection, surfaceNormal), 0.0) * sunColor * 0.5;

    float theta = max(dot(eyeDirection, surfaceNormal), 0.0);
    float reflectance = 0.04 + 0.32 * pow(1.0 - theta, 4.0);
    vec3 scatter = waterColor * (1.15 + 0.55 * max(0.0, dot(surfaceNormal, eyeDirection)));
    vec3 outgoingLight = mix(scatter + sunColor * diffuseLight * 0.28, mix(waterColor * 1.15, skyColor, 0.5) + specularLight, reflectance);
    outgoingLight = clamp(outgoingLight, vec3(0.02), vec3(1.4));

    float edgeX = smoothstep(0.0, 140.0, min(worldPosition.x, ${MAP_W.toFixed(1)} - worldPosition.x));
    float edgeZ = smoothstep(-80.0, 120.0, min(worldPosition.z, ${MAP_H.toFixed(1)} - worldPosition.z));
    float edge = min(edgeX, edgeZ);
    float fog = smoothstep(2100.0, 5200.0, length(worldToEye));
    outgoingLight = mix(outgoingLight, uFogColor, fog);
    gl_FragColor = vec4(mix(uFogColor, outgoingLight, edge), mix(0.0, 1.0, edge));
  }
`;

export class Water {
  readonly mesh: Mesh<PlaneGeometry, ShaderMaterial>;
  private readonly daySky = new Color(0x8ebddc);
  private readonly nightSky = new Color(0x0a1830);
  private readonly duskSky = new Color(0xc47a48);
  private readonly dayColor = new Color(0x1c6f7c);
  private readonly nightColor = new Color(0x0c3044);

  static async create(): Promise<Water> {
    const waterNormals = await new TextureLoader().loadAsync("/assets/vendor/waternormals.jpg");
    waterNormals.wrapS = waterNormals.wrapT = RepeatWrapping;
    waterNormals.anisotropy = 8;
    return new Water(waterNormals);
  }

  constructor(waterNormals: Texture) {
    const material = new ShaderMaterial({
      uniforms: {
        normalSampler: { value: waterNormals },
        time: { value: 0 },
        size: { value: 0.28 },
        distortionScale: { value: 3.4 },
        sunColor: { value: new Color(0xffffff) },
        sunDirection: { value: new Vector3(0.55, 0.22, -0.18).normalize() },
        waterColor: { value: this.dayColor.clone() },
        skyColor: { value: this.daySky.clone() },
        uFogColor: { value: new Color(0xb7d2ea) },
        eye: { value: new Vector3() },
      },
      vertexShader: WATER_VERTEX,
      fragmentShader: WATER_FRAGMENT,
      side: FrontSide,
      transparent: true,
    });
    this.mesh = new Mesh(new PlaneGeometry(MAP_W * 1.06, MAP_H * 1.06), material);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.position.set(MAP_W / 2, WATER_LEVEL, MAP_H / 2);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 0;
  }

  update(time: number, sunDirection: Vector3, sunColor: Vector3, daylight: number, cameraPosition: Vector3, fogColor: Vector3): void {
    const uniforms = this.mesh.material.uniforms;
    uniforms.time.value = time * 0.42;
    uniforms.sunDirection.value.copy(sunDirection);
    uniforms.sunColor.value.setRGB(sunColor.x, sunColor.y, sunColor.z);
    uniforms.waterColor.value.copy(this.nightColor).lerp(this.dayColor, daylight);
    const dusk = 1 - Math.abs(daylight * 2 - 1);
    uniforms.skyColor.value.copy(this.nightSky).lerp(this.daySky, daylight).lerp(this.duskSky, dusk * 0.45);
    uniforms.uFogColor.value.setRGB(fogColor.x, fogColor.y, fogColor.z);
    uniforms.eye.value.copy(cameraPosition);
    uniforms.size.value = 0.22 + daylight * 0.08;
  }

  dispose(): void {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
