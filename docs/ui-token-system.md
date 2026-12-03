# 全站设计令牌系统 · R1（Finder 为唯一基准）

| 项目 | 值 |
| --- | --- |
| 分支 / worktree | `fix/ui-token-r1` · `C:\Users\zhl\Desktop\workspace\cn-wt\token` |
| 基准 | 文件管理器 Finder（`client/src/styles/finder.css` 的 `--fm-*` 设计稿实测值） |
| 令牌文件 | `client/src/styles/tokens.css`（全站唯一来源，`index.css` 第一个导入） |
| 本次范围 | 窗口外壳、对话框/确认框、右键菜单、搜索面板、开始菜单、托盘/通知/传输弹层、Finder 令牌收编 |
| 不在范围 | 窗口几何/吸附/视口回收（SHELL-04/07）、应用内容区重排、字体家族切换、部署 |

---

## 0. 结论

- 原来并存的三套表面（外科室冷白 `#FFFFFF/#F3F3F3/#202020`、Finder 暖纸 `#F4F1EC`、菜单暖色半透明）收敛为 **一套 `--ui-*` + 三级材质**。
- 共定义 **84 个 `--ui-*` 变量**（R1 78 + R2 6；亮/暗同名成对；含 49 个颜色/材质、10 个字号行高、7 个间距、5 个圆角、7 个高度、2 个动效、3 个阴影、1 个字体栈）。
- 两个强调蓝合并为 Finder 的 `#2F6BFF` 系：实心 `#2C66FA`（白字 4.79:1）、描边/焦点 `#2F6BFF`、浅底文字 `#1B50D8`（AA）。
- 菜单层统一为 **不透明浮层**（`#FFFCF8 / #2E2B26`，r12，无 `backdrop-filter`）；只有窗口 / 面板 / 菜单三层材质，组件不再自己写半透明。
- 控件统一 **32 高 / r6**，行 **36 / r8**，面板 **r12**，窗口 **r16**。
- 对话框补上 **焦点 trap + Esc + 焦点归还 + 背景 inert**；桌面 `overflow: clip`，**不可再滚动 72px**。
- Finder 自身几何、布局、表面 0 差异；像素差异仅来自本轮要求的对比度文字修正（详见 §5）。

---

## 1. 令牌层（tokens.css）

### 1.1 三级材质（只允许这三层）

| 层 | token | 亮色 | 暗色 | 用途 |
| --- | --- | --- | --- | --- |
| 窗口 | `--ui-window` | `#F4F1EC` | `#23211D` | 窗口底 |
| 窗口 | `--ui-chrome` | `#EFEBE4` | `#2A2723` | 标题栏 / 状态栏 |
| 窗口 | `--ui-bar` | `#EDE9E2` | `#2A2723` | 工具栏 |
| 窗口 | `--ui-content` | `#F8F6F2` | `#1C1B18` | 内容区 / 卡片底 |
| 面板 | `--ui-panel` | `#E8E4DC` | `#252320` | 侧栏 / 面板 / 凹槽 |
| 菜单 | `--ui-menu` | `#FFFCF8` | `#2E2B26` | 右键菜单 / 对话框 / 开始菜单 / 托盘弹层 / Toast / 工具提示 |

菜单层不透明：`--ui-menu-blur: none`；`background: var(--ui-menu)`，全站 0 处 `backdrop-filter`。

### 1.2 颜色 / 描边 / 文字

| token | 亮色 | 暗色 | 说明 |
| --- | --- | --- | --- |
| `--ui-stroke` | `#DDD8CF` | `#3A3630` | 常规描边 |
| `--ui-stroke-2` | `#C9C3B8` | `#524D45` | 强描边 |
| `--ui-window-line` | `rgba(20,16,10,.12)` | `rgba(255,255,255,.08)` | 窗口 1px 细线 |
| `--ui-menu-line` | `rgba(28,25,21,.12)` | `rgba(255,255,255,.10)` | 菜单内分隔线 |
| `--ui-text` | `#1C1915` | `#F3F0EA` | 正文 |
| `--ui-text-2` | `#5E594F` | `#B4AFA6` | 次级 |
| `--ui-text-3` | `#6A6357` | `#9C968B` | 三级 / 占位 / 禁用菜单项（本轮对比度修正） |
| `--ui-text-dis` | `#B0AAA0` | `#6A655C` | 真正禁用态（WCAG 豁免） |
| `--ui-accent` | `#2F6BFF` | `#5B8AFF` | 描边 / 焦点 / 选中线 |
| `--ui-accent-solid` | `#2C66FA` | `#5B8AFF` | 实心按钮 |
| `--ui-accent-text` | `#1B50D8` | `#7AA0FF` | 浅底上的强调文字 |
| `--ui-accent-hover` | `#1F5AE8` | `#7AA0FF` | 悬停 |
| `--ui-accent-press` | `#1849C9` | `#3D74F0` | 按下 |
| `--ui-on-accent` | `#FFFFFF` | `#0B1020` | 实心强调底上的字 |
| `--ui-accent-soft` | `#E8EEFF` | `#1C2C56` | 选中 / 淡底 |
| `--ui-hover / --ui-active / --ui-press` | `rgba(28,25,21,.055/.08/.1)` | `rgba(243,240,234,.06/.08/.1)` | 三态灰阶 |
| `--ui-danger / -solid` | `#C43C2C` | `#E06A5C` / 实心 `#C43C2C` | 危险色 |
| `--ui-danger-text` | `#B33424` | `#F08A7C` | 浅/深底上的危险文字 |
| `--ui-danger-soft` | `#F8E8E5` | `#3A2420` | 危险淡底 |
| `--ui-ok / -soft` | `#1B6E30` / `#E6F4EA` | `#5BB56F` / `#24382B` | 成功 |
| `--ui-warn / -strong / -soft` | `#8A5A00` / `#B45309` / `#FDF3E0` | `#E0A85A` / `#FFB066` / `#3A3126` | 提醒 |
| `--ui-badge-bg / -fg` | `#2F6BFF` / `#FFFFFF` | 同左 | 计数徽标（两套主题同值） |
| `--ui-danger-dot` | `#FF99A4` | `#FF99A4` | 任务栏未读点（深 navy 上 ≥7.9:1） |
| `--ui-scrim` | `rgba(0,0,0,.32)` | `rgba(0,0,0,.55)` | 模态遮罩 |
| `--ui-scrollbar` | `rgba(28,25,21,.28)` | `rgba(243,240,234,.28)` | 滚动条 |

### 1.3 几何 / 字号 / 间距 / 动效

| 类别 | token | 值 |
| --- | --- | --- |
| 圆角 | `--ui-r-ctl` / `-row` / `-cell` / `-panel` / `-window` | 6 / 8 / 10 / 12 / 16 |
| 高度 | `--ui-ctl-h` / `-row-h` / `-title-h` / `-status-h` | 32 / 36 / 48 / 36 |
| 紧凑控件 | `--ui-ctl-h-sm` | 24（内联重命名） |
| 显式紧凑档 | `--ui-control-sm` / `--ui-control-sm-lh` | 26 / 18（`.btn-small` / `.btn-icon`，r6） |
| 字号 | `--ui-fs-12…20` | 12 / 13 / 14 / 16 / 20 |
| 行高 | `--ui-lh-12…20` | 16 / 20 / 22 / 24 / 28 |
| 间距 | `--ui-sp-1…8` | 4 / 8 / 12 / 16 / 20 / 24 / 32 |
| 动效 | `--ui-dur` / `--ui-ease` | 140ms / `cubic-bezier(.2,.8,.2,1)` |
| 阴影 | `--ui-shadow-window` / `-window-focus` / `-menu` | Finder 窗口阴影 / 更深一档 / 菜单 0 12 32 + 0 2 8 |
| 字体 | `--ui-font` | Finder 字体栈（本轮只定义，未切外壳，见 §8） |

