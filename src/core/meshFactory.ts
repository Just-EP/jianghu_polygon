import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { C, WEAPONS, type WeaponId } from "./palette";
import { rand, TAU } from "./mathx";

/** 统一低多边形材质 */
export function LP(color: number, opts: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({
    color,
    flatShading: true,
    roughness: 0.82,
    metalness: 0.04,
    ...opts,
  });
}

/** 顶点色材质（用于合批几何） */
export function LPVertex(opts: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.85,
    metalness: 0.02,
    ...opts,
  });
}

type V3 = [number, number, number];

/** 几何合批构建器：把大量基础几何体焊成一个 BufferGeometry（带顶点色） */
export class GeoBuilder {
  private parts: THREE.BufferGeometry[] = [];

  add(
    geo: THREE.BufferGeometry,
    color: number,
    pos: V3 = [0, 0, 0],
    rot: V3 = [0, 0, 0],
    scale: V3 | number = 1
  ) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]));
    const s = typeof scale === "number" ? new THREE.Vector3(scale, scale, scale) : new THREE.Vector3(...scale);
    m.compose(new THREE.Vector3(...pos), q, s);
    g.applyMatrix4(m);

    const col = new THREE.Color(color);
    const n = g.attributes.position.count;
    const colors = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      colors[i * 3] = col.r;
      colors[i * 3 + 1] = col.g;
      colors[i * 3 + 2] = col.b;
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    if (!g.attributes.uv) {
      g.setAttribute("uv", new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    }
    this.parts.push(g);
    return this;
  }

  build(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts, false) as THREE.BufferGeometry;
    merged.computeVertexNormals();
    this.parts.forEach((p) => p.dispose());
    return merged;
  }
}

/* =======================================================================
 *  一、侠客（斗笠 / 披风 / 躯干 / 双手）
 * ===================================================================== */

/** 轻功残影用的水墨剪影 */
export function createSilhouette(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.add(new THREE.ConeGeometry(0.52, 1.16, 8, 1, true), 0xffffff, [0, 0.58, 0]);
  b.add(new THREE.CylinderGeometry(0.26, 0.3, 0.62, 7), 0xffffff, [0, 1.2, 0]);
  b.add(new THREE.IcosahedronGeometry(0.19, 0), 0xffffff, [0, 1.62, 0]);
  b.add(new THREE.ConeGeometry(0.56, 0.34, 10, 1, true), 0xffffff, [0, 1.72, 0]);
  b.add(new THREE.CylinderGeometry(0.57, 0.5, 0.045, 10, 1, true), 0xffffff, [0, 1.56, 0]);
  return b.build();
}

/* =======================================================================
 *  二、十大兵器程序化建模
 * ===================================================================== */

export interface WeaponModel {
  group: THREE.Group;
  /** 兵器本体组（挂点下第一层，局部坐标原点 = 握把） */
  core: THREE.Group;
  /** 刃尖局部坐标（用于刀光采样） */
  tip: THREE.Object3D;
  length: number;
  /** 弓弦（蓄力时动态改写中点） */
  string?: THREE.BufferAttribute;
  /** 扣在弦上的箭（拉弓时显示） */
  nock?: THREE.Group;
  /** 强化流光材质（沿兵器轮廓的菲涅尔壳） */
  aura?: THREE.ShaderMaterial;
  bladeMats: THREE.MeshStandardMaterial[];
}

/* ---------------------------------------------------------------------
 *  弧形刀身：沿长度分节生成带刀脊的菱形截面，刀尖自然收成一点
 *  （旧做法用 BoxGeometry 再 x *= 0.35 收尖，会在刀尖处留下一道折角）
 * ------------------------------------------------------------------- */
export interface BladeOpts {
  length: number;
  /** 半宽（+X 为刃侧，-X 为刀背） */
  halfWidth: number;
  thickness: number;
  /** 横向弯度：t=0 柄 → 1 尖 */
  curve?: (t: number) => number;
  /** 刀脊位置：-1 靠刀背，0 居中 */
  ridge?: number;
  segments?: number;
  /** 开始收尖的位置 */
  tipStart?: number;
  /** 收尖指数（越大越平缓） */
  tipPower?: number;
}

