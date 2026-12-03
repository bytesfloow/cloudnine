# 桌面外壳与系统级弹层 · UI 一致性审计（只记录不修）

| 项目 | 值 |
| --- | --- |
| repo | C:\Users\zhl\Desktop\workspace\cloudnine |
| commit | 3150563（main，merge: 内置插件随部署刷新） |
| date | 2026-12-03 |
| server | 临时实例 PORT=8795，DATA_DIR=%TEMP%\cn-shell-audit\data，FILE_ROOT=%TEMP%\cn-shell-audit\files；未触碰 8480/5173 |
| build | vite build 产物（生产包，因本机 esbuild 临时目录权限问题关闭 minify；CSS 声明与带 hash 的正式包一致） |
| browser | agent-browser 0.43.0 + 本机 Chrome（headless，CDP） |
| viewport | 1440×900 / 1280×800 / 1024×768 @ deviceScaleFactor 2（截图像素 2×）；720 宽另测（<768 为移动端外壳） |
| themes | 浅色 / 深色各一遍（任务栏右侧主题按钮切换，documentElement[data-theme]） |
| data | 17 个根条目：10 级深目录、空目录、24 项目录、超长中英文名、隐藏文件、图片、zip、tar.gz、3MB 拖放文件、插件 hello |

> 边界：只读审计，未改任何产品代码；临时实例与数据都在 `%TEMP%\cn-shell-audit`，未触碰 8480 / 5173 / server/data。截图在 `shots/ui-audit/shell/`（gitignored），本文与 `shell.json` 可提交。

## 0. 参考基准（Finder 窗口）实测 token 表

测量方式：1440×900、deviceScaleFactor 2；打开 Finder 主目录（列表/图标两种视图）、右键菜单、空目录空态、内联重命名，用 `getComputedStyle` / `getBoundingClientRect` 逐项取值。**下表「亮色/暗色」= `--fm-*` 设计令牌的定义值，实测与定义一致**；实测与定义不一致的地方（以及一处基准自身的对比度缺口）在 0.2 单独列出。

### 0.1 令牌表

| 项目 | token | 亮色 | 暗色 | 定义处 |
| --- | --- | --- | --- | --- |
| 窗口底 | --fm-surface | #F4F1EC | #23211D | finder.css:19 / :49 |
| 标题栏底 | --fm-title | #EFEBE4 | #2A2723 | finder.css:19 / :49 |
| 工具栏底 | --fm-bar | #EDE9E2 | #2A2723 | finder.css:19 / :49 |
| 侧栏底 | --fm-sidebar | #E8E4DC | #252320 | finder.css:19 / :49 |
| 内容区底 | --fm-content | #F8F6F2 | #1C1B18 | finder.css:19 / :49 |
| 状态栏底 | --fm-foot | #EFEBE4 | #2A2723 | finder.css:19 / :49 |
| 浮层 / 菜单 | --fm-flyout | #FFFCF8 | #2E2B26 | finder.css:19 / :49 |
| 描边（常规） | --fm-stroke | #DDD8CF | #3A3630 | finder.css:19 / :49 |
| 描边（强） | --fm-stroke-2 | #C9C3B8 | #524D45 | finder.css:19 / :49 |
| 窗口细线 | --fm-win-line | rgba(20,16,10,.12) | rgba(255,255,255,.08) | finder.css:19 / :49 |
| 正文 | --fm-text | #1C1915 | #F3F0EA | finder.css:19 / :49 |
| 次文字 | --fm-text-2 | #5E594F | #B4AFA6 | finder.css:19 / :49 |
| 三级文字 | --fm-text-3 | #8A847A | #8A847A | finder.css:19 / :49 |
| 禁用文字 | --fm-text-dis | #B0AAA0 | #6A655C | finder.css:19 / :49 |
| 强调（描边/文字） | --fm-accent | #2F6BFF | #5B8AFF | finder.css:19 / :49 |
| 强调（实心按钮） | --fm-accent-solid | #2C66FA | var(--fm-accent) | finder.css:19 / :49 |
| 强调 hover / press | --fm-accent-hover / -press | #1F5AE8 / #1849C9 | #7AA0FF / #3D74F0 | finder.css:19 / :49 |
| 强调淡底 | --fm-accent-soft | #E8EEFF | #1C2C56 | finder.css:19 / :49 |
| 选中底 / 选中线 | --fm-sel / --fm-sel-line | #E8EEFF / #2F6BFF | #1C2C56 / #5B8AFF | finder.css:19 / :49 |
| 悬停 / 按下 | --fm-hover / --fm-press | rgba(28,25,21,.055) / .1 | rgba(243,240,234,.06) / .1 | finder.css:19 / :49 |
| 危险 / 危险淡底 | --fm-danger / -soft | #C43C2C / #F8E8E5 | #E06A5C / #3A2420 | finder.css:19 / :49 |
| 圆角 控件 / 格子 / 窗口 | --fm-r-sm / -md / -lg | 6px / 10px / 16px | 6px / 10px / 16px | finder.css:27 |
| 菜单 / 列表行圆角 | 字面量 | 12px / 8px | 12px / 8px | finder.css:378 / :319 |
| 窗口阴影 | --fm-shadow-win | 0 24 64 rgba(6,12,28,.42), 0 4 16 rgba(6,12,28,.22) | 0 24 64 rgba(0,0,0,.55), 0 4 16 rgba(0,0,0,.3) | finder.css:44 / :62 |
| 浮层阴影 | --fm-shadow-fly | 0 12 32 rgba(28,25,21,.16), 0 2 8 rgba(28,25,21,.08) | 0 12 32 rgba(0,0,0,.4) | finder.css:45 / :63 |
| 标题栏 | — | 48px；标题 16px/600、行高 24、左对齐 + 22px 图标 | 同左 | finder.css:85-95；WindowFrame.jsx:215-222 |
| 窗口控制按钮 | — | 28×28，r8，gap 4 | 同左 | finder.css:97-107 |
| 工具栏 / 按钮 | — | 工具栏按钮 32 高、r6；主按钮 32/r6/14px/500 | 同左 | finder.css:110-152 |
| 搜索 / 地址框 | — | 200×32，r6，聚焦 3px #E8EEFF 环 | 同左 | finder.css:185-192 |
| 菜单面板 / 菜单行 | — | 200 宽、r12、padding 6；行 36 高、r8、13px | 同左 | finder.css:378-411 |
| 列表行 / 列头 | — | 行 40 高、r8；列头 36 高、12px/500 | 同左 | finder.css:315-353 |
| 侧栏 | — | 220 宽；项 36 高、r8、13px | 同左 | finder.css:217-236 |
| 状态栏 | — | 36 高、12px、#5E594F | 同左 | finder.css:414-418 |
| 图标格 | — | 124×112、r10（56px 图标槽） | 同左 | finder.css:283-312 |
| 字体 | --fm-font | Source Han Sans SC / Noto Sans SC / PingFang SC / Microsoft YaHei，13px/20 | 同左 | finder.css:21 |
| 间距栅格 | --fm-sp-1…8 | 4 / 8 / 12 / 16 / 20 / 24 / 32 | 同左 | finder.css:24 |
| 焦点环 | — | 2px solid #2F6BFF，offset 2（滚动容器内缩） | 同左 | finder.css:128 / :274 |

### 0.2 基准自身的实测异常（对齐前必须先修，否则会复制 bug）

| 现象 | 实测 | 原因 |
| --- | --- | --- |
| 聚焦时窗口阴影被覆盖 | .window.focused 的 --shadow-win-focus（0 16 32 rgba(0,0,0,.12)…）胜出，Finder 设计的 0 24 64 rgba(6,12,28,.42) 只在失焦时出现 | window.css:10；finder.css:71 |
| 内联重命名输入框被全局 input:focus 覆盖 | 实测 r4 / 边框 #0A7CFF / 环 rgba(10,124,255,.12) / 文字 #1B1B1B；设计值应为 r6 / #2F6BFF / #E8EEFF / #1C1915 | base.css:247 的 (0,1,1) 特异性高于 .rename-input (0,1,0) |
| 失焦时控制按钮被全局规则降到 45% | 实测 color(srgb .906 .906 .906 / .45)，Finder 自己的 --fm-text-2 #B4AFA6 不再生效 | window.css:50；finder.css:99 |
| 三级文字在内容区只有 3.44:1 | #8A847A on #F8F6F2（12–13px），低于 AA 4.5:1；这是基准自身的对比度缺口 | finder.css --fm-text-3 |

### 0.3 基准的几何（实测）

| 部件 | 实测 |
| --- | --- |
| Finder 窗口（1440 下默认） | 1160×720，x=60 / y=10，圆角 16，1px 描边 |
| 标题栏 | 48px；标题 16/600、行高 24；图标 22；右侧 3×28px 控制按钮、gap 4、padding-right 4 |
| 工具栏 | 高 43（含 10px 下内边距）；按钮 32 高 / r6；搜索 200×32 / r6 |
| 侧栏 | 220 宽；项 36 高、r8、13px；分组标题 12/500 |
| 列表 | 行 40 高、r8；列头 36 高、12/500 |
| 图标视图 | 格子 124×112、r10；图标槽 56px |
| 状态栏 | 36 高、12px、#5E594F、padding 0 16、gap 16 |
| 右键菜单 | 200 宽、r12、padding 6；行 36 高、r8、13px；阴影 0 12 32 .16 + 0 2 8 .08 |
| 窗口阴影（失焦） | 0 24 64 rgba(6,12,28,.42) + 0 4 16 rgba(6,12,28,.22) |
| 窗口阴影（聚焦，实测） | 0 16 32 rgba(0,0,0,.12) + 0 0 2 rgba(0,0,0,.08) + 0 4 12 rgba(0,0,0,.06)（被外壳覆盖） |