---

## 2. 旧变量 → 新 token 映射

`base.css` 保留旧名作为别名（应用内容区不改一行也能吃到新令牌）：

| 旧变量 | 新 token | 备注 |
| --- | --- | --- |
| `--bg` / `--win-bg` | `--ui-window` | 窗口底 / 页面底 |
| `--bar-bg` | `--ui-chrome` | 标题栏 / 工具栏 |
| `--panel-bg` | `--ui-content` | 卡片 / 内容区 |
| `--sidebar-bg` | `--ui-panel` | 侧栏 / 面板 |
| `--menu-bg` / `--menu-surface` | `--ui-menu` | 菜单层（去半透明） |
| `--line` / `--win-border` | `--ui-stroke` | 描边（窗口细线单独用 `--ui-window-line`） |
| `--text` / `--text-2` / `--text-3` | `--ui-text` / `-text-2` / `-text-3` | 三级文字 |
| `--hover` / `--active` / `--pressed` | `--ui-hover` / `-active` / `-press` | 状态叠加 |
| `--accent` | `--ui-accent-solid` | 实心填充 |
| `--accent-text` | `--ui-accent-text` | 浅底强调文字 |
| `--accent-hover` / `-active` | `--ui-accent-hover` / `-press` | |
| `--accent-soft` / `-solid` | `--ui-accent-soft` / `-soft-solid` | |
| `--danger` / `-active` / `-text` / `-soft` | `--ui-danger-solid` / `-hover` / `-danger-text` / `-danger-soft` | |
| `--ok` / `-soft`；`--warn*` | `--ui-ok` / `-ok-soft`；`--ui-warn*` | |
| `--radius-ctl` / `--radius-menu` / `--radius-win` | `--ui-r-ctl` / `--ui-r-panel` / `--ui-r-panel` | 窗口外壳显式 `--ui-r-window` |
| `--shadow-win` / `--shadow-menu` / `--shadow-modal` | `--ui-shadow-window` / `--ui-shadow-menu` / `--ui-shadow-menu` | 对话框 = 菜单层阴影 |
| `--shadow-win-focus` | 保持旧值 | 仅 Finder 聚焦态仍用它（Finder 像素锁），普通窗口走 `--ui-shadow-window-focus` |
| `--cap-glyph` | `--ui-text-2` | 窗口控制按钮 |
| Finder `--fm-title/bar/sidebar/content/surface/flyout/foot` | `--ui-chrome/bar/panel/content/window/menu/chrome` | Finder 自身值不变 |
| Finder `--fm-stroke*` / `-text*` / `-accent*` / `-danger*` / `-sel*` / `-hover` / `-press` / `-r-*` / `-sp-*` / `-fs-*` / `-lh-*` / `-dur` / `-ease` / `-shadow-*` | 对应 `--ui-*` | 一一别名 |
| Finder `--fm-text-3` | `--ui-text-3` | **有意修正**：3.44 → 5.50:1 |
| Finder `--fm-accent-text`（新增） | `--ui-accent-text` | toast 操作文字 4.40 → 6.45:1 |

---

## 3. 已迁移 surface

| surface | 迁移内容 |
| --- | --- |
| 窗口外壳 | `--ui-window / chrome / window-line / shadow-window`；标题栏 48、左对齐 16/600 + 22px 应用图标、控制 28×28 r8 gap4；窗口 r16；最大化 0 圆角/无外阴影；普通窗口聚焦阴影改用 `--ui-shadow-window-focus` |
| 所有对话框 / 确认框 | 菜单层表面、r12、标题 16/600、输入/按钮 32/r6、按钮 14/500；初始焦点在对话框容器，鼠标/程序化打开无按钮焦点环，Tab 时 1px `:focus-visible` 细环（offset 2） |
| 所有右键 / 上下文菜单 | 菜单层表面、r12、行 36/r8/13、禁用项 `--ui-text-3`、危险项 `--ui-danger-text`、移除 `backdrop-filter` |
| 搜索面板 | 开始菜单搜索区：32/r6、3px 焦点环、结果行 36/r8；Finder 内搜索保持像素不变，只走令牌别名 |
| 任务栏弹层 | 开始菜单、托盘弹层、通知中心、传输入口：r12 菜单层、系统条按钮 32/r6、通知行 13/r8、未读点亮红 |
| Toast / 工具提示 | 菜单层表面 + r12 / r8；对比度按新令牌 |
| 传输面板 / 设置窗口 | 窗口外壳与共享控件随令牌变暖；内容区 CSS 未重排（下一批） |
| Finder 自身 | 令牌改为 `--ui-*` 别名；修复重命名输入框被全局 `input:focus` 覆盖、失焦控制按钮被 45% 灰覆盖；`--fm-text-3` 对比度修正 |

---

## 4. 控件规格统一

| 控件 | 改前 | 改后 |
| --- | --- | --- |
| 窗口标题栏 | 39px；13/600 居中；控制 46×38 直角 | 48px；16/600 左对齐 + 22px 图标；控制 28×28 r8 gap4 |
| 窗口圆角 | 8px | 16px（最大化 0） |
| 按钮 | 28 高 / r4 / 12.5px | 32 高 / r6 / 13px（对话框动作 14/500） |
| 输入框 | 35 高 / r4 | 32 高 / r6 / 3px 焦点环 |
| 菜单行 | 36 / r8 / 13 | 36 / r8 / 13（面板 r12，不透明） |
| 开始菜单搜索 | 36 / r4 / 2px 环 | 32 / r6 / 3px 环 |
| 托盘弹层 / 通知 | r8 / 12.5px | r12 / 13px；通知行 r8 |
| 登录主按钮 | 36 高 / r0 | 32 高 / r6 / 14px |
| 紧凑按钮 `.btn-small` | 26 高 / r4 / 12px（隐式例外） | 26 高 / r6 / 12px + 行高 18（`--ui-control-sm` 显式紧凑档） |
| 对话框按钮焦点环 | 自动聚焦取消 → 2px 实线环 | 初始焦点容器；鼠标/程序化无环；Tab 时 1px ring + offset 2 |

---

## 5. 对比度修正表

| 位置 | 改前 | 改前对比度 | 改后 | 改后对比度 | 口径 |
| --- | --- | --- | --- | --- | --- |
| Finder 列头（12/500） | `#8A847A` on `#F8F6F2` | **3.44:1** | `#6A6357` on `#F8F6F2` | **5.50:1** | 正文 AA 4.5 |
| Finder 搜索占位 / 三级文字 | `#8A847A` on `#F8F6F2` | **3.44:1** | `#6A6357` on `#F8F6F2` | **5.50:1** | 正文 AA 4.5 |
| Finder 暗色三级文字 | `#8A847A` on `#2E2B26` | **3.80:1** | `#9C968B` on `#2E2B26` | **4.80:1** | 正文 AA 4.5 |
| 菜单禁用项（原半透明底） | `#6F6F6F` on ≈`#DCDCDC` | **3.66:1** | `#6A6357` on `#FFFCF8` | **5.81:1** | 正文 AA 4.5 |
| 对话框 / 登录主按钮 | `#FFFFFF` on `#0A7CFF` | **3.93:1** | `#FFFFFF` on `#2C66FA` | **4.79:1** | 正文 AA 4.5 |
| 浅底强调文字（链接 / 激活） | `#0A7CFF` on `#F4F1EC` | **3.99:1** | `#1B50D8` on `#F4F1EC` | **5.85:1** | 正文 AA 4.5 |
| Finder toast 操作 | `#2F6BFF` on `#FFFCF8` | **4.40:1** | `#1B50D8` on `#FFFCF8` | **6.45:1** | 正文 AA 4.5 |
| 任务栏未读点（浅色） | `#C0271C` on `#0C213C` | **2.73:1** | `#FF99A4` on `#0C213C` | **7.97:1** | 非文本 UI 3:1 |
| 暗色主按钮 | `#FFFFFF` on `#0A6EE0` | 4.86:1 | `#0B1020` on `#5B8AFF` | 5.88:1 | 正文 AA |
| Finder 重命名聚焦边框/环 | `#0A7CFF` + `rgba(10,124,255,.12)` r4 | 非文本 3.93:1 | `#2F6BFF` + `#E8EEFF` r6 | 非文本 4.40:1 | 非文本 UI 3:1；框内文字 16.9:1 |