export function bladeGeometry(o: BladeOpts): THREE.BufferGeometry {
  const N = o.segments ?? 20;
  const curve = o.curve ?? (() => 0);
  const ridge = o.ridge ?? -0.45;
  const tipStart = o.tipStart ?? 0.78;
  const tipPower = o.tipPower ?? 1.5;
  // 收尖系数：tipStart 之前为 1，之后平滑收敛到 0（尖端四顶点重合 → 一个点）
  const taper = (t: number) => {
    if (t <= tipStart) return 1;
    const k = (t - tipStart) / (1 - tipStart);
    return Math.max(0, 1 - Math.pow(k, tipPower));
  };

  const pos: number[] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const y = t * o.length;
    const cx = curve(t);
    const w = o.halfWidth * taper(t);
    const h = o.thickness * taper(t);
    const rx = cx + w * ridge;         // 刀脊偏向刀背
    pos.push(
      cx - w, y, 0,      // 0 刀背
      rx, y, h,          // 1 刀脊 +
      cx + w, y, 0,      // 2 刃口
      rx, y, -h          // 3 刀脊 -
    );
  }

  const idx: number[] = [];
  for (let i = 0; i < N; i++) {
    const a = i * 4, b = a + 4;
    for (let k = 0; k < 4; k++) {
      const k2 = (k + 1) % 4;
      idx.push(a + k, a + k2, b + k2, a + k, b + k2, b + k);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function bladeMaterial(accent: number, base = 0xb6c0cc) {
  return new THREE.MeshStandardMaterial({
    color: base, flatShading: true, metalness: 0.42, roughness: 0.28,
    emissive: new THREE.Color(accent).multiplyScalar(0.05),
  });
}

export function createWeapon(id: WeaponId, opts: { leftHand?: boolean } = {}): WeaponModel {
  const group = new THREE.Group();
  const def = WEAPONS[id];
  const d = new THREE.Group();
  group.add(d);
  const bladeMats: THREE.MeshStandardMaterial[] = [];
  const tip = new THREE.Object3D();
  let length = 2;
  let modelStringPos: THREE.BufferAttribute | undefined;
  let modelNock: THREE.Group | undefined;

  const steel = bladeMaterial(def.accent);
  bladeMats.push(steel);
  const darkSteel = new THREE.MeshStandardMaterial({ color: 0x6a6f75, flatShading: true, metalness: 0.5, roughness: 0.45 });
  const wood = LP(0x5b4230, { roughness: 0.95 });
  const goldMat = new THREE.MeshStandardMaterial({ color: C.gold, flatShading: true, metalness: 0.55, roughness: 0.35 });
  const redMat = LP(C.cinnabar, { roughness: 0.85 });

  const addMesh = (geo: THREE.BufferGeometry, mat: THREE.Material, pos: V3, rot?: V3) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(...pos);
    if (rot) m.rotation.set(...rot);
    m.castShadow = true;
    d.add(m);
    return m;
  };

  switch (id) {
    /* ---------------- 1. 双手剑 ---------------- */
    case "greatsword": {
      const g = new THREE.BoxGeometry(0.3, 2.2, 0.07, 2, 8, 1);
      const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const y = p.getY(i);
        const t = (y + 1.1) / 2.2;          // 0 柄 → 1 尖
        let x = p.getX(i), z = p.getZ(i);
        if (t > 0.72) x *= 1 - ((t - 0.72) / 0.28) * 0.94;    // 收尖
        if (Math.abs(x) < 0.02) z *= 2.4;                      // 剑脊
        p.setX(i, x); p.setZ(i, z);
      }
      g.computeVertexNormals();
      addMesh(g, steel, [0, 1.24, 0]);
      addMesh(new THREE.CylinderGeometry(0.24, 0.24, 0.1, 6), goldMat, [0, 0.13, 0], [0, 0, Math.PI / 2]);
      addMesh(new THREE.CylinderGeometry(0.05, 0.058, 0.62, 6), wood, [0, -0.2, 0]);
      addMesh(new THREE.CylinderGeometry(0.05, 0.05, 0.16, 6), redMat, [0, -0.46, 0]);
      addMesh(new THREE.IcosahedronGeometry(0.09, 0), goldMat, [0, -0.56, 0]);
      length = 2.34;
      break;
    }

    /* ---------------- 2. 单手剑 ---------------- */
    case "sword": {
      const g = new THREE.BoxGeometry(0.13, 1.5, 0.035, 1, 6, 1);
      const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const t = (p.getY(i) + 0.75) / 1.5;
        if (t > 0.8) p.setX(i, p.getX(i) * (1 - ((t - 0.8) / 0.2) * 0.9));
        p.setZ(i, p.getZ(i) * 2.2);
      }
      g.computeVertexNormals();
      addMesh(g, steel, [0, 0.9, 0]);
      // 飞翼剑格
      for (const s of [-1, 1]) {
        addMesh(new THREE.ConeGeometry(0.07, 0.26, 4), goldMat, [s * 0.02, 0.15, 0], [0, 0, s * 1.15]);
      }
      addMesh(new THREE.BoxGeometry(0.18, 0.045, 0.09), goldMat, [0, 0.15, 0]);
      addMesh(new THREE.CylinderGeometry(0.035, 0.042, 0.3, 6), LP(0x2f3a45), [0, -0.02, 0]);
      addMesh(new THREE.IcosahedronGeometry(0.055, 0), goldMat, [0, -0.18, 0]);
      length = 1.65;
      break;
    }

    /* ---------------- 3. 双手刀（弯曲长刀） ---------------- */
    case "odachi": {
      const H = 2.4;
      const g = bladeGeometry({
        length: H,
        halfWidth: 0.098,
        thickness: 0.027,
        curve: (t) => 0.24 * Math.pow(t, 1.7),
        ridge: -0.52,
        segments: 26,
        tipStart: 0.87,
        tipPower: 2.0,
      });
      addMesh(g, steel, [0, 0.22, 0]);
      addMesh(new THREE.CylinderGeometry(0.13, 0.13, 0.09, 8), LP(0x3b3a38), [0, 0.21, 0], [0, 0, Math.PI / 2]);
      addMesh(new THREE.CylinderGeometry(0.045, 0.05, 0.72, 6), LP(0x24262a), [0, -0.19, 0]);
      for (let i = 0; i < 5; i++) {
        addMesh(new THREE.TorusGeometry(0.052, 0.012, 3, 6), redMat, [0, 0.12 - i * 0.085, 0], [Math.PI / 2, 0, 0]);
      }
      length = 2.62;
      break;
    }

    /* ---------------- 4. 单手刀（绣春刀） ---------------- */
    case "katana": {
      const H = 1.35;
      const g = bladeGeometry({
        length: H,
        halfWidth: 0.048,
        thickness: 0.02,
        curve: (t) => 0.105 * Math.pow(t, 1.6),
        ridge: -0.5,
        segments: 20,
        tipStart: 0.86,
        tipPower: 1.9,
      });
      addMesh(g, steel, [0, 0.165, 0]);
      addMesh(new THREE.CylinderGeometry(0.15, 0.15, 0.022, 8), LP(0x2c2c2c), [0, 0.16, 0], [0, 0, Math.PI / 2]);
      addMesh(new THREE.CylinderGeometry(0.035, 0.04, 0.34, 6), LP(0x1f2a33), [0, -0.02, 0]);
      addMesh(new THREE.TorusGeometry(0.04, 0.01, 3, 8), goldMat, [0, 0.09, 0], [Math.PI / 2, 0, 0]);
      length = 1.5;
      break;
    }

    /* ---------------- 5. 长枪 ---------------- */
    case "spear": {
      addMesh(new THREE.CylinderGeometry(0.031, 0.037, 2.8, 6), wood, [0, 1.15, 0]);
      addMesh(new THREE.ConeGeometry(0.085, 0.46, 4), steel, [0, 2.72, 0], [0, Math.PI / 4, 0]);
      addMesh(new THREE.CylinderGeometry(0.055, 0.055, 0.1, 6), goldMat, [0, 2.5, 0]);
      // 红缨一圈
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        addMesh(new THREE.ConeGeometry(0.028, 0.3, 3), redMat,
          [Math.cos(a) * 0.055, 2.44, Math.sin(a) * 0.055], [Math.PI + Math.cos(a) * 0.28, a, Math.sin(a) * 0.28]);
      }
      addMesh(new THREE.ConeGeometry(0.05, 0.16, 5), goldMat, [0, -0.26, 0], [Math.PI, 0, 0]);
      length = 2.95;
      break;
    }

    /* ---------------- 6. 弓 ---------------- */
    case "bow": {
      // 弓身：握把在 -Z 侧最深，弓梢向 +Z 回弯（反曲）
      // 约定：+Z = 弦侧 = 持弓人的身体一侧（弓弦向内）
      const H = 0.86;
      const limbZ = (t: number) => {
        const belly = Math.sin(t * Math.PI);                  // 中间最深
        const recurve = Math.pow(Math.abs(t - 0.5) * 2, 5);   // 两端回弯
        return -0.135 * belly + 0.125 * recurve;
      };
      const pts: THREE.Vector3[] = [];
      for (let i = 0; i <= 12; i++) {
        const t = i / 12;
        pts.push(new THREE.Vector3(0, -H + t * H * 2, limbZ(t)));
      }
      const curve = new THREE.CatmullRomCurve3(pts);
      const tube = new THREE.TubeGeometry(curve, 16, 0.042, 4, false);
      // 整体前移，让握把（最深点）落在手部原点
      d.position.z = 0.135;
      addMesh(tube, LP(0x6b4a2e, { roughness: 0.7 }), [0, 0, 0]);
      // 弓梢加固 + 弦垫
      for (const s of [-1, 1]) {
        addMesh(new THREE.CylinderGeometry(0.05, 0.045, 0.09, 5), goldMat,
          [0, s * (H - 0.02), limbZ(s > 0 ? 0.98 : 0.02)], [0, 0, 0]);
      }
      // 缠绳握把（正握弓臂）
      addMesh(new THREE.CylinderGeometry(0.052, 0.052, 0.3, 8), redMat, [0, 0, -0.005]);
      addMesh(new THREE.CylinderGeometry(0.058, 0.058, 0.02, 8), goldMat, [0, 0.15, -0.005]);
      addMesh(new THREE.CylinderGeometry(0.058, 0.058, 0.02, 8), goldMat, [0, -0.15, -0.005]);
      // 箭台
      addMesh(new THREE.BoxGeometry(0.03, 0.02, 0.07), darkSteel, [0.0, 0.0, -0.06]);

      // 弓弦（顶点 0=上梢 1=中点 2=下梢）
      const tipZ = limbZ(0);
      const sGeo = new THREE.BufferGeometry();
      sGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array([
        0, H, tipZ, 0, 0, tipZ, 0, -H, tipZ,
      ]), 3));
      const line = new THREE.Line(sGeo, new THREE.LineBasicMaterial({ color: 0xe8e2d2, transparent: true, opacity: 0.85 }));
      d.add(line);
      modelStringPos = sGeo.attributes.position as THREE.BufferAttribute;

      // 搭在弦上的箭（拉弓时显示）
      const nock = new THREE.Group();
      nock.visible = false;
      nock.userData.noAura = true;
      const shaft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.012, 0.012, 0.95, 5),
        LP(0x9a7a52, { roughness: 0.8 })
      );
      shaft.rotation.x = Math.PI / 2;
      shaft.position.z = -0.16;
      nock.add(shaft);
      const head = new THREE.Mesh(new THREE.ConeGeometry(0.026, 0.12, 4), steel);
      head.rotation.x = -Math.PI / 2;
      head.position.z = -0.69;
      nock.add(head);
      for (const s of [-1, 1]) {
        const fin = new THREE.Mesh(new THREE.BoxGeometry(0.005, 0.05, 0.14), redMat);
        fin.position.set(0, s * 0.026, 0.24);
        nock.add(fin);
      }
      nock.position.set(0, 0.0, tipZ);
      nock.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.castShadow = true; });
      d.add(nock);
      modelNock = nock;

      length = 1.0;
      break;
    }

    /* ---------------- 7. 飞爪 ---------------- */
    case "claw": {
      addMesh(new THREE.OctahedronGeometry(0.14, 0), darkSteel, [0, 0.2, 0]);
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * TAU + Math.PI / 4;
        const hook = addMesh(new THREE.ConeGeometry(0.05, 0.3, 3), steel,
          [Math.cos(a) * 0.16, 0.16, Math.sin(a) * 0.16],
          [Math.PI + Math.cos(a) * 0.7, a, Math.sin(a) * 0.7]);
        hook.scale.setScalar(1.1);
      }
      addMesh(new THREE.TorusGeometry(0.07, 0.018, 3, 8), goldMat, [0, 0.05, 0], [Math.PI / 2, 0, 0]);
      addMesh(new THREE.CylinderGeometry(0.028, 0.032, 0.3, 5), wood, [0, -0.1, 0]);
      length = 0.42;
      break;
    }

    /* ---------------- 8. 飞镖 ---------------- */
    case "shuriken": {
      const shape = new THREE.Shape();
      const spikes = 4;
      const outer = 0.17, inner = 0.055;
      for (let i = 0; i < spikes * 2; i++) {
        const a = (i / (spikes * 2)) * TAU - Math.PI / 2;
        const r = i % 2 === 0 ? outer : inner;
        const x = Math.cos(a) * r, y = Math.sin(a) * r;
        i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y);
      }
      shape.closePath();
      const hole = new THREE.Path();
      hole.absarc(0, 0, 0.022, 0, TAU, true);
      shape.holes.push(hole);
      const g = new THREE.ExtrudeGeometry(shape, { depth: 0.022, bevelEnabled: true, bevelSize: 0.011, bevelThickness: 0.008, bevelSegments: 1 });
      g.center();
      const m = addMesh(g, steel, [0, 0, 0], [Math.PI / 2, 0, 0]);
      m.rotation.z = Math.PI / 4;
      length = 0.2;
      break;
    }

    /* ---------------- 9. 指虎 ---------------- */
    case "knuckles": {
      const ring = new THREE.Mesh(
        new THREE.CylinderGeometry(0.13, 0.13, 0.11, 8, 1, true, 0, Math.PI),
        darkSteel
      );
      ring.rotation.set(Math.PI / 2, 0, Math.PI);
      ring.position.y = 0.06;
      d.add(ring);
      for (let i = 0; i < 4; i++) {
        addMesh(new THREE.ConeGeometry(0.026, 0.1, 4), goldMat,
          [-0.075 + i * 0.05, 0.13, -0.02], [0, 0, 0]);
      }
      addMesh(new THREE.BoxGeometry(0.15, 0.07, 0.1), LP(0x3a2f28), [0, 0.02, 0.02]);
      length = 0.2;
      break;
    }

    /* ---------------- 10. 匕首 ---------------- */
    case "dagger": {
      const g = new THREE.BoxGeometry(0.075, 0.65, 0.028, 1, 10, 1);
      const p = g.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < p.count; i++) {
        const t = (p.getY(i) + 0.325) / 0.65;
        let x = p.getX(i);
        if (t > 0.7) x *= 1 - ((t - 0.7) / 0.3) * 0.92;
        // 锯齿状凹槽
        if (Math.abs(x) < 0.01 && Math.floor(t * 6) % 2 === 1) x = 0.012;
        p.setX(i, x);
      }
      g.computeVertexNormals();
      addMesh(g, steel, [0, 0.42, 0]);
      addMesh(new THREE.BoxGeometry(0.16, 0.035, 0.05), goldMat, [0, 0.1, 0]);
      addMesh(new THREE.CylinderGeometry(0.028, 0.032, 0.2, 5), LP(0x241f1c), [0, -0.01, 0]);
      length = 0.78;
      break;
    }
  }

  // 握把位置修正（长杆兵器握在中段）
  const gripShift: Partial<Record<WeaponId, number>> = { spear: -0.95, odachi: -0.12, greatsword: -0.06 };
  d.position.y = (gripShift[id] ?? 0);

  tip.position.set(0, length, 0);
  d.add(tip);

  if (opts.leftHand) {
    group.scale.x = -1;
  }

  return { group, core: d, tip, length, bladeMats, string: modelStringPos, nock: modelNock };
}

