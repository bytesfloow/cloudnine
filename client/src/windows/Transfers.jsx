import React, { useEffect, useRef, useState } from 'react';
import { useStore, bus, getState, fmtSpeed, fmtSize, notify, openContextMenu } from '../store.js';
import {
  pauseUpload, resumeUpload, cancelUpload, removeUpload,
  fmtProgress, addUploads,
} from '../transfers.js';
import { api } from '../api.js';
import {
  IconUpload, IconUploadFolder, IconArchive, IconClose,
  IconPause, IconPlay, IconRefresh,
} from './finder/FinderIcons.jsx';

// 传输窗锁定文案（设计稿「传输页-界面说明.md」）
const COPY = {
  emptyTitle: '将文件拖到这里',
  emptySub: '也可以选择文件或文件夹',
  compact: '将更多文件拖到这里，或选择文件',
  drag: '松开即可开始上传',
  taskEmpty: '压缩、解压等任务会显示在这里。',
};

// 系统文件选择器（同文件窗口工具栏的上传入口），落点与桌面拖放一致：主目录
function pickUpload(folder, destDir) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  if (folder) input.webkitdirectory = true;
  input.onchange = () => {
    addUploads(input.files, destDir, (f) => (folder ? (f.webkitRelativePath || f.name) : ''));
  };
  input.click();
}

// ---------- 完成通知去重 ----------
// 旧实现把 _notified 打在「每次轮询新反序列化出来的对象」上：下次轮询对象换了，标记就丢了，
// 于是 done 任务每 1.5s 重播一次通知，刷新后还把历史里所有完成的压缩/解压任务全部重播一遍。
// 服务端不回收 done（只在 1 小时后清理），且没有 finishedAt，所以去重键用
// 「任务 id + createdAt + 终态」——.  id 已唯一，带上 createdAt 是为了同一 id 被复用时也不串。
// Set 放在模块级：窗口重挂、React 重渲染都不会丢；上限只是为了不让它无界长。
const NOTIFIED_JOBS = new Set();
const MAX_NOTIFIED_JOBS = 500;
const jobDoneKey = (j) => `${j.id}|${j.createdAt ?? ''}|${j.status}`;

// 从一轮轮询结果里挑出「首次看到的终态任务」：
// baseline=true 时只登记不返回（首轮/刷新后的历史任务不重播）。
function takeFreshFinished(jobs, baseline) {
  const fresh = [];
  for (const j of jobs || []) {
    if (j.status !== 'done' && j.status !== 'error') continue;
    const key = jobDoneKey(j);
    if (NOTIFIED_JOBS.has(key)) continue;
    NOTIFIED_JOBS.add(key);
    if (!baseline) fresh.push(j);
  }
  if (NOTIFIED_JOBS.size > MAX_NOTIFIED_JOBS) NOTIFIED_JOBS.clear();
  return fresh;
}

function uploadMeta(it) {
  if (it.status === 'error') return it.error || '上传失败';
  const size = fmtSize(it.size);
  if (it.status === 'done') return `${size} · 已完成`;
  if (it.status === 'canceled') return `${size} · 已取消`;
  if (it.status === 'paused') return `${size} · 已暂停`;
  if (it.status === 'pending') return `${size} · 排队中`;
  return `${size} · ${it.speed > 0 ? fmtSpeed(it.speed) : '上传中'}`;
}

// 20px 线性文件图标（设计稿的 file / zip / audio 三枚，不引图标库）
function UploadLineIcon({ name }) {
  const n = String(name || '').toLowerCase();
  const zip = /\.(zip|rar|7z|tar|gz|tgz|bz2|xz)$/.test(n);
  const audio = /\.(mp3|wav|m4a|flac|aac|ogg|opus)$/.test(n);
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor"
      strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {audio ? (
        <>
          <path d="M8 13.5V5.2l7-1.6v9.2" />
          <circle cx="6.2" cy="13.8" r="2" />
          <circle cx="13.2" cy="12.8" r="2" />
        </>
      ) : (
        <>
          <path d="M5.5 2.5h6.2L14.5 5.3V17a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1V3.5a1 1 0 0 1 1-1z" />
          <path d="M11.5 2.6V5.8h3.1" />
          {zip ? <path d="M9.2 8.2h1.6M9.2 10.2h1.6M9.2 12.2h1.6" /> : null}
        </>
      )}
    </svg>
  );
}

