# 设计稿验收遗留 P3 修复（R4）

- 基线：`ee7cbec`（R3）；分支 `feat/finder-redesign`；不部署、不合并
- 三个 commit（按主题，actual hash 见 `git log`）：
  1. `feat(ui): 禁用态叠 opacity .42 + 焦点环按设计稿`
  2. `feat(a11y): reduced-motion 全局归零 + 名称/aria 校正`
  3. `fix(finder): 列表与几何细节（R4）`

---

## 1. 禁用态：只换色 → 叠 opacity .42

| | 改前 | 改后 |
| --- | --- | --- |
| 工具栏 / 菜单禁用项 | `color: var(--fm-text-dis)`（#B0AAA0 / #6A655C），opacity 1 | 颜色与可用态同源，整体 `opacity: .42` |
| 亮色实测 | 可用 14.47:1（#1C1915 on #EDE9E2）；禁用色另算 | 可用 **14.47:1**，禁用合成色 rgb(149,146,140) 对比 **2.56:1**，差 **11.91** |
| 暗色实测 | 可用 13.07:1（#F3F0EA on #2A2723） | 可用 **13.07:1**，禁用合成 rgb(126,123,119) 对比 **3.53:1**，差 **9.54** |
| 相对亮度（暗色） | 可用 0.873 | 禁用 **0.199**（差 0.674，肉眼可辨） |

> 「禁用与可用对比度差 ≥2.0」的旧断言保留，但改为按**合成后有效色**计算（颜色相同、透明度不同）。

---

## 2. 焦点环

| 控件 | 改前 | 改后（实测） |
| --- | --- | --- |
| 「新建」主按钮 | `outline: 2px var(--fm-focus)` —— accent 环压在 accent 底上几乎不可见 | **2px solid rgb(255,255,255)**（设计稿 outline-color:#fff） |
| 窗口控制三键 | 浏览器默认 `auto 1px` | **2px solid rgb(47,107,255)**，`outline-offset:-2px`（Finder 与普通窗口同一规则） |
| 其余工具栏控件 | 2px `--fm-focus` | 保持 2px；亮/暗底均可见（Finder 测试的 Tab 巡检覆盖 12 个停靠点） |

---

## 3. reduced-motion 全局归零

- 新增一条全局规则（`base.css`）：`prefers-reduced-motion: reduce` 下
  `*, *::before, *::after { animation-duration: 1ms !important; transition-duration: 1ms !important; ... }`；
  删除 `.fm-menu` / `.context-menu` 两处组件级重复规则。
- 实测（媒体模拟后取 3 个典型元素）：

| 元素 | 正常 | reduce |
| --- | --- | --- |
| `.finder-toolbar .tb-btn` | `transition: background-color .1s` | **0.001s** |
| `.tb-app`（任务栏固定应用） | `.1s` | **0.001s** |
| `.finder-winctl .tc`（窗口控制） | `.08s` | **0.001s** |

---

## 4. 无障碍

| 项 | 改前 | 改后 |
| --- | --- | --- |
| `.crumbs-wrap` | 已有 `role="group"`（本次复核确认，无需改） | 同 |
| 图标视图名称 | `<wbr>` 拆词，无障碍名多一个空格 | 列表项/图标项均加 `aria-label={entry.name}`，与可见文件名逐字一致 |
| 最大化按钮 | 最大化后 `aria-label` 仍是「最大化」 | 最大化后 **「还原」**（Finder 与普通窗口都改） |
| `agent-browser a11y` 违规数 | violations **1**（region / moderate / 32 节点）、incomplete 1（color-contrast，壁纸背景无法判定） | violations **1**（同一条 region，属页面 landmark 结构，非本轮范围）、incomplete 1 |

> axe 没有把 `<wbr>` 断词记为违规（它不检查可访问名里的空格），所以违规数不变；这一条由新增断言「aria-label === data-name」锁定。

---

## 5. 列表细节

| 项 | 改前 | 改后 |
| --- | --- | --- |
| 文件夹「大小」列 | `—` | **空**（与设计稿一致） |
| 行内文字行盒 | `line-height: normal` → 19px 行盒，文字顶 y=150.5 | **22px 行盒**，文字顶 **y=149.0**（上移 **1.5px**，正好对上设计稿偏差） |
| 行高 | 40px（但窗口变矮时会被 flex 压到 <40） | 40px + `flex: none`（不再被压缩，实测 24→40） |
| 560 窄窗工具栏分隔线 | 下载收进「更多」后两条分隔线并排 | 分隔线按可见分组条件渲染：实测 4 条、**并排 0 条、悬空 0 条**；少一条线后「粘贴」还能留在一级 |

---

## 6. 面包屑「✎」

- `.crumbs-wrap` 里新增 `button.crumb-edit`（`IconRename` 12px，2px focus 环，hover 底色），点击直接进入路径编辑（等同 Ctrl+L）。截图 `05-crumbs-edit.png`。

---

## 7. 几何持久化

- `openWindow` 首帧按当前视口限幅后，若宽/高被压小则**写回** `cloudnine-win-geom`。
- 实测（1024×768）：窗口 **984×563**、右缘 994 ≤ 1024，`localStorage.finder = {x:10,y:6,w:984,h:563}`；
  关闭后重开仍是 984 宽，不再越界。改前：限幅结果不落盘，重开仍用 1440 的 1160 宽。

---

## 8. 断言与测试

| 断言 | 结果 |
| --- | --- |
| 禁用态 opacity .42 + 合成对比度差 ≥2（亮/暗） | 通过（亮 11.91 / 暗 9.54） |
| 新建 2px 白环、窗口控制 2px accent | 通过 |
| reduced-motion 下 3 个元素 ≤1ms | 通过 |
| aria-label = 文件名、最大化后「还原」 | 通过 |
| 列表 22px 行盒 + 中心偏差 ≤0.5px、文件夹大小为空 | 通过 |
| 560 宽无并排/悬空分隔线 | 通过 |
| 1024 限幅写回 + 重开不越界 | 通过 |

**测试**：`test:fast` **599/599**（core 506 / dev 34 / openwith 59）；`finder-toolbar` **207/207**；`desktop` **63/63**；build 通过。

**旧断言改写**：①「禁用态不用 opacity（opacity=1）」→「叠 opacity .42」；②两处「禁用 vs 可用对比度差」改为按合成色计算；③「文件夹大小显示 —」→「为空」。

---

## 9. 截图（`shots/design-r4/`）

| 文件 | 内容 |
| --- | --- |
| `01-focus-new.png` | 「新建」白色 2px 焦点环 |
| `02-focus-winctl.png` | 窗口控制 2px accent 焦点环 |
| `03-disabled-light.png` / `04-disabled-dark.png` | 亮/暗禁用态（opacity .42） |
| `05-crumbs-edit.png` | 面包屑 ✎ 编辑入口 |
| `06-list-row.png` | 列表行（22px 行盒、大小列空） |
| `07-560-toolbar.png` | 560 宽工具栏（无双分隔线） |
| `08-geometry-1024.png` | 1024 下窗口 984 宽、右缘不越界 |