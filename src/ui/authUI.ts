import { api, ApiError, clearToken, hasToken, type User } from "../core/api";
import type { Game } from "../core/game";
import { fmtTime, readMirror, sceneName, type SaveData } from "../core/rpg";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

type AuthTab = "login" | "register" | "reset";
type CodeScope = "reg" | "reset";

const SCOPE_UI: Record<CodeScope, {
  email: string; code: string; err: string; btn: string; idle: string; purpose: "register" | "reset";
}> = {
  reg: { email: "reg-email", code: "reg-code", err: "reg-err", btn: "send-code", idle: "验证邮箱", purpose: "register" },
  reset: { email: "reset-email", code: "reset-code", err: "reset-err", btn: "reset-send", idle: "获取验证码", purpose: "reset" },
};

/** 启动页的账号门：注册（邮箱验证码）/ 登录 / 找回密码 */
export class AuthUI {
  private game: Game;
  private save: SaveData | null = null;
  private user: User | null = null;
  private counts: Record<CodeScope, number> = { reg: 0, reset: 0 };
  private timers: Record<CodeScope, number | null> = { reg: null, reset: null };
  private busy = false;

  constructor(game: Game) {
    this.game = game;
    this.bind();
    void this.boot();
  }

  /* ---------------- 启动 ---------------- */
  private async boot() {
    if (!hasToken()) {
      this.showAuth();
      return;
    }
    try {
      const user = await api.me();
      await this.afterAuth(user, true);
    } catch {
      clearToken();
      this.showAuth();
    }
  }

  private bind() {
    document.querySelectorAll<HTMLElement>(".auth-tab").forEach((tab) => {
      const which = (tab.dataset.tab as AuthTab) || "login";
      tab.addEventListener("click", () => this.switchTab(which));
    });

    $("form-login").addEventListener("submit", (e) => {
      e.preventDefault();
      void this.doLogin();
    });
    $("form-register").addEventListener("submit", (e) => {
      e.preventDefault();
      void this.doRegister();
    });
    $("form-reset").addEventListener("submit", (e) => {
      e.preventDefault();
      void this.doReset();
    });
    $("send-code").addEventListener("click", () => void this.sendCode("reg"));
    $("reset-send").addEventListener("click", () => void this.sendCode("reset"));
    $("forgot-btn").addEventListener("click", () => {
      // 把登录框里已填的邮箱带过去，省一次输入
      const typed = $<HTMLInputElement>("login-email").value.trim();
      if (typed && !$<HTMLInputElement>("reset-email").value.trim()) {
        $<HTMLInputElement>("reset-email").value = typed;
      }
      this.switchTab("reset");
    });
    $("back-login").addEventListener("click", () => this.switchTab("login"));
    $("logout-btn").addEventListener("click", () => void this.logout());
    $("start-btn").addEventListener("click", () => this.enter(false));
    $("continue-btn").addEventListener("click", () => this.enter(true));

    for (const id of ["reg-code", "reset-code"]) {
      $<HTMLInputElement>(id).addEventListener("input", (e) => {
        const el = e.target as HTMLInputElement;
        el.value = el.value.replace(/\D/g, "").slice(0, 6);
      });
    }
  }

  /* ---------------- 界面切换 ---------------- */
  private switchTab(which: AuthTab) {
    document.querySelectorAll<HTMLElement>(".auth-tab").forEach((t) => {
      t.classList.toggle("is-on", (t.dataset.tab as AuthTab) === which);
    });
    $("form-login").classList.toggle("hidden", which !== "login");
    $("form-register").classList.toggle("hidden", which !== "register");
    $("form-reset").classList.toggle("hidden", which !== "reset");
    this.setErr("login-err", "");
    this.setErr("reg-err", "");
    this.setErr("reset-err", "");
    const focus = which === "login" ? "login-email" : which === "register" ? "reg-email" : "reset-email";
    $<HTMLInputElement>(focus).focus();
  }

  private showAuth() {
    $("auth").classList.remove("hidden");
    $("start-actions").classList.add("hidden");
    $("account-bar").classList.add("hidden");
    $<HTMLInputElement>("login-email").focus();
  }

