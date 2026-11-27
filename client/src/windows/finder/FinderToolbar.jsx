import React from 'react';
import {
  IconBack, IconFwd, IconPlus, IconUpload, IconDownload, IconCut, IconCopy, IconPaste,
  IconRename, IconDelete, IconViewGrid, IconViewList, IconMore, IconSearch, IconClose,
  IconRefresh, FolderIcon, TxtIcon,
} from './FinderIcons.jsx';

// 文件资源管理器 · 工具栏（阶段 A 新设计，单行；阶段 B 下拉改走 Finder 专用菜单）
//
//   后退 前进 │ 面包屑 │ 新建⌄ 上传 │ 下载 │ 剪切 复制 粘贴 重命名 删除 │ 查看⌄ ··· │ 搜索
//
// 下拉统一走 FinderMenu（阶段 B 新组件，不再用全局 ContextMenu），
// 通过父组件传入的 openMenu(items, { anchor }) 打开。

const mi = (label, action, extra = {}) => ({ label, action, ...extra });

function Btn({ cmd, label, icon, onClick, disabled, title, primary, isIcon, cls = '', labelCls = '', style }) {
  const c = ['tb-btn'];
  if (primary) c[0] = 'tb-new';
  if (isIcon) c.push('is-icon');
  if (cls) c.push(cls);
  return (
    <button
      type="button"
      className={c.join(' ')}
      data-cmd={cmd}
      disabled={disabled}
      title={title || label}
      aria-label={label || title}
      onClick={onClick}
      style={style}
    >
      {icon ? <span className="tb-ico" aria-hidden="true">{icon}</span> : null}
      {label ? <span className={`tb-label${labelCls ? ` ${labelCls}` : ''}`}>{label}</span> : null}
    </button>
  );
}

