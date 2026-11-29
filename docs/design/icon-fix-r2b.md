# 图标修复 R2b（文件管理器子菜单 + 其它窗口）

- 基线：`446deeb`（R2a），分支 `feat/finder-redesign`；不部署、不合并
- 范围：文件管理器子菜单 17 处 + 其它窗口 31 处；图标规格沿用 R1/R2a（16×16 / 1.4 / round / `currentColor`），无新视框家族
- commit：`feat(finder): 子菜单图标` + `feat(windows): 传输/编辑器/终端/设置/分享图标`

---

## 1. 结果

| 项 | 结果 |
| --- | ---: |
| 文件管理器菜单条目 | 17 项全部有 16px 图标（排序▸ 4 / 视图▸ 3 / 打开方式▸ 2 / 回收站更多 5 / 空态按钮 2 / 查看▸ 复用同一份） |
| 其它窗口条目 | 31 项（传输 6 / 编辑器 2 / 终端 4 / 设置 10 / 分享 6 / 插件窗口 说明） |
| 新增图标 | **6 枚**（`IconUploadFolder` / `IconBroom` / `IconPause` / `IconPlay` / `IconPluginRemove` / `IconFormat`），全部 16×16 同族 |
| 复用 | 其余全部复用 R1/R2a 已有图标（Copy/Paste/Close/Plus/Refresh/Share/OpenWith/Delete/Editor/Search/Sun/Moon/Check/Grid*/EyeOff…） |

---

## 2. 逐条落位

### 2.1 文件管理器（17）

| 位置 | 条目 | 图标 |
| --- | --- | --- |
| 排序方式▸ | 按名称 / 按大小 / 按修改时间 / 改为升序（或降序） | `SortAZ` / `SortSize` / `SortTime` / `SortAsc`（升序时）/ `ArrowDown`（降序态） |
| 视图▸（更多内） | 图标 / 列表 / 显示隐藏文件 | `ViewGrid` / `ViewList` / `EyeOff`；与「查看▾」共用同一个 `viewChildren()`，不再两套实现 |
| 打开方式▸ | 用编辑器打开 / 用预览打开（+ 插件项） | `Editor` / `Eye` / `Terminal`（插件项兜底）；父项禁用时仍保留右向 chevron（FinderMenu 支持 `submenu` 标记） |
| 回收站更多▾ | 放回原处 / 彻底删除 / 清空回收站 / 视图 / 排序方式 / 刷新 / 全选 / 取消选择 / 前往文件夹 | 均有图标；视图子项与普通视图共用同一份 |
| 空文件夹空态 | 新建文件夹 / 上传 | `NewFolder` / `Upload`（14px，跟随按钮字号） |
| 回收站空态 / 最近空态 / 搜索无结果 | 64px 大图标 + 文案 | 已有（`Bin` / `Clock` / `SearchEmpty`），三种视图一致 |

> 顺带修了一个由「36px 行高」放大的问题：FinderMenu 挂在 `.finder-clip`（`overflow:hidden`）里，菜单超过窗口底部会被裁掉。现在 `openMenu` 把窗口底作为 `maxY` 传给 FinderMenu，超出时锁高 + 面板内滚动（上翻也不再出窗口）。`02-sort-sub.png` 是修复后的完整 4 项。

### 2.2 其它窗口（31）

| 位置 | 条目 | 图标 |
| --- | --- | --- |
| 传输 | 选择文件夹 / 清除已完成 / 暂停 / 继续 / 重试 / 取消 | `UploadFolder` / `Broom` / `Pause` / `Play` / `Refresh` / `Close`（13px / 12px，跟随按钮尺寸） |
| 编辑器 | 编辑▾：查找… / 格式化（json/html 才有） | `Search` / `Format`；文件▾三项在 R1 已补 |
| 终端 | 右键：复制 / 粘贴；标签栏 ＋ / × | `Copy` / `Paste`；标签栏全角 `＋` `×` 换成 `Plus` / `Close` svg（13px / 12px） |
| 设置 | 外观 6 项（浅色/深色/跟随系统 + 大/中/小图标） | `Sun` / `Moon` / `ShowDesktop` / `GridLg` / `GridMd` / `GridSm`；选中态 `IconCheck`；分区导航「外观」已是 `Palette` |
| 设置 | 插件区 重试 / 打开 / 卸载 | `Refresh` / `OpenWith` / `PluginRemove` |
| 分享窗口 | 清理失效 / 新建分享… / 复制链接 / 打开 / 取消 / 删除 | `Broom` / `Share` / `Copy` / `FolderOpen` / `Close` / `Delete`；顺手把表头的 `📄` emoji 换成 `Editor` svg |