---

## 1. 结论速览

**共 34 条：P0 = 1 · P1 = 6 · P2 = 20 · P3 = 7。**

根因不是零散样式，而是**两套设计系统并存**：

1. 文件窗口自带 `--fm-*` 暖纸令牌（`finder.css` 只作用于 `.finder-win`），并有明确注释「不改全局令牌，其它应用一像素不变」；
2. 外壳仍用 `base.css` 的 Fluent 冷灰令牌（`--win-bg #FFFFFF`、`--bar-bg #F3F3F3`、`--accent #0A7CFF`），窗口、对话框、设置、开始菜单、登录页全部继承这一套；
3. 菜单层又部分改用了暖色 `--menu-surface`（`rgba(255,252,248,.86)`），于是同一屏出现「冷白窗口 + 暖色半透明菜单 + 暖纸文件窗口」三种表面；
4. 抽屉里还留着第二套几何：外壳 39px 标题栏 / 8px 窗口圆角 / 4px 控件 vs Finder 48px / 16px / 6px。

最严重的三条：**SHELL-07**（拖到边缘吸附后窗口停在拖拽点、飞出屏幕，最大化也救不回）、**SHELL-01**（全系统冷白 vs 暖纸，用户原话的核心）、**SHELL-04**（视口缩小后窗口控制按钮直接出屏）。

| 分类 | 条数 | 编号 |
| --- | --- | --- |
| 控件规格 | 11 | SHELL-02, SHELL-09, SHELL-10, SHELL-12, SHELL-18, SHELL-20, SHELL-22, SHELL-23, SHELL-25, SHELL-31, SHELL-32 |
| 配色 | 5 | SHELL-01, SHELL-03, SHELL-16, SHELL-19, SHELL-33 |
| 功能 bug | 4 | SHELL-05, SHELL-07, SHELL-17, SHELL-26 |
| 对比度 | 3 | SHELL-11, SHELL-21, SHELL-24 |
| 布局错位 | 3 | SHELL-04, SHELL-06, SHELL-15 |
| 圆角 | 2 | SHELL-13, SHELL-28 |
| 字号 | 2 | SHELL-30, SHELL-34 |
| 层级 | 1 | SHELL-27 |
| 材质 | 1 | SHELL-08 |
| 间距 | 1 | SHELL-29 |
| 阴影 | 1 | SHELL-14 |

---

## 2. 外壳现状（对照）

| 项目 | token | 亮色 | 暗色 | 定义处 |
| --- | --- | --- | --- | --- |
| 窗口底 | --win-bg | #FFFFFF | #202020 | base.css:78 / :165 |
| 标题栏 / 工具栏底 | --bar-bg | #F3F3F3 | #2B2B2B | base.css:97 / :181 |
| 面板 / 菜单底 | --menu-bg | #FFFFFF | #2B2B2B | base.css:89 / :173 |
| 上下文菜单表面 | --menu-surface | rgba(255,252,248,.86) + blur(14px) | rgba(46,43,38,.88) + blur(14px) | base.css:91 / :175；overlays.css:26 |
| 描边 | --win-border / --line | #E5E5E5 | #3A3A3A | base.css:79 / :166 |
| 正文 | --text | #1B1B1B | #E7E7E7 | base.css:75 / :162 |
| 次文字 | --text-2 | #5A5A5A | #A6A6A6 | base.css:76 / :163 |
| 三级文字 | --text-3 | #6F6F6F | #949494 | base.css:78 / :165 |
| 强调 | --accent | #0A7CFF | #0A6EE0 | base.css:101 / :184 |
| 强调淡底 | --accent-soft | rgba(10,124,255,.12) | #1B2B40 | base.css:105 / :188 |
| 悬停 / 按下 | --hover / --pressed | rgba(0,0,0,.04) / .11 | rgba(255,255,255,.06) / .16 | base.css:82-84 / :169-171 |
| 危险 | --danger / --danger-text | #C42B1C / #C0271C | #C42B1C / #FF99A4 | base.css:107 / :190 |
| 窗口圆角 / 控件圆角 | --radius-win / --radius-ctl | 8px / 4px | 8px / 4px | base.css:25-27 |
| 窗口阴影（聚焦） | --shadow-win-focus | 0 16 32 rgba(0,0,0,.12), 0 0 2 rgba(0,0,0,.08), 0 4 12 rgba(0,0,0,.06) | 0 16 32 rgba(0,0,0,.46), 0 0 2 rgba(0,0,0,.6), 0 4 12 rgba(0,0,0,.34) | base.css:139 / :214 |
| 对话框阴影 | --shadow-modal | 0 32 64 rgba(0,0,0,.16), 0 0 2 rgba(0,0,0,.1), 0 8 24 rgba(0,0,0,.1) | 0 32 64 rgba(0,0,0,.55), 0 0 2 rgba(0,0,0,.6), 0 8 24 rgba(0,0,0,.4) | base.css:140 / :215 |
| 菜单阴影 | --shadow-menu | 0 8 16 rgba(0,0,0,.1), 0 0 2 rgba(0,0,0,.1) | 0 8 16 rgba(0,0,0,.42), 0 0 2 rgba(0,0,0,.5) | base.css:141 / :216 |
| 标题栏 / 标题 | — | 39px；13px/600 居中；控制 46×38、r0 | 同左 | window.css:25-80 |
| 对话框 | — | 420/520 宽、r8、padding 20；标题 15px/700；输入 35px r4；按钮 28px r4 12.5px | 同左 | overlays.css:49-61；base.css:236-255 |
| 上下文菜单 | — | 200 宽起、r12、padding 6；行 36、r8；半透明 + 14px 模糊 | 同左 | overlays.css:22-33 |
| 托盘弹层 / 开始菜单 | — | 300 / 580 宽、r8、纯色 #FFF / #F3F3F3；搜索框 36 r4 | 同左 | taskbar.css:173-181；startmenu.css:23-60 |
| Toast / 工具提示 | — | 300 宽、r8、白/深灰；工具提示 27 高、r8 | 同左 | overlays.css:85-90；taskbar.css:84-90 |
| 任务栏 | --desk-* | 48 高、#0C213C、前景 #F4F1EC、强调 #2F6BFF | 48 高、#09101D | desktop.css:22-45 |
| 字体 | --font | Segoe UI Variable Display / Segoe UI / system-ui / Microsoft YaHei，13px | 同左 | base.css:30 |
| 间距（抽样） | — | 5 / 7 / 9 / 11 / 13 / 14 / 15 / 17 / 34（非 4 的倍数） | 同左 | 各组件 padding（见 SHELL-29） |

---

## 3. 差异矩阵（按 surface）

| surface | 底色 | 圆角 | 标题栏 | 控件高 | 强调色 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| 文件窗口（基准） | #F4F1EC | 16 | 48 / 16px 左 | 32 / r6 | #2F6BFF | 基准 |
| 属性 / 设置 / 传输 / 插件窗口 | #FFFFFF | 8 | 39 / 13px 居中 | 28 / r4 | #0A7CFF | SHELL-01/02/03/10 |
| 新建 / 压缩 / 改密码对话框 | #FFFFFF | 8 | 15/700 标题 | 35 / 28 | #0A7CFF | SHELL-09/10/34 |
| 桌面右键菜单 | rgba(255,252,248,.86)+blur | 12 | 行 36 | — | #0A7CFF 图标 | SHELL-08/24 |
| 开始菜单 | #F3F3F3 | 8 | 搜索 36 | 磁贴 r4 | #0A7CFF | SHELL-18 |
| 托盘 / 通知中心 | #FFFFFF | 8 | 系统条 32 | — | #0A7CFF | SHELL-20 |
| Toast / Tooltip | #FFFFFF | 8 | 13px | 27 | — | SHELL-15/31 |
| 登录 / 初始化 | #FFFFFF | 8 | 按钮 r0 | 35/36 | #0A7CFF | SHELL-33 |
| 任务栏 | #0C213C / #09101D | 8（按钮） | 窗口按钮 32 | — | #2F6BFF | 与 Finder 色相一致，但徽标仍 #0A7CFF（SHELL-22） |

---

## 4. 问题清单

> 级别口径：P0 阻塞 / P1 明显不一致（一眼能看出是两个产品，或交互不可用）/ P2 轻微（近看能发现）/ P3 吹毛求疵。

