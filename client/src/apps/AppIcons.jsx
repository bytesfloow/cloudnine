import React from 'react';

/* ============================================================
   任务栏 / 开始菜单 · 应用图标（20×20 盒）
   ------------------------------------------------------------
   这一组和 FinderIcons 的 16 线型同族：圆头圆角、只用 currentColor、
   20 视框里留 2px 光学边距，图形实际占 ~16px，和 16 线型并排时粗细一致
   （1.5 / 20 ≈ 1.4 / 16，视觉线宽都是 ~1.4px）。

   为什么单独一套：原来的 IconFiles/IconTerminal/IconEditor/IconTransfer 是
   48 视框 + 硬编码 accent（#0a7cff），在深 navy 任务栏上四个一律蓝、压不住，
   造型也没法按 20px 单独调。任务栏的闲置色交给 .tb-app 的 color 决定，
   这里只画形状，不写死颜色。
   ============================================================ */

const A = ({ size = 20, children }) => (
  <svg width={size} height={size} viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{children}</g>
  </svg>
);

// 文件资源管理器：带页签的文件夹 + 面板分界线（和桌面彩色文件夹同一轮廓语汇）
export const AppIconFiles = ({ size = 20 }) => (
  <A size={size}>
    <path d="M2.6 6.1A1.7 1.7 0 0 1 4.3 4.4h3.5l1.7 1.7h5.6a1.7 1.7 0 0 1 1.7 1.7v6.3a1.7 1.7 0 0 1-1.7 1.7H4.3a1.7 1.7 0 0 1-1.7-1.7z" />
    <path d="M2.8 9.6h14.4" />
  </A>
);

// 终端：窗口框 + 提示符 + 光标横线（比原来少了内嵌一层的视觉重量）
export const AppIconTerminal = ({ size = 20 }) => (
  <A size={size}>
    <rect x="2.6" y="4.1" width="14.8" height="11.8" rx="2" />
    <path d="M6.2 8.1 8.9 10.3 6.2 12.5" />
    <path d="M10.7 12.7h3.4" />
  </A>
);

// 记事本：纸面 + 折角 + 两行正文（去掉原来斜 45° 压在纸上的铅笔 —— 20px 下会糊成一坨）
export const AppIconEditor = ({ size = 20 }) => (
  <A size={size}>
    <path d="M11.6 3.2H6a2 2 0 0 0-2 2v9.6a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7.6z" />
    <path d="M11.6 3.4v3.1a1.1 1.1 0 0 0 1.1 1.1h3.1" />
    <path d="M7 10h6M7 13h3.8" />
  </A>
);

// 传输：一进一出两条竖箭头 + 底部托盘线（原来 48 视框的两条竖箭头缩到 20px 后又细又长、
// 两箭头还贴在一起，用户点名说难看；重画成「收发到托盘」的语义，底部横线给了它应有的重心）
export const AppIconTransfer = ({ size = 20 }) => (
  <A size={size}>
    <path d="M3.2 15.2h13.6" />
    <path d="M7 11.4V4.9M4.7 7.2 7 4.9 9.3 7.2" />
    <path d="M13 4.9v6.5M10.7 9.1l2.3 2.3 2.3-2.3" />
  </A>
);

export const APP_ICONS = {
  files: AppIconFiles,
  terminal: AppIconTerminal,
  editor: AppIconEditor,
  transfers: AppIconTransfer,
};