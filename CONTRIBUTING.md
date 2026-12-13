# 参与贡献

欢迎一起把《江湖·低多边形》做得更好。无论是修 bug、加招式、补场景，还是改文档，都很有价值。

## 本地跑起来

```bash
# 前端（游戏本体）
npm install
npm run dev            # http://127.0.0.1:5173

# 后端（账号 / 云存档，可选；不启动也能单机玩）
cd server
npm install
ALLOW_DEV_CODE=1 PORT=8788 node server.mjs
```

前端默认连 `127.0.0.1:8788`；只想单机试玩可以不起后端（会提示离线）。

## 提交前自检

```bash
npx tsc --noEmit       # 类型必须干净
npm run build          # 构建必须通过
```

改动涉及玩法时，请顺手在浏览器里跑一遍主要场景（青溪村 / 天工城 / 战斗 / 换兵连携）。

## 代码约定

- **零外部素材**：模型、贴图、音效一律程序化生成（`src/core/` 下的 builder / meshFactory）。不要引入图片、glb、音频文件。
- **复用现有构件**：新建筑请基于 `podium / pillar / brickWall / gableRoof` 等既有零件组合，保持风格统一。
- **碰撞与高度**：新加的建筑要同时给 `col.addBox / addCircle`，台基要登记到平台表（`CAPITAL_PLATFORMS` 或场景对应的 `groundAt` 数据）。
- **性能**：重复构件优先 `InstancedMesh`；合并屋顶用 `mergeGeometries`，并记得 `frustumCulled = false`。
- 注释只写关键逻辑，命名用英文，UI 文案用中文。

## 分支与提交

- 分支：`feat/xxx`、`fix/xxx`、`docs/xxx`
- 提交信息建议：`feat: 天工城水车加入水斗与支架` / `fix: 镖局围墙碰撞被旋转两次`
- 一个提交只做一件事，能独立编译通过。

## 提 PR

1. Fork 后从 `main` 切分支
2. 说明改了什么、为什么改、怎么验证（截图更好）
3. 确认 `tsc` 与 `build` 都通过

## 不要提交的东西

`.gitignore` 已覆盖，请勿强行 `git add -f`：

- `node_modules/`、`dist/`
- `server/data/*.db`（含真实账号，**绝对不能上传**）
- `.env` / 任何密钥、SMTP 授权码
- `.workbuddy/`（个人工作区记录）

## 安全问题

发现漏洞请开 issue 时不要贴敏感细节，或用私密渠道联系维护者。
