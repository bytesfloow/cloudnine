# 应用窗口与业务界面 · UI 一致性审计（只记录不修）

| 项目 | 值 |
| --- | --- |
| repo | /mnt/c/Users/zhl/Desktop/workspace/cloudnine |
| commit | 3150563（main，merge: 内置插件随部署刷新） |
| date | 2026-12-03 |
| build | client/dist 生产构建（2026-12-03 15:03，晚于本提交样式文件；vite dev 5174 被并行外壳审计占用，因此由后端 8792 直接服务 dist） |
| service | 临时实例 PORT=8792；DATA_DIR=%TEMP%\cn-apps-audit\data；FILE_ROOT=%TEMP%\cn-apps-audit\files；PLUGINS_DIR 同上；未触碰 8480/5173/server/data |
| browser | agent-browser 0.43.0 + 本机 Chrome（headless，CDP） |
| viewport | 1440×900 / 1280×800 / 1024×768 @ deviceScaleFactor 2；Finder 窗口另拖到 720 宽（终端 680）；最大化 1440×852、还原 1160×720 |
| themes | 浅色 / 深色各一遍（任务栏右侧主题按钮切换，html[data-theme] 实测） |
| data | 根目录 10 项 + 图片 3 项 + 项目资料 25 项（24 个文件 + 1 个子目录）+ 回收站 5 项（后清空）+ 空目录 + 超长中英文名 + 归档示例.zip + 1GB/6GB 上传源 |
| boundary | 只读审计，未改产品代码；临时数据与日志都在 %TEMP%\cn-apps-audit；shots/ 与 *.log 不提交 |

> 边界：只读审计，**未改任何产品代码**；临时实例与数据都在 `%TEMP%\cn-apps-audit`，未触碰 8480 / 5173 / `server/data`。截图在 `shots/ui-audit/apps/`（gitignored）。本报告与 `apps.json` 可提交。

> 与外壳审计的分工：外壳、标题栏、视口回收、模态焦点、对话框规格、主按钮对比度、菜单材质、重命名输入、三级文字对比度已由 `shell.md` 单独编号（见第 6 节）。本文只保留**应用内容区、面板/卡片、工具栏、表格/列表行、输入/按钮、空状态**的独立证据，避免双计。

## 0. 结论速览

**共 26 条：P0 = 0 · P1 = 3 · P2 = 15 · P3 = 8。**

覆盖 10 个要求 surface：编辑器、终端、图片预览、回收站、插件容器（3 个可用内置插件；文本面无独立插件，用 Editor 覆盖）、上传/传输、表格/列表、表单控件、空/错/骨架、Finder 自身。亮/暗、1440/1280/1024、720 窗宽（Finder/Editor/Terminal/图片/插件/设置；Info 固定 400、传输 718）、最大化/还原、hover/多选/右键/F2/双击/拖拽/滚动/Tab/Esc/多窗叠加/长名/空目录/25 项目录/真实上传均已实际操作。

### 最严重 3 条

1. **APPS-01** — 图片预览「用编辑器打开」把 PNG 当文本打开，乱码且可保存（数据风险）
2. **APPS-02** — >4GB 上传 413 后无限重试、取消无效、无错误提示
3. **APPS-03** — 应用内容区仍是 Fluent 冷白/冷灰，Finder 是暖纸色，同屏两个产品

其余高频问题集中在：内容区三到四档深色近黑（APPS-06）、控件 6 档高度（APPS-05）、表格两套语言（APPS-17）、空态三套（APPS-18）。

## 1. 参考基准（Finder 窗口）实测 token 表

测量方式：1440×900、deviceScaleFactor 2；打开 Finder 主目录（列表/图标）、右键菜单、空目录、内联重命名；用 `getComputedStyle` / `getBoundingClientRect` 逐项取值。亮/暗均实测，与定义一致。

### 1.1 颜色 / 字体 / 圆角 / 几何

| 项目 | Finder 亮色 | Finder 暗色 | 全局亮色 | 全局暗色 | 定义处 |
| --- | --- | --- | --- | --- | --- |
| 窗口底 | --fm-surface #F4F1EC | #23211D | --win-bg #FFFFFF | #202020 | finder.css:28/50；base.css:85/169 |
| 标题栏 | --fm-title #EFEBE4 | #2A2723 | --bar-bg #F3F3F3 | #2B2B2B | finder.css:28/50；base.css:88/171 |
| 工具栏 | --fm-bar #EDE9E2 | #2A2723 | --bar-bg #F3F3F3 | #2B2B2B | finder.css:28/50 |
| 侧栏 | --fm-sidebar #E8E4DC | #252320 | --sidebar-bg #F7F7F7 | #242424 | finder.css:28/50；base.css:87/170 |
| 内容区 | --fm-content #F8F6F2 | #1C1B18 | --win-bg #FFFFFF | #202020 | finder.css:28/50 |
| 状态栏 | --fm-foot #EFEBE4 / 36px | #2A2723 | 无统一状态栏 | 无 | finder.css:414-418 |
| 浮层/菜单 | --fm-flyout #FFFCF8（不透明） | #2E2B26 | --menu-surface rgba(255,252,248,.86) + blur14 | rgba(46,43,38,.88) + blur14 | finder.css:28/50；base.css:91/175；overlays.css:22-33 |
| 描边 | --fm-stroke #DDD8CF / -2 #C9C3B8 | #3A3630 / #524D45 | --line #E5E5E5 | #3A3A3A | finder.css:29/51；base.css:89/172 |
| 正文 / 次文字 / 三级 | #1C1915 / #5E594F / #8A847A | #F3F0EA / #B4AFA6 / #8A847A | #1B1B1B / #5A5A5A / #6F6F6F | #E7E7E7 / #A6A6A6 / #949494 | finder.css:30-32/52-54；base.css:76-80/160-164 |
| 强调（描边/文字） | #2F6BFF | #5B8AFF | #0A7CFF | #0A6EE0 | finder.css:31/53；base.css:101/184 |
| 强调（实心按钮） | #2C66FA（白字 4.79:1） | #5B8AFF（深字 5.88:1） | #0A7CFF（白字 3.93:1） | #0A6EE0（白字 4.86:1） | finder.css:33/53；base.css:101/184；SHELL-11 |
| 强调淡底 / 选中 | #E8EEFF / #E8EEFF | #1C2C56 / #1C2C56 | rgba(10,124,255,.12) | rgba(10,110,224,.18) | finder.css:31-32/53-54；base.css:103 |
| 危险 | #C43C2C / #F8E8E5 | #E06A5C / #3A2420 | #C42B1C | #FF99A4 | finder.css:34/55；base.css:105/188 |
| 控件 / 卡片 / 窗口圆角 | 6 / 10 / 16 | 6 / 10 / 16 | 4 / 8 / 8 | 4 / 8 / 8 | finder.css:24；base.css:17-19 |
| 字体 / 基准字号 | Source Han Sans SC… 13px | 同左 | Segoe UI Variable Display… 13px | 同左 | finder.css:20-23；base.css:21-23 |
| 标题栏几何 | 48px；标题 16/600 左对齐；控制 28×28 r8 | 同左 | 39px；标题 13/600 居中；控制 46×39 | 同左 | finder.css:85-107；window.css:25-80 |
| 工具栏 / 按钮 | 43px；按钮 32/r6/14px/500 | 同左 | 无统一工具栏；.btn 12.5/r4 | 同左 | finder.css:110-152；base.css:244-260 |
| 搜索 / 地址 | 200×32 r6 #F8F6F2 边框 #DDD8CF | 同左 | 无统一搜索；对话框输入 35/r4 | 同左 | finder.css:185-192；base.css:232-238 |
| 列表行 / 列头 | 40/r8/13；列头 36/12/500 | 同左 | 表格行 27/12；表头 25.5/11.5 | 同左 | finder.css:319-354；preview.css:60-86 |
| 空态 | 插画 64；16/600 + 13 + 32/r6/14 | 同左 | 13/600 + 11.5 + 24/r4/12 | 同左 | finder.css:251-262；apps.css:12-25 |
| 菜单 | #FFFCF8 不透明 r12；行 36/r8/13 | #2E2B26 | rgba + blur14 r12；行 36/r8/13 | rgba(46,43,38,.88) | finder.css:378-411；overlays.css:22-33 |
| 状态栏 | 36px；12px；#5E594F | 36px；#B4AFA6 | 无统一 | 无 | finder.css:414-418 |

