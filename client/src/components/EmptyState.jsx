import React from 'react';

/* ============================================================================
   空状态 · 全站唯一实现（R3B / APPS-18 + SHELL-25）
   ----------------------------------------------------------------------------
   造型基准 = Finder 空目录（原型 .empty）：插画槽 64 / 标题 16·600 / 说明 13 /
   动作 32·r6·14。原来三套（Finder 16+32、传输 13+26 虚线卡、设置 13+52 圆底）
   收敛成同一份结构与尺寸，只保留三档：
     lg 整块内容区（Finder 空目录 / 搜索无结果 / 回收站空 / 编辑器空 / 窗口空）
     sm 内嵌面板（传输空态 / 设置无插件 / 侧栏空）
     xs 弹层一行（通知中心「暂无通知」/ 开始菜单无最近）
   尺寸、字号、插画槽、间距全部来自 tokens.css（--ui-empty-*），组件里不写字面量。

   用法：
     <EmptyState
       icon={<IconFolderOutline size={64} />}   // 插画槽，建议尺寸 = 档位（lg 64 / sm 52 / xs 16）
       title="这个文件夹是空的"                  // 标题（h2）
       desc="把文件上传到这里…"                  // 说明（p，lg/sm 限宽 --ui-empty-desc-max）
       actions={<><button className="btn btn-primary">新建文件夹</button>…</>}  // 动作区
       size="lg"                                // lg | sm | xs
       variant="plain"                          // plain | panel（虚线卡；整块可点时配 as="button"）
       as="div"                                 // div | button
       iconClassName=""                         // 插画槽追加类（兼容既有测试选择器）
       className=""                             // 宿主类（如 finder-empty / plug-empty）
     />
   行为：纯展示，不接管点击；as="button" 时才把整块变成按钮（onClick 由调用方传）。
   ========================================================================== */

const TAG = { div: 'div', button: 'button' };

export default function EmptyState({
  icon = null,
  title = '',
  desc = null,
  actions = null,
  size = 'lg',
  variant = 'plain',
  as = 'div',
  iconClassName = '',
  className = '',
  children,
  ...rest
}) {
  const El = TAG[as] || 'div';
  // <button> 里只能放行内内容：标题/说明在 button 档降为 span（同一套 class，视觉不变）
  const TitleTag = as === 'button' ? 'span' : 'h2';
  const DescTag = as === 'button' ? 'span' : 'p';
  const ActionsTag = as === 'button' ? 'span' : 'div';
  const cls = [
    'ui-empty',
    `ui-empty-${size}`,
    variant === 'panel' ? 'ui-empty-panel' : '',
    className,
  ].filter(Boolean).join(' ');
  return (
    <El className={cls} type={as === 'button' ? 'button' : undefined} {...rest}>
      {icon ? (
        <span className={`ui-empty-pict${iconClassName ? ` ${iconClassName}` : ''}`} aria-hidden="true">{icon}</span>
      ) : null}
      {title ? <TitleTag className="ui-empty-title">{title}</TitleTag> : null}
      {desc ? <DescTag className="ui-empty-desc">{desc}</DescTag> : null}
      {children}
      {actions ? <ActionsTag className="actions ui-empty-actions">{actions}</ActionsTag> : null}
    </El>
  );
}
