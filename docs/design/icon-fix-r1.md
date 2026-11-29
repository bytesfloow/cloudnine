# 图标修复 R1（只做 P1 + 用户点名项）

- 基线：`main` @ `964b7c8` + 上一轮盘查（`docs/design/icon-audit.md`）
- 范围：**P1 65 处 + 8 处语义错 + 任务栏 4 枚 + 工具栏空档**；P2/P3 与「五套图标家族全量收敛」明确不做
- 全局菜单**不加高、不加宽**：行高仍是 27、文字缩进仍是 28、勾选列仍是 14（只把 16px 图标放进这一列）
- 不部署；本轮只交付 **一个 commit**

---

## 1. 结果

| 项 | 结果 |
| --- | --- |
| P1 条目 | **65 / 65 全部有去向**（全部修了，无遗留） |
| 语义错 | **8 / 8**（回收站 6 + 打开 1 + 设置外观 1） |
| 任务栏固定应用 | 4 / 4 重做（中性闲置色 + 仅激活 accent） |
| 工具栏空档 | 55px → **0**（分享按钮归位） |
| 新增图标 | 16px 线型 **20 枚** + 20px 任务栏 **4 枚**，全部同族（`currentColor` / 圆头圆角） |
| 复用现有图标 | 20+ 处（跳转列表 4、终端 4，以及菜单里的剪切/复制/粘贴/重命名/删除/下载/上传/属性/分享/粘贴为副本等直接沿用原图标） |

---

## 2. P1 逐条映射（审计条目 → 修了 / 没修）

| # | 审计条目（`icon-audit.md` §3） | 处数 | 去向 | 落地 |
| --- | --- | ---: | --- | --- |
| 1 | 文件管理器 · 工具栏「上传↔下载」空档 | 1 | **修了** | 分享按钮回到原位（图标按钮，能力 `shareItem` 早已存在）。实测洞 55px → 0：上传右缘 542 → 分享 563（21，正常分隔）→ 分享宽 32 → 下载 597（2，正常按钮间距） |
| 2 | 右键·文件「打开」（语义错 + 空槽） | 2 | **修了** | `IconFolderOpen`；空槽被图标填满，文字缩进仍 28 |
| 3 | 更多▾ 11 项缺图标 | 11 | **修了** | 预览 `IconEye`、打开方式 `IconOpenWith`、压缩 `IconArchive`、解压到 `IconArchiveExtract`、复制路径 `IconCopy`、排序方式 `IconSort`、视图 `IconEye`、全选 `IconSelectAll`、取消选择 `IconSelectNone`、清空剪贴板 `IconClipboardClear`、前往文件夹 `IconFolderOutline` |
| 4 | 查看▾ 2 项缺图标 | 2 | **修了** | 排序方式 `IconSort`、显示隐藏文件 `IconEyeOff` |
| 5 | 右键·空白 4 项缺图标 | 4 | **修了** | 新建 `IconNewFolder`、查看 `IconEye`、排序方式 `IconSort`、在终端中打开 `IconTerminal` |
| 6 | 回收站工具栏语义错 | 2 | **修了** | 还原 → `IconRestoreItem`（不再用刷新）；清空回收站 → `IconTrashX`（与彻底删除 `IconDelete` 区分） |
| 7 | 回收站右键项语义错 | 2 | **修了** | 放回原处 `IconRestoreItem`、清空回收站 `IconTrashX` |
| 8 | 回收站·更多▾（5 缺 + 2 语义） | 7 | **修了** | 放回原处 / 清空回收站 / 视图 / 排序方式 / 全选 / 取消选择 / 前往文件夹 |
| 9 | 桌面·文件右键（12 缺 + 1 空档） | 13 | **修了** | 12 枚图标全部就位；缩进 28 的列里现在有图标，不再是空白带 |
| 10 | 桌面·空白右键 9 项 | 9 | **修了** | 查看 / 排序方式 / 刷新 / 粘贴 / 新建 / 上传文件… / 上传文件夹… / 剪贴板 / 在终端中打开 |
| 11 | 任务栏·跳转列表 4 项 | 4 | **修了** | 复用标题栏同一套 `IconRestore/IconMin/IconMax/IconClose` |
| 12 | 编辑器·文件▾ 3 项 | 3 | **修了** | `IconSave` / `IconSaveAs` / `IconClose` |
| 13 | 终端·标签菜单▾ 5 项 | 5 | **修了** | `IconPlus` / `IconClose` / `IconEraser`（新画橡皮）/ `IconRefresh` / `IconClose` |
| | **合计** | **65** | **65 修了 · 0 遗留** | |

> 空档的 3 处里：工具栏 1 处（分享归位）、桌面菜单 1 处（缩进列被图标填满）、Finder 菜单 1 处（同上）。**没有新增任何空白列**：全局菜单沿用原有 14px 勾选列，无图标时保持原样，不会出现「左边缘参差」。