| 编号 | surface | 类别 | 严重度 | 现象 | 实测 vs 基准 | 复现 | 截图 | 疑似来源 | 修复建议 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| SHELL-01 | 所有非 Finder 窗口与系统弹层（Info / Settings / Transfers / Disk / Shares / Editor / Terminal / Preview、全部对话框、开始菜单、托盘、Toast、插件外壳、登录卡） | 配色 | P1 | 外壳仍是 Fluent 冷灰纯白体系，文件窗口是暖纸色体系，同屏像两个产品。 | 窗口底 #FFFFFF（暗 #202020）、标题栏 #F3F3F3（暗 #2B2B2B）、对话框 #FFFFFF（暗 #2B2B2B）、正文 #1B1B1B（暗 #E7E7E7） ↔ Finder 窗口底 #F4F1EC（暗 #23211D）、标题栏 #EFEBE4（暗 #2A2723）、浮层 #FFFCF8（暗 #2E2B26）、正文 #1C1915（暗 #F3F0EA） | 1440×900 打开 Finder 主目录 → 再开设置/属性/新建文件夹对话框并排截图；切深色重复。 | 55-light-multiwindow.png, 53-1280-dark-settings.png, 26-settings.png, 09-dialog-newfolder.png, 57-login-light.png, 34-dark-finder.png | base.css:61-235（全局 --text/--win-bg/--bar-bg/--menu-bg）；finder.css:19-64（--fm-* 只作用于 .finder-win） | 把窗口/标题栏/面板/浮层四层表面收敛为 --fm-* 同值（或把 --fm-* 提升为 :root 主题令牌），再逐组件替换；不要外壳一套、Finder 一套。 | fixed@c1f3744 |
| SHELL-02 | 窗口外壳通用件（Info / Settings / Transfers / Disk / Shares / Editor / Terminal / Preview / 插件窗口） | 控件规格 / 布局 | P1 | 标题栏高、标题字号与对齐、控制按钮尺寸、窗口圆角全部与 Finder 不同。 | 标题栏 39px；标题 13px/600 居中；控制 46×38、直角 r0；窗口 r8；描边 #E5E5E5；关闭 hover #C42B1C ↔ Finder 标题栏 48px；标题 16px/600 左对齐 + 22px 文件夹图标；控制 28×28 r8、gap4；窗口 r16；描边 rgba(20,16,10,.12)；关闭 hover #C43C2C | 打开 Finder 与「设置」「属性」窗口叠放 → 量 .window-titlebar / .finder-titlebar / .tc / .finder-winctl。 | 55-light-multiwindow.png, 67-plugin-window.png, 15-info-window.png | window.css:25-80（.window-titlebar/.tc）；finder.css:85-107；WindowFrame.jsx:215-245 | 标题栏 48px、标题 16/600 左对齐带图标、控制 28×28 r8、窗口 r16；把 Finder 分支与通用分支合成一套 chrome。 | fixed@c1f3744 |
| SHELL-03 | 按钮 / 选中 / 焦点 / 徽标 / 桌面图标 / 开始菜单图标 / 拖放高亮 / 吸附预览 | 配色 | P1 | 同一屏出现两个强调蓝：外壳 #0A7CFF，任务栏与 Finder #2F6BFF。 | 对话框主按钮、输入焦点环、桌面选中、开始菜单图标、传输徽标、吸附预览 = #0A7CFF（淡底 rgba(10,124,255,.12)） ↔ Finder 实心 #2C66FA / 描边 #2F6BFF / hover #1F5AE8 / 淡底 #E8EEFF；任务栏 --desk-accent #2F6BFF | 亮色下叠放 Finder + 设置，打开新建文件夹对话框，选中桌面图标，观察任务栏运行点与徽标。 | 55-light-multiwindow.png, 09-dialog-newfolder.png, 28-desktop-icon-selected.png, 60-trash-badge.png, 42-taskbar-transfer.png | base.css:101（--accent #0a7cff）；desktop.css:37（--desk-accent #2F6BFF）；finder.css:31（--fm-accent #2F6BFF） | 全局 --accent / --accent-text / --accent-soft 换成 #2F6BFF / #E8EEFF（含 hover/press），或让三处引用同一个 brand 令牌。 | fixed@0007dbd |
| SHELL-04 | 全部窗口（视口缩小后） | 布局错位 | P1 | 视口从 1440 缩到 1024/720 后，已开窗口不回收几何，标题栏按钮与右缘飞出屏幕。 | 1024×768：Finder 窗 x=0..1160（宽 1160），.finder-winctl x=1055..1151 全部在屏外；另一轮 y=24、h=720 时底边 744 压在任务栏（top 720）下 ↔ 窗口应限制在视口内（openWindow 首帧会 clamp 到 vw-40），resize 后应重新收敛 | 1440 打开 Finder → 拉宽到 1160 → 视口改 1024×768 → 看右侧与控制按钮；再切 720 视口（进入移动端）。 | 64-1024-window-offscreen.png, 64b-1024-right-edge.png, 38-1024-orphan-finder-menu.png | WindowFrame.jsx:82-92（clampedRef 只在挂载执行一次）；store.js:313-330（只在 openWindow 收敛） | 监听 window/visualViewport resize，对全部窗口做一次 x/y/w/h clamp；或给 .window 设 max-width:100vw 并重算 rect。 | fixed@5e781ef |
| SHELL-05 | 所有模态对话框（新建 / 重命名弹框 / 删除 / 属性 / 压缩 / 解压 / 改密码 / 退出；覆盖确认不存在，见 SHELL-26） | 功能 bug / 键盘 | P1 | 对话框不锁焦点：Tab 会跑到背景窗口的 −□✕ 与任务栏按钮；终端窗口存在时 xterm 会抢走焦点，键入不进入对话框。 | 新建文件夹焦点序列：INPUT → 取消 → 好 → BODY → tc-min → tc-max → tc-close（后三个 inDialog=false）；另一次对话框打开时 activeElement 是 TEXTAREA.xterm-helper-textarea，keyboard type “abc” 后输入框仍为空 ↔ 模态应把焦点移入首个控件、Tab 在对话框内循环、Esc 关闭、关闭后回到触发元素 | 打开新建文件夹 → 连按 Tab 6 次并记录 activeElement；在终端窗口存在时重复，观察键入落点。 | 50-dialog-focus-escaped.png | Dialogs.jsx:18-36（只有全局 Esc 监听，无 initial focus / focus trap / restore） | 打开时 focus 第一个可聚焦元素；Tab 在 [role=dialog] 内循环；关闭时 restore 到 opener；背景加 inert/aria-hidden。 | fixed@c1f3744 |
| SHELL-06 | 桌面根容器（任务栏、全部窗口） | 布局错位 | P1 | 桌面能被滚走 72px：任务栏整体上移、窗口标题栏被顶出屏幕，且没有滚动条可恢复。 | .desktop scrollTop=72、scrollHeight=972、clientHeight=900；taskbar rect.top=780（computed top 852）；窗口标题栏 y=-62/-72；底部露出 72px 壁纸；wheel -300 后 scrollTop 仍为 72 ↔ 任务栏贴底 852（900−48），窗口 y≥0，桌面不应可滚动 | 本次会话在切视口 + 开关窗口/对话框后实际出现（未隔离到单一手势）；结构性复现：桌面 scrollHeight 972 vs clientHeight 900，把 .desktop.scrollTop 设为 72 即得到截图；滚轮无法回滚，只能重载。 | 68-state-offset.png, 68b-state-offset-bottom.png | desktop.css:100-106（.desktop overflow:hidden）；desktop.css:70-75（.wallpaper::after bottom:-8% 溢出 72px） | .desktop 改 overflow: clip；或给 .wallpaper 加 overflow:hidden / 去掉 ::after 的负 bottom，消除可滚动溢出。 | fixed@c1f3744 |
| SHELL-07 | 窗口拖拽吸附（左/右半屏）与随后的最大化 | 功能 bug | P0 | 拖到左边缘释放后窗口只改尺寸不改位置，停在拖拽点（x=-598），标题栏飞出屏幕；再点最大化仍停在 -598。 | snap-left 后 inline style left:-598px top:0 width:720 height:852；任务栏右键最大化后 left:-598 top:370 width:1440 height:852，仅 842px 可见 ↔ 吸附应为 x=0（右侧 720）y=0 w=720 h=852；最大化应为 0,0,1440,852 | 让窗口处于 x=0,y=0（例如先在 1440 把窗口拖到左上角；或先在 1440 开窗再缩到 1024，触发 SHELL-04 的左侧限幅）→ 抓标题栏 600px 处拖到 x=2 释放 → 任务栏右键「最大化」。 | 72-snapped-finder.png, 72b-snapped-left-edge.png, 73-snap-broken-max.png, 71-snap-preview.png | WindowFrame.jsx:113-140（拖动直接写 el.style.left/top；吸附分支不 commitRect）；store.js:506-517；React style diff 对相同 left/top 不写回 | 吸附/最大化提交时显式同步 DOM（el.style.left/top = 目标），或拖动期间只改 state；至少 onUp 里先写回目标几何再 applySnap。 | fixed@5e781ef |
| SHELL-08 | 上下文菜单 / 托盘弹层 / 开始菜单 / Finder 菜单 | 材质 / 模糊 | P2 | 菜单家族有四套材质：半透明暖色+模糊、纯白 r8、灰 r8、暖色不透明 r12。 | 上下文菜单 rgba(255,252,248,.86) + backdrop-filter blur(14px) saturate(1.15)、r12；托盘/开始 r8 纯色；Tooltip/Toast r8 ↔ Finder 菜单 #FFFCF8 不透明、r12、阴影 0 12 32 rgba(28,25,21,.16)+0 2 8；仓库自身声明「全域不使用背景模糊」 | 亮色下分别打开桌面右键菜单、托盘时钟、开始菜单、Finder 新建菜单，截图并取 backdropFilter。 | 02-desktop-ctxmenu.png, 18-tray-clock.png, 19-startmenu.png, 01-finder-newmenu.png | overlays.css:22-33（context-menu）；base.css:86-92（注释与 --menu-surface 自相矛盾）；taskbar.css:173-181；startmenu.css | 统一 r12 + 不透明 #FFFCF8（暗 #2E2B26）；移除 backdrop-filter，或同步修改 docs/design 的材质决策与断言。 | fixed@c1f3744 |
| SHELL-09 | 全部对话框（新建 / 压缩 / 解压 / 改密码 / 退出 / 危险确认） | 控件规格 / 圆角 | P2 | 对话框是白底 r8、标题 15/700、输入 35 r4、按钮 28 r4；Finder 是 r12 浮层、32 高 r6 控件。 | bg #FFFFFF（暗 #2B2B2B）、r8、padding 20、阴影 0 32 64 .16；h3 15px/700；input 35 高 r4；.btn 28 高 r4 12.5px；遮罩 rgba(0,0,0,.32) ↔ Finder 浮层 #FFFCF8 r12；控件 32 高 r6；按钮 32/r6/14px/500；阴影 0 12 32 | 在 Finder 里新建文件夹，量 .dialog / h3 / input / .btn；对照 Finder 空态按钮与搜索框。 | 09-dialog-newfolder.png, 14-dialog-compress.png, 49-dialog-changepassword.png, 63-dialog-danger.png | overlays.css:43-61；base.css:236-255（input/btn）；auth.css:41（field input） | 对话框改用 --fm-flyout + r12；输入 32/r6；按钮 32/r6/14；标题 16/600。 | fixed@c1f3744 |
| SHELL-10 | 按钮家族（对话框 / 设置 / 传输 / 登录 / 危险操作） | 控件规格 | P2 | 同是按钮，出现 28/26/36 三种高度、r4 与 r0、12.5/12/13.5 三种字号；登录主按钮直接是直角。 | .btn 28 高 r4 12.5px（padding 5/12）；.btn-small 26 r4 12；登录 .btn-primary 36 高 **r0**（未带 .btn）；危险 #C42B1C ↔ Finder 按钮 32 高 r6 14px/500；危险 #C43C2C；主按钮 #2C66FA | 打开新建文件夹（取消/好）、登录页（登录）、清空回收站（清空）、设置（安装插件）分别量。 | 58-login-card.png, 09-dialog-newfolder.png, 63-dialog-danger.png, 26-settings.png | base.css:231-260（.btn 系列）；auth.css:41（.auth-card .btn-primary）；InitWizard.jsx / Login.jsx 只写 btn-primary | 登录按钮改成 class="btn btn-primary"；统一 32/r6/14px；危险色改用 --fm-danger。 | fixed@0007dbd |
| SHELL-11 | 全部主操作按钮（对话框 / 登录 / 设置 / 传输） | 对比度 | P2 | 白字落在 #0A7CFF 上只有 3.93:1，低于 4.5:1；Finder 用 #2C66FA 是 4.79:1。 | #FFFFFF / #0A7CFF = 3.93:1（WCAG 计算值）；暗色 #FFFFFF / #0A6EE0 = 4.86:1 ↔ Finder #FFFFFF / #2C66FA = 4.79:1（设计稿为达标刻意加深） | 取 .dialog .btn-primary、.auth-card .btn-primary、设置「安装插件」的背景与文字计算对比度。 | 09-dialog-newfolder.png, 58-login-card.png | base.css:101（--accent）；finder.css:33（--fm-accent-solid 的注释明确为 4.5:1 而加深） | 主按钮填充统一到 #2C66FA 或更深一档（如 #0A66E0），并把 --on-accent 对比度纳入断言。 | fixed@c1f3744 |
| SHELL-12 | 输入类控件（对话框 / 登录 / 开始菜单搜索 / 内联重命名） | 控件规格 | P2 | 输入高度有 35/36/24 三档，聚焦环有 2px 与 3px 两档；与 Finder 的 32/24 不一致。 | dialog input 35 高 r4、padding 8/10；开始菜单搜索 36 高 r4、环 2px；登录 35；桌面重命名 18；Finder 搜索 32 r6、重命名 24 ↔ Finder 控件 32 高 r6、聚焦 3px #E8EEFF 环；重命名 24 高 | 分别在新建文件夹、开始菜单、登录页、桌面 F2 下量高度/圆角/环。 | 09-dialog-newfolder.png, 19-startmenu.png, 58-login-card.png, 29-desktop-rename.png | base.css:247-249（input 通用）；auth.css:41；startmenu.css:47-51；desktop.css:141-146 | 输入统一 32/r6、聚焦 3px 环；重命名保留 24 但圆角对齐 6。 || fixed@3c186f9 |
| SHELL-13 | 最大化 / 左右贴边窗口 | 圆角 / 层级 | P2 | 最大化与贴边窗口仍保留 8px（Finder 16px）圆角、1px 描边与阴影，屏幕四角露出壁纸缝。 | .window.maximized：border-radius 8px、border 1px #E5E5E5、box-shadow 仍为 --shadow-win-focus；尺寸 1440×852 ↔ Win11/Finder 最大化应 0 圆角、贴边无外阴影；Finder 常态 r16 | 打开属性窗口 → 点最大化 → 截四角；Finder 贴边（snap）后同样观察。 | 16-maximized-info.png, 72-snapped-finder.png | window.css:2-11（无 .maximized/.snapped 规则）；WindowFrame.jsx:207-211 | 给 .window.maximized 设 border-radius:0、box-shadow:none（或只保留内侧 1px 线）；贴边窗口只保留外上/外下圆角。 || fixed@3c186f9 |
| SHELL-14 | 窗口阴影（外壳 / Finder / 对话框 / 菜单） | 阴影 / 层级 | P2 | 阴影分四套色温与强度；Finder 聚焦时反而从深暖阴影切到浅冷阴影，层级语义倒置。 | Finder 聚焦：0 16 32 rgba(0,0,0,.12)…（外壳 --shadow-win-focus）；Finder 失焦：0 24 64 rgba(6,12,28,.42) + 0 4 16 .22；外壳窗：0 8 16 .08；对话框：0 32 64 .16；菜单：0 8 16 .1 ↔ Finder 设计阴影 0 24 64 rgba(6,12,28,.42) / 浮层 0 12 32 rgba(28,25,21,.16) | 开两个窗口，切换焦点，读 .finder-win 的 box-shadow；再读 .dialog 与 .context-menu。 | 55-light-multiwindow.png, 72-snapped-finder.png | window.css:10（.window.focused 覆盖 finder.css:71）；base.css:138-142；finder.css:44-45 | 把聚焦阴影做成可被作用域覆盖的变量；Finder 聚焦使用更深一档的 --fm-shadow-win（如 0 32 80 .5）；外壳统一到同一色温。 | fixed@0007dbd |
| SHELL-15 | Toast 通知（桌面右下角） | 布局 / 材质 | P2 | Toast 离任务栏只有 4px，而不是设计的 12px；因为它在 .desktop 外读取了 :root 的 40px 任务栏高度。 | toast bottom=848、taskbar top=852（差 4px）；body 上 --taskbar-h=40px，桌面内是 48px ↔ --taskbar-h + 12px = 60px（差 12px）；Finder 浮层同样用 12px 间距 | 1440 触发一条错误通知（重命名冲突），量 .notification 底边与 .taskbar 顶边。 | 61-toast-offset-1440.png, 40-toast-error.png | App.jsx:39（Notifications 在 Desktop 外）；overlays.css:83；base.css:29 与 desktop.css:48 的双份 --taskbar-h | 把 toast 挂到 .desktop 内，或显式用 48px；同时把 Toast 表面改为 r12 浮层。 | fixed@4801fe0（任务栏高度收成唯一 token --ui-taskbar-h 48；Toast bottom = token + 12；实测 48 配置下 4px → 12px（toast bottom 848→840 / taskbar top 852），把 token 改成 40 后任务栏 40 且间距仍 12px（toast 848 / taskbar 860）；.desktop 不再自己覆盖 48） |
| SHELL-16 | 桌面图标选中 / 桌面拖放高亮 | 配色 / 状态 | P2 | 桌面选中与拖放用 #0A7CFF 冷蓝，而任务栏与 Finder 用 #2F6BFF 暖蓝；选中底也不是 Finder 的实色淡底。 | 选中：rgba(10,124,255,.12) + inset 0 0 0 1px #0A7CFF、r8；拖放：outline 2px dashed #0A7CFF + 12% 底 ↔ Finder 图标选中 #E8EEFF 底 + 1px #2F6BFF、r10；任务栏 --desk-accent #2F6BFF | 桌面选中「照片」截图；再从外部拖入文件悬停桌面截图。 | 28-desktop-icon-selected.png, 41-drag-over-desktop.png | desktop.css:108 / :131（--accent）；desktop.css:37（--desk-accent 却未使用） | 桌面状态层改用 --desk-accent 与其淡底；选中圆角对齐 10。 || fixed@3c186f9 |
| SHELL-17 | 窗口内文件拖放（Finder 内容区 / 目标文件夹） | 交互反馈 | P2 | 窗口内拖放没有任何落点高亮或目标提示；桌面反而有整屏虚线框。 | Finder.jsx 的 onDragOver 仅 preventDefault（Finder.jsx:681），无 drag-over/drop-target 类；桌面 .desktop-icons.drag-over 有 2px dashed #0A7CFF ↔ Finder 设计语言应有目标行/图标的高亮（参考桌面 .desktop-icon.drop-target） | 从系统拖文件到 Finder 窗口内容区（或拖内部项到子文件夹），观察悬停反馈。 | 41-drag-over-desktop.png, 47-finder-720w.png | Finder.jsx:681；desktop.css:108/131 | 给 .finder-content 与行/图标加 drag-over 状态（2px 描边 + 淡底，r8/10），与桌面共用一套 token。 | fixed@45fd42e（图标格子 / 列表行在文件拖入文件夹时加 .drop-target：--ui-selection 底 + --ui-selection-line 描边；离开/文件/空白不亮） |
| SHELL-18 | 开始菜单（含搜索、空态、底部账户区） | 控件规格 / 面板 | P2 | 开始菜单是 #F3F3F3 r8 面板、36px r4 搜索框、r4 磁贴；Finder 面板是 r12、32px r6 控件。 | 面板 #F3F3F3 / #202020、r8、580×620；搜索 546×36 r4、环 2px；磁贴 r4；底部按钮 28 r4；图标 #0A7CFF ↔ Finder 浮层 #FFFCF8 r12；控件 32 r6；聚焦环 3px；图标 #2F6BFF | 托盘时钟 → 系统条「开始菜单」→ 截图；输入「终端」看结果行。 | 19-startmenu.png, 69-startmenu-search.png, 35-dark-startmenu.png | startmenu.css:9-60；base.css --accent | 面板/磁贴圆角与表面跟浮层一致；搜索 32/r6；强调色统一。 | fixed@c1f3744 |
| SHELL-19 | 设置窗口（插件 / 外观 / 关于） | 配色 / 控件规格 | P2 | 设置窗口是冷灰侧栏 + 白卡片 + #0A7CFF 强调，和 Finder 的暖色侧栏/卡片完全两套。 | 窗口 760×580 r8；侧栏 172 #F7F7F7、项 padding 7/9/13 r4 12.5px；卡片 #FAFAFA r8；强调 #0A7CFF ↔ Finder 侧栏 220 #E8E4DC、项 36 高 r8 13px；浮层 #FFFCF8 r12；强调 #2F6BFF | 开始菜单 → 设置 → 插件面板截图；切深色重复。 | 26-settings.png, 53-1280-dark-settings.png, 76-settings-appearance.png, 77-settings-about.png | settings.css:9-30（.set-nav/.set-nav-item）；base.css 令牌 | 侧栏/卡片换成 --fm-sidebar/--fm-surface；项 36/r8；强调色统一。 | fixed@0007dbd |
| SHELL-20 | 托盘弹层 / 通知中心（时钟、账户、空态、系统条） | 面板规格 | P2 | 托盘弹层是 300px 白底 r8，系统条按钮 r4；与菜单 r12、Finder 浮层 r12 不同族。 | .tb-popover 300×110、#FFFFFF r8、padding 6、阴影 0 8 16 .1；.tray-sysbtn 32 r4；空态 12.5px ↔ Finder 菜单 #FFFCF8 r12、阴影 0 12 32 .16；菜单行 36 r8 | 点击任务栏时钟 → 截图；制造一条通知后再开一次。 | 18-tray-clock.png, 44-notification-center.png, 45-notification-center-full.png | taskbar.css:173-181；taskbar.css:158-166（sysbtn） | 弹层 r12 + 浮层表面；系统条按钮 32/r6；通知行字号对齐 13。 | fixed@c1f3744 |
| SHELL-21 | 任务栏未读铃铛红点 | 对比度 / 状态 | P2 | 浅色主题下红点用 --danger-text #C0271C，落在深蓝任务栏上只有 2.73:1，7px 小点偏暗，低于 3:1。 | #C0271C / #0C213C = 2.73:1（计算值），点 7×7；深色主题 #FF99A4 / #09101D = 9.37:1 ↔ 非文本 UI 指示器至少 3:1（WCAG 1.4.11）；同一元素在深色主题已达标 | 浅色下触发一条错误通知 → 截图 / 取 .bell .dot 背景与 .taskbar 背景。 | 54-unread-dot-light.png | taskbar.css:158-166（.bell .dot 用 --danger-text）；base.css:107/190 | 任务栏上的红点固定用亮红（两份主题都用 #FF99A4 或 #FF6B5E），不要跟主题的深红令牌。 | fixed@c1f3744 |
| SHELL-22 | 徽标（桌面回收站 / 任务栏传输 / 托盘传输） | 控件规格 | P2 | 同一「计数徽标」有三套尺寸与两个蓝色：16px #2F6BFF、15px #0A7CFF、14px #0A7CFF。 | .desktop-badge 16px r8 #2F6BFF、外环 #0B1A33；.transfer-badge 15px #0A7CFF；.tray-transfers .transfer-badge 14px ↔ Finder 的计数/选中使用同一强调蓝 #2F6BFF；参考无三种徽标 | 删一个文件让回收站出现 1；拖入 3MB 文件让传输徽标出现，分别截图。 | 60-trash-badge.png, 42-taskbar-transfer.png | desktop.css:134-139；taskbar.css:39-41 / :111-116 | 抽一个 Badge 组件：16/15 两档、统一 #2F6BFF，环色只在深色壁纸上用。 || fixed@3c186f9 |
| SHELL-23 | Finder 参考基准自身（内联重命名 / 失焦控制按钮） | 令牌泄漏 | P2 | 基准本身也有全局令牌泄漏：Finder 重命名框聚焦时变成外壳的 r4/#0A7CFF 环，失焦控制按钮降到 45% 灰。 | .rename-input：r4、border #0A7CFF、环 rgba(10,124,255,.12)、文字 #1B1B1B；失焦 .tc color(srgb .906 .906 .906 / .45) ↔ 设计应为 r6、border/环 #2F6BFF / #E8EEFF、文字 #1C1915；失焦应为 --fm-text-2 #B4AFA6 | Finder 选中文件按 F2 → 量 .rename-input；再开另一窗口让 Finder 失焦 → 量 .tc 颜色。 | 74-finder-rename-input.png, 55-light-multiwindow.png | base.css:247（input:focus 0,1,1 > .rename-input 0,1,0）；window.css:50（:not(.focused) .tc） | base 的 input:focus 限定 :not(.finder-win)，或提高 .finder-win 内控件特异性；给 Finder 单独的失焦令牌。 | fixed@0007dbd |
| SHELL-24 | 上下文菜单禁用项（如空剪贴板时的「粘贴」） | 对比度 | P2 | 半透明菜单叠在深色壁纸上时，禁用文字 --text-3 只有约 3.66:1，低于 4.5:1。 | #6F6F6F on 复合底 ≈ #DCDCDC（rgba(255,252,248,.86) 叠 #0B1A33）= 3.66:1（计算值，未计模糊） ↔ Finder 菜单不透明 #FFFCF8，同级文字可稳定达到 4.8:1；AA 正文 4.5:1 | 清空剪贴板 → 桌面空白右键 → 量「粘贴」的颜色与菜单表面，截图。 | 02-desktop-ctxmenu.png | base.css:78（--text-3）；overlays.css:26-32（半透明表面） | 菜单表面改不透明（同时解决 SHELL-08），或禁用文字至少降到 #5A5A5A / 提高底色不透明度。 | fixed@c1f3744 |
| SHELL-25 | 空态 / 加载 / 错误（Finder 空目录、开始菜单无最近、设置空插件、通知空、路径错误、Toast） | 视觉层级 | P2 | 空态与错误各有各的尺寸与层级：64px 图标/16px 标题、52px 圆底/13px、12.5px 纯文字；错误也有 Toast / 路径条 / 窗口错误三套。 | Finder 空态 pict 64、标题 16/600、p 13；设置 52 圆底、标题 13/600；开始菜单 12.5/1.8；通知空态 12.5；路径错误 r6 + 左 3px danger；Toast r8 + 红标题 ↔ Finder 空态一套（64 / 16/600 / 13） | 分别进入空文件夹、无插件设置、空通知、无最近开始菜单、输入不存在路径，截图对照。 | 12-finder-empty.png, 26-settings.png, 45-notification-center-full.png, 48-finder-path-error.png | finder.css:251-258；settings.css:92-101；overlays.css:85-99；finder.css:434 | 抽 EmptyState / ErrorBanner / Toast 三个组件，给出大/中/小三档，统一图标 64/52、标题 16/13。 | fixed@8da24fc（EmptyState / ErrorBanner / Toast 抽成共用件，尺寸走 --ui-empty-*） |
| SHELL-26 | 同名冲突（粘贴 / 上传 / 解压） | 功能 / 流程缺失 | P2 | 没有任何「覆盖确认」：同名粘贴自动生成 (1)，上传默认 uniqueName；只有编辑器外部变更才有覆盖确认。 | 粘贴项目资料到同一目录 → 生成「项目资料(1)」（截图）；server 上传默认 policy != overwrite 时 uniqueName；任务书要求覆盖确认，产品当前无该流程 ↔ 任务要求覆盖确认对话框；Win11/Finder 会询问替换/保留两者/取消 | 桌面右键「项目资料」→ 复制 → 空白处右键「粘贴项目」→ 观察生成 (1)；上传同名文件重复。 | 75-duplicate-auto-rename.png | server/src/fs.js:303+（copy 自动改名）；server/src/transfer.js:73（uniqueName）；client fsops.pasteInto | 统一冲突策略对话框（覆盖 / 保留两者 / 取消），危险动作用 --fm-danger；上传与解压复用同一组件。 | fixed@a206efd（conflicts.js + conflict 对话框：替换/保留两者/取消；粘贴、拖放、上传、解压四入口共用；替换真覆盖（解压=整目录换新）、保留两者走 uniqueName、取消不落盘、失败 Toast） |
| SHELL-27 | 模态遮罩（全部对话框） | 层级 | P2 | 遮罩 z-index 15000 高于任务栏 10000，弹窗时整个任务栏被压暗且不可点；Win11 任务栏仍可用。 | .dialog-overlay z=15000、background rgba(0,0,0,.32)（暗 .55）；.taskbar z=10000 ↔ 桌面级模态通常只压暗桌面内容，任务栏保持可交互 | 打开新建文件夹对话框 → 观察任务栏变暗、点击时钟无效。 | 33-dark-dialog-full.png | overlays.css:43-47；taskbar.css:13（z-index:10000） | 遮罩 bottom 留 48px 或 z-index 低于任务栏；若要全屏模态，至少保留任务栏可见/可点。 || fixed@3c186f9 |
| SHELL-28 | 全站圆角尺度 | 设计令牌 | P3 | 圆角出现 0/4/6/8/10/12/16 七档，且同一类控件在不同面板取不同档。 | 按钮 4、输入 4、对话 8、菜单 12、Toast/工具提示 8、开始菜单 8、桌面重命名 6、图标选中 8、Finder 控件 6/格子 10/窗口 16、登录按钮 0 ↔ Finder 仅 6（控件）/8（行）/10（格子）/12（菜单）/16（窗口）五档 | 逐 surface 读 computed borderRadius（见各条实测）。 | 09-dialog-newfolder.png, 02-desktop-ctxmenu.png, 58-login-card.png | base.css --radius-ctl 4 / --radius-win 8；finder.css --fm-r-*；overlays.css 字面量 12 | 收敛到 4/8/12/16 四档：控件 6（或 4 全站）、行 8、面板 12、窗口 16。 || fixed@3c186f9 |
| SHELL-29 | 全站间距 | 设计令牌 | P3 | 间距大量使用 5/7/9/11/13/14/15/17/34，不是 4 的倍数，也不是 Finder 的 4/8/12/16/20/24/32 栅格。 | .btn padding 5/12；Toast 11/13；sm-app 10/4/9；dialog padding 20、actions gap 8、message 8/14；settings nav 7/9/7/13；tray 6/0 ↔ Finder --fm-sp-1…8 = 4/8/12/16/20/24/32 | 读各组件 padding/gap（见实测列）。 | 09-dialog-newfolder.png, 19-startmenu.png, 44-notification-center.png | base.css .btn；overlays.css；startmenu.css；settings.css | 把 5→4、7→8、9→8/12、11/13→12、14/15→16、17→16、34→32；新增 lint/断言禁止奇数 padding。 || fixed@3c186f9 |
| SHELL-30 | 全站字体 | 字体 | P3 | Finder 声明 Source Han Sans / 思源黑体栈，外壳声明 Segoe UI；拉丁字形与字宽不同，同屏中文基线下也不一致。 | Finder font-family “Source Han Sans SC”, “Noto Sans SC”, “PingFang SC”, “Microsoft YaHei”…；外壳 “Segoe UI Variable Display”, “Segoe UI”, system-ui, “Microsoft YaHei”…；两者 13px ↔ Finder 字体栈；若未装思源，本机回落到 Microsoft YaHei，而外壳拉丁字用 Segoe UI | 对比同一标题（如「设置」「新建文件夹」）在 Finder 与对话框中的字形。 | 55-light-multiwindow.png, 09-dialog-newfolder.png | base.css:30（--font）；finder.css:21（--fm-font） | 全站统一 --font（建议思源黑体优先 + Segoe UI 作为回退），或至少让 Finder 与外壳共用同一栈。 || fixed@3c186f9 |
| SHELL-31 | 浮动提示（任务栏窗口按钮 / 图标按钮） | Tooltip | P3 | 只有任务栏窗口按钮有自绘 Tooltip（27px 白底 r8，延迟 250ms）；其它图标按钮走浏览器原生 title，样式与延迟不可控。 | .tb-win-tip 44×27、padding 4/8、#FFFFFF r8、13px、opacity 过渡 80ms + 250ms 延迟；其余按钮仅 title 属性 ↔ Finder 无自绘 Tooltip；但外壳内已有 r12 菜单族，工具提示可与之统一 | 悬停任务栏「主目录」按钮 → 截图；悬停 Finder 工具栏「上传」→ 只有原生提示。 | 07-taskbar-tooltip.png, 55-light-multiwindow.png | taskbar.css:84-90；taskbar.css:97-99（hover 延迟） | 抽 Tooltip 组件（r8/12、12.5px、延迟 300ms）覆盖所有图标按钮；或统一改用 aria-label + 原生 title。 | fixed@8da24fc（Tooltip 组件：300ms / --ui-menu 材质 / 6px 箭头，任务栏窗口按钮 + 工具栏图标按钮） |
| SHELL-32 | 复选框（解压 / 记住我） | 控件规格 | P3 | 复选框是 15×15 原生 appearance:auto，accent-color #0A7CFF；设计系统其它控件都是自绘圆角，Win11 复选框为 20px r4。 | 解压对话框 checkbox 15×15、appearance auto、accent rgb(10,124,255)；登录「记住我」同款 ↔ Finder 无复选框；Win11 为 20×20 r4、选中为强调色块 + 白勾 | 打开解压对话框 → 量 checkbox；登录页查看记住我。 | 62-dialog-extract.png, 58-login-card.png | auth.css:26-31（accent-color: var(--accent)） | 做 18–20px 自绘复选框（r4、2px 描边、选中填充强调色），全站复用。 || fixed@3c186f9 |
| SHELL-33 | 登录页 / 初始化向导 | 配色 / 控件规格 | P3 | 登录卡是纯白 r8 + 直角主按钮 + emoji 头像，与 Finder 的暖纸语言和按钮族都不一致。 | .auth-card 380×405、#FFFFFF r8、shadow 0 32 64 .16；主按钮 318×36、r0、#0A7CFF；logo 44px emoji ↔ Finder 浮层 #FFFCF8 r12、按钮 32 r6、图标为线性 SVG | 退出登录 → 截登录页；初始化向导同款（00-setup-1440.png）。 | 57-login-light.png, 58-login-card.png, 00-setup-1440.png | auth.css:12-21 / :41；Login.jsx:46（仅 btn-primary） | 登录卡改浮层 r12；主按钮 btn btn-primary（32/r6）；用 FinderIcons 的线性图标替换 emoji。 || fixed@3c186f9 |
| SHELL-34 | 对话框标题层级 | 字号 / 字重 | P3 | 对话框标题 15px/700，比 Finder 的 16px/600 更小更重，且没有图标/说明的层级差。 | .dialog h3 15px/700；.dialog-message 13px #5A5A5A；Finder 空态标题 16px/600 ↔ Finder 16px/600；面板标题 12/600 | 打开新建文件夹/压缩/改密码，量 h3。 | 09-dialog-newfolder.png, 14-dialog-compress.png, 49-dialog-changepassword.png | overlays.css:57 | 标题 16/600；正文 13；标题与正文间距 12（4 的倍数）。 | fixed@c1f3744 |