/* ---------------------------------------------------------------------
 *  强化流光：把兵器所有网格焊成一层外壳，用菲涅尔边缘光包住真实轮廓
 *  —— 弓是弓、枪是枪、飞镖是飞镖，不再统一套一层「剑形光板」
 * ------------------------------------------------------------------- */
export function attachUpgradeAura(model: WeaponModel, plus: number): void {
  if (plus < 3) return;
  const gold = plus >= 6;
  const parts: THREE.BufferGeometry[] = [];
  const root = model.core;
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const tmp = new THREE.Matrix4();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    if ((mesh.material as THREE.Material)?.type === "ShaderMaterial") return;
    // 搭在弦上的箭不参与流光（它默认隐藏）
    let p: THREE.Object3D | null = o;
    while (p) {
      if (p.userData?.noAura) return;
      p = p.parent;
    }
    const g = mesh.geometry.clone();
    tmp.multiplyMatrices(inv, mesh.matrixWorld);
    g.applyMatrix4(tmp);
    for (const key of Object.keys(g.attributes)) {
      if (key !== "position" && key !== "normal") g.deleteAttribute(key);
    }
    if (!g.getAttribute("normal")) g.computeVertexNormals();
    const flat = g.index ? g.toNonIndexed() : g;
    if (flat !== g) g.dispose();
    parts.push(flat);
  });
  if (!parts.length) return;

  const merged = mergeGeometries(parts, false) as THREE.BufferGeometry | null;
  parts.forEach((p) => p.dispose());
  if (!merged) return;

  const color = gold ? 0xffc75a : 0x8fdcff;
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Color(color) },
      uPower: { value: gold ? 1.6 : 1.95 },
      uStrength: { value: gold ? 1.05 : 0.78 },
      uOffset: { value: gold ? 0.018 : 0.012 },
    },
    vertexShader: `
      uniform float uOffset;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        vec3 p = position + normal * uOffset;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vV = -mv.xyz;
        vN = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uPower;
      uniform float uStrength;
      varying vec3 vN;
      varying vec3 vV;
      void main() {
        float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), uPower);
        float pulse = 0.72 + 0.28 * sin(uTime * 3.1);
        float a = fres * uStrength * pulse;
        gl_FragColor = vec4(uColor * (a * 1.7), a);
      }
    `,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const shell = new THREE.Mesh(merged, mat);
  shell.renderOrder = 4;
  shell.frustumCulled = false;
  root.add(shell);
  model.aura = mat;
}