### 2.1 8 处语义错

| 位置 | 改前 | 改后 |
| --- | --- | --- |
| 右键·打开（文件/桌面/回收站外的所有入口） | 上传箭头（↑） | `folder-open` |
| 回收站工具栏·还原 | 刷新（环形箭头） | `restore-item`（逆时针 + 箭头） |
| 回收站右键·放回原处 | 刷新 | `restore-item` |
| 回收站更多·放回原处 | 刷新 | `restore-item` |
| 回收站工具栏·清空回收站 | 与「彻底删除」同一个垃圾桶（outerHTML 相同） | `trash-x`（垃圾桶 + ×） |
| 回收站右键·清空回收站 | 同上 | `trash-x` |
| 回收站更多·清空回收站 | 同上 | `trash-x` |
| 设置·分区「外观」 | 眼睛（查看语义），24 视框 2px | `palette`（16 视框 1.4） |

---

## 3. 全局菜单图标槽（不改尺寸）

| 项 | 改前 | 改后 |
| --- | --- | --- |
| 行高 | 27px | **27px（不变）** |
| 面板 | min-width 210 / padding 4 / r8 / 纯色 / `pop .1s` | **完全不变** |
| 勾选列 | 14px，未选中时空白 | **14px**，同一列现在承载 16px 图标；未选中且无图标时仍是空白（不新增槽） |
| 文字缩进 | 28px | **28px（不变）** |
| 图标尺寸 | 无 | 16×16（在 14px 盒里居中，左右各溢出 1px 落进 4px gap，肉眼不重叠） |
| 勾选 | 文字「✓」 | 文字「✓」（未改） |

实测：`.dropdown-item` 高 27、`.di-check` 14×16、缩进 28、面板 210/8px/纯色 `--menu-bg`、`backdrop-filter: none`。

---

## 4. 新增图标（24 枚，全部同族）

### 4.1 16×16 线型（`client/src/windows/finder/FinderIcons.jsx` 第二批，20 枚）

`IconFolderOpen`、`IconArchive`、`IconArchiveExtract`、`IconOpenWith`、`IconEye`、`IconEyeOff`、`IconSort`、`IconSelectAll`、`IconSelectNone`、`IconClipboardClear`、`IconTerminal`、`IconEditor`、`IconNewFolder`、`IconTrashX`、`IconRestoreItem`、`IconSendTo`、`IconSave`、`IconSaveAs`、`IconEraser`、`IconPalette`

规格：`viewBox 0 0 16 16`、`stroke="currentColor"`、`stroke-width 1.4`、`stroke-linecap/linejoin="round"`、`fill="none"`。与既有 32 枚同一模块、同一写法，没有引入新目录/新依赖。

### 4.2 20×20 任务栏（`client/src/apps/AppIcons.jsx`，4 枚）

`AppIconFiles`、`AppIconTerminal`、`AppIconEditor`、`AppIconTransfer`：`viewBox 0 0 20 20`、`stroke-width 1.5`（20 盒 ≈ 16 盒的 1.4 视觉等粗）、`currentColor`、圆头圆角、20 盒内留 2px 光学边距。

### 4.3 直接复用（不新画，20+ 处）

跳转列表 4 → `IconRestore/IconMin/IconMax/IconClose`；终端 4 → `IconPlus/IconClose/IconRefresh/IconCopy…`；回收站刷新、传输重试 → `IconRefresh`；浅色/深色 → `IconSun/IconMoon`；前往文件夹 → `IconFolderOutline`；空态上传/发送到·下载 → `IconUpload/IconDownload`；窗口控制 4 → 同上；通知类型 → `IconCheck/IconInfo/IconClose`。

---

## 5. 实测值

### 5.1 每个菜单的图标覆盖（live DOM 计数）

| 菜单 | 条目 | 有 16px svg | 备注 |
| --- | ---: | ---: | --- |
| 桌面·文件右键（压缩包） | 12 | **12** | 含「解压到…」；普通文件为 11/11 |
| 桌面·空白右键 | 9 | **9** | 含「剪贴板」父项 |
| 任务栏·跳转列表 | 4 | **4** | 全部复用标题栏图标 |
| 编辑器·文件▾ | 3 | **3** | |
| 终端·标签菜单▾ | 5 | **5** | |
| 文件管理器·更多▾（选中单文件） | 21 | **21** | 含 5 个条目级动作 |
| 文件管理器·查看▾ | 5 | **5** | |
| 回收站工具栏 | 8 | **8** | 还原 / 彻底删除 / 清空 三枚语义互不相同 |

### 5.2 工具栏空档

| 量 | 改前 | 改后 |
| --- | ---: | ---: |
| 上传右缘 → 下载左缘 | **55px**（21 + 32 占位 + 2） | **0**（21 + 32 分享按钮 + 2） |
| `.tb-gap` 占位 | 32px | 已删除（CSS 规则与 JSX 节点都删了） |

