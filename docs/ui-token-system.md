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
- 共定义 **78 个 `--ui-*` 变量**（亮/暗同名成对；含 45 个颜色/材质、10 个字号行高、7 个间距、5 个圆角、5 个高度、2 个动效、3 个阴影、1 个字体栈）。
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
