import * as THREE from "three";
import { clamp, damp } from "./mathx";
import type { CameraSight } from "./cameraSight";

const CAM_OFFSET = new THREE.Vector3(13.5, 17.5, 13.5);
const LOOK_HEIGHT = 1.1;
const ARM = CAM_OFFSET.clone().sub(new THREE.Vector3(0, LOOK_HEIGHT, 0));
const DISTANCE = ARM.length();
const DEFAULT_YAW = Math.atan2(ARM.x, ARM.z);
const DEFAULT_PITCH = Math.asin(ARM.y / DISTANCE);
const ZOOM = { classic: 1, third: 0.42, close: 0.21 };
const DEG = Math.PI / 180;

export const CAMERA_PRESETS = { classic: "经典俯视", third: "第三人称", close: "近景特写" };
export type CameraPreset = keyof typeof CAMERA_PRESETS;

/** 方位角表示从角色看向相机的方向；转动不经过两个世界坐标之间的直线插值。 */
export class OrbitCamera {
  preset: CameraPreset = "classic";
  yaw = DEFAULT_YAW;
  pitch = DEFAULT_PITCH;
  zoom = 1;
  private distance = DISTANCE;
  private multiplier = 1;
  private reach = DISTANCE;
  private follow = new THREE.Vector3();
  private focus = new THREE.Vector3();
  private axis = new THREE.Vector3();

  select(preset: CameraPreset, facing: number) {
    this.preset = preset;
    this.zoom = ZOOM[preset];
    if (preset === "classic") {
      this.yaw = DEFAULT_YAW;
      this.pitch = DEFAULT_PITCH;
    } else if (preset === "third") {
      this.yaw = facing + Math.PI;
      this.pitch = 18 * DEG;
    } else {
      this.pitch = 15 * DEG;
    }
  }

  rotate(dx: number, dy: number) {
    this.yaw -= dx * 0.006;
    this.pitch = clamp(this.pitch + dy * 0.005, 15 * DEG, 75 * DEG);
  }

  wheel(delta: number) {
    const base = ZOOM[this.preset];
    this.zoom = clamp(this.zoom + Math.sign(delta) * 0.07 * base, Math.max(0.18, base * 0.42), 1.5);
  }

  /** WASD 与导览共用不受震屏、俯角影响的水平基向量。 */
  direction(right: number, forward: number) {
    const x = Math.sin(this.yaw), z = Math.cos(this.yaw);
    return new THREE.Vector3(right * z - forward * x, 0, -right * x - forward * z);
  }

  arrow(dx: number, dz: number) {
    const dir = new THREE.Vector3(dx, 0, dz);
    const angle = Math.atan2(dir.dot(this.direction(1, 0)), dir.dot(this.direction(0, 1)));
    return ["↑", "↗", "→", "↘", "↓", "↙", "←", "↖"][Math.round(angle * 4 / Math.PI + 8) % 8];
  }

  /** 切图和预设直接落位；正常跟随只对距离和焦点阻尼，不改玩家设置。 */
  place(camera: THREE.PerspectiveCamera, pos: THREE.Vector3, scale: number, dt: number,
        sight: CameraSight, snap = false) {
    this.multiplier = snap ? scale : damp(this.multiplier, scale, 1.6, dt);
    const free = this.reach >= this.distance - 0.001;
    const desired = DISTANCE * this.zoom * this.multiplier;
    this.distance = snap ? desired : damp(this.distance, desired, 7, dt);
    const axis = this.axis.setFromSphericalCoords(1, Math.PI / 2 - this.pitch, this.yaw);
    // 近景限制跟随滞后，疾掠时不让角色跑出画面。
    const lag = Math.min(this.reach, this.distance) * 0.035;
    if (snap) this.follow.copy(pos);
    else this.follow.sub(pos).multiplyScalar(Math.exp(-7 * dt)).clampLength(0, lag).add(pos);
    const focus = this.focus.copy(this.follow);
    focus.y += LOOK_HEIGHT;
    camera.position.copy(focus).addScaledVector(axis, this.distance);
    const limit = sight.wallDistance(pos, camera.position, this.distance);
    this.reach = snap || free ? limit : Math.min(limit, damp(this.reach, this.distance, 5, dt));
    camera.position.copy(focus).addScaledVector(axis, this.reach);
    // 贴墙时在墙内侧抬高机位，保留全身和脚下预警，避免镜头挤进角色。
    const min = Math.min(this.distance, 4.8);
    if (this.reach < min) {
      const horizontal = Math.cos(this.pitch) * this.reach;
      camera.position.y = focus.y + Math.sqrt(min * min - horizontal * horizontal);
    }
    camera.lookAt(focus);
    camera.updateMatrixWorld();
  }
}

interface Ground {
  playRadius: number;
  groundAt(x: number, z: number): number;
}

/** 由近及远查找首次穿过高度场的位置；不能只二分整条射线，台阶之后可能重新悬空。 */
export function hitGround(ray: THREE.Ray, scene: Ground, out: THREE.Vector3): THREE.Vector3 | null {
  const { origin, direction } = ray;
  if (direction.y >= 0) return null;
  // 视线几乎平行地面时也必须有限；不向可玩场地外无限延伸。
  const end = Math.hypot(origin.x, origin.z) + scene.playRadius + Math.abs(origin.y) + 8;
  let lo = 0;
  for (let hi = 0.1; hi <= end; hi += 0.1) {
    ray.at(hi, out);
    if (out.y > scene.groundAt(out.x, out.z)) {
      lo = hi;
      continue;
    }
    for (let i = 0; i < 10; i++) {
      const mid = (lo + hi) / 2;
      ray.at(mid, out);
      if (out.y > scene.groundAt(out.x, out.z)) lo = mid;
      else hi = mid;
    }
    ray.at(hi, out);
    out.y = scene.groundAt(out.x, out.z);
    return out;
  }
  return null;
}