### 1.2 控件几何（实测）

| 组件 | Finder | 编辑器 | 终端 | 图片预览 | 插件 | 传输 | 设置 | 简介 | 对话框/表单 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 标题栏 | 48 | 39 | 39 | 39 | 39 | 39 | 39 | 39 | 无独立 |
| 窗口圆角 | 16 | 8 | 8 | 8 | 8 | 8 | 8 | 8 | 8 |
| 工具/状态栏 | 43 / 36 | 31 / 33 | 32 / — | 32 / 39 | — | — | — | — | — |
| 控件高 / 圆角 | 32 / 6 | 24 / 4 | 标签 27 / 8；菜单 22 / 4 | 24 / 4 | 29.5 / 4 | 24 / 4 | 30 / 4 | 26 / 4 | 28 / 4（输入 35 / 4） |
| 字号 / 字体 | 13 / Source Han | 13 mono / Segoe | 13 / Segoe | 12 / Segoe | 12.5 / Segoe | 13 / Segoe | 12.5 / Segoe | 12–14 / Segoe | 12.5–13 / Segoe |
| 主色 | #2C66FA | #0A7CFF | #0A7CFF/绿光标 | #0A7CFF | #0A7CFF | #0A7CFF | #0A7CFF | #0A7CFF | #0A7CFF |

> 读数：同一系统至少 6 档控件高度（24 / 26 / 28 / 29.5 / 30 / 32）、3 档圆角（4 / 6 / 8，另有窗口 16 与菜单 12）、4 档主字号（11.5 / 12 / 12.5 / 13 / 14）。详见 APPS-05。

## 2. Surface 比对矩阵（内容区）

| surface | 内容区底（亮/暗） | 窗口圆角 | 标题栏 | 控件（高/r） | 字体 | 结论 |
| --- | --- | --- | --- | --- | --- | --- |
| Finder（基准） | #F8F6F2 / #1C1B18 | 16px | 48px | 32 / r6 | Source Han Sans 13 | 基准 |
| 编辑器 | #FFFFFF / #282C34（oneDark） | 8px | 39px | 24 / r4（状态栏按钮） | Segoe UI + 13px mono | 内容、gutter、状态栏均未接 --fm-*；oneDark 自成一套 |
| 终端 | #FFFFFF / #1F1F1F（xterm） | 8px | 39px | 标签 27 / r8，菜单 22 / r4 | Segoe UI 13；Cascadia Mono 13 | 画布白/黑 + 标签灰白，与暖纸内容和 6px 控件不同 |
| 图片预览 | #FFFFFF + 冷灰棋盘 / 工具条 #F3F3F3/#2B2B2B | 8px | 39px | 24 / r4；nav 32；actions 39 | Segoe UI 12 | 底栏比 Finder 工具栏矮 4px，按钮小 8px |
| 插件窗口（宿主） | #FFFFFF / #202020；iframe #FFFFFF 或 #F3F3F3 | 8px | 39px | 插件按钮 29.5 / r4 | Segoe UI 12.5（插件读宿主令牌） | 宿主 chrome 与 Finder 不同；插件内部是插件自有 |
| 传输 | #FFFFFF / #202020 | 8px | 39px | 24 / r4 | Segoe UI 13 | 空态和卡片均按全局 Fluent，不是 Finder 空态/卡片 |
| 设置 | #FFFFFF / #202020 | 8px | 39px | 30 / r4 | Segoe UI 12.5 | 侧栏 30/4 vs Finder 36/8；内容区冷白 |
| 简介（Info） | #FFFFFF / #202020 | 8px | 39px | 输入 26 / r4；按钮 26 / r4 | Segoe UI 13；Cascadia Mono 12 | 长名溢出；控件比 Finder 小 6px |
| 全局对话框 | #FFFFFF / #2B2B2B | 8px | 无独立标题 | 28 / r4；输入 35 / r4 | Segoe UI 12.5/13 | Finder 内删除/清空确认也走这一套 |
| Finder 菜单 / 全局右键菜单 | #FFFCF8（不透明）/ #2E2B26 与 rgba(255,252,248,.86)+blur14 | 12px | 行 36 | 行 36 / r8 | Source Han 13 vs Segoe 13 | 同一菜单语义，两种材质与字体 |

## 3. 问题清单

### 3.1 P1 · 影响可用性 / 数据风险

