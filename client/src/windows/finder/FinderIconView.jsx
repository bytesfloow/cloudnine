import React from 'react';
import { joinPath } from '../../store.js';
import { FileTypeIcon } from './FinderIcons.jsx';
import RenameInput from './RenameInput.jsx';

// 文件资源管理器 · 图标视图（阶段 B，严格按原型 .v-icons）
//   grid-template-columns: repeat(auto-fill, 124px)；gap: 8px 4px；padding: 16px 12px；justify-content: start
//   .item 纵向居中、gap 8、padding 12/8/10、min-height 120；.ico-box 56×56；
//   名称宽 112、最多两行（max-height 40 / line-height 20）、居中、长名省略（扩展名不断词）。

// 名称断词：扩展名用 <span class="ext"> 包住并 nowrap，主名过长时在倒数第 2 个字前插 <wbr>，
// 与原型 prettyName() 逐字一致（UI-17 图标视图断词）。
function IconName({ name }) {
  const m = name.match(/^(.*)(\.[A-Za-z0-9]{1,8})$/);
  if (!m) return <>{name}</>;
  const base = m[1], ext = m[2];
  const chars = [...base];
  if (chars.length >= 8) {
    const head = chars.slice(0, -2).join('');
    const tail = chars.slice(-2).join('');
    return <>{head}<wbr /><span className="ext">{tail}{ext}</span></>;
  }
  return <>{base}<wbr /><span className="ext">{ext}</span></>;
}

export default function FinderIconView({
  shown, sel, renaming, cwd, clickItem, openEntry, itemMenu,
  onItemDragStart, onDropToDir, submitRename, setRenaming,
}) {
  return (
    <div className="v-icons" role="listbox" aria-multiselectable="true" aria-label="项目">
      {shown.map((entry, idx) => (
        <div
          key={entry.name + (entry.path || '')}
          data-name={entry.name}
          role="option"
          aria-label={entry.name}
          aria-selected={sel.has(entry.name)}
          className={`finder-item item${sel.has(entry.name) ? ' selected' : ''}`}
          onClick={(e) => clickItem(e, entry, idx)}
          onDoubleClick={() => openEntry(entry)}
          onContextMenu={(e) => itemMenu(e, entry)}
          draggable={!renaming}
          onDragStart={(e) => !entry.trashId && onItemDragStart(e, entry)}
          onDragOver={(e) => { if (entry.type === 'dir' && !entry.isRecent) { e.preventDefault(); e.stopPropagation(); } }}
          onDrop={(e) => { if (entry.type === 'dir' && !entry.isRecent) onDropToDir(e, joinPath(cwd, entry.name)); }}
          title={entry.name}
        >
          <div className="ico-box">
            <FileTypeIcon name={entry.name} type={entry.type} size={48} />
          </div>
          {renaming === entry.name ? (
            <RenameInput value={entry.name} onSubmit={(v) => submitRename(entry.name, v)} onCancel={() => setRenaming(null)} />
          ) : (
            <span className="nm"><IconName name={entry.name} /></span>
          )}
        </div>
      ))}
    </div>
  );
}
