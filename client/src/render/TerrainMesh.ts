import {
  DataTexture,
  DoubleSide,
  Group,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
} from "three";
import { MAP_H, MAP_W } from "@worldclaim/shared";
import { TERRITORY_GLSL, TerritoryLayer } from "./TerritoryLayer.ts";
import { GLSL_NOISE, HEIGHT_WORLD_SCALE, TERRAIN_SEGMENTS_X, TERRAIN_SEGMENTS_Y } from "./world3d.ts";

type TerrainUniforms = {
  uHeight: { value: DataTexture };
  uLand: { value: DataTexture };
  uOwners: { value: DataTexture };
  uPalette: { value: DataTexture };
  uAlbedo: { value: Texture };
  uMapSize: { value: Vector2 };
  uHeightScale: { value: number };
  uSunDirection: { value: Vector3 };
  uSunColor: { value: Vector3 };
  uAmbient: { value: Vector3 };
  uFogColor: { value: Vector3 };
  uTime: { value: number };
};

const TERRAIN_VERTEX = `
  varying vec2 vMapUv;
  varying vec3 vWorldPosition;
  varying float vEdgeFade;
  uniform sampler2D uHeight;
  uniform float uHeightScale;

  void main() {
    vMapUv = vec2(uv.x, 1.0 - uv.y);
    float sideNorth = smoothstep(0.0, 0.055, min(min(vMapUv.x, 1.0 - vMapUv.x), vMapUv.y));
    float polarStart = 0.018 + sin(vMapUv.x * 23.0) * 0.004 + sin(vMapUv.x * 61.0 + 1.2) * 0.003;
    float polarFade = smoothstep(polarStart, polarStart + 0.055, 1.0 - vMapUv.y);
    vEdgeFade = min(sideNorth, polarFade);
    float elevation = texture2D(uHeight, vMapUv).r * uHeightScale * mix(0.08, 1.0, vEdgeFade);
    vec3 displaced = vec3(position.xy, elevation);
    vec4 world = modelMatrix * vec4(displaced, 1.0);
    vWorldPosition = world.xyz;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const TERRAIN_FRAGMENT = `
  precision highp float;
  varying vec2 vMapUv;
  varying vec3 vWorldPosition;
  varying float vEdgeFade;
  uniform sampler2D uHeight;
  uniform sampler2D uAlbedo;
  uniform float uHeightScale;
  uniform vec3 uSunDirection;
  uniform vec3 uSunColor;
  uniform vec3 uAmbient;
  uniform vec3 uFogColor;
  uniform float uTime;
  ${TERRITORY_GLSL}
  ${GLSL_NOISE}

  float terrainHeightAt(vec2 uv) {
    return texture2D(uHeight, uv).r * uHeightScale;
  }

  void main() {
    if (texture2D(uLand, vMapUv).r < 0.5) discard;

    vec2 texel = 1.0 / uMapSize;
    float hL = terrainHeightAt(vMapUv - vec2(texel.x, 0.0));
    float hR = terrainHeightAt(vMapUv + vec2(texel.x, 0.0));
    float hN = terrainHeightAt(vMapUv - vec2(0.0, texel.y));
    float hS = terrainHeightAt(vMapUv + vec2(0.0, texel.y));
    vec3 normal = normalize(vec3(hL - hR, 5.4, hN - hS));

    float elevation = texture2D(uHeight, vMapUv).r;
    float slope = 1.0 - normal.y;
    vec3 albedo = texture2D(uAlbedo, vMapUv).rgb;
    vec3 vegetation = mix(albedo, vec3(0.22, 0.29, 0.17), smoothstep(0.03, 0.18, elevation) * 0.24);
    vec3 rock = mix(vegetation, vec3(0.38, 0.34, 0.30), smoothstep(0.16, 0.56, slope) * smoothstep(0.08, 0.28, elevation));
    vec3 snow = mix(rock, vec3(0.86, 0.90, 0.93), smoothstep(0.42, 0.72, elevation + slope * 0.16));

    float owner = ownerAt(vMapUv);
    float border = territoryBorder(vMapUv, owner);
    vec3 territory = territoryColor(owner);
    if (owner < 0.5) {
      snow = mix(snow, vec3(0.55, 0.51, 0.43), 0.34);
    }

    float cloud = fbm(vMapUv * vec2(15.0, 8.0) + vec2(uTime * 0.006, uTime * -0.002));
    float cloudShadow = mix(0.82, 1.0, smoothstep(0.38, 0.72, cloud));
    float diffuse = max(0.0, dot(normal, normalize(uSunDirection)));
    float halfLambert = diffuse * 0.78 + 0.22;
    vec3 lit = snow * (uAmbient + uSunColor * halfLambert) * cloudShadow;
    if (owner > 0.5 && owner < 65534.0) {
      vec3 nation = mix(territory, vec3(1.0), 0.07) * mix(0.62, 1.04, halfLambert);
      lit = mix(lit, nation, 0.82);
      lit = mix(lit, territory * 1.16, border * 0.96);
    }

    float distanceToCamera = distance(cameraPosition, vWorldPosition);
    float fog = smoothstep(2100.0, 5200.0, distanceToCamera);
    vec3 edgeBlended = mix(uFogColor, lit, vEdgeFade);
    gl_FragColor = vec4(mix(edgeBlended, uFogColor, fog), vEdgeFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

const BORDER_VERTEX = `
  varying vec2 vMapUv;
  varying float vEdgeFade;
  uniform sampler2D uHeight;
  uniform float uHeightScale;

  void main() {
    vMapUv = vec2(uv.x, 1.0 - uv.y);
    float sideNorth = smoothstep(0.0, 0.055, min(min(vMapUv.x, 1.0 - vMapUv.x), vMapUv.y));
    float polarStart = 0.018 + sin(vMapUv.x * 23.0) * 0.004 + sin(vMapUv.x * 61.0 + 1.2) * 0.003;
    float polarFade = smoothstep(polarStart, polarStart + 0.055, 1.0 - vMapUv.y);
    vEdgeFade = min(sideNorth, polarFade);
    float elevation = texture2D(uHeight, vMapUv).r * uHeightScale * mix(0.08, 1.0, vEdgeFade) + 2.4;
    vec3 displaced = vec3(position.xy, elevation);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`;

const BORDER_FRAGMENT = `
  precision highp float;
  varying vec2 vMapUv;
  varying float vEdgeFade;
  ${TERRITORY_GLSL}

  void main() {
    if (texture2D(uLand, vMapUv).r < 0.5) discard;
    float owner = ownerAt(vMapUv);
    if (owner < 0.5 || owner > 65534.0) discard;
    float border = territoryBorder(vMapUv, owner);
    if (border < 0.5) discard;
    vec3 color = territoryColor(owner);
    gl_FragColor = vec4(mix(color, vec3(1.0), 0.34), 0.72 * vEdgeFade);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class TerrainMesh {
  readonly group = new Group();
  readonly material: ShaderMaterial;
  readonly borderMaterial: ShaderMaterial;
  private readonly geometry: PlaneGeometry;
  private readonly uniforms: TerrainUniforms;

  constructor(
    heightTexture: DataTexture,
    landTexture: DataTexture,
    albedoTexture: Texture,
    territory: TerritoryLayer,
  ) {
    albedoTexture.colorSpace = SRGBColorSpace;
    albedoTexture.flipY = false;
    albedoTexture.anisotropy = 8;
    albedoTexture.needsUpdate = true;
    this.geometry = new PlaneGeometry(MAP_W, MAP_H, TERRAIN_SEGMENTS_X, TERRAIN_SEGMENTS_Y);
    this.uniforms = {
      uHeight: { value: heightTexture },
      uLand: { value: landTexture },
      uOwners: { value: territory.ownerTexture },
      uPalette: { value: territory.paletteTexture },
      uAlbedo: { value: albedoTexture },
      uMapSize: { value: new Vector2(MAP_W, MAP_H) },
      uHeightScale: { value: HEIGHT_WORLD_SCALE },
      uSunDirection: { value: new Vector3(0.5, 0.8, -0.2).normalize() },
      uSunColor: { value: new Vector3(0.95, 0.91, 0.82) },
      uAmbient: { value: new Vector3(0.32, 0.38, 0.5) },
      uFogColor: { value: new Vector3(0.055, 0.09, 0.15) },
      uTime: { value: 0 },
    };
    this.material = new ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: TERRAIN_VERTEX,
      fragmentShader: TERRAIN_FRAGMENT,
      side: DoubleSide,
      transparent: true,
    });
    this.borderMaterial = new ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: BORDER_VERTEX,
      fragmentShader: BORDER_FRAGMENT,
      side: DoubleSide,
      transparent: true,
      depthWrite: false,
    });

    const terrain = new Mesh(this.geometry, this.material);
    const borders = new Mesh(this.geometry, this.borderMaterial);
    for (const mesh of [terrain, borders]) {
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(MAP_W / 2, 0, MAP_H / 2);
      mesh.frustumCulled = false;
      this.group.add(mesh);
    }
    terrain.renderOrder = 1;
    borders.renderOrder = 3;
  }

  update(time: number, sunDirection: Vector3, sunColor: Vector3, ambient: Vector3, fogColor: Vector3): void {
    this.uniforms.uTime.value = time;
    this.uniforms.uSunDirection.value.copy(sunDirection);
    this.uniforms.uSunColor.value.copy(sunColor);
    this.uniforms.uAmbient.value.copy(ambient);
    this.uniforms.uFogColor.value.copy(fogColor);
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
    this.borderMaterial.dispose();
  }
}
