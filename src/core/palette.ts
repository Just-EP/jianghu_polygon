import * as THREE from "three";

/* ---------- 中国传统色 ---------- */
export const C = {
  bamboo: 0x789262,
  bambooDark: 0x4f6544,
  bambooLight: 0x9db385,
  dai: 0x4a6b82,
  daiDark: 0x30485c,
  paper: 0xf2ecde,
  paperDim: 0xded4c0,
  cinnabar: 0xc04851,
  cinnabarDeep: 0x8f2f37,
  iron: 0x2b2b2b,
  ironLight: 0x4a4a4a,
  gold: 0xd8a657,
  goldBright: 0xf5d489,
  maple: 0xb34a3a,
  mapleLight: 0xcf6b4e,
  stone: 0x9a9a90,
  stoneDark: 0x6d6d64,
  mist: 0xd8e0dc,
  skin: 0xd9b28f,
  bone: 0xe8e2d2,
  purple: 0x7b4fae,
};

export type Rarity = 0 | 1 | 2 | 3 | 4;

export const RARITY: {
  name: string;
  color: number;
  css: string;
  scale: number;
  weight: number;
}[] = [
  { name: "凡品", color: 0xb9b4a8, css: "#6f6a5f", scale: 1.0, weight: 46 },
  { name: "良品", color: 0x7fb37a, css: "#4f7f4a", scale: 1.18, weight: 28 },
  { name: "上品", color: 0x6f9ed0, css: "#3d6d9e", scale: 1.4, weight: 16 },
  { name: "极品", color: 0xa97cd6, css: "#7b4fae", scale: 1.7, weight: 8 },
  { name: "绝世神兵", color: 0xff9a3c, css: "#c26a1f", scale: 2.25, weight: 2 },
];

export type WeaponId =
  | "greatsword"
  | "sword"
  | "odachi"
  | "katana"
  | "spear"
  | "bow"
  | "claw"
  | "shuriken"
  | "knuckles"
  | "dagger";

export interface WeaponDef {
  id: WeaponId;
  name: string;
  kind: string;
  /** 基础伤害（单次） */
  dmg: number;
  /** 普攻间隔（秒） */
  interval: number;
  /** 普攻射程 */
  range: number;
  /** 普攻张角（度，360 表示全周） */
  arc: number;
  /** 兵器自带暴击率加成（快兵器 → 高暴击；重兵器 → 低暴击高单伤） */
  crit: number;
  /** 绝学冷却 */
  cd: number;
  /** 真气消耗 */
  qi: number;
  /** 兵器主色 */
  color: number;
  /** 主色高光 */
  accent: number;
  desc: string;
  basicName: string;
  ultName: string;
  ultDesc: string;
}

/**
 * 平衡基调：
 * · 慢 + 短 → 单次伤害最高（重剑 46 / 长刀 42），暴击率低
 * · 快 + 短 → 单次伤害低但暴击率极高（指虎 28% / 匕首 26% / 短刀 22%）
 * · 远 → 伤害明显低于近战（长枪 25 / 弓 22 / 飞镖 9），换取安全输出距离
 * 基础暴击率 8%，暴击伤害 1.55x
 */
export const WEAPONS: Record<WeaponId, WeaponDef> = {
  greatsword: {
    id: "greatsword", name: "玄铁重剑", kind: "双手剑", dmg: 46, interval: 0.86, range: 3.5, arc: 150,
    crit: 0.04, cd: 9, qi: 30, color: 0x8f949c, accent: 0xb9c0c8,
    desc: "重剑无锋，大巧不工", basicName: "重剑横扫", ultName: "泰山压顶",
    ultDesc: "腾空跃向指定处，落地震荡 3.5 米并震飞敌人",
  },
  sword: {
    id: "sword", name: "君子长剑", kind: "单手剑", dmg: 24, interval: 0.47, range: 2.9, arc: 110,
    crit: 0.1, cd: 6, qi: 26, color: 0xc9ced8, accent: 0xf0f4fa,
    desc: "君子藏器，剑气纵横", basicName: "连环三式", ultName: "万剑归宗",
    ultDesc: "发出一道弯月剑气，穿透路径上所有敌人",
  },
  odachi: {
    id: "odachi", name: "斩马长刀", kind: "双手刀", dmg: 42, interval: 0.78, range: 3.9, arc: 160,
    crit: 0.04, cd: 8, qi: 30, color: 0xd8d2c4, accent: 0xff8f6a,
    desc: "拔刀即分生死", basicName: "长刀劈斩", ultName: "居合·瞬步",
    ultDesc: "收刀瞬移 6 米，胶囊轨迹内全体延迟爆发",
  },
  katana: {
    id: "katana", name: "绣春短刀", kind: "单手刀", dmg: 17, interval: 0.3, range: 2.6, arc: 100,
    crit: 0.22, cd: 5.5, qi: 24, color: 0xdfe3e8, accent: 0xffd28a,
    desc: "疾风快刀，血不归鞘", basicName: "疾风快刀", ultName: "燕返·幻影",
    ultDesc: "连闪五个敌人身后斩击，叠满流血",
  },
  spear: {
    id: "spear", name: "霸王红缨枪", kind: "长枪", dmg: 25, interval: 0.6, range: 4.2, arc: 26,
    crit: 0.06, cd: 7, qi: 28, color: 0x9b6b4a, accent: 0xd94b4b,
    desc: "一寸长，一寸强", basicName: "中平枪法", ultName: "梨花暴雨",
    ultDesc: "旋枪扫开周身敌人，再掷枪贯穿一线",
  },
  bow: {
    id: "bow", name: "穿云猎弓", kind: "长弓", dmg: 22, interval: 0.55, range: 16, arc: 4,
    crit: 0.08, cd: 7, qi: 30, color: 0x8c6a45, accent: 0x7fd6c0,
    desc: "拉满即穿云", basicName: "蓄力箭", ultName: "漫天箭雨",
    ultDesc: "指定区域降下三波箭雨，满蓄力附带穿透",
  },
  claw: {
    id: "claw", name: "锁链血滴子", kind: "飞爪", dmg: 22, interval: 0.5, range: 3.8, arc: 360,
    crit: 0.1, cd: 7.5, qi: 26, color: 0x6f6f78, accent: 0xc04851,
    desc: "探囊取物，锁魂夺命", basicName: "甩爪横扫", ultName: "探囊取物",
    ultDesc: "飞爪射出 9 米：拉近小敌，或飞索突进强敌",
  },
  shuriken: {
    id: "shuriken", name: "暴雨梨花针", kind: "飞镖", dmg: 9, interval: 0.2, range: 14, arc: 8,
    crit: 0.14, cd: 6, qi: 22, color: 0xbfc6cc, accent: 0x9fe8ff,
    desc: "一镖未落，一镖又至", basicName: "连珠镖", ultName: "天女散花",
    ultDesc: "飞镖命中后弹射追击，最多连续弹射四次",
  },
  knuckles: {
    id: "knuckles", name: "裂石拳套", kind: "指虎", dmg: 14, interval: 0.24, range: 1.8, arc: 90,
    crit: 0.28, cd: 6, qi: 24, color: 0x7a6a5a, accent: 0xe0b060,
    desc: "崩山裂石，隔山打牛", basicName: "寸拳连打", ultName: "崩山劲",
    ultDesc: "短距冲锋 3.5 米，内劲穿透目标身后扇形",
  },
  dagger: {
    id: "dagger", name: "鱼肠双刺", kind: "匕首", dmg: 13, interval: 0.22, range: 2.0, arc: 80,
    crit: 0.26, cd: 8, qi: 26, color: 0xa8b8c0, accent: 0xffd166,
    desc: "图穷匕见，一击封喉", basicName: "双刺疾斩", ultName: "鬼魅身法",
    ultDesc: "化墨隐遁三秒，下一击瞬身背刺必暴",
  },
};