export default function FinderToolbar({
  hIdx, history, back, fwd,
  crumbs, onCrumb, pathText,
  pathEditing, pathError, onStartPathEdit, onCommitPathEdit, onCancelPathEdit,
  act, isTrash, onDeleteForever,
  selCount, clipboard, view, showHidden, sortItems,
  query, setQuery, runSearch, searchMode,
  upStats = { activeCount: 0, totalProgress: 0 },
  openMenu,
}) {
  const hasSel = selCount > 0;
  const cb = clipboard;

  const viewItems = () => [
    mi('图标', () => act('viewIcon'), { checked: view === 'icon', icon: <IconViewGrid /> }),
    mi('列表', () => act('viewList'), { checked: view === 'list', icon: <IconViewList /> }),
    '-',
    mi('排序方式', () => {}, { items: sortItems() }),
    '-',
    mi('显示隐藏文件', () => act('toggleHidden'), { checked: !!showHidden }),
    mi('刷新', () => act('refresh'), { hint: 'F5', icon: <IconRefresh /> }),
  ];

  const newItems = () => [
    mi('文件夹', () => act('newFolder'), { icon: <FolderIcon size={16} /> }),
    mi('文本文档', () => act('newFile'), { icon: <TxtIcon size={16} /> }),
  ];

  const moreItems = () => [
    mi('全选', () => act('selectAll'), { hint: 'Ctrl+A' }),
    mi('取消选择', () => act('clearSel'), { disabled: !hasSel }),
    '-',
    mi('粘贴为副本', () => act('pasteCopy'), { disabled: !cb || cb.mode !== 'copy', icon: <IconPaste /> }),
    mi('清空剪贴板', () => act('clearClipboard'), { disabled: !cb }),
    '-',
    mi('上传文件', () => act('uploadFile'), { disabled: isTrash, icon: <IconUpload /> }),
    mi('上传文件夹', () => act('uploadFolder'), { disabled: isTrash, icon: <IconUpload /> }),
    mi('前往文件夹', onStartPathEdit, { hint: 'Ctrl+L' }),
    mi('刷新', () => act('refresh'), { hint: 'F5', icon: <IconRefresh /> }),
  ];

  const trashMoreItems = () => [
    mi('全选', () => act('selectAll'), { hint: 'Ctrl+A' }),
    mi('取消选择', () => act('clearSel'), { disabled: !hasSel }),
    '-',
    mi('前往文件夹', onStartPathEdit, { hint: 'Ctrl+L' }),
    mi('刷新', () => act('refresh'), { hint: 'F5', icon: <IconRefresh /> }),
  ];

  const breadcrumb = (
    <div className={`crumbs-wrap${pathEditing ? ' editing' : ''}`} aria-label="路径">
      {pathEditing ? (
        <input
          className="addr-input"
          autoFocus
          defaultValue={pathText}
          aria-label="路径"
          spellCheck={false}
          onFocus={(e) => e.target.select()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); onCommitPathEdit(e.target.value); }
            else if (e.key === 'Escape') { e.preventDefault(); onCancelPathEdit(); }
          }}
          onBlur={() => onCancelPathEdit()}
        />
      ) : (
        <div
          className="crumbs-box"
          title="单击路径可跳转，单击空白或按 Ctrl+L 可编辑"
          onClick={(e) => {
            if (e.target.closest('.crumb')) return;
            onStartPathEdit();
          }}
        >
          <ol className="crumbs">
            {crumbs.map((c, i) => (
              <li key={i}>
                {c.dir == null ? (
                  <span className="crumb">{c.label}</span>
                ) : (
                  <button type="button" className="crumb" data-dir={c.dir} onClick={(e) => { e.stopPropagation(); onCrumb(c.dir); }}>{c.label}</button>
                )}
                {i < crumbs.length - 1 && <span className="crumb-sep" aria-hidden="true">/</span>}
              </li>
            ))}
          </ol>
        </div>
      )}
      {pathError && <div className="finder-path-err" role="alert">{pathError}</div>}
    </div>
  );

  const search = (
    <div className="finder-search">
      <span className="search-ico" aria-hidden="true"><IconSearch size={13} /></span>
      <input
        value={query}
        placeholder={isTrash ? '过滤回收站' : '搜索'}
        aria-label="搜索"
        onChange={(e) => { if (!searchMode) setQuery(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') runSearch(e.target.value);
          if (e.key === 'Escape') runSearch('');
        }}
      />
      {query && (
        <button type="button" className="search-clear" title="清空" onMouseDown={(e) => { e.preventDefault(); runSearch(''); }}>
          <IconClose size={12} />
        </button>
      )}
    </div>
  );

  if (isTrash) {
    return (
      <div className="finder-toolbar" role="toolbar" aria-label="工具栏">
        <Btn cmd="后退" title="后退（Alt+←）" isIcon icon={<IconBack />} disabled={hIdx === 0} onClick={back} />
        <Btn cmd="前进" title="前进（Alt+→）" isIcon icon={<IconFwd />} disabled={hIdx >= history.length - 1} onClick={fwd} />
        {breadcrumb}
        <span className="tb-sep" aria-hidden="true" />
        <Btn cmd="还原" label="还原" title="放回原处" primary disabled={!hasSel} icon={<IconRefresh />} onClick={() => act('restore')} />
        <Btn cmd="彻底删除" label="彻底删除" title="彻底删除选中的项目" disabled={!hasSel} icon={<IconDelete />} onClick={onDeleteForever} />
        <Btn cmd="清空回收站" label="清空回收站" title="清空回收站" icon={<IconDelete />} onClick={() => act('emptyTrash')} />
        <span className="tb-sep" aria-hidden="true" />
        <Btn cmd="查看" label="查看" title="查看（图标 / 列表 / 排序 / 显示隐藏文件 / 刷新）" labelCls="tb-lab-opt"
          icon={view === 'list' ? <IconViewList /> : <IconViewGrid />}
          onClick={(e) => openMenu(viewItems(), { anchor: e.currentTarget })} />
        <Btn cmd="更多" title="更多操作" isIcon icon={<IconMore />} onClick={(e) => openMenu(trashMoreItems(), { anchor: e.currentTarget })} />
        {search}
      </div>
    );
  }

  return (
    <div className="finder-toolbar" role="toolbar" aria-label="工具栏">
      <Btn cmd="后退" title="后退（Alt+←）" isIcon icon={<IconBack />} disabled={hIdx === 0} onClick={back} />
      <Btn cmd="前进" title="前进（Alt+→）" isIcon icon={<IconFwd />} disabled={hIdx >= history.length - 1} onClick={fwd} />
      {breadcrumb}
      <span className="tb-sep" aria-hidden="true" />
      <Btn cmd="新建" label="新建" title="新建（文件夹 / 文本文档）" primary icon={<IconPlus />}
        disabled={isTrash}
        onClick={(e) => openMenu(newItems(), { anchor: e.currentTarget })} />
      <Btn cmd="上传" label="上传" title="上传文件" labelCls="tb-lab-opt" icon={<IconUpload />}
        cls={upStats.activeCount > 0 ? 'is-uploading' : ''}
        style={upStats.activeCount > 0 ? { '--up': `${upStats.totalProgress}%` } : undefined}
        disabled={isTrash} onClick={() => act('uploadFile')} />
      <span className="tb-sep" aria-hidden="true" />
      <Btn cmd="下载" title="下载（打包，需选 2 项以上）" isIcon icon={<IconDownload />} disabled={selCount < 2} onClick={() => act('download')} />
      <span className="tb-sep" aria-hidden="true" />
      <Btn cmd="剪切" title="剪切（Ctrl+X）" isIcon icon={<IconCut />} disabled={!hasSel} onClick={() => act('cut')} />
      <Btn cmd="复制" title="复制（Ctrl+C）" isIcon icon={<IconCopy />} disabled={!hasSel} onClick={() => act('copy')} />
      <Btn cmd="粘贴" title="粘贴（Ctrl+V）" isIcon icon={<IconPaste />} disabled={!cb} onClick={() => act('paste')} />
      <Btn cmd="重命名" title="重命名（F2）" isIcon icon={<IconRename />} disabled={selCount !== 1} onClick={() => act('rename')} />
      <Btn cmd="删除" title="删除（Delete）" isIcon icon={<IconDelete />} disabled={!hasSel} onClick={() => act('trash')} />
      <span className="tb-sep" aria-hidden="true" />
      <Btn cmd="查看" label="查看" title="查看（图标 / 列表 / 排序 / 显示隐藏文件 / 刷新）" labelCls="tb-lab-opt"
        icon={view === 'list' ? <IconViewList /> : <IconViewGrid />}
        onClick={(e) => openMenu(viewItems(), { anchor: e.currentTarget })} />
      <Btn cmd="更多" title="更多操作" isIcon icon={<IconMore />} onClick={(e) => openMenu(moreItems(), { anchor: e.currentTarget })} />
      {search}
    </div>
  );
}
