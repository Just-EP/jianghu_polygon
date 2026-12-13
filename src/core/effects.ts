import * as THREE from "three";
import { rand, TAU, terrainHeight } from "./mathx";
import { createSilhouette } from "./meshFactory";

/* ---------- 扇形/圆环几何（XZ 平面，基准朝向 +Z） ---------- */
export function sectorGeometry(radius: number, arc: number, inner = 0.15, seg = 24) {
  const pos: number[] = [];
  const idx: number[] = [];
  const start = -arc / 2;
  for (let i = 0; i <= seg; i++) {
    const a = start + (arc * i) / seg;
    pos.push(Math.sin(a) * inner, 0, Math.cos(a) * inner);
    pos.push(Math.sin(a) * radius, 0, Math.cos(a) * radius);
  }
  for (let i = 0; i < seg; i++) {
    const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
    idx.push(a, b, c, b, d, c);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/* ---------- 刀光拖尾（Ribbon） ---------- */
export class RibbonTrail {
  mesh: THREE.Mesh;
  private pts: THREE.Vector3[] = [];
  private max: number;
  private width: number;
  private geo: THREE.BufferGeometry;
  private posAttr: THREE.BufferAttribute;
  private colAttr: THREE.BufferAttribute;
  mat: THREE.MeshBasicMaterial;
  life = 0;
  color: THREE.Color;

  constructor(scene: THREE.Scene, color: number, width = 0.22, max = 16) {
    this.max = max;
    this.width = width;
    this.color = new THREE.Color(color);
    this.geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(new Float32Array(max * 2 * 3), 3);
    this.colAttr = new THREE.BufferAttribute(new Float32Array(max * 2 * 3), 3);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.colAttr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute("position", this.posAttr);
    this.geo.setAttribute("color", this.colAttr);
    const idx: number[] = [];
    for (let i = 0; i < max - 1; i++) {
      const a = i * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, b, c, b, d, c);
    }
    this.geo.setIndex(idx);
    this.mat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 1,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  push(p: THREE.Vector3) {
    this.life = 0.16;
    this.pts.unshift(p.clone());
    if (this.pts.length > this.max) this.pts.pop();
    this.rebuild();
  }

  private rebuild() {
    const n = this.pts.length;
    if (n < 2) return;
    const p = this.posAttr.array as Float32Array;
    const c = this.colAttr.array as Float32Array;
    const up = new THREE.Vector3(0, 1, 0);
    const dir = new THREE.Vector3();
    const side = new THREE.Vector3();
    for (let i = 0; i < this.max; i++) {
      const k = Math.min(i, n - 1);
      const cur = this.pts[k];
      const nxt = this.pts[Math.min(k + 1, n - 1)];
      dir.subVectors(cur, nxt);
      if (dir.lengthSq() < 1e-6) dir.set(0, 0, 1);
      dir.normalize();
      side.crossVectors(dir, up).normalize().multiplyScalar(this.width * (1 - k / this.max));
      const o = i * 6;
      p[o] = cur.x + side.x; p[o + 1] = cur.y + side.y; p[o + 2] = cur.z + side.z;
      p[o + 3] = cur.x - side.x; p[o + 4] = cur.y - side.y; p[o + 5] = cur.z - side.z;
      const f = i < n ? Math.pow(1 - i / Math.max(n, 2), 1.4) : 0;
      c[o] = this.color.r * f; c[o + 1] = this.color.g * f; c[o + 2] = this.color.b * f;
      c[o + 3] = this.color.r * f * 0.5; c[o + 4] = this.color.g * f * 0.5; c[o + 5] = this.color.b * f * 0.5;
    }
    this.posAttr.needsUpdate = true;
    this.colAttr.needsUpdate = true;
    this.geo.setDrawRange(0, (this.max - 1) * 6);
    this.mesh.visible = true;
  }

  update(dt: number) {
    if (this.life > 0) {
      this.life -= dt;
      if (this.life <= 0) {
        this.life = 0;
        this.pts.length = 0;
        this.mesh.visible = false;
      } else {
        this.mat.opacity = Math.min(1, this.life / 0.12);
      }
    }
  }

  clear() {
    this.pts.length = 0;
    this.life = 0;
    this.mesh.visible = false;
  }
}

/* ---------- 粒子（火花 / 血 / 真气） ---------- */
interface Particle {
  pos: THREE.Vector3; vel: THREE.Vector3; life: number; maxLife: number;
  size: number; color: THREE.Color; gravity: number; spin: number;
}

/* ---------- 冲击波圆环 ---------- */
interface Ring {
  mesh: THREE.Mesh; life: number; maxLife: number; from: number; to: number; delay: number;
}

export class Effects {
  scene: THREE.Scene;
  ribbons: RibbonTrail[] = [];

  private sparks: THREE.InstancedMesh;
  private particles: Particle[] = [];
  private rings: Ring[] = [];
  private ringPool: THREE.Mesh[] = [];
  private images: { mesh: THREE.Mesh; life: number }[] = [];
  private imgPool: THREE.Mesh[] = [];
  private slashPool: THREE.Mesh[] = [];
  private lines: { mesh: THREE.Mesh; life: number; max: number }[] = [];
  private dummy = new THREE.Object3D();

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    const geo = new THREE.TetrahedronGeometry(0.09, 0);
    const mat = new THREE.MeshBasicMaterial({ vertexColors: false, color: 0xffffff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
    this.sparks = new THREE.InstancedMesh(geo, mat, 500);
    this.sparks.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.sparks.frustumCulled = false;
    this.sparks.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(500 * 3).fill(1), 3);
    scene.add(this.sparks);
    for (let i = 0; i < 500; i++) {
      this.dummy.position.set(0, -999, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.sparks.setMatrixAt(i, this.dummy.matrix);
    }

    for (let i = 0; i < 14; i++) {
      const m = new THREE.Mesh(
        new THREE.RingGeometry(0.86, 1, 40),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      m.rotation.x = -Math.PI / 2;
      m.visible = false;
      m.renderOrder = 3;
      scene.add(m);
      this.ringPool.push(m);
    }

    const sil = createSilhouette();
    for (let i = 0; i < 12; i++) {
      const m = new THREE.Mesh(sil, new THREE.MeshBasicMaterial({
        color: 0x2b2b2b, transparent: true, opacity: 0, depthWrite: false,
      }));
      m.visible = false;
      scene.add(m);
      this.imgPool.push(m);
    }

    for (let i = 0; i < 8; i++) {
      const m = new THREE.Mesh(
        sectorGeometry(1, Math.PI * 0.9, 0.2, 26),
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, depthWrite: false })
      );
      m.visible = false;
      m.renderOrder = 2;
      scene.add(m);
      this.slashPool.push(m);
    }
  }

  trail(color: number, width = 0.24) {
    const t = new RibbonTrail(this.scene, color, width);
    this.ribbons.push(t);
    return t;
  }

  spark(pos: THREE.Vector3, count: number, color: number, speed = 6, upBias = 0.6, size = 1, gravity = 18) {
    for (let i = 0; i < count; i++) {
      if (this.particles.length >= 480) this.particles.shift();
      const a = rand(0, TAU);
      const s = speed * rand(0.35, 1.2);
      this.particles.push({
        pos: pos.clone().add(new THREE.Vector3(rand(-0.1, 0.1), rand(-0.1, 0.3), rand(-0.1, 0.1))),
        vel: new THREE.Vector3(Math.cos(a) * s, rand(0.3, 1) * speed * upBias, Math.sin(a) * s),
        life: rand(0.22, 0.55), maxLife: 0.55,
        size, color: new THREE.Color(color), gravity, spin: rand(-12, 12),
      });
    }
  }

  ring(pos: THREE.Vector3, from: number, to: number, color: number, life = 0.55, delay = 0, y = 0.12) {
    const m = this.ringPool.find((r) => !r.visible);
    if (!m) return;
    const mat = m.material as THREE.MeshBasicMaterial;
    mat.color.set(color);
    mat.opacity = 0;
    m.position.set(pos.x, pos.y + y, pos.z);
    m.scale.setScalar(from);
    m.visible = true;
    (m as unknown as { _ring: Ring })._ring = { mesh: m, life: 0, maxLife: life, from, to, delay };
    this.rings.push((m as unknown as { _ring: Ring })._ring);
  }

  /** 扇形刀光（普攻可读性） */
  sweep(pos: THREE.Vector3, angle: number, radius: number, arc: number, color: number, dur = 0.28) {
    const m = this.slashPool.find((x) => !x.visible);
    if (!m) return;
    const mat = m.material as THREE.MeshBasicMaterial;
    mat.color.set(color);
    mat.opacity = 0.5;
    m.geometry.dispose();
    m.geometry = sectorGeometry(radius, arc, radius * 0.18, 26);
    m.position.set(pos.x, pos.y + 0.9, pos.z);
    m.rotation.set(0, angle, 0);
    m.scale.setScalar(1);
    m.visible = true;
    (m as unknown as { _t: number })._t = dur;
  }

  /** 居合刀光：沿线段生成一道横向刀痕（两端渐隐的高光带） */
  slashLine(a: THREE.Vector3, b: THREE.Vector3, color = 0xff6a4a, life = 0.42) {
    const dir = b.clone().sub(a);
    const len = Math.max(0.6, dir.length());
    const segs = 14;
    const halfW = 0.22;
    const pos: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const c = new THREE.Color(color);
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const x = (u - 0.5) * len;
      const k = Math.pow(Math.sin(u * Math.PI), 0.7);
      for (let s = 0; s < 3; s++) {
        const w = (s / 2 - 0.5) * 2 * halfW;
        pos.push(x, 0, w);
        const fade = k * (1 - Math.abs(s / 2 - 0.5) * 2);
        col.push(c.r * fade, c.g * fade, c.b * fade);
      }
    }
    for (let i = 0; i < segs; i++) {
      for (let s = 0; s < 2; s++) {
        const a0 = i * 3 + s;
        const b0 = a0 + 3;
        idx.push(a0, a0 + 1, b0, a0 + 1, b0 + 1, b0);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeVertexNormals();

    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, opacity: 1, side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    const mid = a.clone().lerp(b, 0.5);
    mesh.position.set(mid.x, a.y + 1.0, mid.z);
    const ang = Math.atan2(dir.x, dir.z);
    mesh.rotation.y = ang - Math.PI / 2;
    mesh.renderOrder = 3;
    this.scene.add(mesh);
    this.lines.push({ mesh, life, max: life });
  }

  afterimage(pos: THREE.Vector3, rotY: number, color = 0x2b2b2b, life = 0.45) {    const m = this.imgPool.find((x) => !x.visible);
    if (!m) return;
    m.position.copy(pos);
    m.rotation.set(0, rotY, 0);
    m.scale.setScalar(1);
    const mat = m.material as THREE.MeshBasicMaterial;
    mat.color.set(color);
    mat.opacity = 0.45;
    m.visible = true;
    this.images.push({ mesh: m, life });
  }

  update(dt: number) {
    // 粒子
    let n = 0;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) { this.particles.splice(i, 1); continue; }
      p.vel.y -= p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      const gy = terrainHeight(p.pos.x, p.pos.z);
      if (p.pos.y < gy + 0.04) {
        p.pos.y = gy + 0.04;
        p.vel.y *= -0.35;
        p.vel.x *= 0.7;
        p.vel.z *= 0.7;
      }
    }
    for (const p of this.particles) {
      if (n >= 500) break;
      const k = p.life / p.maxLife;
      this.dummy.position.copy(p.pos);
      this.dummy.rotation.set(p.life * p.spin, p.life * p.spin * 0.7, 0);
      this.dummy.scale.setScalar(p.size * (0.4 + k * 0.9));
      this.dummy.updateMatrix();
      this.sparks.setMatrixAt(n, this.dummy.matrix);
      this.sparks.setColorAt(n, p.color);
      n++;
    }
    for (let i = n; i < 500; i++) {
      this.dummy.position.set(0, -999, 0);
      this.dummy.scale.setScalar(0.001);
      this.dummy.updateMatrix();
      this.sparks.setMatrixAt(i, this.dummy.matrix);
    }
    this.sparks.instanceMatrix.needsUpdate = true;
    if (this.sparks.instanceColor) this.sparks.instanceColor.needsUpdate = true;

    // 圆环
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      if (r.delay > 0) { r.delay -= dt; continue; }
      r.life += dt;
      const t = Math.min(1, r.life / r.maxLife);
      const mat = r.mesh.material as THREE.MeshBasicMaterial;
      const s = r.from + (r.to - r.from) * (1 - Math.pow(1 - t, 3));
      r.mesh.scale.setScalar(s);
      mat.opacity = (1 - t) * 0.58;
      if (t >= 1) {
        r.mesh.visible = false;
        (r.mesh as unknown as { _ring?: Ring })._ring = undefined;
        this.rings.splice(i, 1);
      }
    }

    // 残影
    for (let i = this.images.length - 1; i >= 0; i--) {
      const im = this.images[i];
      im.life -= dt;
      const mat = im.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = Math.max(0, im.life / 0.45) * 0.42;
      if (im.life <= 0) { im.mesh.visible = false; this.images.splice(i, 1); }
    }

    // 扇形刀光
    for (const m of this.slashPool) {
      if (!m.visible) continue;
      const o = m as unknown as { _t: number; _max?: number };
      if (o._max === undefined) o._max = o._t;
      o._t -= dt;
      const k = Math.max(0, o._t / o._max);
      const mat = m.material as THREE.MeshBasicMaterial;
      mat.opacity = k * 0.5;
      m.scale.setScalar(1 + (1 - k) * 0.16);
      if (o._t <= 0) { m.visible = false; o._max = undefined; }
    }

    for (const r of this.ribbons) r.update(dt);

    // 线段刀光
    for (let i = this.lines.length - 1; i >= 0; i--) {
      const L = this.lines[i];
      L.life -= dt;
      const k = Math.max(0, L.life / L.max);
      (L.mesh.material as THREE.MeshBasicMaterial).opacity = k * 0.95;
      L.mesh.scale.y = 0.45 + k * 0.9;
      if (L.life <= 0) {
        this.scene.remove(L.mesh);
        L.mesh.geometry.dispose();
        (L.mesh.material as THREE.Material).dispose();
        this.lines.splice(i, 1);
      }
    }
  }

  clear() {
    this.particles.length = 0;
    this.rings.forEach((r) => { r.mesh.visible = false; });
    this.rings.length = 0;
    this.images.forEach((i) => { i.mesh.visible = false; });
    this.images.length = 0;
    this.ribbons.forEach((r) => r.clear());
  }
}