| 编号 | surface | 类别 | 严重度 | 现象（一句话） | 实测值 vs 基准值 | 复现步骤 | 截图 | 疑似来源（文件/token/组件） | 修复建议 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| APPS-01 | 图片预览 · 底部操作条「用编辑器打开」 | 功能 / 数据风险 | P1 | 图片预览的「用编辑器打开」把 PNG 当文本打开，编辑器显示乱码且「保存」可用，存在误保存破坏原图的风险。 | 实测：点击后新开一个 800×560 Editor，标题同为「示例图片.png」；CodeMirror 正文以 PNG 文件头（89 50 4E 47）与 IHDR / IDAT 乱码开头，状态栏显示 png · 441 KB；「保存」按钮可用。 ↔ 基准：非文本文件不应进入内置编辑器；宿主已有 TEXT_EDITABLE()（仅 code/text）和「非文本文件不进内置编辑器」的约束。 | 打开 Finder → 图片 → 双击 示例图片.png → 点底栏「用编辑器打开」→ 观察乱码与保存按钮。亮/暗一致。 | 31-imageviewer-light-1440.png<br>32-image-open-in-editor-light.png | client/src/windows/Preview.jsx:224-247（openInEditor 无条件传给所有类型）；client/src/windows/Editor.jsx 的 read 路径；store.js:192 TEXT_EDITABLE | openInEditor 只在 TEXT_EDITABLE(path) 时显示/可用；图片底栏改为「在预览中打开」或直接隐藏此按钮；Editor 入口同时加类型守卫。 | fixed@cd83de2 |
| APPS-02 | 传输 · 上传队列（>4GB 文件） | 功能 / 状态 | P1 | 超过 4GB 的上传被服务端 413 拒绝后，客户端无限重试、0% 永不结束，且「取消」无效、不显示错误。 | 实测：6GB mega-upload.zip：transfer-item 持续 t-uploading，0 B / 6.0 GB；网络面板 25 秒内连续 POST /api/upload/init 413；点「取消」3 秒后仍 t-uploading；无错误通知。1GB 文件正常完成（100%）。 ↔ 基准：服务端 MAX_UPLOAD_MB=4096，应在入队前拦截并提示「超过 4096 MB」；失败应进入 t-error 并给出错误文案；取消应立即停止。 | 传输窗口 → 选择文件 → 选 6GB zip；观察 0% 与网络 413；点取消后再观察。 | 43-transfers-progress-light.png<br>46-transfers-paused-light.png<br>47-transfers-progress-light.png<br>48-transfers-oversize-error-light.png<br>49-transfers-canceled-light.png<br>evidence-upload-413.log | client/src/transfers.js:100-153（重试把 _tries 写在旧对象上，get(id) 取回的新对象没有 _tries；cancel 后仍递归 runItem）；server/src/config.js:46；server/src/transfer.js:59-60 | 入队前按 /api/about 或配置校验 size；把 _tries/status 放进 store 对象并每轮读取；取消/失败先判状态再递归；把 413 文案落到 t-error + notify。 | fixed@cd83de2 |
| APPS-03 | 编辑器 / 终端 / 图片预览 / 插件 / 传输 / 设置 / 简介 的内容区 | 一致性（配色 / 材质） | P1 | 所有非 Finder 应用的内容区仍继承 base.css 的 Fluent 冷白/冷灰；Finder 内容是暖纸色，同屏像两个产品。 | 实测：内容区亮/暗：Editor #FFFFFF/#282C34（oneDark）；Terminal #FFFFFF/#1F1F1F；Preview 工具条 #F3F3F3/#2B2B2B；Plugin iframe #FFFFFF 或 #F3F3F3/#202020；Transfers/Settings/Info #FFFFFF/#202020 ↔ Finder #F8F6F2/#1C1B18。强调蓝 #0A7CFF vs #2F6BFF；圆角 8 vs 16；控件 24–30 vs 32；字体 Segoe UI vs Source Han Sans。 ↔ 基准：Finder 的所有表面（窗口、标题栏、工具栏、侧栏、内容、状态栏、浮层）都只读 --fm-*；全局窗口只读 --win-bg/--bar-bg/--panel-bg/--line/--accent。 | 亮色下并排打开 Finder + 编辑器 + 终端 + 图片预览 + 插件；切深色重复；读取各自内容区 computed background。 | 25-terminal-light-1440.png<br>31-imageviewer-light-1440.png<br>51-plugin-json-light-1440.png<br>53-plugin-md-light-1440.png<br>54-plugin-todo-light-1440.png<br>57-settings-appearance-light.png<br>59-info-light-1440.png<br>63-terminal-dark-1440.png<br>64-imageviewer-dark-1440.png | client/src/styles/base.css:61-235（全局 --win-bg/--bar-bg/--accent/--font）；client/src/styles/finder.css:19-64（--fm-* 只作用于 .finder-win）；window.css:2-28 | 把 Finder 的六层表面色提升为全局语义令牌（或反向把 --win-bg/--bar-bg/--panel-bg/--line/--accent 指向 --fm-* 同值），先改窗口/面板/工具条，再改控件；终端画布可保留深色对比，但工具条/标签/菜单应与宿主一致。 | fixed@0007dbd |

### 3.2 P2 · 明显不一致 / 布局 bug

