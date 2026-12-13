/**
 * 账号 / 云存档 API 客户端
 * 所有请求走同源 /api（生产由 nginx 反代到 Node 服务；开发由 vite 代理）
 */

export interface User {
  id: number;
  email: string;
  createdAt: number;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const TOKEN_KEY = "jianghu_token";
let token: string | null = null;
try {
  token = localStorage.getItem(TOKEN_KEY);
} catch {
  token = null;
}

export function hasToken() {
  return Boolean(token);
}

export function clearToken() {
  token = null;
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* ignore */
  }
}

function setToken(t: string) {
  token = t;
  try {
    localStorage.setItem(TOKEN_KEY, t);
  } catch {
    /* ignore */
  }
}

interface ReqOpts extends Omit<RequestInit, "body" | "headers"> {
  body?: unknown;
  auth?: boolean;
}

async function req<T>(path: string, opts: ReqOpts = {}): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (opts.auth !== false && token) headers.Authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method || (opts.body === undefined ? "GET" : "POST"),
      headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
  } catch {
    throw new ApiError(0, "连接服务器失败，请检查网络");
  }

  let data: Record<string, unknown> | null = null;
  try {
    data = (await res.json()) as Record<string, unknown>;
  } catch {
    /* 非 JSON 响应 */
  }

  if (!res.ok || data?.ok === false) {
    if (res.status === 401) clearToken();
    const msg = (data?.error as string) || `请求失败（${res.status}）`;
    throw new ApiError(res.status, msg);
  }
  return data as T;
}

export interface SaveEnvelope<T> {
  save: T | null;
  updatedAt: number;
}

export const api = {
  /* ---- 账号 ---- */
  async sendCode(email: string, purpose: "register" | "reset" = "register") {
    return req<{ purpose: string; cooldown: number; ttl: number; delivered: boolean; devCode?: string }>(
      "/api/auth/send-code",
      { body: { email, purpose } }
    );
  },

  async register(email: string, password: string, code: string) {
    const r = await req<{ token: string; user: User }>("/api/auth/register", {
      body: { email, password, code },
    });
    setToken(r.token);
    return r.user;
  },

  /** 用邮箱验证码重置密码；成功后旧会话全部失效，这里换上新令牌 */
  async resetPassword(email: string, password: string, code: string) {
    const r = await req<{ token: string; user: User }>("/api/auth/reset-password", {
      body: { email, password, code },
    });
    setToken(r.token);
    return r.user;
  },

  async login(email: string, password: string) {
    const r = await req<{ token: string; user: User }>("/api/auth/login", {
      body: { email, password },
    });
    setToken(r.token);
    return r.user;
  },

  async me() {
    const r = await req<{ user: User }>("/api/auth/me");
    return r.user;
  },

  async logout() {
    try {
      await req("/api/auth/logout", { method: "POST" });
    } finally {
      clearToken();
    }
  },

  /* ---- 存档 ---- */
  loadSave<T>() {
    return req<SaveEnvelope<T>>("/api/save");
  },

  pushSave<T>(save: T) {
    return req<{ updatedAt: number }>("/api/save", { method: "PUT", body: { save } });
  },

  deleteSave() {
    return req("/api/save", { method: "DELETE" });
  },
};