/* =======================================================================
 *  三、场景程序化资产
 * ===================================================================== */

/** 竹子：5 节 + 竹节膨大 + 顶部 4 片菱形叶（供 InstancedMesh） */
export function createBambooGeometry(height = 8): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const segH = height / 5;
  const green = 0x7d9464;
  const greenD = 0x61784f;
  for (let i = 0; i < 5; i++) {
    const r = 0.085 - i * 0.008;
    const tilt = i * 0.022;
    b.add(new THREE.CylinderGeometry(r * 0.92, r, segH, 5, 1, true), i % 2 ? green : greenD,
      [Math.sin(tilt) * i * 0.05, i * segH + segH / 2, 0]);
    b.add(new THREE.CylinderGeometry(r * 1.22, r * 1.22, 0.075, 5), 0x8fa476,
      [Math.sin(tilt) * i * 0.05, i * segH + segH, 0]);
  }
  // 叶片
  const leafGeo = new THREE.BufferGeometry();
  const lw = 0.085, ll = 0.5;
  const verts = new Float32Array([
    0, 0, 0, lw, 0.1, ll * 0.5, 0, 0.04, ll,
    0, 0, 0, 0, 0.04, ll, -lw, 0.1, ll * 0.5,
  ]);
  leafGeo.setAttribute("position", new THREE.BufferAttribute(verts, 3));
  leafGeo.computeVertexNormals();
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + rand(-0.3, 0.3);
    const y = height - rand(0.2, 1.5);
    const r = rand(0.1, 0.4);
    b.add(leafGeo.clone(), i % 2 ? 0x87a06b : 0x6f8a56,
      [Math.cos(a) * r, y, Math.sin(a) * r],
      [rand(-0.9, -0.2), a, rand(-0.4, 0.4)],
      rand(0.8, 1.5));
  }
  leafGeo.dispose();
  return b.build();
}

