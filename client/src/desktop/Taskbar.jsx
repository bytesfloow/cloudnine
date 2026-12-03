import React, { useEffect, useRef, useState } from 'react';
import {
  useStore, getState, setTheme, openWindow, openPopover, closePopover, openContextMenu,
  activateNotification, toggleWindow, activateOrOpen, focusWindow, minimizeWindow,
  toggleMaxWindow, closeWindow, toggleShowDesktop, fmtSize, appLaunchProps, appOpenOpts,
} from '../store.js';
import { addUploads, uploadStats } from '../transfers.js';
import { changePasswordFlow, logoutFlow } from './account.js';
import StartMenu from './StartMenu.jsx';
import { appForWindow, AppIcon, TASKBAR_APPS } from '../apps/registry.jsx';
import EmptyState from '../components/EmptyState.jsx';
import Tooltip from '../components/Tooltip.jsx';
import { IconBell16, IconWindows16, IconDisk16, IconTransfer16 } from '../windows/finder/FinderIcons.jsx';
import {
  IconSun, IconMoon, FolderIcon, TrashFolderIcon, IconRestore, IconMin, IconMax, IconClose,
  IconShowDesktop, IconKey, IconGear16, IconLogout, IconMore, IconBellOff, IconCheckCircle,
  IconAlert, IconInfo,
} from '../windows/finder/FinderIcons.jsx';

// 任务栏（阶段 C 改版，对齐可交互原型 index.html 第 286-294 / 516-524 行）：
//   左：每个窗口一个按钮（20px 应用图标 + 名称），单个窗口时就是原型的那一颗；
//   右：托盘 = 主题切换（亮/暗互切）+ 时钟。
// 改版前这里是「开始按钮 + 4 个固定应用 + 窗口按钮组 + 5 个托盘图标」，
// 与原型的两段式结构差别太大。原来挤在托盘里的入口没有丢：
// 开始 / 传输 / 磁盘 / 账户 都收进时钟弹层的底部系统条（点一下就到，不再占任务栏）。
const WIN_GAP = 4;
const WIN_MIN_W = 44;
const MORE_W = 64;

// 固定应用入口（4 项，顺序来自 apps/registry.jsx 的 taskbar: true）：
// 桌面回到铺满整屏的图标网格后，应用入口不能再挂在 rail 上，回到任务栏左侧 ——
// 也是 main 上的旧行为（改版前这里就是 .tb-app 固定项）。
// ⚠️ 类名 / title 钩子保持 .tb-app[title=…]：既有用例与插件都按它找入口。
const PINNED = TASKBAR_APPS;

