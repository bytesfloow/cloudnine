import React, { useState } from 'react';
import { joinPath } from '../../store.js';
import { FileTypeIcon, fileIconShape } from './FinderIcons.jsx';
import RenameInput from './RenameInput.jsx';
import IconSlot from '../../components/IconSlot.jsx';

// 文件资源管理器 · 图标视图（阶段 B，严格按原型 .v-icons）
//   grid-template-columns: repeat(auto-fill, 124px)；gap: 8px 4px；padding: 16px 12px；justify-content: start
//   .item 纵向排列、gap 8、padding 12/8/10（按内容高：一行 108 / 两行 128，不留死底）；
//   .ico-box 56×56；
//   名称宽 112、最多两行（max-height 40 / line-height 20）、居中、长名省略（扩展名不断词）。
//   图标与桌面磁贴共用 IconSlot + 同一张静态尺寸表（components/IconSlot.jsx +
//   styles/icon-slot.css）：槽就是 .ico-box 的 56×56，按画法放大到「同一个可见框」
//   后可见底边压在槽底。于是文件夹 / 文档 / 图片 / 插件 / 未知类型在同一行里
//   可见高度接近（差 ≤10%）、底边同线（差 ≤1px），标签行仍在槽下方，位置不变。

const ICON_SIZE = 56; // 与 .ico-box 的槽边长一致（finder.css 的 --di-icon-size）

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

// SHELL-17：拖动文件悬到「文件夹」格子上时给落点高亮（桌面 .drop-target 的同一套语言）。
// 拖到空白处、悬在文件上都不亮：只有能接住东西的目标才画描边。
const isFileDrag = (dt) => !!dt && (dt.types.includes('Files') || dt.types.includes('application/x-cloudnine'));

export default function FinderIconView({
  shown, sel, renaming, cwd, clickItem, openEntry, itemMenu,
  onItemDragStart, onDropToDir, submitRename, setRenaming,
}) {
  const [dropName, setDropName] = useState(null);
  return (
    <div className="v-icons" role="listbox" aria-multiselectable="true" aria-label="项目">
      {shown.map((entry, idx) => (
        <div
          key={entry.name + (entry.path || '')}
          data-name={entry.name}
          role="option"
          aria-label={entry.name}
          aria-selected={sel.has(entry.name)}
          className={`finder-item item${sel.has(entry.name) ? ' selected' : ''}${dropName === entry.name ? ' drop-target' : ''}`}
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
            // 指针从格子移到自己的子元素也会触发 dragleave：用 relatedTarget 判是否真的离开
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
          <div className="ico-box">
            <IconSlot shape={fileIconShape(entry.name, entry.type)} hasShadow={false}>
              <FileTypeIcon name={entry.name} type={entry.type} size={ICON_SIZE} />
            </IconSlot>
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
