import React, { useState } from 'react';
import { joinPath } from '../../store.js';
import { FileTypeIcon, IconChevUp10, IconChevDown10 } from './FinderIcons.jsx';
import { fmSize, fmTypeName, fmDate } from './fmFormat.js';
import RenameInput from './RenameInput.jsx';

// 文件资源管理器 · 列表视图（阶段 B，严格按原型 .v-list / .colhead）
//   行高 40、r8、gap 1、padding 6/8/12；列 = minmax(200,1fr) 160 140 96（名称/修改日期/类型/大小）。
//   列头高 36、每列右 1px 分栏线、小字号、点击排序带 10px 箭头。
//   相邻多选合并成一块圆角（sel-top/sel-mid/sel-bot），块内不出现双描边。

function ColumnHead({ k, label, sort, setSort, cls }) {
  const active = sort.key === k;
  return (
    <button
      type="button"
      className={`col-btn c-${cls}`}
      data-sort={k}
      onClick={() => setSort((s) => ({ key: k, asc: s.key === k ? !s.asc : true }))}
      aria-label={`${label}${active ? `，当前${sort.asc ? '升序' : '降序'}` : ''}，单击排序`}
    >
      {label}
      {active && (sort.asc ? <IconChevUp10 /> : <IconChevDown10 />)}
    </button>
  );
}

// SHELL-17：列表视图同样只给「文件夹行」画落点高亮（与图标视图共用 .drop-target）
const isFileDrag = (dt) => !!dt && (dt.types.includes('Files') || dt.types.includes('application/x-cloudnine'));

export default function FinderListView({
  shown, sel, renaming, cwd, clickItem, openEntry, itemMenu,
  onItemDragStart, onDropToDir, submitRename, setRenaming, sort, setSort,
}) {
  const selSet = new Set(sel);
  const [dropName, setDropName] = useState(null);
  const items = shown.map((entry, idx) => {
    const isSel = selSet.has(entry.name);
    const prevSel = idx > 0 && selSet.has(shown[idx - 1].name);
    const nextSel = idx < shown.length - 1 && selSet.has(shown[idx + 1].name);
    const selCls = isSel
      ? `sel${!prevSel ? ' sel-top' : ''}${!nextSel ? ' sel-bot' : ''}${prevSel && nextSel ? ' sel-mid' : ''}`
      : '';
    return { entry, idx, isSel, cls: selCls };
  });

  return (
    <>
      <div className="colhead" role="group" aria-label="列标题，点击排序">
        <ColumnHead k="name" label="名称" sort={sort} setSort={setSort} cls="name" />
        <ColumnHead k="date" label="修改日期" sort={sort} setSort={setSort} cls="date" />
        <ColumnHead k="type" label="类型" sort={sort} setSort={setSort} cls="type" />
        <ColumnHead k="size" label="大小" sort={sort} setSort={setSort} cls="size" />
      </div>
      <div className="v-list" role="listbox" aria-multiselectable="true" aria-label="项目">
        {items.map(({ entry, idx, cls }) => (
          <div
            key={entry.name + (entry.path || '')}
            data-name={entry.name}
            role="option"
            aria-label={entry.name}
            aria-selected={selSet.has(entry.name)}
            className={`finder-item item${cls ? ` ${cls}` : ''}${dropName === entry.name ? ' drop-target' : ''}`}
            onClick={(e) => clickItem(e, entry, idx)}
            onDoubleClick={() => openEntry(entry)}
            onContextMenu={(e) => itemMenu(e, entry)}
            draggable={!renaming}
            onDragStart={(e) => !entry.trashId && onItemDragStart(e, entry)}
            onDragOver={(e) => {
              if (entry.type !== 'dir' || entry.isRecent || !isFileDrag(e.dataTransfer)) return;
              e.preventDefault(); e.stopPropagation();
              setDropName((n) => (n === entry.name ? n : entry.name));
            }}
            onDragLeave={(e) => {
              if (e.currentTarget.contains(e.relatedTarget)) return;
              setDropName((n) => (n === entry.name ? null : n));
            }}
            onDrop={(e) => {
              if (entry.type !== 'dir' || entry.isRecent) return;
              setDropName(null);
              onDropToDir(e, joinPath(cwd, entry.name));
            }}
            title={entry.name}
          >
            <div className="c c-name">
              <FileTypeIcon name={entry.name} type={entry.type} size={22} />
              {renaming === entry.name
                ? <RenameInput value={entry.name} onSubmit={(v) => submitRename(entry.name, v)} onCancel={() => setRenaming(null)} />
                : <span className="nm">{entry.name}</span>}
            </div>
            <div className="c c-date">{fmDate(entry.mtimeMs)}</div>
            <div className="c c-type">{fmTypeName(entry.name, entry.type)}</div>
            <div className="c c-size">{entry.type === 'dir' ? '' : fmSize(entry.size)}</div>
          </div>
        ))}
      </div>
    </>
  );
}