export const AFFIX_POOL: { key: string; name: string; fmt: (v: number) => string; roll: () => number; apply: string }[] = [
  { key: "atk", name: "锋锐", fmt: (v) => `伤害 +${Math.round(v * 100)}%`, roll: () => 0.06 + Math.random() * 0.16, apply: "atk" },
  { key: "crit", name: "破甲", fmt: (v) => `暴击率 +${(v * 100).toFixed(0)}%`, roll: () => 0.05 + Math.random() * 0.12, apply: "crit" },
  { key: "critdmg", name: "摧坚", fmt: (v) => `暴击伤害 +${Math.round(v * 100)}%`, roll: () => 0.15 + Math.random() * 0.5, apply: "critdmg" },
  { key: "qi", name: "真气回复", fmt: (v) => `真气回复 +${v.toFixed(1)}/秒`, roll: () => 0.8 + Math.random() * 2.4, apply: "qiregen" },
  { key: "lifesteal", name: "饮血", fmt: (v) => `吸血 +${(v * 100).toFixed(1)}%`, roll: () => 0.01 + Math.random() * 0.04, apply: "lifesteal" },
  { key: "speed", name: "轻身", fmt: (v) => `移速 +${Math.round(v * 100)}%`, roll: () => 0.03 + Math.random() * 0.1, apply: "mspeed" },
  { key: "haste", name: "疾风", fmt: (v) => `攻速 +${Math.round(v * 100)}%`, roll: () => 0.05 + Math.random() * 0.14, apply: "haste" },
  { key: "area", name: "山崩", fmt: (v) => `攻击范围 +${Math.round(v * 100)}%`, roll: () => 0.05 + Math.random() * 0.15, apply: "area" },
  { key: "range", name: "长驱", fmt: (v) => `射程 +${Math.round(v * 100)}%`, roll: () => 0.04 + Math.random() * 0.12, apply: "range" },
  // ---- 战斗向词缀（配合控制状态与削韧） ----
  { key: "chase", name: "追击", fmt: (v) => `对眩晕/击飞目标伤害 +${Math.round(v * 100)}%`, roll: () => 0.15 + Math.random() * 0.15, apply: "chase" },
  { key: "bleedEdge", name: "流血锋芒", fmt: (v) => `流血伤害 +${Math.round(v * 100)}%`, roll: () => 0.2 + Math.random() * 0.3, apply: "bleed" },
  { key: "bloodthirst", name: "嗜血夺魄", fmt: (v) => `命中回气 +${v.toFixed(1)}`, roll: () => 0.5 + Math.random() * 1.2, apply: "hitQi" },
  { key: "breaker", name: "破阵重击", fmt: (v) => `削韧 +${Math.round(v * 100)}%（对精英/首领）`, roll: () => 0.2 + Math.random() * 0.28, apply: "poise" },
];

/** 特殊词缀：会实质改变武学行为 */
export const UNIQUE_AFFIX: Record<string, { name: string; fmt: (v: number) => string }> = {
  shurikenBounce: { name: "飞镖散射", fmt: (v) => `连珠镖额外 ${v} 枚` },
  iaiRange: { name: "居合拔刀", fmt: (v) => `瞬步距离 +${Math.round(v * 100)}%` },
  backstab: { name: "背刺", fmt: (v) => `背刺伤害 +${Math.round(v * 100)}%` },
};