### 5.3 任务栏四枚

| 量 | 实测 |
| --- | --- |
| 可点区 `.tb-app` | 34×34，圆角 8 |
| 图标盒 `svg` | 20×20，居中偏移 7/7 |
| 字形边距（左/右/上/下） | 文件 2.6/2.8/4.4/4.2；终端 2.6/2.6/4.1/4.1；记事本 4.0/4.0/3.2/3.2；传输 3.4/3.4/4.2/4.2 |
| 闲置色 | `rgba(244,241,236,.86)`（合成 rgb(212,212,211)，对底 10.90:1） |
| 悬停色 | `rgb(244,241,236)`（100%） |
| 激活色 | `#2F6BFF`（`--desk-accent`，对底 3.60:1；非文本图形 ≥3:1） |
| 运行（非激活） | 中性色 + 9×2 短横（`--desk-muted`），行为不变 |

> 口径说明：**没有 22×22 的盒子**；任务栏固定应用是 34 盒 + 20 字形，窗口按钮 `.tb-win` 高 32、图标 20。

---

## 6. 截图（元素级，`shots/icon-audit/`）

| 类 | 改前 | 改后 |
| --- | --- | --- |
| 桌面·文件右键 | `desktop-item-menu.png` | `menu-r1/01-desktop-file.png` |
| 桌面·空白右键 | `desktop-blank-menu.png` | `menu-r1/02-desktop-blank.png` |
| 任务栏·跳转列表 | `taskbar-jumplist.png` | `menu-r1/03-taskbar-jump.png` |
| 编辑器·文件▾ | `editor-file-menu.png` | `menu-r1/04-editor-file.png` |
| 终端·标签菜单▾ | `terminal-tab-menu.png` | `menu-r1/05-terminal-tab.png` |
| 文件管理器·更多▾ | `finder-more-menu.png` | `menu-r1/06-finder-more.png` |
| 文件管理器·查看▾ | `finder-view-menu.png` | `menu-r1/07-finder-view.png` |
| 回收站工具栏（语义错） | `finder-trash-toolbar.png` | `menu-r1/08-trash-toolbar.png` |
| 工具栏空档 → 分享归位 | `finder-toolbar-gap.png` | `menu-r1/09-toolbar-share.png` |
| 任务栏四枚 | `menu-unified/taskbar-icons-before-after.png` 上排 | 同图下排 + `menu-r1/10-taskbar-pinned-idle.png` |

---

## 7. 测试与构建

| 项 | 结果 |
| --- | --- |
| `npm run test:fast`（core + dev-plugin + openwith） | **576/576 通过**：core 483、dev-plugin 34、openwith 59 |
| `desktop` 套件（额外跑，桌面/菜单/任务栏） | **44/44 通过** |
| `npm run build`（TEMP/TMP=testroot/build-tmp） | 通过，3.85s |
| 新增断言 | 全局菜单行高 27、面板 210/r8/无模糊（回归锁）、空白右键 9 项全 16×16、文件右键 11–12 项全 16×16、缩进 28、跳转列表 4 项全 16×16 |

---

## 8. 明确未做（下一轮）

| 类别 | 处数 | 理由 |
| --- | ---: | --- |
| P2：排序/视图/打开方式等子菜单项、桌面子菜单、账户/通知/更多窗口、传输/分享/设置外观按钮、终端右键、编辑器编辑菜单 | 69 | 本轮只做 P1；子菜单二次点开频率低，留到 P2 批次与「图标家族收敛」一起做 |
| P3：新建▾ 48 视框压 16、列头 10px 箭头、终端 `＋/×` 字符、窗口控制两套实现 | 10 | 属一致性打磨，需要单独回归（窗口控制涉及 4 个窗口的点击区） |
| 五套图标家族全量收敛 | — | 独立工程：48 应用图标、24 线型、CSS mask、彩色文件图标都要改，牵动任务栏/开始菜单/插件商店 |

---

## 9. 已知取舍

1. **图标列复用 14px 勾选列**：16px 图标左右各溢出 1px 进 4px gap，换取「行高 27 / 缩进 28 / 面板宽度」全部不动。若以后要 14px 内不溢出，只能把图标画成 14 视框（不建议，会与 Finder 的 16 视框不一致）。
2. **同名导出**：`IconEye/IconSort/IconTerminal/IconEditor/IconNewFolder` 在 `icons.jsx`（48 视框旧集）里也有同名导出，靠显式 import 区分——这是仓库既有状况（`FolderIcon` 早已如此），本轮没有改名以免扩大改动面。
3. **分享按钮**：只对「单个、可分享的文件」启用；多选/文件夹/软链接禁用并在 title 说明原因（`shareBlockReason`）。没有为新按钮造「分享整目录」这类不存在的后端能力。
4. **窄窗**：分享按钮已加入 `DROP_ORDER`（查看之后），窗口收窄时会和其他次要动作一样收进「更多」，不会撑破工具栏。