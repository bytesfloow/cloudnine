import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IconCheck, IconChevDown } from './FinderIcons.jsx';

/* ============================================================
   文件资源管理器 · 专用菜单（阶段 B）
   只服务 Finder：右键菜单 / 新建▾ / 查看▾ / ··· 更多。
   面板 padding 6、r12、1px stroke 描边、--fm-shadow-fly 投影、140ms 进入动画；
   项高 36、r8、16px 图标 + 文字、分隔线、禁用态用 --fm-text-dis。
   键盘：↑/↓/Home/End 移动，Enter 执行，Esc 关闭，←/→ 进出子菜单。
   不改全局 ContextMenu（编辑器 / 终端 / 设置仍在用）。
   ============================================================ */

const EDGE = 8;

// 归一化：'-' → 分隔线；{ head } → 分组标题；其余按项处理
function normalize(items) {
  return (items || []).map((it) => {
    if (it === '-' || (it && it.sep)) return { type: 'sep' };
    if (it && it.head) return { type: 'head', label: it.head };
    return { type: 'item', ...it };
  });
}

function isItem(it) { return it && it.type === 'item'; }
// 真正有内容、可以展开
function hasItems(it) { return isItem(it) && Array.isArray(it.items) && it.items.length > 0; }
// 视觉上的「有子菜单」：内容为空但标了 submenu（例如禁用的「打开方式」）也要画右向 chevron，
// 否则父项一禁用，用户就再也看不出它其实有二级菜单。
function hasSub(it) { return hasItems(it) || (isItem(it) && it.submenu === true); }

function seek(items, from, dir) {
  const n = items?.length || 0;
  if (!n) return -1;
  const start = from < 0 ? (dir > 0 ? -1 : 0) : from;
  for (let k = 1; k <= n; k++) {
    const idx = ((start + dir * k) % n + n) % n;
    if (isItem(items[idx]) && !items[idx].disabled) return idx;
  }
  return -1;
}

function lastEnabled(items) {
  for (let i = (items?.length || 0) - 1; i >= 0; i--) {
    if (isItem(items[i]) && !items[i].disabled) return i;
  }
  return -1;
}

