/**
 * 武学心法（XinfaSystem）
 * 纯配置 + 纯函数：不依赖 rpgStore，避免与 rpg.ts 形成循环引用。
 */

export type XinfaId = "thunder" | "shan" | "blood" | "pojun" | "snow" | "guiyuan";

export interface XinfaDef {
  id: XinfaId;
  name: string;
  /** 一句话总述 */
  motto: string;
  /** 图标（24×24 SVG path） */
  path: string;
  /** 三级效果文案 */
  tiers: [string, string, string];
}

export const XINFA: XinfaDef[] = [
  {
    id: "thunder",
    name: "惊雷诀",
    motto: "趁其僵直，一击穿心",
    path: "M13 2L5 13h5l-1 9 8-11h-5z",
    tiers: [
      "攻击眩晕/浮空目标：暴击率 +15%",
      "攻击眩晕/浮空目标：暴击率 +25%",
      "攻击眩晕/浮空目标：暴击率 +35%",
    ],
  },
  {
    id: "shan",
    name: "撼山功",
    motto: "控则久，久则破",
    path: "M4 18l4-9 4 5 4-8 4 12z",
    tiers: ["控制时长 +20%", "控制时长 +35%", "控制时长 +50%"],
  },
  {
    id: "blood",
    name: "饮血经",
    motto: "血不白流，气不虚耗",
    path: "M12 3c3.6 4.6 6 7.4 6 10a6 6 0 01-12 0c0-2.6 2.4-5.4 6-10z",
    tiers: [
      "攻击流血目标回复 8% 伤害气血",
      "攻击流血目标回复 12% 伤害气血",
      "攻击流血目标回复 16% 伤害气血",
    ],
  },
  {
    id: "pojun",
    name: "破军势",
    motto: "再硬的甲，也有缝",
    path: "M12 2l8 4v7c0 5-3.4 8-8 9-4.6-1-8-4-8-9V6z",
    tiers: ["削韧效率 +25%", "削韧效率 +45%", "削韧效率 +65%"],
  },
  {
    id: "snow",
    name: "踏雪无痕",
    motto: "雪上不留痕，剑下不留人",
    path: "M4 17c4-1 5-4 5-7m0 0l-2 2m2-2l2 2M15 4l3 3m0 0l-1.6 3.4M18 7l-3.4-1.6",
    tiers: ["闪避后 2.5s 内下一击附带迟缓", "同上，并使该击伤害 +20%", "延长至 4s，伤害 +20%"],
  },
  {
    id: "guiyuan",
    name: "归元诀",
    motto: "气归丹田，生生不息",
    path: "M12 3a9 9 0 100 18 9 9 0 000-18zm0 4.5a4.5 4.5 0 110 9 4.5 4.5 0 010-9z",
    tiers: ["真气上限 +20，脱战回复翻倍", "真气上限 +40，脱战回复翻倍", "真气上限 +60，脱战回复翻倍"],
  },
];

export const XINFA_MAX = 3;
/** 每级消耗悟性点 */
export const XINFA_COST = 1;

export const XINFA_BY_ID: Record<string, XinfaDef> = Object.fromEntries(
  XINFA.map((x) => [x.id, x])
);

export interface XinfaSlice {
  unlockedXinfa?: Record<string, number>;
  insightPoints?: number;
}

export function xinfaLevel(s: XinfaSlice, id: XinfaId | string): number {
  return Math.max(0, Math.min(XINFA_MAX, s.unlockedXinfa?.[id] ?? 0));
}

/** 已投入的悟性点总数 */
export function spentInsight(s: XinfaSlice): number {
  let n = 0;
  for (const k of Object.keys(s.unlockedXinfa ?? {})) n += s.unlockedXinfa![k] ?? 0;
  return n;
}

const tier = (lv: number, values: [number, number, number]) => (lv <= 0 ? 0 : values[Math.min(2, lv - 1)]);

/** 惊雷诀：对眩晕/浮空目标的暴击率加成 */
export const thunderCrit = (s: XinfaSlice) => tier(xinfaLevel(s, "thunder"), [0.15, 0.25, 0.35]);
/** 惊雷诀：暴击伤害加成（1 级即 +30%） */
export const thunderCritDmg = (s: XinfaSlice) => (xinfaLevel(s, "thunder") > 0 ? 0.3 : 0);
/** 撼山功：控制时长倍率 */
export const statusDurMul = (s: XinfaSlice) => 1 + tier(xinfaLevel(s, "shan"), [0.2, 0.35, 0.5]);
/** 饮血经：攻击流血目标吸血比例 */
export const bleedLifesteal = (s: XinfaSlice) => tier(xinfaLevel(s, "blood"), [0.08, 0.12, 0.16]);
/** 饮血经：击败异常状态敌人的真气回复 */
export const bleedKillQi = (s: XinfaSlice) => (xinfaLevel(s, "blood") > 0 ? 15 : 0);
/** 破军势：削韧倍率 */
export const poiseDmgMul = (s: XinfaSlice) => 1 + tier(xinfaLevel(s, "pojun"), [0.25, 0.45, 0.65]);
/** 踏雪无痕：闪避后可用等级（0 = 未学） */
export const snowRank = (s: XinfaSlice) => xinfaLevel(s, "snow");
/** 踏雪无痕：触发窗口（秒） */
export const snowWindow = (s: XinfaSlice) => (snowRank(s) >= 3 ? 4 : 2.5);
/** 踏雪无痕：伤害加成 */
export const snowDmgMul = (s: XinfaSlice) => (snowRank(s) >= 2 ? 1.2 : 1);
/** 归元诀：真气上限加成 */
export const qiMaxBonus = (s: XinfaSlice) => tier(xinfaLevel(s, "guiyuan"), [20, 40, 60]);
/** 归元诀：脱战回复倍率 */
export const regenMul = (s: XinfaSlice) => (xinfaLevel(s, "guiyuan") > 0 ? 2 : 1);
