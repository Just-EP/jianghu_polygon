import * as THREE from "three";

/**
 * 场景碰撞世界（XZ 平面）
 * - 圆形碰撞体：树干、石柱、山石、NPC
 * - 旋转矩形（OBB）：房屋、墙面、锻炉等建筑构件
 * - 空间哈希做广相，逐帧解决穿透，天然支持沿墙滑行
 */
export interface Collider {
  kind: 0 | 1;
  x: number;
  z: number;
  /** 外接半径（用于网格插入与粗筛） */
  r: number;
  hw: number;
  hd: number;
  cos: number;
  sin: number;
  stamp: number;
}

const CELL = 4;
const GRID_OFFSET = 512;

function cellKey(cx: number, cz: number) {
  return (cx + GRID_OFFSET) * 1024 + (cz + GRID_OFFSET);
}

const clampNum = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

export class CollisionWorld {
  private cells = new Map<number, Collider[]>();
  private stampSeq = 1;
  private scratch: Collider[] = [];
  /** 动态碰撞体（敌兵），每帧由战斗系统刷新 */
  dynamic: { x: number; z: number; r: number }[] = [];
  staticCount = 0;

  clear() {
    this.cells.clear();
    this.scratch.length = 0;
    this.dynamic.length = 0;
    this.staticCount = 0;
  }

  private insert(c: Collider) {
    const x0 = Math.floor((c.x - c.r) / CELL);
    const x1 = Math.floor((c.x + c.r) / CELL);
    const z0 = Math.floor((c.z - c.r) / CELL);
    const z1 = Math.floor((c.z + c.r) / CELL);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const k = cellKey(cx, cz);
        let arr = this.cells.get(k);
        if (!arr) this.cells.set(k, (arr = []));
        arr.push(c);
      }
    }
  }

  addCircle(x: number, z: number, r: number) {
    const c: Collider = {
      kind: 0, x, z, r, hw: 0, hd: 0, cos: 1, sin: 0, stamp: 0,
    };
    this.insert(c);
    this.staticCount++;
    return c;
  }

  addBox(x: number, z: number, hw: number, hd: number, rot = 0) {
    const c: Collider = {
      kind: 1, x, z,
      r: Math.hypot(hw, hd),
      hw, hd,
      cos: Math.cos(rot), sin: Math.sin(rot), stamp: 0,
    };
    this.insert(c);
    this.staticCount++;
    return c;
  }

  /** 把组内局部坐标换算到世界坐标后注册矩形（用于旋转过的建筑） */
  addLocalBox(
    originX: number, originZ: number, rot: number,
    lx: number, lz: number, hw: number, hd: number
  ) {
    const cos = Math.cos(rot), sin = Math.sin(rot);
    return this.addBox(originX + lx * cos + lz * sin, originZ - lx * sin + lz * cos, hw, hd, rot);
  }

  addLocalCircle(originX: number, originZ: number, rot: number, lx: number, lz: number, r: number) {
    const cos = Math.cos(rot), sin = Math.sin(rot);
    return this.addCircle(originX + lx * cos + lz * sin, originZ - lx * sin + lz * cos, r);
  }

  private query(x: number, z: number, radius: number): Collider[] {
    const out = this.scratch;
    out.length = 0;
    const stamp = ++this.stampSeq;
    const span = Math.ceil(radius / CELL) + 1;
    const cx = Math.floor(x / CELL);
    const cz = Math.floor(z / CELL);
    for (let i = cx - span; i <= cx + span; i++) {
      for (let j = cz - span; j <= cz + span; j++) {
        const arr = this.cells.get(cellKey(i, j));
        if (!arr) continue;
        for (const c of arr) {
          if (c.stamp === stamp) continue;
          c.stamp = stamp;
          out.push(c);
        }
      }
    }
    return out;
  }

  /**
   * 把半径 radius 的圆从所有障碍中推出（迭代解决角落/夹缝）
   * 返回是否发生过碰撞
   */
  resolve(pos: THREE.Vector3, radius: number, includeDynamic = true): boolean {
    let hit = false;
    for (let iter = 0; iter < 3; iter++) {
      let moved = false;

      if (includeDynamic) {
        for (const d of this.dynamic) {
          const dx = pos.x - d.x, dz = pos.z - d.z;
          const min = d.r + radius;
          const d2 = dx * dx + dz * dz;
          if (d2 < min * min) {
            const dist = Math.sqrt(d2);
            const nx = dist > 1e-4 ? dx / dist : 1;
            const nz = dist > 1e-4 ? dz / dist : 0;
            pos.x = d.x + nx * min;
            pos.z = d.z + nz * min;
            moved = hit = true;
          }
        }
      }

      const list = this.query(pos.x, pos.z, radius);
      for (const c of list) {
        const dx = pos.x - c.x, dz = pos.z - c.z;

        if (c.kind === 0) {
          const min = c.r + radius;
          const d2 = dx * dx + dz * dz;
          if (d2 < min * min) {
            const dist = Math.sqrt(d2);
            const nx = dist > 1e-4 ? dx / dist : 1;
            const nz = dist > 1e-4 ? dz / dist : 0;
            pos.x = c.x + nx * min;
            pos.z = c.z + nz * min;
            moved = hit = true;
          }
          continue;
        }

        // OBB：世界 → 局部
        const lx = dx * c.cos - dz * c.sin;
        const lz = dx * c.sin + dz * c.cos;
        const qx = clampNum(lx, -c.hw, c.hw);
        const qz = clampNum(lz, -c.hd, c.hd);
        const px = lx - qx, pz = lz - qz;
        const dist = Math.hypot(px, pz);

        if (dist > 1e-4) {
          if (dist < radius) {
            const nx = (px / dist) * (radius - dist);
            const nz = (pz / dist) * (radius - dist);
            // 局部 → 世界
            pos.x += nx * c.cos + nz * c.sin;
            pos.z += -nx * c.sin + nz * c.cos;
            moved = hit = true;
          }
        } else {
          // 圆心落在盒内：沿最短轴推出
          const dxOut = c.hw - Math.abs(lx);
          const dzOut = c.hd - Math.abs(lz);
          const sgnX = lx >= 0 ? 1 : -1;
          const sgnZ = lz >= 0 ? 1 : -1;
          if (dxOut < dzOut) {
            const push = (dxOut + radius) * sgnX;
            pos.x += push * c.cos;
            pos.z += -push * c.sin;
          } else {
            const push = (dzOut + radius) * sgnZ;
            pos.x += push * c.sin;
            pos.z += push * c.cos;
          }
          moved = hit = true;
        }
      }

      if (!moved) break;
    }
    return hit;
  }

  /** 圆形范围内是否有静态障碍（野外刷新点选址用） */
  isFree(x: number, z: number, radius: number): boolean {
    for (const c of this.query(x, z, radius)) {
      if (c.kind === 0) {
        if (Math.hypot(x - c.x, z - c.z) < c.r + radius) return false;
      } else {
        const dx = x - c.x, dz = z - c.z;
        const lx = dx * c.cos - dz * c.sin;
        const lz = dx * c.sin + dz * c.cos;
        const px = lx - clampNum(lx, -c.hw, c.hw);
        const pz = lz - clampNum(lz, -c.hd, c.hd);
        if (Math.hypot(px, pz) < radius) return false;
      }
    }
    return true;
  }
}
