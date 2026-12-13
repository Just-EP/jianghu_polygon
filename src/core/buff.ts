import { rpgStore, type ActiveBuff } from "./rpg";

export interface BuffDef {
  id: string;
  name: string;
  desc: string;
  /** 持续秒数 */
  dur: number;
  price: number;
  atkMul?: number;
  crit?: number;
  defense?: number;
  mspeed?: number;
}

/** 回春堂丹药 */
export const BUFFS: BuffDef[] = [
  { id: "tiger", name: "猛虎丹", desc: "攻击 +15%", dur: 300, price: 160, atkMul: 0.15 },
  { id: "diamond", name: "金刚丹", desc: "外功防御 +10、移速 +5%", dur: 300, price: 160, defense: 10, mspeed: 0.05 },
  { id: "spirit", name: "灵犀丹", desc: "暴击 +10%", dur: 300, price: 180, crit: 0.1 },
];

export const buffDef = (id: string) => BUFFS.find((b) => b.id === id) ?? null;

export function activeBuff(id: string): ActiveBuff | undefined {
  return rpgStore.getState().activeBuffs.find((b) => b.id === id);
}

/** 服丹：同种刷新时长 */
export function addBuff(id: string) {
  const def = buffDef(id);
  if (!def) return;
  const s = rpgStore.getState();
  const rest = s.activeBuffs.filter((b) => b.id !== id);
  rpgStore.setState({ activeBuffs: [...rest, { id, t: def.dur }] });
}

/** 汇总所有丹药的属性加成 */
export function buffBonus() {
  const out = { atkMul: 0, crit: 0, defense: 0, mspeed: 0 };
  for (const b of rpgStore.getState().activeBuffs) {
    const def = buffDef(b.id);
    if (!def) continue;
    out.atkMul += def.atkMul ?? 0;
    out.crit += def.crit ?? 0;
    out.defense += def.defense ?? 0;
    out.mspeed += def.mspeed ?? 0;
  }
  return out;
}

/** 每帧倒计时，返回是否有变化（用于重算属性） */
export function tickBuffs(dt: number): boolean {
  const s = rpgStore.getState();
  if (!s.activeBuffs.length) return false;
  let changed = false;
  const next: ActiveBuff[] = [];
  for (const b of s.activeBuffs) {
    const t = b.t - dt;
    if (t <= 0) {
      changed = true;
      continue;
    }
    next.push({ ...b, t });
  }
  if (changed) rpgStore.setState({ activeBuffs: next });
  return changed;
}

/** 剩余时间文案 */
export const buffTime = (t: number) => {
  const m = Math.floor(t / 60);
  const sec = Math.floor(t % 60);
  return `${m}:${String(sec).padStart(2, "0")}`;
};