---

## 5. P0 / P1 逐条证据

### SHELL-01 · P1 · 外壳仍是 Fluent 冷灰纯白体系，文件窗口是暖纸色体系，同屏像两个产品。

- **surface**：所有非 Finder 窗口与系统弹层（Info / Settings / Transfers / Disk / Shares / Editor / Terminal / Preview、全部对话框、开始菜单、托盘、Toast、插件外壳、登录卡）
- **类别**：配色
- **实测**：窗口底 #FFFFFF（暗 #202020）、标题栏 #F3F3F3（暗 #2B2B2B）、对话框 #FFFFFF（暗 #2B2B2B）、正文 #1B1B1B（暗 #E7E7E7）
- **基准**：Finder 窗口底 #F4F1EC（暗 #23211D）、标题栏 #EFEBE4（暗 #2A2723）、浮层 #FFFCF8（暗 #2E2B26）、正文 #1C1915（暗 #F3F0EA）
- **复现**：1440×900 打开 Finder 主目录 → 再开设置/属性/新建文件夹对话框并排截图；切深色重复。
- **证据**：`55-light-multiwindow.png`, `53-1280-dark-settings.png`, `26-settings.png`, `09-dialog-newfolder.png`, `57-login-light.png`, `34-dark-finder.png`
- **疑似来源**：`base.css:61-235（全局 --text/--win-bg/--bar-bg/--menu-bg）；finder.css:19-64（--fm-* 只作用于 .finder-win）`
- **修复**：把窗口/标题栏/面板/浮层四层表面收敛为 --fm-* 同值（或把 --fm-* 提升为 :root 主题令牌），再逐组件替换；不要外壳一套、Finder 一套。

