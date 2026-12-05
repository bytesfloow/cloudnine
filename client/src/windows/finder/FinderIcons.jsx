import React from 'react';
import { extname, fileCat } from '../../store.js';

/* ============================================================
   文件资源管理器 · 设计系统图标（阶段 A）
   与可交互原型 index.html 的 <symbol> 符号表逐字对齐：
     ① 16×16 线型图标（stroke: currentColor，圆头圆角）
     ② 48×48 彩色文件图标（渐变 / 实色面，克制、微体积）
   全部为静态内联 SVG：无外链、无位图、无 emoji、无网络。
   ============================================================ */

const uid = () => React.useId().replace(/[^a-zA-Z0-9_-]/g, '');

/* ---------------- 16×16 线型 ---------------- */

const L = ({ size = 16, children, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" {...rest}>
    {children}
  </svg>
);
const G = ({ sw = 1.4, children }) => (
  <g fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">{children}</g>
);

export const IconBack = ({ size = 16 }) => <L size={size}><G sw={1.4}><path d="M13 8H3M7 4 3 8l4 4" /></G></L>;
export const IconFwd = ({ size = 16 }) => <L size={size}><G sw={1.4}><path d="M3 8h10M9 4l4 4-4 4" /></G></L>;
export const IconUp = ({ size = 16 }) => <L size={size}><G sw={1.4}><path d="M8 13V3M4 7l4-4 4 4" /></G></L>;
export const IconPlus = ({ size = 16 }) => <L size={size}><G sw={1.6}><path d="M8 3v10M3 8h10" /></G></L>;
export const IconUpload = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><path d="M8 10V3M5 5.5 8 3l3 2.5" /><path d="M3 12.5v.5A1.5 1.5 0 0 0 4.5 14.5h7A1.5 1.5 0 0 0 13 13v-.5" /></G></L>
);
export const IconDownload = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><path d="M8 3v8M5 8.5 8 11l3-2.5" /><path d="M3 13.5h10" /></G></L>
);
export const IconShare = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><circle cx="4" cy="8" r="1.8" /><circle cx="12" cy="4.5" r="1.8" /><circle cx="12" cy="11.5" r="1.8" /><path d="M5.7 7.2 10.3 5.3M5.7 8.8l4.6 2" /></G></L>
);
export const IconCut = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><circle cx="4.5" cy="12" r="2" /><circle cx="11.5" cy="12" r="2" /><path d="M6 10.6 12 2.5M10 10.6 4 2.5" /></G></L>
);
export const IconCopy = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><rect x="5.5" y="4.5" width="8" height="9.5" rx="1.5" /><path d="M3 11.2V3.8A1.3 1.3 0 0 1 4.3 2.5h6.2" /></G></L>
);
export const IconPaste = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><path d="M5.5 3.2H4.3A1.3 1.3 0 0 0 3 4.5v8.2A1.3 1.3 0 0 0 4.3 14h7.4a1.3 1.3 0 0 0 1.3-1.3V4.5a1.3 1.3 0 0 0-1.3-1.3h-1.2" /><rect x="5.5" y="1.8" width="5" height="2.6" rx="1" /></G></L>
);
// 重命名：名字行上的文本光标（行内编辑），不是笔。
// 原来的「斜笔 + 底线」在 12/16px 下只剩一根斜杠，读不出含义，也把「改名字」和「改路径」画成了同一枚。
// 造型：I 型光标（竖杆 + 上下托）压在名字基线上，笔画与其他图标同为 1.4。
export const IconRename = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><path d="M8 2.9v6.9M6.3 2.9h3.4M6.3 9.8h3.4" /><path d="M2.7 13.1h10.6" /></G></L>
);
// 编辑（编辑路径等「改内容」的动作）：真铅笔 —— 笔尖锥体 + 锥底分隔线 + 平头笔尾。
// 45° 斜放，尖朝左下，笔身留 3.9 的内宽，1.4 描边下 12px 仍能看出「尖」和「身」。
export const IconEdit = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><path d="M6.59 12.17 13.03 5.73 10.27 2.97 3.83 9.41 2.95 13.05Z" /><path d="M3.83 9.41 6.59 12.17" /></G></L>
);
export const IconDelete = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><path d="M3 4.5h10M6.2 4.5V3h3.6v1.5M4.4 4.5l.7 8.4A1.3 1.3 0 0 0 6.4 14h3.2a1.3 1.3 0 0 0 1.3-1.1l.7-8.4M6.8 7v4.2M9.2 7v4.2" /></G></L>
);
export const IconViewGrid = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><rect x="2" y="2" width="5.2" height="5.2" rx="1.2" /><rect x="8.8" y="2" width="5.2" height="5.2" rx="1.2" /><rect x="2" y="8.8" width="5.2" height="5.2" rx="1.2" /><rect x="8.8" y="8.8" width="5.2" height="5.2" rx="1.2" /></G></L>
);
export const IconViewList = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><path d="M6 4h8M6 8h8M6 12h8" /><path d="M3 4h.01M3 8h.01M3 12h.01" strokeWidth="2" /></G></L>
);
export const IconMore = ({ size = 16 }) => (
  <L size={size}><g fill="currentColor"><circle cx="3.5" cy="8" r="1.15" /><circle cx="8" cy="8" r="1.15" /><circle cx="12.5" cy="8" r="1.15" /></g></L>
);
export const IconSearch = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><circle cx="7" cy="7" r="4.2" /><path d="m10.2 10.2 3.3 3.3" /></G></L>
);
export const IconClose = ({ size = 16 }) => <L size={size}><G sw={1.4}><path d="M3.8 3.8l8.4 8.4M12.2 3.8l-8.4 8.4" /></G></L>;
export const IconMin = ({ size = 16 }) => <L size={size}><G sw={1.4}><path d="M3.5 8.5h9" /></G></L>;
export const IconMax = ({ size = 16 }) => <L size={size}><G sw={1.3}><rect x="3.5" y="3.5" width="9" height="9" rx="1.6" /></G></L>;
export const IconRestore = ({ size = 16 }) => (
  <L size={size}><G sw={1.3}><rect x="3.5" y="5.5" width="7.5" height="7.5" rx="1.4" /><path d="M6 5.5V4.2A1.2 1.2 0 0 1 7.2 3h4.6A1.2 1.2 0 0 1 13 4.2v4.6A1.2 1.2 0 0 1 11.8 10H10.5" /></G></L>
);
export const IconChevDown = ({ size = 16 }) => <L size={size}><G sw={1.5}><path d="M4.5 6.5 8 10l3.5-3.5" /></G></L>;
export const IconChevUp = ({ size = 16 }) => <L size={size}><G sw={1.5}><path d="M4.5 9.5 8 6l3.5 3.5" /></G></L>;
export const IconCheck = ({ size = 16 }) => <L size={size}><G sw={1.5}><path d="M3.5 8.4 6.6 11.5 12.5 4.8" /></G></L>;
export const IconRefresh = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><path d="M13 8.2A5.2 5.2 0 1 1 11.7 4" /><path d="M12.2 1.8v3H9.3" /></G></L>
);
export const IconHome = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><path d="M2.5 8 8 3.2 13.5 8M4 7.2V13h8V7.2" /></G></L>
);
export const IconClock = ({ size = 16 }) => (
  <L size={size}><G sw={1.4}><circle cx="8" cy="8" r="5.5" /><path d="M8 5.2V8l2 1.6" /></G></L>
);
export const IconSun = ({ size = 16 }) => (
  <L size={size}><G sw={1.3}><circle cx="8" cy="8" r="2.8" /><path d="M8 1.8v1.4M8 12.8v1.4M1.8 8h1.4M12.8 8h1.4M3.3 3.3l1 .9M11.7 11.7l1 1M3.3 12.7l1-.9M11.7 4.3l1-1" /></G></L>
);
export const IconMoon = ({ size = 16 }) => (
  <L size={size}><G sw={1.3}><path d="M13 9.6A5.4 5.4 0 0 1 6.4 3 5.4 5.4 0 1 0 13 9.6z" /></G></L>
);
export const IconFolderOutline = ({ size = 16 }) => (
  <L size={size}><G sw={1.2}><path d="M1.8 4.8A1.4 1.4 0 0 1 3.2 3.4h3l1.4 1.4h6.4A1.4 1.4 0 0 1 15.4 6.2v6.2a1.4 1.4 0 0 1-1.4 1.4H3.2a1.4 1.4 0 0 1-1.4-1.4z" /></G></L>
);
export const IconSearchEmpty = ({ size = 16 }) => (
  <L size={size}><G sw={1.2}><circle cx="6.8" cy="6.8" r="4.2" /><path d="m10 10 3.6 3.6M5.4 5.4l2.8 2.8M8.2 5.4 5.4 8.2" /></G></L>
);
export const IconInfo = ({ size = 16 }) => (
  <L size={size}><G sw={1.3}><circle cx="8" cy="8" r="6" /><path d="M8 7.2V11" /></G><circle cx="8" cy="5.1" r=".8" fill="currentColor" /></L>
);
export const IconBin = ({ size = 16 }) => (
  <L size={size}><G sw={1.3}><path d="M3 4.5h10M6.2 4.5V3h3.6v1.5M4.5 4.5l.7 8.5h5.6l.7-8.5" /></G></L>
);

