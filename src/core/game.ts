import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { FXAAShader } from "three/examples/jsm/shaders/FXAAShader.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";

import { Environment } from "./world";
import { OrbitCamera, hitGround, type CameraPreset } from "./camera";
import { SceneManager, CAPITAL_DUMMY_POINTS, DUMMY_POINTS, type Interactable, type SceneId } from "./scene";
import { Effects, RibbonTrail } from "./effects";
import { Player } from "./player";
import { EnemyManager, ProjectileSystem, type Enemy } from "./combat";
import { LootSystem } from "./loot";
import { WuxiaUI } from "../ui/wuxiaUI";
import { RPCPanels } from "../ui/rpgUI";
import { audio } from "./audio";
import {
  activeWeapon, addToInventory, gameStore, makeItem, makeStarterItems, equipItem, setActiveSlot,
  type WeaponItem,
} from "./items";
import { WEAPONS, RARITY, type WeaponId, type Rarity } from "./palette";
import { basicAttack, castUltimate, followUp, followUpTarget, releaseArrow, spendSkill, swapWeapon } from "./skills";
import { createArrowGeometry, createShurikenGeometry, createClawHeadGeometry } from "./meshFactory";
import { damp, rand, TAU } from "./mathx";
import {
  addExp, applySave, clearMirror, clearSave, migrateSave, newGameState, readMirror, rpgStore,
  saveGame, saveMirror, questKill, sceneName,
  type QuestTarget, type SaveData,
} from "./rpg";
import { StunHalos } from "./status";
import { EncounterSystem } from "./encounter";
import { ComboSystem } from "./ComboSystem";
import { RESONANCE, resonanceOf, type ResonanceDef } from "./resonance";
import { tickBuffs } from "./buff";
import { thunderCrit } from "./xinfa";
import { api, ApiError } from "./api";

/* ---------------- 输入辅助 ---------------- */
/** 焦点在输入类元素上时，全局键位必须让行：否则验证码的 1/2、密码里的 b/f/c 会被 preventDefault 吞掉 */
function isTypeField(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || typeof el.tagName !== "string") return false;
  const tag = el.tagName.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable === true;
}

/* ---------------- 极简调度器 ---------------- */
export class Scheduler {
  private tasks: { t: number; fn: () => void }[] = [];
  after(delay: number, fn: () => void) {
    this.tasks.push({ t: delay, fn });
  }
  update(dt: number) {
    for (let i = this.tasks.length - 1; i >= 0; i--) {
      const task = this.tasks[i];
      task.t -= dt;
      if (task.t <= 0) {
        this.tasks.splice(i, 1);
        task.fn();
      }
    }
  }
  isEmpty() { return this.tasks.length === 0; }
  clear() { this.tasks.length = 0; }
}

export interface Mover {
  obj: THREE.Object3D;
  dispose?: () => void;
  update: (dt: number) => boolean;
}

/** 黑风寨主出生点（峡谷祭坛前） */
const BOSS_POINT = new THREE.Vector3(2.2, 0, -20);
const TARGET_RANGE = 17;
/** 大殿本身有碰撞，禅师立于殿前。 */
const TEMPLE_BOSS_POINT = new THREE.Vector3(0, 0, -32);

export class Game {
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  composer: EffectComposer;
  bloom: UnrealBloomPass;

  env: Environment;
  scenes: SceneManager;
  effects: Effects;
  player: Player;
  enemies: EnemyManager;
  projectiles: ProjectileSystem;
  loot: LootSystem;
  stunHalos: StunHalos;
  encounters: EncounterSystem;
  ui: WuxiaUI;
  panels: RPCPanels;
  audio = audio;
  scheduler = new Scheduler();
  movers: Mover[] = [];
  /** 双兵连携 / 切招派生 */
  combo = new ComboSystem();
  /** 当前双兵共鸣 */
  resonance: ResonanceDef = RESONANCE.misc;
  /** 战意 0~100，满可放江湖绝学 */
  rage = 0;
  /** 江湖绝学冷却 */
  artCd = 0;

  time = 0;
  hitstop = 0;
  shake = 0;
  shakeScale = 1;
  private _paused = true;
  get paused() { return this._paused; }
  set paused(value: boolean) {
    if (value) this.cancelInput();
    this._paused = value;
  }
  started = false;
  traveling = false;
  /** 当前登录账号，隔离本机的手动镜像和自动恢复点。 */
  accountEmail: string | null = null;

  ultCd = 0;
  // 两个兵器槽各自收招，切走时照常计时，切回来也不能重置间隔。
  private basicReadyAt = [0, 0];
  get basicCd() { return Math.max(0, this.basicReadyAt[this.player.activeSlot] - this.time); }
  set basicCd(seconds: number) { this.basicReadyAt[this.player.activeSlot] = this.time + seconds; }
  /** 连携/势带来的临时伤害倍率（skills.T 读取） */
  dmgMul = 1;
  comboTimer = 0;
  comboIdx = 0;
  comboSide = 1;
  trailTimer = 0;
  /** 踏雪无痕：下一次命中的强化标记（由 basicAttack 置位） */
  snowArmed = false;
  stealthActive = 0;
  private stealthOn = false;

  aimPoint: THREE.Vector3 | null = null;
  private groundHit = new THREE.Vector3();
  aimAngle = 0;
  private dbgZone = 0;
  trail: RibbonTrail;
  arrowGeo = createArrowGeometry();

  clawHead: THREE.Mesh;
  chain: THREE.InstancedMesh;
  clawVisible = false;
  clawPos = new THREE.Vector3();
  chainSwing = 0;
  clawGrappleT = 0;
  private chainDummy = new THREE.Object3D();

  private keys = new Set<string>();
  private orbitDrag: { button: number; x: number; y: number } | null = null;
  private ndc = new THREE.Vector2();
  private raycaster = new THREE.Raycaster();
  readonly orbit = new OrbitCamera();
  leftDown = false;
  bufferedBasic = false;
  private steadyEye = new THREE.Vector3();
  clock = new THREE.Clock();
  private onResize = () => this.resize();

  nearInteract: Interactable | null = null;
  nearEncounter = false;

  // 调试
  fps = 60;
  pointerDowns = 0;
  attacks = 0;
  hits = 0;
  previewMode = false;
  outlineOn = true;
  private dbgT = 0;
  private dbgEl: HTMLElement | null = null;

