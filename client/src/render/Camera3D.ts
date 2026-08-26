import * as THREE from "three";
import { MAP_H, MAP_W } from "@worldclaim/shared";
import { CAMERA_FOV, clamp, MAX_PITCH, MAX_SCALE, MIN_PITCH, MIN_SCALE } from "./world3d.ts";

export class Camera3D {
  camera: THREE.PerspectiveCamera;
  target = new THREE.Vector3(MAP_W / 2, 0, MAP_H / 2);
  scale = 0.7;
  yaw = 0;
  pitch = MIN_PITCH;
  cssW = 1;
  cssH = 1;
  private right = new THREE.Vector3();
  private camUp = new THREE.Vector3();

  constructor() {
    this.camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 2, 8000);
  }

  get ox(): number {
    return this.cssW / 2 - this.target.x * this.scale;
  }
  set ox(v: number) {
    this.target.x = (this.cssW / 2 - v) / Math.max(this.scale, 1e-6);
    this.clampTarget();
  }
  get oy(): number {
    return this.cssH / 2 - this.target.z * this.scale;
  }
  set oy(v: number) {
    this.target.z = (this.cssH / 2 - v) / Math.max(this.scale, 1e-6);
    this.clampTarget();
  }

  distance(): number {
    const fov = (this.camera.fov * Math.PI) / 180;
    return this.cssH / Math.max(this.scale, 1e-6) / (2 * Math.tan(fov / 2));
  }

  fit(): void {
    this.scale = Math.min(this.cssW / MAP_W, this.cssH / MAP_H) * 0.98;
    this.target.set(MAP_W / 2, 0, MAP_H / 2);
    this.yaw = 0;
    this.pitch = MIN_PITCH;
    this.apply();
  }

  focusOn(x: number, y: number, scale: number): void {
    this.scale = clamp(scale, MIN_SCALE, MAX_SCALE);
    this.target.set(x, 0, y);
    this.clampTarget();
    this.apply();
  }

  snapTopDown(): void {
    this.yaw = 0;
    this.pitch = MIN_PITCH;
    this.apply();
  }

  panByPixels(dx: number, dy: number): void {
    this.apply();
    this.right.setFromMatrixColumn(this.camera.matrixWorld, 0);
    this.right.y = 0;
    if (this.right.lengthSq() < 1e-8) this.right.set(1, 0, 0);
    else this.right.normalize();
    this.camUp.setFromMatrixColumn(this.camera.matrixWorld, 1);
    this.camUp.y = 0;
    if (this.camUp.lengthSq() < 1e-8) this.camUp.set(0, 0, -1);
    else this.camUp.normalize();
    const s = 1 / Math.max(this.scale, 1e-6);
    this.target.x -= this.right.x * dx * s;
    this.target.z -= this.right.z * dx * s;
    this.target.x += this.camUp.x * dy * s;
    this.target.z += this.camUp.z * dy * s;
    this.clampTarget();
    this.apply();
  }

  orbitByPixels(dx: number, dy: number): void {
    this.yaw -= dx * 0.005;
    this.pitch = clamp(this.pitch + dy * 0.004, MIN_PITCH, MAX_PITCH);
    this.apply();
  }

  setScale(next: number): void {
    this.scale = clamp(next, MIN_SCALE, MAX_SCALE);
    this.apply();
  }

  resize(cssW: number, cssH: number): void {
    this.cssW = Math.max(1, cssW);
    this.cssH = Math.max(1, cssH);
    this.camera.aspect = this.cssW / this.cssH;
    this.camera.updateProjectionMatrix();
    this.apply();
  }

  apply(): void {
    const dist = this.distance();
    const pol = this.pitch;
    const az = this.yaw;
    this.camera.position.set(
      this.target.x + Math.sin(az) * Math.sin(pol) * dist,
      this.target.y + Math.cos(pol) * dist,
      this.target.z + Math.cos(az) * Math.sin(pol) * dist,
    );
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.target);
    this.camera.updateMatrixWorld();
  }

  clampTarget(): void {
    this.target.x = clamp(this.target.x, 0, MAP_W);
    this.target.z = clamp(this.target.z, 0, MAP_H);
  }
}