/* ---------------- 16×16 线型 · 第二批（菜单/工具栏补齐用） ----------------
   与第一批同一套规格：16 视框、stroke currentColor、圆头圆角、1.4 为主。
   命名按语义（folder-open / archive / select-all …），便于在菜单表里直接引用。 */

export const IconFolderOpen = ({ size = 16 }) => (
  <L size={size}><G><path d="M2 5.4A1.4 1.4 0 0 1 3.4 4h3l1.4 1.4h4.8A1.4 1.4 0 0 1 14 6.8v1" /><path d="M2.2 12.4 3.6 8h10l-1.5 4.4a1.2 1.2 0 0 1-1.1.8H3.3a1.1 1.1 0 0 1-1.1-1.3z" /></G></L>
);
export const IconArchive = ({ size = 16 }) => (
  <L size={size}><G><rect x="2.4" y="2.8" width="11.2" height="3.2" rx="1" /><path d="M3.6 6v6.4A1.6 1.6 0 0 0 5.2 14h5.6a1.6 1.6 0 0 0 1.6-1.6V6" /><path d="M6.6 8.4h2.8M6.6 10.8h2.8" /></G></L>
);
export const IconArchiveExtract = ({ size = 16 }) => (
  <L size={size}><G><path d="M3.4 8.6h9.2v4A1.4 1.4 0 0 1 11.2 14H4.8a1.4 1.4 0 0 1-1.4-1.4z" /><path d="M8 10.6V2.4M5.6 4.8 8 2.4l2.4 2.4" /></G></L>
);
export const IconOpenWith = ({ size = 16 }) => (
  <L size={size}><G><rect x="2.4" y="2.4" width="6.4" height="6.4" rx="1.4" /><path d="M9.4 2.4h4.2v4.2M13.2 2.8 8.8 7.2" /><path d="M2.6 12.6h6.4" /></G></L>
);
export const IconEye = ({ size = 16 }) => (
  <L size={size}><G><path d="M1.4 8S3.7 4.2 8 4.2 14.6 8 14.6 8 12.3 11.8 8 11.8 1.4 8 1.4 8z" /><circle cx="8" cy="8" r="2" /></G></L>
);
export const IconEyeOff = ({ size = 16 }) => (
  <L size={size}><G><path d="M6.3 4.5A6.7 6.7 0 0 1 8 4.2c4.3 0 6.6 3.8 6.6 3.8a12.6 12.6 0 0 1-2.2 2.7" /><path d="M4.2 5.4A12.7 12.7 0 0 0 1.4 8S3.7 11.8 8 11.8c1 0 1.9-.2 2.7-.6" /><path d="M2.6 2.6 13.4 13.4" /></G></L>
);
export const IconSort = ({ size = 16 }) => (
  <L size={size}><G><path d="M2.6 4.2h6.2M2.6 8h4.6M2.6 11.8h3" /><path d="M12 3.6v8.8M9.9 10.3 12 12.4l2.1-2.1" /></G></L>
);
export const IconSelectAll = ({ size = 16 }) => (
  <L size={size}><G><rect x="2.4" y="2.4" width="11.2" height="11.2" rx="2" /><path d="M5 8.2 7 10.2 11 5.8" /></G></L>
);
export const IconSelectNone = ({ size = 16 }) => (
  <L size={size}><G><rect x="2.4" y="2.4" width="11.2" height="11.2" rx="2" /><path d="M5.4 8h5.2" /></G></L>
);
export const IconClipboardClear = ({ size = 16 }) => (
  <L size={size}><G><rect x="3.4" y="2.8" width="9.2" height="10.8" rx="1.6" /><rect x="6" y="1.8" width="4" height="2" rx=".9" /><path d="M6.2 8.4 9.8 12M9.8 8.4 6.2 12" /></G></L>
);
export const IconTerminal = ({ size = 16 }) => (
  <L size={size}><G><rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.6" /><path d="M5 6.8 7.2 8.6 5 10.4M8.6 10.6h3" /></G></L>
);
export const IconEditor = ({ size = 16 }) => (
  <L size={size}><G><path d="M9.4 2.6H4.6A1.6 1.6 0 0 0 3 4.2v7.6a1.6 1.6 0 0 0 1.6 1.6h6.8a1.6 1.6 0 0 0 1.6-1.6V6z" /><path d="M9.4 2.8v2.4a1 1 0 0 0 1 1h2.4" /><path d="M5.4 8.4h4M5.4 10.8h2.6" /></G></L>
);
export const IconNewFolder = ({ size = 16 }) => (
  <L size={size}><G><path d="M2 5.4A1.4 1.4 0 0 1 3.4 4h3l1.4 1.4h4.8A1.4 1.4 0 0 1 14 6.8v5.8a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 12.6z" /><path d="M8 8.2v4.2M5.9 10.3h4.2" /></G></L>
);
export const IconTrashX = ({ size = 16 }) => (
  <L size={size}><G><path d="M3 4.4h10M6.2 4.4V3h3.6v1.4M4.4 4.4l.7 8.3A1.3 1.3 0 0 0 6.4 14h3.2a1.3 1.3 0 0 0 1.3-1.1l.7-8.5" /><path d="M6.7 7.6l2.6 2.6M9.3 7.6 6.7 10.2" /></G></L>
);
// 「放回原处 / 从回收站还原」：与窗口的 IconRestore（最大化还原）不是一回事，单独命名。
export const IconRestoreItem = ({ size = 16 }) => (
  <L size={size}><G><path d="M13.1 8.4A5.2 5.2 0 1 1 11.6 4.4" /><path d="M13.4 1.8v3.2h-3.2" /></G></L>
);
export const IconSendTo = ({ size = 16 }) => (
  <L size={size}><G><path d="M2.4 9.6v2.6A1.4 1.4 0 0 0 3.8 13.6h8.4a1.4 1.4 0 0 0 1.4-1.4V9.6" /><path d="M8 2.6v7M5.6 7 8 9.4 10.4 7" /></G></L>
);
export const IconSave = ({ size = 16 }) => (
  <L size={size}><G><path d="M3 3h7.6L13 5.4v7.2A1.4 1.4 0 0 1 11.6 14H4.4A1.4 1.4 0 0 1 3 12.6z" /><path d="M5.4 3v3h4.6V3M5.2 13v-3.6h5.6V13" /></G></L>
);
export const IconSaveAs = ({ size = 16 }) => (
  <L size={size}><G><path d="M3 3h7.6L13 5.4v3.2" /><path d="M3 3v9.6A1.4 1.4 0 0 0 4.4 14h3.6" /><path d="M5.4 3v3h4.6V3M11.4 10.6v3.2M9.8 12.2h3.2" /></G></L>
);
export const IconEraser = ({ size = 16 }) => (
  // 斜面橡皮：旋转的圆角块 + 分色带 + 桌面线（比纯菱形更容易在 16px 认出「清屏/擦除」）
  <L size={size}><G><g transform="rotate(-45 8 7.2)"><rect x="4.4" y="4.6" width="7.2" height="5.2" rx="1.1" /><path d="M4.4 7.2h7.2" /></g><path d="M3.4 13.4h9.2" /></G></L>
);
export const IconPalette = ({ size = 16 }) => (
  <L size={size}><G><path d="M8 2.4a5.6 5.6 0 1 0 0 11.2c.9 0 1.3-.7 1-1.5-.3-.9.2-1.7 1.2-1.7h1c1.1 0 1.9-.8 1.9-2C14.7 5.2 11.7 2.4 8 2.4z" /><circle cx="5.6" cy="6.6" r=".7" fill="currentColor" stroke="none" /><circle cx="8.2" cy="5.3" r=".7" fill="currentColor" stroke="none" /><circle cx="10.6" cy="6.8" r=".7" fill="currentColor" stroke="none" /></G></L>
);