### SHELL-02 · P1 · 标题栏高、标题字号与对齐、控制按钮尺寸、窗口圆角全部与 Finder 不同。

- **surface**：窗口外壳通用件（Info / Settings / Transfers / Disk / Shares / Editor / Terminal / Preview / 插件窗口）
- **类别**：控件规格 / 布局
- **实测**：标题栏 39px；标题 13px/600 居中；控制 46×38、直角 r0；窗口 r8；描边 #E5E5E5；关闭 hover #C42B1C
- **基准**：Finder 标题栏 48px；标题 16px/600 左对齐 + 22px 文件夹图标；控制 28×28 r8、gap4；窗口 r16；描边 rgba(20,16,10,.12)；关闭 hover #C43C2C
- **复现**：打开 Finder 与「设置」「属性」窗口叠放 → 量 .window-titlebar / .finder-titlebar / .tc / .finder-winctl。
- **证据**：`55-light-multiwindow.png`, `67-plugin-window.png`, `15-info-window.png`
- **疑似来源**：`window.css:25-80（.window-titlebar/.tc）；finder.css:85-107；WindowFrame.jsx:215-245`
- **修复**：标题栏 48px、标题 16/600 左对齐带图标、控制 28×28 r8、窗口 r16；把 Finder 分支与通用分支合成一套 chrome。

