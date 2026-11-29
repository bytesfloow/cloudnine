import React from 'react';
import { getState, useStore, bus, notify, fmtSize } from '../../store.js';
import { api } from '../../api.js';
import { IconHome, IconFolderOutline, IconClock, IconBin } from './FinderIcons.jsx';

// 文件资源管理器 · 左侧导航栏（阶段 A 新设计）
// 「快速访问」分组：主目录 / 文件根目录（仅 homeRel 非空时出现）/ 最近 / 回收站（数量徽标）。
// 当前项左侧 3px 强调条（CSS ::before），条目仍是拖放目标（拖到条目上 = 移动到该目录）。
// 底部存储空间计量条：总量 / 已用 / 可用，数值来自 api.list 的 statfs（total/free）；
// 拿不到字段就不渲染，绝不造数。
export default function FinderSidebar({
  cwd, isTrash, recentMode, navigate, setRecentMode, setCwd, setSel, free, total,
}) {
  const s = useStore();
  const homeRel = s.homeRel || '';
  const trashCount = s.trashCount || 0;
  const used = free != null && total != null ? total - free : null;

  return (
    <div className="finder-sidebar">
      <div className="side-h">快速访问</div>
      <nav className="side-nav" aria-label="快速访问">
        <SideItem
          icon={<IconHome />}
          label="主目录"
          onClick={() => navigate(homeRel)}
          dropdir={homeRel}
          active={cwd === homeRel && !isTrash && !recentMode}
        />
        {homeRel && (
          <SideItem
            icon={<IconFolderOutline />}
            label="文件根目录"
            onClick={() => navigate('')}
            dropdir=""
            active={cwd === '' && !isTrash && !recentMode}
          />
        )}
        <SideItem
          icon={<IconClock />}
          label="最近"
          onClick={() => { setRecentMode(true); setCwd(''); setSel(new Set()); }}
          active={recentMode}
        />
        <SideItem
          icon={<IconBin />}
          label="回收站"
          count={trashCount > 0 ? trashCount : null}
          onClick={() => navigate('__trash__')}
          active={isTrash}
        />
      </nav>

      {used != null && free != null && total > 0 && (
        <div className="storage" role="group" aria-label="存储空间">
          <div className="storage-h"><span>存储空间</span><span>{fmtSize(total)}</span></div>
          <div className="cap" role="img" aria-label={`已用 ${fmtSize(used)}，共 ${fmtSize(total)}`}>
            <i style={{ width: `${Math.min(100, Math.max(0, (used / total) * 100))}%` }} />
          </div>
          <div className="storage-m">已用 {fmtSize(used)}，可用 {fmtSize(free)}</div>
        </div>
      )}
    </div>
  );
}

function SideItem({ label, icon, onClick, active, count, dropdir }) {
  return (
    <button
      className={`sb-item${active ? ' active' : ''}`}
      onClick={onClick}
      data-dropdir={dropdir != null ? dropdir : undefined}
      aria-current={active ? 'page' : undefined}
      onDragOver={(e) => { if (dropdir != null) e.preventDefault(); }}
      onDrop={(e) => {
        if (dropdir == null) return;
        const raw = e.dataTransfer.getData('application/x-cloudnine');
        if (!raw) return;
        const { paths } = JSON.parse(raw);
        api.move(paths, dropdir).then(() => bus.emit('fs:changed', dropdir)).catch((e2) => notify({ type: 'error', title: '移动失败', body: e2.message }));
      }}
    >
      <span className="sb-ic" aria-hidden="true">{icon}</span>
      <span className="nm">{label}</span>
      {count != null && <span className="count">{count}</span>}
    </button>
  );
}