  private async afterAuth(user: User, loadSave: boolean) {
    this.user = user;
    this.game.accountEmail = user.email;
    $("auth").classList.add("hidden");
    $("account-bar").classList.remove("hidden");
    $("account-email").textContent = user.email;

    if (loadSave) {
      try {
        const res = await api.loadSave<SaveData>();
        this.save = res.save;
      } catch {
        this.save = null;
      }
    }
    this.refreshContinue();
    $("start-actions").classList.remove("hidden");
  }

  private refreshContinue() {
    const auto = readMirror(this.game.accountEmail, "auto");
    const latest = auto && (!this.save || auto.time > this.save.time) ? auto : this.save;
    const show = (id: string, name: string, save: SaveData | null) => {
      const btn = $(id);
      btn.classList.toggle("hidden", !save);
      btn.classList.toggle("ghost", save !== latest);
      if (save) {
        btn.textContent = `${name} · LV.${save.rpg?.level ?? 1}\n${sceneName(save.scene)} · ${fmtTime(save.time).slice(5)}`;
      }
    };
    show("continue-btn", "手动存档", this.save);
    show("recover-btn", "本机自动档", auto);
    $("recover-btn").onclick = () => {
      if (auto) void this.game.start(true, auto, this.save?.time ?? 0);
    };
    $("start-btn").textContent = latest ? "开始新游戏" : "踏 入 江 湖";
    $("start-btn").classList.toggle("ghost", !!latest);
  }

  private enter(load: boolean) {
    if (load && !this.save) return;
    if (!load && readMirror(this.game.accountEmail, "auto") &&
        !confirm("开始新游戏？下次自动保存将替换本机自动档，手动存档不变。")) return;
    void this.game.start(load, load ? this.save : null);
  }

  /* ---------------- 行为 ---------------- */
  private setErr(id: string, msg: string, ok = false) {
    const el = $(id);
    el.textContent = msg;
    el.classList.toggle("ok", ok);
  }

