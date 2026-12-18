import type { Game } from "../core/game";
import { CAMERA_PRESETS, type CameraPreset } from "../core/camera";
import {
  addMaterial, canUpgrade, claimQuest, currentQuest, expToNext, fmtTime, learnXinfa, maxHpOf, maxQiOf,
  readMirror, rpgStore, sceneName, spendPoint, upgradeCost, upgradeWeapon, type SceneId,
} from "../core/rpg";
import { XINFA, XINFA_MAX, xinfaLevel } from "../core/xinfa";
import { api } from "../core/api";
import { WEAPONS, type WeaponId } from "../core/palette";
import {
  BOUNTIES, MAX_ACTIVE_BOUNTIES, acceptBounty, bountyEvent, canClaim, claimBounty, claimableCount,
  isAccepted, isClaimed, progressOf,
} from "../core/bounty";
import {
  CODEX_MILESTONES, KILL_LABEL, affixName, canClaimCodex, claimCodex, codexClaimed, codexProgress,
} from "../core/codex";
import { BUFFS, activeBuff, addBuff, buffTime } from "../core/buff";
import { spentInsight } from "../core/xinfa";
import { PALETTES, type PaletteKey } from "../core/WuxiaCharacterBuilder";
import { gameStore, itemCrit, itemDps, rerollAffixes, rerollCost, type WeaponItem } from "../core/items";

const $ = (id: string) => document.getElementById(id)!;

export interface DlgOption {
  label: string;
  onClick?: () => void;
  primary?: boolean;
}

export class RPCPanels {
  game: Game;
  private fadeEl: HTMLElement;
  private dlgEl: HTMLElement;
  private attrEl: HTMLElement;
  private forgeEl: HTMLElement;
  private menuEl: HTMLElement;
  private xinfaEl: HTMLElement;
  private bountyEl: HTMLElement;
  private codexEl: HTMLElement;
  private shopEl: HTMLElement;
  private travelEl: HTMLElement;
  private mapEl: HTMLElement;
  private shopKind: "peddler" | "doctor" = "peddler";
  private questBox: HTMLElement;
  private sceneName: HTMLElement;
  private lvBadge: HTMLElement;
  private expFill: HTMLElement;
  private expText: HTMLElement;
  private copperText: HTMLElement;
  private stoneText: HTMLElement;
  private qNow: HTMLElement;
  private qNeed: HTMLElement;
  private qTitle: HTMLElement;
  private qDesc: HTMLElement;
  private lastHud = "";
  /** 锻造台页签：强化 / 词缀重铸 */
  private forgeTab: "upgrade" | "reroll" = "upgrade";

  constructor(game: Game) {
    this.game = game;
    this.fadeEl = $("fade");
    this.dlgEl = $("dialogue");
    this.attrEl = $("attr-panel");
    this.forgeEl = $("forge-panel");
    this.menuEl = $("menu");
    this.xinfaEl = $("xinfa-panel");
    this.bountyEl = $("bounty-panel");
    this.codexEl = $("codex-panel");
    this.shopEl = $("shop-panel");
    this.travelEl = $("travel-panel");
    this.mapEl = $("map-panel");
    this.questBox = $("quest-box");
    this.sceneName = $("scene-name");
    this.lvBadge = $("lv-badge");
    this.expFill = $("exp-fill");
    this.expText = $("exp-text");
    this.copperText = $("copper-text");
    this.stoneText = $("stone-text");
    this.qNow = $("q-now");
    this.qNeed = $("q-need");
    this.qTitle = document.querySelector("#quest-box .q-title")!;
    this.qDesc = document.querySelector("#quest-box .q-desc")!;

    rpgStore.subscribe(() => this.syncHud());
    gameStore.subscribe(() => {
      if (!this.forgeEl.classList.contains("hidden")) this.renderForge();
    });
    this.syncHud();
  }

  /* ---------------- HUD ---------------- */
  syncHud() {
    const s = rpgStore.getState();
    const q = currentQuest();
    const key = `${s.level}|${s.exp}|${s.copper}|${s.stones}|${s.questIndex}|${s.questProgress}|${s.scene}|${q?.id}`;
    if (key === this.lastHud) return;
    this.lastHud = key;

    this.lvBadge.textContent = `LV.${s.level}`;
    const need = expToNext(s.level);
    this.expFill.style.transform = `scaleX(${Math.min(1, s.exp / need)})`;
    this.expText.textContent = `${Math.floor(s.exp)} / ${need}`;
    this.copperText.textContent = `${s.copper}`;
    this.stoneText.textContent = `${s.stones}`;
    this.sceneName.textContent = sceneName(s.scene);

    if (q) {
      this.qTitle.textContent = `【${q.name}】`;
      this.qDesc.textContent = q.desc;
      this.qNow.textContent = `${Math.min(s.questProgress, q.need)}`;
      this.qNeed.textContent = `${q.need}`;
      this.questBox.classList.toggle("done", s.questProgress >= q.need);
      if (s.questProgress >= q.need) this.qDesc.textContent = "已达成 · 回村向村长复命";
    } else {
      this.qTitle.textContent = "【江湖事了】";
      this.qDesc.textContent = "暂无新的委托";
      this.qNow.textContent = "—";
      this.qNeed.textContent = "—";
      this.questBox.classList.remove("done");
    }
    if (this.menuEl && !this.menuEl.classList.contains("hidden")) this.renderMenu();
  }

  /* ---------------- 淡入淡出 ---------------- */
  async fadeOut() {
    this.fadeEl.classList.add("show");
    await new Promise((r) => setTimeout(r, 420));
  }
  async fadeIn() {
    this.fadeEl.classList.remove("show");
    await new Promise((r) => setTimeout(r, 100));
  }

  /* ---------------- 通用开关 ---------------- */
  get anyOpen() {
    return [this.dlgEl, this.attrEl, this.forgeEl, this.menuEl, this.xinfaEl, this.bountyEl, this.codexEl, this.shopEl, this.travelEl, this.mapEl, $("inventory")]
      .some((el) => el && !el.classList.contains("hidden"));
  }