> Finder 重命名的「#0A7CFF」是外壳令牌泄漏（SHELL-23）：本轮把边框/环/圆角/文字色按 Finder 设计稿钉回；环是非文本指示器，按 3:1 口径达标。

---

## 6. Finder 前后像素 diff

采集：1440×900、deviceScaleFactor 2、同一套种子文件、Finder 图标视图、同窗口几何；截图为 Finder 窗口元素（2320×1440 像素）。

| 主题 | 总像素 | 差异像素 | 占比 | 差异 >8 | 差异 >32 | 尺寸变化 |
| --- | --- | --- | --- | --- | --- | --- |
| 浅色 | 3,340,800 | 1,797 | 0.054% | 1,536 | 1,025 | 2320×1440 → 2320×1440（0） |
| 深色 | 3,340,800 | 1,798 | 0.054% | 1,547 | 595 | 2320×1440 → 2320×1440（0） |

- **几何 / 布局 / 表面 / 圆角 / 阴影 0 差异**（窗口尺寸、图标网格、行列位置、表面色值全部一致）。
- 差异来自两处，且都是有意变更：
  1. **对比度修正**：三级文字 `#8A847A → #6A6357`（搜索占位、次级说明、面包屑分隔等字形像素）；
  2. **动态内容**：侧栏底部「存储空间 / 可用」数字在两次截图之间随磁盘空间变化（不是样式）。
- 剔除侧栏存储条动态区域后：浅色 **1,110 px（0.033%）**、深色 **1,104 px（0.033%）**；其余为文字抗锯齿与上述对比度修正。
- 差异热力图：`shots/ui-token-r1/finder-diff-light.png` / `-dark.png`；原始统计 `finder-pixel-diff.json`。

---

## 7. 行为修复

| 项 | 修复 |
| --- | --- |
| 对话框焦点 trap（SHELL-05） | 打开时焦点移到对话框容器（表单落到第一个输入），不预选「取消」；Tab / Shift+Tab 在 `[role=dialog]` 内循环；Esc 关闭；关闭后焦点还给触发者；背景 `.desktop` 加 `inert` + `aria-hidden`。实测 Tab×10 / Shift+Tab×8 全部在对话框内，序列为 `输入框 → 取消 → 好 → 输入框…`，不会到背景 −□✕ / 任务栏。 |
| 对话框焦点环抢重点 | 取消按钮只在键盘 `:focus-visible` 时出现 1px 细环（offset 2）；鼠标打开时初始焦点在容器，取消无环，主按钮仍是唯一强调。深色环色 `#5B8AFF`。 |
| 桌面可被滚走（SHELL-06） | `.desktop` 与 `.wallpaper` 改 `overflow: clip`；`scrollTop=72` 后仍为 0，`scrollHeight=clientHeight=900`，任务栏 top=852 贴底。 |

---

## 8. 验收结果

| 项 | 结果 |
| --- | --- |
| 快速回归 | **601/601**（core 506 + dev-plugin 36 + openwith 59） |
| finder-toolbar | **210/210** |
| desktop | **69/69** |
| 本地行为验收 | **22/22**（冷启动旅程、焦点 trap、鼠标打开无环 / Tab 1px 环、桌面滚动、菜单/对话框/开始菜单/托盘规格、重命名令牌、亮暗对比度） |
| 冷启动 + 全新浏览器 profile | 登录 → Finder → 新建文件夹对话框 → 桌面右键 → 切深色；无新控制台报错（仅 favicon 404） |
| 背景模糊扫描 | 运行时 0 元素、打包 CSS 0 处 `backdrop-filter` |
| 构建 | `vite build` 通过 |

> 测试断言同步更新了 8 条旧规格断言（菜单半透明/浊化 → 不透明浮层、控件 4px → 6px、通知/开始菜单/铭牌 8px → 12px）；另有一处离屏按钮点击改用 DOM click。用例条数不变。

---

## 9. 截图索引（`shots/ui-token-r1/`，gitignored）

每组为「改前 | 改后」并排、deviceScaleFactor 2（原始 2x 像素）：

| 文件 | surface |
| --- | --- |
| `pairs/window-shell-{light,dark}-2x.png` | 窗口外壳（设置 + Finder） |
| `pairs/dialog-delete-{light,dark}-2x.png` | 删除确认 |
| `pairs/dialog-password-{light,dark}-2x.png` | 修改密码 |
| `pairs/menu-desktop-{light,dark}-2x.png` | 桌面右键 |
| `pairs/menu-folder-{light,dark}-2x.png` | 文件夹右键 |
| `pairs/startmenu-{light,dark}-2x.png` | 开始菜单 |
| `pairs/search-panel-{light,dark}-2x.png` | 搜索面板（结果列表） |
| `pairs/tray-popover-{light,dark}-2x.png` | 托盘弹层（通知空态） |
| `pairs/notification-center-{light,dark}-2x.png` | 通知中心（含一条通知） |
| `pairs/transfers-{light,dark}-2x.png` | 传输面板 |
| `pairs/finder-icons-{light,dark}-2x.png` | Finder 图标视图（像素锁） |
| `pairs/finder-list-{light,dark}-2x.png` | Finder 列表视图（列头对比度） |
| `focus-ring-{light,dark}-2x.png` | 鼠标打开（无环） / Tab 到取消（1px 环）并排 |
| `focus-ring-before-{light,dark}.png` | 修复前（自动聚焦取消，2px 环）留档 |
| `finder-diff-{light,dark}.png` | Finder 像素差异热力图 |
| `finder-pixel-diff.json` / `verify.json` | 原始统计 |

原始单张图在 `raw/before/`、`raw/after/`。

---

## 10. 第二批建议（未在本批做）

1. **应用内容区**：设置 / 传输 / 磁盘 / 分享 / 属性 / 编辑器 / 终端 / 预览的卡片、表头、空态、错误条逐屏套 `--ui-*`；本批只铺好令牌与外壳。
2. **字体家族**：外壳仍用 Segoe 栈（core 断言锁着），`--ui-font` 已备好 Finder 栈；切换需一次全量排版回归（SHELL-30）。
3. **桌面状态层**：图标选中 / 拖放 / 徽标尺寸（SHELL-16 / 22），把 `.desktop-badge` / `.transfer-badge` 收敛为一个 Badge 组件。
4. **Toast / Tooltip / EmptyState / ErrorBanner**：抽组件，统一 64/52/13 三档（SHELL-25 / 31）。
5. **窗口层级细节**：Finder 聚焦阴影与最大化/贴边圆角（SHELL-13 / 14）——需在 Finder 像素锁解除后做。
6. **登录 / 初始化向导**：卡片、主按钮、错误条已随令牌变暖，可再统一直角/emoji 图标（SHELL-33）。
7. **遮罩层级**：对话框遮罩与任务栏的层级/可点性（SHELL-27），涉及交互决策，单独一轮。

---

# R2 · 第二批：旧色收口、内容区、终端/CodeMirror 色板

分支 `fix/ui-token-r2`，基线 `c1f3744`。不动布局骨架、窗口几何、桌面图标尺寸与插件首帧。

## 11.1 8 处旧色：旧值 → 新值 → 对比度