| 编号 | surface | 类别 | 严重度 | 现象（一句话） | 实测值 vs 基准值 | 复现步骤 | 截图 | 疑似来源（文件/token/组件） | 修复建议 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| APPS-04 | Finder 内确认框（移入回收站 / 彻底删除 / 清空回收站） | 一致性（控件 / 危险色） | P2 | Finder 自己的危险确认框仍是全局 Fluent：白底 r8、Segoe UI、28/r4 按钮；Finder 的暖纸面板和 32/r6 按钮在这层完全缺席。 | 实测：对话框 420×131，#FFFFFF（暗 #2B2B2B），r8，padding 20，h3 15px，正文 13px；按钮 28 高 / r4 / 12.5px；危险按钮 #C42B1C；Finder 菜单危险项 #C43C2C；Finder 面板 #F4F1EC r16、按钮 32/r6/14、字体 Source Han。 ↔ 基准：若 Finder 是唯一基准，危险确认框应使用 --fm-flyout / --fm-r-md(10) 或 r12、--fm-font、32/r6 按钮、--fm-danger #C43C2C。 | Finder 选中文件 → Delete → 量 .dialog；回收站 → 彻底删除 / 清空；亮/暗各一遍。 | 10-finder-delete-dialog-light.png<br>11-finder-delete-dialog-2x.png<br>12-finder-dialog-buttons-2x.png<br>19-finder-delete-dialog-dark.png<br>35-trash-delete-confirm-light.png<br>36-trash-empty-confirm-light.png | client/src/styles/overlays.css:49-61；client/src/styles/base.css:244-260；Dialogs 挂在 App 根节点，Finder 的 `.finder-win .btn` 作用域覆盖不到 | 给 Dialog 加 Finder 作用域（在 Finder 内打开时套 .finder-win 主题），或把全局 dialog 表面/按钮统一到 Finder 规格；危险色二选一并对齐。 | fixed@c1f3744 |
| APPS-05 | 应用控件刻度（按钮 / 输入 / 标签 / 选项） | 一致性（控件规格） | P2 | 同一套系统里出现 6 档控件高度、3 档圆角和 4 档字号；用户在不同窗口学到的“按钮大小”不一致。 | 实测：高度：Finder 32；插件 29.5；设置 30；对话框 28；编辑器/预览/传输 24；Info 输入 26；Share 输入 35。圆角：Finder 6；全局 4；窗口 8；菜单 12；Finder 窗口 16。字号：11.5 / 12 / 12.5 / 13 / 14。 ↔ 基准：Finder 控件 32 高 / r6；主按钮 14px/500；搜索 32/r6；列表行 40；菜单行 36。 | 分别量 Finder 新建、编辑器状态栏、预览底栏、插件主按钮、传输空态按钮、设置选项、查 share 对话框输入/按钮。 | 22-editor-dark-statusbar-2x.png<br>31-imageviewer-light-1440.png<br>40-transfers-empty-light.png<br>51-plugin-json-light-1440.png<br>57-settings-appearance-light.png<br>59-info-light-1440.png<br>81-share-dialog-light.png<br>93-share-dialog-form-2x.png | finder.css:116-145；editor.css:48-70；preview.css:11-25；apps.css:12-45；settings.css:136-143；overlays.css:49-61；base.css:232-260 | 定义 3 档：32（主/工具）、28（紧凑/列表操作）、24（状态栏 icon）；输入统一 32/r6；圆角只保留 4（行内）/6（控件）/10（卡片）/16（窗口）。 || fixed@3c186f9 |
| APPS-06 | 深色内容区（Finder / Editor / Terminal / 全局窗口） | 一致性（配色） | P2 | 深色下同屏出现三到四档近黑：Finder #1C1B18、全局 #202020、终端 #1F1F1F、编辑器 oneDark #282C34；工具条也有 #2A2723 与 #2B2B2B 两档。 | 实测：Finder 内容 #1C1B18、标题/工具条 #2A2723；全局窗口 #202020、标题/工具条 #2B2B2B；终端 #1F1F1F；编辑器 #282C34；预览工具条 #2B2B2B。圆角 16 vs 8。 ↔ 基准：深色 Finder 用 #1C1B18/#2A2723 暖黑；全局用 #202020/#2B2B2B 冷黑；终端/编辑器各自再偏一档。 | 深色下并排打开 Finder、编辑器、终端、设置；读 .finder-win/.finder-content、.window、.cm-editor、.xterm 背景。 | 18-finder-dark-list-1440.png<br>20-editor-dark-1440.png<br>60-multiwindow-dark-1440.png<br>62-plugin-todo-dark-1440.png<br>63-terminal-dark-1440.png<br>64-imageviewer-dark-1440.png | base.css:162-220；finder.css:49-64；Terminal.jsx termTheme；Editor.jsx oneDark；preview.css | 统一深色表面为 Finder 的暖黑两档；终端画布可以保留深色但工具条/标签/菜单回到同一档；oneDark 只保留语法色，背景/行号/边框改为宿主令牌。 | fixed@0007dbd |
| APPS-07 | 编辑器（记事本 / CodeMirror） | 一致性（内容区 / 工具条 / 状态栏） | P2 | 编辑器亮色是纯白 + 浅灰 gutter、深色是 oneDark #282C34；状态栏 33px、按钮 24/r4，和 Finder 的暖纸内容、36px 状态栏、32/r6 按钮完全不同。 | 实测：亮色 .cm-editor #FFFFFF、gutter #F5F5F5、状态栏 #F3F3F3 33h；深色 .cm-editor #282C34、gutter #282C34、状态栏 #2B2B2B 33h；按钮 24/r4/12；标题栏 39/r8；字体 Segoe UI；Finder 内容 #F8F6F2/#1C1B18、状态栏 36、按钮 32/r6、字体 Source Han 13。 ↔ 基准：Finder 内容 #F8F6F2 / #1C1B18；工具栏/状态栏 #EDE9E2 / #2A2723；按钮 32/r6；字体 Source Han Sans 13。 | Finder 双击 main.js → 量 .cm-editor/.cm-gutters/.editor-statusbar/.editor-statusbar .btn；亮/暗各一遍。 | 20-editor-dark-1440.png<br>21-editor-dark-window-2x.png<br>22-editor-dark-statusbar-2x.png<br>23-editor-light-1440.png<br>24-editor-dirty-light.png<br>67-editor-empty-dark.png<br>84-editor-720w-light.png | client/src/styles/editor.css:1-70；client/src/windows/Editor.jsx（oneDark）；base.css 全局按钮 | CodeMirror theme 读 --fm-*（背景/当前行/选区/gutter/边框），状态栏 36h、字号 12、按钮 32/r6/14；保留 mono 字体做正文。 | fixed@8da24fc（状态栏 36 / gutter 与正文 16 对齐；`.btn-small` 28 显式紧凑档） |
| APPS-08 | 终端（xterm 画布 / 标签 / 右键菜单） | 一致性（内容区 / 工具条） | P2 | 终端亮色是纯白画布、深色是 #1F1F1F，标签 27/r8、菜单 22/r4，仍是全局 Fluent 几何；与 Finder 的暖纸工具栏/32 控件不一致。 | 实测：xterm bg #FFFFFF/#1F1F1F，fg #1B1B1B/#E8E8EC，cursor #0A7CFF/#5BE07F，selection rgba(10,124,255,.28)/rgba(110,170,255,.34)；tabs 32h，active 27h r8；标题栏 39/r8；右键菜单 200×86，rgba(255,252,248,.86)+blur14，r12，13px Segoe。 ↔ 基准：Finder 内容 #F8F6F2/#1C1B18；工具条 43h；控件 32/r6；菜单 #FFFCF8 不透明、13px Source Han。 | 任务栏打开终端 → 量 .xterm/.term-tab.active/.term-tab-menu；右键终端 → 量 .context-menu；亮/暗各一遍。 | 25-terminal-light-1440.png<br>94-terminal-tabs-2x.png<br>26-terminal-command-light.png<br>27-terminal-selection-light.png<br>28-terminal-contextmenu-light.png<br>63-terminal-dark-1440.png | client/src/styles/terminal.css:1-40；client/src/windows/Terminal.jsx termTheme；base.css term tokens | 标签栏/菜单回到 32/r6 和 Finder 字体；xterm 背景/光标/选中用 --fm-content/--fm-accent/--fm-accent-soft 的实色；ANSI 调色板另立令牌。 | fixed@8da24fc（标签 32·r8·13；标签栏 37 = 32+4+1；右键菜单已是全局规格；ANSI 16 色未动） |
| APPS-09 | 图片预览（缩放条 / 适应 / 旋转 / 下载 / 复制路径） | 一致性（工具栏 / 卡片） | P2 | 图片预览底栏 39px、按钮 24/r4/12、缩放值 12px；背景棋盘格用冷灰 --hover 叠白，和 Finder 的暖纸内容、32/r6/14 按钮不一致。 | 实测：.preview-nav 32h #F3F3F3/#2B2B2B；.preview-actions 39h #F3F3F3/#2B2B2B；按钮 24/r4/12；zoom-val 12px；棋盘格 `repeating-conic-gradient(var(--hover) 0 25%, transparent 0 50%) 50%/16px 16px` on #FFFFFF；窗口 8r/39h；Finder 内容 #F8F6F2、按钮 32/r6/14、状态栏 36。 ↔ 基准：Finder 工具栏按钮 32/r6、主按钮 14px/500；内容 #F8F6F2。 | 双击 示例图片.png → 量 .preview-nav/.preview-actions/.btn/.preview-zoom-val；点 +、旋转、适应；亮/暗各一遍。 | 31-imageviewer-light-1440.png<br>32-image-open-in-editor-light.png<br>33-image-copy-path-toast-light.png<br>64-imageviewer-dark-1440.png<br>82-imageviewer-zoom-rotate-light.png<br>95-imageviewer-720w-light.png | client/src/styles/preview.css:3-50；client/src/windows/Preview.jsx:224-250 | 底栏 36–40 与 Finder 状态栏/工具栏节奏对齐；按钮 32/r6/14；棋盘格用 --fm-stroke/--fm-surface 两色；缩放值 13 档。 | fixed@8da24fc（底栏 36 / 导航 36 + 24 箭头 / 缩放值 14 / 棋盘格 --ui-stroke+--ui-content） |
| APPS-10 | 插件窗口（宿主 chrome） | 一致性（容器 / 工具条） | P2 | 插件宿主仍是全局白/黑 r8、39px 标题栏；插件内容区（JSON 白、MD/Todo 灰）读宿主 --bg/--accent，和 Finder 暖纸不是一套。 | 实测：宿主 .window #FFFFFF/#202020，r8，39h；iframe 619h；插件按钮 29.5/r4/12.5；JSON iframe #FFFFFF；MD/Todo iframe #F3F3F3（暗 #202020）；Finder 窗口 #F4F1EC/16、标题 48、按钮 32/r6/14。 ↔ 基准：Finder 容器 #F4F1EC/16；菜单/面板 #FFFCF8；控件 32/r6。 | 桌面双击 JSON / Markdown / 待办 → 量宿主 .window/.window-titlebar 与 iframe 内主按钮；亮/暗各一遍。 | 51-plugin-json-light-1440.png<br>52-plugin-json-window-2x.png<br>53-plugin-md-light-1440.png<br>54-plugin-todo-light-1440.png<br>74-plugin-json-dark-1440.png<br>75-plugin-md-dark-1440.png<br>96-plugin-json-720w-light.png | client/src/styles/window.css:2-28；client/src/windows/PluginWindow.jsx；examples/plugins/*/index.html（插件自有） | 宿主 chrome 统一 Finder 表面/圆角/标题栏；插件内部不要由宿主强改，给插件提供 --fm-* 兼容令牌或 SDK 文档；插件作者自行迁移。 | fixed@8da24fc（iframe 内边距 8·r8·1px 线；遮罩同尺寸同圆角；错误态换共用 ErrorBanner） |
| APPS-11 | 传输窗口（空态 / 任务卡片 / 进度） | 一致性（空态 / 卡片 / 密度） | P2 | 传输空态 13/11.5px、按钮 24/r4，任务卡片 68 高、名称 12.5/600；Finder 空态 16/13px、按钮 32/r6，列表行 40 高、13px。 | 实测：空态 686×145，r8 虚线 #E5E5E5；标题 13/600；说明 11.5；按钮 24/r4/12 #0A7CFF；卡片 686×68，r8，#FAFAFA，名称 12.5/600，进度条 6h；Finder 空态 16/600 + 13 + 32/r6；列表 40/13。 ↔ 基准：Finder 空态 64px 插画 + 16/600 标题 + 13px 说明 + 32/r6/14 按钮；任务卡片若按 Finder 列表则应 40 行或明确做成 68 卡片但同一套圆角/字号。 | 任务栏打开传输（空态）→ 上传 1GB 文件 → 量 .empty-state/.transfer-item/.tr-name/.tr-bar；亮/暗各一遍。 | 40-transfers-empty-light.png<br>91-transfers-panel-2x.png<br>41-transfers-uploading-light.png<br>42-transfers-progress-light.png<br>43-transfers-progress-light.png<br>65-transfers-empty-dark.png | client/src/styles/apps.css:1-50；client/src/windows/Transfers.jsx | 空态复用 Finder 空态组件/尺寸；卡片要么对齐 Finder 40 行，要么明确为“卡片密度”但统一 8r/13px/32 按钮；进度条 6→4/8 二选一并写进规范。 | fixed@8da24fc（卡片 --ui-card-h 64 / 图标 32 / 进度条 4·r-pill；空态换共用 EmptyState） |
| APPS-12 | 设置窗口（侧栏 / 外观选项） | 一致性（侧栏 / 选择控件） | P2 | 设置侧栏项 30/r4、外观选项 30/r4/12.5；Finder 侧栏 36/r8/13、工具按钮 32/r6/14，内容底也不一样。 | 实测：设置 760×580，r8/39h；侧栏 172，#FAFAFA/#242424；项 30h r4 12.5；活动项 #0A7CFF + rgba(10,124,255,.12)；选项 30h r4 12.5；Finder 侧栏 220，项 36h r8 13，活动 #E8EEFF；内容 #F8F6F2。 ↔ 基准：Finder 侧栏 220 / 项 36/r8/13；活动底 #E8EEFF；工具按钮 32/r6。 | 开始菜单 → 设置 → 外观 → 量 .set-nav-item/.set-choice；亮/暗各一遍。 | 57-settings-appearance-light.png<br>92-settings-panel-2x.png<br>97-settings-720w-light.png<br>61-settings-dark-1440.png | client/src/styles/settings.css:135-143；settings.css 侧栏；base.css accent | 侧栏 36/r8/13；选项 32/r6/13；活动色用 --fm-accent/--fm-accent-soft；内容区换暖纸。 | fixed@0007dbd |
| APPS-13 | 简介（Info）· 长文件名 | 布局 / 文字截断 | P2 | 简介窗口遇到长文件名时 h3 被 flex 撑到 498.8px，内容区横向溢出 129px，右侧被裁并出现横向滚动条。 | 实测：窗口 400×480；.info-window scrollWidth 527 / clientWidth 398；h3 498.8×38（14px）；底部出现横向滚动条；同屏 Finder 内容区无横向滚动。 ↔ 基准：Finder 长文件名在列表 40 行内单行省略（468px 内），标题栏 48px 内省略；Info 应在 400px 内换行或省略，不应横向滚。 | Finder 选中 70 字中文名 → 更多 → 属性 → 量 .info-window/h3；亮/暗各一遍；窗口缩到 720 重复。 | 59-info-light-1440.png<br>88-info-overflow-2x.png<br>60-multiwindow-dark-1440.png | client/src/windows/Info.jsx:53-59（.info-head 的 flex 子项没有 min-width:0）；client/src/styles/preview.css .info-head/.info-window | 给 .info-head > div 加 min-width:0；h3 单行省略或 2 行 clamp；路径 p 已有 ellipsis，保持；隐藏横向滚动。 | fixed@45fd42e（.info-head 子项 min-width:0；名称 2 行 clamp + 省略；内容区 overflow-x:hidden；实测 scrollWidth 1266→398） |
| APPS-14 | 预览 · CSV 文件 | 功能 / 表格 | P2 | CSV 被归类为 text，Preview 里 `if (cat === 'csv')` 永远不成立，所以表格预览形同虚设，始终显示原始逗号文本。 | 实测：表格.csv 打开为 .preview-pre（12px mono）原始 4 行文本；无 table/thead/th；页面代码里 CSV 分支存在但不可达。 ↔ 基准：若产品提供 CSV 预览，应渲染 Finder/全局表格规格（表头 25.5/11.5 或 Finder 36/12，行 27/40）；当前连表格都不出现。 | Finder → 文档 → 表格.csv → 更多 → 预览；或双击后观察；亮/暗各一遍。 | 72-preview-csv-dark.png | client/src/store.js:166（csv 归 text）；client/src/windows/Preview.jsx:111-125（cat === 'csv' 分支） | 把 csv/tsv 单独分类（或 Preview 按 extname 判断），再接 .preview-csv 表格；表头/行高统一到第 17 条的表格规范。 | fixed@45fd42e（Preview 按扩展名进表格分支；RFC 4180 解析；全局表格 36/40/13/r8 + hover/选中；保留「查看原文」；宽表横向滚动只落 .ui-table-wrap） |
| APPS-15 | 回收站 · 清空后的选择状态 | 状态 / 交互 | P2 | 清空回收站后列表已 0 项，状态栏仍显示「已选择 1 个」，还原/彻底删除仍可点；点还原才把状态清掉。 | 实测：清空后 trashRows=0，status=`0 个项目\n已选择 1 个`；还原/彻底删除 disabled=false；点还原后 status 变为 `0 个项目`，无通知。 ↔ 基准：选择集应随条目删除而清空；0 项时按钮禁用，状态栏不应出现选择计数。 | 回收站选中 1 项 → 清空回收站 → 确认 → 读状态栏与按钮；再点还原。 | 37-trash-empty-light.png<br>38-trash-empty-stale-selection-light.png<br>90-trash-stale-status-2x.png<br>39-trash-restore-empty-result-light.png | client/src/windows/Finder.jsx:421-429（emptyTrash 只 setState trashCount，不 setSel）；restoreSelected 里 setSel(new Set()) 才清 | emptyTrash/彻底删除/还原成功后都 setSel(new Set())；hasSel 用 entries 过滤后的有效选择计算，0 项时强制 disabled。 | fixed@45fd42e（选择集跟随 entries 收敛；清空/还原/彻底删除后 setSel；工具栏与状态栏用有效计数；三条动作都给 Toast，失败不静默） |
| APPS-16 | 回收站 · 命令栏禁用态 | 状态 / 一致性 | P2 | 同为 disabled，「还原」保留填充块（#C9C3B8 + 白字 op .42），「彻底删除」透明底（文字 op .42），一行两种禁用外观。 | 实测：还原 .tb-new disabled：bg #C9C3B8，color #FFFFFF，opacity .42，70×32/r6；彻底删除 .tb-btn disabled：bg transparent，color #1C1915，opacity .42，90×32/r6；暗色 #524D45 vs transparent。 ↔ 基准：Finder 普通禁用按钮统一 opacity .42 + 同源底色；主按钮禁用也应退成同一套，不应保留填充。 | 回收站未选中任何项 → 量两枚按钮背景/透明度；亮/暗各一遍。 | 34-trash-light-1440.png<br>89-trash-toolbar-2x.png<br>66-trash-dark-1440.png | client/src/windows/finder/FinderToolbar.jsx:311-312（还原用 primary）；finder.css:138-152（tb-new:disabled 保留背景）；finder.css:116-134（tb-btn:disabled 透明） | primary 禁用时也退回透明 + --fm-text-dis；或给两者都保留同一个 #C9C3B8 轮廓；与 UI-12 的旧修复对齐。 || fixed@3c186f9 |
| APPS-17 | 表格 / 列表行（Finder 列表 vs 全局表格） | 一致性（表格 / 列表） | P2 | Finder 列表是 40 高、可排序表头 36、hover/选中；归档/简介/分享表格是 27 高、表头 25.5、无 hover/选中/排序/斑马纹，两套表格语言。 | 实测：Finder 行 40/r8/13，列头 36/12/500，hover rgba(28,25,21,.055)，选中 #E8EEFF + 1px #2F6BFF；归档表头 25.5/11.5，行 27/12，padding 5×9，表头 #FAFAFA/#2B2B2B，无 hover/选中/排序。 ↔ 基准：Finder 表格：表头 36、行 40、13px、r8、hover/选中/排序；全局表格：更密、静态。 | Finder 列表（24 项）→ 量行/列头；预览 归档示例.zip → 量 archive-table；属性 → 量 about-table；分享管理有数据时量 list-table。 | 01-finder-list-light-1440.png<br>07-finder-list-multiselect-light.png<br>08-finder-list-row-hover-2x.png<br>76-preview-archive-table-dark.png<br>80-preview-archive-table-light.png<br>86-finder-list-header-2x.png | finder.css:319-354；preview.css:60-86（.archive-table/.about-table/.list-table）；apps.css:56-60 | 产品先定一张表：Finder 40/36 或全局 27/25.5；若 Finder 为基准，全局表格升级行高/字号/排序/选中；若保留紧凑表，则 Finder 列表不要与之混用同一“表格”语汇。 || fixed@3c186f9 |
| APPS-18 | 空状态 / 错误态 / 骨架 | 一致性（空状态） | P2 | 空状态有三套：Finder 16/13 + 32 按钮、传输 13/11.5 + 24 按钮虚线卡、插件各自居中表单；错误态/骨架也没有共享组件。 | 实测：Finder 空目录/搜索：标题 16/600、说明 13、按钮 32/r6/14、插画 64；传输空态：标题 13/600、说明 11.5、按钮 24/r4/12、r8 虚线；Search 空态 16/32；JSON/MD/Todo 空态为插件自有（13/14、蓝色主按钮）。全局 .win-error 与 .editor-fallback 也是各写一套。 ↔ 基准：Finder 空态：64 插画 + 16/600 + 13 + 32/r6 动作；错误态与空态共用 --fm-text/--fm-text-2。 | 依次进入空文件夹、搜索无结果、清空回收站、传输空态、JSON/MD/Todo 空态；亮/暗各一遍。 | 14-finder-empty-folder-light.png<br>37-trash-empty-light.png<br>40-transfers-empty-light.png<br>73-finder-search-empty-dark.png<br>53-plugin-md-light-1440.png<br>54-plugin-todo-light-1440.png | finder.css:251-262；apps.css:12-25；editor.css:1-35；overlays.css .win-error；examples/plugins（插件自有） | 抽一个宿主 EmptyState（icon/title/desc/actions，16/13/32），传输、窗口错误、编辑器空白复用；插件空态插件作者自选，宿主不强制。 | fixed@8da24fc（EmptyState / ErrorBanner / Skeleton / Tooltip / Toast 五个共用件；10 处换装） |

