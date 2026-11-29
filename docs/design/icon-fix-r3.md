# 图标修复 R3（图标家族收敛 + 最后的 P3 基线）

- 基线：`5c1682c`（R2b）；分支 `feat/finder-redesign`；不部署、不合并
- 规则：**菜单 / 工具栏 / 侧栏 / 列头 / 空态按钮 / 窗口控制 === 家族 A（16 视框 / 1.4 / round / `currentColor`）**；
  `icons.jsx` 的 48/24 只允许出现在应用大图标（任务栏固定应用、开始菜单应用行、桌面应用图标）；
  48 彩色文件图标不进 UI 控件
- commit：`refactor(icons): 菜单/工具栏收敛到 16 线型` + `refactor(winctl): 窗口控制统一 SVG`

---

## 1. 改了什么

### 1.1 新建▾ / 右键新建（4 项）

| 位置 | 改前 | 改后 |
| --- | --- | --- |
| 工具栏 新建▾ | 48 彩色文件图标压 16px（有效描边 0.4–0.7px） | `IconNewFolder / IconNewFile / IconNewMd / IconNewJson`（16 线型） |
| 空白右键 新建▸ | 文件夹/文本文档用 48 彩色图标（且只有 2 项） | 同样 4 项、全部 16 线型，与工具栏一致 |

### 1.2 列头排序箭头（10px 专用档）

- 改前：`IconChevUp/Down` 是 16 视框，缩到 10px 后有效描边 **0.94px**（比工具栏 1.4px 细一档）。
- 改后：新增 `IconChevUp10 / IconChevDown10`（10 视框、1.4 描边、同一路径语汇），10px 下有效描边 **1.4px**，与 16px 图标同粗。
- 实测：`viewBox=0 0 10 10`、盒子 10×10、CSS stroke 1.4px → 有效 1.4px。

### 1.3 窗口控制三键（统一 SVG）

| | 改前 | 改后 |
| --- | --- | --- |
| Finder 标题栏 | 28×28 按钮 + 16px SVG（IconMin/Max/Restore/Close，1.4） | 不变 |
| 其它窗口标题栏 | 46×38 按钮 + **CSS mask 14px 字形（1.0px）** | 46×38 按钮 + **同一套 16px SVG（1.4）** |
| 最大化的还原态 | `.window.maximized .tc-max::before` 另一张 mask | 同一 `IconRestore` 组件 |
| 关闭键 hover/active | `::before` 背景色变白 | `color: var(--on-danger)`，SVG 跟 currentColor |

- 删除的样式：`.tc::before`、`.tc-min::before`、`.tc-max::before`、`.tc-close::before`、`.window.maximized .tc-max::before`、`.window:not(.focused) .tc::before`、`.finder-winctl .tc::before`。
- 确认无其它依赖：全仓 `tc::before` 引用为 0（grep 通过）；`uitest` 里没有锁 mask 的断言。
- 未聚焦态改用 `color: color-mix(...45%, transparent)`，仍是同一套颜色令牌。
- 盒子差异是允许的（28×28 vs 46×38，各自标题栏规格），**图标源 / 描边 / hover 行为一致**。

### 1.4 设置分区导航

- 改前：插件 `IconPlugin`（48 视框 / stroke 3.48）、外观/关于（24 视框 / 2）混在 16px 盒里。
- 改后：插件 `IconPlugin16`、关于 `IconInfo`（16 家族）；插件空态/卡片插图也换成 `IconPlugin16` 放大，
  关于 logo 换成 `IconInfo` 放大——同一家族，放大不换风格。

### 1.5 零散局部图标收编

