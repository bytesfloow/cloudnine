import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  IconBack, IconFwd, IconPlus, IconUpload, IconDownload, IconCut, IconCopy, IconPaste,
  IconRename, IconEdit, IconDelete, IconViewGrid, IconViewList, IconMore, IconSearch, IconClose,
  IconRefresh, IconChevDown, IconShare, IconNewFolder, IconNewFile, IconNewMd, IconNewJson,
  IconSort, IconEye, IconEyeOff, IconSelectAll, IconSelectNone, IconClipboardClear,
  IconFolderOutline, IconRestoreItem, IconTrashX,
} from './FinderIcons.jsx';
import Tooltip from '../../components/Tooltip.jsx';
import ErrorBanner from '../../components/ErrorBanner.jsx';

// 文件资源管理器 · 工具栏（阶段 A 单行设计；阶段 B 补齐三段降级 + 面包屑折叠）
//
//   后退 前进 │ 面包屑(折叠…) │ 新建⌄ 上传 │ 下载 │ 剪切 复制 粘贴 重命名 删除 │ 查看⌄ ··· │ 搜索
//
// 窄窗三段降级（容器 ≤980 由 CSS 管前两段，JS 管第三段）：
//   ① ≥980：上传 / 查看 带文字标签，搜索框常显
//   ② ≤980：标签收成纯图标，搜索 160px
//   ③ ≤640：搜索收成图标（点开占位面包屑），放不下的按钮按优先级收进「更多」
// 「更多」永远列全量动作（上传 / 剪贴板 / 重命名 / 下载 / 排序 / 视图 / 刷新 …），
// 收纳只影响一级入口，能力一个不少。
//
// 面包屑折叠：深路径放不下时折叠成 首段 + 「…」 + 末两段，
// 点「…」弹出被折叠的段（FinderMenu），点段跳转。

const mi = (label, action, extra = {}) => ({ label, action, ...extra });

// 第三段降级的收纳优先级（查看先让位，剪切/上传最后）。
// 新建 / 删除 / 更多 / 后退 / 前进 永不收纳：主操作、危险操作与「收进来的东西去哪看」。
const DROP_ORDER = ['查看', '分享', '重命名', '下载', '粘贴', '复制', '剪切', '上传'];

// 图标按钮的工具提示：共用件 Tooltip（延迟 / 材质 / 箭头全站一套）。
// 只包 isIcon（纯图标、无文字标签）的按钮：带文字的按钮本身已经说清楚做什么。
// 不新增包裹元素（克隆按钮、直接挂事件），工具栏的溢出测量不受影响。
function Btn({ cmd, label, icon, onClick, disabled, title, primary, isIcon, chev, cls = '', labelCls = '', style }) {
  const c = ['tb-btn'];
  if (primary) c[0] = 'tb-new';
  if (isIcon) c.push('is-icon');
  if (cls) c.push(cls);
  const btn = (
    <button
      type="button"
      className={c.join(' ')}
      data-cmd={cmd}
      disabled={disabled}
      title={title || label}
      aria-label={label || title}
      aria-haspopup={chev ? 'menu' : undefined}
      onClick={onClick}
      style={style}
    >
      {icon ? <span className="tb-ico" aria-hidden="true">{icon}</span> : null}
      {label ? <span className={`tb-label${labelCls ? ` ${labelCls}` : ''}`}>{label}</span> : null}
      {chev ? <span className="tb-chev" aria-hidden="true"><IconChevDown size={12} /></span> : null}
    </button>
  );
  return isIcon ? <Tooltip label={title || label} placement="bottom">{btn}</Tooltip> : btn;
}