### 3.3 P3 · 细节 / 打磨

| 编号 | surface | 类别 | 严重度 | 现象（一句话） | 实测值 vs 基准值 | 复现步骤 | 截图 | 疑似来源（文件/token/组件） | 修复建议 | 状态 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| APPS-19 | Finder 列表 · 单选行描边 | 状态 / 细节 | P3 | 单选行（sel-top sel-bot）只有上边框透明，左/右/下是 1px #2F6BFF，选中块顶部像被削掉一条。 | 实测：computed border-top rgba(0,0,0,0)；right/bottom/left rgb(47,107,255)；行高 40、r8；class `sel sel-top sel-bot`。 ↔ 基准：选中行应为完整 1px #2F6BFF 描边 + #E8EEFF 底（多选块内可去边）。 | Finder 列表视图 → 单击一行 → 量 border-top/left/right；放大截图。 | 83-finder-selected-row-2x.png | client/src/styles/finder.css:334-337（.sel-bot 把 border-top-color 置透明，.sel-top.sel-bot 只恢复 border-bottom） | 在 `.sel-top.sel-bot` 同时恢复 border-top-color: var(--fm-sel-line)。 || fixed@3c186f9 |
| APPS-20 | Finder 图标视图 · 超长文件名 | 文字截断 | P3 | 图标视图名称固定 112×40，两行后直接裁切、没有省略号；完整名只能靠原生 title 提示。 | 实测：.nm 112×40，scrollHeight 120，overflow hidden；无 `text-overflow`；tile 有 title=完整名；列表视图同一文件能显示省略号。 ↔ 基准：Finder 列表/标题栏都用单行省略号；图标视图应两行 clamp + 省略号/渐隐，且 tooltip 保留。 | Finder 主目录图标视图 → 70 字中文名 → 量 .nm；切列表对比。 | 00-finder-light-1440.png<br>06-finder-icons-720w-light.png<br>79-finder-fresh-1440-light.png | client/src/styles/finder.css:306-310 | 两行 clamp 生效（display:-webkit-box/line-clamp:2）并加末尾渐隐或省略号；保留 title/aria-label。 | fixed@45fd42e（.nm 两行 -webkit-line-clamp + 省略号；宽度仍 112、不越出 124 格子；title/aria 保留） |
| APPS-21 | Finder 操作反馈（复制路径等） | 一致性（反馈 / 浮层） | P3 | Finder 内操作的反馈走全局白色 r8 toast（13/12），而 Finder 自带的 .finder-toast（#FFFCF8/r12/13/Source Han）是死代码。 | 实测：复制路径 toast：白底 #FFFFFF（暗 #2B2B2B）、r8、13px 标题、12px 正文、右下角；Finder .finder-toast 定义 #FFFCF8/r12/13px/28 按钮，但 grep 无引用。 ↔ 基准：Finder 浮层 #FFFCF8、r12、13px、Source Han；通知应和 Finder 面板同一套材质。 | Finder 选中文件 → 更多 → 复制路径 → 看右下 toast；亮/暗各一遍。 | 33-image-copy-path-toast-light.png | client/src/styles/finder.css:421-432（无组件引用）；client/src/fsops.js:260-263 用 notify；overlays.css .notification | 要么删掉死 CSS 并让 Finder 接受全局 toast，要么实现 Finder 专用 toast 并让 fsops 在 Finder 内走它；二选一。 | fixed@c1f3744 |
| APPS-22 | 编辑器深色 · 行号 | 对比度 | P3 | oneDark 行号 #7D8799 落在 #282C34 上只有 3.86:1，低于 4.5:1；亮色 4.82:1 通过。 | 实测：dark gutter color #7D8799 / bg #282C34 = 3.86:1；light #6C6C6C / #F5F5F5 = 4.82:1。 ↔ 基准：正文/行号 13px 需 ≥4.5:1；Finder 正文 14.85:1，次文字 7.89:1。 | 深色打开 main.js → 量 .cm-gutters 与 .cm-lineNumbers 颜色；计算对比度。 | 20-editor-dark-1440.png<br>21-editor-dark-window-2x.png | client/src/windows/Editor.jsx oneDark；CodeMirror 默认 gutter 色 | 行号提到 #9AA4B5 左右（对 #282C34 ≥4.5）；不改语法色相。 | fixed@0007dbd |
| APPS-23 | 编辑器空白态（记事本） | 空状态 | P3 | 点「记事本」得到一块空白 CodeMirror（1 行、状态 1:1 md），没有 Finder 式空态引导；用户不知道新建/打开/拖入。 | 实测：空白 editor：1 行、状态 `1:1 / md / utf-8 / —`、按钮 保存/另存为；无标题/说明/动作。Finder 空态 16/13/32 + 插画。 ↔ 基准：Finder 空态：64 插画、16/600 标题、13 说明、32/r6 动作；编辑器可给「新建 / 打开文件 / 拖入」三选一。 | 任务栏「记事本」→ 观察空白态；亮/暗各一遍。 | 67-editor-empty-dark.png | client/src/windows/Editor.jsx 无 path 分支；editor.css | 空白时显示宿主空态组件（16/13/32），提供新建/打开/最近文件；不要把空白 CodeMirror 当空态。 | fixed@9998d7a（R3B：空白记事本先显 EmptyState —— 插画 64 / 标题 16px·600「还没有打开文件」/ 说明 13px / 主按钮 32·r6「新建空白文档」；实测点「记事本」即出空态、点按钮后空态消失并挂上 CodeMirror（状态栏 1:1 · md · utf-8），不再是一块空白编辑区） |
| APPS-24 | 插件从开始菜单启动 · 窗口标题 | 功能 / 状态 | P3 | 从开始菜单启动 JSON/Markdown 插件，标题栏显示泛化的「插件」、尺寸用 900×620 兜底，而不是 manifest 的「JSON 工具」980×660；桌面图标启动则正确。 | 实测：开始菜单 → JSON：窗口标题 `插件`、窗口 900×620，iframe 内容标题 `JSON 工具`；manifest 为 JSON 工具 980×660；开始菜单 → Markdown 同样显示 `插件`；桌面双击同插件标题/尺寸正确。 ↔ 基准：窗口标题应等于 app.name（manifest.name），与桌面入口一致。 | 任务栏时钟 → 开始菜单 → 搜 JSON → 打开；对比桌面双击 JSON；看 .window-title 与窗口尺寸。 | 74-plugin-json-dark-1440.png<br>75-plugin-md-dark-1440.png<br>51-plugin-json-light-1440.png<br>53-plugin-md-light-1440.png<br>96-plugin-json-720w-light.png | client/src/desktop/StartMenu.jsx:130-133（activateOrOpen 只传 windowType/props/match，未传 appOpenOpts）；store.js:679-688（桌面 openApp 才带 title/size/geomKey） | StartMenu.launchApp 改用 openApp(app) 或显式传 appOpenOpts(app)（title/size/geomKey）；任务栏同样检查。 | fixed@45fd42e（导出 appOpenOpts 并让 activateOrOpen 接收 opts；开始菜单/任务栏都按 manifest 的 name/width/height/geomKey 开窗） |
| APPS-25 | 终端 · 光标 / ANSI 调色板 | 一致性（配色） | P3 | termTheme 只给 bg/fg/cursor/selection；深色光标是亮绿 #5BE07F，Finder 强调是 #5B8AFF，ANSI 16 色仍是 xterm 默认，未跟主题。 | 实测：--term-cursor #0A7CFF（亮）/#5BE07F（暗）；--term-bg #FFFFFF/#1F1F1F；Terminal.jsx 只读 4 个令牌，没有 color.ansi*；Finder accent #2F6BFF/#5B8AFF。 ↔ 基准：系统唯一强调蓝是 #2F6BFF/#5B8AFF；终端可保留语义色（红/绿/黄），但光标和选中应接主题。 | 深色打开终端 → 观察光标；运行带 ANSI 色的命令/脚本 → 对比 Finder accent。 | 25-terminal-light-1440.png<br>63-terminal-dark-1440.png | client/src/windows/Terminal.jsx:24-40（termTheme）；client/src/styles/base.css term tokens | 光标用 --fm-accent（或明确的终端语义色并文档化）；补 ANSI 16 色令牌，亮/暗各一套；选中用 --fm-sel。 | deferred(光标已接 --ui-accent；ANSI 16 色仍保持 xterm 默认，理由：终端兼容性优先 —— 大量脚本 / 工具（ls --color、git、htop、ansible 等）按标准 ANSI 调色板校验输出，擅自映射会改变既有终端语义与截图对照；若用户要求「终端也跟主题」，需单独设计一份 ANSI 映射表（16 色 + 8 亮色 + 256 色索引）并跑终端兼容性回归，不在本轮范围) |
| APPS-26 | 插件内部（JSON / Markdown / 待办） | 一致性（插件自有） | P3 | 三个插件内部也不一致：JSON 白底，MD/Todo 灰底 #F3F3F3；按钮 29.5/r4/12.5，无 Finder 字体/暖色。插件读宿主 --bg/--accent/--line，宿主换肤会连带改插件。 | 实测：JSON iframe #FFFFFF；MD/Todo iframe #F3F3F3（暗 #202020）；按钮 29.5 高 / r4 / 12.5；字体 Segoe UI；三者均用 var(--bg)/var(--accent)/var(--line)（examples/plugins/*/index.html）。 ↔ 基准：宿主容器应统一；插件内部属于插件作者资产，本轮不要求宿主强改。 | 分别打开 JSON/MD/Todo → 截图/量 iframe 背景与按钮；亮/暗各一遍。 | 51-plugin-json-light-1440.png<br>53-plugin-md-light-1440.png<br>54-plugin-todo-light-1440.png<br>74-plugin-json-dark-1440.png<br>75-plugin-md-dark-1440.png | examples/plugins/json/index.html:54-122；md/index.html；todo/index.html:47-90（均为插件自有 CSS） | 只记录，不建议宿主强改插件；给插件作者提供 --fm-* 兼容映射与“暖纸”示例，让插件自行迁移；宿主换肤前通知插件作者/做视觉回归。 | fixed@4801fe0（三个内置插件都读宿主 --bg/--text/--line/--accent 系令牌：实测正文 #F4F1EC / 暗 #23211D、工具条 #F8F6F2 / #1C1B18；控件统一 32 / r6 / 13（改前 json 30·12.5、md 30·12.5、todo 36·14）；兜底调色板与字体栈同宿主暖纸；plugin.json 升到 1.0.2，启动同步刷新安装副本（/pa 入口 X-Plugin-Version=1.0.2）；代码高亮 / 语义色不动） |