  constructor() {
    const canvas = document.getElementById("game") as HTMLCanvasElement;
    this.renderer = new THREE.WebGLRenderer({ canvas, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.94;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.camera = new THREE.PerspectiveCamera(44, window.innerWidth / window.innerHeight, 0.1, 420);

    this.composer = new EffectComposer(this.renderer);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(window.innerWidth, window.innerHeight), 0.48, 0.72, 0.86
    );
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    const fxaa = new ShaderPass(FXAAShader);
    fxaa.setSize = (w, h) => fxaa.uniforms.resolution.value.set(1 / w, 1 / h);
    this.composer.addPass(fxaa);

    this.env = new Environment(this.scene);
    try {
      const prefs = JSON.parse(localStorage.getItem("jianghu.display") ?? "{}");
      if (prefs.lowShadow === true) this.env.setShadowSize(1024);
      if (prefs.shake === 0 || prefs.shake === 0.5) this.shakeScale = prefs.shake;
    } catch { /* 本机存储不可用时沿用默认画质 */ }
    this.scenes = new SceneManager(this.scene);
    this.effects = new Effects(this.scene, (x, z) => this.scenes.groundAt(x, z));
    this.trail = this.effects.trail(0xdfefff, 0.2);
    this.setupStore();
    this.enemies = new EnemyManager(this);
    this.dbgEl = document.getElementById("debug");
    this.projectiles = new ProjectileSystem(this, this.arrowGeo, createShurikenGeometry());
    this.player = new Player(this);
    this.loot = new LootSystem(this);
    this.stunHalos = new StunHalos(this.scene, 18);
    this.encounters = new EncounterSystem(this);
    this.ui = new WuxiaUI(this);
    this.panels = new RPCPanels(this);

    // 飞爪模型 + 锁链
    this.clawHead = new THREE.Mesh(createClawHeadGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, metalness: 0.32, roughness: 0.36, emissive: 0x5d111f }));
    this.clawHead.visible = false;
    this.scene.add(this.clawHead);
    this.chain = new THREE.InstancedMesh(
      new THREE.TorusGeometry(0.068, 0.021, 4, 8),
      new THREE.MeshStandardMaterial({ color: 0xe48655, flatShading: true, metalness: 0.36, roughness: 0.42, emissive: 0x87182e }),
      72
    );
    this.chain.frustumCulled = false;
    this.chain.count = 0;
    this.scene.add(this.chain);

    this.bindInput();
    window.addEventListener("resize", this.onResize);
    this.snapCamera();
    this.ui.renderWeaponSlots();
    this.panels.syncHud();