| # | 位置 | 旧值 | 新值 | 对比度（亮 / 暗） |
| --- | --- | --- | --- | --- |
| 1 | `icons.jsx` 线性应用图标 | `#0A7CFF`（写死） | `currentColor` + 使用处 `--ui-accent`（`#2F6BFF` / `#5B8AFF`） | 旧 3.84 / 3.58 → 新 4.40 / 4.38（图标非文本，≥3:1） |
| 2 | `editor.css` `.editor-fallback-body` | `var(--content)` / `var(--stroke)`（均未定义 → 透明 / currentColor） | `--ui-content` / `--ui-stroke`；底 `#F8F6F2` / `#1C1B18`，边 `#DDD8CF` / `#3A3630` | 正文 6.45 / 7.89 |
| 3 | 终端 `--term-*` | 底 `#FFFFFF` / `#1F1F1F`；字 `#1B1B1B` / `#E8E8EC`；光标 `#0A7CFF` / `#5BE07F`；选区旧蓝 | 底 `#F8F6F2` / `#1C1B18`；字 `#1C1915` / `#F3F0EA`；光标 `#2F6BFF` / `#5B8AFF`；选区 `rgba(47,107,255,.22)` / `rgba(91,138,255,.30)` | 字 16.22 / 15.14；光标 4.17 / 5.35 |
| 4 | CodeMirror 画布 | oneDark `#282C34` / light `#FFFFFF` | `#1C1B18` / `#F8F6F2`（行号槽 `--ui-window`） | keyword / string / comment：亮 9.09 / 6.95 / 5.50；暗 5.85 / 8.54 / 5.86 |
| 5 | 桌面内联重命名 | 边 `rgba(120,165,255,.9)`，底 `#0B1A33` | 边 `--desk-accent`（`#2F6BFF` / `#5B8AFF`），底 `--desk-task`（`#0C213C` / `#09101D`） | 文字 14.36 / 16.89；边 3.60 / 5.91（非文本） |
| 6 | Finder 聚焦阴影 | 冷色 `0 16 32 rgba(0,0,0,.12)…` / `.46…` | `--ui-shadow-window-focus`：`0 32 80 rgba(6,12,28,.5), 0 6 20 rgba(6,12,28,.26)` / `rgba(0,0,0,.62)` / `.36` | n/a（阴影） |
| 7 | 移动端 `.dp-confirm` | `#FFFFFF` on `#5B8AFF` | `--ui-on-accent`（`#0B1020`）on `--ui-accent-solid`（`#5B8AFF`）；亮色仍白字 | 旧 3.22 → 新 5.88（暗）；亮 4.79 |
| 8 | 下拉箭头 `--select-arrow` | `#808088` / `#A6A6A6` | `#6A6357` / `#9C968B`（`--ui-text-3`） | 旧 3.92 / 5.82 → 新 5.81 / 4.80 |

> 移动端 390×844 实测：`.dp-confirm` 4.79 / 5.88，目录行 16.22 / 15.14，上传目标文字 16.22 / 14.1，真机同宽截图见 `mobile-dirpicker-{light,dark}.png`。

## 11.2 终端色板映射

| 语义 | 令牌 | 亮色 | 暗色 |
| --- | --- | --- | --- |
| 画布底 | `--ui-term-bg` → `--term-bg` | `#F8F6F2` | `#1C1B18` |
| 前景 | `--ui-term-fg` → `--term-fg` | `#1C1915` | `#F3F0EA` |
| 光标 | `--ui-term-cursor` → `--term-cursor` | `#2F6BFF` | `#5B8AFF` |
| 选区 | `--ui-term-selection` → `--term-selection` | `rgba(47,107,255,.22)` | `rgba(91,138,255,.30)` |

- **ANSI 16 色完全不动**：xterm 默认调色板继续负责 ANSI 红/绿/蓝等语义色；外壳只换底/字/光标/选区。
- ANSI 蓝是 `#2472C8` 一类终端语义色，与 UI 强调蓝 `#2C66FA` / `#5B8AFF` **不是同一个东西**，不做互相映射。
- 终端截图 `terminal-ansi-{light,dark}.png`：提示符 ANSI 绿/蓝与 `printf` 输出的 R/G/B 仍可分辨。

## 11.3 CodeMirror 色板映射

| 层 | 旧 | 新 |
| --- | --- | --- |
| 画布底 | oneDark `#282C34` / light `#FFFFFF` | `--ui-content` `#1C1B18` / `#F8F6F2` |
| 行号槽 | oneDark 冷灰 / light `#F5F5F5` | `--ui-window` + `--ui-text-3` + `--ui-stroke` 右边线 |
| 当前行 / 选区 / 光标 | oneDark 自带冷色 | `--ui-hover` / `--ui-selection` / `--ui-accent` |
| keyword | light `#770088` / dark `#C678DD` | **保留**（语义色） |
| string | light `#AA1111` / dark `#98C379` | **保留** |
| comment | light `#994400` / dark `#7D8799` | 映射到 `--ui-text-3`：`#6A6357` / `#9C968B`（`Prec.highest`，只为可读性） |
| 定义/函数蓝 | light `#0000FF` / dark `#61AFEF` | **保留**，与 UI 强调蓝分开；亮 7.96 / 暗 7.29 |

代码截图 `code-editor-{light,dark}.png`：同一份 `sample-code.js`，keyword / string / comment 三色在暖纸底上均可分辨；`defaultHighlightStyle` 只给亮色补默认语义色，深色继续保持 oneDark。

## 11.4 内容区

- 设置：分区导航项 36 / r8 / 13，侧栏 `--ui-panel`，卡片 `--ui-content`，插件行/空态/错误条全部 `--ui-*`；外观选择 32/r6；关于标题 16/600。
- 传输：`--ui-panel`/`--ui-content` 表面、面板 r12、空态虚线 `--ui-stroke`；头部 `.btn-small` 正式定义为 **`--ui-control-sm: 26px` + `--ui-control-sm-lh: 18px` + `--ui-r-ctl`**，不再隐式偏离 32 标准。
- 空态 / 错误态：`.empty-state` / `.empty-hint` / `.plug-empty` / `.win-error` / `.app-error` 统一 `--ui-*`，错误消息用面板 r12 + 细描边。
- `EditorSkeleton`：窗口底、菜单/状态栏、骨架条全部 `--ui-*`，不改变 27px 结构与行数。

## 11.5 验收

| 项 | 结果 |
| --- | --- |
| fast | **626/626**（core 531 + dev-plugin 36 + openwith 59） |
| finder-toolbar | **210/210** |
| desktop | **69/69** |
| 桌面 R2 证据 | **18/18**（设置、传输、重命名、下拉、终端、代码、fallback、图标、Finder 阴影，浅/深） |
| 移动端窄屏对比度 | 全部 ≥4.5（`.dp-confirm` 4.79/5.88） |
| 冷启动 + 全新 profile | 初始化 → 登录 → Finder → 对话框 → 右键 → 深色；仅 favicon 404 |

截图目录：`shots/ui-token-r2/`（gitignored）：`settings-{plugins,appearance,about}-*`、`transfers-header-*`、`desktop-rename-*`、`select-dialog-*`、`terminal-ansi-*`、`code-editor-*`、`editor-fallback-*`、`startmenu-icons-*`、`mobile-dirpicker-*`、`finder-focus-shadow-*`，均为 2×。

---

# R3 · 第三批 A：全站刻度、剩余 shell 与表格

| 项目 | 值 |
| --- | --- |
| 分支 / worktree | `fix/ui-token-r3` · `C:\Users\zhl\Desktop\workspace\cn-wt\token3` |
| 基线 | `01ad013`（R2 合并后） |
| 代码提交 | `3c186f9`（本文与审计表状态列随后单独提交） |
| 范围 | SHELL-12/13/16/22/27/28/29/30/32/33；APPS-05/16/17/19 |
| 不做 | 编辑器/终端/预览/传输/插件宿主 chrome（下一批）、功能类 bug、插件内部样式 |