export default function FinderMenu({ menu, onClose }) {
  const { items: raw, x, y, anchor, minY = 0, maxY = 0 } = menu || {};
  const items = useMemo(() => normalize(raw), [raw]);

  const rootRef = useRef(null);
  const panelRefs = useRef([]);
  const itemRefs = useRef({});
  const firstIdx = useMemo(() => seek(items, -1, 1), [items]);
  const [path, setPath] = useState([]);
  const [cursor, setCursor] = useState([firstIdx]);
  const [positions, setPositions] = useState([]);

  // 可见层：第 0 层根菜单，随后沿 path 逐层展开
  const levels = useMemo(() => {
    const out = [{ level: 0, items }];
    let cur = items;
    for (let l = 0; l < path.length; l++) {
      const it = cur?.[path[l]];
      if (!hasSub(it)) break;
      cur = normalize(it.items);
      out.push({ level: l + 1, items: cur });
    }
    return out;
  }, [items, path]);

  const focusLevel = path.length;

  // 定位：根菜单贴 anchor 底部（或 x/y），右/下溢出回收到视口；子菜单右/下溢出翻转。
  // 上边界 = minY（文件窗口的工具栏底部）：上翻也不允许盖住工具栏，
  // 装不下就锁高度（max-height）+ 面板内滚动，绝不往工具栏里钻。
  useLayoutEffect(() => {
    const panels = panelRefs.current.slice(0, levels.length);
    if (panels.length !== levels.length || panels.some((el) => !el)) return;
    const vw = window.innerWidth, vh = window.innerHeight;
    const topLimit = Math.max(EDGE, Math.round(minY || 0));
    // 菜单挂在窗口内部（.finder-clip 溢出裁切），下边界取「视口底」与「窗口底」的更小值
    const bottomLimit = Math.max(topLimit + 120, Math.min(vh - EDGE, maxY ? Math.round(maxY) : vh - EDGE));
    const availH = Math.max(120, bottomLimit - topLimit);
    const next = [];
    for (let l = 0; l < levels.length; l++) {
      const el = panels[l];
      const w = el.offsetWidth;
      // 自然高度用 scrollHeight：已经锁了 max-height 时 offsetHeight 是被截断后的值，
      // 用它判断会把 max-height 又收回，来回抽。
      const natH = el.scrollHeight;
      const h = Math.min(natH, availH);
      const maxH = natH > availH ? availH : null;
      if (l === 0) {
        let left, top;
        if (anchor) {
          const r = anchor.getBoundingClientRect();
          left = r.left; top = r.bottom + 6;
          if (top + h > bottomLimit) top = r.top - h - 6;
        } else {
          left = x; top = y;
          if (top + h > bottomLimit) top = y - h;
        }
        next.push({
          left: Math.max(EDGE, Math.min(left, vw - w - EDGE)),
          top: Math.max(topLimit, Math.min(top, bottomLimit - h)),
          maxH,
        });
        continue;
      }
      const parent = itemRefs.current[`${l - 1}:${path[l - 1]}`];
      const pr = parent?.getBoundingClientRect();
      if (!pr) { next.push({ left: EDGE, top: topLimit, maxH }); continue; }
      let left = pr.right - 2;
      if (left + w > vw - EDGE) left = pr.left - w + 2;
      left = Math.max(EDGE, Math.min(left, vw - w - EDGE));
      let top = pr.top - 4;
      if (top + h > bottomLimit) top = bottomLimit - h;
      top = Math.max(topLimit, Math.min(top, bottomLimit - h));
      next.push({ left, top, maxH });
    }
    setPositions(next);
  }, [levels, path, x, y, anchor, minY, maxY]);

  const setCursorAt = useCallback((level, idx) => {
    setCursor((prev) => {
      const out = prev.slice(0, level + 1);
      while (out.length <= level) out.push(-1);
      out[level] = idx;
      return out;
    });
  }, []);

  const openSub = useCallback((level, idx, focusFirst = false) => {
    const sub = levels[level]?.items?.[idx]?.items;
    if (!Array.isArray(sub) || sub.length === 0) return; // 仅 submenu 标记（禁用态）：不算展开
    const nextPath = [...path.slice(0, level), idx];
    setPath(nextPath);
    setCursor((prev) => {
      const out = prev.slice(0, level + 1);
      while (out.length <= level) out.push(-1);
      out[level] = idx;
      const norm = normalize(sub);
      out[level + 1] = focusFirst ? seek(norm, -1, 1) : -1;
      return out;
    });
  }, [levels, path]);

  const closeDeepest = useCallback(() => {
    setPath((p) => p.slice(0, -1));
    setCursor((c) => c.slice(0, Math.max(1, c.length - 1)));
  }, []);

  const pick = useCallback((item) => {
    if (!item || item.type === 'sep' || item.type === 'head' || item.disabled) return;
    if (hasSub(item)) return;
    onClose();
    item.action?.();
  }, [onClose]);

  const hoverItem = useCallback((level, idx) => {
    const item = levels[level]?.items?.[idx];
    if (!isItem(item)) return;
    setCursor((prev) => {
      const out = prev.slice(0, level + 1);
      while (out.length <= level) out.push(-1);
      out[level] = idx;
      return out;
    });
    if (path.length > level) setPath(path.slice(0, level));
    if (item.disabled) return;
    if (hasSub(item)) openSub(level, idx);
  }, [levels, path, openSub]);

  // 键盘
  useEffect(() => {
    if (!menu) return;
    const onKey = (e) => {
      const level = path.length;
      const list = levels[level]?.items || [];
      const idx = cursor[level];
      const stop = () => { e.preventDefault(); e.stopPropagation(); };
      if (e.key === 'Escape') { stop(); if (level > 0) closeDeepest(); else onClose(); return; }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        stop();
        const next = seek(list, idx ?? -1, e.key === 'ArrowDown' ? 1 : -1);
        if (next >= 0) setCursorAt(level, next);
        return;
      }
      if (e.key === 'ArrowRight') { stop(); const it = list[idx]; if (hasSub(it) && !it.disabled) openSub(level, idx, true); return; }
      if (e.key === 'ArrowLeft') { stop(); if (level > 0) closeDeepest(); return; }
      if (e.key === 'Enter') { stop(); const it = list[idx]; if (!it) return; if (hasSub(it)) openSub(level, idx, true); else pick(it); return; }
      if (e.key === 'Home') { stop(); const t = seek(list, -1, 1); if (t >= 0) setCursorAt(level, t); return; }
      if (e.key === 'End') { stop(); const t = lastEnabled(list); if (t >= 0) setCursorAt(level, t); return; }
      if (e.key === 'Tab') { stop(); onClose(); return; }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [menu, path, cursor, levels, closeDeepest, openSub, pick, onClose, setCursorAt]);

  // 点击外部关闭（capture，先于按钮 onClick）
  useEffect(() => {
    if (!menu) return;
    const onDown = (e) => {
      if (!rootRef.current?.contains(e.target)) onClose();
    };
    document.addEventListener('mousedown', onDown, true);
    return () => document.removeEventListener('mousedown', onDown, true);
  }, [menu, onClose]);

  // 面板内鼠标移动：高亮跟手
  const onPanelMove = useCallback((level) => (e) => {
    const btn = e.target.closest?.('[data-fm-index]');
    const idx = btn ? Number(btn.dataset.fmIndex) : -1;
    const item = idx >= 0 ? levels[level]?.items?.[idx] : null;
    if (!isItem(item) || item.disabled) {
      if (cursor[level] !== -1) setCursorAt(level, -1);
      return;
    }
    if (cursor[level] === idx && (path.length <= level || path[level] === idx)) return;
    hoverItem(level, idx);
  }, [levels, cursor, path, hoverItem, setCursorAt]);

  if (!menu) return null;

  return (
    <div className="fm-menu-root" ref={rootRef}>
      {levels.map(({ level, items: list }) => {
        const pos = positions[level];
        return (
          <div
            key={level}
            ref={(el) => { panelRefs.current[level] = el; }}
            className="fm-menu"
            data-fm-level={level}
            role="menu"
            aria-label={level === 0 ? '菜单' : '子菜单'}
            style={pos
              ? { left: pos.left, top: pos.top, ...(pos.maxH ? { maxHeight: pos.maxH } : null) }
              : { left: -9999, top: 0, visibility: 'hidden' }}
            onContextMenu={(e) => e.preventDefault()}
            onMouseMove={onPanelMove(level)}
          >
            {list.map((item, i) => {
              if (item.type === 'sep') return <div key={i} className="fm-mi-sep" role="separator" />;
              if (item.type === 'head') return <div key={i} className="fm-mi-head">{item.label}</div>;
              const active = cursor[level] === i;
              return (
                <button
                  key={i}
                  ref={(el) => {
                    if (el) itemRefs.current[`${level}:${i}`] = el;
                    else delete itemRefs.current[`${level}:${i}`];
                  }}
                  type="button"
                  role="menuitem"
                  aria-haspopup={hasSub(item) ? 'menu' : undefined}
                  aria-expanded={hasSub(item) ? path[level] === i : undefined}
                  aria-disabled={item.disabled ? 'true' : undefined}
                  disabled={item.disabled}
                  className={['fm-mi', item.danger ? 'danger' : '', active ? 'active' : ''].filter(Boolean).join(' ')}
                  data-fm-index={i}
                  data-label={item.label}
                  data-checked={item.checked == null ? undefined : (item.checked === true ? 'true' : 'false')}
                  autoFocus={level === 0 && i === firstIdx}
                  onClick={() => { if (item.disabled) return; if (hasSub(item)) openSub(level, i); else pick(item); }}
                >
                  <span className="fm-mi-ic" aria-hidden="true">
                    {/* 勾选态是「单选/开关」语义：只有 checked === true 才画对勾。
                        之前用 `checked != null`，false 也会画勾 —— 导致图标与列表两个视图
                        同时打勾、显示隐藏文件在关闭时也打勾（改用真实值判断）。 */}
                    {item.checked === true ? <IconCheck size={16} /> : (item.icon || null)}
                  </span>
                  <span className="fm-mi-label">{item.label}</span>
                  {item.hint && <span className="fm-mi-kbd">{item.hint}</span>}
                  {hasSub(item) && <span className="fm-mi-sub" aria-hidden="true"><IconChevDown size={12} /></span>}
                </button>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}
