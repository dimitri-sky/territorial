import * as THREE from "three";
import { MAP_H, MAP_W } from "@worldclaim/shared";
import {
  CAMERA_FOV,
  DEFAULT_PITCH,
  MAX_PITCH,
  MAX_SCALE,
  MIN_PITCH,
  MIN_SCALE,
  clamp,
} from "./world3d.ts";

const ORBIT_SPEED = 0.005;

/**
 * An orbit camera parameterised by the same `scale` the 2D renderer used, so the
 * 0.25..12 zoom range keeps its old meaning: at a top-down tilt, one tile covers
 * exactly `scale` CSS pixels at the pivot.
 */
export class Camera3D {
  readonly camera: THREE.PerspectiveCamera;
  readonly target = new THREE.Vector3(MAP_W / 2, 0, MAP_H / 2);
  scale = 0.7;
  yaw = 0;
  pitch = DEFAULT_PITCH;
  private viewW = 1;
  private viewH = 1;
  private readonly ndc = new THREE.Vector3();

  constructor() {
    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 1, 20000);
    this.apply();
  }

  resize(w: number, h: number): void {
    this.viewW = Math.max(1, w);
    this.viewH = Math.max(1, h);
    this.camera.aspect = this.viewW / this.viewH;
    this.apply();
  }

  /** Distance that makes one world unit at the pivot cover `scale` pixels. */
  distance(): number {
    const halfFov = (this.camera.fov * Math.PI) / 360;
    return this.viewH / this.scale / (2 * Math.tan(halfFov));
  }

  apply(): void {
    const d = this.distance();
    const cp = Math.cos(this.pitch);
    const sp = Math.sin(this.pitch);
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    this.camera.position.set(
      this.target.x + d * cp * sy,
      this.target.y + d * sp,
      this.target.z + d * cp * cy,
    );
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.target);
    this.camera.near = Math.max(0.5, d * 0.02);
    this.camera.far = d * 6 + 24000;
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }

  fit(): void {
    this.target.set(MAP_W / 2, 0, MAP_H / 2);
    this.yaw = 0;
    this.pitch = DEFAULT_PITCH;
    this.scale = Math.min(this.viewW / MAP_W, this.viewH / MAP_H) * 0.98;
    this.apply();
  }

  focusOn(x: number, y: number, scale: number): void {
    this.target.x = x;
    this.target.z = y;
    this.scale = clamp(scale, MIN_SCALE, MAX_SCALE);
    this.apply();
  }

  /** The guaranteed escape hatch back to flat, classic readability. */
  snapTopDown(): void {
    this.yaw = 0;
    this.pitch = MAX_PITCH;
    this.apply();
  }

  setScale(scale: number): void {
    this.scale = clamp(scale, MIN_SCALE, MAX_SCALE);
    this.apply();
  }

  panByPixels(dx: number, dy: number): void {
    const k = 1 / this.scale;
    const cy = Math.cos(this.yaw);
    const sy = Math.sin(this.yaw);
    // Dragging away from the horizon covers more ground, hence the pitch divisor.
    const depth = 1 / Math.max(0.3, Math.sin(this.pitch));
    this.target.x += (-cy * dx - sy * dy * depth) * k;
    this.target.z += (sy * dx - cy * dy * depth) * k;
    this.apply();
  }

  orbitByPixels(dx: number, dy: number): void {
    this.yaw -= dx * ORBIT_SPEED;
    this.pitch = clamp(this.pitch + dy * ORBIT_SPEED, MIN_PITCH, MAX_PITCH);
    this.apply();
  }

  /** A world-space ray through a point given in canvas CSS pixels. */
  ray(px: number, py: number, out: THREE.Vector3): THREE.Vector3 {
    this.ndc.set((px / this.viewW) * 2 - 1, 1 - (py / this.viewH) * 2, 0.5);
    this.ndc.unproject(this.camera);
    return out.copy(this.ndc).sub(this.camera.position).normalize();
  }

  /** Pixels per world unit for a point at the given camera-space depth. */
  pixelsPerUnitAt(distance: number): number {
    const halfFov = (this.camera.fov * Math.PI) / 360;
    return this.viewH / (2 * Math.max(0.001, distance) * Math.tan(halfFov));
  }

  get width(): number {
    return this.viewW;
  }

  get height(): number {
    return this.viewH;
  }
}