## 12.1 新增 / 变更令牌（tokens.css）

| 令牌 | 值 | 用途 |
| --- | --- | --- |
| `--ui-input-h` / `--ui-input-h-sm` | 32 / 24 | 输入类控件唯一两档；组件不再写 input 高度 |
| `--ui-ctl-h` / `--ui-ctl-h-md` / `--ui-ctl-h-sm` | 32 / 28 / 24 | 按钮/控件三档；`--ui-control-sm` 旧名指向 28 |
| `--ui-disabled-opacity` | .42 | 全站禁用态唯一透明度 |
| `--ui-checkbox` / `--ui-checkbox-r` | 20 / 4 | 复选框 |
| `--ui-badge-h` / `--ui-badge-fs` / `--ui-badge-lh` / `--ui-badge-r` | 16 / 10 / 16 / 8 | 徽标只保留一档 |
| `--ui-table-head-h` / `--ui-table-row-h` / `--ui-table-fs` / `--ui-table-r` | 36 / 40 / 13 / 8 | Finder 口径数据表 |
| `--ui-table-compact` / `-head-h` / `-row-h` / `-fs` | 0 / 28 / 32 / 12 | 紧凑表档位标记与三围；只用于压缩包内清单 |
| `--ui-r-pill` | 999px | 胶囊/圆点；替代移动端 14/18/22 与 50% 字面量 |

`--font` 改为 `var(--ui-font)`；Finder 的 `--fm-font` 也改为 `var(--ui-font)`，字体栈只有一个来源。

## 12.2 13 条收口（旧 → 新 → 令牌）

| # | 位置 | 旧值 | 新值 | 令牌 | 证据（`shots/ui-token-r3/`，2×） |
| --- | --- | --- | --- | --- | --- |
| SHELL-12 | 桌面内联重命名；输入类控件 | 22 高；35/36/24 三档 | 24；只保留 32 / 24 | `--ui-input-h` / `--ui-input-h-sm` | `shell12-desktop-rename-*-2x`、`shell12-finder-rename-*-2x` |
| SHELL-13 | 左/右贴边窗口 | 8/16 圆角 + 外阴影 + 四边描边 | 靠屏幕边两角 0、远离屏幕边两角 16；外阴影 0；只留内侧 1px 线 | `--ui-r-window` / `--ui-window-line` | `shell13-snap-left-*-2x`；实测 `0 16 16 0 / none` |
| SHELL-16 | 桌面图标选中 / 拖放落点 | 半透明冷蓝底、r12 | Finder 同参数实色淡底 `#E8EEFF` / `#1C2C56` + 1px 强调描边 + r10 | `--ui-selection` / `--ui-r-cell` | `shell16-desktop-select-*-2x` |
| SHELL-22 | 桌面 / 任务栏 / 托盘徽标 | 16 / 15 / 14 三档 | 16 / 10px / 行高 16 / r8 一档 | `--ui-badge-*` | `shell22-badges-*-2x` |
| SHELL-28 | 移动端圆角 | 13/14/15/18/22 等字面量 | 12（面板/card）/16（dock/sheet）/pill（胶囊）；移动端不再有字面量圆角 | `--ui-r-panel` / `--ui-r-window` / `--ui-r-pill` | `shell28-mobile-{home,files}-*-2x` |
| SHELL-29 | 全域奇数 padding | 5/7/9/11/13/14/15/17/34 | 见 §12.4；清单内奇数 padding 清零 | `--ui-sp-*` + 4 栅格 | `font-*` 系列（对话框/菜单/设置/传输） |
| SHELL-30 | 全站字体 | 外壳 Segoe UI 栈 | `--ui-font`（Finder 栈），外壳与 Finder 同栈 | `--ui-font` | `font-*-{light,dark}-{before,after}-2x`（12 界面） |
| SHELL-32 | 复选框 | 15×15 原生 | 20×20 r4；选中强调色实块 + 白勾 | `--ui-checkbox*` | `shell32-extract-{checked,unchecked}-*-2x` |
| SHELL-33 | 登录 / 初始化 | emoji + 直角主按钮 | 线性矢量头像；`btn btn-primary` 32/r6；卡片 `--ui-menu` + `--ui-shadow-menu` | `--ui-menu` / `--ui-shadow-menu` | `font-login-*-{before,after}-2x` |
| SHELL-27 | 模态遮罩 | 遮罩 15000 压住任务栏 | 遮罩 9000 < 任务栏 10000；任务栏不压暗、可点 | 层级（见 §12.6） | `font-dialog-newfolder-*-2x`、`probe-modal-taskbar` |
| APPS-05 | 应用控件高度 | 24/26/28/29.5/30/32/35/36 | 32 / 28 / 24 三档（映射见 §12.3） | `--ui-ctl-h*` | `apps05-transfers-*-2x`、`font-info-*-2x` |
| APPS-16 | 禁用态 | 主按钮保留灰填充 | 透明底 + 同源文字 + opacity .42；主按钮不保留填充 | `--ui-disabled-opacity` | `apps16-trash-disabled-*-2x`；实测两按钮 `bg transparent / .42` |
| APPS-17 + 19 | 全局表格 / Finder 单选行 | 25.5/27/11.5；选中行缺上边 | 表头 36 / 行 40 / 13 / r8 / hover/选中/排序；选中行四边 1px | `--ui-table-*` / `--ui-table-compact-*` | `app17-finder-list-selected-*-2x`、`app17-archive-table-*-2x`、`app17-shares-table-*-2x` |

> SHELL-16 的空间层例外：整屏拖放 / 框选仍用半透明叠层（覆盖整张壁纸，改实色会变成整屏白块）；图标卡片自身的选中 / 落点已是 `--ui-selection` 实色 + r10。

## 12.3 APPS-05 控件高度映射

| 档位 | 控件 | 旧值 → 新值 | 理由 |
| --- | --- | --- | --- |
| 32 | 按钮 `.btn`、对话框动作、登录主按钮、搜索/地址框 | 28/35/36 → 32 | 主操作与输入需要最大点击面，和 Finder 工具按钮同档 |
| 28 | `.btn-small`（传输头部、设置插件行、分享操作、预览底栏、编辑器状态栏） | 24/26 → 28 | 密集工具条要矮一档，但仍需容纳 12px 文字与 16px 图标 |
| 24 | 内联重命名、`.winmenu-btn`、状态栏格式 chip、终端标签菜单、搜索清除 | 18/22/26 → 24 | 嵌在 32/36 行内的“行内控件”，不能撑高宿主行 |
| 32 | 列表/菜单行 | 36 保留 | 行不是控件；36 是 Finder 行高，不改 |
| 34 | 任务栏固定应用磁贴 | 34 保留 | 任务栏 touch target，不属于应用控件 |
| 22 | Finder 面包屑胶囊 | 22 保留（deferred） | Finder 基准的内联子元素；改 24 会动工具栏像素锁 |
| 38/44 | 移动端触控目标 | 保留 | HIG 触控最小尺寸，不套桌面三档 |

## 12.4 SHELL-29 奇数 padding 改动清单

所有 `5/7/9/11/13/14/15/17/34` 的 padding 已清零；主要改动：

