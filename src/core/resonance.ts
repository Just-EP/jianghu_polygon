import type { WeaponId } from "./palette";

/** 双兵共鸣 */
export type ResonanceId = "breaker" | "eagle" | "kite" | "misc";

export interface ResonanceDef {
  id: ResonanceId;
  name: string;
  desc: string;
  /** 换兵连携伤害加成 */
  chainMul: number;
  /** 连携额外流血层数 */
  chainBleed: number;
  /** 对韧性额外伤害倍率 */
  poiseMul: number;
  /** 常驻移速加成 */
  mspeed: number;
  /** 常驻暴击加成 */
  crit: number;
  /** 换兵窗口延长（秒） */
  windowBonus: number;
  /** 常驻真气回复 */
  qiRegen: number;
}

export const RESONANCE: Record<ResonanceId, ResonanceDef> = {
  breaker: {
    id: "breaker",
    name: "破阵追击",
    desc: "长枪破阵：连携追击额外附加流血，连携伤害 +15%",
    chainMul: 0.15,
    chainBleed: 1,
    poiseMul: 0,
    mspeed: 0,
    crit: 0,
    windowBonus: 0,
    qiRegen: 0,
  },
  eagle: {
    id: "eagle",
    name: "鹰击长空",
    desc: "飞爪牵制：对精英/首领削韧 +35%，重兵追击更易破防",
    chainMul: 0.05,
    chainBleed: 0,
    poiseMul: 0.35,
    mspeed: 0,
    crit: 0,
    windowBonus: 0,
    qiRegen: 0,
  },
  kite: {
    id: "kite",
    name: "游龙风筝",
    desc: "弓镖游走：移速 +8%、暴击 +5%，边退边打",
    chainMul: 0,
    chainBleed: 0,
    poiseMul: 0,
    mspeed: 0.08,
    crit: 0.05,
    windowBonus: 0,
    qiRegen: 0,
  },
  misc: {
    id: "misc",
    name: "江湖杂学",
    desc: "杂兵连携：换兵窗口 +0.12s，真气回复 +0.8/秒",
    chainMul: 0,
    chainBleed: 0,
    poiseMul: 0,
    mspeed: 0,
    crit: 0,
    windowBonus: 0.12,
    qiRegen: 0.8,
  },
};

/** 主手 + 副手的组合表（双向匹配） */
const SETS: { id: ResonanceId; a: WeaponId[]; b: WeaponId[] }[] = [
  { id: "breaker", a: ["spear"], b: ["katana", "odachi", "dagger"] },
  { id: "eagle", a: ["claw"], b: ["greatsword", "knuckles"] },
  { id: "kite", a: ["bow"], b: ["shuriken", "sword"] },
];

/** 任意组合都能拿到「江湖杂学」的底子，特定组合才升级 */
export function resonanceOf(main: WeaponId | null, off: WeaponId | null): ResonanceDef {
  if (!main) return RESONANCE.misc;
  if (off) {
    for (const s of SETS) {
      if ((s.a.includes(main) && s.b.includes(off)) || (s.b.includes(main) && s.a.includes(off))) {
        return RESONANCE[s.id];
      }
    }
  }
  return RESONANCE.misc;
}
