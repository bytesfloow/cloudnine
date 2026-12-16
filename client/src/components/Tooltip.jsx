import React, { cloneElement, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/* ============================================================================
   工具提示 · 全站唯一实现（R3B / SHELL-31）
   ----------------------------------------------------------------------------
   之前只有任务栏窗口按钮有自绘提示（27px 白底 r8、250ms、无箭头），其它图标按钮
   全靠浏览器原生 title —— 延迟、材质、字体都不可控。这里收成一个组件：
     · 材质：菜单层 --ui-menu + 1px --ui-stroke + --ui-shadow-menu + r8（--ui-r-row）
     · 字号：--ui-fs-13；间距 --ui-sp-2；最大宽 --ui-tip-max
     · 延迟：默认读 tokens.css 的 --ui-tip-delay（300ms）；键盘 focus 立即显示（0ms）
     · 箭头：--ui-tip-arrow 的旋转方块，四面同色描边，贴住锚点一侧
   不新增 DOM 包裹：克隆唯一子元素、只在它身上挂事件与 ref，所以工具栏 / 任务栏的
   溢出测量与布局不受影响。提示层挂在 body 上（position: fixed），不被父级
   overflow 裁掉。
   调用方继续写 title（原生提示仍可作降级、测试也按 title 找按钮）；
   悬停时组件会把 title 临时摘掉，避免“自绘 + 原生”两个气泡同时出现。

   用法：
     <Tooltip label="关闭窗口（Alt+F4）"><button className="tc" .../></Tooltip>
     <Tooltip label={w.title} placement="top"><button className="tb-win" .../></Tooltip>
   prop: label 文案 / placement top|bottom（空间不够自动翻）/ disabled 关掉提示
   ========================================================================== */

const readTokenPx = (name, fallback) => {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
};

// 时间令牌：getPropertyValue 拿到的是序列化值（300ms 会变成 ".3s"），
// 直接 parseFloat 会得到 0.3 —— 延迟等于没有。这里按单位换算。
const readTokenMs = (name, fallback) => {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = Number.parseFloat(raw);
  if (!Number.isFinite(n)) return fallback;
  if (/ms$/.test(raw)) return n;
  if (/s$/.test(raw)) return n * 1000;
  return n;
};

let tipSeq = 0;

export default function Tooltip({ label, children, placement = 'top', disabled = false, className = '' }) {
  const anchorRef = useRef(null);
  const tipRef = useRef(null);
  const timerRef = useRef(null);
  const titleRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const [id] = useState(() => `ui-tip-${++tipSeq}`);

  const child = React.Children.only(children);
  const childRef = child.ref;

  const setAnchor = useCallback((el) => {
    anchorRef.current = el;
    if (typeof childRef === 'function') childRef(el);
    else if (childRef && typeof childRef === 'object') childRef.current = el;
  }, [childRef]);

  const restoreTitle = () => {
    const el = anchorRef.current;
    if (el && titleRef.current != null) { el.setAttribute('title', titleRef.current); titleRef.current = null; }
  };

  const hide = useCallback(() => {
    clearTimeout(timerRef.current);
    timerRef.current = null;
    restoreTitle();
    setOpen(false);
    setPos(null);
  }, []);

  const show = useCallback((immediate = false) => {
    if (disabled || !label) return;
    clearTimeout(timerRef.current);
    const wait = immediate ? 0 : readTokenMs('--ui-tip-delay', 300);
    timerRef.current = setTimeout(() => {
      const el = anchorRef.current;
      if (!el || !el.isConnected) return;
      const title = el.getAttribute('title');
      if (title) { titleRef.current = title; el.removeAttribute('title'); }
      setOpen(true);
    }, wait);
  }, [disabled, label]);

  useEffect(() => () => clearTimeout(timerRef.current), []);
  useEffect(() => {
    if (!open) return undefined;
    const onAway = () => hide();
    window.addEventListener('scroll', onAway, true);
    window.addEventListener('resize', onAway);
    return () => {
      window.removeEventListener('scroll', onAway, true);
      window.removeEventListener('resize', onAway);
    };
  }, [open, hide]);

  // 位置：先渲染（不可见）→ 量尺寸 → 定位于锚点上方/下方并夹在视口内；箭头对准锚点中心
  useLayoutEffect(() => {
    if (!open) return;
    const anchor = anchorRef.current;
    const tip = tipRef.current;
    if (!anchor || !tip) return;
    const a = anchor.getBoundingClientRect();
    const t = tip.getBoundingClientRect();
    const gap = readTokenPx('--ui-tip-gap', 8);
    const pad = 8;
    let place = placement;
    if (place === 'top' && a.top - t.height - gap < pad) place = 'bottom';
    else if (place === 'bottom' && a.bottom + t.height + gap > window.innerHeight - pad) place = 'top';
    const top = place === 'top' ? a.top - t.height - gap : a.bottom + gap;
    const left = Math.min(Math.max(pad, a.left + a.width / 2 - t.width / 2), window.innerWidth - t.width - pad);
    const arrow = Math.min(Math.max(8, a.left + a.width / 2 - left), t.width - 8);
    setPos({ top, left, place, arrow });
  }, [open, placement]);

  const handlers = {
    onPointerEnter: (e) => { child.props.onPointerEnter?.(e); show(false); },
    onPointerLeave: (e) => { child.props.onPointerLeave?.(e); hide(); },
    onPointerDown: (e) => { child.props.onPointerDown?.(e); hide(); },
    onFocus: (e) => {
      child.props.onFocus?.(e);
      // 只有键盘聚焦（:focus-visible）才立即显示；鼠标点击或弹窗关闭后把焦点
      // 归还给触发按钮时，不应该把提示重新挂出来（否则取消弹窗后 tooltip 常驻）。
      let viaKeyboard = true;
      try { viaKeyboard = e.currentTarget.matches(':focus-visible'); } catch { /* 忽略 */ }
      if (viaKeyboard) show(true);
    },
    onBlur: (e) => { child.props.onBlur?.(e); hide(); },
    'aria-describedby': open ? id : child.props['aria-describedby'],
  };

  const cloned = cloneElement(child, { ref: setAnchor, ...handlers });

  return (
    <>
      {cloned}
      {open && createPortal(
        <div
          ref={tipRef}
          id={id}
          role="tooltip"
          className={`ui-tip${className ? ` ${className}` : ''}`}
          data-place={pos?.place || placement}
          style={pos ? { top: pos.top, left: pos.left } : { top: -9999, left: -9999 }}
        >
          {label}
          <span className="ui-tip-arrow" aria-hidden="true" style={pos ? { left: pos.arrow } : undefined} />
        </div>,
        document.body,
      )}
    </>
  );
}
