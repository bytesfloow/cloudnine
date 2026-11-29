# 图标修复 R2a（桌面 + 任务栏/托盘的 P2）

- 基线：`840713b`（R1 收官），分支 `feat/finder-redesign`
- 范围：桌面 27 处 + 任务栏/托盘 10 处；**不动**其它窗口与文件管理器子菜单（R2b）
- 图标规格沿用 R1：16×16 / stroke 1.4 / round / `currentColor`，同族模块（`FinderIcons.jsx` 第三批），**没有新增视框家族**
- 不部署、不合并；两个 commit：`feat(desktop)` / `feat(taskbar)`

---

## 1. 结果

| 项 | 结果 |
| --- | ---: |
| 桌面菜单条目 | 28 项全部有 16px 图标（审计口径 27 + 新建▸ 新增的第 4 项） |
| 任务栏/托盘条目 | 10 项（空白 1 / 账户 3 / 更多按钮 1 / 溢出行 N / 通知空态 1 / 通知 3 类型） |
| 新建▸ | 4 项（文件夹 / 文本文档 / Markdown / JSON）全部真能建出，UI 实测通过 |
| 通知面板 | 行图标位就位；**面板尺寸与行高不变**（见 §4） |
| 新增图标 | **23 枚**（见 §3），全部 16×16 同族 |

---

## 2. 逐条落位

### 2.1 桌面（28）

| 位置 | 条目 | 图标 |
| --- | --- | --- |
| 文件右键 ▸ 打开方式 | 用编辑器打开 / 用预览打开（+ 插件项） | `IconEditor` / `IconEye` / `IconTerminal`（插件项沿用终端兜底） |
| 文件右键 ▸ 发送到 | 下载 / 打包下载 / 复制路径 | `IconDownload` / `IconPackage` / `IconCopyPath` |
| 主目录图标右键 | 打开 / 在终端中打开 | `IconFolderOpen` / `IconTerminal` |
| 回收站图标右键 | 打开回收站 / 清空回收站 | `IconBin` / `IconTrashX` |
| 应用图标右键 | 打开 / 从桌面移除 | `IconOpenWith` / `IconAppMinus` |
| 空白右键 ▸ 查看 | 大图标 / 中等图标 / 小图标 / 显示隐藏文件 | `IconGridLg` / `IconGridMd` / `IconGridSm` / `IconEyeOff`；选中态由 ContextMenu 统一画 `IconCheck`（svg，不再文字「✓」） |
| 空白右键 ▸ 排序方式 | 名称 / 大小 / 修改时间 / 类型 / 升序 / 降序 / 文件夹优先 | `IconSortAZ` / `IconSortSize` / `IconSortTime` / `IconTag` / `IconSortAsc` / `IconArrowDown` / `IconFolderOutline` |
| 空白右键 ▸ 新建 | 文件夹 / 文本文档 / Markdown 文档 / JSON 文档 | `IconNewFolder` / `IconNewFile` / `IconNewMd` / `IconNewJson`；`doCreate` 支持 md/json 并在建完后进编辑器 |
| 空白右键 ▸ 剪贴板 | 「剪贴板：复制/剪切 N 项」/ 清空剪贴板 | `IconPaste` / `IconClipboardClear` |

### 2.2 任务栏 / 托盘（10）

| 位置 | 条目 | 图标 |
| --- | --- | --- |
| 任务栏空白右键 | 最小化全部窗口 / 还原所有窗口 | `IconShowDesktop` |
| 账户菜单 | 修改密码… / 设置… / 退出登录… | `IconKey` / `IconGear16` / `IconLogout` |
| 「更多 N」溢出按钮 | 更多 + 数量 | `IconMore`（13px，复用 R1） |
| 溢出弹层每行 | 窗口标题 + 状态 | 窗口应用图标 `AppIcon size=16`（替代原来的状态圆点；状态文字保留） |
| 通知面板 · 空态 | 暂无通知 | `IconBellOff` |
| 通知行（3 类型） | 成功 / 错误 / 信息 | `IconCheckCircle`（绿 `--ok`）/ `IconAlert`（红 `--danger-text`）/ `IconInfo` |

---

## 3. 新增图标（23 枚，全部 16×16 / 1.4 / round / currentColor）

| 名字 | 覆盖条目数 | 名字 | 覆盖条目数 |
| --- | ---: | --- | ---: |
| `IconSortAZ` | 1 | `IconNewFile` | 1 |
| `IconSortSize` | 1 | `IconNewMd` | 1 |
| `IconSortTime` | 1 | `IconNewJson` | 1 |
| `IconSortAsc` | 1 | `IconPackage` | 1 |
| `IconArrowDown` | 1 | `IconCopyPath` | 1 |
| `IconTag` | 1 | `IconAppMinus` | 1 |
| `IconGridLg` | 1 | `IconClipboardClear` | 1 |
| `IconGridMd` | 1 | `IconShowDesktop` | 1 |
| `IconGridSm` | 1 | `IconKey` | 1 |
| `IconCheckCircle` | 1 | `IconGear16` | 1 |
| `IconAlert` | 1 | `IconLogout` | 1 |
| `IconBellOff` | 1 | | |

