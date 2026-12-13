import { AFFIX_POOL, WEAPONS, type WeaponId } from "./palette";
import { addCopper, addExp, addMaterial, rpgStore, type CodexState } from "./rpg";

export type CodexKind = "weapons" | "kills" | "boss" | "encounters" | "affixes";

export interface CodexMilestone {
  id: string;
  name: string;
  desc: string;
  kind: CodexKind;
  need: number;
  reward: { copper: number; stones: number; exp: number; insight?: number };
}

/** 图鉴里程碑（一次性奖励） */
export const CODEX_MILESTONES: CodexMilestone[] = [
  {
    id: "m-weapon-4", name: "初识兵刃", desc: "体验 4 种兵器",
    kind: "weapons", need: 4, reward: { copper: 100, stones: 2, exp: 150 },
  },
  {
    id: "m-weapon-10", name: "十般兵器", desc: "体验全部 10 种兵器",
    kind: "weapons", need: 10, reward: { copper: 500, stones: 8, exp: 800, insight: 1 },
  },
  {
    id: "m-kill-30", name: "除暴安良", desc: "累计击败 30 名敌人",
    kind: "kills", need: 30, reward: { copper: 200, stones: 3, exp: 300 },
  },
  {
    id: "m-boss", name: "寨主授首", desc: "击败黑风寨主",
    kind: "boss", need: 1, reward: { copper: 400, stones: 10, exp: 600, insight: 1 },
  },
  {
    id: "m-enc3", name: "奇遇连连", desc: "触发 3 次江湖奇遇",
    kind: "encounters", need: 3, reward: { copper: 260, stones: 4, exp: 420 },
  },
  {
    id: "m-affix8", name: "词缀藏家", desc: "收集 8 种兵器词缀",
    kind: "affixes", need: 8, reward: { copper: 320, stones: 5, exp: 500, insight: 1 },
  },
];

export const KILL_LABEL: Record<string, string> = {
  bandit: "山贼",
  wolf: "恶狼",
  archer: "山贼弓手",
  elite: "叛逃刀客",
  brigand: "黑风匪",
  crossbow: "峡谷弩手",
  judge: "铁面判官",
  boss: "黑风寨主",
  dummy: "练功木桩",
};

const codexOf = (): CodexState => rpgStore.getState().codex;

function patch(fn: (c: CodexState) => CodexState) {
  const cur = codexOf();
  rpgStore.setState({ codex: fn(cur) });
}

/** 装备/拾取过某兵器 */
export function codexSeeWeapon(id: WeaponId) {
  const c = codexOf();
  if (c.weapons.includes(id)) return;
  patch((x) => ({ ...x, weapons: [...x.weapons, id] }));
}

/** 收集词缀 */
export function codexSeeAffixes(keys: string[]) {
  const c = codexOf();
  const fresh = keys.filter((k) => !c.affixes.includes(k));
  if (!fresh.length) return;
  patch((x) => ({ ...x, affixes: [...x.affixes, ...fresh] }));
}

/** 击败敌人 */
export function codexKill(kind: string) {
  if (kind === "dummy") return;
  patch((x) => ({
    ...x,
    kills: { ...x.kills, [kind]: (x.kills[kind] ?? 0) + 1 },
  }));
}

/** 触发奇遇 */
export function codexEncounter(id: string) {
  const c = codexOf();
  if (c.encounters.includes(id)) return;
  patch((x) => ({ ...x, encounters: [...x.encounters, id] }));
}

/** 里程碑当前进度 */
export function codexProgress(m: CodexMilestone): { cur: number; max: number } {
  const c = codexOf();
  if (m.kind === "weapons") return { cur: c.weapons.length, max: Math.min(m.need, Object.keys(WEAPONS).length) };
  if (m.kind === "kills") {
    const total = Object.values(c.kills).reduce((a, b) => a + b, 0);
    return { cur: Math.min(total, m.need), max: m.need };
  }
  if (m.kind === "boss") return { cur: Math.min(1, c.kills.boss ?? 0), max: 1 };
  if (m.kind === "encounters") return { cur: c.encounters.length, max: m.need };
  return { cur: Math.min(c.affixes.length, m.need), max: Math.min(m.need, AFFIX_POOL.length) };
}

export const codexClaimed = (id: string) => codexOf().claimed.includes(id);

export function canClaimCodex(m: CodexMilestone): boolean {
  const p = codexProgress(m);
  return !codexClaimed(m.id) && p.cur >= p.max;
}

/** 领取里程碑奖励 */
export function claimCodex(m: CodexMilestone): boolean {
  if (!canClaimCodex(m)) return false;
  addCopper(m.reward.copper);
  addMaterial(m.reward.stones);
  addExp(m.reward.exp);
  const s = rpgStore.getState();
  rpgStore.setState({
    insightPoints: s.insightPoints + (m.reward.insight ?? 0),
    codex: { ...s.codex, claimed: [...s.codex.claimed, m.id] },
  });
  return true;
}

/** 已收集词缀的中文名（图鉴展示用） */
export const affixName = (key: string) => AFFIX_POOL.find((a) => a.key === key)?.name ?? key;