/* ---------------- 16×16 线型 · 第三批（R2a 桌面 / 任务栏 P2） ---------------- */

export const IconSortAZ = ({ size = 16 }) => (
  <L size={size}><G><path d="M2.4 10.8 4.4 4l2 6.8M3.1 8.6h2.6" /><path d="M9.2 4.2h3.8L9.2 10.6h3.8" /></G></L>
);
export const IconSortSize = ({ size = 16 }) => (
  <L size={size}><G><path d="M2.2 13.4h11.6" /><path d="M3.8 12V8.6M7 12V5.8M10.2 12V8.6M13 12V4.6" /></G></L>
);
export const IconSortTime = ({ size = 16 }) => (
  <L size={size}><G><circle cx="8" cy="8" r="5.4" /><path d="M8 5.2V8l2 1.5" /></G></L>
);
export const IconSortAsc = ({ size = 16 }) => (
  <L size={size}><G><path d="M8 13V4M5 7l3-3 3 3" /></G></L>
);
export const IconArrowDown = ({ size = 16 }) => (
  <L size={size}><G><path d="M8 3v10M5 10l3 3 3-3" /></G></L>
);
export const IconNewFile = ({ size = 16 }) => (
  <L size={size}><G><path d="M9.4 2.6H4.6A1.6 1.6 0 0 0 3 4.2v7.6a1.6 1.6 0 0 0 1.6 1.6h6.8a1.6 1.6 0 0 0 1.6-1.6V6z" /><path d="M9.4 2.8v2.4a1 1 0 0 0 1 1h2.4" /><path d="M8 7.6v4M6 9.6h4" /></G></L>
);
export const IconNewMd = ({ size = 16 }) => (
  <L size={size}><G><path d="M9.4 2.6H4.6A1.6 1.6 0 0 0 3 4.2v7.6a1.6 1.6 0 0 0 1.6 1.6h6.8a1.6 1.6 0 0 0 1.6-1.6V6z" /><path d="M9.4 2.8v2.4a1 1 0 0 0 1 1h2.4" /><path d="M5.4 11.6V8l1.6 2 1.6-2v3.6" /></G></L>
);
export const IconNewJson = ({ size = 16 }) => (
  <L size={size}><G><path d="M9.4 2.6H4.6A1.6 1.6 0 0 0 3 4.2v7.6a1.6 1.6 0 0 0 1.6 1.6h6.8a1.6 1.6 0 0 0 1.6-1.6V6z" /><path d="M9.4 2.8v2.4a1 1 0 0 0 1 1h2.4" /><path d="M6.5 8.2c-.8 0-1 .5-1 1.1v.5c0 .5-.3.7-.8.8.5.1.8.3.8.8v.5c0 .6.2 1.1 1 1.1M9.5 8.2c.8 0 1 .5 1 1.1v.5c0 .5.3.7.8.8-.5.1-.8.3-.8.8v.5c0 .6-.2 1.1-1 1.1" /></G></L>
);
export const IconPackage = ({ size = 16 }) => (
  <L size={size}><G><path d="M8 2.6 13.4 5v6L8 13.4 2.6 11V5z" /><path d="M2.8 5.2 8 7.6l5.2-2.4M8 7.6v5.6" /></G></L>
);
export const IconGridLg = ({ size = 16 }) => (
  <L size={size}><G><rect x="2.4" y="2.4" width="11.2" height="11.2" rx="2" /></G></L>
);
export const IconGridMd = ({ size = 16 }) => (
  <L size={size}><G><rect x="2.4" y="2.4" width="4.8" height="4.8" rx="1.2" /><rect x="8.8" y="2.4" width="4.8" height="4.8" rx="1.2" /><rect x="2.4" y="8.8" width="4.8" height="4.8" rx="1.2" /><rect x="8.8" y="8.8" width="4.8" height="4.8" rx="1.2" /></G></L>
);
export const IconGridSm = ({ size = 16 }) => (
  <L size={size}><G><rect x="2.4" y="2.4" width="3" height="3" rx=".8" /><rect x="6.5" y="2.4" width="3" height="3" rx=".8" /><rect x="10.6" y="2.4" width="3" height="3" rx=".8" /><rect x="2.4" y="6.5" width="3" height="3" rx=".8" /><rect x="6.5" y="6.5" width="3" height="3" rx=".8" /><rect x="10.6" y="6.5" width="3" height="3" rx=".8" /><rect x="2.4" y="10.6" width="3" height="3" rx=".8" /><rect x="6.5" y="10.6" width="3" height="3" rx=".8" /><rect x="10.6" y="10.6" width="3" height="3" rx=".8" /></G></L>
);
export const IconAppMinus = ({ size = 16 }) => (
  <L size={size}><G><rect x="2.4" y="2.4" width="11.2" height="11.2" rx="2.4" /><path d="M5.4 8h5.2" /></G></L>
);
export const IconShowDesktop = ({ size = 16 }) => (
  <L size={size}><G><rect x="2.4" y="2.6" width="11.2" height="7.6" rx="1.4" /><path d="M3.4 13h9.2" /></G></L>
);
export const IconKey = ({ size = 16 }) => (
  <L size={size}><G><circle cx="5.4" cy="8" r="2.4" /><path d="M7.6 8h6M11.4 8v2.2M9.4 8v2.2" /></G></L>
);
export const IconGear16 = ({ size = 16 }) => (
  <L size={size}><G><circle cx="8" cy="8" r="3.2" /><circle cx="8" cy="8" r="1.1" /><path d="M8 1.6v1.6M8 12.8v1.6M1.6 8h1.6M12.8 8h1.6M3.5 3.5l1.1 1.1M11.4 11.4l1.1 1.1M3.5 12.5l1.1-1.1M11.4 4.6l1.1-1.1" /></G></L>
);
export const IconLogout = ({ size = 16 }) => (
  <L size={size}><G><path d="M6.2 2.6H4.4A1.8 1.8 0 0 0 2.6 4.4v7.2a1.8 1.8 0 0 0 1.8 1.8h1.8" /><path d="M9.6 5.2 12.4 8l-2.8 2.8M6 8h6.2" /></G></L>
);
export const IconBellOff = ({ size = 16 }) => (
  <L size={size}><G><path d="M4.6 6.6a3.4 3.4 0 0 1 6.4-1.4" /><path d="M4.4 10.6h7.2l-.9-1.4V7.6" /><path d="M3.2 3.2 12.8 12.8" /><path d="M6.6 12.6a1.6 1.6 0 0 0 2.8 0" /></G></L>
);
export const IconAlert = ({ size = 16 }) => (
  <L size={size}><G><path d="M8 2.8 14 13H2z" /><path d="M8 6.6v3.2" /><circle cx="8" cy="11.4" r=".7" fill="currentColor" stroke="none" /></G></L>
);
export const IconCheckCircle = ({ size = 16 }) => (
  <L size={size}><G><circle cx="8" cy="8" r="5.6" /><path d="M5.4 8.3 7.2 10.1 10.7 6.2" /></G></L>
);
export const IconTag = ({ size = 16 }) => (
  <L size={size}><G><path d="M2.6 7.4V3.4a.8.8 0 0 1 .8-.8h4l6 6a1.2 1.2 0 0 1 0 1.7l-3.1 3.1a1.2 1.2 0 0 1-1.7 0z" /><circle cx="5.4" cy="5.4" r=".9" /></G></L>
);
export const IconCopyPath = ({ size = 16 }) => (
  <L size={size}><G><path d="M9.4 2.6H4.6A1.6 1.6 0 0 0 3 4.2v7.6a1.6 1.6 0 0 0 1.6 1.6h3.2" /><path d="M9.4 2.8v2.4a1 1 0 0 0 1 1h2.4" /><path d="M8.4 10.4h5.2M11.4 8.6l2 1.8-2 1.8" /></G></L>
);


