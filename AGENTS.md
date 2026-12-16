# AGENTS.md — CloudNine 开发须知

自托管单用户云桌面（Win11 风格）：`client/` 是 React 18 + Vite 前端，`server/` 是 Node.js + Express + ws 后端（PTY 终端用 node-pty）。面向 Agent 的说明，人类文档见 `README.md`、`docs/deploy.md`、`docs/testing.md`。

## 第一次上手

云电脑（Linux 沙箱）上的固定工作目录：`/workspace/cloudnine`；目录不存在就按下面重新克隆。

```bash
git clone https://github.com/bytesfloow/cloudnine.git
cd cloudnine
npm run install:all   # 安装 server/ 和 client/ 依赖（node-pty 会编原生模块）
npm run build         # 构建前端到 client/dist
npm run dev:server    # 后端 :8480，开发时配合 npm run dev:client（:5173）
```

## 测试

- 改完推之前跑 `npm run test:fast`（core + dev-plugin + openwith，共约 649 个断言，约 12 分钟，放后台跑）
- 合之前跑 `npm test`；分组和排障见 `docs/testing.md`
- UI 套件需要 Chrome + `puppeteer-core`，找不到会直接跳过（显示“跳过”而非通过）
- **云电脑（Linux 沙箱）上**：Chromium 在 `/usr/local/bin/chromium`；`puppeteer-core` 需要自己装到 `/workspace/.uitest`（目录名以点开头时先手写一个合法 name 的 `package.json`，再 `npm install puppeteer-core`），然后：
  ```bash
  CLOUDNINE_TEST_CHROME=/usr/local/bin/chromium CHROME_PATH=/usr/local/bin/chromium \
  PUPPETEER_CORE=/workspace/.uitest/node_modules/puppeteer-core npm run test:fast
  ```
- 测试会把大量截图留在 `shots/`（可达 10GB+）和临时数据 `testroot/`，跑完记得删掉；两者都在 `.gitignore` 里，别提交

## 部署

- 目标：用户自有的 Linux 服务器（systemd + nginx）。**主机 IP、SSH 用户名、私钥一律不入库、不写进本文件**；私钥由用户在会话中提供后存进加密 secret，用时才解出到临时 0600 文件，用完即删。
- 流程：本地 `npm run test:fast` 通过 → commit + push 到 `main` → 在云电脑上执行 `python3 scripts/deploy_cloudnine.py --host <IP> --user <user> --key <临时私钥> --skip-smoke`（远端已初始化的单账号实例无法走默认冒烟登录，功能回归由本地测试保证）→ 确认健康检查通过
- 脚本内部：目标机 `git fetch` → checkout main → `npm ci` → 构建前端 → 重启 `cloudnine` → 查 `/api/state`，任一步失败自动回滚到上一个 commit
- `scripts/bootstrap.sh` 只在首次部署（空服务器）时通过 `--bootstrap` 触发

## 约定

- 不提交：`node_modules/`、`client/dist/`、`server/data/`、`testroot/`、`shots/`、`.secrets/`、`*.env`
- 提交信息沿用现有风格：`feat(scope): 中文描述` / `fix(ui): ...` / `docs(ui): ...`
- UI 改动前先看 `docs/ui-token-system.md` 和 `docs/design/`；交互规范在 `docs/win11-interaction-spec.md`
- 每完成一个改动 → 跑 `npm run test:fast` → commit → push 到 `main`；代码只以 GitHub 为准，不要在资料空间或临时目录留项目副本
- 不要把任何 token、密码写进仓库文件、脚本、明文配置或提交历史；用户提供的 GitHub 写权限 token 存到 secret 里，用完不落盘