### SHELL-03 · P1 · 同一屏出现两个强调蓝：外壳 #0A7CFF，任务栏与 Finder #2F6BFF。

- **surface**：按钮 / 选中 / 焦点 / 徽标 / 桌面图标 / 开始菜单图标 / 拖放高亮 / 吸附预览
- **类别**：配色
- **实测**：对话框主按钮、输入焦点环、桌面选中、开始菜单图标、传输徽标、吸附预览 = #0A7CFF（淡底 rgba(10,124,255,.12)）
- **基准**：Finder 实心 #2C66FA / 描边 #2F6BFF / hover #1F5AE8 / 淡底 #E8EEFF；任务栏 --desk-accent #2F6BFF
- **复现**：亮色下叠放 Finder + 设置，打开新建文件夹对话框，选中桌面图标，观察任务栏运行点与徽标。
- **证据**：`55-light-multiwindow.png`, `09-dialog-newfolder.png`, `28-desktop-icon-selected.png`, `60-trash-badge.png`, `42-taskbar-transfer.png`
- **疑似来源**：`base.css:101（--accent #0a7cff）；desktop.css:37（--desk-accent #2F6BFF）；finder.css:31（--fm-accent #2F6BFF）`
- **修复**：全局 --accent / --accent-text / --accent-soft 换成 #2F6BFF / #E8EEFF（含 hover/press），或让三处引用同一个 brand 令牌。