  isXinfaOpen() {
    return !this.xinfaEl.classList.contains("hidden");
  }

  open(el: HTMLElement) {
    el.classList.remove("hidden");
    this.game.paused = true;
  }

  close(el: HTMLElement) {
    el.classList.add("hidden");
    if (!this.anyOpen && !this.game.player.dead) {
      this.game.paused = false;
      this.game.clock.getDelta();
    }
  }

  closeAll() {
    for (const el of [this.dlgEl, this.attrEl, this.forgeEl, this.menuEl, this.xinfaEl, this.bountyEl, this.codexEl, this.shopEl, this.travelEl, this.mapEl, $("inventory")]) {
      el.classList.add("hidden");
    }
    if (!this.game.player.dead) {
      this.game.paused = false;
      this.game.clock.getDelta();
    }
  }

  /* ---------------- 对话 ---------------- */
  dialogue(name: string, text: string, options: DlgOption[]) {
    this.dlgEl.innerHTML = `
      <div class="dlg-name">${name}</div>
      <div class="dlg-text">${text}</div>
      <div class="dlg-actions"></div>`;
    const actions = this.dlgEl.querySelector(".dlg-actions") as HTMLElement;
    options.forEach((opt) => {
      const b = document.createElement("button");
      b.className = "ink-btn" + (opt.primary ? "" : " ghost");
      b.style.padding = "7px 20px";
      b.style.fontSize = "14px";
      b.style.letterSpacing = "3px";
      b.textContent = opt.label;
      b.addEventListener("click", () => {
        this.close(this.dlgEl);
        opt.onClick?.();
      });
      actions.appendChild(b);
    });
    this.open(this.dlgEl);
  }

  /* ---------------- 属性面板 ---------------- */
  openAttr() {
    this.renderAttr();
    this.open(this.attrEl);
  }