    // 账号状态与「继续上次」显隐由 AuthUI 控制
  }

  get weaponId(): WeaponId {
    return activeWeapon();
  }

  get weaponItem(): WeaponItem | null {
    const st = gameStore.getState();
    return st.slots[st.active];
  }

  /** 当前兵器强化倍率（+N × 15%） */
  get weaponAtkMul(): number {
    return 1 + (this.weaponItem?.plus ?? 0) * 0.15;
  }

  get critChance(): number {
    const base = this.player ? this.player.stats.crit : 0.08;
    return Math.min(0.92, base + WEAPONS[this.weaponId].crit);
  }

  private setupStore() {
    const starters = makeStarterItems();
    equipItem(0, starters[0]);
    equipItem(1, starters[1]);
    setActiveSlot(0);
  }

  /* ---------------- 输入 ---------------- */
  private endOrbit() {
    this.orbitDrag = null;
    this.renderer.domElement.classList.remove("orbiting");
  }

  private cancelInput() {
    this.keys.clear();
    this.endOrbit();
    this.leftDown = this.bufferedBasic = false;
    this.player.drawing = false;
    this.player.drawT = 0;
  }

  private bindInput() {
    // Option 组合键会改变 e.key（如 W → ∑），松键仍须解除同一个移动键。
    const key = (e: KeyboardEvent) => /^Key[WASD]$/.test(e.code) ? e.code[3].toLowerCase() : e.key.toLowerCase();
    window.addEventListener("keydown", (e) => {
      // 下拉选择器保留键盘操作，Esc 仍可退出系统菜单。
      if (e.isComposing || (isTypeField(e.target) && !(e.key === "Escape" && this.panels.isMenuOpen()))) return;
      const k = key(e);
      if (!this.started) {
        if (!e.repeat && e.target === document.body && (k === "enter" || k === " ")) {
          document.querySelector<HTMLButtonElement>("#start-actions:not(.hidden) .ink-btn:not(.ghost, .hidden)")?.click();
        }
        return;
      }
      if (["w", "a", "s", "d", " ", "tab", "b", "f", "1", "2", "escape", "c", "home"].includes(k)) e.preventDefault();
      if (this.traveling || e.repeat) return;

      if (this.paused) {
        if (this.player.dead) return;
        if (this.ui.isBagOpen() && this.ui.handleBagKey(k)) return;
        if (k === "home" && this.panels.isMenuOpen()) {
          this.setCamera("classic");
          this.panels.closeAll();
          return;
        }
        if (k === "m" && this.panels.isMapOpen()) { this.panels.closeAll(); return; }
        if (k === "escape") {
          if (this.ui.isBagOpen()) this.ui.closeInventory();
          this.panels.closeAll();
          return;
        }
        if (k === "b") {
          if (this.ui.isBagOpen()) { this.ui.closeInventory(); this.panels.closeAll(); }
          else { this.panels.closeAll(); this.ui.toggleInventory(); this.paused = true; }
          return;
        }
        if (k === "c") { this.panels.closeAll(); this.panels.openAttr(); return; }
        if (k === "k") {
          const open = this.panels.isXinfaOpen();
          this.panels.closeAll();
          if (!open) this.panels.openXinfa();
          return;
        }
        return;
      }

      if (["w", "a", "s", "d"].includes(k)) this.keys.add(k);
      if (k === "home") { this.setCamera("classic"); return; }
      if (k === "j" || k === "e" || k === "q") {
        if (this.orbitDrag) return;
        this.updateAim();
      }
      if (k === "q") this.player.tryParry();
      if (k === "tab") swapWeapon(this);
      if (k === "f3") { this.dbgEl?.classList.toggle("hidden"); }
      if (k === " ") {
        const move = this.moveVector();
        this.player.tryDash(move.lengthSq() > 0.01 ? move : this.player.dir);
      }
      // 掠影步：更远、无敌更久、落地加速
      if (k === "shift") {
        const move = this.moveVector();
        this.player.tryDash(move.lengthSq() > 0.01 ? move : this.player.dir, 2);
      }
      if (k === "r") this.castArt();
      if (k === "h") this.panels.openBounty();
      if (k === "l") this.panels.openCodex();
      if (k === "m") this.panels.openMap();
      if (k === "f") this.interact();
      if (k === "b") this.ui.toggleInventory();
      if (k === "c") this.panels.openAttr();
      if (k === "escape") this.panels.openMenu();
      if (k === "1" || k === "2") {
        const slot = (Number(k) - 1) as 0 | 1;
        if (gameStore.getState().slots[slot] && slot !== this.player.activeSlot) {
          this.player.equip(slot);
          this.combo.onSwap(this);
        }
      }
      if (k === "j") {
        if (!this.player.status.canAct) return;
        if (this.weaponId === "bow") this.beginDraw(false);
        else this.tryBasic();
      }
      if (k === "e") {
        castUltimate(this);
      }
      if (k === "k") {
        this.panels.openXinfa();
      }
      if (k === "f4" && import.meta.env.DEV) {
        const it = this.rollItem(undefined, true, 3);
        const a = rand(0, TAU), r = rand(1.2, 2.4);
        this.loot.spawn(this.player.pos.clone().add(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r)), it);
      }
      if (k === "n" && import.meta.env.DEV && this.scenes.current !== "village") {
        // 调试：依次跳到各刷新点外侧 5.7 米，便于观察索敌与追击
        const zs = this.scenes.zones;
        if (zs.length) {
          // 峡谷优先跳到头目祭坛，方便验证韧性/破防
          const bossZone = zs.find((z) => z.kind === "judge");
          const q = bossZone ?? zs[this.dbgZone++ % zs.length];
          this.player.pos.set(q.pos.x + 4.0, 0, q.pos.z + 4.0);
          this.snapCamera();
          this.toast(`调试 · 刷新点 ${q.kind} LV.${q.level}`);
        }
      }
      if (k === "f6" && import.meta.env.DEV) { this.panels.talkElder(); }
      if (k === "f7" && import.meta.env.DEV) { this.panels.openForge(); }
      if (k === "f9" && import.meta.env.DEV) { void this.travelTo("wilderness"); }
      if ((k === "f11" || k === "F11") && import.meta.env.DEV) this.scenes.capitalSelfTest();
      if (k === "v" && import.meta.env.DEV) {
        const order: SceneId[] = ["village", "wilderness", "canyon", "capital", "temple"];
        const i = order.indexOf(this.scenes.current);
        void this.travelTo(order[(i + 1) % order.length]);
      }
      if (k === "o" && import.meta.env.DEV) { this.encounters.debugSpawn(); }
      if (k === "u" && import.meta.env.DEV) {
        // 调试：直升数级并回满
        addExp(80000);
        this.player.refreshStats();
        this.player.hp = this.player.maxHp;
        this.player.qi = this.player.maxQi;
        this.toast(`调试 · 直升 LV.${rpgStore.getState().level}`);
      }
      if (k === "y" && import.meta.env.DEV) {
        // 调试：补 3 点悟性，便于验证心法
        rpgStore.setState({ insightPoints: rpgStore.getState().insightPoints + 3 });
        this.toast("调试 · 悟性 +3");
      }
      if (k === "f10" && import.meta.env.DEV) { void this.travelTo("village"); }
      if (k === "f2" && import.meta.env.DEV) {
        // 调试：镜头远近切换（便于近看兵器/角色）
        const zs = [1, 0.34, 0.16];
        const i = zs.findIndex((z) => Math.abs(z - this.orbit.zoom) < 0.02);
        this.orbit.zoom = zs[(i + 1) % zs.length];
      }
      if (k === "f12" && import.meta.env.DEV) {
        // 碰撞回归自测：塞进障碍内部，下一帧应被推出
        const v = this.scenes.current === "village" ? [11.5, 19.5] : this.scenes.current === "capital" ? [-36, 44] : this.scenes.current === "temple" ? [0, 24] : this.scenes.current === "canyon" ? [0, -28] : [1.9, 25.5];
        this.player.pos.set(v[0], 0, v[1]);
        this.dbgEl?.classList.remove("hidden");
      }
      if (k === "f8" && import.meta.env.DEV) {
        const ids = Object.keys(WEAPONS) as WeaponId[];
        const nextId = ids[(ids.indexOf(this.weaponId) + 1) % ids.length];
        const dbgItem = makeItem(nextId, 2, 3);
        dbgItem.plus = 4; // 调试：直接看强化流光
        equipItem(this.player.activeSlot, dbgItem);
        this.player.equip(this.player.activeSlot, true, true);
        this.ui.renderWeaponSlots();
        this.toast(`调试 · ${WEAPONS[nextId].name}`);
      }
    });

    window.addEventListener("keyup", (e) => {
      this.keys.delete(key(e));
      if ((key(e) === "j" || e.code === "KeyJ") && this.player.drawing && !this.leftDown) {
        this.updateAim();
        releaseArrow(this);
      }
      if (e.key === "Alt" && this.orbitDrag?.button === 0) this.endOrbit();
    });
    window.addEventListener("blur", () => this.cancelInput());
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) this.cancelInput();
    });

    const canvas = this.renderer.domElement;
    // 全局屏蔽右键菜单 / 右键手势（右键留给绝学）
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    window.addEventListener("contextmenu", (e) => {
      if (e.target === canvas || (e.target as HTMLElement)?.closest?.("#hud")) e.preventDefault();
    }, { passive: false });
    // 屏蔽浏览器鼠标手势（右键拖拽 / 侧键导航）
    window.addEventListener("mousedown", (e) => {
      if (e.button === 2) e.preventDefault();
    }, { passive: false });
    // 全局兜底：右键绝技时指针常会滑到 HUD / 画面边缘，只在 canvas 上拦 contextmenu 会漏，
    // 漏出去就变成浏览器原生右键菜单 / 右键拖拽手势。输入框内保留原生菜单（方便粘贴）。
    window.addEventListener(
      "contextmenu",
      (e) => {
        if (!isTypeField(e.target)) e.preventDefault();
      },
      { capture: true }
    );
    document.addEventListener("dragstart", (e) => {
      if (!isTypeField(e.target)) e.preventDefault();
    });

    const point = (e: MouseEvent) => {
      this.ndc.set(e.clientX / window.innerWidth * 2 - 1, 1 - e.clientY / window.innerHeight * 2);
    };
    canvas.addEventListener("mousemove", (e) => {
      if (this.paused || this.traveling) return;
      point(e);
      const drag = this.orbitDrag;
      if (!drag) return;
      if (drag.button === 0 ? !e.altKey || !(e.buttons & 1) : !(e.buttons & 4)) {
        this.endOrbit();
        return;
      }
      this.orbit.rotate(e.clientX - drag.x, e.clientY - drag.y);
      drag.x = e.clientX;
      drag.y = e.clientY;
    });
    canvas.addEventListener("mouseleave", () => {
      if (this.orbitDrag) this.endOrbit();
    });

    canvas.addEventListener("mousedown", (e) => {
      const active = document.activeElement as HTMLElement | null;
      if (active && isTypeField(active)) active.blur();
      if (e.button === 1 || e.button === 2 || e.altKey) e.preventDefault();
      if (!this.started || this.paused || this.traveling || this.orbitDrag) return;
      point(e);
      if (e.button === 1 || (e.button === 0 && e.altKey)) {
        if (this.leftDown || this.player.drawing) return;
        this.orbitDrag = { button: e.button, x: e.clientX, y: e.clientY };
        canvas.classList.add("orbiting");
        return;
      }
      if (e.button === 0 && !this.player.status.canAct) return;
      this.pointerDowns++;
      this.updateAim();
      if (e.button === 2) {
        castUltimate(this);
      } else if (e.button === 0) {
        if (this.weaponId === "bow") this.beginDraw(true);
        else {
          this.leftDown = true;
          this.tryBasic();
        }
      }
    });

    canvas.addEventListener("click", (e) => {
      // 鼠标按下和松开已处理攻击；这里只接键盘或程序触发的点击。
      if (!this.started || this.paused || this.traveling || this.orbitDrag || e.altKey || e.detail > 0) return;
      this.updateAim();
      this.pointerDowns++;
      if (this.weaponId === "bow") {
        if (this.beginDraw(false)) releaseArrow(this);
      } else {
        this.tryBasic();
      }
    });

    window.addEventListener("mouseup", (e) => {
      if (this.orbitDrag?.button === e.button) this.endOrbit();
      if (e.button !== 0 || !this.leftDown) return;
      this.leftDown = false;
      if (this.player.drawing) {
        point(e);
        this.updateAim();
        releaseArrow(this);
      }
    });

    canvas.addEventListener("wheel", (e) => {
      if (!this.started || this.paused || this.traveling) return;
      e.preventDefault();
      this.orbit.wheel(e.deltaY);
    }, { passive: false });

    document.getElementById("respawn-btn")!.addEventListener("click", () => void this.respawn());
    // 开始 / 继续 由 AuthUI 接管，这里不再重复绑定
  }

  private beginDraw(mouse: boolean) {
    const p = this.player;
    if (p.drawing || p.dead || !p.status.canAct || p.dashing || p.anim === "finish") return false;
    // 先按下的输入负责松弦，另一种输入不能重置蓄力或提前放箭。
    this.leftDown = mouse;
    p.drawing = true;
    p.drawT = 0;
    return true;
  }

  private tryBasic(pressed = true) {
    if (!pressed && !this.leftDown && !this.bufferedBasic) return;
    const p = this.player;
    if (p.dead || !p.status.canAct || p.dashing || this.weaponId === "bow") return;
    const recovery = Math.max(this.basicCd, p.anim === "thrust" || p.anim === "slam" || p.anim === "finish" ? p.animT : 0);
    if (recovery > 0) {
      // 只记一次真实点按，长按的逐帧重试不排队。
      if (pressed && recovery <= 0.15) this.bufferedBasic = true;
      return;
    }
    this.bufferedBasic = false;
    const def = WEAPONS[this.weaponId];
    // 只有真正出手了才走冷却，避免「收招未结束」时点击被白白吞掉
    if (!basicAttack(this)) return;
    this.attacks++;
    this.basicCd = def.interval / (1 + this.player.stats.haste);
  }

  private moveVector() {
    return this.orbit.direction(
      Number(this.keys.has("d")) - Number(this.keys.has("a")),
      Number(this.keys.has("w")) - Number(this.keys.has("s"))
    ).normalize();
  }

  /* ---------------- 流程 ---------------- */
  async start(load: boolean, save: SaveData | null = null, manualTime?: number) {
    if (this.started) return;
    this.started = true;
    this.paused = false;
    document.getElementById("start")!.classList.add("hidden");
    try {
      this.audio.init();
      this.audio.resume();
      this.audio.startAmbient();
    } catch (err) {
      console.warn("audio init failed", err);
    }

    if (load && save) {
      this.applyLoadedSave(save, manualTime);
    } else {
      newGameState();
      const starters = makeStarterItems();
      equipItem(0, starters[0]);
      equipItem(1, starters[1]);
      setActiveSlot(0);
      this.player.pos.copy(this.scenes.villageSpawn);
      this.player.facing = Math.PI;
      this.scenes.setScene("village");
      rpgStore.setState({ scene: "village" });
      this.player.equip(0, true, true);
      this.player.hp = this.player.maxHp;
      this.player.qi = this.player.maxQi;
      this.snapCamera();
    }

    this.ui.banner(sceneName(this.scenes.current), 2);
    this.refreshDummies();
    this.refreshResonance();
    this.clock.getDelta();
    this.panels.syncHud();
  }

  setDisplay(lowShadow: boolean, shake: number) {
    this.env.setShadowSize(lowShadow ? 1024 : 2048);
    this.shakeScale = shake;
    try {
      localStorage.setItem("jianghu.display", JSON.stringify({ lowShadow, shake }));
    } catch { this.toast("设置已生效，本机无法保存"); }
  }

  setCamera(preset: CameraPreset) {
    this.endOrbit();
    this.orbit.select(preset, this.player.facing);
    this.snapCamera();
  }

  private snapCamera() {
    this.shake = 0;
    const pos = this.player.pos;
    pos.y = this.scenes.groundAt(pos.x, pos.z);
    this.updateAim(0, true);
    this.scenes.sight.update(this.camera.position, this.player.pos, this.player.jumpY, 0);
  }

  /** 鼠标事件也可能在两帧之间出招，始终用本次操作的镜头和指针。 */
  private updateAim(dt = 0, snap = false) {
    const boss = this.enemies.boss;
    const inBattle = boss && boss.pos.distanceToSquared(this.player.pos) < TARGET_RANGE ** 2;
    const scale = (inBattle ? 1.16 : 1) * (this.previewMode ? 0.6 : 1);
    this.orbit.place(this.camera, this.player.pos, scale, dt, this.scenes.sight, snap);
    this.raycaster.setFromCamera(this.ndc, this.camera);
    this.aimPoint = hitGround(this.raycaster.ray, this.scenes, this.groundHit);
    if (!this.aimPoint || this.orbitDrag) return;
    const dx = this.aimPoint.x - this.player.pos.x, dz = this.aimPoint.z - this.player.pos.z;
    if (dx * dx + dz * dz > 1e-6) this.aimAngle = Math.atan2(dx, dz);
  }

  private clearCombat() {
    this.cancelInput();
    this.enemies.clear();
    this.projectiles.clear();
    this.loot.clear();
    this.endStealth();
    this.scheduler.clear();
    for (const mover of this.movers) mover.dispose?.();
    this.movers.length = 0;
    this.effects.clear();
    this.shake = this.hitstop = 0;
    this.clawHead.visible = false;
    this.chain.count = 0;
    if (this.player.weapon) this.player.weapon.group.visible = true;
    this.player.interruptAttack();
    this.player.dashing = 0;
    (this.player.rig.aura.material as THREE.Material).opacity = 0;
  }

  /** 场景切换（黑屏过渡，保留全部数据） */
  async travelTo(id: SceneId) {
    if (this.traveling || this.scenes.current === id) return;
    const from = this.scenes.current;
    this.traveling = true;
    this.cancelInput();
    this.panels.closeAll();
    await this.panels.fadeOut();

    this.clearCombat();

    this.scenes.setScene(id);
    const rp = rpgStore.getState();
    const known = rp.discoveredMaps ?? ["village"];
    const discovered = known.includes(id) ? known : [...known, id];
    rpgStore.setState({
      scene: id,
      discoveredMaps: discovered,
      ...(id === "canyon" ? { canyonUnlocked: true } : {}),
    });
    this.encounters.clear();
    // 出村 → 荒郊左下角；回村 → 牌坊内侧；峡谷 → 入口；峡谷回荒郊 → 古栈道
    const sp =
      id === "village" ? this.scenes.villageGateSpawn
      : id === "canyon"
        ? (from === "temple" ? this.scenes.canyonTempleGate : this.scenes.canyonSpawn)
      : id === "capital" ? this.scenes.capitalSpawn
      : id === "temple" ? this.scenes.templeSpawn
      : from === "canyon" ? this.scenes.wildCanyonGate
      : this.scenes.wildSpawn;
    this.player.pos.set(sp.x, 0, sp.z);
    this.player.facing = id === "village" ? 0 : Math.PI;
    this.player.dead = false;
    this.player.invuln = 1.6;
    this.player.status.clear();
    this.player.rig.root.rotation.z = 0;
    this.scenes.collision.resolve(this.player.pos, this.player.radius, false);
    this.snapCamera();

    if (id !== "village" && id !== "capital") this.enemies.setZones(this.scenes.zones);
    this.refreshDummies();

    this.panels.syncHud();
    this.autosave();
    await this.panels.fadeIn();
    this.ui.banner(sceneName(id), 1.8);
    this.traveling = false;
  }

  /* ---------------- 交互 ---------------- */
  private updateInteract() {
    this.nearInteract = null;
    const hint = this.ui.hintEl;
    const target = followUpTarget(this);
    hint.classList.toggle("combat", !!target);
    const enc = target ? null : this.encounters.prompt();
    this.nearEncounter = !!enc;
    if (target) {
      const time = (Math.ceil(target.time * 10) / 10).toFixed(1);
      hint.textContent = `[ F ] ${target.execute ? "破韧 · 处决" : "追击"}　${time}s`;
      hint.classList.add("show");
      return;
    }
    if (enc) {
      hint.textContent = `[ F ] ${enc.label}`;
      hint.classList.add("show");
      return;
    }
    let best = 99;
    for (const it of this.scenes.getInteractables()) {
      const d = Math.hypot(it.pos.x - this.player.pos.x, it.pos.z - this.player.pos.z);
      if (d <= it.radius && d < best) {
        best = d;
        this.nearInteract = it;
      }
    }

    if (this.nearInteract) {
      hint.textContent = `[ F ] ${this.nearInteract.label}`;
      hint.classList.add("show");
    } else if (this.loot.nearest) {
      hint.textContent = `[ F ] 拾取 ${this.loot.nearest.label}`;
      hint.classList.add("show");
    } else {
      hint.classList.remove("show");
    }
  }

  interact() {
    if (this.traveling || this.orbitDrag) return;
    const target = followUpTarget(this);
    if (target) return followUp(this, target.enemy, target.execute);
    if (this.encounters.interact()) return;
    if (this.nearInteract) {
      if (this.nearInteract.id.startsWith("gate-")) {
        this.toast(`${this.nearInteract.label} · 城门紧闭，暂不可通行`);
        return;
      }
      switch (this.nearInteract.id) {
        case "elder": this.panels.talkElder(); break;
        case "smith": this.panels.talkSmith(); break;
        case "forge": this.panels.openForge(); break;
        case "bounty": this.panels.openBounty(); break;
        case "forgeCapital": this.panels.talkMaster(); break;
        case "peddler": this.panels.talkPeddler(); break;
        case "innCapital": this.panels.talkInnkeeper(); break;
        case "escort": this.panels.talkEscort(); break;
        case "sage": this.panels.talkSage(); break;
        case "doctor": this.panels.talkDoctor(); break;
        case "coach": this.panels.talkCoach(); break;
        case "carter": this.panels.talkCarter(); break;
        case "arena": this.panels.talkArena(); break;
        case "carterVillage": this.panels.talkCarter(); break;
        case "groom": this.panels.talkCarter(); break;
        case "templeGate": this.panels.talkTempleGate(); break;
        case "toTemple": this.panels.confirmToTemple(); break;
        case "codex": this.panels.openCodex(); break;
        case "rest": this.panels.talkRest(); break;
        case "toWild": this.panels.talkPortal("wilderness"); break;
        case "toVillage": this.panels.talkPortal("village"); break;
        case "toCanyon": this.panels.talkPortal("canyon"); break;
        case "toWildFromCanyon": this.panels.talkPortal("wilderness"); break;
      }
      return;
    }
    this.loot.takeNearest();
  }

  /* ---------------- 数据 ---------------- */
  syncPlayerStats(full = false) {
    this.player.refreshStats();
    if (full) {
      this.player.hp = this.player.maxHp;
      this.player.qi = this.player.maxQi;
    }
  }

  private snapshot() {
    rpgStore.setState({ comboBest: this.combo.best, comboTotal: this.combo.total, rage: Math.round(this.rage) });
    return saveGame(this.scenes.current, this.player.pos, this.player.hp, this.player.qi);
  }

  autosave() {
    if (!this.started || !this.accountEmail || this.player.dead) return;
    const data = this.snapshot();
    if (!data || !saveMirror(this.accountEmail, data, "auto")) {
      this.toast("本机自动保存失败，请按 Esc 手动保存");
    }
  }

  /** 手动存档：写入当前账号的云端名籍 */
  async saveNow(manual = false) {
    const data = this.snapshot();
    if (!data) {
      this.toast("保存失败");
      return;
    }
    const local = saveMirror(this.accountEmail, data);
    try {
      await api.pushSave(data);
      this.toast(manual ? "进度已保存" : "已保存");
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "网络异常";
      this.toast(msg + (local ? "（已存本地镜像）" : "（本地保存也失败）"));
      if (!local) return;
    }
    rpgStore.setState({ savedAt: data.time, hasSave: true });
  }

  /** 把存档数据落进各系统（不涉及网络） */
  applyLoadedSave(raw: SaveData, manualTime?: number) {
    const data = migrateSave(raw);
    if (!data) {
      this.toast("存档格式异常，已跳过读取");
      return;
    }
    applySave(data, manualTime);
    this.clearCombat();

    this.player.status.clear();
    this.player.equip(data.active, true);
    this.player.hp = Math.min(data.hp, this.player.maxHp);
    this.player.qi = Math.min(data.qi, this.player.maxQi);
    this.player.pos.set(data.pos.x, 0, data.pos.z);
    this.player.dead = false;
    this.player.rig.root.rotation.z = 0;

    this.scenes.setScene(data.scene);
    this.encounters.clear();
    if (data.scene !== "village") this.enemies.setZones(this.scenes.zones);
    this.refreshDummies();
    const rp = rpgStore.getState();
    this.combo.best = rp.comboBest;
    this.combo.total = rp.comboTotal;
    this.rage = rp.rage;
    this.combo.reset(this);
    this.refreshResonance();
    this.snapCamera();
    this.panels.syncHud();
    this.clock.getDelta();
  }

  /** 从账号云端读档 */
  async loadNow(silent = false) {
    if (!silent) await this.panels.fadeOut();
    try {
      const res = await api.loadSave<SaveData>();
      if (!res.save) {
        const mirror = readMirror(this.accountEmail);
        if (mirror) {
          this.applyLoadedSave(mirror);
          this.toast("已读取本地镜像存档");
        } else {
          this.toast("尚未存入名籍，先按 Esc 保存一次");
        }
      } else {
        this.applyLoadedSave(res.save);
        saveMirror(this.accountEmail, migrateSave(res.save) ?? res.save);
        this.toast("已读取名籍存档");
      }
    } catch (err) {
      // 云端不通：退回当前账号的本地镜像
      const mirror = readMirror(this.accountEmail);
      if (mirror) {
        this.applyLoadedSave(mirror);
        this.toast("云端不可达 · 已读取本地镜像存档");
      } else {
        this.toast(err instanceof ApiError ? err.message : "读取失败，请检查网络");
      }
    }
    if (!silent) await this.panels.fadeIn();
  }

  async resetGame() {
    try {
      await api.deleteSave();
    } catch {
      this.toast("未能删除云端手动档，仅在本机重新开始");
    }
    clearSave();
    newGameState();
    const starters = makeStarterItems();
    equipItem(0, starters[0]);
    equipItem(1, starters[1]);
    setActiveSlot(0);
    this.player.dead = false;
    this.player.rig.root.rotation.z = 0;
    this.clearCombat();
    this.encounters.clear();
    this.rage = this.combo.best = this.combo.total = 0;
    this.combo.reset(this);
    this.player.status.clear();
    clearMirror(this.accountEmail);
    this.panels.closeAll();
    this.ui.hideDeath();
    this.scenes.setScene("village");
    rpgStore.setState({ scene: "village" });
    this.player.pos.copy(this.scenes.villageSpawn);
    this.player.equip(0, true, true);
    this.player.refreshStats();
    this.player.hp = this.player.maxHp;
    this.player.qi = this.player.maxQi;
    this.snapCamera();
    this.paused = false;
    this.clock.getDelta();
    this.ui.banner("初 入 江 湖", 2);
    this.panels.syncHud();
  }

  /* ---------------- 掉落 / 击杀 ---------------- */
  onEnemyKilled(e: Enemy) {
    const lvl = e.level ?? 1;
    const exp = e.elite ? 40 + lvl * 20 : 12 + lvl * 8;
    const gained = addExp(exp);
    this.showDamage(e.pos.clone().setY(1.8), `+${exp} 经验`, "exp");

    if (gained > 0) {
      this.player.refreshStats();
      this.player.hp = this.player.maxHp;
      this.player.qi = this.player.maxQi;
      const lv = rpgStore.getState().level;
      this.ui.banner(`LV.${lv} · 侠 名 更 盛`, 2.2);
      this.audio.pickup(4);
      this.effects.ring(this.player.pos, 0.5, 4.2, 0xffd166, 0.9);
      this.effects.spark(this.player.pos.clone().setY(1.2), 26, 0xffd166, 7, 0.9, 1.4);
      this.screenShake(0.4);
      this.toast("升级！属性点 +4 · 悟性 +1（C 属性 / K 心法）");
    }

    const target: QuestTarget | null =
      e.kind === "bandit" || e.kind === "brigand" ? "bandit" :
      e.kind === "wolf" ? "wolf" :
      e.elite ? "swordsman" : null;
    const completed = target && questKill(target);
    if (completed) {
      this.toast("任务目标已达成 · 回青溪村向村长复命");
      this.audio.pickup(2);
    }

    if (e.kind === "judge") {
      // 铁面判官：必掉稀有蓝品兵器 + 中阶强化石 + 悟性丹
      const item = makeItem(undefined, 2, lvl * 2 + 10);
      this.loot.spawn(e.pos.clone().add(new THREE.Vector3(0.9, 0, 0.6)), item);
      this.loot.spawnMaterial("stone", e.pos.clone().add(new THREE.Vector3(-0.9, 0, 0.8)), 3, "中阶玄铁 ×3");
      rpgStore.setState({ insightPoints: rpgStore.getState().insightPoints + 1 });
      this.showDamage(e.pos.clone().setY(3.4), "+1 悟性", "exp");
      this.ui.banner("黑 风 已 定", 2.2);
      this.toast("铁面判官伏诛 · 获得悟性丹（悟性 +1）· 按 K 修习心法");
      this.audio.pickup(4);
    } else {
      this.loot.rollDrops(e.pos.clone(), lvl, !!e.elite);
    }
    this.panels.syncHud();
    if (gained > 0 || completed || e.kind === "judge") this.autosave();
  }

  rollItem(force?: Rarity, guaranteed = false, level = 1): WeaponItem {
    return makeItem(undefined, force, level * 2 + (guaranteed ? 6 : 0));
  }

  onLoot(item: WeaponItem) {
    const r = RARITY[item.rarity];
    addToInventory(item);
    this.audio.pickup(item.rarity);
    this.toast(`${r.name} · ${item.name} 已入行囊 · 按 B 装备`);
    if (item.rarity >= 3) this.ui.banner(`${r.name} 现 世`, 1.8);
  }

  /** 双场景版本不启用 Boss */
  onBossHp(_ratio: number | null) {}

  onWeaponSwapped() {
    this.refreshResonance();
    this.ui.pulseSlot(this.player.activeSlot);
  }

  /* ---------------- 工具 ---------------- */
  togglePreview(): boolean {
    this.previewMode = !this.previewMode;
    this.player.preview = this.previewMode;
    this.enemies.setVisible(!this.previewMode);
    if (this.previewMode) this.player.facing = 0;
    return this.previewMode;
  }

  toggleOutline(): boolean {
    this.outlineOn = !this.outlineOn;
    this.player.setOutline(this.outlineOn);
    return this.outlineOn;
  }

  toast(msg: string) { this.ui.toast(msg); }
  showBanner(msg: string) { this.ui.banner(msg); }
  showDamage(pos: THREE.Vector3, text: string, cls: string) { this.ui.spawnFloater(pos, text, cls); }

  /** 踏雪无痕：闪避后的下一次攻击附迟缓与增伤 */
  armSnow() {
    if (this.player.consumeSnow()) this.snowArmed = true;
  }

  /** 取出并清空踏雪标记（首段命中生效） */
  consumeSnowStrike() {
    const v = this.snowArmed;
    this.snowArmed = false;
    return v;
  }

  /** 暴击判定：惊雷诀对眩晕/浮空目标追加暴击率 */
  rollCrit(e?: Enemy): boolean {
    let chance = this.player.stats.crit;
    if (e && (e.status.stunned || e.status.airborne)) {
      chance += thunderCrit(rpgStore.getState());
    }
    return Math.random() < Math.min(0.98, chance);
  }
  addHitstop(t: number) { this.hitstop = Math.max(this.hitstop, t); }
  screenShake(v: number) { this.shake = Math.min(1.6, Math.max(this.shake, v)); }

  /** 连携/势：给接下来 0.6s 内的攻击加伤害 */
  applyChainMul(mul: number) {
    const v = Math.max(1, Math.min(1.9, mul));
    this.dmgMul = v;
    this.scheduler.after(0.6, () => {
      if (this.dmgMul === v) this.dmgMul = 1;
    });
  }

  /** 重新判定双兵共鸣（换兵 / 装备后调用） */
  refreshResonance() {
    const st = gameStore.getState();
    const main = st.slots[st.active]?.weaponId ?? null;
    const off = st.slots[st.active === 0 ? 1 : 0]?.weaponId ?? null;
    this.resonance = resonanceOf(main, off);
    this.combo.windowBonus = this.resonance.windowBonus;
    this.player.refreshStats();
    this.ui.resonanceName(`${this.resonance.name}`);
  }

  /** 战意积累 */
  addRage(n: number) {
    if (this.player.dead || n <= 0) return;
    const before = this.rage;
    this.rage = Math.min(100, this.rage + n);
    if (before < 100 && this.rage >= 100) {
      this.toast("战意已满 · R 施展江湖绝学");
      this.panels.syncHud();
    }
  }

  /** 江湖绝学：一圈剑气，消耗满战意或 60 真气 */
  castArt(): boolean {
    const p = this.player;
    if (!spendSkill(this, "art")) return false;
    const useRage = this.rage >= 100;
    if (useRage) this.rage = 0;
    this.artCd = 9;
    p.invuln = Math.max(p.invuln, 0.5);
    this.bufferedBasic = false;
    p.startAnim("cast", 0.55);

    const radius = 6.4 * (1 + p.stats.area * 0.5);
    this.effects.ring(p.pos, 0.6, radius, 0xffd166, 0.7);
    this.effects.spark(p.pos.clone().setY(1.0), 34, 0xffd166, 10, 1.0, 1.8);
    this.effects.sweep(p.pos, p.facing, radius * 0.9, Math.PI * 1.5, 0xffcf87, 0.45);
    this.screenShake(0.85);
    this.audio.ultimate("blast");
    this.addHitstop(0.05);

    this.scheduler.after(0.12, () => {
      const base = WEAPONS[this.weaponId].dmg * this.weaponAtkMul;
      const dmg = (base * 3 * (1 + p.stats.atkMul) + p.stats.flatAtk * 3) * this.dmgMul;
      for (const e of this.enemies.alive()) {
        const d = Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z);
        if (d > radius + e.radius) continue;
        const dir = new THREE.Vector3(e.pos.x - p.pos.x, 0, e.pos.z - p.pos.z);
        if (dir.lengthSq() < 1e-4) dir.set(Math.sin(p.facing), 0, Math.cos(p.facing));
        this.enemies.damage(e, dmg, {
          crit: true,
          knock: 14,
          knockDir: dir.normalize(),
          stun: 1.2,
          poise: 70,
          armorBreak: 5,
          color: 0xffd166,
          shake: 0.5,
          hitstop: 0.04,
        });
      }
    });

    this.toast(useRage ? "江湖绝学 · 剑气纵横" : "江湖绝学 · 剑气纵横（耗真气）");
    this.ui.banner("江 湖 绝 学", 1.4);
    return true;
  }

  /** 练功木桩：村庄 3 具普通桩，天工城演武场 3 具试炼桩 */
  private refreshDummies() {
    this.enemies.removeDummies();
    if (this.scenes.current === "village") {
      for (const p of DUMMY_POINTS) this.enemies.spawnDummy(p.clone(), 0.62);
    } else if (this.scenes.current === "capital") {
      for (const d of CAPITAL_DUMMY_POINTS) {
        this.enemies.spawnDummy(new THREE.Vector3(d.x, 0, d.z), 0.62, d.kind);
      }
    }
  }

  /** 首领触发：黑风寨主（峡谷）/ 枯荣禅师（古刹，双阶段） */
  private checkBoss() {
    const e = this.enemies;
    if (e.boss || e.bossRespawnT > 0) return;
    const p = this.player.pos;
    if (this.scenes.current === "canyon" && Math.hypot(p.x - BOSS_POINT.x, p.z - BOSS_POINT.z) < 12) {
      e.spawnBoss(BOSS_POINT.clone(), 1);
      this.toast("黑风寨主 · 现身");
      return;
    }
    if (this.scenes.current === "temple" && Math.hypot(p.x - TEMPLE_BOSS_POINT.x, p.z - TEMPLE_BOSS_POINT.z) < 6) {
      e.spawnBoss(TEMPLE_BOSS_POINT.clone(), 1.2, "zen");
      this.toast("枯荣禅师 · 现身");
      this.ui.banner("枯 荣 禅 师", 2.2);
    }
  }
  hurtPlayer(amount: number, from?: THREE.Vector3, effects?: { stun?: number; knock?: number; slow?: number }) {
    const p = this.player;
    if (!p.takeDamage(amount, from)) return false;
    if (p.dead) return true;
    this.addRage(3);
    if (effects?.slow) p.status.apply("SLOW", { dur: effects.slow });
    if (effects?.stun) {
      p.status.apply("STUN", { dur: effects.stun, ignoreGuard: true });
      p.interruptAttack();
    }
    if (effects?.knock && from) {
      const dir = p.pos.clone().sub(from).setY(0);
      if (dir.lengthSq() > 1e-4) {
        p.status.apply("KNOCKBACK", { dur: effects.stun ? 0.3 : 0.4, dir, force: effects.knock });
      }
    }
    return true;
  }

  handPos() {
    const v = new THREE.Vector3();
    this.player.rig.handR.getWorldPosition(v);
    return v;
  }

  nearestEnemy(pos: THREE.Vector3, maxDist = 99): Enemy | null {
    let best: Enemy | null = null;
    let bd = maxDist;
    for (const e of this.enemies.alive()) {
      const d = Math.hypot(e.pos.x - pos.x, e.pos.z - pos.z);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  beginStealth(dur: number) {
    this.stealthActive = dur;
    this.stealthOn = true;
    this.player.setStealth(true);
    for (const e of this.enemies.alive()) {
      e.aggro = false;
      if (e.state === "windup" || e.state === "attack") e.state = "chase";
    }
    this.effects.ring(this.player.pos, 0.4, 4.5, 0x2b2b2b, 0.8);
  }

  endStealth() {
    if (!this.stealthOn) return;
    this.stealthOn = false;
    this.stealthActive = 0;
    this.player.setStealth(false);
    for (const e of this.enemies.alive()) e.aggro = true;
    this.effects.ring(this.player.pos, 0.3, 2.4, 0x8a8478, 0.5);
  }

  onPlayerDeath() {
    this.player.interruptAttack();
    this.paused = true;
    this.ui.banner("力 竭 倒 地", 2.5);
    this.screenShake(1.0);
    this.endStealth();
    setTimeout(() => {
      if (this.player.dead) this.ui.showDeath(0, 0);
    }, 1100);
  }

  async respawn() {
    this.ui.hideDeath();
    this.paused = false;
    const s = rpgStore.getState();
    rpgStore.setState({ exp: Math.max(0, Math.floor(s.exp * 0.9)) });
    this.player.dead = false;
    this.player.rig.root.rotation.z = 0;
    this.player.hp = this.player.maxHp;
    this.player.qi = this.player.maxQi;
    this.player.hurtT = 99;
    const home = s.homePoint ?? "village";
    this.player.pos.copy(home === "capital" ? this.scenes.capitalSpawn : this.scenes.villageSpawn);
    if (this.scenes.current !== home) {
      await this.travelTo(home);
    } else {
      this.snapCamera();
    }
    this.panels.syncHud();
  }

  private resize() {
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    this.composer.setSize(window.innerWidth, window.innerHeight);
  }

  /* ---------------- 主循环 ---------------- */
  update() {
    const raw = Math.min(0.05, this.clock.getDelta());
    let dt = raw;

    if (this.paused) {
      this.render();
      return;
    }

    if (this.hitstop > 0) {
      this.hitstop -= raw;
      dt = raw * 0.18;
    }

    this.time += dt;

    this.updateAim(raw);

    this.ultCd = Math.max(0, this.ultCd - dt);
    this.artCd = Math.max(0, this.artCd - dt);
    this.trailTimer = Math.max(0, this.trailTimer - dt);
    this.chainSwing = Math.max(0, this.chainSwing - dt);
    if (this.comboTimer > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) this.comboIdx = 0;
    }
    this.combo.update(dt, this);
    if (this.player.dead && this.combo.stacks > 0) this.combo.reset(this);
    if (tickBuffs(dt)) this.player.refreshStats();
    if (this.stealthActive > 0) {
      this.stealthActive -= dt;
      if (this.stealthActive <= 0) this.endStealth();
    }

    const move = this.moveVector();
    const moving = move.lengthSq() > 0.01;
    // 长按续招与单击一样，姿势和命中计时从同一帧开始。
    this.tryBasic(false);
    this.player.update(dt, move, this.aimAngle, moving);
    this.player.rig.root.updateMatrixWorld(true);

    this.scheduler.update(dt);
    this.stunHalos.begin();
    if (!this.previewMode) {
      this.enemies.update(dt);
      this.projectiles.update(dt);
    }
    if (this.player.status.stunned || this.player.status.airborne) {
      this.stunHalos.show(-1, this.player.pos, 2.15);
    }
    this.stunHalos.end();
    this.encounters.update(dt);
    if (this.scenes.current === "canyon" || this.scenes.current === "temple") this.checkBoss();
    this.ui.setEncounterMarker(this.encounters.markerText(), this.encounters.markerDistance());
    this.updateTargetBar();
    this.loot.update(dt);
    // update 可能追加下一段位移，留到下一帧再推进。
    for (let i = this.movers.length - 1; i >= 0; i--) {
      const m = this.movers[i];
      if (m.update(dt)) continue;
      m.dispose?.();
      this.movers.splice(i, 1);
    }

    this.updateClaw(dt);
    this.updateInteract();

    if (this.trailTimer > 0 || this.player.cutting) {
      const w = this.player.weapon;
      if (w) {
        const tipPos = new THREE.Vector3();
        if (this.weaponId === "claw" && this.clawVisible) tipPos.copy(this.clawPos);
        else w.tip.getWorldPosition(tipPos);
        this.trail.push(tipPos);
      }
    }

    this.effects.update(dt);
    this.env.update(dt);
    this.scenes.update(dt);

    this.shake = Math.max(0, this.shake - raw * 2.4);
    this.scenes.sight.update(this.camera.position, this.player.pos, this.player.jumpY, raw);

    this.ui.update(dt);
    this.panels.syncHud();
    this.fps = damp(this.fps, 1 / Math.max(raw, 0.0001), 3, raw);
    this.dbgT += raw;
    if (this.dbgT > 0.25 && this.dbgEl && !this.dbgEl.classList.contains("hidden")) {
      this.dbgT = 0;
      this.dbgEl.textContent =
        `fps ${this.fps.toFixed(0)}  atk ${this.attacks}  hit ${this.hits}  scene ${this.scenes.current}\n` +
        `wpn ${this.weaponId} +${this.weaponItem?.plus ?? 0}  anim ${this.player.anim}  cd ${this.basicCd.toFixed(2)}\n` +
        `pos ${this.player.pos.x.toFixed(1)}, ${this.player.pos.z.toFixed(1)}  enemies ${this.enemies.alive().length}  lv ${rpgStore.getState().level}\n` +
        `aggro ${this.enemies.aggroCount()}  near ${this.enemies.nearestDist().toFixed(1)}m  wolf ${this.enemies.wolfCount()}\n` +
        this.enemies.eliteDebug() + `\n` + this.enemies.nearDebug() + `\n` +
        `hero tris ${Math.round(this.player.rig.triangles)}\n` +
        this.scenes.selfTest();
    }
    this.render();
  }

  /** 精英 / 头目血条（含韧性） */
  private updateTargetBar() {
    let best: Enemy | null = null;
    let bd = TARGET_RANGE;
    for (const e of this.enemies.alive()) {
      if (!e.elite && !e.boss) continue;
      const d = Math.hypot(e.pos.x - this.player.pos.x, e.pos.z - this.player.pos.z);
      if (e.boss && d < TARGET_RANGE) { best = e; break; }
      if (d < bd) { bd = d; best = e; }
    }
    if (!best) {
      this.ui.hideTarget();
      return;
    }
    const name =
      best.boss && best.bossVariant === "zen" ? (best.phase === 2 ? "枯荣禅师 · 枯荣之怒" : "枯荣禅师 · 幽冥古刹") :
      best.boss ? "黑风寨主 · 峡谷之主" :
      best.kind === "bronze" ? "铜人 · 古刹护法" :
      best.kind === "judge" ? "铁面判官 · 峡谷头目" :
      best.kind === "crossbow" ? "峡谷弩手 · 精锐" : "叛逃刀客 · 精英";
    this.ui.updateTarget(
      name,
      best.hp / best.maxHp,
      best.maxPoise > 0 ? best.poise / best.maxPoise : 0,
      best.maxPoise > 0
    );
  }

  private updateClaw(dt: number) {
    const p = this.player;
    const hand = this.handPos();
    let clawTarget: THREE.Vector3 | null = null;

    if (this.chainSwing > 0) {
      const ang = this.time * 17;
      const st = p.stats;
      const r = WEAPONS.claw.range * 1.2 * (1 + (st.area + st.range) * 0.6);
      this.clawPos.set(
        p.pos.x + Math.sin(ang) * r,
        p.pos.y + 1.05,
        p.pos.z + Math.cos(ang) * r
      );
      this.clawVisible = true;
      clawTarget = this.clawPos;
    } else if (this.clawGrappleT > 0 && this.clawVisible) {
      this.clawGrappleT -= dt;
      clawTarget = this.clawPos;
    } else if (this.clawVisible) {
      this.clawPos.lerp(hand, 1 - Math.exp(-17 * dt));
      if (this.clawPos.distanceTo(hand) < 0.4) {
        this.clawVisible = false;
        this.clawPos.copy(hand);
      } else {
        clawTarget = this.clawPos;
      }
    }

    if (clawTarget && this.weaponId === "claw") {
      this.clawHead.visible = true;
      this.clawHead.position.copy(clawTarget);
      this.clawHead.rotation.y += dt * 9;
      const n = Math.min(this.chain.instanceMatrix.count, Math.max(2, Math.ceil(hand.distanceTo(clawTarget) / 0.135)));
      const d = this.chainDummy;
      const angle = Math.atan2(hand.z - clawTarget.z, clawTarget.x - hand.x);
      for (let i = 0; i < n; i++) {
        const t = i / (n - 1);
        d.position.copy(hand).lerp(clawTarget, t);
        d.position.y += Math.sin(t * Math.PI) * 0.12;
        d.rotation.set(i % 2 ? Math.PI / 2 : 0, angle, 0, "YXZ");
        d.scale.set(1.34, 0.86, 1);
        d.updateMatrix();
        this.chain.setMatrixAt(i, d.matrix);
      }
      this.chain.count = n;
      this.chain.instanceMatrix.needsUpdate = true;
    } else {
      this.clawHead.visible = false;
      this.chain.count = 0;
    }
  }

  private render() {
    if (this.shake <= 0 || this.shakeScale === 0 || this.paused) {
      this.composer.render();
      return;
    }
    // 震屏只平移渲染机位，不参与瞄准、移动和导览。
    const sh = this.shake ** 2 * this.shakeScale * 0.55 * Math.min(1, this.orbit.zoom);
    this.steadyEye.copy(this.camera.position);
    this.camera.position.x += rand(-sh, sh);
    this.camera.position.y += rand(-sh, sh) * 0.6;
    this.camera.position.z += rand(-sh, sh);
    this.composer.render();
    this.camera.position.copy(this.steadyEye);
    this.camera.updateMatrixWorld();
  }

  init() {
    this.ndc.set(0, 0);
    this.ui.update(0);
    const loop = () => {
      this.update();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}

export const gameSingleton = { current: null as Game | null };
