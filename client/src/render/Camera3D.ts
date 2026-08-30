import {
  MathUtils,
  PerspectiveCamera,
  Plane,
  Ray,
  Raycaster,
  Vector2,
  Vector3,
} from "three";
import { MAP_H, MAP_W } from "@worldclaim/shared";

export type ScreenPoint = { x: number; y: number; visible: boolean; depth: number };

const GROUND = new Plane(new Vector3(0, 1, 0), 0);
const HIT = new Vector3();

export class Camera3D {
  readonly camera = new PerspectiveCamera(48, 1, 1, 9000);
  readonly target = new Vector3(MAP_W / 2, 0, MAP_H / 2);
  distance = 1540;
  azimuth = 0;
  tilt = 0.92;
  width = 1;
  height = 1;
  private savedTilt = 0.92;
  private savedAzimuth = 0;
  private readonly raycaster = new Raycaster();
  private readonly right = new Vector3();
  private readonly forward = new Vector3();

  constructor() {
    this.camera.up.set(0, 0, -1);
    this.update();
  }

  resize(width: number, height: number): void {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.camera.aspect = this.width / this.height;
    this.camera.updateProjectionMatrix();
  }

  fit(): void {
    this.target.set(MAP_W / 2, 0, MAP_H / 2);
    this.azimuth = 0;
    this.tilt = 0.92;
    const verticalSpan = Math.max(MAP_H * 1.1, MAP_W / this.camera.aspect);
    this.distance = verticalSpan / (2 * Math.tan(MathUtils.degToRad(this.camera.fov) / 2)) * 1.12;
    this.distance = MathUtils.clamp(this.distance, 900, 3600);
    this.update();
  }

  update(): void {
    const horizontal = Math.sin(this.tilt) * this.distance;
    this.camera.position.set(
      this.target.x + Math.sin(this.azimuth) * horizontal,
      Math.cos(this.tilt) * this.distance,
      this.target.z + Math.cos(this.azimuth) * horizontal,
    );
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }

  panByPixels(dx: number, dy: number): void {
    const worldPerPixel = 2 * this.distance * Math.tan(MathUtils.degToRad(this.camera.fov) / 2) / this.height;
    this.right.set(Math.cos(this.azimuth), 0, -Math.sin(this.azimuth));
    this.forward.set(-Math.sin(this.azimuth), 0, -Math.cos(this.azimuth));
    this.target.addScaledVector(this.right, -dx * worldPerPixel);
    this.target.addScaledVector(this.forward, dy * worldPerPixel / Math.max(0.36, Math.cos(this.tilt)));
    this.clampTarget();
    this.update();
  }

  zoomAt(localX: number, localY: number, factor: number): void {
    const before = this.groundPoint(localX, localY);
    this.distance = MathUtils.clamp(this.distance / factor, 52, 3200);
    this.update();
    const after = this.groundPoint(localX, localY);
    if (before && after) {
      this.target.x += before.x - after.x;
      this.target.z += before.z - after.z;
      this.clampTarget();
      this.update();
    }
  }

  orbitByPixels(dx: number, dy: number): void {
    if (this.tilt < 0.02) {
      this.tilt = this.savedTilt;
      this.azimuth = this.savedAzimuth;
    }
    this.azimuth -= dx * 0.0042;
    this.tilt = MathUtils.clamp(this.tilt + dy * 0.0032, 0.16, 1.18);
    this.savedTilt = this.tilt;
    this.savedAzimuth = this.azimuth;
    this.update();
  }

  toggleTopDown(): void {
    if (this.tilt < 0.02) {
      this.tilt = this.savedTilt;
      this.azimuth = this.savedAzimuth;
    } else {
      this.savedTilt = this.tilt;
      this.savedAzimuth = this.azimuth;
      this.tilt = 0.001;
      this.azimuth = 0;
    }
    this.update();
  }

  focusOn(x: number, z: number, zoom = 3.2): void {
    this.target.set(x, 0, z);
    const fitScale = this.width / (2 * this.distance * Math.tan(MathUtils.degToRad(this.camera.fov) / 2) * this.camera.aspect);
    const ratio = Math.max(1, zoom / Math.max(0.01, fitScale));
    this.distance = MathUtils.clamp(this.distance / ratio, 88, 720);
    this.clampTarget();
    this.update();
  }

  rayFor(localX: number, localY: number): Ray {
    const ndc = new Vector2(localX / this.width * 2 - 1, -(localY / this.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster.ray.clone();
  }

  project(x: number, y: number, z: number): ScreenPoint {
    const point = new Vector3(x, y, z).project(this.camera);
    return {
      x: (point.x * 0.5 + 0.5) * this.width,
      y: (-point.y * 0.5 + 0.5) * this.height,
      visible: point.z > -1 && point.z < 1,
      depth: point.z,
    };
  }

  worldUnitsPerPixel(): number {
    return 2 * this.distance * Math.tan(MathUtils.degToRad(this.camera.fov) / 2) / this.height;
  }

  private groundPoint(localX: number, localY: number): Vector3 | null {
    return this.rayFor(localX, localY).intersectPlane(GROUND, HIT) ? HIT.clone() : null;
  }

  private clampTarget(): void {
    const marginX = MAP_W * 0.35;
    const marginZ = MAP_H * 0.35;
    this.target.x = MathUtils.clamp(this.target.x, -marginX, MAP_W + marginX);
    this.target.z = MathUtils.clamp(this.target.z, -marginZ, MAP_H + marginZ);
  }
}
