import {
  Box3,
  Color,
  Group,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  Vector3,
} from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MAP_H, MAP_W, type BoatPublic, type PlayerPublic } from "@worldclaim/shared";
import { Camera3D } from "./Camera3D.ts";
import { WATER_LEVEL } from "./world3d.ts";

type BoatModel = {
  group: Group;
  hullMaterials: MeshStandardMaterial[];
};

const loader = new GLTFLoader();
let prototype: Group | null = null;
let prototypeScale = 1;
let keelOffset = 0;
let loading: Promise<void> | null = null;

async function ensurePrototype(): Promise<void> {
  if (prototype) return;
  if (!loading) {
    loading = loader.loadAsync("/assets/vendor/ship-small.glb").then((gltf) => {
      const scene = gltf.scene;
      const box = new Box3().setFromObject(scene);
      const size = box.getSize(new Vector3());
      const longest = Math.max(size.x, size.y, size.z, 0.001);
      prototypeScale = 28 / longest;
      keelOffset = -box.min.y * prototypeScale + 0.9;
      prototype = scene;
    });
  }
  await loading;
}

export class BoatFleet3D {
  readonly group = new Group();
  ready = false;
  private readonly models = new Map<number, BoatModel>();
  private readonly tint = new Color();

  async load(): Promise<void> {
    try {
      await ensurePrototype();
      this.ready = Boolean(prototype);
    } catch (error) {
      console.warn("Kenney ship asset failed to load; boats will be hidden.", error);
    }
  }

  update(
    boats: BoatPublic[],
    players: PlayerPublic[],
    time: number,
    camera: Camera3D,
  ): void {
    if (!prototype) return;
    const byPlayer = new Map(players.map((player) => [player.id, player]));
    const live = new Set<number>();
    const displayScale = MathUtils.clamp(Math.sqrt(camera.worldUnitsPerPixel() * 1.15), 0.82, 1.85);
    for (const boat of boats) {
      live.add(boat.id);
      let model = this.models.get(boat.id);
      if (!model) {
        model = createBoat(boat.id);
        this.models.set(boat.id, model);
        this.group.add(model.group);
      }
      const color = byPlayer.get(boat.ownerId)?.color ?? 0xffffff;
      this.tint.setHex(color);
      for (const material of model.hullMaterials) {
        material.color.copy(this.tint);
        material.emissive.copy(this.tint).multiplyScalar(0.08);
      }
      model.group.position.set(boat.x, WATER_LEVEL + keelOffset + bobAt(boat.x, boat.y, time), boat.y);
      model.group.rotation.y = -(boat.heading + Math.PI / 2);
      model.group.rotation.z = Math.sin(time * 1.15 + boat.id) * 0.028;
      model.group.rotation.x = Math.sin(time * 0.9 + boat.id * 0.7) * 0.018;
      model.group.scale.setScalar(prototypeScale * displayScale);
    }

    for (const [id, model] of this.models) {
      if (live.has(id)) continue;
      this.disposeModel(model);
      this.models.delete(id);
    }
  }

  dispose(): void {
    for (const model of this.models.values()) this.disposeModel(model);
    this.models.clear();
  }

  private disposeModel(model: BoatModel): void {
    this.group.remove(model.group);
    model.group.traverse((object) => {
      if (!(object instanceof Mesh)) return;
      const materials = Array.isArray(object.material) ? object.material : [object.material];
      for (const material of materials) material.dispose();
    });
  }
}

function createBoat(id: number): BoatModel {
  if (!prototype) throw new Error("Boat prototype is not loaded");
  const group = prototype.clone(true);
  group.name = `boat-${id}`;
  const hullMaterials: MeshStandardMaterial[] = [];
  group.traverse((object) => {
    if (!(object instanceof Mesh)) return;
    const source = Array.isArray(object.material) ? object.material : [object.material];
    const cloned = source.map((material) => material.clone());
    object.material = cloned.length === 1 ? cloned[0] : cloned;
    object.castShadow = false;
    object.receiveShadow = false;
    for (const material of cloned) {
      if (!(material instanceof MeshStandardMaterial)) continue;
      const brightness = (material.color.r + material.color.g + material.color.b) / 3;
      if (brightness < 0.82) hullMaterials.push(material);
    }
  });
  return { group, hullMaterials };
}

function bobAt(x: number, y: number, time: number): number {
  const px = x - MAP_W / 2;
  const py = MAP_H / 2 - y;
  return Math.sin(px * 0.04 + time * 0.7) * 0.18 + Math.sin(py * 0.05 - time * 0.52) * 0.1;
}
