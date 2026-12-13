import * as THREE from "three";

/* =====================================================================
 *  战斗状态异常（CombatStatusSystem）
 *  纯数据 + 极简表现：计时、免疫判定、速度/防御修饰、流血跳伤累积
 * ===================================================================== */
export type StatusType =
  | "STUN"        // 眩晕：禁止移动与攻击
  | "KNOCKUP"     // 击飞：垂直初速 + 重力
  | "KNOCKBACK"   // 击退：水平冲量
  | "PULL"        // 牵引：朝指定点拉
  | "BLEED"       // 流血：每 0.5s 跳伤
  | "ARMOR_BREAK" // 破甲：防御 -30%
  | "SLOW";       // 迟缓：移速与动作速度 -40%

export interface StatusApply {
  /** 持续秒数 */
  dur: number;
  /** 流血每跳伤害 */
  atk?: number;
  /** 破甲幅度（0.3 = 防御 -30%） */
  power?: number;
  /** 击退 / 牵引方向（世界坐标，调用方归一） */
  dir?: THREE.Vector3;
  /** 水平冲量初速 */
  force?: number;
  /** 击飞垂直初速 */
  vy?: number;
  /** 无视霸体（破防状态下强制生效） */
  ignoreGuard?: boolean;
}

interface Fx {
  t: number;
  dur: number;
  power: number;
  atk: number;
}

const BLEED_TICK = 0.5;

export class StatusManager {
  fx: Partial<Record<StatusType, Fx>> = {};
  /** 待消费的击飞初速 */
  private launchVy = 0;
  /** 待消费的水平冲量 */
  private impulse: { dir: THREE.Vector3; force: number } | null = null;
  private bleedAcc = 0;
  /** 上一次流血的来源信息（跳字配色用） */
  bleedingFrom = 0;

  /**
   * 施加状态
   * @returns 是否真的生效（被霸体挡住时返回 false）
   */
  apply(type: StatusType, o: StatusApply): boolean {
    const control = type === "STUN" || type === "KNOCKUP";
    if (control && !o.ignoreGuard && this.guarded) return false;

    const dur = Math.max(0.05, o.dur);
    const prev = this.fx[type];
    // 同类叠加取「更长的剩余时间」，避免连续小眩晕互相覆盖掉大眩晕
    const t = prev ? Math.max(prev.t, dur) : dur;
    this.fx[type] = {
      t,
      dur: Math.max(dur, prev?.dur ?? dur),
      power: o.power ?? prev?.power ?? 0.3,
      atk: o.atk ?? prev?.atk ?? 0,
    };

    if (type === "KNOCKUP") {
      this.launchVy = Math.max(this.launchVy, o.vy ?? 8.5);
      // 击飞会顶掉眩晕的移动封锁语义，但仍然不能行动
      this.fx.STUN = this.fx.STUN ?? { t, dur: t, power: 0, atk: 0 };
    }
    if ((type === "KNOCKBACK" || type === "PULL") && o.dir) {
      this.impulse = { dir: o.dir.clone().normalize(), force: o.force ?? 10 };
    }
    if (type === "BLEED") {
      this.bleedingFrom = o.atk ?? 0;
      // 首次上流血立即给一小段累积，跳伤从 0.5s 后开始
      this.bleedAcc = 0;
    }
    return true;
  }

  /** 霸体：由宿主根据韧性设置 */
  guarded = false;

  has(type: StatusType) {
    return !!this.fx[type];
  }

  remaining(type: StatusType) {
    return this.fx[type]?.t ?? 0;
  }

  /** 禁止行动 */
  get canAct() {
    return !this.fx.STUN && !this.fx.KNOCKUP;
  }

  get stunned() {
    return !!this.fx.STUN;
  }

  get airborne() {
    return !!this.fx.KNOCKUP;
  }

  /** 移速 / 动作速度倍率 */
  get speedMul() {
    return this.fx.SLOW ? 0.6 : 1;
  }

  /** 防御倍率（破甲） */
  get defMul() {
    const ab = this.fx.ARMOR_BREAK;
    return ab ? 1 - ab.power : 1;
  }

  /** 受击伤害倍率（破甲额外增伤） */
  get dmgTakenMul() {
    return this.fx.ARMOR_BREAK ? 1 + this.fx.ARMOR_BREAK.power * 0.35 : 1;
  }