复用旧图标：`FolderOpen / Terminal / Bin / TrashX / OpenWith / Editor / Eye / Download / Paste / NewFolder / More / FolderOutline / Sort / Check`。

---

## 4. 实测

### 4.1 菜单图标覆盖（live DOM 计数）

| 菜单 | 条目 | 16px svg |
| --- | ---: | ---: |
| 桌面·文件右键 ▸ 打开方式 | 2 | 2 |
| 桌面·文件右键 ▸ 发送到 | 3 | 3 |
| 桌面·主目录图标右键 | 2 | 2 |
| 桌面·回收站图标右键 | 2 | 2 |
| 桌面·空白 ▸ 查看 | 4 | 4（含选中态 IconCheck） |
| 桌面·空白 ▸ 排序方式 | 7 | 7 |
| 桌面·空白 ▸ 新建 | 4 | 4 |
| 桌面·空白 ▸ 剪贴板 | 2 | 2 |
| 任务栏·空白右键 | 1 | 1 |
| 任务栏·账户菜单 | 3 | 3 |
| 溢出弹层 | N | N（应用图标 16×16） |
| 通知行（info / success / error） | 3 | 3 |

### 4.2 通知面板尺寸（改前 / 改后）

| 量 | 无图标（改前等价） | 有图标（改后） |
| --- | ---: | ---: |
| 空态面板 | 286×53 | **286×53** |
| info / success 行高 | 67 | **67** |
| error 行高 | 48 | **48** |
| 面板宽度 | 286 | **286** |

做法：图标内联在标题行首（`.notif-row b` 变成 flex 行，图标 16 ≤ 原行高 17），**不占独立列**，正文宽度与改前一致，所以换行位置/行高/面板高度都不变。

> 顺带修掉一个既有缺陷：`.tb-popover` 没有设置文字色，会继承任务栏的浅色前景，亮色主题下是「白底浅字」。已补 `color: var(--text)`（影响通知面板 / 时钟弹层 / 溢出弹层，尺寸不变）。

### 4.3 新建▸ 4 项实测

点「新建」→ 选类型 → 输入名字 → 确认：`r2a-dir-*`（目录）、`r2a-file-*.md`、`r2a-md-*.md`、`r2a-json-*.json` 四个条目都真实出现在主目录（测试用 `/api/fs/list` 校验），md/json 建完自动打开编辑器。

---

## 5. 断言

| 断言 | 类型 |
| --- | --- |
| 发送到▸ 3/3、打开方式▸ 2/2、主目录 2/2、回收站 2/2 全 16×16 | 新增 |
| 查看▸ 4/4、排序▸ 7/7、新建▸ 4/4、剪贴板▸ 2/2 全 16×16 | 新增 |
| 查看▸ 选中态是 `IconCheck` svg、不是文字「✓」 | 新增 |
| 新建▸ 四项各自真能建出来（fs/list 校验） | 新增 |
| 任务栏空白右键 1/1、账户菜单 3/3 | 新增 |
| 溢出按钮带图标 + 弹层每行应用图标 16×16 | 新增（套件末尾，临时收窄视口逼出溢出） |
| 通知空态带图标；info/success/error 行带图标且**行高与隐藏图标时相等** | 新增 |
| 悬浮「新建」展开子菜单：旧断言锁 2 项 → 新断言锁 4 项 | **改写**（R2a 有意扩充，行为未删） |

---

## 6. 截图（`shots/icon-audit/menu-r2a/`）

| 文件 | 内容 |
| --- | --- |
| `01-desktop-file.png` | 桌面文件右键（12 项） |
| `02-sendto-sub.png` | 发送到▸（下载/打包下载/复制路径） |
| `03-openwith-sub.png` | 打开方式▸（编辑器/预览） |
| `04-desktop-blank.png` | 桌面空白右键 |
| `05-view-sub.png` | 查看▸ 大/中/小 + 显示隐藏文件 |
| `06-sort-sub.png` | 排序方式▸ 7 项 |
| `07-new-sub.png` | 新建▸ 4 项 |
| `13-clipboard-sub.png` | 剪贴板▸ |
| `14-home-icon-menu.png` | 主目录图标右键 |
| `08-taskbar-blank.png` | 任务栏空白右键 |
| `09-account.png` | 账户菜单 |
| `17-more-button.png` / `18-more-popover.png` | 「更多 N」按钮 + 溢出弹层 |
| `10-notif-empty.png` | 通知空态 |
| `15-notif-info-success.png` / `16-notif-error.png` | 通知行（info+success / error） |

---

## 7. 测试

| 项 | 结果 |
| --- | --- |
| `npm run test:fast`（core + dev-plugin + openwith） | **582/582**（core 489 / dev 34 / openwith 59） |
| `desktop` 套件 | **60/60** |
| `npm run build` | 通过 |

---

## 8. 未做（下一轮 R2b）

- 文件管理器子菜单（打开方式▸ / 视图▸ / 排序▸ / 回收站更多里的子项）
- 其它窗口：传输、分享、设置（外观选项与插件按钮）、编辑器「编辑」菜单、终端右键
- 五套图标家族收敛（独立工程）