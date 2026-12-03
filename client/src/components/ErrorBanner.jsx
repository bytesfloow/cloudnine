import React from 'react';

/* ============================================================================
   错误态 · 全站唯一实现（R3B / APPS-18 + SHELL-25）
   ----------------------------------------------------------------------------
   原来有至少五套：Finder 路径错误（r6 + 左 3px 红）、窗口渲染错误（居中 emoji +
   mono pre）、整页错误（白卡）、编辑器读取错误（一行 ⚠️ 文字）、插件加载错误
   （52 圆底 + 蓝按钮）。这里统一成一个组件、三种排版：
     inline  内联条：菜单层表面 + r12 + 左 3px 严重色（路径错误 / 表单错误 / 局部提示）
     block   窗口内整块：插画槽 52 + 标题 16·600 + 说明 13 + 细节 + 动作
     page    整页兜底：同 block，外面套一层菜单层卡片（App 根边界）
   颜色只走语义令牌（--ui-danger* / --ui-warn* / --ui-text*），不写死色值。

   用法：
     <ErrorBanner
       title="该窗口渲染出错"                     // 标题；inline 档可省略
       message="读取失败"                         // 说明（正文）
       detail={error.message}                     // 技术细节（mono，可滚动；可选）
       actions={<button className="btn">重试</button>}  // 动作区（可选）
       severity="error"                           // error | warn | info
       variant="block"                            // inline | block | page
       icon={<IconPlugin size={34} />}            // block/page 的插画槽（默认 ⚠️ 线型图标）
     />
   行为：纯展示；重试/关闭等动作由调用方放进 actions，组件不隐式重试。
   ========================================================================== */

function WarnGlyph({ size = 34 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 4.2 2.6 20.4h18.8L12 4.2Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M12 9.6v4.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <circle cx="12" cy="17.2" r=".95" fill="currentColor" />
    </svg>
  );
}

export default function ErrorBanner({
  title = '',
  message = null,
  detail = null,
  actions = null,
  severity = 'error',
  variant = 'inline',
  icon = null,
  className = '',
  role = 'alert',
}) {
  const cls = ['ui-err', `ui-err-${variant}`, `ui-err-sev-${severity}`, className].filter(Boolean).join(' ');

  if (variant === 'inline') {
    return (
      <div className={cls} role={role}>
        <div className="ui-err-inline-body">
          {title ? <b className="ui-err-inline-title">{title}</b> : null}
          {message ? <span className="ui-err-inline-msg">{message}</span> : null}
          {detail ? <span className="ui-err-inline-detail mono">{detail}</span> : null}
        </div>
        {actions ? <div className="ui-err-inline-actions">{actions}</div> : null}
      </div>
    );
  }

  const body = (
    <>
      <span className="ui-err-pict" aria-hidden="true">{icon || <WarnGlyph />}</span>
      {title ? <h2 className="ui-err-title">{title}</h2> : null}
      {message ? <p className="ui-err-msg">{message}</p> : null}
      {detail ? <pre className="ui-err-detail mono">{detail}</pre> : null}
      {actions ? <div className="actions ui-err-actions">{actions}</div> : null}
    </>
  );

  if (variant === 'page') {
    return (
      <div className={cls} role={role}>
        <div className="ui-err-box">{body}</div>
      </div>
    );
  }
  return <div className={cls} role={role}>{body}</div>;
}
