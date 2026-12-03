import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  useStore, focusWindow, closeWindow, minimizeWindow, toggleMaxWindow, commitRect,
  applySnap, beginMoveFromSpecial,
  SHELL_TOP_H, SHELL_BOTTOM_H, TITLEBAR_MIN_VISIBLE, SNAP_EDGE,
} from '../store.js';
import { FolderIcon, HomeFolderIcon, TrashFolderIcon, IconMin, IconMax, IconRestore, IconClose } from '../windows/finder/FinderIcons.jsx';
import { appForWindow, AppIcon } from '../apps/registry.jsx';

// 顶部外壳（旧菜单栏）高度已归零：窗口可以拖到 y = 0（docs §7 R12）。
// 底部让位给任务栏，拖动 / 缩放 / 最大化三处用同一组常量。

// ---------- Aero Snap 预览（docs §5.2） ----------
// 预览矩形是纯 DOM 节点，不进 store：拖动过程中不能触发整棵树重渲染，
// 规格也明确要求「预览态不写 store，只在 pointerup 提交」。
let previewEl = null;

function hideSnapPreview() {
  if (previewEl) { previewEl.remove(); previewEl = null; }
}

function showSnapPreview(rect) {
  if (!previewEl) {
    previewEl = document.createElement('div');
    previewEl.className = 'snap-preview';
    (document.querySelector('.desktop') || document.body).appendChild(previewEl);
  }
  previewEl.dataset.snap = rect.side;
  previewEl.style.left = `${rect.x}px`;
  previewEl.style.top = `${rect.y}px`;
  previewEl.style.width = `${rect.w}px`;
  previewEl.style.height = `${rect.h}px`;
}

function previewFor(zone) {
  const vw = window.innerWidth, vh = window.innerHeight;
  const h = Math.max(160, vh - SHELL_BOTTOM_H - SHELL_TOP_H);
  if (zone === 'max') return { side: 'max', x: 0, y: SHELL_TOP_H, w: vw, h };
  const w = Math.round(vw / 2);
  return zone === 'left'
    ? { side: 'left', x: 0, y: SHELL_TOP_H, w, h }
    : { side: 'right', x: vw - w, y: SHELL_TOP_H, w, h };
}

// 触发区判定：顶边缘 → 最大化；左右边缘 → 半屏（阈值 8px）。
// 四角（1/4 屏）按规格留到阶段 3，这里让顶边缘优先。
function snapZoneAt(ev) {
  if (ev.clientY <= SNAP_EDGE) return 'max';
  if (ev.clientX <= SNAP_EDGE) return 'left';
  if (ev.clientX >= window.innerWidth - SNAP_EDGE) return 'right';
  return null;
}

