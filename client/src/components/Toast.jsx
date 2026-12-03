import React from 'react';

/* ============================================================================
   Toast / 通知条 · 全站唯一实现（R3B / SHELL-25）
   ----------------------------------------------------------------------------
   通知（notify()）只有一种外观：菜单层表面 + r12 + 1px 描边 + 菜单阴影，
   标题 13·600（按类型着色）、正文 12、动作 12·600（--ui-accent-text）。
   原来这些值散在 overlays.css 的 .notification 里，任务栏侧的 Finder 版
   toast 是死代码；现在视觉收在组件 + tokens，宿主只负责堆栈位置。

   用法：
     <Toast n={notification} onClick={() => activateNotification(n.id)} />
   prop: n 通知对象 { type, title, body, actionLabel } / onClick 点击整条
   类型：success | error | warn | info（决定标题颜色，正文永远 --ui-text-2）
   ========================================================================== */

export default function Toast({ n, onClick }) {
  if (!n) return null;
  return (
    <div
      className={`notification n-${n.type}${n.onClick ? ' n-actionable' : ''}`}
      onClick={onClick}
      role="status"
      aria-live="polite"
    >
      <div className="n-title">{n.title}</div>
      {n.body ? <div className="n-body">{n.body}</div> : null}
      {n.actionLabel ? <div className="n-action">{n.actionLabel} ›</div> : null}
    </div>
  );
}