export function createRockGeometry(): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 0);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const s = 0.75 + Math.random() * 0.5;
    p.setXYZ(i, p.getX(i) * s, p.getY(i) * s * 0.8, p.getZ(i) * s);
  }
  g.computeVertexNormals();
  return g;
}

/** 枫树：主干 + 3~4 团红叶 */
export function createMapleGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.add(new THREE.CylinderGeometry(0.14, 0.26, 2.2, 5), 0x4a3a30, [0, 1.1, 0]);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU;
    b.add(new THREE.CylinderGeometry(0.06, 0.1, 1.0, 4), 0x4a3a30,
      [Math.cos(a) * 0.3, 2.2, Math.sin(a) * 0.3], [Math.cos(a) * 0.5, 0, -Math.sin(a) * 0.5]);
  }
  const foliage = [[0, 3.1, 0, 1.35], [0.9, 2.7, 0.3, 0.95], [-0.75, 2.8, -0.5, 1.0], [0.2, 3.6, -0.7, 0.8]];
  foliage.forEach(([x, y, z, s], i) => {
    b.add(new THREE.IcosahedronGeometry(1, 0), i % 2 ? 0x9a4136 : 0xb35c44, [x, y, z], [rand(0, 1), rand(0, 1), 0], [s, s * 0.72, s]);
  });
  return b.build();
}

/** 古亭：石台 + 四柱 + 双重檐 + 宝顶 */
export function createPavilion(): THREE.Group {
  const g = new THREE.Group();
  const stone = LP(0x9c988c);
  const wood = LP(0x8f3f3c, { roughness: 0.85 });
  const tile = LP(0x38414a, { roughness: 0.7, metalness: 0.12 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(3.1, 3.35, 0.34, 8), stone);
  base.position.y = 0.17;
  base.receiveShadow = true;
  g.add(base);
  const step = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.18, 0.9), stone);
  step.position.set(0, 0.09, 3.2);
  g.add(step);

  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + Math.PI / 4;
    const px = Math.cos(a) * 2.05, pz = Math.sin(a) * 2.05;
    const pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.17, 3.1, 6), wood);
    pillar.position.set(px, 1.9, pz);
    pillar.castShadow = true;
    g.add(pillar);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.3, 0.2, 8), stone);
    foot.position.set(px, 0.44, pz);
    g.add(foot);
  }

  // 栏杆
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + Math.PI / 4 + Math.PI / 4;
    const rail = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.1, 0.08), wood);
    rail.position.set(Math.cos(a) * 2.05, 1.1, Math.sin(a) * 2.05);
    rail.rotation.y = -a + Math.PI / 2;
    g.add(rail);
  }

  const roof1 = new THREE.Mesh(new THREE.ConeGeometry(3.5, 1.05, 4, 1, true), tile);
  roof1.position.y = 4.0;
  roof1.rotation.y = Math.PI / 4;
  roof1.castShadow = true;
  g.add(roof1);
  const roof2 = new THREE.Mesh(new THREE.ConeGeometry(2.1, 1.3, 4, 1, true), tile);
  roof2.position.y = 4.85;
  roof2.rotation.y = Math.PI / 4;
  g.add(roof2);

  const finial = new THREE.Mesh(new THREE.IcosahedronGeometry(0.26, 0), new THREE.MeshStandardMaterial({ color: C.gold, flatShading: true, metalness: 0.7, roughness: 0.3, emissive: 0x3a2a08 }));
  finial.position.y = 5.6;
  g.add(finial);

  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  return g;
}

/** 石灯笼（自带暖光，供 Bloom 泛光） */
export function createLantern(): THREE.Group {
  const g = new THREE.Group();
  const stone = LP(0x8d8a80);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.38, 0.22, 6), stone);
  base.position.y = 0.11; g.add(base);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.9, 5), stone);
  pole.position.y = 0.64; g.add(pole);
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.42, 0.44), stone);
  box.position.y = 1.28; g.add(box);
  const light = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.32, 0.34),
    new THREE.MeshStandardMaterial({ color: 0xffcf87, emissive: 0xffb84d, emissiveIntensity: 2.4, flatShading: true }));
  light.position.y = 1.28; g.add(light);
  const cap = new THREE.Mesh(new THREE.ConeGeometry(0.44, 0.3, 4), stone);
  cap.position.y = 1.62; cap.rotation.y = Math.PI / 4; g.add(cap);
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = true; } });
  return g;
}

/** 山门（牌坊） */
export function createGate(): THREE.Group {
  const g = new THREE.Group();
  const wood = LP(0x7c3b38);
  const tile = LP(0x2f363d);
  for (const s of [-1, 1]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 4.2, 6), wood);
    p.position.set(s * 2.4, 2.1, 0);
    p.castShadow = true;
    g.add(p);
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.46, 0.4, 6), LP(0x77736a));
    foot.position.set(s * 2.4, 0.2, 0);
    g.add(foot);
  }
  const beam = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.26, 0.3), wood);
  beam.position.y = 3.5; g.add(beam);
  const beam2 = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.18, 0.24), wood);
  beam2.position.y = 2.5; g.add(beam2);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.16, 1.5), tile);
  roof.position.y = 3.85; g.add(roof);
  for (const s of [-1, 1]) {
    const eave = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.14, 1.4), tile);
    eave.position.set(s * 3.4, 3.95, 0);
    eave.rotation.z = s * 0.22;
    g.add(eave);
  }
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.5, 0.08), LP(0x2b2b2b));
  plaque.position.set(0, 2.95, 0.2); g.add(plaque);
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  return g;
}

/* =======================================================================
 *  四、敌兵 / Boss
 * ===================================================================== */

export type MinionKind =
  | "bandit" | "wolf" | "archer" | "elite" | "brigand" | "crossbow" | "judge"
  | "monk" | "taoist" | "bronze";

