import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

/**
 * 野外「恶狼」模型：来自 glTF 资源包（带骨骼 + 五段动画）
 * 这里负责：清理作者附带的地面/灯光、归一化尺寸与朝向、按实例克隆骨骼与材质
 */

export type WolfAnim = "idle" | "run" | "walk" | "creep" | "sit";

export interface WolfUnit {
  root: THREE.Group;
  mixer: THREE.AnimationMixer;
  actions: Partial<Record<WolfAnim, THREE.AnimationAction>>;
  mats: THREE.MeshStandardMaterial[];
  current: WolfAnim | "";
}

export interface WolfProto {
  build: () => WolfUnit;
  /** 归一化后的体长（世界单位） */
  length: number;
}

const CLIP_MAP: Record<string, WolfAnim> = {
  "01_Run_Armature_0": "run",
  "02_walk_Armature_0": "walk",
  "03_creep_Armature_0": "creep",
  "04_Idle_Armature_0": "idle",
  "05_site_Armature_0": "sit",
};

/** 模型原始朝向修正（导出时狼头朝 -X，这里掰到 +Z，与游戏 yaw 约定一致） */
const FACE_YAW = 0;
/** 目标体长（含头尾）：略大于人肩宽，符合「恶狼」体型 */
const TARGET_LENGTH = 2.0;

export async function loadWolf(url = "./models/wolf.glb"): Promise<WolfProto> {
  const gltf = await new GLTFLoader().loadAsync(url);
  const scene = gltf.scene;

  // 作者场景里带了圆形地面、太阳灯、以及一堆空节点，全部清掉
  const junk: THREE.Object3D[] = [];
  scene.traverse((o) => {
    const any = o as THREE.Object3D & { isLight?: boolean };
    // Circle = 作者的地面圆盘，Sun = 灯光，Wolf2_fur = 缺贴图的毛发壳（会糊成白块）
    if (o.name === "Circle" || o.name === "Sun" || any.isLight) junk.push(o);
    if (o.name.startsWith("Wolf2_fur")) junk.push(o);
  });
  junk.forEach((o) => o.parent?.remove(o));

  // 材质微调：毛发卡片改用 alphaTest，避免半透明排序错乱
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = false;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      const std = m as THREE.MeshStandardMaterial;
      if (!std) continue;
      if (std.transparent || std.alphaTest > 0) {
        std.transparent = false;
        std.alphaTest = 0.45;
        std.depthWrite = true;
      }
      std.side = THREE.FrontSide;
      std.shadowSide = THREE.DoubleSide;
      std.metalness = Math.min(std.metalness ?? 0, 0.1);
      std.roughness = 0.92;
    }
    if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) mesh.frustumCulled = false;
  });

  // 归一化：居中 XZ、脚踩地面、按体长缩放、朝向 +Z
  const box = new THREE.Box3().setFromObject(scene);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  const length = Math.max(size.x, size.z);
  const k = TARGET_LENGTH / Math.max(length, 0.001);

  const holder = new THREE.Group();
  holder.name = "wolfHolder";
  scene.position.set(-center.x, -box.min.y, -center.z);
  const inner = new THREE.Group();
  inner.add(scene);
  inner.rotation.y = FACE_YAW;
  inner.scale.setScalar(k);
  holder.add(inner);

  const clips = gltf.animations ?? [];

  const build = (): WolfUnit => {
    const root = cloneSkinned(holder) as THREE.Group;
    const mats: THREE.MeshStandardMaterial[] = [];
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      mesh.frustumCulled = false;
      // 逐实例克隆材质，受击闪红 / 起手预警要能单独染色
      const src = mesh.material as THREE.MeshStandardMaterial;
      const m = src.clone();
      m.emissive = new THREE.Color(0x000000);
      mesh.material = m;
      mats.push(m);
    });

    const mixer = new THREE.AnimationMixer(root);
    const actions: Partial<Record<WolfAnim, THREE.AnimationAction>> = {};
    for (const clip of clips) {
      const key = CLIP_MAP[clip.name];
      if (!key) continue;
      const act = mixer.clipAction(clip);
      act.setLoop(THREE.LoopRepeat, Infinity);
      act.enabled = false;
      actions[key] = act;
    }
    return { root, mixer, actions, mats, current: "" };
  };

  return { build, length: TARGET_LENGTH };
}

/** 切换动画（淡入淡出） */
export function playWolf(unit: WolfUnit, name: WolfAnim, fade = 0.22, timeScale = 1) {
  if (unit.current === name) {
    const act = unit.actions[name];
    if (act) act.timeScale = timeScale;
    return;
  }
  const next = unit.actions[name];
  if (!next) return;
  const prev = unit.current ? unit.actions[unit.current] : undefined;
  next.reset();
  next.timeScale = timeScale;
  next.enabled = true;
  next.setEffectiveWeight(1);
  next.fadeIn(fade).play();
  if (prev && prev !== next) prev.fadeOut(fade);
  unit.current = name;
}