  /** 取出并清空击飞初速 */
  consumeLaunch() {
    const v = this.launchVy;
    this.launchVy = 0;
    return v;
  }

  /** 取出并清空水平冲量 */
  consumeImpulse() {
    const i = this.impulse;
    this.impulse = null;
    return i;
  }

  /**
   * 每帧推进
   * @param onBleed 流血跳伤回调（dmg）
   * @param onExpire 状态结束回调
   */
  update(dt: number, onBleed?: (dmg: number) => void, onExpire?: (type: StatusType) => void) {
    for (const key of Object.keys(this.fx) as StatusType[]) {
      const f = this.fx[key]!;
      f.t -= dt;
      if (f.t <= 0) {
        delete this.fx[key];
        onExpire?.(key);
      }
    }
    const bleed = this.fx.BLEED;
    if (bleed && onBleed) {
      this.bleedAcc += dt;
      while (this.bleedAcc >= BLEED_TICK) {
        this.bleedAcc -= BLEED_TICK;
        onBleed(Math.max(1, Math.round(bleed.atk)));
      }
    }
  }

  clear() {
    this.fx = {};
    this.bleedAcc = 0;
    this.launchVy = 0;
    this.impulse = null;
  }
}

/* =====================================================================
 *  眩晕光环：程序化 Low Poly 旋转金环（池化，不占额外 draw call 峰值）
 * ===================================================================== */
export class StunHalos {
  private scene: THREE.Scene;
  private free: THREE.Group[] = [];
  private live = new Map<number, THREE.Group>();
  private ringMat: THREE.MeshBasicMaterial;
  private shardMat: THREE.MeshBasicMaterial;
  private time = 0;

  constructor(scene: THREE.Scene, count = 16) {
    this.scene = scene;
    this.ringMat = new THREE.MeshBasicMaterial({
      color: 0xffd166, transparent: true, opacity: 0.85,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    });
    this.shardMat = new THREE.MeshBasicMaterial({
      color: 0xffe9a8, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    for (let i = 0; i < count; i++) {
      const g = this.build();
      g.visible = false;
      scene.add(g);
      this.free.push(g);
    }
  }

  private build() {
    const g = new THREE.Group();
    // 两道反向旋转的细环 + 三片绕行小星
    for (const [r, tube] of [[0.34, 0.022], [0.46, 0.016]] as const) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, tube, 4, 14), this.ringMat);
      ring.rotation.x = Math.PI / 2;
      g.add(ring);
    }
    for (let i = 0; i < 3; i++) {
      const shard = new THREE.Mesh(new THREE.TetrahedronGeometry(0.062, 0), this.shardMat);
      const a = (i / 3) * Math.PI * 2;
      shard.position.set(Math.cos(a) * 0.46, 0, Math.sin(a) * 0.46);
      g.add(shard);
    }
    return g;
  }

  begin() {
    this.time += 1 / 60;
    for (const [id, g] of this.live) {
      g.visible = false;
      this.free.push(g);
      this.live.delete(id);
    }
  }

  /** 每帧为处于眩晕的实体取一个光环 */
  show(id: number, pos: THREE.Vector3, headY: number) {
    let g = this.live.get(id);
    if (!g) {
      g = this.free.pop();
      if (!g) return;
      this.live.set(id, g);
      g.visible = true;
    }
    g.position.set(pos.x, pos.y + headY + Math.sin(this.time * 6 + id) * 0.04, pos.z);
    const spin = this.time * 2.6 + id;
    g.rotation.y = spin;
    g.children[0].rotation.z = spin * 1.6;
    g.children[1].rotation.z = -spin * 2.1;
    for (let i = 2; i < 5; i++) {
      const shard = g.children[i];
      const a = spin + ((i - 2) / 3) * Math.PI * 2;
      shard.position.set(Math.cos(a) * 0.46, Math.sin(spin * 3 + i) * 0.05, Math.sin(a) * 0.46);
      shard.rotation.set(spin * 2, spin * 1.4, 0);
    }
  }

  end() {
    for (const [, g] of this.live) {
      g.visible = false;
      this.free.push(g);
    }
    this.live.clear();
  }

  dispose() {
    for (const g of [...this.free, ...this.live.values()]) {
      g.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
      this.scene.remove(g);
    }
    this.free.length = 0;
    this.live.clear();
    this.ringMat.dispose();
    this.shardMat.dispose();
  }
}