/* ---------------- 16×16 线型 · 第四批（R2b 其它窗口） ---------------- */

export const IconUploadFolder = ({ size = 16 }) => (
  <L size={size}><G><path d="M2 5.4A1.4 1.4 0 0 1 3.4 4h3l1.4 1.4h4.8A1.4 1.4 0 0 1 14 6.8v5.8a1.4 1.4 0 0 1-1.4 1.4H3.4A1.4 1.4 0 0 1 2 12.6z" /><path d="M8 12.4V8.2M6.1 10.1 8 8.2l1.9 1.9" /></G></L>
);
export const IconBroom = ({ size = 16 }) => (
  <L size={size}><G><path d="M9.4 2.8 13 6.4 7.6 11.8 4 8.2z" /><path d="M6.4 8.6 3 13.2l4.6-1.6" /></G></L>
);
export const IconPause = ({ size = 16 }) => (
  <L size={size}><G><rect x="4.2" y="3" width="2.6" height="10" rx="1" /><rect x="9.2" y="3" width="2.6" height="10" rx="1" /></G></L>
);
export const IconPlay = ({ size = 16 }) => (
  <L size={size}><G><path d="M5 3.2 12.2 8 5 12.8z" /></G></L>
);
export const IconPluginRemove = ({ size = 16 }) => (
  <L size={size}><G><rect x="2.6" y="5.6" width="7.2" height="7.2" rx="1.4" /><path d="M4.6 5.6V4.4A1.4 1.4 0 0 1 6 3h1.2a1.4 1.4 0 0 1 1.4 1.4v1.2" /><path d="M5.4 9.2h1.6" /><path d="M11.4 9.2h2.8" /></G></L>
);
export const IconFormat = ({ size = 16 }) => (
  <L size={size}><G><path d="M6.2 3.2c-1.1 0-1.7.6-1.7 1.8v1.2c0 .8-.5 1.3-1.3 1.5.8.2 1.3.7 1.3 1.5v1.2c0 1.2.6 1.8 1.7 1.8" /><path d="M9.8 3.2c1.1 0 1.7.6 1.7 1.8v1.2c0 .8.5 1.3 1.3 1.5-.8.2-1.3.7-1.3 1.5v1.2c0 1.2-.6 1.8-1.7 1.8" /></G></L>
);