- 按钮/输入：`.btn-small` `0 9 → 0 8`；登录卡输入 `8 10 → 0 10`（高度 32）；分享页密码输入 `9 12 → 0 12`；移动端对话框输入 `9 11 → 0 12`。
- 对话框/菜单：`.dialog` `20 22 → 20 24`；`.notification` `12 14 → 12 16`；`.dropdown-sep` `5 4 → 4`；子菜单箭头 `padding-left 14 → 16`；`.fm-mi-head` `6 10 2 → 4 10`。
- 开始菜单：`.sm-search` `14 16 8 → 16 16 8`；`.sm-app` `10 4 9 → 10 4 8`；`.sm-recent/.sm-result/.sm-plugin-app` `7/9 → 8`；`.sm-footer` `10 14 → 10 16`。
- 设置：`.set-nav-item` `7/9/7/13 → 0 10 0 12`；`.plug-status` `7 10 → 8 10`；`.plug-invalid-block` `9 11 → 8 12`；`.plug-perm` `1 7 → 1 8`。
- 传输/分享/磁盘：`.head-count/.tr-chip` `1 7 → 1 8`；`.share-status` `2 9 → 2 8`；`.shares-window` `12 14 → 12 16`；`.disk-window` `14 16 → 16`；`.disk-card` `13 → 12`；`.empty-hint` `22 14 → 20 16`。
- 预览/简介：`.preview-actions` `7 → 8`；`.md-render` `14 18 → 16 20`；`.info-window` `14 16 → 16`；`.preview-*` 旧表格单元格 5×9 随 §12.7 删除。
- 登录：`.auth-card` `34 30 → 32`；`.auth-*` 字号归 12/13/20 档；`.strength` 条 `34 → 32`。
- 终端/编辑器：`.term-tabs` `5 12 → 4 12`；`.term-new-tab` `4 9 → 4 8`；`.term-status` `6 14 → 6 16`；`.editor-winmenu` `3 8 → 4 8`；`.editor-fallback` 横向 `18 → 16`；`.editor-fmt-chip` `4 9 → 0 8` 并落 24 高。
- 任务栏/窗口/浮层：`.tb-win-tip` `5 9 → 4 8`；`.disk-row` `7 8 → 8`；`.winmenu-btn` `0 9 → 0 8`；`.alt-tab` `14 → 16`；`.alt-tab-item` `9 10 → 8 10`；`.np-*` `38 24 15 → 40 24 16`、`10 12 11 → 10 12 12`；`.share-page` `40 14 → 40 16`。
- 移动端：`.m-back` `12 14 12 4 → 12 16 12 4`；`.m-toolmenu` `5 → 4`、行 `10 11 → 10 12`；`.m-search` `7 10 → 8 12`；`.m-row` `11 12 → 12`；`.m-cell` `14 6 12 → 12 6`；`.m-termkeys` `7 → 8`；`.m-setrow` `10 13 → 10 12`；`.action-sheet` 行 `13 15 → 12 16`；`.dp-*` `13/34 → 12/32`；移动端预览按钮 `7/9/11 → 8/12/16`。

未改（不在清单、且属 Finder/任务栏像素锁）：Finder 工具栏底内边距 10、菜单面板 6、任务栏 0 16、侧栏 12 10、行高 36/40。没有因“会改变布局骨架”而跳过的清单项。

## 12.5 SHELL-30 字体栈结论

- 本机实际平台字体（CDP `CSS.getPlatformFontsForNode`）：**Noto Sans SC**（Regular/Medium/Bold），Finder 标题、工具栏、状态栏一致。旧外壳拉丁字为 **Segoe UI Variable Display**，中文回落 Microsoft YaHei；新栈中英文都由 Noto Sans SC 渲染。
- 13px 画布实宽变化（`font-widths.json`）：拉丁 **+3.4% ~ +8.9%**（Settings +4.5%、New Folder +6.3%、Download +6.9%、Transfer +8.9%、小写字母 +6.7%、数字 +6.2%）；纯中文 **0%**（新建文件夹/设置/取消/主目录/回收站均等宽）；含扩展名的「欢迎.txt」+1.6%。
- DOM 实测（12 个界面、亮/暗各一遍，见 `font-stats.json`）：新增溢出 **0**、新增错行（文本行数增加）**0**、页面横向溢出 **0**（`docW = innerW = 1440`）。文本行盒在未显式设 line-height 的 13px 文本上由 17 变 19（Noto 的字体行盒更高），但所有宿主容器有固定高度/最小高度，未改变工具栏 32、菜单行 36、表格行 40、窗口标题 48。
- 12 个界面：登录、桌面选中、Finder 图标、Finder 列表、开始菜单、桌面右键菜单、设置-插件、设置-外观、新建文件夹对话框、简介、传输、分享管理；另加压包预览与 720 窄窗。四大窗口（Finder/设置/对话框/菜单）有 before/after 成对图。
- 唯一可见的排版变化：设置-插件空态说明段因拉丁词宽变化，第二行断点从「桌面 / 面和开始菜单里」变为「桌面 / 和开始菜单里」；仍为两行、无裁切。结论：**字宽变化不影响对齐/不撞破宽度**；仅自然段断点可能移动。

## 12.6 SHELL-27 实测层级表

| 层 | z-index | 说明 |
| --- | --- | --- |
| 窗口 | 1–N（本次实测 11） | store 的 `zTop` 从 1 递增 |
| 通知栈 | 9990 | 低于任务栏 |
| 对话框遮罩 | **9000** | 高于全部窗口、低于任务栏；任务栏不被压暗 |
| 任务栏 | 10000 | 遮罩之上，保持可点 |
| 托盘弹层 | 10001 | 任务栏子层 |
| 开始菜单 | 10002 | 任务栏子层 |
| Alt+Tab | 10050 | 键盘浮层 |
| 右键菜单 / 吸附预览 | 12000 | 最高交互层 |

实测：对话框打开时 `elementFromPoint` 在任务栏中心命中 `.tb-windows`；点击时钟能打开托盘弹层且对话框仍在。背景只对 `.desktop` 的直接子节点设 `inert`（任务栏除外），Tab 仍被对话框焦点 trap 锁在 `[role=dialog]` 内。

## 12.7 表格口径

- 标准表（Finder 列表、分享管理、CSV、简介/关于）：表头 36 / 行 40 / 13px / r8；表头 12/500 + 排序箭头；hover `--ui-hover`；选中 `--ui-selection` + 四边 `--ui-selection-line`。
- 紧凑表：`--ui-table-compact-*`（28 / 32 / 12），只用于**压缩包内清单**这种“条目多、以扫读为主”的场景；其他表格不再使用。
- 组件：`client/src/components/DataTable.jsx` + `client/src/styles/table.css`；分享管理用 `layout="auto"`（操作列 4 个 28 高按钮不换行），其余用固定列宽。
- APPS-19：Finder `.sel-top.sel-bot` 恢复 `border-top-color: var(--fm-sel-line)`；实测四边均为 `rgb(47,107,255)`、行高 40、r8。

## 12.8 验收

| 项 | 结果 |
| --- | --- |
| fast | **626/626**（core 531 + dev-plugin 36 + openwith 59） |
| finder-toolbar | **210/210** |
| desktop | **69/69** |
| 字体 12 界面 | 新增溢出 0 / 新增错行 0 / 页面横向溢出 0 |
| 720 窄窗 | Finder 列表 `contentScroll = clientWidth = 498`；压缩包预览窗 720 时表格 `wrapClient = wrapScroll = 694`，长路径省略不撑破 |
| 冷启动 + 全新 profile | 仅 favicon 404；无 JS 运行时错误 |
| 构建 | `vite build` 通过（minified；CSS 中 `backdrop-filter` 0 处） |

截图目录：`shots/ui-token-r3/`（gitignored；全部 2×）。原始统计：`shots/ui-token-r3/{font-stats,font-widths,metrics,mobile-stats,narrow-table}.json`。

---

# R3B · 第三批 B：应用内容区几何 + 状态件组件化

