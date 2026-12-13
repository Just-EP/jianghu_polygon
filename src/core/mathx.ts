import * as THREE from "three";

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const randInt = (a: number, b: number) => Math.floor(rand(a, b + 1));
export const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
/** 帧率无关的指数逼近 */
export const damp = (a: number, b: number, lambda: number, dt: number) =>
  lerp(a, b, 1 - Math.exp(-lambda * dt));

export const TAU = Math.PI * 2;

export function angleLerp(a: number, b: number, t: number) {
  let d = ((b - a + Math.PI) % TAU + TAU) % TAU - Math.PI;
  return a + d * t;
}

export function dirFromAngle(a: number, out = new THREE.Vector3()) {
  return out.set(Math.sin(a), 0, Math.cos(a));
}

/** 点到线段距离（居合 / 突刺路径判定） */
export function pointToSegmentDist(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number {
  const abx = b.x - a.x, abz = b.z - a.z;
  const apx = p.x - a.x, apz = p.z - a.z;
  const lenSq = abx * abx + abz * abz;
  const t = lenSq < 1e-6 ? 0 : clamp((apx * abx + apz * abz) / lenSq, 0, 1);
  const cx = a.x + abx * t, cz = a.z + abz * t;
  return Math.hypot(p.x - cx, p.z - cz);
}

/**
 * 扇形 AOE 命中判定：‖ΔP‖ ≤ R + r 且夹角落在「半张角 + 目标角半径」内
 * radius 为目标（敌人）体积半径 —— 身体边缘蹭到就算命中，而不是只判圆心
 */
export function inSector(
  px: number, pz: number,
  ox: number, oz: number,
  dx: number, dz: number,
  range: number, arcRad: number,
  radius = 0
): boolean {
  const ex = px - ox, ez = pz - oz;
  const dist = Math.hypot(ex, ez);
  if (dist > range + radius) return false;
  if (arcRad >= TAU - 0.01) return true;
  if (dist <= radius + 0.15) return true;
  const dot = (ex / dist) * dx + (ez / dist) * dz;
  if (dot <= -1) return false;
  // 目标圆在原点处张开的半角：圆心略偏出扇形时，边缘仍可能压进来
  const half = arcRad * 0.5 + Math.asin(clamp(radius / dist, 0, 1));
  if (half >= Math.PI) return true;
  return dot >= Math.cos(half);
}

/**
 * 矩形（OBB）判定：沿 D 前进 length，半宽 halfWidth
 * radius 为目标体积半径：用「圆心到矩形的最近距离 ≤ r」判定，边缘接触即命中
 */
export function inRect(
  px: number, pz: number,
  ox: number, oz: number,
  dx: number, dz: number,
  length: number, halfWidth: number,
  radius = 0
): boolean {
  const ex = px - ox, ez = pz - oz;
  const fwd = ex * dx + ez * dz;           // 沿朝向
  const side = ex * -dz + ez * dx;          // 法向
  if (radius <= 0) return fwd >= -0.2 && fwd <= length && Math.abs(side) <= halfWidth;
  const cf = clamp(fwd, -0.2, length);
  const cs = clamp(side, -halfWidth, halfWidth);
  return Math.hypot(fwd - cf, side - cs) <= radius;
}

/** 敌人是否处于其自身背后扇形（背刺判定） */
export function isBehind(
  px: number, pz: number,
  ex: number, ez: number,
  edx: number, edz: number,
  dotThreshold = 0.5
): boolean {
  const vx = px - ex, vz = pz - ez;
  const d = Math.hypot(vx, vz);
  if (d < 1e-4) return false;
  return (vx / d) * edx + (vz / d) * edz > dotThreshold;
}

/** 地形高度场（分析式，网格与角色共用，保证贴地一致） */
/** 主城等人工平地场景：半径内地形归零（全局单例，切场景时切换） */
let flatRadius = 0;
export function setFlatGround(r: number) {
  flatRadius = r;
}

export function terrainHeight(x: number, z: number): number {
  if (flatRadius > 0 && Math.hypot(x, z) < flatRadius) return 0;
  const r = Math.hypot(x, z);
  const rise = smoothstep(24, 66, r);
  const n =
    Math.sin(x * 0.13 + 1.7) * Math.cos(z * 0.11 - 0.6) * 0.5 +
    Math.sin(x * 0.31 - 2.2) * Math.sin(z * 0.27 + 1.1) * 0.2 +
    Math.cos(x * 0.07 + z * 0.09) * 0.3;
  return n * (0.22 + rise * 1.4) + rise * rise * 10.5;
}

export function easeOutCubic(t: number) { return 1 - Math.pow(1 - t, 3); }
export function easeInQuad(t: number) { return t * t; }
