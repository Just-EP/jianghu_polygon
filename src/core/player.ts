import * as THREE from "three";
import type { Game } from "./game";
import { attachUpgradeAura, createWeapon, type WeaponModel } from "./meshFactory";
import { WuxiaCharacterBuilder, type HeroRig, type PaletteKey } from "./WuxiaCharacterBuilder";
import { activeWeapon, gameStore, type Stats } from "./items";
import { maxHpOf, maxQiOf, playerStats, regenFactor, rpgStore } from "./rpg";
import { StatusManager } from "./status";
import { snowDmgMul, snowRank, snowWindow } from "./xinfa";
import { codexSeeAffixes, codexSeeWeapon } from "./codex";
import { buffBonus } from "./buff";
import type { WeaponId } from "./palette";
import { clamp, damp, rand, terrainHeight, TAU } from "./mathx";

type AnimKind = "none" | "slash" | "thrust" | "shoot" | "slam" | "cast";

const GRIP: Record<WeaponId, { rot: [number, number, number]; pos: [number, number, number]; scale?: number }> = {
  greatsword: { rot: [1.62, 0, 0.12], pos: [0, -0.02, 0] },
  sword: { rot: [1.68, 0, 0.1], pos: [0, 0, 0] },
  odachi: { rot: [1.58, 0, 0.16], pos: [0, 0, 0] },
  katana: { rot: [1.72, 0, 0.1], pos: [0, 0, 0] },
  spear: { rot: [1.74, 0, 0], pos: [0, 0.05, 0] },
  // 弓：弓身平面垂直、弓弦朝身体一侧（+Z → 手背侧即内侧）
  bow: { rot: [Math.PI / 2, Math.PI, 0], pos: [0, 0.02, 0.02] },
  claw: { rot: [1.78, 0, 0], pos: [0, 0.05, 0] },
  shuriken: { rot: [0, 0, 0], pos: [0, 0, 0.12] },
  knuckles: { rot: [1.88, 0, 0], pos: [0, 0, 0.1] },
  dagger: { rot: [2.05, 0, 0], pos: [0, 0, 0] },
};

export class Player {
  game: Game;
  rig: HeroRig;
  pos = new THREE.Vector3(0, 0, 0);
  facing = 0;
  radius = 0.42;
  baseSpeed = 6.6;

  hp = 240;
  maxHp = 240;
  qi = 100;
  maxQi = 100;

  stats: Stats = playerStats(null);
  weapons: [WeaponModel | null, WeaponModel | null] = [null, null];
  activeSlot: 0 | 1 = 0;

  dead = false;
  invuln = 0;
  hurtT = 99;

  // 轻功
  dashing = 0;
  dashCd = 0;
  dashDir = new THREE.Vector3(0, 0, 1);
  dashSpeed = 30;
  /** 掠影步后的移速加成剩余时间 */
  boostT = 0;
  afterT = 0;

  // 攻击动画
  anim: AnimKind = "none";
  animT = 0;
  animDur = 0.4;
  animSide = 1;
  jumpY = 0;
  lean = 0;

  // 弓蓄力
  drawing = false;
  drawT = 0;

  // 跳斩 / 冲锋等位移
  leap: { from: THREE.Vector3; to: THREE.Vector3; H: number; t: number; dur: number } | null = null;

  /** 状态异常（眩晕 / 迟缓 / 流血 / 破甲 …） */
  readonly status = new StatusManager();
  /** 踏雪无痕：闪避后可用窗口（秒） */
  snowT = 0;

  // 隐匿
  stealthT = 0;
  private savedOpacity: { mat: THREE.Material; op: number; tr: boolean }[] = [];

  // 速度（供二级动画使用）
  readonly velocity = new THREE.Vector3();
  private prevPos = new THREE.Vector3();
  palette: PaletteKey = "wanderer";
  /** 调试预览：原地环绕 + 模拟奔跑飘动 */
  preview = false;

  constructor(game: Game) {
    this.game = game;
    this.rig = new WuxiaCharacterBuilder(this.palette).build();
    game.scene.add(this.rig.root);
    this.equip(this.activeSlot, true);
    this.pos.set(0, this.game.scenes.groundAt(0, 0), 0);
    this.prevPos.copy(this.pos);
  }

  /** 一键换肤 */
  setPalette(key: PaletteKey) {
    this.palette = key;
    this.rig.setPalette(key);
  }

  setOutline(on: boolean) {
    this.rig.setOutline(on);
  }

  get dir() {
    return new THREE.Vector3(Math.sin(this.facing), 0, Math.cos(this.facing));
  }

