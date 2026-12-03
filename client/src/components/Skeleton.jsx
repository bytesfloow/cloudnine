import React from 'react';

/* ============================================================================
   骨架 · 全站唯一实现（R3B / APPS-18）
   ----------------------------------------------------------------------------
   只有一种“会呼吸的条”，结构（行数 / 宽度分布）由调用方按真实布局给，
   尺寸与动画都走 tokens.css（--ui-skeleton-h / -gap / -dur）：
     <Skeleton w="58%" />                  单条（h 默认 --ui-skeleton-h）
     <SkeletonText lines={10} widths={[...]} />  一组等距行（正文占位）
     <SkeletonDot size={11} />             行号槽那种窄条
   动画只改不透明度（不扫光、不改方向），prefers-reduced-motion 下静止。
   骨架不伪造内容：只画结构块，不画图标/按钮/文字。
   ========================================================================== */

export function Skeleton({ w = '100%', h = 'var(--ui-skeleton-h)', r = 'var(--ui-r-ctl)', className = '', style }) {
  return (
    <span
      className={`ui-sk${className ? ` ${className}` : ''}`}
      aria-hidden="true"
      style={{ width: w, height: h, borderRadius: r, ...style }}
    />
  );
}

export function SkeletonDot({ size = 11, h = 6, className = '', ...rest }) {
  return <Skeleton w={size} h={h} className={className} {...rest} />;
}

export default function SkeletonText({ lines = 3, widths = null, gap = 'var(--ui-skeleton-gap)', className = '', ...rest }) {
  const pick = (i) => (widths && widths.length ? widths[i % widths.length] : '100%');
  return (
    <span className={`ui-sk-lines${className ? ` ${className}` : ''}`} style={{ gap }} aria-hidden="true">
      {Array.from({ length: lines }, (_, i) => <Skeleton key={i} w={pick(i)} {...rest} />)}
    </span>
  );
}