/* ---------------- 16×16 线型 · 第五批（R3 家族收敛：托盘/导航/锁） ---------------- */

export const IconBell16 = ({ size = 16 }) => (
  <L size={size}><G><path d="M4.4 6.8a3.6 3.6 0 0 1 7.2 0v2.4l1.2 1.8H3.2l1.2-1.8z" /><path d="M6.4 12.4a1.6 1.6 0 0 0 3.2 0" /></G></L>
);
export const IconWindows16 = ({ size = 16 }) => (
  <L size={size}><G><rect x="2.4" y="2.4" width="4.8" height="4.8" rx="1" /><rect x="8.8" y="2.4" width="4.8" height="4.8" rx="1" /><rect x="2.4" y="8.8" width="4.8" height="4.8" rx="1" /><rect x="8.8" y="8.8" width="4.8" height="4.8" rx="1" /></G></L>
);
export const IconDisk16 = ({ size = 16 }) => (
  <L size={size}><G><circle cx="8" cy="8" r="5.6" /><circle cx="8" cy="8" r="1.8" /><path d="M8 2.4a5.6 5.6 0 0 1 4.9 2.9" /></G></L>
);
export const IconTransfer16 = ({ size = 16 }) => (
  <L size={size}><G><path d="M2.6 12.2h10.8" /><path d="M5.6 9.2V3.9M3.8 5.7 5.6 3.9l1.8 1.8" /><path d="M10.4 3.9v5.3M8.6 7.4l1.8 1.8 1.8-1.8" /></G></L>
);
export const IconPlugin16 = ({ size = 16 }) => (
  <L size={size}><G><rect x="2.4" y="2.4" width="4.8" height="4.8" rx="1.2" /><rect x="8.8" y="2.4" width="4.8" height="4.8" rx="1.2" /><rect x="2.4" y="8.8" width="4.8" height="4.8" rx="1.2" /><path d="M11 8.6v4.8M8.6 11h4.8" /></G></L>
);
export const IconLock16 = ({ size = 16 }) => (
  <L size={size}><G><rect x="3.4" y="7" width="9.2" height="6.6" rx="1.6" /><path d="M5.6 7V5.4a2.4 2.4 0 0 1 4.8 0V7" /></G></L>
);
export const IconChevLeft = ({ size = 16 }) => (
  <L size={size}><G sw={1.5}><path d="M9.5 4.5 6 8l3.5 3.5" /></G></L>
);
export const IconChevRight = ({ size = 16 }) => (
  <L size={size}><G sw={1.5}><path d="M6.5 4.5 10 8l-3.5 3.5" /></G></L>
);