export default function WindowFrame({ win, focused, children }) {
  const ref = useRef(null);
  const { rect } = win;
  // 拖动 / 缩放中：状态类写进 className，样式里把 iframe 层的 pointer-events 关掉。
  // 插件窗口里的 iframe 一旦接管指针，document 上的 pointermove 就断了 —— 拖拽会卡死。
  const [interacting, setInteracting] = useState(false);

  // 脏状态来自 store（单一真相）：这里只负责把它显示成标题前那个 `*`。
  // 确认框不在这一层：closeWindow 统一拦，所以任务栏右键「关闭窗口」等入口同样会问。
  const s = useStore();
  const dirty = !!s.dirtyWindows[win.id];

  // 恢复上次几何时可能已经放不下（换了分辨率 / 窗口更高 / 上次拖到右边）：
  // 首帧把它拉回可用区域（左右下各留 8px，下边给任务栏）。
  // 只在挂载时做一次，不动用户拖动后的位置（拖动本身允许窗口底部落在任务栏后面）。
  // 桌面已改回铺满整屏的图标网格（rail 拆掉），所以这里只保证「不出界」，不再让开任何左栏。
  const clampedRef = useRef(false);
  useEffect(() => {
    if (clampedRef.current) return;
    clampedRef.current = true;
    if (rect.max || win.snap) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const maxX = Math.max(0, vw - rect.w - 8);
    const nx = Math.min(Math.max(0, rect.x), maxX);
    const ny = Math.min(Math.max(0, rect.y), Math.max(0, vh - SHELL_BOTTOM_H - 8 - rect.h));
    if (nx !== rect.x || ny !== rect.y) commitRect(win.id, { x: nx, y: ny });
  }, []);

  // 拖动/缩放：直接操作 DOM，pointerup 时提交，避免整棵树重渲染
  function startDrag(e) {
    if (e.target.closest('.win-controls, .finder-winctl')) return;
    e.preventDefault();
    focusWindow(win.id);
    setInteracting(true);
    const el = ref.current;
    const startX = e.clientX, startY = e.clientY;
    // 指针按下时的几何（最大化 / 吸附态下是铺满屏幕的那个，不是还原后的）
    const from = { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
    const special = !!(rect.max || win.snap);
    let ox = rect.x, oy = rect.y, ww = rect.w;
    let moved = false;
    let zone = null;
    // 从最大化 / 吸附拖出时先离开触发区，再重新武装吸附判定：
    // 否则刚还原的窗口还在 y ≤ 8 的顶边带上，会立刻又弹出最大化预览。
    let armed = !special;

    // 从最大化 / 吸附拖出时的「真正还原几何」，跨过 beginMoveFromSpecial 保留下来：
    // 若本次拖拽又落在某个吸附区，applySnap 要拿它当 restoreRect，而不是拖拽起步瞬间的临时 rect
    const specialRestore = special ? win.restoreRect : null;

    const clampX = (v) => Math.min(Math.max(v, -(ww - 120)), window.innerWidth - 120);
    const clampY = (v) => Math.min(Math.max(v, SHELL_TOP_H), window.innerHeight - SHELL_BOTTOM_H - TITLEBAR_MIN_VISIBLE);

    // 拖离边缘 / 顶部：先把窗口放回 restoreRect，再让指针保持原来的锚点继续拖。
    // 水平按「指针在标题栏里的相对位置」等比映射，垂直用标题栏内的抓取偏移；
    // 锚点始终以 pointerdown 那一刻算（不能拿当前事件重设 startX，否则会丢掉
    // 首个 pointermove 之前的那段位移，窗口会落后几个像素）。
    const restoreForDrag = () => {
      const vw = window.innerWidth, vh = window.innerHeight;
      const tw = Math.min(Math.max(win.restoreRect?.w ?? Math.min(vw - 80, 860), win.minW ?? 320), vw - 20);
      const th = Math.min(Math.max(win.restoreRect?.h ?? Math.min(vh - SHELL_BOTTOM_H - 60, 560), win.minH ?? 240), vh - SHELL_BOTTOM_H - 20);
      ww = tw;
      const ratio = Math.min(1, Math.max(0, (startX - from.x) / Math.max(1, from.w)));
      const x = clampX(startX - ratio * tw);
      const y = clampY(from.y);
      beginMoveFromSpecial(win.id, { x, y, w: tw, h: th });
      ox = x; oy = y;
    };

    const onMove = (ev) => {
      if (!moved) {
        moved = true;
        if (special) restoreForDrag();
      }
      const nx = clampX(ox + ev.clientX - startX);
      const ny = clampY(oy + ev.clientY - startY);
      el.style.left = `${nx}px`;
      el.style.top = `${ny}px`;
      el._drag = { x: nx, y: ny };

      const hit = snapZoneAt(ev);
      if (!armed && !hit) armed = true;
      const next = armed ? hit : null;
      if (next !== zone) {
        zone = next;
        if (zone) showSnapPreview(previewFor(zone)); else hideSnapPreview();
      }
    };

    const onUp = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onCancel);
      hideSnapPreview();
      const committed = zone;
      zone = null;
      // 吸附 / 最大化只在这里提交，拖动途中不落库
      if (committed) {
        el._drag = null;
        applySnap(win.id, committed, specialRestore ? { restoreRect: specialRestore } : undefined);
      } else if (el._drag) {
        commitRect(win.id, { x: el._drag.x, y: el._drag.y });
        el._drag = null;
      }
      // 先落库再摘 interacting：几何同步 effect 依赖这次状态变化把 DOM 写回 store 值
      setInteracting(false);
    };
    // 指针被系统取消（如窗口失焦）：不提交吸附，但已拖到的位置要落下来
    const onCancel = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onCancel);
      hideSnapPreview();
      zone = null;
      if (el._drag) commitRect(win.id, { x: el._drag.x, y: el._drag.y });
      el._drag = null;
      setInteracting(false);
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onCancel);
  }

  function startResize(e, dir) {
    e.preventDefault(); e.stopPropagation();
    focusWindow(win.id);
    setInteracting(true);
    const el = ref.current;
    const sx = e.clientX, sy = e.clientY;
    const o = { ...rect };
    const minW = win.minW, minH = win.minH;
    const apply = (w, h, x, y) => {
      el.style.width = `${w}px`; el.style.height = `${h}px`;
      el.style.left = `${x}px`; el.style.top = `${y}px`;
      el._resize = { w, h, x, y };
    };
    const onMove = (ev) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      let { w, h, x, y } = o;
      if (dir.includes('e')) w = Math.max(minW, o.w + dx);
      if (dir.includes('s')) h = Math.max(minH, o.h + dy);
      if (dir.includes('w')) { w = Math.max(minW, o.w - dx); x = o.x + (o.w - w); }
      if (dir.includes('n')) { h = Math.max(minH, o.h - dy); y = Math.max(SHELL_TOP_H, o.y + (o.h - h)); }
      apply(w, h, x, y);
    };
    const onUp = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onCancel);
      if (el._resize) { const r = el._resize; delete el._resize; commitRect(win.id, r); }
      setInteracting(false);
    };
    // 指针被系统取消（窗口失焦 / 触控打断）：丢掉本次缩放，但必须把 interacting 摘掉，
    // 否则插件窗口里的 iframe 会一直 pointer-events:none（点不动）
    const onCancel = () => {
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerup', onUp);
      document.removeEventListener('pointercancel', onCancel);
      setInteracting(false);
      delete el._resize;
    };
    document.addEventListener('pointermove', onMove);
    document.addEventListener('pointerup', onUp);
    document.addEventListener('pointercancel', onCancel);
  }

  // 最大化：位置与尺寸一起由 CSS 跟着视口走（100vw / 100vh − 任务栏），
  // 其它状态用 store 里的矩形。两种都收进同一个 geom 对象 —— 下面还要拿它
  // 同步 DOM，见 useLayoutEffect。
  const geom = rect.max
    ? { left: '0px', top: `${SHELL_TOP_H}px`, width: '100vw', height: `calc(100vh - ${SHELL_BOTTOM_H}px)` }
    : { left: `${rect.x}px`, top: `${rect.y}px`, width: `${rect.w}px`, height: `${rect.h}px` };
  const style = { ...geom, zIndex: win.z };

  // SHELL-07：拖动 / 缩放期间直接改 el.style（不进 store，避免每帧重渲染），
  // 但 pointerup 之后 React 的 style diff 只比较「上一次渲染的 props」——
  // 拖动后的落点恰好等于旧 left/top（例如窗口本来就在 0,0，吸附目标也是 0,0）时，
  // React 认为没变化就不写回，DOM 会一直停在拖动中的内联值上（left:-598）。
  // 所以每次渲染后都把 DOM 几何对齐到 store 这一份唯一真相；交互中跳过，
  // 免得别的状态更新（焦点 / 脏标记）把正在拖的窗口拽回原位。
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || interacting) return;
    el.style.left = geom.left;
    el.style.top = geom.top;
    el.style.width = geom.width;
    el.style.height = geom.height;
  });

  // 文件窗口专用标题栏（48px、文件夹图标 + 16/600 名称、28×28 r8 控制按钮、独立拖拽区）；
  // 普通窗口用同一套 chrome，只是图标换成应用注册表里的图标。
  const isFinder = win.type === 'finder';
  const app = appForWindow(win, s.plugins);
  const titleIconKind = win.props?.titleIcon || 'folder';
  const titleIcon = titleIconKind === 'home' ? <HomeFolderIcon size={22} />
    : titleIconKind === 'trash' ? <TrashFolderIcon size={22} />
    : <FolderIcon size={22} />;

  return (
    <div
      ref={ref}
      className={`window${focused ? ' focused' : ''}${win.minimized ? ' minimized' : ''}${rect.max ? ' maximized' : ''}${win.snap ? ` snapped snap-${win.snap}` : ''}${interacting ? ' interacting' : ''}${isFinder ? ' finder-win' : ''}`}
      data-snap={win.snap || ''}
      data-win-id={win.id}
      style={style}
      onPointerDown={() => focusWindow(win.id)}
    >
      {isFinder ? (
        <div className="finder-clip">
          <div className="finder-titlebar" onPointerDown={startDrag} onDoubleClick={() => toggleMaxWindow(win.id)}>
            <div className="finder-title-id">
              <span className="finder-title-icon">{titleIcon}</span>
              <span className="finder-title-name">{dirty ? `*${win.title}` : win.title}</span>
            </div>
            <div className="finder-title-drag" />
            <div className="finder-winctl">
              <button className="tc tc-min" title="最小化" aria-label="最小化" onClick={(e) => { e.stopPropagation(); minimizeWindow(win.id); }}><IconMin /></button>
              <button className="tc tc-max" title={rect.max ? '还原' : '最大化'} aria-label={rect.max ? '还原' : '最大化'} onClick={(e) => { e.stopPropagation(); toggleMaxWindow(win.id); }}>{rect.max ? <IconRestore /> : <IconMax />}</button>
              <button className="tc tc-close" title="关闭" aria-label="关闭" onClick={(e) => { e.stopPropagation(); closeWindow(win.id); }}><IconClose /></button>
            </div>
          </div>
          <div className="window-body">{children}</div>
        </div>
      ) : (
        <>
          <div className="window-titlebar" onPointerDown={startDrag} onDoubleClick={() => toggleMaxWindow(win.id)}>
            {app && <span className="window-title-icon" aria-hidden="true"><AppIcon app={app} size={22} /></span>}
            <div className="window-title">{dirty ? `*${win.title}` : win.title}</div>
            <div className="win-controls">
              {/* 与 Finder 标题栏同一套图标源：IconMin / IconMax / IconRestore / IconClose（16 视框 / 1.4 / currentColor） */}
              <button className="tc tc-min" title="最小化" aria-label="最小化" onClick={(e) => { e.stopPropagation(); minimizeWindow(win.id); }}><IconMin /></button>
              <button className="tc tc-max" title={rect.max ? '向下还原' : '最大化'} aria-label={rect.max ? '向下还原' : '最大化'} onClick={(e) => { e.stopPropagation(); toggleMaxWindow(win.id); }}>{rect.max ? <IconRestore /> : <IconMax />}</button>
              <button className="tc tc-close" title="关闭" aria-label="关闭" onClick={(e) => { e.stopPropagation(); closeWindow(win.id); }}><IconClose /></button>
            </div>
          </div>
          <div className="window-body">{children}</div>
        </>
      )}
      {!rect.max && ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'].map((d) => (
        <div key={d} className={`resize-handle rh-${d}`} onPointerDown={(e) => startResize(e, d)} />
      ))}
    </div>
  );
}