## 4. 覆盖面与未覆盖

| 要求 surface | 实际覆盖 | 结果 / 编号 |
| --- | --- | --- |
| 1 代码/文本编辑器 | 亮/暗、main.js、长文 240 行、脏标记、保存、720 宽、空白态 | APPS-03/05/06/07/22/23；脏标记 ● + 状态「未保存」实测可用；720 下状态栏 718/718 无溢出 |
| 2 终端 | 亮/暗、真实 dir、选中、右键菜单、680 宽 | APPS-03/05/06/08/25；tabs 678/678 无溢出 |
| 3 图片预览 | 亮/暗、缩放 150%、旋转 90°、适应、下载/复制路径、用编辑器打开 | APPS-01/03/05/09；复制路径实测写入 `/图片/示例图片.png`（产品约定的根路径，不是 OS 绝对路径） |
| 4 回收站 | 亮/暗、5 项/2 项、图标/列表、恢复、彻底删除、清空、空态 | APPS-15/16；确认框为全局样式（APPS-04） |
| 5 四个插件 | JSON/Markdown/待办 亮/暗；文本面无独立插件 | APPS-10/24/26；main 的 examples/plugins 只有 json/md/todo/hello/filelink-probe，无「文本」插件；文本面用内置记事本（Editor）覆盖 |
| 6 上传/传输 | 空态、1GB 成功 0%→100%、6GB 413 失败、取消 | APPS-02/11；1GB 1.5s 内完成，中途只能捕获 0% 帧；6GB 无限 413 |
| 7 表格/列表 | Finder 列表 25 行、排序、hover、多选、滚动到底；归档表；属性表；CSV 预览 | APPS-17/14/19/20；CSV 表格分支不可达 |
| 8 表单控件 | Finder 搜索/重命名、分享对话框 select/checkbox/number/password、属性 input/checkbox、设置选项、传输按钮 | APPS-05/13/18；原生 checkbox 13–15px，无 accent-color；输入 35/26 两档 |
| 9 空/错/骨架 | Finder 空目录/搜索空、回收站空、传输空、插件空、路径错误；编辑器骨架未捕获 | APPS-18/23；路径错误 `.finder-path-err` 实测 #2E2B26 r6 400×62，正常；骨架 chunk 已缓存，未能稳定截到 |
| 10 Finder 自身 | 列表/图标、hover、多选、F2、右键、删除确认、回收站、空态、25 项滚动、720 宽、最大化/还原 | APPS-04/15/16/17/19/20/21；基准自身的重命名/三级文字/视口问题见第 6 节 |