### SHELL-04 · P1 · 视口从 1440 缩到 1024/720 后，已开窗口不回收几何，标题栏按钮与右缘飞出屏幕。

- **surface**：全部窗口（视口缩小后）
- **类别**：布局错位
- **实测**：1024×768：Finder 窗 x=0..1160（宽 1160），.finder-winctl x=1055..1151 全部在屏外；另一轮 y=24、h=720 时底边 744 压在任务栏（top 720）下
- **基准**：窗口应限制在视口内（openWindow 首帧会 clamp 到 vw-40），resize 后应重新收敛
- **复现**：1440 打开 Finder → 拉宽到 1160 → 视口改 1024×768 → 看右侧与控制按钮；再切 720 视口（进入移动端）。
- **证据**：`64-1024-window-offscreen.png`, `64b-1024-right-edge.png`, `38-1024-orphan-finder-menu.png`
- **疑似来源**：`WindowFrame.jsx:82-92（clampedRef 只在挂载执行一次）；store.js:313-330（只在 openWindow 收敛）`
- **修复**：监听 window/visualViewport resize，对全部窗口做一次 x/y/w/h clamp；或给 .window 设 max-width:100vw 并重算 rect。

### SHELL-05 · P1 · 对话框不锁焦点：Tab 会跑到背景窗口的 −□✕ 与任务栏按钮；终端窗口存在时 xterm 会抢走焦点，键入不进入对话框。

- **surface**：所有模态对话框（新建 / 重命名弹框 / 删除 / 属性 / 压缩 / 解压 / 改密码 / 退出；覆盖确认不存在，见 SHELL-26）
- **类别**：功能 bug / 键盘
- **实测**：新建文件夹焦点序列：INPUT → 取消 → 好 → BODY → tc-min → tc-max → tc-close（后三个 inDialog=false）；另一次对话框打开时 activeElement 是 TEXTAREA.xterm-helper-textarea，keyboard type “abc” 后输入框仍为空
- **基准**：模态应把焦点移入首个控件、Tab 在对话框内循环、Esc 关闭、关闭后回到触发元素
- **复现**：打开新建文件夹 → 连按 Tab 6 次并记录 activeElement；在终端窗口存在时重复，观察键入落点。
- **证据**：`50-dialog-focus-escaped.png`
- **疑似来源**：`Dialogs.jsx:18-36（只有全局 Esc 监听，无 initial focus / focus trap / restore）`
- **修复**：打开时 focus 第一个可聚焦元素；Tab 在 [role=dialog] 内循环；关闭时 restore 到 opener；背景加 inert/aria-hidden。

### SHELL-06 · P1 · 桌面能被滚走 72px：任务栏整体上移、窗口标题栏被顶出屏幕，且没有滚动条可恢复。

- **surface**：桌面根容器（任务栏、全部窗口）
- **类别**：布局错位
- **实测**：.desktop scrollTop=72、scrollHeight=972、clientHeight=900；taskbar rect.top=780（computed top 852）；窗口标题栏 y=-62/-72；底部露出 72px 壁纸；wheel -300 后 scrollTop 仍为 72
- **基准**：任务栏贴底 852（900−48），窗口 y≥0，桌面不应可滚动
- **复现**：本次会话在切视口 + 开关窗口/对话框后实际出现（未隔离到单一手势）；结构性复现：桌面 scrollHeight 972 vs clientHeight 900，把 .desktop.scrollTop 设为 72 即得到截图；滚轮无法回滚，只能重载。
- **证据**：`68-state-offset.png`, `68b-state-offset-bottom.png`
- **疑似来源**：`desktop.css:100-106（.desktop overflow:hidden）；desktop.css:70-75（.wallpaper::after bottom:-8% 溢出 72px）`
- **修复**：.desktop 改 overflow: clip；或给 .wallpaper 加 overflow:hidden / 去掉 ::after 的负 bottom，消除可滚动溢出。

### SHELL-07 · P0 · 拖到左边缘释放后窗口只改尺寸不改位置，停在拖拽点（x=-598），标题栏飞出屏幕；再点最大化仍停在 -598。

- **surface**：窗口拖拽吸附（左/右半屏）与随后的最大化
- **类别**：功能 bug
- **实测**：snap-left 后 inline style left:-598px top:0 width:720 height:852；任务栏右键最大化后 left:-598 top:370 width:1440 height:852，仅 842px 可见
- **基准**：吸附应为 x=0（右侧 720）y=0 w=720 h=852；最大化应为 0,0,1440,852
- **复现**：让窗口处于 x=0,y=0（例如先在 1440 把窗口拖到左上角；或先在 1440 开窗再缩到 1024，触发 SHELL-04 的左侧限幅）→ 抓标题栏 600px 处拖到 x=2 释放 → 任务栏右键「最大化」。
- **证据**：`72-snapped-finder.png`, `72b-snapped-left-edge.png`, `73-snap-broken-max.png`, `71-snap-preview.png`
- **疑似来源**：`WindowFrame.jsx:113-140（拖动直接写 el.style.left/top；吸附分支不 commitRect）；store.js:506-517；React style diff 对相同 left/top 不写回`
- **修复**：吸附/最大化提交时显式同步 DOM（el.style.left/top = 目标），或拖动期间只改 state；至少 onUp 里先写回目标几何再 applySnap。

---

## 6. 建议的修复顺序（不改本轮范围，只给排期参考）

| 阶段 | 内容 | 覆盖编号 | 风险 |
| --- | --- | --- | --- |
| ① 功能止血 | 修吸附/最大化位置、桌面可滚动、视口缩小不回收、对话框焦点 | SHELL-07 / 06 / 04 / 05 | 低，纯 bug；建议先合入 |
| ② 表面令牌 | 把窗口/标题栏/面板/浮层四层提升为全局表面令牌（暖纸），暗色同步 | SHELL-01 / 03 | 中，影响全站；需逐屏回归 |
| ③ 外壳几何 | 标题栏 48、标题 16/600、控制 28×28、窗口 r16、按钮 32/r6 | SHELL-02 / 09 / 10 / 13 | 中，牵动 WindowFrame 与所有窗口 |
| ④ 菜单与弹层 | 统一 r12 不透明浮层；去模糊；托盘/开始/toast/tooltip 同一族 | SHELL-08 / 15 / 18 / 20 / 31 | 低-中 |
| ⑤ 状态与细节 | 选中/徽标/对比度/间距/字体/空态错误 | SHELL-11 / 16 / 21 / 22 / 24 / 25 / 28-34 | 低 |

> 建议先做 ①，再一次性做 ②+③（同一批视觉回归），最后 ④⑤。②③ 分两次做会出现「窗口暖了、对话框还白」的中间态，反而更乱。

---

## 7. 覆盖面与未覆盖

### 7.1 已实际操作/测量的 surface（约 40 个状态）

- **桌面右键菜单**：空白区、文件图标、文件夹图标、回收站（空 / 有 1 项）4 类，含子菜单、分隔线、危险项。
- **任务栏**：窗口按钮悬停 Tooltip、窗口按钮右键跳转列表、任务栏空白右键、开始菜单（含搜索/空态/账户区）、托盘时钟弹层（通知中心 + 系统条）、账户菜单、传输入口 + 迷你进度 + 徽标、未读铃 + 红点。
- **对话框**：新建文件夹、新建文件（同组件）、移入回收站确认、清空回收站危险确认、压缩、解压、修改密码、退出登录、属性（Info 窗口）、错误 Toast、Finder 路径错误条。
- **窗口外壳**：Finder、属性、设置、传输、插件、终端/记事本（标题栏通用件）、最大化、左吸附、吸附预览、活动/非活动叠放。
- **搜索/空态/加载/错误**：Finder 搜索过滤、Finder 空目录、开始菜单无最近、设置无插件、通知空态、路径错误、Toast 错误；加载态以代码核对（Finder spinner / EditorSkeleton / plugin-cover）。
- **登录与初始化**：初始化向导两步、登录页（禁用 / 可用主按钮）。
- **插件外壳**：标题栏/边框/遮罩 `.plugin-cover`（本地 hello 插件，安装 + 打开 + 卸载路径走过）。
- **拖放**：桌面 dragenter/dragover 高亮、桌面 drop 上传（3MB 真实文件，产生传输徽标/迷你进度/传输窗口）、窗口内 drop 代码路径核对。
- **主题/视口**：浅色与深色各一轮；1440×900、1280×800、1024×768、720×900（移动端）、Finder 窗宽 720。