  get weapon(): WeaponModel | null {
    return this.weapons[this.activeSlot];
  }

  /* ---------------- 装备 / 易武 ---------------- */
  equip(slot: 0 | 1, silent = false, makeActive = true) {
    const st = gameStore.getState();
    const item = st.slots[slot];
    const prevSlot = this.activeSlot;
    if (makeActive) {
      gameStore.setState({ active: slot });
      this.activeSlot = slot;
    }

    // 卸下旧兵器（易武时）
    if (makeActive && prevSlot !== slot) {
      const prev = this.weapons[prevSlot];
      if (prev) {
        this.rig.sockets.handR.remove(prev.group);
        this.disposeModel(prev);
        this.weapons[prevSlot] = null;
      }
    }
    if (this.weapons[slot]) {
      this.rig.sockets.handR.remove(this.weapons[slot]!.group);
      this.disposeModel(this.weapons[slot]!);
      this.weapons[slot] = null;
    }
    if (slot !== this.activeSlot) {
      this.refreshStats();
      return;
    }

    const id: WeaponId = item?.weaponId ?? "greatsword";
    const model = createWeapon(id);
    const g = GRIP[id];
    model.group.rotation.set(g.rot[0], g.rot[1], g.rot[2]);
    model.group.position.set(g.pos[0], g.pos[1], g.pos[2]);
    if (g.scale) model.group.scale.setScalar(g.scale);
    this.rig.sockets.handR.add(model.group);
    this.weapons[slot] = model;
    this.applyUpgradeGlow(model, item?.plus ?? 0);
    this.refreshStats();
    // 图鉴：兵器与词缀
    if (item) {
      codexSeeWeapon(item.weaponId);
      codexSeeAffixes(item.affixes.map((a) => a.key));
    }
    this.tintBlade(item?.rarity ?? 0);
    if (!silent) {
      this.game.onWeaponSwapped(id);
    }
  }

  /** 强化 +3 / +6 起，按兵器实际轮廓生成流光壳 */
  private applyUpgradeGlow(model: WeaponModel, plus: number) {
    attachUpgradeAura(model, plus);
  }