未覆盖 / 无法测试：
- 视频、音频、PDF 预览：临时 FILE_ROOT 没有可用的真实样本；PDF 会落 Chrome 内建 iframe，本身不可主题化。
- 编辑器首次打开的 EditorSkeleton：生产包 chunk 已缓存，加载 <100ms，未能稳定捕获；未用网络阻断故意制造失败。
- 分页 / 加载更多：Finder、预览、分享、传输均无分页 UI；Finder 25 项全量渲染（scrollHeight 1042 / clientHeight 555）。
- 多选使用 Ctrl+Click 合成事件（agent-browser CLI 的 click 不提供修饰键）；选中态/计数用真实渲染核对。
- 插件内部为 sandboxed iframe（allow-scripts allow-forms，无 same-origin），无法直接 eval；用 accessibility ref + computed styles + 截图取样。

## 5. 修复建议（按批次，不改本轮代码）

1. **先定表面令牌**：把 Finder 的六层表面色提升为全局语义令牌（或反向把 `--win-bg/--bar-bg/--panel-bg/--line` 指向 `--fm-*` 同值）。先改窗口/面板/工具条，再改控件；APPS-03/06/07/08/09/10/11/12 会一起收口。
2. **统一控件刻度**：32（主/工具）、28（紧凑）、24（状态栏 icon）；输入 32/r6；圆角 4/6/10/16。APPS-05 是所有窗口的共同前置。
3. **修两个功能 bug**：APPS-01 的编辑器类型守卫、APPS-02 的上传大小/重试/取消；这两条不依赖视觉改版。
4. **补三个状态**：APPS-13 Info 的 min-width/ellipsis、APPS-14 CSV 分类、APPS-15 清空后 setSel；都是局部小改，收益高。
5. **表格与空态二选一**：产品先定“Finder 40/36 可选排序”还是“全局 27/25.5 紧凑表”；APPS-17/18 不要两边都留。
6. **插件边界**：宿主只改 chrome；插件内部由插件作者迁移（APPS-10/24/26），不要在宿主 CSS 里强改 iframe 内类名。