| 项目 | 值 |
| --- | --- |
| 分支 / worktree | `fix/ui-token-r3b` · `C:\Users\zhl\Desktop\workspace\cn-wt\token3b` |
| 基线 | `5351246`（R3A 合并后；开工时 main 已前进，已 rebase 到最新） |
| 代码提交 | `8da24fc`（本文与审计表状态列随后单独提交；另含一条 Finder 空态的移动端兼容规则） |
| 范围 | APPS-07/08/09/10/11/18；SHELL-25/31 |
| 不做 | 终端 ANSI 色、插件内部样式、功能类 bug（Info 溢出 / CSV / 选择残留 / 拖放高亮 / 覆盖确认 / 插件标题）、窗口几何 |
| 证据 | `shots/ui-token-r3b/`（gitignored）：`pairs/*-2x.png`（旧/新并排，浅/深各一）、`raw/{before,after}/`（原始单张 + `_metrics.json`） |

## 13.1 新增令牌（tokens.css）

| 令牌 | 值 | 用途 |
| --- | --- | --- |
| `--ui-statusbar-h` | 36 | 窗口底部状态/操作条（编辑器 / 图片预览），与 `--ui-row-h` 同源 |
| `--ui-tab-h` | 32 | 标签档（终端标签），与 `--ui-ctl-h` 同源；圆角取 `--ui-r-row` |
| `--ui-card-h` | 64 | 卡片档（传输任务卡片，= 2×32 控件高） |
| `--ui-progress-h` | 4 | 卡片内进度条；圆角取 `--ui-r-pill` |
| `--ui-empty-pict` / `-sm` / `-xs` | 64 / 52 / 16 | 空态插画槽三档（整块内容区 / 内嵌面板 / 弹层一行） |
| `--ui-empty-gap` / `-pad` / `-pad-sm` | 8 / `80 24 0` / `24 16` | 空态间距与留白 |
| `--ui-empty-desc-max` / `-sm` | 36ch / 380px | 说明行宽上限（大档 / 小档） |
| `--ui-skeleton-h` / `-gap` / `-dur` | 8 / 8 / 1500ms | 骨架条高 / 行距 / 呼吸周期 |
| `--ui-tip-delay` / `-gap` / `-arrow` / `-max` | 300ms / 8 / 6px / 260px | 工具提示延迟 / 与锚点间距 / 箭头边长 / 最大宽 |

> 时间令牌在 JS 里不能直接 `parseFloat`：`getPropertyValue('--ui-tip-delay')` 返回 `.3s`，直接取数会得到 0.3 → 延迟等于没有。`Tooltip` 里的 `readTokenMs()` 按 `ms` / `s` 单位换算（这条在联调时被实测抓到过）。

## 13.2 内容区几何：旧 → 新（实测，亮/暗一致）

| # | 部件 | 旧值（基线 5351246） | 新值 | 令牌 |
| --- | --- | --- | --- | --- |
| APPS-07 | 编辑器状态栏 | 37 高（`4px 10px` 内边距 + 28 按钮） | **36 高**（`0 12px`，28/r6 紧凑按钮垂直居中） | `--ui-statusbar-h` / `--ui-control-sm` |
| APPS-07 | 编辑器 gutter / 正文 / 当前行 | gutter 32 宽、行号无左留白；正文左右 6 / 上下 4 | gutter 40（左 8）、正文左右 **16** / 上下 8；当前行与选区跟着正文 padding | `--ui-sp-2` / `--ui-sp-4` |
| APPS-08 | 终端标签 | 26 高 / r8 / 12px，标签栏 33 | **32 高** / r8 / 13px，标签栏 37（32 + 上 4 + 1 分隔线） | `--ui-tab-h` / `--ui-r-row` |
| APPS-08 | 终端「+」/「∨」 | 29×28 / 26×22 | 24×24 / 24×24 | `--ui-ctl-h-sm` |
| APPS-08 | 终端画布内边距 | `6px 8px` | `8px` | `--ui-sp-2` |
| APPS-08 | 终端右键菜单 | 已是全局菜单（不透明 r12 / 行 36 / 13px） | 不变（实测标签菜单与右键菜单同一份 `.context-menu`） | `--ui-menu` / `--ui-row-h` |
| APPS-09 | 图片预览底栏 | 45 高（`8px` 内边距 + 28 按钮） | **36 高**（`0 12px`） | `--ui-statusbar-h` |
| APPS-09 | 预览上导航 | 32 高、箭头是裸按钮（19 高） | 36 高，箭头 24×24（行内图标按钮档） | `--ui-statusbar-h` / `--ui-ctl-h-sm` |
| APPS-09 | 缩放值 | 12px / 次级文字色 | **14px** / 正文色 | `--ui-fs-14` / `--ui-text` |
| APPS-09 | 棋盘格 | `rgba(28,25,21,.055)` + 透明（白底透出） | `--ui-stroke` + `--ui-content`（两色都来自令牌，暖灰） | `--ui-stroke` / `--ui-content` |
| APPS-11 | 传输任务卡片 | 74 高（`10px 12px` 内边距 + 34 图标撑出来） | **64 高**（`--ui-card-h`，`0 12px`，内容居中） | `--ui-card-h` |
| APPS-11 | 卡片图标 / 名称 / 进度条 | 34 / 13·600（已达标）/ 6 高 r-pill | 32 / 13·600 / **4 高** r-pill | `--ui-ctl-h` / `--ui-fs-13` / `--ui-progress-h` |
| APPS-10 | 插件 iframe 容器 | 贴边（内边距 0、圆角 0、无描边） | 内边距 **8**、r8、1px `--ui-stroke` | `--ui-sp-2` / `--ui-r-row` |
| APPS-10 | 插件加载遮罩 | 铺满窗口、`--ui-window`、无圆角 | 与 iframe 同尺寸同圆角（内缩 8、r8）、`--ui-content` | `--ui-sp-2` / `--ui-r-row` / `--ui-content` |
| APPS-10 | 插件错误面板 | 14/600 标题 + 26/22 内边距 | 共用件 `ErrorBanner`（16/600 + 13 + 52 圆底 + 32 按钮） | 见 §13.3 |

> `--ui-control-sm`（`.btn-small`）在 R3A 已收敛为 28（显式紧凑档），本轮沿用：编辑器状态栏、预览底栏、传输卡片操作、设置列表操作都是 28，与 32 的标准按钮区分开，不再出现 24/26/29.5 混用。

## 13.3 状态件：五个共用组件

文件：`client/src/components/{EmptyState,ErrorBanner,Skeleton,Tooltip,Toast}.jsx` + `client/src/styles/components.css`（在 `index.css` 里排在应用样式之后，宿主类只负责摆放）。

### EmptyState

```jsx
<EmptyState
  icon={<IconFolderOutline size={64} />}  // 插画槽（建议 64 / 52 / 16 对应档位）
  title="这个文件夹是空的"                  // 标题：lg 16·600 / sm 13·600 / xs 13
  desc="把文件上传到这里…"                  // 说明：lg 13 / sm 12；限宽 --ui-empty-desc-max(-sm)
  actions={<><button className="btn btn-primary">新建文件夹</button></>}  // 动作区
  size="lg"                                // lg | sm | xs
  variant="panel"                          // plain | panel（虚线卡）
  as="div"                                 // div | button（整块可点；button 档标题/说明降为 span）
  iconClassName="pict" className="finder-empty"  // 兼容既有选择器与宿主摆放
/>
```
`lg` = 插画 64 / 标题 16·600 / 说明 13 / 动作 32·r6·14（Finder 空目录基准）；`sm` = 52 圆底插画 / 13·600 / 12 / 虚线卡（传输、设置）；`xs` = 16 图标 + 13 一行（通知中心、开始菜单）。

### ErrorBanner