  renderAttr() {
    const s = rpgStore.getState();
    const need = expToNext(s.level);
    const row = (key: "str" | "vit" | "end" | "agi", name: string, eff: string) => `
      <div class="attr-row">
        <div class="name">${name}</div>
        <div class="eff">${eff}</div>
        <div style="display:flex;align-items:center;gap:8px">
          <span class="val">${s[key]}</span>
          <button class="attr-plus" data-attr="${key}" ${s.attrPoints <= 0 ? "disabled" : ""}>+</button>
        </div>
      </div>`;

    this.attrEl.innerHTML = `
      <h2>侠 客 属 性 <small>C 关闭</small></h2>
      <div class="attr-head">
        <div class="attr-lv">LV.${s.level}<small>经验 ${Math.floor(s.exp)} / ${need}</small></div>
        <div class="attr-free">属性点 <b>${s.attrPoints}</b>　悟性 <b>${s.insightPoints}</b></div>
      </div>
      <div class="attr-list">
        ${row("str", "力量", `外功伤害 +${s.str * 3}（每点 +3 攻击）`)}
        ${row("vit", "体魄", `气血 ${maxHpOf(s)}（每点 +25）· 防御 ${s.vit}`)}
        ${row("end", "耐力", `真气 ${maxQiOf(s)}（每点 +10）· 回复 +${(s.end * 0.08).toFixed(1)}/s`)}
        ${row("agi", "敏捷", `暴击 +${(s.agi * 0.8).toFixed(1)}% · 移速 +${(s.agi * 0.25).toFixed(1)}%`)}
      </div>
      <div class="derived">
        <div>外功攻击<b>${this.game.player.stats.flatAtk + 24}</b></div>
        <div>暴击率<b>${(this.game.player.stats.crit * 100).toFixed(1)}%</b></div>
        <div>外功防御<b>${this.game.player.stats.defense}</b></div>
        <div>气血上限<b>${this.game.player.maxHp}</b></div>
        <div>真气上限<b>${this.game.player.maxQi}</b></div>
        <div>移动速度<b>${(this.game.player.baseSpeed * (1 + this.game.player.stats.mspeed)).toFixed(1)}</b></div>
      </div>
      <div class="hintline">击败荒郊敌人与完成任务可获得经验</div>`;

    this.attrEl.querySelectorAll<HTMLButtonElement>("[data-attr]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const key = btn.dataset.attr as "str" | "vit" | "end" | "agi";
        if (!spendPoint(key)) return;
        this.game.syncPlayerStats(true);
        this.game.audio.pickup(1);
        this.renderAttr();
        this.game.autosave();
      });
    });
  }

  /* ---------------- 锻造 ---------------- */
  openForge() {
    this.renderForge();
    this.open(this.forgeEl);
  }

  renderForge() {
    const st = gameStore.getState();
    const s = rpgStore.getState();
    const items = [st.slots[0], st.slots[1]].filter(Boolean) as WeaponItem[];
    const rows = items.map((item) => {
      const def = WEAPONS[item.weaponId];
      const plus = item.plus ?? 0;
      const cost = upgradeCost(plus);
      const ok = canUpgrade(item, s.stones, s.copper);
      const atk = Math.round(def.dmg * (1 + plus * 0.15));
      const afx = item.affixes.map((a) => `「${a.name}」${a.text}`).join("　") || "无词缀";
      return `<div class="forge-wpn" data-uid="${item.uid}">
        <div style="flex:1">
          <div class="nm">${item.name} <span class="plus">+${plus}</span></div>
          <div style="font-size:11px;color:#6a6459;margin-top:2px">
            基础攻击 ${atk} · 暴击 ${Math.round(itemCrit(item) * 100)}% · DPS ${Math.round(itemDps(item))}
          </div>
          <div style="font-size:11px;color:#7a5a3c;margin-top:1px">${afx}</div>
        </div>
        <div class="cost">${plus >= 9 ? "已至极限" : `玄铁 ×${cost.stones}　铜钱 ×${cost.copper}`}</div>
        <button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" data-forge="${item.uid}" ${ok ? "" : "disabled"}>
          ${plus >= 9 ? "满" : "强化"}
        </button>
      </div>`;
    }).join("");

    // 当前主兵的词缀重铸
    const activeItem = st.slots[st.active];
    let rerollBlock = `<div class="inv-empty">尚未装备主兵</div>`;
    if (activeItem) {
      const c = rerollCost(activeItem);
      const ok = s.stones >= c.stones && s.copper >= c.copper;
      const afx = activeItem.affixes.map((a) => `「${a.name}」${a.text}`).join("<br>") || "<span style='opacity:.5'>无词缀</span>";
      rerollBlock = `<div class="forge-wpn">
        <div style="flex:1">
          <div class="nm">${activeItem.name} <span class="plus">+${activeItem.plus ?? 0}</span></div>
          <div style="font-size:11px;color:#7a5a3c;margin-top:3px;line-height:1.7">${afx}</div>
          <div style="font-size:11px;color:#6a6459;margin-top:3px">重铸只刷新词缀，强化等级保留</div>
        </div>
        <div class="cost">玄铁 ×${c.stones}　铜钱 ×${c.copper}</div>
        <button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" data-reroll="${activeItem.uid}" ${ok ? "" : "disabled"}>重铸</button>
      </div>`;
    }

    const tab = this.forgeTab;
    this.forgeEl.innerHTML = `
      <h2>神 兵 锻 造 <small>Esc 关闭</small></h2>
      <div class="mat-row">
        <span>玄铁强化石 <b>${s.stones}</b></span>
        <span>铜钱 <b>${s.copper}</b></span>
        <span style="margin-left:auto;opacity:.7">强化 +15% 基础攻击 · +3 / +6 起附剑气</span>
      </div>
      <div style="display:flex;gap:8px;margin:0 0 12px">
        <button class="ink-btn tiny ${tab === "upgrade" ? "on" : ""}" data-ftab="upgrade" style="letter-spacing:2px">神兵强化</button>
        <button class="ink-btn tiny ${tab === "reroll" ? "on" : ""}" data-ftab="reroll" style="letter-spacing:2px">词缀重铸</button>
      </div>
      ${tab === "upgrade" ? rows : rerollBlock}
      ${tab === "upgrade" ? "" : `<div class="hintline">词缀重铸随机生成 1~2 条（史诗以上 2 条），失败不消耗</div>`}
      <div class="hintline">强化与重铸均自动记录「江湖录」</div>`;

    this.forgeEl.querySelectorAll<HTMLButtonElement>("[data-ftab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.forgeTab = btn.dataset.ftab === "reroll" ? "reroll" : "upgrade";
        this.renderForge();
      });
    });

    this.forgeEl.querySelectorAll<HTMLButtonElement>("[data-forge]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uid = Number(btn.dataset.forge);
        const item = [st.slots[0], st.slots[1]].find((i) => i?.uid === uid);
        if (!item) return;
        if (!upgradeWeapon(item)) {
          this.game.toast("材料不足");
          return;
        }
        this.game.player.refreshStats();
        if (this.game.player.activeSlot === (st.slots[0]?.uid === uid ? 0 : 1)) {
          this.game.player.equip(this.game.player.activeSlot, true, true);
        }
        this.game.audio.metal();
        this.game.effects.spark(this.game.player.pos.clone().setY(1.1), 18, 0xffd166, 6, 0.9);
        this.game.toast(`${item.name} 强化至 +${item.plus}`);
        bountyEvent("forge");
        this.renderForge();
        this.game.autosave();
      });
    });

    this.forgeEl.querySelectorAll<HTMLButtonElement>("[data-reroll]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const cur = gameStore.getState();
        const item = cur.slots[cur.active];
        if (!item || item.uid !== Number(btn.dataset.reroll)) return;
        const c = rerollCost(item);
        const now = rpgStore.getState();
        if (now.stones < c.stones || now.copper < c.copper) {
          this.game.toast("材料不足");
          return;
        }
        rpgStore.setState({ stones: now.stones - c.stones, copper: now.copper - c.copper });
        const got = rerollAffixes(item);
        this.game.player.refreshStats();
        this.game.player.equip(this.game.player.activeSlot, true, true);
        this.game.audio.metal();
        this.game.effects.spark(this.game.player.pos.clone().setY(1.1), 20, 0xb06a3c, 6, 0.9);
        this.game.toast(got.length ? `词缀已重铸 · ${got.map((a) => a.name).join(" / ")}` : "这件兵器不接受词缀");
        this.renderForge();
        this.game.autosave();
      });
    });
  }

  /* ---------------- 武学心法 ---------------- */
  openXinfa() {
    this.renderXinfa();
    this.open(this.xinfaEl);
  }

  renderXinfa() {
    const s = rpgStore.getState();
    const rows = XINFA.map((x) => {
      const lv = xinfaLevel(s, x.id);
      const maxed = lv >= XINFA_MAX;
      const can = !maxed && s.insightPoints > 0;
      const cur = lv > 0 ? `<span class="cur">当前：${x.tiers[lv - 1]}</span>` : `<span class="next">未修习</span>`;
      const next = maxed ? "" : `<br><span class="next">下一级：${x.tiers[lv]}</span>`;
      return `<div class="xinfa-row ${maxed ? "maxed" : ""} ${can ? "can" : ""}">
        <div class="ic"><svg viewBox="0 0 24 24">${x.path.startsWith("M") || x.path.startsWith("m") || x.path.startsWith("c") || x.path.startsWith("a") ? `<path d="${x.path}" fill="none" stroke="currentColor" stroke-width="1.6"/>` : x.path}</svg></div>
        <div>
          <div class="nm">《${x.name}》</div>
          <div class="motto">${x.motto}</div>
          <div class="eff">${cur}${next}</div>
          <div class="xinfa-pips">${[0, 1, 2].map((i) => `<i class="${i < lv ? "on" : ""}"></i>`).join("")}</div>
        </div>
        <div class="side">
          <span class="lv">${lv} / ${XINFA_MAX}</span>
          <button data-x="${x.id}" ${maxed || s.insightPoints <= 0 ? "disabled" : ""}>${maxed ? "已圆满" : "领悟"}</button>
        </div>
      </div>`;
    }).join("");

    this.xinfaEl.innerHTML = `
      <h2>武 学 心 法 <small>K 关闭</small></h2>
      <div class="xinfa-head">
        <div class="ip">剩余悟性 <b>${s.insightPoints}</b> · 每级消耗 1 点</div>
        <div class="ip" style="opacity:.7">升级 +1 悟性 · 剑碑奇遇亦可参悟</div>
      </div>
      <div class="xinfa-list">${rows}</div>
      <div class="hintline">心法为被动，点亮后立即生效</div>`;

    this.xinfaEl.querySelectorAll<HTMLButtonElement>("[data-x]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.x!;
        if (!learnXinfa(id)) {
          this.game.toast("悟性不足");
          return;
        }
        // 归元诀影响真气上限，重新计算
        this.game.player.refreshStats();
        this.game.audio.pickup(3);
        this.game.effects.ring(this.game.player.pos, 0.4, 2.4, 0xffd166, 0.6);
        this.game.toast(`心法精进 · ${XINFA.find((x) => x.id === id)?.name} ${xinfaLevel(rpgStore.getState(), id)} 级`);
        this.renderXinfa();
        this.game.autosave();
      });
    });
  }

  /* ---------------- 系统菜单 ---------------- */
  isMenuOpen() {
    return !this.menuEl.classList.contains("hidden");
  }

  openMenu() {
    this.renderMenu();
    this.open(this.menuEl);
  }

  renderMenu() {
    const s = rpgStore.getState();
    const who = this.game.accountEmail ?? "未登录";
    const auto = readMirror(this.game.accountEmail, "auto");
    this.menuEl.innerHTML = `
      <h2>系 统 <small>Esc 关闭</small></h2>
      <div class="summary">
        LV.${s.level} · ${sceneName(s.scene)}　名籍：<span class="account"></span><br>
        手动存档：${s.savedAt ? fmtTime(s.savedAt) : "尚未保存"}
        ${auto ? `<br><button class="menu-link" data-act="recover">恢复本机自动档 · ${sceneName(auto.scene)} · ${fmtTime(auto.time).slice(5)}</button>` : ""}
      </div>
      <div class="menu-section">
        <div class="row">镜头视角
          <button class="menu-link" data-act="home">恢复默认视角 <kbd>Home</kbd></button>
        </div>
        <div class="menu-grid cameras">
          ${(Object.keys(CAMERA_PRESETS) as CameraPreset[]).map(k =>
            `<button class="ink-btn" data-camera="${k}" aria-pressed="${this.game.orbit.preset === k}">${CAMERA_PRESETS[k]}</button>`
          ).join("")}
        </div>
        <div class="camera-help">中键或 Alt / Option + 左键拖动旋转 · 滚轮缩放</div>
      </div>
      <div class="menu-section row display">
        <label>阴影质量 <select name="shadow"><option value="2048">高</option><option value="1024">低</option></select></label>
        <label>震屏强度 <select name="shake"><option value="1">100%</option><option value="0.5">50%</option><option value="0">关闭</option></select></label>
      </div>
      <div class="menu-section">
        <div class="row">角色配色
          <button class="menu-link" data-act="outline">描边：${this.game.outlineOn ? "开" : "关"}</button>
        </div>
        <div class="menu-grid colors">
          ${(Object.keys(PALETTES) as PaletteKey[]).map(k =>
            `<button class="ink-btn ghost" data-pal="${k}">${PALETTES[k].name}</button>`
          ).join("")}
        </div>
      </div>
      <div class="menu-section menu-grid actions">
        <button class="ink-btn" data-act="save">保存进度</button>
        <button class="ink-btn ghost" data-act="load">读取手动档</button>
        <button class="ink-btn ghost" data-act="bounty">江湖悬赏</button>
        <button class="ink-btn ghost" data-act="codex">江湖录 · 图鉴</button>
      </div>
      <div class="row">
        <button class="menu-link" data-act="reset">重置存档（新游戏）</button>
        <button class="menu-link" data-act="logout">退出登录</button>
      </div>`;
    this.menuEl.querySelector(".account")!.textContent = who;
    const shadow = this.menuEl.querySelector<HTMLSelectElement>('[name="shadow"]')!;
    const shake = this.menuEl.querySelector<HTMLSelectElement>('[name="shake"]')!;
    shadow.value = String(this.game.env.shadowSize);
    shake.value = String(this.game.shakeScale);
    shadow.onchange = shake.onchange = () => this.game.setDisplay(shadow.value === "1024", Number(shake.value));

    this.menuEl.querySelectorAll<HTMLElement>("[data-camera]").forEach(btn => {
      btn.addEventListener("click", () => {
        this.game.setCamera(btn.dataset.camera as CameraPreset);
        this.closeAll();
      });
    });

    this.menuEl.querySelectorAll<HTMLElement>("[data-act]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.act;
        if (act === "home") {
          this.game.setCamera("classic");
          this.closeAll();
        } else if (act === "save") {
          this.game.saveNow(true).then(() => { if (this.isMenuOpen()) this.renderMenu(); });
        } else if (act === "recover" && auto) {
          if (!confirm("读取本机自动档？当前未保存的进度会丢失，手动存档不变。")) return;
          this.closeAll();
          this.game.applyLoadedSave(auto, s.savedAt);
          this.game.toast("已读取本机自动档");
        } else if (act === "load") {
          this.closeAll();
          void this.game.loadNow();
        } else if (act === "reset") {
          if (confirm("确定删除手动存档和本机自动档，重新开始？当前进度将丢失。")) {
            void this.game.resetGame();
          }
        } else if (act === "logout") {
          if (confirm("退出登录后需重新验证邮箱密码，确定吗？")) {
            void api.logout().finally(() => location.reload());
          }
        } else if (act === "bounty") {
          this.menuEl.classList.add("hidden");
          this.openBounty();
        } else if (act === "codex") {
          this.menuEl.classList.add("hidden");
          this.openCodex();
        } else if (act === "outline") {
          this.game.toggleOutline();
          this.renderMenu();
        }
      });
    });
    this.menuEl.querySelectorAll<HTMLElement>("[data-pal]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.game.player.setPalette(btn.dataset.pal as PaletteKey);
        this.game.toast(`配色 · ${PALETTES[btn.dataset.pal as PaletteKey].name}`);
      });
    });
  }

  /* ---------------- 村长 / 铁匠对话 ---------------- */
  talkElder() {
    const s = rpgStore.getState();
    const q = currentQuest();
    if (!q) {
      this.dialogue("村长", "荒郊已定，江湖再无恶徒。少侠可安心游历山水。", [{ label: "告辞", primary: true }]);
      return;
    }
    if (s.questProgress >= q.need) {
      this.dialogue(
        "村长",
        `【${q.name}】已完成！<br>这是答应你的酬劳：${q.exp} 点经验、${q.stones} 颗玄铁强化石、${q.copper} 枚铜钱。`,
        [{
          label: "领取酬劳",
          primary: true,
          onClick: () => {
            const next = claimQuest();
            this.game.player.refreshStats();
            this.game.audio.pickup(3);
            this.game.toast(`任务完成 · 获得 ${q.exp} 经验`);
            if (next) this.game.toast(`新委托：【${next.name}】${next.desc}`);
            this.game.autosave();
          },
        }, { label: "再说", onClick: () => {} }]
      );
      return;
    }
    this.dialogue(
      "村长",
      `【${q.name}】<br>${q.desc}。<br>眼下已完成 ${s.questProgress} / ${q.need}，少侠多加小心。`,
      [{ label: "这就去", primary: true }, {
        label: "问些别的",
        onClick: () => this.dialogue("村长", "村口凉亭可歇息，铁匠老张能替你强化兵器。荒郊东侧有叛逃刀客，不可轻敌。", [{ label: "多谢指点", primary: true }]),
      }]
    );
  }

  talkSmith() {
    this.dialogue("铁匠 老张", "刀剑要趁手，也得常磨。拿玄铁强化石来，我替你把兵器再炼一炼。", [
      { label: "打开锻造台", primary: true, onClick: () => this.openForge() },
      { label: "以后再说" },
    ]);
  }

  talkRest() {
    this.dialogue("竹亭", "青石微凉，竹影摇风。在此小憩可回复气血与真气。", [
      {
        label: "歇息片刻",
        primary: true,
        onClick: () => {
          const p = this.game.player;
          p.hp = p.maxHp;
          p.qi = p.maxQi;
          this.game.effects.ring(p.pos, 0.4, 3.2, 0x9fe8b0, 0.8);
          this.game.toast("气血与真气已复");
          this.game.autosave();
        },
      },
      { label: "不必了" },
    ]);
  }

  talkPortal(to: SceneId) {
    if (to === "canyon") {
      const s = rpgStore.getState();
      if (s.level < 3) {
        this.dialogue("古栈道 · 界碑", "碑上刻着「黑风峡谷」四字，字缝间尽是干涸血痕。<br>你此刻的境界尚浅，贸然入谷恐有去无回 —— <b>建议 LV.4 再来</b>。", [
          { label: "还是回去吧", primary: true },
          {
            label: `执意前往（LV.${s.level}）`,
            onClick: () => void this.game.travelTo("canyon"),
          },
        ]);
        return;
      }
      this.dialogue("古栈道 · 界碑", `碑上刻着「黑风峡谷」四字。<br>谷中悍匪成群，深处有铁面判官镇守祭坛。<br>你已 LV.${s.level}，尚可一战。`, [
        { label: "入谷", primary: true, onClick: () => void this.game.travelTo("canyon") },
        { label: "再作准备" },
      ]);
      return;
    }
    if (to === "wilderness") {
      this.dialogue("村口石碑", "碑上刻着「竹影荒郊」四字。<br>荒野多匪，少侠若要出村，务必带够伤药。", [
        { label: "出村", primary: true, onClick: () => void this.game.travelTo("wilderness") },
        { label: "暂不出村" },
      ]);
    } else {
      this.dialogue("荒郊界碑", "来路仍在。是否返回青溪村？", [
        { label: "回村", primary: true, onClick: () => void this.game.travelTo("village") },
        { label: "再战一会儿" },
      ]);
    }
  }

  /* ---------------- 江湖悬赏 ---------------- */
  openBounty() {
    this.renderBounty();
    this.open(this.bountyEl);
  }

  renderBounty() {
    const s = rpgStore.getState();
    const rows = BOUNTIES.map((b) => {
      const claimed = isClaimed(b.id);
      const accepted = isAccepted(b.id);
      const prog = Math.min(progressOf(b.id), b.need);
      const ready = canClaim(b);
      const reward = `铜钱 ${b.reward.copper} · 玄铁 ${b.reward.stones} · 经验 ${b.reward.exp}${b.reward.insight ? ` · 悟性 ${b.reward.insight}` : ""}`;
      const btn = claimed
        ? `<span class="cost">已领取</span>`
        : ready
          ? `<button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" data-claim="${b.id}">领取</button>`
          : accepted
            ? `<span class="cost">进行中 ${prog}/${b.need}</span>`
            : `<button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" data-accept="${b.id}">接下</button>`;
      return `<div class="forge-wpn">
        <div style="flex:1">
          <div class="nm">${b.name}${accepted && !claimed && !ready ? `<span class="plus" style="margin-left:6px">${prog}/${b.need}</span>` : ""}</div>
          <div style="font-size:11px;color:#6a6459">${b.desc}</div>
          <div style="font-size:11px;color:#7a5a3c;margin-top:2px">${reward}</div>
        </div>
        ${btn}
      </div>`;
    }).join("");

    this.bountyEl.innerHTML = `
      <h2>江 湖 悬 赏 <small>H 关闭 · 最多同时接 ${MAX_ACTIVE_BOUNTIES} 条</small></h2>
      <div class="mat-row">
        <span>已接 <b>${s.bountyActive.length}</b> / ${MAX_ACTIVE_BOUNTIES}</span>
        <span>可领取 <b>${claimableCount()}</b></span>
        <span style="margin-left:auto;opacity:.7">完成条件后回告示牌领取</span>
      </div>
      ${rows}
      <div class="hintline">悬赏进度随账号存档同步</div>`;

    this.bountyEl.querySelectorAll<HTMLButtonElement>("[data-accept]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!acceptBounty(btn.dataset.accept!)) {
          this.game.toast("最多同时接 3 条悬赏");
          return;
        }
        this.renderBounty();
        this.game.autosave();
      });
    });
    this.bountyEl.querySelectorAll<HTMLButtonElement>("[data-claim]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const got = claimBounty(btn.dataset.claim!);
        if (!got) return;
        this.game.audio.metal();
        this.game.toast(`悬赏完成 · ${got.name}`);
        this.game.effects.spark(this.game.player.pos.clone().setY(1.2), 16, 0xffd166, 6, 0.9);
        this.renderBounty();
        this.game.autosave();
      });
    });
  }

  /* ---------------- 江湖录（图鉴） ---------------- */
  openCodex() {
    this.renderCodex();
    this.open(this.codexEl);
  }

  renderCodex() {
    const c = rpgStore.getState().codex;
    const weapons = (Object.keys(WEAPONS) as WeaponId[]).map((id) => {
      const seen = c.weapons.includes(id);
      return `<span class="codex-tag ${seen ? "on" : ""}">${WEAPONS[id].name}</span>`;
    }).join("");
    const killRows = Object.entries(c.kills)
      .filter(([, n]) => n > 0)
      .map(([k, n]) => `<span class="codex-tag on">${KILL_LABEL[k] ?? k} ×${n}</span>`)
      .join("") || `<span class="codex-tag">尚无战绩</span>`;
    const affixRows = c.affixes.map((k) => `<span class="codex-tag on">${affixName(k)}</span>`).join("")
      || `<span class="codex-tag">尚未收集</span>`;

    const milestones = CODEX_MILESTONES.map((m) => {
      const p = codexProgress(m);
      const claimed = codexClaimed(m.id);
      const ready = canClaimCodex(m);
      return `<div class="forge-wpn">
        <div style="flex:1">
          <div class="nm">${m.name}</div>
          <div style="font-size:11px;color:#6a6459">${m.desc}</div>
          <div style="font-size:11px;color:#7a5a3c;margin-top:2px">铜钱 ${m.reward.copper} · 玄铁 ${m.reward.stones} · 经验 ${m.reward.exp}${m.reward.insight ? ` · 悟性 ${m.reward.insight}` : ""}</div>
        </div>
        <div class="cost">${p.cur}/${p.max}</div>
        ${claimed
          ? `<span class="cost">已领取</span>`
          : ready
            ? `<button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" data-codex="${m.id}">领取</button>`
            : `<button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" disabled>未达成</button>`}
      </div>`;
    }).join("");

    this.codexEl.innerHTML = `
      <h2>江 湖 录 <small>L 关闭</small></h2>
      <div class="mat-row">
        <span>兵器 <b>${c.weapons.length}</b> / ${Object.keys(WEAPONS).length}</span>
        <span>奇遇 <b>${c.encounters.length}</b></span>
        <span>词缀 <b>${c.affixes.length}</b></span>
      </div>
      <div class="codex-block"><div class="codex-title">已识兵器</div>${weapons}</div>
      <div class="codex-block"><div class="codex-title">战绩</div>${killRows}</div>
      <div class="codex-block"><div class="codex-title">收集词缀</div>${affixRows}</div>
      <div class="codex-block"><div class="codex-title">里程碑</div></div>
      ${milestones}`;

    this.codexEl.querySelectorAll<HTMLButtonElement>("[data-codex]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const m = CODEX_MILESTONES.find((x) => x.id === btn.dataset.codex);
        if (!m || !claimCodex(m)) return;
        this.game.audio.metal();
        this.game.toast(`图鉴达成 · ${m.name}`);
        this.game.effects.spark(this.game.player.pos.clone().setY(1.2), 20, 0x9ad0ff, 7, 0.9);
        this.renderCodex();
        this.game.autosave();
      });
    });
  }

  /* ================= 天工城 · 商店 ================= */
  openShop(kind: "peddler" | "doctor") {
    this.shopKind = kind;
    this.renderShop();
    this.open(this.shopEl);
  }

  private renderShop() {
    const s = rpgStore.getState();
    const p = this.game.player;
    type Good = { id: string; name: string; desc: string; price: number; act: string };
    const goods: Good[] = this.shopKind === "peddler"
      ? [
          { id: "hp", name: "金创药", desc: "立刻回复 45% 气血", price: 60, act: "hp" },
          { id: "qi", name: "回气散", desc: "立刻回复 50 真气", price: 50, act: "qi" },
          { id: "stone", name: "玄铁强化石 ×1", desc: "兵器强化材料", price: 120, act: "stone" },
          { id: "stone5", name: "玄铁强化石 ×5", desc: "批量采购，省 60 铜钱", price: 540, act: "stone5" },
        ]
      : BUFFS.map((b) => ({
          id: b.id, name: b.name, desc: `${b.desc}，持续 ${b.dur} 秒`, price: b.price, act: `buff:${b.id}`,
        }));

    const rows = goods.map((g) => {
      const active = g.act.startsWith("buff:") ? activeBuff(g.act.slice(5)) : undefined;
      const ok = s.copper >= g.price;
      return `<div class="forge-wpn">
        <div style="flex:1">
          <div class="nm">${g.name}${active ? `<span style="font-size:11px;color:#8b8375;margin-left:8px">余 ${buffTime(active.t)}</span>` : ""}</div>
          <div style="font-size:11px;color:#6a6459">${g.desc}</div>
        </div>
        <div class="cost">${g.price} 铜钱</div>
        <button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" data-buy="${g.act}" data-price="${g.price}" ${ok ? "" : "disabled"}>购买</button>
      </div>`;
    }).join("");

    const title = this.shopKind === "peddler" ? "行 脚 货 郎" : "回 春 堂 · 郎 中";
    this.shopEl.innerHTML = `
      <h2>${title} <small>Esc 关闭</small></h2>
      <div class="mat-row">
        <span>铜钱 <b>${s.copper}</b></span>
        <span>气血 <b>${Math.ceil(p.hp)}/${p.maxHp}</b></span>
        <span>真气 <b>${Math.floor(p.qi)}/${p.maxQi}</b></span>
      </div>
      ${rows}
      <div class="hintline">丹药增益持续 300 秒，重复服用刷新时长</div>`;

    this.shopEl.querySelectorAll<HTMLButtonElement>("[data-buy]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const act = btn.dataset.buy!;
        const price = Number(btn.dataset.price);
        const cur = rpgStore.getState();
        if (cur.copper < price) {
          this.game.toast("铜钱不足");
          return;
        }
        rpgStore.setState({ copper: cur.copper - price });
        const pl = this.game.player;
        if (act === "hp") pl.heal(pl.maxHp * 0.45);
        else if (act === "qi") pl.qi = Math.min(pl.maxQi, pl.qi + 50);
        else if (act === "stone") addMaterial(1);
        else if (act === "stone5") addMaterial(5);
        else if (act.startsWith("buff:")) {
          addBuff(act.slice(5));
          pl.refreshStats();
        }
        this.game.audio.pickup(1);
        this.renderShop();
        this.game.autosave();
      });
    });
  }

  /* ================= 江湖舆图 · 传送 ================= */
  openTravel() {
    this.renderTravel();
    this.open(this.travelEl);
  }

  private renderTravel() {
    const s = rpgStore.getState();
    const maps: { id: SceneId; name: string; desc: string; lv: string }[] = [
      { id: "village", name: "青溪村", desc: "稻香与炊烟，江湖起点", lv: "LV.1+" },
      { id: "wilderness", name: "竹影荒郊", desc: "山贼与恶狼出没", lv: "LV.1+" },
      { id: "canyon", name: "黑风峡谷", desc: "黑风寨盘踞，铁面判官镇守", lv: "LV.4+" },
      { id: "capital", name: "天工城", desc: "百工汇聚，武林中枢", lv: "安全区" },
      { id: "temple", name: "幽冥古刹", desc: "枯荣禅师坐化之地", lv: "LV.8+" },
    ];
    const rows = maps.map((m) => {
      // 主城永远对车马开放；其余需亲自抵达一次
      const open = m.id === "capital" || (s.discoveredMaps ?? []).includes(m.id);
      const here = s.scene === m.id;
      return `<div class="forge-wpn">
        <div style="flex:1">
          <div class="nm">${m.name}<span style="font-size:11px;color:#8b8375;margin-left:8px">${m.lv}</span></div>
          <div style="font-size:11px;color:#6a6459">${m.desc}</div>
        </div>
        ${here
          ? `<span class="cost">所在</span>`
          : open
            ? `<button class="ink-btn" style="padding:6px 16px;font-size:13px;letter-spacing:2px" data-go="${m.id}">出发</button>`
            : `<span class="cost">未探明</span>`}
      </div>`;
    }).join("");

    this.travelEl.innerHTML = `
      <h2>江 湖 舆 图 <small>Esc 关闭 · 车马免费</small></h2>
      <div class="mat-row">
        <span>已探明 <b>${s.discoveredMaps.length}</b> / 5</span>
        <span style="margin-left:auto;opacity:.7">步行仍可从原路进出</span>
      </div>
      ${rows}
      <div class="hintline">未探明的地点需亲自抵达一次才能解锁车马</div>`;

    this.travelEl.querySelectorAll<HTMLButtonElement>("[data-go]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const id = btn.dataset.go as SceneId;
        this.closeAll();
        void this.game.travelTo(id);
      });
    });
  }

  /* ================= 当前地图导览 ================= */
  isMapOpen() {
    return !this.mapEl.classList.contains("hidden");
  }

  openMap() {
    const { scenes, player, orbit } = this.game;
    const notes: Record<string, string> = {
      forgeCapital: "强化 / 重铸", peddler: "药与玄铁", innCapital: "回满 · 设回城点",
      escort: "悬赏", sage: "洗髓易筋", doctor: "丹药增益", coach: "切磋 / 教学",
      arena: "破韧 / 击飞", smith: "强化 / 重铸", elder: "村中委托",
      carterVillage: "乘车去天工城", groom: "舆图传送", carter: "江湖驿站",
      toTemple: "进入幽冥古刹", toCanyon: "古栈道", toWild: "村口牌坊",
    };
    // 外地图只显示本地出口；城门未开放，不当作可通行出口。
    const marks = scenes.getInteractables().filter(it => !it.id.startsWith("gate-"))
      .map(it => ({ label: it.label, pos: it.pos, note: notes[it.id], near: it === this.game.nearInteract }));
    for (const m of scenes.landmarks) marks.push({ ...m, note: "地标", near: false });
    const rows = marks.map(({ label, pos, note, near }) => {
      const dx = pos.x - player.pos.x, dz = pos.z - player.pos.z;
      const d = Math.hypot(dx, dz);
      const dir = near ? "[ F ]" : orbit.arrow(dx, dz);
      return `<div class="guide-row">
        <span>${label}</span><small>${note ?? ""}</small>
        <b>${dir}　${Math.round(d)} m</b>
      </div>`;
    }).join("");
    this.mapEl.innerHTML = `
      <h2>${sceneName(scenes.current)} · 导览 <small>M 关闭</small></h2>
      <div class="mat-row">箭头随视角转动 · ↑ 为屏幕上方，按 W 前行</div>
      ${rows}`;
    this.open(this.mapEl);
  }

  /* ================= 天工城 NPC ================= */
  talkMaster() {
    this.dialogue("神匠 · 欧冶子", "炉火未熄，兵刃待淬。<br>强化与词缀重铸，皆可交予老朽。", [
      { label: "打开锻造台", primary: true, onClick: () => this.openForge() },
      { label: "打听天工城", onClick: () => this.dialogue("神匠 · 欧冶子", "此城依八卦而建，四方坊市各司其职。<br>北面牌坊后便是驿站，车马可通各境。", [{ label: "受教" }]) },
    ]);
  }

  talkPeddler() {
    this.dialogue("行脚货郎", "客官，金创药、回气散、玄铁石，都是走江湖的硬通货。", [
      { label: "看看货", primary: true, onClick: () => this.openShop("peddler") },
      { label: "不必" },
    ]);
  }

  talkDoctor() {
    this.dialogue("回春堂 · 郎中", "猛虎丹壮气血，金刚丹固筋骨，灵犀丹开灵台。<br>一丹可撑三百息。", [
      { label: "抓药", primary: true, onClick: () => this.openShop("doctor") },
      { label: "告辞" },
    ]);
  }

  talkInnkeeper() {
    const cost = 20;
    this.dialogue("悦来酒楼 · 掌柜", `二十铜钱，热汤热饭，气血真气尽复。<br>另可将回城点设在天工城。`, [
      {
        label: `歇脚（${cost} 铜钱）`,
        primary: true,
        onClick: () => {
          const s = rpgStore.getState();
          if (s.copper < cost) {
            this.game.toast("铜钱不足");
            return;
          }
          const p = this.game.player;
          rpgStore.setState({ copper: s.copper - cost, homePoint: "capital" });
          p.hp = p.maxHp;
          p.qi = p.maxQi;
          this.game.audio.pickup(2);
          this.game.effects.spark(p.pos.clone().setY(1.2), 16, 0x9fe8ff, 6, 0.9);
          this.game.toast("气血真气已复 · 回城点设为天工城");
          this.closeAll();
          this.game.autosave();
        },
      },
      { label: "只是路过" },
    ]);
  }

  talkEscort() {
    this.dialogue("龙门总镖头", "镖行天下，也管不平事。<br>悬赏榜上有的是硬骨头，接了便去办。", [
      { label: "看悬赏榜", primary: true, onClick: () => this.openBounty() },
      { label: "问问幽冥古刹", onClick: () => this.dialogue("龙门总镖头", "古刹在峡谷更深处，枯荣禅师坐化于此。<br>他半血之后会起梵文护罩，音波难躲——记得用轻功。", [{ label: "记下了" }]) },
    ]);
  }

  talkSage() {
    const s = rpgStore.getState();
    const cost = 200 + s.level * 20;
    this.dialogue("藏经阁 · 隐士", `洗髓易筋可散尽四维与心法，重归白纸。<br>需 ${cost} 铜钱。`, [
      {
        label: `洗髓（${cost} 铜钱）`,
        primary: true,
        onClick: () => {
          const cur = rpgStore.getState();
          if (cur.copper < cost) {
            this.game.toast("铜钱不足");
            return;
          }
          const attr = cur.str + cur.vit + cur.end + cur.agi;
          const insight = spentInsight(cur);
          rpgStore.setState({
            copper: cur.copper - cost,
            str: 0, vit: 0, end: 0, agi: 0,
            attrPoints: cur.attrPoints + attr,
            unlockedXinfa: {},
            insightPoints: cur.insightPoints + insight,
          });
          this.game.player.refreshStats();
          this.game.player.hp = this.game.player.maxHp;
          this.game.player.qi = this.game.player.maxQi;
          this.game.toast(`洗髓完成 · 返还 ${attr} 属性点 / ${insight} 悟性`);
          this.closeAll();
          this.game.autosave();
        },
      },
      { label: "再想想" },
    ]);
  }

  talkCoach() {
    this.dialogue("武馆总教头", "连携要诀：换兵开窗，窗内出手，方能顺势 / 破防 / 凌空。<br>要不要下场切磋？", [
      {
        label: "切磋一场",
        primary: true,
        onClick: () => {
          const p = this.game.player;
          const at = p.pos.clone().addScaledVector(p.dir, 5.5);
          this.closeAll();
          const e = this.game.enemies.spawn("monk", at, Math.max(8, rpgStore.getState().level), "arena");
          if (e) {
            e.hp = e.maxHp = 240;
            e.aggro = true;
            e.aggroT = 999;
            e.home.copy(at);
            this.game.toast("切磋开始 · 点到为止");
            this.game.ui.banner("切 磋", 1.2);
          }
        },
      },
      {
        label: "连携教学",
        onClick: () => this.dialogue("武馆总教头",
          "① Tab / 数字键换兵，0.45 秒内出手触发连携。<br>② 目标浮空 → 凌空追击；眩晕/破韧 → 破防追击；无状态 → 顺势切招。<br>③ 连携叠「势」，最多三层，越打越痛。<br>④ 重甲铁木桩练破韧，轻身浮空桩练击飞。",
          [{ label: "受教" }]),
      },
    ]);
  }

  talkCarter() {
    this.dialogue("驿站车夫", "车马已备，客官要去何处？<br>已探明的地界，分文不取。", [
      { label: "展开舆图", primary: true, onClick: () => this.openTravel() },
      { label: "暂不出行" },
    ]);
  }

  talkArena() {
    this.dialogue("演武场", "三具试炼木桩：<br>普通桩 —— 测常规输出<br>重甲铁木桩 —— 高韧性，测破韧与眩晕<br>轻身浮空桩 —— 受击即飞，测凌空追击", [
      { label: "开始试招" },
    ]);
  }


  talkTempleGate() {
    this.dialogue("幽冥古刹 · 山门", "匾额只剩半个「刹」字，石阶上落满纸灰。<br>此处已非活人地界。", [
      { label: "回黑风峡谷", primary: true, onClick: () => { this.closeAll(); void this.game.travelTo("canyon"); } },
      { label: "继续深入" },
    ]);
  }

  confirmToTemple() {
    this.dialogue("幽冥古刹 · 山门", "山门之后阴气森森，武僧执棍、妖道布阵，深处更有枯荣禅师坐化。<br>建议 LV.8 以上再入，是否踏入？", [
      { label: "入古刹", primary: true, onClick: () => { this.closeAll(); void this.game.travelTo("temple"); } },
      { label: "再作准备" },
    ]);
  }

}
