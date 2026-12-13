import "./style.css";
import { Game } from "./core/game";
import { AuthUI } from "./ui/authUI";

// 运行时错误落到标题栏，便于快速定位
window.addEventListener("error", (e) => {
  console.error("[jianghu]", e.error ?? e.message);
  document.title = `ERR ${e.message}`;
});
window.addEventListener("unhandledrejection", (e) => {
  console.error("[jianghu]", e.reason);
  document.title = `REJ ${String(e.reason)}`;
});

const game = new Game();
game.init();
// 账号门：登录 / 注册（邮箱验证码）
const auth = new AuthUI(game);

// 开发辅助：暴露实例便于调试
(window as unknown as { __jianghu: Game; __auth: AuthUI }).__jianghu = game;
(window as unknown as { __jianghu: Game; __auth: AuthUI }).__auth = auth;