| 局部定义 / 旧集 | 处理 |
| --- | --- |
| `StartMenu.jsx` 内的 `IconLock`（24 视框 / 2） | 删除局部定义，改用 `FinderIcons.IconLock16` |
| 开始菜单搜索图标（icons.jsx 24） | 改 `IconSearch`（16） |
| 开始菜单命令行（新建/上传/最小化全部） | `IconNewFolder / IconUpload / IconShowDesktop`（16） |
| 开始菜单「最近打开」（48 彩色文件图标） | 改 `IconEditor / IconEye`（16）；应用行仍用 AppIcon（白名单） |
| 任务栏托盘 铃铛/开始/磁盘/传输（15–17px 的 24 视框） | 新增 `IconBell16 / IconWindows16 / IconDisk16 / IconTransfer16`（16） |
| 磁盘刷新、插件窗口刷新 | 改 `IconRefresh`（16） |
| 预览上一个/下一个（24 视框 chevron） | 新增 `IconChevLeft / IconChevRight`（16） |
| 终端标签下拉 chevron（24） | 改 `IconChevDown`（16） |
| 传输「上传」按钮 / 空态（旧集上传箭头） | 改 `IconUpload`（16），空态用同族放大到 22 |

---

## 2. 新增图标（10）

| 名字 | 视框 | 覆盖 |
| --- | --- | --- |
| `IconChevUp10` / `IconChevDown10` | 10 | 列头排序箭头（同源专用档） |
| `IconBell16` | 16 | 任务栏通知铃铛 |
| `IconWindows16` | 16 | 时钟弹层系统条「开始」 |
| `IconDisk16` | 16 | 系统条「磁盘监控」 |
| `IconTransfer16` | 16 | 托盘/系统条「传输」 |
| `IconPlugin16` | 16 | 设置导航「插件」+ 插件空态/卡片插图 |
| `IconLock16` | 16 | 开始菜单「锁定」 |
| `IconChevLeft` / `IconChevRight` | 16 | 预览上一个/下一个 |

其余全部复用既有家族 A 图标。

---

## 3. 断言与实测

| 断言 | 结果 |
| --- | --- |
| 静态 UI（工具栏/任务栏/侧栏/标题栏/导航）无 48·24 视框 | 通过（白名单：`.tb-app`、`.tb-win`、`.win-more-ico`、`.sm-app`、`.sm-recent`、`.desktop-appicon` 等应用大图标与插图） |
| 菜单项（全局右键 + Finder 更多▾）图标全部 16 视框 | 通过 |
| 窗口控制：Finder / 普通窗口同一 `svg` 内容、16 视框、1.4 描边 | 通过（`html` 相等 + stroke 1.4） |
| 列头箭头有效描边 1.4px（改前 0.94） | 通过（10 视框 / 10px / 1.4） |
| 新建▾ 与右键新建 4 项图标均 16 视框 | 通过 |
| 48/24 视框在 UI 控件中出现次数 | **0**（白名单场景除外） |

**旧断言改写（未删）**：Finder 右键「新建」子菜单 2 项 → 4 项（与工具栏对齐，R3 有意变更）。

**测试**：`test:fast` **595/595**（core 502 / dev 34 / openwith 59）；`finder-toolbar` **203/203**；build 通过。

---

## 4. 截图（`shots/icon-audit/family-r3/`）

| 文件 | 内容 |
| --- | --- |
| `01-new-menu.png` | 新建▾ 4 项（16 线型） |
| `02-col-arrow-zoom.png` | 列头排序箭头 4× 放大（有效 1.4px） |
| `03-winctl-finder.png` | Finder 标题栏三键（28×28 / 16 SVG / 1.4） |
| `04-winctl-generic.png` | 普通窗口三键（46×38 / 同一 SVG / 1.4） |
| `05-settings-nav.png` | 设置导航：插件 / 外观 / 关于全部 16 家族 |
| `06-startmenu.png` | 开始菜单：搜索、命令行、最近、底部按钮全部 16 家族 |

---

## 5. 未做

- 桌面与文件窗口的大图标网格仍用 48 彩色文件图标（规则允许：文件类型大图标）
- 插件 SDK 图标协议（R2b 已说明，属平台改动）
- R4：禁用态 / 焦点环 / reduced-motion / a11y / 列表大小列 / 面包屑 ✎ 等设计稿遗留 P3