export function createMinionGeometry(kind: MinionKind): THREE.BufferGeometry {
  const b = new GeoBuilder();

  if (kind === "wolf") {
    const fur = 0x6a6255;
    b.add(new THREE.BoxGeometry(0.44, 0.42, 1.05), fur, [0, 0.62, 0]);
    b.add(new THREE.BoxGeometry(0.36, 0.34, 0.4), 0x565046, [0, 0.72, 0.62]);
    b.add(new THREE.ConeGeometry(0.16, 0.28, 4), 0x565046, [0, 0.78, 0.86], [Math.PI / 2, 0, 0]);
    for (const s of [-1, 1]) {
      b.add(new THREE.ConeGeometry(0.07, 0.22, 3), 0x3b3731, [s * 0.12, 0.92, 0.6]);
      b.add(new THREE.BoxGeometry(0.12, 0.42, 0.12), fur, [s * 0.16, 0.28, 0.34]);
      b.add(new THREE.BoxGeometry(0.12, 0.42, 0.12), fur, [s * 0.16, 0.28, -0.34]);
      b.add(new THREE.BoxGeometry(0.05, 0.05, 0.03), 0xff5b3c, [s * 0.09, 0.78, 0.83]);
    }
    b.add(new THREE.ConeGeometry(0.1, 0.6, 3), fur, [0, 0.78, -0.62], [-0.9, 0, 0]);
    return b.build();
  }

  const robeColor =
    kind === "bandit" ? 0x6b5a48 :
    kind === "archer" ? 0x59684f :
    kind === "brigand" ? 0x5c3a30 :
    kind === "crossbow" ? 0x494336 :
    kind === "judge" ? 0x38323a :
    kind === "monk" ? 0x8a6a38 :
    kind === "taoist" ? 0x333a58 :
    kind === "bronze" ? 0x7a5c24 : 0x6d4046;
  const trim =
    kind === "archer" ? 0x9a7748 :
    kind === "crossbow" ? 0x7a5a34 :
    kind === "judge" ? 0x8f2f37 :
    kind === "monk" ? 0xc9a04e :
    kind === "taoist" ? 0x7a4a8a :
    kind === "bronze" ? 0xc8a050 : 0xa8443e;
  // 身体（长袍）
  b.add(new THREE.ConeGeometry(0.34, 1.0, 6, 1, true), robeColor, [0, 0.5, 0]);
  b.add(new THREE.CylinderGeometry(0.19, 0.24, 0.5, 6), robeColor, [0, 1.12, 0]);
  b.add(new THREE.CylinderGeometry(0.245, 0.245, 0.1, 6), trim, [0, 0.9, 0]);
  // 头
  b.add(new THREE.IcosahedronGeometry(0.155, 0), 0xb98b68, [0, 1.46, 0]);
  // 头巾 / 斗笠
  if (kind === "judge") {
    // 铁面：面色遮挡 + 两道赤目 + 铁盔
    b.add(new THREE.BoxGeometry(0.26, 0.17, 0.1), 0x6f747a, [0, 1.47, 0.14]);
    for (const sx of [-1, 1]) {
      b.add(new THREE.BoxGeometry(0.075, 0.028, 0.03), 0xff4a2a, [sx * 0.07, 1.5, 0.2]);
    }
    b.add(new THREE.CylinderGeometry(0.2, 0.19, 0.16, 6), 0x4a464e, [0, 1.6, 0]);
    b.add(new THREE.ConeGeometry(0.11, 0.22, 4), 0x8f2f37, [0, 1.76, 0]);
  } else if (kind === "archer") {
    b.add(new THREE.ConeGeometry(0.34, 0.22, 8, 1, true), 0x6b5c3c, [0, 1.6, 0]);
  } else if (kind === "crossbow") {
    b.add(new THREE.ConeGeometry(0.32, 0.26, 7, 1, true), 0x3f3a2c, [0, 1.58, 0]);
  } else if (kind === "brigand") {
    // 红布包头 + 垂带
    b.add(new THREE.CylinderGeometry(0.17, 0.155, 0.13, 6), 0x8f2f37, [0, 1.58, 0]);
    b.add(new THREE.BoxGeometry(0.05, 0.22, 0.02), 0x8f2f37, [0.12, 1.42, -0.1], [0, 0, 0.5]);
  } else if (kind === "monk") {
    // 光头 + 三颗戒疤
    b.add(new THREE.IcosahedronGeometry(0.17, 0), 0xc99e72, [0, 1.5, 0]);
    for (const sx of [-0.06, 0, 0.06]) {
      b.add(new THREE.BoxGeometry(0.028, 0.02, 0.028), 0x4a3a2a, [sx, 1.63, 0.02]);
    }
    b.add(new THREE.BoxGeometry(0.3, 0.06, 0.16), 0x6a5228, [0, 1.32, 0.02]);
  } else if (kind === "taoist") {
    // 高道冠 + 符带
    b.add(new THREE.CylinderGeometry(0.1, 0.14, 0.3, 6), 0x22243a, [0, 1.66, 0]);
    b.add(new THREE.BoxGeometry(0.05, 0.5, 0.02), 0x7a4a8a, [0, 1.3, -0.16], [0.2, 0, 0]);
    b.add(new THREE.BoxGeometry(0.26, 0.12, 0.08), 0x2a2c44, [0, 1.46, 0.12]);
  } else if (kind === "bronze") {
    // 铜人头 + 背光轮
    b.add(new THREE.IcosahedronGeometry(0.18, 0), 0xb08a3a, [0, 1.52, 0]);
    for (const sx of [-1, 1]) {
      b.add(new THREE.BoxGeometry(0.16, 0.05, 0.03), 0x3a2a10, [sx * 0.08, 1.55, 0.14]);
    }
    b.add(new THREE.TorusGeometry(0.34, 0.045, 4, 14), 0xc8a050, [0, 1.56, -0.2]);
  } else {
    b.add(new THREE.CylinderGeometry(0.165, 0.15, 0.14, 6), 0x2a2622, [0, 1.58, 0]);
    b.add(new THREE.BoxGeometry(0.05, 0.3, 0.05), trim, [0.1, 1.36, -0.12], [0, 0, 0.5]);
  }
  // 手臂
  for (const s of [-1, 1]) {
    b.add(new THREE.CylinderGeometry(0.055, 0.05, 0.52, 5), robeColor, [s * 0.27, 1.18, 0], [0, 0, s * 0.16]);
  }
  // 腿
  for (const s of [-1, 1]) {
    b.add(new THREE.BoxGeometry(0.11, 0.4, 0.12), 0x26221f, [s * 0.12, 0.2, 0]);
  }
  // 兵器
  if (kind === "brigand") {
    // 双持弯刀
    for (const s2 of [-1, 1]) {
      b.add(new THREE.BoxGeometry(0.075, 0.72, 0.022), 0xb9c0c8,
        [s2 * 0.42, 1.28, 0.1], [0.18, 0, s2 * 0.3]);
      b.add(new THREE.CylinderGeometry(0.032, 0.028, 0.2, 4), 0x4a3a2c, [s2 * 0.36, 0.94, 0.02], [0.18, 0, s2 * 0.3]);
    }
  } else if (kind === "crossbow") {
    // 弩：横臂 + 弩身 + 机括
    b.add(new THREE.BoxGeometry(0.62, 0.05, 0.07), 0x5a4832, [0.0, 1.2, 0.28]);
    b.add(new THREE.BoxGeometry(0.09, 0.36, 0.09), 0x3f3428, [0.0, 1.02, 0.2], [0.3, 0, 0]);
    b.add(new THREE.BoxGeometry(0.5, 0.024, 0.02), 0xd8cdb4, [0.0, 1.24, 0.24]);
    b.add(new THREE.ConeGeometry(0.035, 0.18, 4), 0xb9c0c8, [0.0, 0.98, 0.42], [Math.PI / 2, 0, 0]);
  } else if (kind === "judge") {
    // 长戟 + 肩甲
    b.add(new THREE.CylinderGeometry(0.05, 0.055, 2.1, 5), 0x4a3a2c, [0.4, 1.5, 0.05], [0, 0, -0.12]);
    b.add(new THREE.BoxGeometry(0.1, 0.62, 0.035), 0xc6ccd2, [0.52, 2.42, 0.05], [0, 0, -0.12]);
    b.add(new THREE.ConeGeometry(0.07, 0.26, 4), 0xd8dde3, [0.6, 2.8, 0.05], [0, 0, -0.12]);
    for (const s2 of [-1, 1]) {
      b.add(new THREE.ConeGeometry(0.2, 0.2, 4), 0x5a545c, [s2 * 0.3, 1.42, 0], [0, 0, s2 * Math.PI / 2]);
    }
  } else if (kind === "archer") {
    b.add(new THREE.TorusGeometry(0.3, 0.022, 3, 8, Math.PI * 1.1), 0x6b4a2e, [0.36, 1.02, 0], [0, 0.5, 0]);
  } else if (kind === "monk") {
    // 齐眉长棍（横持）
    b.add(new THREE.CylinderGeometry(0.045, 0.045, 2.0, 6), 0x5a4228, [0, 1.16, 0.22], [0, 0, Math.PI / 2]);
    b.add(new THREE.TorusGeometry(0.055, 0.014, 4, 8), 0xc9a04e, [0.62, 1.16, 0.22], [0, Math.PI / 2, 0]);
    b.add(new THREE.TorusGeometry(0.055, 0.014, 4, 8), 0xc9a04e, [-0.62, 1.16, 0.22], [0, Math.PI / 2, 0]);
  } else if (kind === "taoist") {
    // 符箓（悬于身前）
    b.add(new THREE.BoxGeometry(0.16, 0.26, 0.012), 0xe8dcc0, [0.3, 1.24, 0.38], [0.1, 0.2, 0]);
    b.add(new THREE.BoxGeometry(0.05, 0.2, 0.014), 0x8a3a3a, [0.3, 1.24, 0.386], [0.1, 0.2, 0]);
    b.add(new THREE.CylinderGeometry(0.03, 0.03, 0.7, 4), 0x4a3a2c, [-0.3, 1.2, 0.1], [0, 0, 0.12]);
  } else if (kind === "bronze") {
    // 铜拳 + 肩甲
    for (const s2 of [-1, 1]) {
      b.add(new THREE.BoxGeometry(0.18, 0.2, 0.2), 0xb08a3a, [s2 * 0.3, 0.98, 0.08]);
      b.add(new THREE.ConeGeometry(0.2, 0.22, 4), 0x8a6a2e, [s2 * 0.32, 1.4, 0], [0, 0, s2 * Math.PI / 2]);
    }
    b.add(new THREE.BoxGeometry(0.42, 0.34, 0.3), 0x9a7a30, [0, 1.1, 0]);
  } else if (kind === "elite") {
    b.add(new THREE.CylinderGeometry(0.045, 0.05, 1.3, 5), 0x6d5a3f, [-0.34, 1.3, 0.1], [0, 0, 0.35]);
    b.add(new THREE.BoxGeometry(0.1, 0.7, 0.03), 0xbfc6cc, [-0.56, 1.85, 0.1], [0, 0, 0.35]);
    for (const s of [-1, 1]) b.add(new THREE.ConeGeometry(0.09, 0.18, 4), 0x5a5048, [s * 0.28, 1.38, 0]);
  } else {
    b.add(new THREE.CylinderGeometry(0.035, 0.04, 1.0, 4), 0x6b4a2e, [0.36, 1.1, 0.05], [0.3, 0, 0.2]);
    b.add(new THREE.BoxGeometry(0.07, 0.5, 0.02), 0xa8b0b8, [0.44, 1.6, 0.28], [0.3, 0, 0.2]);
  }
  return b.build();
}