### 7.2 未覆盖 / 无法测试

- **原生文件选择器**（上传 / 插件安装的 chooser 本身）无法截图：上传用 DataTransfer 投放走真实上传链路；插件安装用隐藏 `.plug-file-input` 走真实安装。
- **任务栏「更多」折叠**未触发：1024×768 下 6 个窗口仍全部平铺（每窗最小 44px，约可放 13 个）；未强行造 14 个窗口。
- **编辑器骨架屏 / 窗口级 `.win-error` / 整页 `.app-error`** 未自然触发，仅代码与样式核对（见 SHELL-25）。
- **覆盖确认**：产品当前没有该流程（SHELL-26），因此只能记录「缺失」，无法截「有」的图。
- **720 视口**进入的是移动端外壳（`max-width: 767px`），桌面外壳在该宽度不可用；「窗口缩到 720 宽」用 Finder 窗宽 720 单独测（47-finder-720w.png）。
- **触屏 / 移动端 / 平板**不在本次桌面外壳范围；多显示器、系统缩放 125%/150%、Firefox/Safari 未测。
- **规格与实现的差异**：主题切换实际是任务栏右侧独立按钮（也在设置-外观里）；开始菜单入口在「时钟弹层 → 系统条」而非任务栏开始按钮；产品没有音量弹层与批量操作结果弹层（删除/移动后只刷新列表）。按现状审计，未按任务描述的旧结构推断。

---

## 8. 附录

### 8.1 截图索引

| 文件 | 内容 |
| --- | --- |
| `00-setup-1440.png` | 初始化向导第一步（站点名） |
| `01-finder-newmenu.png` | Finder「新建」菜单（基准） |
| `02-desktop-ctxmenu.png` | 桌面空白右键菜单（2×，半透明+模糊） |
| `03-desktop-ctxmenu-full.png` | 桌面右键菜单 + 壁纸全屏 |
| `04-desktop-folder-ctxmenu.png` | 桌面文件夹右键菜单 |
| `05-desktop-trash-ctxmenu.png` | 回收站右键（空） |
| `06-desktop-file-ctxmenu.png` | 桌面文件右键菜单 |
| `07-taskbar-tooltip.png` | 任务栏窗口按钮 Tooltip（27px 白底 r8） |
| `08-taskbar-full.png` | 任务栏整体（亮色） |
| `09-dialog-newfolder.png` | 新建文件夹对话框（白底 r8） |
| `10-dialog-newfolder-full.png` | 新建文件夹 + Finder（同屏对照） |
| `11-dialog-delete-confirm.png` | 移入回收站确认 |
| `12-finder-empty.png` | Finder 空目录空态（基准） |
| `13-finder-file-ctxmenu.png` | Finder 文件右键菜单（基准） |
| `14-dialog-compress.png` | 压缩对话框（select/input 35px r4） |
| `15-info-window.png` | 属性窗口（外壳 chrome） |
| `16-maximized-info.png` | 最大化仍保留 r8 圆角与描边 |
| `17-finder-list.png` | Finder 列表视图（基准） |
| `18-tray-clock.png` | 托盘时钟弹层（300px r8） |
| `19-startmenu.png` | 开始菜单（亮色） |
| `20-startmenu-full.png` | 开始菜单 + 桌面全屏 |
| `21-account-menu.png` | 账户菜单（r12 半透明） |
| `22-taskbar-jumplist.png` | 窗口按钮跳转列表 |
| `23-taskbar-blank-menu.png` | 任务栏空白右键 |
| `25-toast-full.png` | 通知 Toast（全屏） |
| `26-settings.png` | 设置窗口（冷灰） |
| `27-plugin-open.png` | 插件窗口打开 |
| `28-desktop-icon-selected.png` | 桌面图标选中（冷蓝 12%） |
| `29-desktop-rename.png` | 桌面内联重命名 |
| `30-dark-desktop.png` | 深色桌面 |
| `31-dark-ctxmenu.png` | 深色右键菜单 |
| `32-dark-dialog.png` | 深色新建文件夹对话框 |
| `33-dark-dialog-full.png` | 深色对话框 + 遮罩压暗任务栏 |
| `34-dark-finder.png` | 深色 Finder（基准） |
| `35-dark-startmenu.png` | 深色开始菜单 |
| `36-1024-desktop.png` | 1024×768 桌面 |
| `37-1024-ctxmenu-bottomright.png` | 1024 右下右键菜单（贴边） |
| `38-1024-orphan-finder-menu.png` | 1024 下窗口右缘被裁 |
| `39-1024-ctxmenu-clamp.png` | 1024 菜单贴边 clamp |
| `40-toast-error.png` | 错误 Toast（重命名失败） |
| `41-drag-over-desktop.png` | 桌面拖放高亮（2px 虚线 #0A7CFF） |
| `42-taskbar-transfer.png` | 任务栏传输徽标 + 迷你进度 |
| `43-transfers-window.png` | 传输窗口 |
| `44-notification-center.png` | 通知中心（单条） |
| `45-notification-center-full.png` | 通知中心（空态） |
| `46-720-mobile-shell.png` | 720 视口 → 移动端外壳 |
| `47-finder-720w.png` | Finder 窗口宽 720 |
| `48-finder-path-error.png` | Finder 路径错误条 |
| `49-dialog-changepassword.png` | 修改密码对话框 |
| `50-dialog-focus-escaped.png` | 对话框焦点逃逸（Tab 到背景） |
| `51-1280-desktop.png` | 1280×800 桌面 |
| `52-1280-dark-tray.png` | 1280 深色托盘 |
| `53-1280-dark-settings.png` | 1280 深色设置 |
| `54-unread-dot-light.png` | 浅色未读红点（2.73:1） |
| `55-light-multiwindow.png` | Finder + 设置同屏（核心对照） |
| `56-dialog-logout.png` | 退出登录确认 |
| `57-login-light.png` | 登录页（全屏） |
| `58-login-card.png` | 登录卡（主按钮 r0） |
| `59-trash-menu-with-items.png` | 回收站右键（有 1 项） |
| `60-trash-badge.png` | 回收站徽标（#2F6BFF 16px） |
| `61-toast-offset-1440.png` | Toast 距任务栏仅 4px |
| `62-dialog-extract.png` | 解压对话框（原生 15px 复选框） |
| `63-dialog-danger.png` | 清空回收站危险确认 |
| `64-1024-window-offscreen.png` | 1024 下窗口右缘/控制按钮出屏 |
| `65-taskbar-manywindows-1024.png` | 1024 下 6 个窗口按钮 |
| `66-plugin-cover.png` | 插件窗口（首帧遮罩未捕捉到） |
| `67-plugin-window.png` | 插件窗口外壳 |
| `68-state-offset.png` | 桌面被滚走 72px（任务栏上移） |
| `69-startmenu-search.png` | 开始菜单搜索结果 |
| `64b-1024-right-edge.png` | 1024 右缘裁切局部（2×） |
| `68b-state-offset-bottom.png` | 桌面被滚走 72px 的底部局部（2×） |
| `72b-snapped-left-edge.png` | 吸附后左缘局部（2×） |
| `76-settings-appearance.png` | 设置-外观（主题/图标大小） |
| `77-settings-about.png` | 设置-关于（站点名/主机信息） |
| `70-finder-search.png` | Finder 内联搜索过滤 |
| `71-snap-preview.png` | 吸附预览（左半屏） |
| `72-snapped-finder.png` | 吸附后窗口停在 x=-598 |
| `73-snap-broken-max.png` | 吸附后再最大化仍停在 -598 |
| `74-finder-rename-input.png` | Finder 内联重命名（令牌泄漏） |
| `75-duplicate-auto-rename.png` | 同名粘贴自动生成 (1) |

### 8.2 测量方法

- 所有数值来自浏览器 `getComputedStyle` / `getBoundingClientRect`，不是目测；对比度用 WCAG 相对亮度公式计算（文中标注「计算值」）。
- 截图均为 deviceScaleFactor 2 的 2× 像素；元素级截图用 `screenshot <selector>`，整屏用 `screenshot`。
- 交互用真实鼠标事件（`mouse move/down/up`、`hover`、`dblclick`）和真实键盘（`press Tab/Enter/Escape/F2/Delete`、`keyboard type`）；右键菜单位置每次先取 DOM rect 再点击，避免坐标漂移。
- 拖放高亮与文件投放用 `DataTransfer` + `DragEvent` 走应用的 `onDragOver/onDrop` 真实处理函数（headless 无法做 OS 拖拽），上传落盘与传输窗口为真实网络请求。
- 插件安装用设置页隐藏 `.plug-file-input`（真实安装接口），未改任何产品文件。

### 8.3 JSON 字段说明

`shell.json` 与上表同数据，字段：`id` / `surface` / `category` / `severity` / `phenomenon` / `measured` / `baseline` / `steps` / `screenshots` / `source` / `fix`；另含汇总用一级分类 `cat`、`meta`、`summary`、`referenceTokens`、`shellTokens`、`referenceAnomalies`、`coverage`。