/* 10×10 列头排序箭头：列头盒子就是 10px，若拿 16 视框缩下来描边会掉到 ~0.9px。
   这里用 10 视框 + 1.4 描边（在 10px 上就是 1.4px），与 16 视框图标看上去同粗。 */
const L10 = ({ size = 10, children }) => (
  <svg width={size} height={size} viewBox="0 0 10 10" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">{children}</svg>
);
export const IconChevUp10 = ({ size = 10 }) => (
  <L10 size={size}><g fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M2.2 6.4 5 3.6l2.8 2.8" /></g></L10>
);
export const IconChevDown10 = ({ size = 10 }) => (
  <L10 size={size}><g fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round"><path d="M2.2 3.6 5 6.4l2.8-2.8" /></g></L10>
);

/* ---------------- 48×48 彩色文件图标 ---------------- */

const FOLDER_BACK_TOP = '#D4A85A', FOLDER_BACK_BOTTOM = '#A87830';
const FOLDER_FRONT_TOP = '#E8C17A', FOLDER_FRONT_BOTTOM = '#C4923E';

function FolderBody({ id }) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}fb`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={FOLDER_BACK_TOP} />
          <stop offset="1" stopColor={FOLDER_BACK_BOTTOM} />
        </linearGradient>
        <linearGradient id={`${id}ff`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={FOLDER_FRONT_TOP} />
          <stop offset="1" stopColor={FOLDER_FRONT_BOTTOM} />
        </linearGradient>
      </defs>
      <path d="M6 16.5A3.5 3.5 0 0 1 9.5 13h8.2c.6 0 1.1.2 1.5.6L22 16.5H38.5A3.5 3.5 0 0 1 42 20v16.5a3.5 3.5 0 0 1-3.5 3.5h-29A3.5 3.5 0 0 1 6 36.5z" fill={`url(#${id}fb)`} />
      <path d="M6 19.5A3.5 3.5 0 0 1 9.5 16H38.5A3.5 3.5 0 0 1 42 19.5v17A3.5 3.5 0 0 1 38.5 40h-29A3.5 3.5 0 0 1 6 36.5z" fill={`url(#${id}ff)`} />
      <path d="M9 20.5h30" stroke="#FFF6E0" strokeOpacity=".45" strokeWidth="1.2" strokeLinecap="round" />
    </>
  );
}

const F = ({ size = 48, children }) => (
  <svg width={size} height={size} viewBox="0 0 48 48" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">{children}</svg>
);

export const FolderIcon = ({ size = 48 }) => {
  const id = uid();
  return <F size={size}><FolderBody id={id} /></F>;
};

export const HomeFolderIcon = ({ size = 48 }) => {
  const id = uid();
  return (
    <F size={size}>
      <FolderBody id={id} />
      <path d="M18.5 33V25.2L24 20.8l5.5 4.4V33h-3.6v-5.2h-3.8V33z" fill="#8A5A18" opacity=".55" />
      <path d="M18.5 33V25.2L24 20.8l5.5 4.4V33h-3.6v-5.2h-3.8V33z" fill="#FFF6E0" opacity=".9" />
    </F>
  );
};