export interface BossRig {
  root: THREE.Group;
  armR: THREE.Group;
  body: THREE.Group;
  glow: THREE.Mesh;
}

export function createBoss(): BossRig {
  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const skin = LP(0xb07a5c);
  const cloth = LP(0x2e2a33);
  const red = LP(0x8f2f37);
  const iron = LP(0x3a3a40, { metalness: 0.4, roughness: 0.5 });

  const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.95, 1.5, 7, 1, true), cloth);
  skirt.position.y = 0.75; body.add(skirt);
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.72, 1.1, 7), red);
  torso.position.y = 1.65; body.add(torso);
  // 护肩
  for (const s of [-1, 1]) {
    const pad = new THREE.Mesh(new THREE.ConeGeometry(0.4, 0.4, 4), iron);
    pad.position.set(s * 0.72, 2.1, 0);
    pad.rotation.z = s * Math.PI / 2;
    pad.rotation.y = Math.PI / 4;
    body.add(pad);
  }
  const head = new THREE.Mesh(new THREE.IcosahedronGeometry(0.3, 0), skin);
  head.position.y = 2.48; body.add(head);
  const helm = new THREE.Mesh(new THREE.ConeGeometry(0.38, 0.46, 6), iron);
  helm.position.y = 2.72; body.add(helm);
  for (const s of [-1, 1]) {
    const horn = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.42, 4), LP(0xd8cbb0));
    horn.position.set(s * 0.26, 2.86, 0);
    horn.rotation.z = s * 0.5;
    body.add(horn);
    const eye = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.04, 0.04),
      new THREE.MeshStandardMaterial({ color: 0xff5a3c, emissive: 0xff3a1a, emissiveIntensity: 3, flatShading: true }));
    eye.position.set(s * 0.1, 2.5, 0.26);
    body.add(eye);
  }
  const cape = new THREE.Mesh(new THREE.PlaneGeometry(1.05, 1.45, 3, 4), LP(0x40171c, { side: THREE.DoubleSide }));
  cape.position.set(0, 1.75, -0.62);
  cape.rotation.x = 0.42;
  body.add(cape);

  const armR = new THREE.Group();
  armR.position.set(0.72, 2.05, 0);
  body.add(armR);
  const upper = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.13, 1.0, 5), skin);
  upper.position.y = -0.5; armR.add(upper);
  const fist = new THREE.Mesh(new THREE.IcosahedronGeometry(0.16, 0), skin);
  fist.position.y = -1.02; armR.add(fist);
  // 巨型斩马刀
  const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 1.1, 5), LP(0x3d2a1e));
  handle.position.set(0, -1.1, 0.2); handle.rotation.x = 0.7; armR.add(handle);
  const bladeG = new THREE.BoxGeometry(0.36, 1.7, 0.07);
  const blade = new THREE.Mesh(bladeG, new THREE.MeshStandardMaterial({ color: 0x9aa2aa, flatShading: true, metalness: 0.6, roughness: 0.35 }));
  blade.position.set(0, -1.9, 0.85); blade.rotation.x = 0.7; armR.add(blade);

  const armL = new THREE.Group();
  armL.position.set(-0.72, 2.05, 0);
  body.add(armL);
  const upperL = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.13, 1.0, 5), skin);
  upperL.position.y = -0.5; armL.add(upperL);

  const glow = new THREE.Mesh(
    new THREE.RingGeometry(1.0, 1.4, 32),
    new THREE.MeshBasicMaterial({ color: 0xff4a2a, transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false })
  );
  glow.rotation.x = -Math.PI / 2;
  glow.position.y = 0.08;
  root.add(glow);

  root.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
  root.scale.setScalar(1.3);
  return { root, armR, body, glow };
}