function jobName(j) {
  // 服务端 label 是「压缩 3 项 → 设计稿.zip」/「解压 Raya.zip」；
  // 列表里只留最终文件名，状态放元信息，和上传行同一套读法。
  if (j.type === 'extract') return String(j.label || '').replace(/^解压\s+/, '');
  const i = String(j.label || '').lastIndexOf('→');
  return i >= 0 ? j.label.slice(i + 1).trim() : j.label;
}

function jobMeta(j) {
  if (j.status === 'error') return j.error || '失败';
  if (j.status === 'done') return '已完成';
  return j.type === 'extract' ? '解压中' : '压缩中';
}

// 传输窗口：上传托盘 + 上传列表 + 后台任务（压缩/解压）
export default function TransfersWindow() {
  const s = useStore();
  const [jobs, setJobs] = useState([]);
  const [jobsReady, setJobsReady] = useState(false);
  // 后台任务没有服务端取消接口：× 只把该行从当前窗口收起，任务本身继续跑；
  // 完成/失败通知仍按轮询结果播报（takeFreshFinished 在过滤之前）。
  const [hiddenJobs, setHiddenJobs] = useState(() => new Set());
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);
  const homeRel = s.homeRel || '';

  const hideJob = (id) => setHiddenJobs((prev) => {
    const next = new Set(prev);
    next.add(id);
    return next;
  });

  useEffect(() => {
    let stop = false;
    let first = true; // 首轮只做基线：历史 done/error 不算「刚完成」
    const poll = async () => {
      // 登出后不再发请求：这个窗口只在桌面壳里存在，但注销与卸载之间有几十毫秒的窗口期，
      // 定时器在那段时间里醒来就会带着失效会话请求 /api/jobs（401 → 控制台错误）。
      // 两道保险：stop（收到 auth:logout 信号）= 登出即停表；getState().user = 真到登录页了也不发。
      if (stop || !getState().user) return;
      try {
        const r = await api.jobs();
        if (!stop) {
          setJobs(r.jobs);
          setJobsReady(true);
          // 任务完成 → 通知 + 刷新目录（同一任务只播一次；刷新/重开窗口不重播历史）
          const fresh = takeFreshFinished(r.jobs, first);
          first = false;
          fresh.forEach((j) => {
            if (j.status === 'done') {
              notify({ type: 'success', title: j.type === 'compress' ? '压缩完成' : '解压完成', body: j.label });
              bus.emit('fs:changed', '');
            } else {
              notify({ type: 'error', title: '任务失败', body: `${j.label}：${j.error}` });
            }
          });
        }
      } catch { /* 忽略 */ }
    };
    poll();
    const t = setInterval(poll, 1500);
    // 退出登录/锁定会广播 auth:logout（client/src/desktop/account.js）：立刻停表，
    // 不等 setState 把窗口卸载。
    const off = bus.on('auth:logout', () => { stop = true; clearInterval(t); });
    return () => { stop = true; clearInterval(t); off(); };
  }, []);

  // ---------- 拖入上传 ----------
  // 整窗都是投放区：从桌面 / 文件窗口拖进来时托盘高亮，松手即入队到主目录。
  const isFileDrag = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');

  function onDragEnter(e) {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  }
  function onDragOver(e) {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  }
  function onDragLeave(e) {
    if (!isFileDrag(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (!dragDepth.current) setDragging(false);
  }
  function onDrop(e) {
    if (!isFileDrag(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepth.current = 0;
    setDragging(false);
    const files = [...e.dataTransfer.files];
    if (files.length) addUploads(files, homeRel);
  }

  // 暂停 / 继续 / 重试保留在行右键菜单里：行右侧按设计只放一个 28px 取消按钮。
  function rowMenu(e, it) {
    e.preventDefault();
    e.stopPropagation();
    const items = [];
    if (it.status === 'uploading') items.push({ label: '暂停', icon: <IconPause />, action: () => pauseUpload(it.id) });
    if (it.status === 'paused' || it.status === 'error') {
      items.push({ label: it.status === 'error' ? '重试' : '继续', icon: it.status === 'error' ? <IconRefresh /> : <IconPlay />, action: () => resumeUpload(it.id) });
    }
    if (['pending', 'uploading', 'paused'].includes(it.status)) {
      items.push({ label: '取消上传', action: () => cancelUpload(it.id) });
    } else {
      items.push({ label: '从列表移除', action: () => removeUpload(it.id) });
    }
    openContextMenu(e.clientX, e.clientY, items);
  }

  const hasUploads = s.transfers.length > 0;
  const visibleJobs = jobs.filter((j) => !hiddenJobs.has(j.id));
  const compact = hasUploads && !dragging;

  return (
    <div
      className="transfers-window"
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div
        className={`tr-tray${compact ? ' is-compact' : ''}${dragging ? ' is-dragover' : ''}`}
        role="region"
        aria-label="上传区域"
      >
        <span className="tr-tray-icon" aria-hidden="true"><IconUpload size={20} /></span>
        <div className="tr-tray-copy">
          <p className="tr-tray-title" title={hasUploads && !dragging ? COPY.compact : undefined}>
            {dragging ? COPY.drag : hasUploads ? COPY.compact : COPY.emptyTitle}
          </p>
          <p className="tr-tray-sub">{COPY.emptySub}</p>
        </div>
        <div className="tr-tray-actions">
          <button
            type="button"
            className="btn btn-primary tr-pick"
            onClick={() => pickUpload(false, homeRel)}
            title="选择系统文件上传到主目录"
          >
            <IconUpload size={14} />选择文件
          </button>
          <button
            type="button"
            className="btn tr-pick"
            onClick={() => pickUpload(true, homeRel)}
            title="选择系统文件夹上传到主目录（保留目录结构）"
          >
            <IconUploadFolder size={14} />选择文件夹
          </button>
        </div>
      </div>

      {hasUploads && (
        <div className="tr-uploads" role="list" aria-label="上传列表">
          {s.transfers.map((it) => {
            const pct = fmtProgress(it);
            const failed = it.status === 'error';
            const done = it.status === 'done';
            const canceled = it.status === 'canceled';
            const canCancel = ['pending', 'uploading', 'paused'].includes(it.status);
            return (
              <div
                key={it.id}
                className={`tr-row transfer-item t-${it.status}${failed ? ' is-error' : ''}${done ? ' is-done' : ''}`}
                role="listitem"
                onContextMenu={(e) => rowMenu(e, it)}
              >
                <span className="tr-row-ico" aria-hidden="true"><UploadLineIcon name={it.displayName} /></span>
                <div className="tr-row-main">
                  <div className="tr-row-name" title={it.displayName}>{it.displayName}</div>
                  <div className="tr-row-meta" title={uploadMeta(it)}>{uploadMeta(it)}</div>
                  <div
                    className="tr-progress"
                    role="progressbar"
                    aria-label={`${it.displayName} 上传进度`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={failed ? 0 : pct}
                    aria-valuetext={failed ? '上传失败' : canceled ? '已取消' : `${pct}%`}
                  >
                    <i style={{ width: `${failed ? 100 : pct}%` }} />
                  </div>
                </div>
                <div className="tr-row-actions">
                  <button
                    type="button"
                    className="tr-x"
                    aria-label={canCancel ? '取消' : '移除'}
                    title={canCancel ? '取消上传' : '从列表移除'}
                    onClick={() => (canCancel ? cancelUpload(it.id) : removeUpload(it.id))}
                  >
                    <IconClose size={14} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <section className="tr-tasks" aria-labelledby="trTasksTitle">
        <h2 className="tr-sec-title" id="trTasksTitle">后台任务</h2>
        {visibleJobs.length === 0 ? (
          jobsReady && <p className="tr-sec-empty">{COPY.taskEmpty}</p>
        ) : (
          <div className="tr-rows" role="list" aria-label="后台任务列表">
            {visibleJobs.map((j) => {
              const failed = j.status === 'error';
              const done = j.status === 'done';
              const pct = done ? 100 : Math.max(0, Math.min(100, j.progress || 0));
              return (
                <div
                  key={j.id}
                  className={`tr-row t-${j.status}${failed ? ' is-error' : ''}${done ? ' is-done' : ''}`}
                  role="listitem"
                >
                  <span className="tr-row-ico" aria-hidden="true"><IconArchive size={20} /></span>
                  <div className="tr-row-main">
                    <div className="tr-row-name" title={j.label}>{jobName(j)}</div>
                    <div className="tr-row-meta" title={jobMeta(j)}>{jobMeta(j)}</div>
                    <div
                      className="tr-progress"
                      role="progressbar"
                      aria-label={`${jobName(j)} 任务进度`}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={failed ? 0 : pct}
                      aria-valuetext={failed ? '失败' : done ? '已完成' : `${pct}%`}
                    >
                      <i style={{ width: `${failed ? 100 : pct}%` }} />
                    </div>
                  </div>
                  <div className="tr-row-actions">
                    <button
                      type="button"
                      className="tr-x"
                      aria-label={done || failed ? '移除' : '从列表移除'}
                      title={done || failed ? '从列表移除' : '从列表移除（任务继续运行）'}
                      onClick={() => hideJob(j.id)}
                    >
                      <IconClose size={14} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