## 6. 与 shell 审计的边界（避免双计）

| 本报告条目 | 已由 shell.md 覆盖 | 处理 |
| --- | --- | --- |
| APPS-03 应用内容表面 | SHELL-01（全系统冷白 vs 暖纸） | 本条只列应用内容区实测与派活拆分；总数不重复计外壳窗口 |
| APPS-04 Finder 内对话框 | SHELL-09（对话框规格） | 本条补 Finder 内证据、危险色 #C42B1C vs #C43C2C |
| 1024 视口窗口不回收 | SHELL-04 | 本报告不另编号；截图 `03-finder-list-light-1024.png` 显示 Finder 搜索/类型列被裁，`78-finder-fresh-1024.png` 显示首开 984 宽正常 |
| 模态 Tab 焦点逃逸 | SHELL-05 | 本报告不另编号；`71-share-dialog-tab-focus-dark.png` 显示焦点落到背景 Finder 剪切按钮（2px #5B8AFF 环） |
| 右键菜单玻璃/字体 | SHELL-08 | 本报告不另编号；矩阵保留对照 |
| 主按钮 3.93:1 | SHELL-11 | 本报告不另编号；矩阵保留对照 |
| 列头 3.44:1 / 重命名输入 #0A7CFF | shell.md §1.2 | 本报告不另编号；截图 `86-finder-list-header-2x.png` / `13-finder-F2-rename-longname-light.png` 可复用 |

## 7. 截图索引（本报告引用）

`shots/ui-audit/apps/` 下共 102 张；本报告引用：

`00` Finder 亮 1440 · `01` 列表 · `02` 1280 · `03` 1024 溢出 · `04` 最大化 · `05/06` 720 宽 · `07` 多选 · `08` 行 hover · `09` Finder 菜单 · `10/11/12` 删除确认 · `13` F2 · `14` 空目录 · `15/16/17` 25 项 · `18` 暗 Finder · `19` 暗对话框 · `20/21/22` 暗编辑器 · `23/24` 亮编辑器/脏 · `25–28` 终端 · `29/30` 长文 · `31/32/33` 图片/二进制/Toast · `34–39` 回收站 · `40–49` 传输/上传 · `50` 桌面 · `51–54` 插件 · `55` 开始菜单 · `56/57` 设置 · `58` 条目菜单 · `59/60` Info · `61/62` 暗设置/Todo · `63/64` 暗终端/图片 · `65` 暗传输 · `66` 暗回收站 · `67` 空编辑器 · `68` 路径错误 · `70/71` 分享对话框/焦点 · `72` CSV · `73` 搜索空态 · `74/75` 插件标题 · `76/80` 归档表 · `77` 拖拽 · `78/79` 1024/1440 首开 · `81` 分享亮 · `82` 缩放旋转 · `83` 选中行 · `84/85` 720 编辑器/680 终端 · `86/87` 列头/占位 · `88–94` 本地 2× 裁切（Info 溢出 / 回收站工具条 / 回收站状态 / 传输面板 / 设置面板 / 分享表单 / 终端标签）· `95/96/97` 720 图片/插件/设置。