/* =======================================================================
 *  五、投射物 / 特效几何
 * ===================================================================== */

export function createArrowGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.add(new THREE.CylinderGeometry(0.022, 0.022, 0.9, 4), 0x9a7a52, [0, 0, 0], [Math.PI / 2, 0, 0]);
  b.add(new THREE.ConeGeometry(0.055, 0.2, 4), 0xcfd6dd, [0, 0, 0.5], [Math.PI / 2, 0, 0]);
  b.add(new THREE.ConeGeometry(0.075, 0.18, 4), 0xe8e2d2, [0, 0, -0.4], [-Math.PI / 2, 0, 0]);
  return b.build();
}

export function createShurikenGeometry(): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU - Math.PI / 2;
    const r = i % 2 === 0 ? 0.17 : 0.06;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y);
  }
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: 0.02, bevelEnabled: true, bevelSize: 0.01, bevelThickness: 0.006, bevelSegments: 1 });
  g.center();
  g.rotateX(Math.PI / 2);
  return g;
}

export function createClawHeadGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  b.add(new THREE.OctahedronGeometry(0.16, 0), 0x5a5f66, [0, 0, 0]);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + Math.PI / 4;
    b.add(new THREE.ConeGeometry(0.055, 0.34, 3), 0xc8ced6,
      [Math.cos(a) * 0.18, -0.02, Math.sin(a) * 0.18],
      [Math.PI * 0.85, a, Math.sin(a) * 0.6]);
  }
  return b.build();
}

/** 剑气弯月（RingGeometry 截弧后拉伸） */
export function createCrescentGeometry(radius = 1.6, thickness = 0.55, arc = Math.PI * 0.9) {
  const g = new THREE.RingGeometry(radius - thickness, radius, 18, 1, -arc / 2, arc);
  g.rotateX(-Math.PI / 2);
  const p = g.attributes.position as THREE.BufferAttribute;
  const arr = p.array as Float32Array;
  for (let i = 0; i < arr.length; i += 3) {
    const x = arr[i], z = arr[i + 2];
    const r = Math.hypot(x, z);
    arr[i + 1] = Math.sin((r / radius) * Math.PI) * 0.12;
  }
  g.computeVertexNormals();
  return g;
}

/** 掉落物光柱（单位高，顶部渐隐，实例化时缩放） */
export function createPillarGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.17, 0.3, 1, 10, 3, true);
  g.translate(0, 0.5, 0);
  const pos = g.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    const k = Math.pow(Math.max(0, 1 - y), 1.7) * (0.7 + 0.3 * Math.sin(y * 24));
    colors[i * 3] = k;
    colors[i * 3 + 1] = k;
    colors[i * 3 + 2] = k;
  }
  g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
  return g;
}

export function createGemGeometry(): THREE.BufferGeometry {
  const g = new THREE.OctahedronGeometry(0.16, 0);
  g.translate(0, 0.34, 0);
  return g;
}