export const TrashFolderIcon = ({ size = 48 }) => (
  <F size={size}>
    <path d="M10 14h28" stroke="#8A847A" strokeWidth="2.2" strokeLinecap="round" />
    <path d="M19 14V10.5h10V14" fill="none" stroke="#8A847A" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    <path d="M14 14.5 16.2 38a3 3 0 0 0 3 2.6h9.6a3 3 0 0 0 3-2.6L34 14.5" fill="#D8D2C8" stroke="#8A847A" strokeWidth="1.4" strokeLinejoin="round" />
    <path d="M20 20.5v13M24 20.5v13M28 20.5v13" stroke="#8A847A" strokeWidth="1.8" strokeLinecap="round" opacity=".7" />
  </F>
);

const PAPER_TOP = '#FFFCF7', PAPER_BOTTOM = '#F1E7D6', PAPER_STROKE = '#C9BBA4', PAPER_FOLD = '#E8DCC6';

function PageBase({ id, children }) {
  return (
    <>
      <defs>
        <linearGradient id={`${id}p`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={PAPER_TOP} />
          <stop offset="1" stopColor={PAPER_BOTTOM} />
        </linearGradient>
      </defs>
      <path d="M13 5h15l10 10v26a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3z" fill={`url(#${id}p)`} stroke={PAPER_STROKE} />
      <path d="M28 5v8a2 2 0 0 0 2 2h8" fill={PAPER_FOLD} stroke={PAPER_STROKE} strokeLinejoin="round" />
      {children}
    </>
  );
}

export const PageIcon = ({ size = 48 }) => {
  const id = uid();
  return <F size={size}><PageBase id={id} /></F>;
};

export const MdIcon = ({ size = 48 }) => {
  const id = uid();
  return (
    <F size={size}>
      <PageBase id={id} />
      <rect x="8" y="26" width="22" height="14" rx="3" fill="#2A6B5C" />
      <path d="M12 36.2V29.8l3.2 4 3.2-4v6.4M21.2 29.8v6.4M19 34.2l2.2 2.2 2.2-2.2" fill="none" stroke="#fff" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </F>
  );
};

export const TxtIcon = ({ size = 48 }) => {
  const id = uid();
  return (
    <F size={size}>
      <PageBase id={id} />
      <path d="M16 20h16M16 25.5h16M16 31h11" stroke="#8A847A" strokeWidth="1.8" strokeLinecap="round" />
    </F>
  );
};

export const ZipIcon = ({ size = 48 }) => (
  <F size={size}>
    <path d="M14 8h20a3 3 0 0 1 3 3v26a3 3 0 0 1-3 3H14a3 3 0 0 1-3-3V11a3 3 0 0 1 3-3z" fill="#C47A4A" stroke="#9A5A32" />
    <path d="M22 8v3h4v3h-4v3h4v3h-4v3h4v3h-4" fill="none" stroke="#F3D7BE" strokeWidth="1.6" />
    <rect x="21" y="27" width="6" height="8" rx="1.2" fill="#7A3E20" />
    <rect x="22.6" y="29.2" width="2.8" height="3" rx=".5" fill="#F3D7BE" />
  </F>
);

export const ImgIcon = ({ size = 48 }) => (
  <F size={size}>
    <rect x="6" y="10" width="36" height="28" rx="4" fill="#E8EEF6" stroke="#9AA8B8" />
    <circle cx="33" cy="19" r="3.2" fill="#E8B84A" />
    <path d="M6.5 30 16 20.5l7 7 4.5-4.5L41.5 36v.5A3.5 3.5 0 0 1 38 40H10a3.5 3.5 0 0 1-3.5-3.5z" fill="#4F8F62" />
  </F>
);

export const DocIcon = ({ size = 48 }) => {
  const id = uid();
  return (
    <F size={size}>
      <PageBase id={id} />
      <rect x="7" y="20" width="18" height="18" rx="3" fill="#3B6FD8" />
      <path d="M11 26h10M11 30h10M11 34h6" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
    </F>
  );
};

export const PdfIcon = ({ size = 48 }) => {
  const id = uid();
  return (
    <F size={size}>
      <PageBase id={id} />
      <rect x="8" y="27" width="24" height="12" rx="2.5" fill="#C43C2C" />
      <path d="M13 31.2h3.2c1.3 0 2.1.7 2.1 1.8s-.8 1.8-2.1 1.8H13zM20.2 35.8V31.2h1.3c1.8 0 2.6 1.1 2.6 2.3s-.8 2.3-2.6 2.3zm8.8 0V31.2" fill="none" stroke="#fff" strokeWidth="1.4" strokeLinejoin="round" />
    </F>
  );
};

export const CodeIcon = ({ size = 48 }) => {
  const id = uid();
  return (
    <F size={size}>
      <PageBase id={id} />
      <path d="M18 24 13 29l5 5M30 24l5 5-5 5M26 22l-4 14" fill="none" stroke="#5C574F" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </F>
  );
};

export const JsonIcon = ({ size = 48 }) => {
  const id = uid();
  return (
    <F size={size}>
      <PageBase id={id} />
      <rect x="8" y="27" width="24" height="12" rx="2.5" fill="#2F6BFF" />
      <path d="M14 31.2c-2.2 0-3.2 1.4-3.2 3.8s1 3.8 3.2 3.8M26 31.2c2.2 0 3.2 1.4 3.2 3.8s-1 3.8-3.2 3.8" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinecap="round" />
    </F>
  );
};

export const VideoIcon = ({ size = 48 }) => {
  const id = uid();
  return (
    <F size={size}>
      <PageBase id={id} />
      <rect x="8" y="27" width="24" height="12" rx="2.5" fill="#C2376B" />
      <path d="M19.5 31.5v3l3-1.5z" fill="#fff" />
    </F>
  );
};

export const AudioIcon = ({ size = 48 }) => {
  const id = uid();
  return (
    <F size={size}>
      <PageBase id={id} />
      <rect x="8" y="27" width="24" height="12" rx="2.5" fill="#7A4FD0" />
      <path d="M17 36.5V31.2l4 1.6V31" fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx="15.5" cy="36.5" r="1.4" fill="#fff" />
      <circle cx="22.5" cy="36.8" r="1.4" fill="#fff" />
    </F>
  );
};

export const SkillIcon = ({ size = 48 }) => {
  const id = uid();
  return (
    <F size={size}>
      <PageBase id={id} />
      <path d="M24 20.5 25.8 25h4.7l-3.8 2.8 1.5 4.5L24 29.6l-4.2 2.7 1.5-4.5-3.8-2.8h4.7z" fill="#2F6BFF" />
    </F>
  );
};

export const PlugIcon = ({ size = 48 }) => (
  <F size={size}>
    <rect x="14" y="10" width="20" height="16" rx="3" fill="#6B5CA8" />
    <path d="M20 10V6.5M28 10V6.5" stroke="#6B5CA8" strokeWidth="2.2" strokeLinecap="round" />
    <path d="M24 26v6.5a6 6 0 0 0 6 6" fill="none" stroke="#6B5CA8" strokeWidth="2.2" strokeLinecap="round" />
    <circle cx="20.5" cy="18" r="1.4" fill="#EDE8FF" />
    <circle cx="27.5" cy="18" r="1.4" fill="#EDE8FF" />
  </F>
);

export const AppIcon = ({ size = 48 }) => (
  <F size={size}>
    <rect x="8" y="8" width="14" height="14" rx="4" fill="#2F6BFF" />
    <rect x="26" y="8" width="14" height="14" rx="4" fill="#2A6B5C" />
    <rect x="8" y="26" width="14" height="14" rx="4" fill="#D4754E" />
    <rect x="26" y="26" width="14" height="14" rx="4" fill="#C9A24A" />
  </F>
);

/* ---------------- 类型分发 ---------------- */

// 目录：普通文件夹 / 主目录 / 回收站；「最近」用普通文件夹（侧栏另有线型时钟）
export function DirIcon({ name, size = 48 }) {
  if (name === '主目录') return <HomeFolderIcon size={size} />;
  return <FolderIcon size={size} />;
}

/* 图标「画法」键：桌面磁贴的图标槽按它查尺寸表（client/src/styles/desktop.css）。
   只区分**可见外接框不同**的几种画法，颜色/角标不同但外框相同的（md、pdf、
   代码、视频……都是 PageBase 那张纸）算同一行。下面 FileTypeIcon 的分发必须与
   这里一一对应：dirs → folder/trash，.plug → plug，.zip → zip，图片 → img，
   其余文件 → page。新增画法时两处一起改。 */
export function fileIconShape(name, type) {
  if (type === 'dir') return 'folder';
  const ext = extname(name);
  if (ext === 'plug') return 'plug';
  if (ext === 'zip' || ext === 'gz' || ext === 'tar' || ext === '7z' || ext === 'rar') return 'zip';
  if (fileCat(name, type) === 'image') return 'img';
  return 'page';
}

// 文件 → 设计稿的 SYM 映射 + 补全的类型（video/audio/json）
export function FileTypeIcon({ name, type, size = 48, special }) {
  if (type === 'dir') {
    if (special === 'trash') return <TrashFolderIcon size={size} />;
    return <DirIcon name={name} size={size} />;
  }
  const ext = extname(name);
  const cat = fileCat(name, type);
  if (ext === 'md') return <MdIcon size={size} />;
  if (cat === 'text') return <TxtIcon size={size} />;
  if (cat === 'archive' || ext === 'zip' || ext === 'gz' || ext === 'tar' || ext === '7z' || ext === 'rar') return <ZipIcon size={size} />;
  if (cat === 'image') return <ImgIcon size={size} />;
  if (cat === 'video') return <VideoIcon size={size} />;
  if (cat === 'audio') return <AudioIcon size={size} />;
  if (cat === 'pdf') return <PdfIcon size={size} />;
  if (cat === 'code') return ext === 'json' ? <JsonIcon size={size} /> : <CodeIcon size={size} />;
  if (cat === 'office') return <DocIcon size={size} />;
  if (ext === 'skill') return <SkillIcon size={size} />;
  if (ext === 'plug') return <PlugIcon size={size} />;
  return <PageIcon size={size} />;
}

/* ---------------- 登录 / 初始化（R3：取代 emoji 头像） ---------------- */

export const IconUserAvatar = ({ size = 28 }) => (
  <L size={size}><G sw={1.3}><circle cx="8" cy="5.2" r="2.8" /><path d="M3 13.8c0-2.6 2.2-4.3 5-4.3s5 1.7 5 4.3" /></G></L>
);
export const IconMonitorAvatar = ({ size = 28 }) => (
  <L size={size}><G sw={1.3}><rect x="2" y="3" width="12" height="8.4" rx="1.4" /><path d="M6 14h4M8 11.4V14" /></G></L>
);
