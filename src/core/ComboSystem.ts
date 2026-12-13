import * as THREE from "three";
import type { Game } from "./game";
import type { Enemy } from "./combat";
import { WEAPONS } from "./palette";
import { rand } from "./mathx";

/** 换兵窗口：切兵后这么久内出手才算「换兵式」 */
export const SWAP_WINDOW = 0.45;
/** 势（连携层数）上限 */
export const CHAIN_MAX = 3;
/** 多久不连携掉一层 */
const STACK_DECAY = 7;

export type ChainKind = "air" | "break" | "flow";

export interface ChainResult {
  /** 触发的派生类型 */
  kind: ChainKind;
  /** 本次攻击的伤害倍率 */
  mul: number;
  /** 起手动画时长倍率（<1 = 更快） */
  fast: number;
  /** 触发瞬间的势层数 */
  stacks: number;
  /** 是否真的触发了换兵式（窗口内出手） */
  chained: boolean;
}

/**
 * 双兵连携 / 切招派生
 *
 * - 切兵后 0.45s 内出手 → 换兵式
 * - 目标浮空 → 凌空追击；目标眩晕/破韧 → 破防追击；无状态 → 顺势切招
 * - 每次连携 +1 层「势」（上限 3），层数提升后续伤害，7s 不连携掉一层
 */
export class ComboSystem {
  /** 换兵窗口剩余时间 */
  window = 0;
  /** 当前势层数 */
  stacks = 0;
  /** 累计连携次数（存档用） */
  total = 0;
  /** 历史最高层数（存档用） */
  best = 0;
  /** 最近一次派生类型（HUD 提示） */
  lastKind: ChainKind | null = null;
  /** 共鸣带来的换兵窗口延长（江湖杂学） */
  windowBonus = 0;

  private stackT = 0;
  /** 一次出手只触发一次派生 */
  private lock = 0;

  /** 切兵：开窗 */
  onSwap(game: Game) {
    this.window = SWAP_WINDOW + this.windowBonus;
    game.ui.comboHud(1, this.stacks, this.lastKind);
  }

  /** 势带来的伤害加成 */
  get stackMul(): number {
    return 1 + this.stacks * 0.08;
  }

  update(dt: number, game: Game) {
    if (this.lock > 0) this.lock = Math.max(0, this.lock - dt);

    if (this.window > 0) {
      this.window = Math.max(0, this.window - dt);
      game.ui.comboHud(this.window / (SWAP_WINDOW + this.windowBonus), this.stacks, this.lastKind);
      if (this.window === 0) game.ui.comboHud(0, this.stacks, null);
    }

    if (this.stacks > 0) {
      this.stackT += dt;
      if (this.stackT >= STACK_DECAY) {
        this.stackT = 0;
        this.stacks--;
        if (this.stacks === 0) this.lastKind = null;
        game.ui.comboHud(this.window / (SWAP_WINDOW + this.windowBonus), this.stacks, this.lastKind);
      }
    }
  }

  /** 脱战 / 死亡：清空 */
  reset(game: Game) {
    this.stacks = 0;
    this.window = 0;
    this.lock = 0;
    this.stackT = 0;
    this.lastKind = null;
    game.ui.comboHud(0, 0, null);
  }

  /**
   * 出手（普攻或绝学）时调用。
   * 命中判定的派生一击在这里直接结算，随后技能本身照常走。
   */
  onAttack(game: Game, isSkill: boolean): ChainResult {
    const idle: ChainResult = { kind: "flow", mul: 1, fast: 1, stacks: this.stacks, chained: false };
    if (this.window <= 0 || this.lock > 0) return idle;

    this.window = 0;
    this.lock = 0.22;

    const p = game.player;
    const target = this.pickTarget(game);

    if (target && (target.status.airborne || target.status.stunned)) {
      const air = target.status.airborne;
      const dir = new THREE.Vector3(target.pos.x - p.pos.x, 0, target.pos.z - p.pos.z);
      if (dir.lengthSq() < 1e-4) dir.set(Math.sin(p.facing), 0, Math.cos(p.facing));
      dir.normalize();

      // 凌空：先跃向目标（留 1.1m 身位），再补一击
      if (air) {
        const d = Math.hypot(target.pos.x - p.pos.x, target.pos.z - p.pos.z);
        p.pos.addScaledVector(dir, Math.min(Math.max(0, d - 1.1), 2.2));
        p.facing = Math.atan2(dir.x, dir.z);
      }

      const rs = game.resonance;
      const mul = (air ? 1.35 : 1.3) * (isSkill ? 1.15 : 1) * (1 + rs.chainMul);
      game.enemies.damage(target, this.roll(game, mul) * this.stackMul, {
        crit: true,
        knock: air ? 2 : 9,
        knockDir: dir,
        color: air ? 0xffd166 : 0xff8a5a,
        shake: 0.24,
        hitstop: air ? 0.055 : 0.045,
        ...(air ? {} : { bleed: 1 + rs.chainBleed, armorBreak: 6 }),
      });

      // 凌空：延长 0.3s 浮空，落地更平顺
      if (air) {
        target.status.apply("KNOCKUP", { dur: 0.3, vy: 4.4 });
        target.vy = Math.max(target.vy, 4.4);
        target.y = Math.max(target.y, 0.08);
      }

      this.lastKind = air ? "air" : "break";
      game.showDamage(
        target.pos.clone().setY(1.9 + target.y),
        air ? "【凌空追击】" : "【破防追击】",
        "chain"
      );
      this.addStack(game);

      return {
        kind: this.lastKind,
        mul: isSkill ? 1.16 : 1.1,
        fast: 0.86,
        stacks: this.stacks,
        chained: true,
      };
    }

    // 无控制状态：顺势切招，起手更快 + 一道刀光弧线
    this.lastKind = "flow";
    game.effects.sweep(p.pos, p.facing, 3.6, 1.85, WEAPONS[game.weaponId].accent, 0.32);
    game.effects.ring(p.pos, 0.4, 1.5, WEAPONS[game.weaponId].accent, 0.28);
    game.showDamage(p.pos.clone().setY(1.85), "【顺势切招】", "chain");
    this.addStack(game);

    return { kind: "flow", mul: isSkill ? 1.1 : 1.06, fast: 0.78, stacks: this.stacks, chained: true };
  }

  private addStack(game: Game) {
    this.stacks = Math.min(CHAIN_MAX, this.stacks + 1);
    this.stackT = 0;
    this.total++;
    this.best = Math.max(this.best, this.stacks);
    game.ui.comboHud(this.window / (SWAP_WINDOW + this.windowBonus), this.stacks, this.lastKind);
  }

  /** 前方 5.4m、±78° 内最近的敌人 */
  private pickTarget(game: Game): Enemy | null {
    const p = game.player;
    const dx = Math.sin(p.facing), dz = Math.cos(p.facing);
    let best: Enemy | null = null;
    let bd = Infinity;
    for (const e of game.enemies.alive()) {
      const vx = e.pos.x - p.pos.x, vz = e.pos.z - p.pos.z;
      const d = Math.hypot(vx, vz);
      if (d > 5.4 + e.radius || d < 0.05) continue;
      if ((vx / d) * dx + (vz / d) * dz < 0.2) continue;
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    return best;
  }

  /** 与 skills.T 同口径的单击伤害 */
  private roll(game: Game, mul: number) {
    const st = game.player.stats;
    const base = WEAPONS[game.weaponId].dmg * game.weaponAtkMul;
    return (base * mul * (1 + st.atkMul) + st.flatAtk * mul) * rand(0.94, 1.06);
  }
}