  private disposeModel(m: WeaponModel) {
    m.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) {
        mesh.geometry.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        mats.forEach((x) => x.dispose());
      }
    });
  }

  private tintBlade(rarity: number) {
    const colors = [0xd8dde3, 0xd6e8d2, 0xcadcff, 0xe3ccff, 0xffd6a0];
    for (const w of this.weapons) {
      w?.bladeMats.forEach((m) => {
        m.emissive = new THREE.Color(colors[rarity]).multiplyScalar(0.05 + rarity * 0.1);
      });
    }
  }

  /** 重新计算装备词缀 + 四维加点带来的属性，并同步气血 / 真气上限 */
  refreshStats() {
    const item = gameStore.getState().slots[this.activeSlot] ?? null;
    this.stats = playerStats(item);
    // 双兵共鸣的常驻加成（初始化早期可能尚未就绪）
    const rs = this.game.resonance;
    if (rs) {
      this.stats.mspeed += rs.mspeed;
      this.stats.crit = Math.min(0.95, this.stats.crit + rs.crit);
      this.stats.qiregen += rs.qiRegen;
    }
    // 丹药临时增益
    const bb = buffBonus();
    this.stats.atkMul += bb.atkMul;
    this.stats.crit = Math.min(0.95, this.stats.crit + bb.crit);
    this.stats.defense += bb.defense;
    this.stats.mspeed += bb.mspeed;
    const mh = maxHpOf();
    const mq = maxQiOf();
    const dh = mh - this.maxHp;
    this.maxHp = mh;
    this.maxQi = mq;
    if (dh > 0) this.hp += dh;
    this.hp = Math.min(this.hp, this.maxHp);
    this.qi = Math.min(this.qi, this.maxQi);
    this.tintBlade(item?.rarity ?? 0);
  }

  /* ---------------- 轻功 ---------------- */
  /**
   * 位移：power = 1 普通轻功闪避；power = 2 掠影步（耗真气更多、更远、无敌更久 + 移速加成）
   */
  tryDash(dir: THREE.Vector3, power = 1) {
    if (this.dashCd > 0 || this.dead) return false;
    const qiCost = power > 1 ? 22 : 8;
    if (this.qi < qiCost) return false;
    this.dashing = power > 1 ? 0.32 : 0.17;
    this.dashSpeed = power > 1 ? 24 : 30;
    this.dashCd = power > 1 ? 3.2 : 1.05;
    this.invuln = power > 1 ? 0.55 : 0.34;
    this.qi -= qiCost;
    this.dashDir.copy(dir.lengthSq() > 0.01 ? dir.clone().normalize() : this.dir);
    this.afterT = 0;
    this.anim = "none";
    this.game.audio.dash();
    this.game.effects.ring(this.pos, 0.4, power > 1 ? 2.8 : 1.9, power > 1 ? 0x9ad0ff : 0xdfe8e4, 0.45);
    if (power > 1) {
      this.boostT = 2.5;
      this.game.effects.spark(this.pos.clone().setY(1.0), 18, 0x9ad0ff, 6, 0.8, 1.3);
      this.game.toast("掠影步");
    }
    if (snowRank(rpgStore.getState()) > 0) this.snowT = snowWindow(rpgStore.getState());
    return true;
  }

  startAnim(kind: AnimKind, dur: number, side = 1) {
    this.anim = kind;
    this.animDur = dur;
    this.animT = dur;
    this.animSide = side;
  }

  /** 抛物线跃向目标点（y(t) = 4H·t(1-t)） */
  leapTo(target: THREE.Vector3, H: number, dur: number) {
    this.leap = {
      from: new THREE.Vector3(this.pos.x, 0, this.pos.z),
      to: new THREE.Vector3(target.x, 0, target.z),
      H, t: 0, dur,
    };
    this.invuln = Math.max(this.invuln, dur + 0.12);
    this.game.effects.ring(this.pos, 0.3, 1.8, 0xffd166, 0.35);
  }

  heal(v: number, at?: THREE.Vector3) {
    if (this.dead) return;
    const before = this.hp;
    this.hp = Math.min(this.maxHp, this.hp + v);
    if (at && this.hp - before >= 1) {
      this.game.showDamage(at.clone().setY(1.9), `+${Math.round(this.hp - before)}`, "heal");
    }
  }

  takeDamage(amount: number, from?: THREE.Vector3) {
    if (this.dead || this.invuln > 0) return;
    const def = this.stats.defense;
    const dmg = Math.max(1, Math.round(amount * (20 / (20 + def))));
    this.hp -= dmg;
    this.invuln = 0.55;
    this.hurtT = 0;
    this.rig.flashHit();
    this.game.audio.hurt();
    this.game.screenShake(0.5);
    this.game.showDamage(this.pos.clone().setY(1.9), `-${dmg}`, "player");
    this.game.ui.flashHurt();
    if (from) {
      const dir = this.pos.clone().sub(from).setY(0).normalize();
      this.pos.addScaledVector(dir, 0.6);
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this.game.onPlayerDeath();
    }
  }

  /** 流血等持续伤害（不吃无敌帧） */
  private takeDot(dmg: number) {
    if (this.dead) return;
    this.hp -= dmg;
    this.game.showDamage(this.pos.clone().setY(1.9), `-${Math.round(dmg)}`, "bleed");
    this.game.effects.spark(this.pos.clone().setY(1.2), 2, 0x8f2f37, 2, 1, 0.7);
    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this.game.onPlayerDeath();
    }
  }

  /** 踏雪无痕：本击是否触发（消耗窗口） */
  consumeSnow() {
    if (this.snowT <= 0) return false;
    this.snowT = 0;
    return true;
  }

  get snowDmg() {
    return snowDmgMul(rpgStore.getState());
  }

  setStealth(on: boolean) {
    if (on) {
      this.savedOpacity = [];
      this.rig.root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          const mat = m.material as THREE.MeshStandardMaterial;
          if (!this.savedOpacity.some((s) => s.mat === mat)) {
            this.savedOpacity.push({ mat, op: mat.opacity, tr: mat.transparent });
          }
          mat.transparent = true;
          mat.opacity = 0.25;
          mat.depthWrite = false;
        }
      });
    } else {
      for (const s of this.savedOpacity) {
        const mat = s.mat as THREE.MeshStandardMaterial;
        mat.opacity = s.op;
        mat.transparent = s.tr;
        mat.depthWrite = true;
      }
      this.savedOpacity = [];
    }
  }

  /* ---------------- 每帧 ---------------- */
  update(dt: number, move: THREE.Vector3, aimAngle: number, moving: boolean) {
    if (this.dead) {
      this.rig.root.rotation.z = damp(this.rig.root.rotation.z, -1.2, 6, dt);
      this.rig.root.position.set(this.pos.x, this.game.scenes.groundAt(this.pos.x, this.pos.z), this.pos.z);
      return;
    }

    // 调试预览：原地环绕 + 模拟奔跑，展示呼吸 / 飘动 / 配色
    if (this.preview) {
      this.invuln = 1;
      this.facing += dt * 0.85;
      this.anim = "none";
      this.jumpY = 0;
      this.pos.y = this.game.scenes.groundAt(this.pos.x, this.pos.z);
      this.rig.root.position.set(this.pos.x, this.pos.y, this.pos.z);
      this.rig.root.rotation.y = this.facing;
      this.animate(dt, true);
      return;
    }

    this.dashCd = Math.max(0, this.dashCd - dt);
    this.boostT = Math.max(0, this.boostT - dt);
    this.invuln = Math.max(0, this.invuln - dt);
    this.dashing = Math.max(0, this.dashing - dt);
    this.snowT = Math.max(0, this.snowT - dt);

    // ---- 状态异常 ----
    this.status.update(dt, (d) => this.takeDot(d));
    const imp = this.status.consumeImpulse();
    if (imp) {
      this.pos.addScaledVector(imp.dir, imp.force * dt * 6);
    }

    // 脱战回复（5 秒未受伤）：归元诀翻倍
    const outOfCombat = this.hurtT > 5;
    const regen = outOfCombat ? regenFactor() : 1;
    this.qi = Math.min(this.maxQi, this.qi + this.stats.qiregen * regen * dt);
    this.hurtT += dt;
    if (outOfCombat && this.hp < this.maxHp) {
      this.hp = Math.min(this.maxHp, this.hp + this.maxHp * 0.018 * regen * dt);
    }
    // 眩晕：禁止移动与出招（仍受重力/外力）
    const canAct = this.status.canAct;

    // 朝向：鼠标指向（施法/攻击时立即对齐）
    if (this.dashing <= 0) {
      const target = aimAngle;
      let diff = ((target - this.facing + Math.PI) % TAU + TAU) % TAU - Math.PI;
      const rate = this.anim !== "none" ? 18 : 13;
      this.facing += diff * Math.min(1, rate * dt);
    } else {
      this.facing = Math.atan2(this.dashDir.x, this.dashDir.z);
    }

    // 位移
    const speed = this.baseSpeed * (1 + this.stats.mspeed) * this.status.speedMul * (this.boostT > 0 ? 1.3 : 1);
    if (this.leap) {
      const L = this.leap;
      L.t += dt;
      const k = clamp(L.t / L.dur, 0, 1);
      this.pos.x = L.from.x + (L.to.x - L.from.x) * k;
      this.pos.z = L.from.z + (L.to.z - L.from.z) * k;
      this.jumpY = 4 * L.H * k * (1 - k);
      if (k >= 1) {
        this.jumpY = 0;
        this.leap = null;
      }
    } else if (this.dashing > 0) {
      this.pos.addScaledVector(this.dashDir, this.dashSpeed * dt);
      this.afterT -= dt;
      if (this.afterT <= 0) {
        this.afterT = 0.035;
        this.game.effects.afterimage(this.rootPos(), this.facing, 0x33414d, 0.4);
      }
    } else if (!canAct) {
      // 被控住时无法移动
    } else if (this.anim === "none" || this.anim === "shoot") {
      this.pos.addScaledVector(move, speed * dt);
    } else {
      this.pos.addScaledVector(move, speed * 0.32 * dt);
    }
    // 场景碰撞（空中跃击不参与，落地后一并解决）
    if (!this.leap) this.game.scenes.collision.resolve(this.pos, this.radius);

    // 边界
    const limit = this.game.scenes.playRadius;
    const r = Math.hypot(this.pos.x, this.pos.z);
    if (r > limit) {
      this.pos.x *= limit / r;
      this.pos.z *= limit / r;
    }
    this.pos.y = this.game.scenes.groundAt(this.pos.x, this.pos.z);
    this.rig.root.position.set(this.pos.x, this.pos.y + this.jumpY, this.pos.z);
    this.rig.root.rotation.y = this.facing;

    this.animate(dt, moving);
  }

  private rootPos() {
    return new THREE.Vector3(this.pos.x, this.pos.y, this.pos.z);
  }

  private animate(dt: number, moving: boolean) {
    const rig = this.rig;

    // 速度（世界坐标），供二级动画做滞后飘动
    const inv = dt > 0 ? 1 / dt : 0;
    if (this.preview) {
      this.velocity.set(Math.sin(this.facing), 0, Math.cos(this.facing)).multiplyScalar(6.4);
    } else {
      this.velocity.set(
        (this.pos.x - this.prevPos.x) * inv,
        0,
        (this.pos.z - this.prevPos.z) * inv
      );
      if (this.velocity.length() > 30) this.velocity.setLength(30);
    }
    this.prevPos.copy(this.pos);

    // 二级动画：呼吸 / 走跑 / 斗笠系带 / 马尾 / 下摆 / 玉佩（弹簧阻尼）
    rig.updateSecondary(dt, this.velocity, moving && this.anim === "none", this.facing);

    // 气场
    const auraMat = rig.aura.material as THREE.MeshBasicMaterial;
    auraMat.opacity = Math.max(0, auraMat.opacity - dt * 2.6);
    rig.aura.scale.setScalar(1 + (1 - auraMat.opacity) * 0.4);

    // 手臂基础姿态
    let armRx = -0.32, armRz = 0.16, armRy = 0, armLx = -0.24, armLz = -0.16, armLy = 0;
    let bodyYaw = 0;

    if (this.dashing > 0) {
      armRx = -0.9; armRz = 0.5; armLx = -0.7; armLz = -0.5;
      bodyYaw = 0.2;
    }

    if (this.anim !== "none" && this.animT > 0) {
      this.animT -= dt;
      const p = clamp(1 - this.animT / this.animDur, 0, 1);
      const e = p < 0.42 ? Math.pow(p / 0.42, 0.65) : 1 - Math.pow((p - 0.42) / 0.58, 2) * 0.55;
      switch (this.anim) {
        case "slash": {
          armRy = (0.9 - 2.1 * e) * this.animSide;
          armRx = -1.35 - Math.sin(p * Math.PI) * 0.25;
          armRz = 0.35;
          armLx = -0.9; armLz = -0.5;
          bodyYaw = (0.35 - e * 0.7) * this.animSide;
          this.lean = Math.sin(p * Math.PI) * 0.14;
          break;
        }
        case "thrust": {
          armRx = -1.75 + e * 1.1;
          armRz = 0.05;
          armRy = -0.1;
          armLx = -1.2 + e * 0.6;
          bodyYaw = -0.2 * e;
          this.lean = Math.sin(p * Math.PI) * 0.25;
          break;
        }
        case "slam": {
          armRx = -2.2 + e * 1.9;
          armRz = 0.1;
          armLx = -2.0 + e * 1.7;
          bodyYaw = 0;
          this.lean = Math.sin(p * Math.PI) * 0.2;
          break;
        }
        case "shoot": {
          const draw = this.drawing ? this.drawT : 0;
          armLx = -1.45; armLz = -0.22; armLx += 0.02;
          armRx = -1.25 - draw * 0.35;
          armRz = 0.35 + draw * 0.15;
          armRy = -0.25;
          bodyYaw = -0.18;
          break;
        }
        case "cast": {
          armRx = -1.7;
          armLx = -1.5;
          armRz = 0.4;
          bodyYaw = 0;
          break;
        }
      }
      if (this.animT <= 0) this.anim = "none";
    } else if (this.game.weaponId === "bow") {
      armLx = -1.2; armLz = -0.25;
      armRx = -0.9; armRz = 0.5;
    }

    rig.armR.rotation.y = damp(rig.armR.rotation.y, armRy, 26, dt);
    rig.armR.rotation.x = damp(rig.armR.rotation.x, armRx, 22, dt);
    rig.armR.rotation.z = damp(rig.armR.rotation.z, armRz, 20, dt);
    rig.armL.rotation.y = damp(rig.armL.rotation.y, armLy, 18, dt);
    rig.armL.rotation.x = damp(rig.armL.rotation.x, armLx, 18, dt);
    rig.armL.rotation.z = damp(rig.armL.rotation.z, armLz, 18, dt);
    rig.body.rotation.y = damp(rig.body.rotation.y, bodyYaw, 20, dt);
    rig.body.rotation.x = damp(rig.body.rotation.x, this.lean, 16, dt);
    this.lean = damp(this.lean, 0, 8, dt);

    // 弓弦蓄力（顶点 0=上梢 1=中点 2=下梢；+Z 为身体一侧）
    const w = this.weapon;
    if (w?.string) {
      const arr = w.string.array as Float32Array;
      const baseZ = arr[2];
      const pull = this.drawing ? this.drawT * 0.34 : 0;
      arr[5] = baseZ + pull;
      w.string.needsUpdate = true;
      if (w.nock) {
        w.nock.visible = this.drawing;
        w.nock.position.z = baseZ + pull;
      }
    }

    // 强化流光脉动
    if (w?.aura) w.aura.uniforms.uTime.value = this.game.time;
  }
}