export default function Taskbar() {
  const s = useStore();
  const [now, setNow] = useState(() => new Date());
  const stats = uploadStats();
  const winsRef = useRef(null);
  const [fitCount, setFitCount] = useState(99);

  // 主题按钮的图标跟「当前生效的主题」走：theme 可能是 auto（跟随系统），
  // 那时的真相在 <html data-theme> 上，所以 auto 分支再读一次 matchMedia。
  const dark = s.theme === 'dark'
    || (s.theme === 'auto' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const themeLabel = dark ? '切换到浅色模式' : '切换到深色模式';

  // 窗口按钮溢出：算得出能放下几个就渲染几个，多出来的折叠进「更多」。
  // 不选横向滚动 —— overflow 会连带裁掉悬停标题浮层；不选裁切 —— 那样会有点不到的按钮。
  // .tb-windows 是 flex:1/min-width:0，宽度由布局分配、不受内容影响，所以测量不会抖动。
  useEffect(() => {
    const el = winsRef.current;
    if (!el) return undefined;
    const measure = () => {
      const avail = el.clientWidth - 4; // 左右各 2px padding
      const total = getState().windows.length;
      const cap = Math.max(1, Math.floor((avail + WIN_GAP) / (WIN_MIN_W + WIN_GAP)));
      if (total <= cap) { setFitCount(total); return; }
      const fit = Math.floor((avail - MORE_W - WIN_GAP) / (WIN_MIN_W + WIN_GAP));
      setFitCount(Math.max(1, Math.min(fit, total)));
    };
    measure();
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null;
    ro?.observe(el);
    window.addEventListener('resize', measure);
    return () => { ro?.disconnect(); window.removeEventListener('resize', measure); };
  }, [s.windows.length]);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 20 * 1000);
    return () => clearInterval(t);
  }, []);

  // 点击任务栏以外收起托盘弹层；开始菜单由 StartMenu 自己负责关闭
  useEffect(() => {
    const close = (e) => {
      const kind = getState().popover?.kind;
      if (kind && !e.target?.closest?.('.taskbar')) closePopover();
    };
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, []);

  // 窗口按钮右键 = 跳转列表（Win11 任务栏同款四项）
  function jumpList(w, e) {
    openContextMenu(e.clientX, e.clientY, [
      { label: '还原', icon: <IconRestore />, disabled: !w.minimized, action: () => focusWindow(w.id) },
      { label: '最小化', icon: <IconMin />, disabled: w.minimized, action: () => minimizeWindow(w.id) },
      { label: w.rect.max ? '向下还原' : '最大化', icon: w.rect.max ? <IconRestore /> : <IconMax />, action: () => toggleMaxWindow(w.id) },
      '-',
      { label: '关闭窗口', icon: <IconClose />, danger: true, action: () => closeWindow(w.id) },
    ]);
  }

  // 从系统拖文件到任务栏 = 上传到主目录（改版前挂在「传输」按钮上，行为保留）
  function dropUpload(e) {
    e.preventDefault();
    const files = [...e.dataTransfer.files];
    if (!files.length) return;
    const { homeRel } = getState();
    addUploads(files, homeRel || '');
  }

  // 任务栏空白处右键：显示桌面（双向切换，与 Win+D 同一个动作）
  function blankMenu(e) {
    if (e.target.closest?.('button, .tb-popover')) return;
    e.preventDefault();
    const allMin = s.windows.length > 0 && s.windows.every((w) => w.minimized);
    openContextMenu(e.clientX, e.clientY, [
      {
        label: allMin ? '还原所有窗口' : '最小化全部窗口',
        icon: <IconShowDesktop />,
        disabled: s.windows.length === 0,
        action: toggleShowDesktop,
      },
    ]);
  }

  // 统一时刻格式（与原型一致）：11月29日 13:44
  const p2 = (n) => String(n).padStart(2, '0');
  const clockText = `${now.getMonth() + 1}月${now.getDate()}日  ${p2(now.getHours())}:${p2(now.getMinutes())}`;

  // 固定项：单击 = 无窗口则新建 / 有可见窗口切到最上层 / 已聚焦则最小化（docs §1.2）
  function launch(app) {
    const st = getState();
    const visible = st.windows
      .filter((w) => w.type === app.windowType && !w.minimized)
      .sort((a, b) => b.z - a.z)[0];
    if (visible) return toggleWindow(visible.id);
    activateOrOpen(app.windowType, appLaunchProps(app, st), null, appOpenOpts(app));
  }

  // 溢出到「更多」里的窗口
  const shownWins = s.windows.length > fitCount ? s.windows.slice(0, Math.max(1, fitCount)) : s.windows;
  const overflowWins = s.windows.slice(shownWins.length);

  return (
    <div className="taskbar" onContextMenu={blankMenu} onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } }} onDrop={dropUpload}>
      {/* 固定应用区：图标常驻。桌面没有 rail 了，这四个入口的归宿（main 上的旧位置）。
          这几个按钮保留原生 title（入口定位依赖 [title=...]，也是无脚本降级路径）；
          自绘 Tooltip 用在窗口按钮与工具栏图标按钮上（那里没有 title 选择器依赖）。 */}
      <div className="tb-pinned">
        {PINNED.map((app) => {
          const type = app.windowType;
          const running = s.windows.some((w) => w.type === type);
          const active = s.windows.some((w) => w.type === type && w.id === s.focusId && !w.minimized);
          return (
            <button
              key={app.id}
              type="button"
              className={`tb-app${running ? ' running' : ''}${active ? ' active' : ''}`}
              title={app.name}
              aria-label={app.name}
              onClick={() => launch(app)}
              onDragOver={type === 'transfers' ? (e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } : undefined}
              onDrop={type === 'transfers' ? dropUpload : undefined}
            >
              <AppIcon app={app} size={20} {...(app.iconProps ? app.iconProps(s) : null)} />
              {type === 'transfers' && stats.activeCount > 0 && (
                <span className="transfer-badge">{stats.activeCount}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* 左：每个窗口一个按钮（同类型多开时绝不能按 type 去重，docs §5.3 ④） */}
      <div className="tb-windows" ref={winsRef}>
        {shownWins.map((w) => {
          const app = appForWindow(w, s.plugins) || {};
          const active = s.focusId === w.id && !w.minimized;
          return (
            <div className="tb-win-wrap" key={w.id}>
              {/* 悬停标题：共用件 Tooltip（向上弹、带箭头、延迟 --ui-tip-delay），
                  不再由任务栏自绘 .tb-win-tip（那版没箭头、250ms、且两套材质）。 */}
              <Tooltip label={w.title} placement="top">
                <button
                  type="button"
                  className={`tb-win${w.minimized ? ' minimized' : ''}${active ? ' active' : ''}`}
                  aria-label={w.title}
                  aria-pressed={active}
                  onClick={() => toggleWindow(w.id)}
                  onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); jumpList(w, e); }}
                >
                  <span className="tb-win-ico" aria-hidden="true"><WindowIcon win={w} app={app} /></span>
                  <span className="tb-win-label">{w.title}</span>
                </button>
              </Tooltip>
            </div>
          );
        })}
        {overflowWins.length > 0 && (
          <div className="tb-more-wrap">
            <button
              type="button"
              className={`tb-more${s.popover?.kind === 'wins' ? ' open' : ''}`}
              title={`还有 ${overflowWins.length} 个窗口`}
              aria-label={`还有 ${overflowWins.length} 个窗口`}
              aria-expanded={s.popover?.kind === 'wins'}
              data-count={overflowWins.length}
              onClick={(e) => { e.stopPropagation(); openPopover(s.popover?.kind === 'wins' ? null : 'wins'); }}
            >
              <IconMore size={13} />更多 <span className="tb-more-count">{overflowWins.length}</span>
            </button>
            {s.popover?.kind === 'wins' && (
              <div className="tb-popover win-more" onClick={(e) => e.stopPropagation()}>
                <div className="popover-header">其他窗口</div>
                {overflowWins.map((w) => (
                  <button
                    key={w.id}
                    type="button"
                    className={`dropdown-item win-more-item${w.id === s.focusId && !w.minimized ? ' active' : ''}`}
                    onClick={() => { closePopover(); toggleWindow(w.id); }}
                  >
                    <span className="win-more-ico" aria-hidden="true">
                      <AppIcon app={appForWindow(w, s.plugins)} size={16} />
                    </span>
                    <span className="win-more-title">{w.title}</span>
                    <span className="win-more-state">{w.rect.max ? '最大化' : w.snap ? '半屏' : w.minimized ? '已最小化' : ''}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 右：托盘 —— 通知 / 传输是实时状态，必须留在任务栏可见；主题 + 时钟常驻；
          磁盘 / 账户 低频，收在时钟弹层的系统条里（见 SystemBar） */}
      <div className="tb-tray">
        {s.notifications.length > 0 && (
          <TrayPopover
            kind="notifications"
            className="tray-bell"
            title={`通知（${s.notifications.length}）`}
            button={<span className="bell"><IconBell16 size={17} /><i className="dot" /></span>}
          >
            {(close) => <NotificationsPanel close={close} />}
          </TrayPopover>
        )}

        {/* 传输：有任务时可见，图标下一条迷你进度，右上角是任务数 */}
        {stats.activeCount > 0 && (
          <button
            type="button"
            className="tray-btn tray-transfers"
            title={`${stats.activeCount} 个传输进行中（${stats.totalProgress}%）`}
            aria-label="传输"
            onClick={() => openWindow('transfers')}
            onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }}
            onDrop={dropUpload}
          >
            <IconTransfer16 size={17} />
            <span className="tray-progress" aria-hidden="true"><i style={{ width: `${stats.totalProgress}%` }} /></span>
            <span className="transfer-badge">{stats.activeCount}</span>
          </button>
        )}

        <button
          type="button"
          className="tray-btn tray-theme"
          title={themeLabel}
          aria-label={themeLabel}
          onClick={() => setTheme(dark ? 'light' : 'dark')}
        >
          {dark ? <IconSun size={16} /> : <IconMoon size={16} />}
        </button>

        <TrayPopover kind="clock" className="tray-clock" title="通知中心" button={clockText}>
          {(close) => (
            <>
              <NotificationsPanel close={close} />
              <SystemBar stats={stats} s={s} />
            </>
          )}
        </TrayPopover>
      </div>

      {/* 开始菜单面板仍由任务栏承载（position:absolute 锚在任务栏左下角） */}
      <StartMenu />
    </div>
  );
}

// 时钟弹层底部的系统条：改版前占着任务栏右侧的四个入口都收在这里，一个都没少。
function SystemBar({ stats, s }) {
  const worst = (s.disk || []).reduce((a, b) => (b.usePct > a.usePct ? b : a), { usePct: 0, mount: '', free: 0 });
  const diskTitle = s.disk?.length ? `磁盘监控（${worst.mount} ${worst.usePct}%，${fmtSize(worst.free)} 可用）` : '磁盘监控';
  return (
    <div className="tray-sysbar">
      <button className="tray-sysbtn" title="开始菜单" aria-label="开始菜单" onClick={() => openPopover('start')}>
        <IconWindows16 size={15} />
      </button>
      <button className="tray-sysbtn" title={stats.activeCount ? `${stats.activeCount} 个传输进行中` : '传输'} aria-label="传输" onClick={() => { closePopover(); openWindow('transfers'); }}>
        <IconTransfer16 size={15} />
        {stats.activeCount > 0 && <span className="transfer-badge">{stats.activeCount}</span>}
      </button>
      <button className="tray-sysbtn" title={diskTitle} aria-label="磁盘监控" onClick={() => { closePopover(); openWindow('disk'); }}>
        <IconDisk16 size={15} />
      </button>
      <button
        className="tray-sysbtn tray-account"
        title={`账户：${s.user || '?'}`}
        aria-label="账户"
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          openContextMenu(rect.left, rect.top - 6, [
            { label: '修改密码…', icon: <IconKey />, action: () => { closePopover(); changePasswordFlow(); } },
            { label: '设置…', icon: <IconGear16 />, action: () => { closePopover(); openWindow('settings'); } },
            '-',
            { label: '退出登录…', icon: <IconLogout />, danger: true, action: () => { closePopover(); logoutFlow(); } },
          ]);
        }}
      >
        <span className="avatar-btn">{(s.user || '?').slice(0, 1).toUpperCase()}</span>
      </button>
    </div>
  );
}

// 窗口按钮的图标：文件窗口用与侧栏 / 桌面同一枚彩色文件夹（原型任务栏就是这一枚），
// 其它窗口用注册表里的应用图标。两者都是 48 视框，20px 下笔画粗细一致。
function WindowIcon({ win, app }) {
  if (win.type === 'finder') {
    return win.props?.trash ? <TrashFolderIcon size={20} /> : <FolderIcon size={20} />;
  }
  return <AppIcon app={app} size={20} />;
}

// 托盘弹层：统一从任务栏向上弹（样式复用内容类，位置单独写）
function TrayPopover({ kind, className = '', title, wide = false, button, children }) {
  const s = useStore();
  const open = s.popover?.kind === kind;
  return (
    <div className="tb-pop-wrap">
      <button
        type="button"
        className={`tray-btn ${className}${open ? ' open' : ''}`}
        title={title}
        aria-label={title}
        aria-expanded={open}
        onClick={(e) => { e.stopPropagation(); openPopover(open ? null : kind); }}
      >
        {button}
      </button>
      {open && (
        <div className={`tb-popover${wide ? ' wide' : ''}`} onClick={(e) => e.stopPropagation()}>
          {children(closePopover)}
        </div>
      )}
    </div>
  );
}

// 通知行的类型图标：成功 / 错误 / 信息（其余类型按信息处理），图标位固定 16px，
// 行结构与行高不变（正文仍在 .notif-body 里，纵向排列）
const notifIcon = (type) => (type === 'success' ? <IconCheckCircle />
  : type === 'error' ? <IconAlert /> : <IconInfo />);

function NotificationsPanel({ close }) {
  const s = useStore();
  return (
    <div className="notif-popover">
      {s.notifications.length === 0 && (
        /* 空态走共用件（xs 行内档）：16 图标 + 13px 文字一行居中，
           .notif-empty / .notif-ic 两个类名保留（既有测试按它们找图标）。 */
        <EmptyState
          size="xs"
          className="notif-empty"
          iconClassName="notif-ic"
          icon={<IconBellOff />}
          title="暂无通知"
        />
      )}
      {s.notifications.slice().reverse().map((n) => (
        <div
          key={n.id}
          className={`notif-row n-${n.type}${n.onClick ? ' n-actionable' : ''}`}
          onClick={n.onClick ? () => { close(); activateNotification(n.id); } : undefined}
        >
          <div className="notif-body">
            <b><span className="notif-ic" aria-hidden="true">{notifIcon(n.type)}</span>{n.title}</b>
            {n.body && <span>{n.body}</span>}
            {n.actionLabel && <em className="notif-action">{n.actionLabel} ›</em>}
          </div>
        </div>
      ))}
    </div>
  );
}