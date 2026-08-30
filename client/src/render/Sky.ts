import { Color, PerspectiveCamera, ShaderMaterial, Vector3 } from "three";
import { Sky as SkyDome } from "three/addons/objects/Sky.js";
import { MAP_H, MAP_W } from "@worldclaim/shared";

export type LightingMode = "auto" | "day" | "night";

export type Lighting = {
  sunDirection: Vector3;
  sunColor: Vector3;
  ambient: Vector3;
  fogColor: Vector3;
  daylight: number;
};

export class Sky {
  readonly sky: SkyDome;
  private readonly sunDirection = new Vector3();
  private readonly sunColor = new Vector3();
  private readonly ambient = new Vector3();
  private readonly fogColor = new Vector3();
  private readonly skySun = new Vector3();
  private readonly lighting: Lighting = {
    sunDirection: this.sunDirection,
    sunColor: this.sunColor,
    ambient: this.ambient,
    fogColor: this.fogColor,
    daylight: 1,
  };
  private readonly fogScratch = new Color();

  constructor() {
    this.sky = new SkyDome();
    const skyMaterial = this.sky.material as ShaderMaterial;
    skyMaterial.onBeforeCompile = (shader) => {
      shader.fragmentShader = shader.fragmentShader.replace(
        "gl_FragColor = vec4( texColor, 1.0 );",
        "if ( direction.y < 0.02 ) discard;\ngl_FragColor = vec4( texColor, 1.0 );",
      );
    };
    skyMaterial.transparent = true;
    this.sky.scale.setScalar(10000);
    this.sky.position.set(MAP_W / 2, 0, MAP_H / 2);
    this.sky.renderOrder = -20;
    this.sky.frustumCulled = false;
  }

  update(time: number, _camera: PerspectiveCamera, mode: LightingMode): Lighting {
    const cycle = mode === "day"
      ? 0.22
      : mode === "night"
        ? -0.22
        : Math.sin(time * Math.PI * 2 / 240) * 0.28;
    const daylight = smoothstep(-0.08, 0.1, cycle);
    const dusk = 1 - smoothstep(0.02, 0.14, Math.abs(cycle));

    this.sunDirection.set(0.42, 0.38 + daylight * 0.34, -0.28).normalize();
    this.skySun.set(0.55, Math.max(-0.12, cycle), -0.18).normalize();

    this.sunColor
      .set(0.38, 0.48, 0.72)
      .lerp(new Vector3(1.0, 0.94, 0.82), daylight)
      .lerp(new Vector3(1.15, 0.48, 0.18), dusk * 0.7);
    this.ambient
      .set(0.05, 0.07, 0.14)
      .lerp(new Vector3(0.38, 0.42, 0.52), daylight);
    this.fogScratch.set(0x0a1428).lerp(new Color(0xb7d2ea), daylight * 0.88 + dusk * 0.2);
    this.fogColor.set(this.fogScratch.r, this.fogScratch.g, this.fogScratch.b);

    const uniforms = (this.sky.material as ShaderMaterial).uniforms;
    uniforms.sunPosition.value.copy(this.skySun);
    uniforms.turbidity.value = 10;
    uniforms.rayleigh.value = 2 + (1 - daylight) * 0.6;
    uniforms.mieCoefficient.value = 0.005;
    uniforms.mieDirectionalG.value = 0.8;
    uniforms.cloudCoverage.value = 0.34 + daylight * 0.16;
    uniforms.cloudDensity.value = 0.38;
    uniforms.cloudScale.value = 0.00018;
    uniforms.cloudSpeed.value = 0.00008;
    uniforms.cloudElevation.value = 0.5;
    uniforms.time.value = time;
    uniforms.showSunDisc.value = cycle > -0.04 ? 1 : 0;

    this.lighting.daylight = daylight;
    return this.lighting;
  }

  dispose(): void {
    this.sky.geometry.dispose();
    (this.sky.material as ShaderMaterial).dispose();
  }
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const x = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return x * x * (3 - 2 * x);
}