  private async sendCode(scope: CodeScope) {
    if (this.counts[scope] > 0) return;
    const ui = SCOPE_UI[scope];
    const email = $<HTMLInputElement>(ui.email).value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      this.setErr(ui.err, "请输入正确的邮箱地址");
      return;
    }
    const btn = $<HTMLButtonElement>(ui.btn);
    btn.disabled = true;
    btn.textContent = "发送中…";
    try {
      const r = await api.sendCode(email, ui.purpose);
      if (scope === "reg") $("code-field").classList.remove("hidden");
      const codeEl = $<HTMLInputElement>(ui.code);
      if (r.devCode) codeEl.value = r.devCode;
      codeEl.focus();
      this.setErr(
        ui.err,
        scope === "reg"
          ? `验证码已发送至 ${email}，10 分钟内有效`
          : `重置验证码已发送至 ${email}，10 分钟内有效`,
        true
      );
      this.startCountdown(scope, r.cooldown || 60);
    } catch (err) {
      btn.disabled = false;
      btn.textContent = ui.idle;
      this.setErr(ui.err, err instanceof ApiError ? err.message : "发送失败，请稍后再试");
    }
  }

  private startCountdown(scope: CodeScope, sec: number) {
    const ui = SCOPE_UI[scope];
    const btn = $<HTMLButtonElement>(ui.btn);
    this.counts[scope] = sec;
    const tick = () => {
      this.counts[scope]--;
      if (this.counts[scope] <= 0) {
        btn.disabled = false;
        btn.textContent = scope === "reg" ? "重新发送" : ui.idle;
        const t = this.timers[scope];
        if (t !== null) clearInterval(t);
        this.timers[scope] = null;
        return;
      }
      btn.textContent = `已发送 ${this.counts[scope]}s`;
    };
    const old = this.timers[scope];
    if (old !== null) clearInterval(old);
    this.timers[scope] = window.setInterval(tick, 1000);
  }

  private async doLogin() {
    if (this.busy) return;
    const email = $<HTMLInputElement>("login-email").value.trim();
    const pass = $<HTMLInputElement>("login-pass").value;
    if (!email || !pass) {
      this.setErr("login-err", "请输入邮箱与密码");
      return;
    }
    this.busy = true;
    const btn = $<HTMLButtonElement>("login-btn");
    btn.disabled = true;
    btn.textContent = "登 录 中…";
    try {
      const user = await api.login(email, pass);
      this.setErr("login-err", "");
      await this.afterAuth(user, true);
      this.game.toast(`江湖名籍 · ${user.email}`);
    } catch (err) {
      this.setErr("login-err", err instanceof ApiError ? err.message : "登录失败");
    } finally {
      this.busy = false;
      btn.disabled = false;
      btn.textContent = "登 录 江 湖";
    }
  }

  private async doRegister() {
    if (this.busy) return;
    const email = $<HTMLInputElement>("reg-email").value.trim();
    const code = $<HTMLInputElement>("reg-code").value.trim();
    const pass = $<HTMLInputElement>("reg-pass").value;
    const pass2 = $<HTMLInputElement>("reg-pass2").value;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return this.setErr("reg-err", "请输入正确的邮箱地址");
    if ($("code-field").classList.contains("hidden")) return this.setErr("reg-err", "请先点击「验证邮箱」获取验证码");
    if (!/^\d{6}$/.test(code)) return this.setErr("reg-err", "请输入 6 位数字验证码");
    if (pass.length < 8) return this.setErr("reg-err", "密码至少 8 位");
    if (pass !== pass2) return this.setErr("reg-err", "两次输入的密码不一致");

    this.busy = true;
    const btn = $<HTMLButtonElement>("register-btn");
    btn.disabled = true;
    btn.textContent = "注 册 中…";
    try {
      const user = await api.register(email, pass, code);
      this.setErr("reg-err", "");
      await this.afterAuth(user, true);
      this.game.toast(`名籍已立 · 欢迎少侠 ${user.email}`);
    } catch (err) {
      this.setErr("reg-err", err instanceof ApiError ? err.message : "注册失败");
    } finally {
      this.busy = false;
      btn.disabled = false;
      btn.textContent = "完 成 注 册";
    }
  }

  private async doReset() {
    if (this.busy) return;
    const email = $<HTMLInputElement>("reset-email").value.trim();
    const code = $<HTMLInputElement>("reset-code").value.trim();
    const pass = $<HTMLInputElement>("reset-pass").value;
    const pass2 = $<HTMLInputElement>("reset-pass2").value;

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) return this.setErr("reset-err", "请输入正确的邮箱地址");
    if (!/^\d{6}$/.test(code)) return this.setErr("reset-err", "请输入 6 位数字验证码，或先点「获取验证码」");
    if (pass.length < 8) return this.setErr("reset-err", "新密码至少 8 位");
    if (pass !== pass2) return this.setErr("reset-err", "两次输入的新密码不一致");

    this.busy = true;
    const btn = $<HTMLButtonElement>("reset-btn");
    btn.disabled = true;
    btn.textContent = "重 置 中…";
    try {
      const user = await api.resetPassword(email, pass, code);
      this.setErr("reset-err", "");
      $<HTMLInputElement>("reset-pass").value = "";
      $<HTMLInputElement>("reset-pass2").value = "";
      $<HTMLInputElement>("reset-code").value = "";
      await this.afterAuth(user, true);
      this.game.toast("密码已重置 · 已自动登录");
    } catch (err) {
      this.setErr("reset-err", err instanceof ApiError ? err.message : "重置失败，请稍后再试");
    } finally {
      this.busy = false;
      btn.disabled = false;
      btn.textContent = "重 置 密 码";
    }
  }

  private async logout() {
    await api.logout().catch(() => {});
    location.reload();
  }

  /* ---------------- 供游戏内调用 ---------------- */
  async refreshSave() {
    try {
      const res = await api.loadSave<SaveData>();
      this.save = res.save;
    } catch {
      /* 忽略 */
    }
    this.refreshContinue();
    return this.save;
  }
}