**插件窗口**：插件运行在 `<iframe sandbox="allow-scripts allow-forms">`（opaque origin）里，自带 HTML/CSS；宿主的 `ContextMenu` 是父文档里的 React 组件，插件的 `<button>` 无法调用它，也没有可注入的图标组件。所以**宿主菜单槽对插件不可用**——要做只能给插件 SDK 增加一套图标协议（postMessage 下发 SVG 名 + 宿主内置 symbol 表），属于插件平台改动，本轮不做。

---

## 3. 新增图标（6）

| 名字 | 覆盖条目数 |
| --- | ---: |
| `IconUploadFolder` | 2（传输「选择文件夹」+ 文件管理器上传文件夹） |
| `IconBroom` | 2（传输「清除已完成」+ 分享「清理失效」） |
| `IconPause` | 1（传输「暂停」） |
| `IconPlay` | 1（传输「继续」） |
| `IconPluginRemove` | 1（设置「卸载」） |
| `IconFormat` | 1（编辑器「格式化」） |

---

## 4. 实测与断言

| 断言 | 结果 |
| --- | --- |
| 更多▾ 每个条目都有图标（21 项） | 通过，`missing: []` |
| 排序方式▸ 4 项全 16×16 | 通过 |
| 视图▸（更多内）3 项全 16×16 | 通过 |
| 查看▾ 与 视图▸ 共用同一份子菜单（标签一致） | 通过 |
| 打开方式父项禁用时仍有 chevron | 通过（`disabled:true` + `.fm-mi-sub`） |
| 终端标签菜单 5/5 图标；标签栏 ＋/× 是 svg（文本为空） | 通过 |
| 终端右键 2/2 图标 | 通过 |
| 编辑器 文件▾ 3/3、编辑▾（md 1/1、json 2/2） | 通过 |
| 传输工具栏 / 分享工具栏按钮都有图标 | 通过 |
| 设置外观 6/6、选中态 svg、分区导航 3 个图标 | 通过 |

**旧断言改写（未删）**：Finder 工具栏「12 枚、无分享」→「13 枚、分享在上传与下载之间」；「没有分享按钮、空位 32px」→「分享 32px、占位空档 0」。原因见 R1 的用户裁定。

**测试**：`test:fast` **592/592**（core 499 / dev 34 / openwith 59）；`finder-toolbar` **201/201**；build 通过。

---

## 5. 截图（`shots/icon-audit/menu-r2b/`）

| 文件 | 内容 |
| --- | --- |
| `01-finder-more.png` | 更多▾（预览/打开方式/压缩/解压/复制路径等全部有图标） |
| `02-sort-sub.png` | 排序方式▸ 4 项（含修复后的完整展开） |
| `03-view-sub.png` | 视图▸ 3 项 |
| `04-openwith-disabled.png` | 打开方式▸ 禁用态仍带 chevron |
| `05-trash-more.png` | 回收站更多▾ 9 项 |
| `06-empty-folder.png` | 空文件夹空态 + 两个按钮 |
| `07-transfers.png` | 传输工具栏 |
| `08-editor-edit.png` | 编辑器 编辑▾ |
| `09-terminal-tabs.png` | 终端标签栏（＋/× 已换 svg） |
| `10-terminal-tab-menu.png` | 终端标签菜单 |
| `11-terminal-ctx.png` | 终端右键（复制/粘贴） |
| `12-settings-appearance.png` | 设置外观 6 项 |
| `13-shares.png` | 分享窗口工具栏 |

---

## 6. 未做

- 图标家族收敛（R3）
- 插件 SDK 图标协议（需平台侧改动，见 §2.2）