```jsx
<ErrorBanner
  title="该窗口渲染出错"        // 标题（inline 档可省略）
  message="窗口内容渲染失败…"   // 说明
  detail={error.message}       // 技术细节（mono、可滚动、r12）
  actions={<button className="btn">重试</button>}
  severity="error"             // error | warn | info（只决定语义色，走 --ui-danger/warn/accent）
  variant="block"              // inline（内联条 + 左 3px 语义色）| block（窗口内整块）| page（整页卡片）
/>
```
`inline` 用于路径错误 / 局部提示；`block` 用于窗口渲染失败、编辑器/属性读取失败、插件加载失败；`page` 用于 App 根边界的整页兜底。

### Skeleton

```jsx
<Skeleton w="58%" h="var(--ui-skeleton-h)" />        // 单条
<SkeletonText lines={10} widths={['58%','36%','74%']} />  // 一组行
<SkeletonDot size={11} h={6} />                      // 行号槽那种窄条
```
动画只改不透明度（`ui-sk-breathe`，周期 `--ui-skeleton-dur`），`prefers-reduced-motion` 由 base.css 统一归零。

### Tooltip

```jsx
<Tooltip label="更多操作" placement="bottom"><button className="tb-btn is-icon" …/></Tooltip>
```
不新增 DOM 包裹（克隆唯一子元素、直接在它身上挂事件），所以工具栏/任务栏的溢出测量与布局不受影响；提示层挂在 `body` 上（`position: fixed`），不被父级 `overflow` 裁掉。延迟默认读 `--ui-tip-delay`（键盘 focus 0ms）、材质 `--ui-menu` + 1px `--ui-stroke` + `--ui-shadow-menu`、r8、13px，带 6px 旋转箭头；空间不够自动上下翻转。悬停时把子元素的 `title` 临时摘掉，避免“自绘 + 原生”两个气泡同时出现。

### Toast

```jsx
<Toast n={notification} onClick={() => activateNotification(n.id)} />
```
菜单层表面、r12、标题 13·600（按类型着色）、正文 12、动作 12·600（`--ui-accent-text`）。位置与堆栈仍由宿主负责，组件只管单条外观。

> 兼容层：`finder-empty` / `plug-empty` / `notif-empty` / `empty-state` / `win-error` / `plugin-error` / `finder-path-err` / `preview-error` 这些宿主类都保留在 DOM 上（既有测试按它们定位），但只负责摆放（flex 占位、padding、margin），字体/圆角/材质/插画槽一律由组件与令牌决定。

## 13.4 十处空态 / 错误 / Toast 替换结果（实测）

| # | 位置 | 挂的组件 | 旧值 → 新值 |
| --- | --- | --- | --- |
| 1 | Finder 空目录 | `EmptyState size="lg"` + `.finder-empty` | 64 / 16·600 / 13 / 32·r6·14 **像素不变**（顶部 80 留白保留） |
| 2 | Finder 搜索无结果 | 同上 | 同上（标题/说明/「清除搜索」按钮不变） |
| 3 | 开始菜单 · 无最近 | `EmptyState size="xs"` + `.sm-empty` | 91 → 92 高；行高 23.4 → 20；内边距 `24 18 20` → `16 0` |
| 4 | 设置 · 无插件 | `EmptyState size="sm" variant="panel"` + `.plug-empty` | 175 → 174 高；内边距 28/16 → 24/16；插画 52（同值，改由令牌给） |
| 5 | 通知中心 · 空 | `EmptyState size="xs"` + `.notif-empty` | 55 → 52 高；16 图标 + 13 文字一行 |
| 6 | 传输 · 空 | `EmptyState as="button" size="sm" variant="panel"` | 149 → 158 高；插画 46 → 52；内边距 `28 16 24` → `24 16` |
| 7 | 编辑器 · 空白 | `EmptyState size="lg"`（新增） | 原来是一块空 CodeMirror → 64 插画 + 16·600 + 13 + 「新建空白文档」32 按钮 |
| 8 | 路径错误 | `ErrorBanner variant="inline"` | 62 → 58 高；r6 → r12；内边距 `10 12` → `8 12`；左 3px 危险色与文案不变 |
| 9 | 窗口渲染失败 | `ErrorBanner variant="block"` | emoji 36 → 52 线型圆底（`--ui-danger-soft`）；16·600 保留；补一句说明；mono 细节块不变 |
| 10 | Toast / 通知条 | `Toast` | 300×91、r12、13/12/12、距任务栏 103 —— **几何与材质 0 变化**，只是从内联 JSX 变成共用件 |

> 另有 4 处顺带收口（同一批错误态）：Finder 读取失败、编辑器读取失败、属性读取失败、插件缩略图/压缩包/Office 预览失败，全部换成 `ErrorBanner`。

## 13.5 Tooltip 三处一致：实测

| 位置 | 旧 | 新 |
| --- | --- | --- |
| 任务栏窗口按钮 | `.tb-win-tip`：常驻 DOM + CSS `opacity` 过渡（250ms 延迟 + 80ms 淡入），无箭头；实测出现 **267ms** | 共用 `Tooltip`：**334ms 出现**（300 令牌 + 事件开销）、140ms 淡入、6px 旋转箭头（外接框 8.4px）、`place=top`、距锚点 8 |
| 工具栏图标按钮（`更多`） | 只有浏览器原生 `title`，无自绘提示 | `Tooltip`：**333ms 出现**、70×30、r8、13px、`--ui-menu` 底 + 1px 描边 + 菜单阴影、箭头、`place=bottom` |
| 预览上/下导航箭头 | 原生 `title` | 同上（`placement="bottom"`） |

材质三处同一份 CSS：`background: var(--ui-menu)`、`border: 1px var(--ui-stroke)`、`border-radius: var(--ui-r-row)`、`box-shadow: var(--ui-shadow-menu)`、`font-size: var(--ui-fs-13)`；箭头是同底同描边的 6px 方块旋转 45°。

> 任务栏「固定应用」按钮（`.tb-app`）**保留原生 title**：入口定位依赖 `[title=…]`，而且那是无脚本降级路径；自绘 Tooltip 用在窗口按钮与工具栏/预览的图标按钮上。

## 13.6 窄窗与长名（实测，窗口改宽而非视口，避免 <768 切移动端）

| 窗口宽 | 内容区 scroll/client | 工具栏 scroll/client | 长文件名 | 面包屑 |
| --- | --- | --- | --- | --- |
| 720 | 498 / 498 | 718 / 718 | 不溢出（`scrollWidth = clientWidth`） | 折叠为「主目录 / … / 深层路径」，`scrollWidth = clientWidth` |
| 1024 | 802 / 802 | 1022 / 1022 | 不溢出 | 「主目录 / … / 深层路径」 |

页面级横向溢出 0（`documentElement.scrollWidth = clientWidth = 1440`）。截图：`pairs/narrow-{720,1024}-*-2x.png`、`pairs/narrow-path-{720,1024}-*-2x.png`。

## 13.7 验收

| 项 | 结果 |
| --- | --- |
| fast | **627/627**（core 532 + dev-plugin 36 + openwith 59；新增 1 条「空白编辑器先显空态」） |
| finder-toolbar | **210/210** |
| desktop | **69/69** |
| 冷启动 + 全新 profile | 初始化向导 → 登录 → Finder → 新建对话框 → 桌面右键 → 深色；**只有 favicon 404，无 JS 报错、无 4xx/5xx** |
| 采集期控制台 | before / after 各 50 项指标全部采到；非预期异常 **0**（6 条是「窗口错误」用例故意掐断 chunk 的预期报错） |
| 构建 | `vite build` 通过 |

截图：`shots/ui-token-r3b/pairs/`（46 张，浅/深各一套，全部 2×：`editor-statusbar` / `terminal-tabs` / `terminal-menu` / `preview-actions` / `transfer-cards` / `plugin-{normal,loading,error}` / 10 处空态与错误 / 2 处 Tooltip / 4 张窄窗）。原始单张与原始统计：`raw/{before,after}/{*.png,_metrics.json}`。