export default function FinderToolbar({
  hIdx, history, back, fwd,
  crumbs, onCrumb, pathText,
  pathEditing, pathError, onStartPathEdit, onCommitPathEdit, onCancelPathEdit,
  act, isTrash, onDeleteForever,
  selCount, clipboard, view, showHidden, sortItems,
  query, setQuery, runSearch, searchMode,
  upStats = { activeCount: 0, totalProgress: 0 },
  openMenu, itemActions = [], onShare = () => {}, shareDisabled = true, shareTitle = '',
}) {
  const hasSel = selCount > 0;
  const cb = clipboard;

  // ---------- 第三段降级：JS 收纳 ----------
  const barRef = useRef(null);
  const searchRef = useRef(null);
  const [dropped, setDropped] = useState(() => new Set());
  const [searchOpen, setSearchOpen] = useState(false);
  const [barW, setBarW] = useState(0);
  const sigRef = useRef('');
  const liveDropped = useRef(dropped);
  liveDropped.current = dropped;

  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    setBarW(el.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setBarW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // 每次渲染后量一次真实溢出，仍溢出就收一枚进「更多」。
  // 布局签名（宽度 + 搜索展开）一变就把收纳全放回，再由循环重新收——
  // 窗口变宽 / 搜索收起后按钮要能回位，不能只增不减。
  useLayoutEffect(() => {
    const el = barRef.current;
    if (!el) return;
    const sig = `${barW}:${searchOpen ? 1 : 0}`;
    if (sig !== sigRef.current) {
      sigRef.current = sig;
      if (liveDropped.current.size) { setDropped(new Set()); return; }
    }
    if (el.scrollWidth - el.clientWidth <= 1) return;
    const next = DROP_ORDER.find((k) => !liveDropped.current.has(k));
    if (!next) return;
    setDropped(new Set([...liveDropped.current, next]));
  });

  const openSearch = () => {
    setSearchOpen(true);
    setTimeout(() => searchRef.current?.querySelector('input')?.focus(), 0);
  };

  // ---------- 面包屑折叠 ----------
  const olRef = useRef(null);
  const n = crumbs.length;
  // foldFrom：crumbs[foldFrom, n-2) 藏进「…」；≥ n-1 表示不折叠
  const [foldFrom, setFoldFrom] = useState(n - 1);
  useEffect(() => { setFoldFrom(crumbs.length - 1); }, [pathText, crumbs.length]);
  useEffect(() => {
    const onR = () => setFoldFrom(999);
    window.addEventListener('resize', onR);
    return () => window.removeEventListener('resize', onR);
  }, []);
  useLayoutEffect(() => {
    const ol = olRef.current;
    if (!ol || crumbs.length < 4) return;
    if (ol.scrollWidth - ol.clientWidth <= 1) return;
    setFoldFrom((f) => (f <= 1 ? f : Math.min(f - 1, crumbs.length - 3)));
  });
  const folded = foldFrom < n - 2;
  const hiddenCrumbs = folded ? crumbs.slice(Math.max(1, foldFrom), n - 2) : [];
  const shownCrumbs = folded ? [crumbs[0]] : crumbs;

  // 视图三件套：查看▾ 与两处「视图 ▸」共用同一份，避免同名项两套实现
  const viewChildren = () => [
    mi('图标', () => act('viewIcon'), { checked: view === 'icon', icon: <IconViewGrid /> }),
    mi('列表', () => act('viewList'), { checked: view === 'list', icon: <IconViewList /> }),
    '-',
    mi('显示隐藏文件', () => act('toggleHidden'), { icon: <IconEyeOff />, checked: !!showHidden }),
  ];

  const viewMenuItems = () => [
    ...viewChildren(),
    '-',
    mi('排序方式', () => {}, { icon: <IconSort />, items: sortItems() }),
    '-',
    mi('刷新', () => act('refresh'), { hint: 'F5', icon: <IconRefresh /> }),
  ];

  // 新建菜单（设计稿 ref04）：文件夹 / 文本文档 / Markdown 文档（+ JSON：项目 touch 任意
  // 扩展名都能建、编辑器也认 .json）。图标取文件类型映射，与列表/图标视图同一套。
  const newItems = () => [
    mi('文件夹', () => act('newFolder'), { icon: <IconNewFolder /> }),
    mi('文本文档', () => act('newFile'), { icon: <IconNewFile /> }),
    mi('Markdown 文档', () => act('newMd'), { icon: <IconNewMd /> }),
    mi('JSON 文档', () => act('newJson'), { icon: <IconNewJson /> }),
  ];

  // 「更多」永远列全量动作：窄窗收纳只是把一级入口搬进来，能力一个不少
  const moreItems = () => [
    mi('上传文件', () => act('uploadFile'), { disabled: isTrash, icon: <IconUpload /> }),
    mi('上传文件夹', () => act('uploadFolder'), { disabled: isTrash, icon: <IconUpload /> }),
    '-',
    mi('剪切', () => act('cut'), { disabled: !hasSel, hint: 'Ctrl+X', icon: <IconCut /> }),
    mi('复制', () => act('copy'), { disabled: !hasSel, hint: 'Ctrl+C', icon: <IconCopy /> }),
    mi('粘贴', () => act('paste'), { disabled: !cb, hint: 'Ctrl+V', icon: <IconPaste /> }),
    mi('重命名', () => act('rename'), { disabled: selCount !== 1, hint: 'F2', icon: <IconRename /> }),
    mi('下载', () => act('download'), { disabled: selCount < 2, icon: <IconDownload /> }),
    '-',
    // 条目级二级能力（预览 / 打开方式 ▸ / 压缩 / 解压 / 复制路径 / 属性）：
    // 右键菜单按设计稿裁到 7 项后，这些真实能力归到「更多」，一条不丢
    ...itemActions,
    ...(itemActions.length ? ['-'] : []),
    mi('排序方式', () => {}, { icon: <IconSort />, items: sortItems() }),
    mi('视图', () => {}, { icon: <IconEye />, items: viewChildren() }),
    mi('刷新', () => act('refresh'), { hint: 'F5', icon: <IconRefresh /> }),
    '-',
    mi('全选', () => act('selectAll'), { icon: <IconSelectAll />, hint: 'Ctrl+A' }),
    mi('取消选择', () => act('clearSel'), { icon: <IconSelectNone />, disabled: !hasSel }),
    '-',
    mi('粘贴为副本', () => act('pasteCopy'), { disabled: !cb || cb.mode !== 'copy', icon: <IconPaste /> }),
    mi('清空剪贴板', () => act('clearClipboard'), { icon: <IconClipboardClear />, disabled: !cb }),
    mi('前往文件夹', onStartPathEdit, { icon: <IconFolderOutline />, hint: 'Ctrl+L' }),
  ];

  const trashMoreItems = () => [
    mi('放回原处', () => act('restore'), { disabled: !hasSel, icon: <IconRestoreItem /> }),
    mi('彻底删除', onDeleteForever, { disabled: !hasSel, icon: <IconDelete /> }),
    mi('清空回收站', () => act('emptyTrash'), { icon: <IconTrashX /> }),
    '-',
    mi('视图', () => {}, { icon: <IconEye />, items: viewChildren() }),
    mi('排序方式', () => {}, { icon: <IconSort />, items: sortItems() }),
    mi('刷新', () => act('refresh'), { hint: 'F5', icon: <IconRefresh /> }),
    '-',
    mi('全选', () => act('selectAll'), { icon: <IconSelectAll />, hint: 'Ctrl+A' }),
    mi('取消选择', () => act('clearSel'), { icon: <IconSelectNone />, disabled: !hasSel }),
    mi('前往文件夹', onStartPathEdit, { icon: <IconFolderOutline />, hint: 'Ctrl+L' }),
  ];

  const foldMenuItems = () => hiddenCrumbs.map((c) => mi(c.label, () => onCrumb(c.dir)));

  const breadcrumb = (
    <div className={`crumbs-wrap${pathEditing ? ' editing' : ''}`} role="group" aria-label="路径">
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
          <ol className="crumbs" ref={olRef}>
            {shownCrumbs.map((c, i) => (
              <li key={i}>
                {c.dir == null ? (
                  <span className="crumb">{c.label}</span>
                ) : (
                  <button type="button" className="crumb" data-dir={c.dir} onClick={(e) => { e.stopPropagation(); onCrumb(c.dir); }}>{c.label}</button>
                )}
                {(i < shownCrumbs.length - 1 || folded) && <span className="crumb-sep" aria-hidden="true">/</span>}
              </li>
            ))}
            {folded && (
              <li>
                <button
                  type="button"
                  className="crumb crumb-more"
                  title="显示被折叠的路径段"
                  onClick={(e) => { e.stopPropagation(); openMenu(foldMenuItems(), { anchor: e.currentTarget }); }}
                >…</button>
                <span className="crumb-sep" aria-hidden="true">/</span>
              </li>
            )}
            {folded && crumbs.slice(n - 2).map((c, i) => (
              <li key={`t${i}`}>
                {c.dir == null ? (
                  <span className="crumb">{c.label}</span>
                ) : (
                  <button type="button" className="crumb" data-dir={c.dir} onClick={(e) => { e.stopPropagation(); onCrumb(c.dir); }}>{c.label}</button>
                )}
                {i < 1 && <span className="crumb-sep" aria-hidden="true">/</span>}
              </li>
            ))}
          </ol>
        </div>
      )}
      {!pathEditing && (
        <Tooltip label="编辑路径（Ctrl+L）" placement="bottom">
          <button
            type="button"
            className="crumb-edit"
            title="编辑路径（Ctrl+L）"
            aria-label="编辑路径"
            onClick={(e) => { e.stopPropagation(); onStartPathEdit(); }}
          ><IconEdit size={12} /></button>
        </Tooltip>
      )}
      {pathError && (
        <ErrorBanner
          className="finder-path-err"
          variant="inline"
          severity="error"
          message={pathError}
        />
      )}
    </div>
  );

  const search = (
    <div className="finder-search" ref={searchRef}>
      <span className="search-ico" aria-hidden="true"><IconSearch size={13} /></span>
      <input
        value={query}
        placeholder={isTrash ? '过滤回收站' : '搜索'}
        aria-label="搜索"
        onChange={(e) => { if (!searchMode) setQuery(e.target.value); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') runSearch(e.target.value);
          if (e.key === 'Escape') { runSearch(''); setSearchOpen(false); }
        }}
      />
      {query && (
        <button type="button" className="search-clear" title="清空" onMouseDown={(e) => { e.preventDefault(); runSearch(''); }}>
          <IconClose size={12} />
        </button>
      )}
    </div>
  );

  const searchToggle = (
    <Tooltip label="搜索（Ctrl+F）" placement="bottom">
      <button
        type="button"
        className="tb-btn is-icon search-toggle"
        data-cmd="搜索"
        title="搜索（Ctrl+F）"
        onClick={openSearch}
      ><span className="tb-ico" aria-hidden="true"><IconSearch /></span></button>
    </Tooltip>
  );

  const barCls = `finder-toolbar${searchOpen ? ' search-open' : ''}`;

  if (isTrash) {
    return (
      <div className={barCls} role="toolbar" aria-label="工具栏" ref={barRef}>
        <Btn cmd="后退" title="后退（Alt+←）" isIcon icon={<IconBack />} disabled={hIdx === 0} onClick={back} />
        <Btn cmd="前进" title="前进（Alt+→）" isIcon icon={<IconFwd />} disabled={hIdx >= history.length - 1} onClick={fwd} />
        {breadcrumb}
        <span className="tb-sep" aria-hidden="true" />
        <Btn cmd="还原" label="还原" title="放回原处" primary disabled={!hasSel} icon={<IconRestoreItem />} onClick={() => act('restore')} />
        <Btn cmd="彻底删除" label="彻底删除" title="彻底删除选中的项目" disabled={!hasSel} icon={<IconDelete />} onClick={onDeleteForever} />
        <Btn cmd="清空回收站" label="清空回收站" title="清空回收站" icon={<IconTrashX />} onClick={() => act('emptyTrash')} />
        <span className="tb-sep" aria-hidden="true" />
        <Btn cmd="查看" label="查看" title="查看（图标 / 列表 / 排序 / 显示隐藏文件 / 刷新）" labelCls="tb-lab-opt"
          chev
          icon={view === 'list' ? <IconViewList /> : <IconViewGrid />}
          onClick={(e) => openMenu(viewMenuItems(), { anchor: e.currentTarget })} />
        <Btn cmd="更多" title="更多操作" isIcon icon={<IconMore />} onClick={(e) => openMenu(trashMoreItems(), { anchor: e.currentTarget })} />
        {searchToggle}
        {search}
      </div>
    );
  }

  return (
    <div className={barCls} role="toolbar" aria-label="工具栏" ref={barRef}>
      <Btn cmd="后退" title="后退（Alt+←）" isIcon icon={<IconBack />} disabled={hIdx === 0} onClick={back} />
      <Btn cmd="前进" title="前进（Alt+→）" isIcon icon={<IconFwd />} disabled={hIdx >= history.length - 1} onClick={fwd} />
      {breadcrumb}
      <span className="tb-sep" aria-hidden="true" />
      <Btn cmd="新建" label="新建" title="新建（文件夹 / 文本文档）" primary icon={<IconPlus />} chev
        disabled={isTrash}
        onClick={(e) => openMenu(newItems(), { anchor: e.currentTarget })} />
      {!dropped.has('上传') ? (
        <Btn cmd="上传" label="上传" title="上传文件" labelCls="tb-lab-opt" icon={<IconUpload />}
          cls={upStats.activeCount > 0 ? 'is-uploading' : ''}
          style={upStats.activeCount > 0 ? { '--up': `${upStats.totalProgress}%` } : undefined}
          disabled={isTrash} onClick={() => act('uploadFile')} />
      ) : null}
      {/* 分组分隔线按「两侧都还有可见控件」渲染：窄窗把 分享/下载 整组收走时，
          不能留下两条并排的分隔线（560 宽实测会并成 2px 双线）。 */}
      {(!dropped.has('分享') || !dropped.has('下载')) ? <span className="tb-sep" aria-hidden="true" /> : null}
      {/* 设计稿的「分享」位：能力确实存在（单个文件的分享弹窗，shareItem），之前只是没接入工具栏。
          现在放真按钮，空档归零；多选 / 文件夹 / 软链接时禁用，title 里给出原因。 */}
      {!dropped.has('分享') ? (
        <Btn cmd="分享" title={shareDisabled ? (shareTitle || '分享（需选中单个文件）') : '分享…'} isIcon icon={<IconShare />}
          disabled={shareDisabled} onClick={onShare} />
      ) : null}
      {!dropped.has('下载') ? (
        <Btn cmd="下载" title="下载（打包，需选 2 项以上）" isIcon icon={<IconDownload />} disabled={selCount < 2} onClick={() => act('download')} />
      ) : null}
      <span className="tb-sep" aria-hidden="true" />
      {!dropped.has('剪切') ? <Btn cmd="剪切" title="剪切（Ctrl+X）" isIcon icon={<IconCut />} disabled={!hasSel} onClick={() => act('cut')} /> : null}
      {!dropped.has('复制') ? <Btn cmd="复制" title="复制（Ctrl+C）" isIcon icon={<IconCopy />} disabled={!hasSel} onClick={() => act('copy')} /> : null}
      {!dropped.has('粘贴') ? <Btn cmd="粘贴" title="粘贴（Ctrl+V）" isIcon icon={<IconPaste />} disabled={!cb} onClick={() => act('paste')} /> : null}
      {!dropped.has('重命名') ? <Btn cmd="重命名" title="重命名（F2）" isIcon icon={<IconRename />} disabled={selCount !== 1} onClick={() => act('rename')} /> : null}
      <Btn cmd="删除" title="删除（Delete）" isIcon icon={<IconDelete />} disabled={!hasSel} onClick={() => act('trash')} />
      {!dropped.has('查看') ? <span className="tb-sep" aria-hidden="true" /> : null}
      {!dropped.has('查看') ? (
        <Btn cmd="查看" label="查看" title="查看（图标 / 列表 / 排序 / 显示隐藏文件 / 刷新）" labelCls="tb-lab-opt"
          chev
          icon={view === 'list' ? <IconViewList /> : <IconViewGrid />}
          onClick={(e) => openMenu(viewMenuItems(), { anchor: e.currentTarget })} />
      ) : null}
      <Btn cmd="更多" title="更多操作" isIcon icon={<IconMore />} onClick={(e) => openMenu(moreItems(), { anchor: e.currentTarget })} />
      {searchToggle}
      {search}
    </div>
  );
}
