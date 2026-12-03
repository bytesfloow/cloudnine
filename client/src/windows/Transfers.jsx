import React, { useEffect, useState } from 'react';
import { useStore, bus, getState, fmtSpeed, notify } from '../store.js';
import { pauseUpload, resumeUpload, cancelUpload, clearFinishedUploads, fmtProgress, fmtUploaded, addUpload } from '../transfers.js';
import { api } from '../api.js';
import { FileIcon } from '../icons.jsx';
import EmptyState from '../components/EmptyState.jsx';
import { IconUploadFolder, IconBroom, IconPause, IconPlay, IconRefresh, IconClose, IconUpload } from './finder/FinderIcons.jsx';

// 系统文件选择器（同文件窗口工具栏的上传入口），落点与桌面拖放一致：主目录
function pickUpload(folder, destDir) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  if (folder) input.webkitdirectory = true;
  input.onchange = () => {
    for (const f of input.files) addUpload(f, destDir, folder ? (f.webkitRelativePath || f.name) : '');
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

// 传输窗口：上传队列 + 后台任务（压缩/解压）
export default function TransfersWindow() {
  const s = useStore();
  const [jobs, setJobs] = useState([]);
  const anyRunning = s.transfers.some((x) => ['uploading', 'pending'].includes(x.status)) || jobs.some((j) => j.status === 'running');
  const homeRel = s.homeRel || '';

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

  return (
    <div className="transfers-window">
      <div className="transfers-section">
        <div className="section-head">
          <h4>上传{s.transfers.length > 0 && <span className="head-count">{s.transfers.length} 项</span>}</h4>
          <div className="section-actions">
            <button className="btn btn-small btn-primary" onClick={() => pickUpload(false, homeRel)} title="选择系统文件上传到主目录">
              <IconUpload size={13} />选择文件
            </button>
            <button className="btn btn-small" onClick={() => pickUpload(true, homeRel)} title="选择系统文件夹上传到主目录（保留目录结构）"><IconUploadFolder size={13} />选择文件夹</button>
            {s.transfers.length > 0 && <button className="btn btn-small" onClick={clearFinishedUploads}><IconBroom size={13} />清除已完成</button>}
          </div>
        </div>
        {s.transfers.length === 0 ? (
          /* 空态：整块可点 = 选文件。排版走共用件 EmptyState（sm + panel 虚线卡），
             className 仍带 .empty-state（传输自己的宽度摆放与既有选择器）。 */
          <EmptyState
            as="button"
            size="sm"
            variant="panel"
            className="empty-state"
            onClick={() => pickUpload(false, homeRel)}
            title="选择文件开始上传"
            desc="点击选择系统文件，或把文件拖到文件窗口 / 桌面上"
            icon={<IconUpload size={22} />}
          />
        ) : (
          <div className="transfer-list">
            {s.transfers.map((it) => (
              <div key={it.id} className={`transfer-item t-${it.status}`}>
                <span className="tr-icon"><FileIcon name={it.displayName} size={30} /></span>
                <div className="tr-info">
                  <div className="tr-top">
                    <div className="tr-name ellipsis">{it.displayName}</div>
                    {it.status === 'done' && <span className="tr-chip chip-ok">已完成</span>}
                    {it.status === 'error' && <span className="tr-chip chip-bad">失败</span>}
                    {it.status === 'canceled' && <span className="tr-chip chip-muted">已取消</span>}
                  </div>
                  <div className="tr-sub">
                    {it.status === 'error' ? <span className="tr-error">{it.error}</span>
                      : <>{fmtUploaded(it)}{it.status === 'uploading' ? ` · ${fmtSpeed(it.speed)}` : ['pending', 'paused'].includes(it.status) ? ` · ${statusLabel(it.status)}` : ''}</>}
                  </div>
                  <div className="tr-bar"><i style={{ width: `${fmtProgress(it)}%` }} /></div>
                </div>
                <div className="tr-actions">
                  {it.status === 'uploading' && <button className="btn btn-small" onClick={() => pauseUpload(it.id)}><IconPause size={12} />暂停</button>}
                  {it.status === 'paused' && <button className="btn btn-small" onClick={() => resumeUpload(it.id)}><IconPlay size={12} />继续</button>}
                  {it.status === 'error' && <button className="btn btn-small" onClick={() => resumeUpload(it.id)}><IconRefresh size={12} />重试</button>}
                  {['pending', 'uploading', 'paused', 'error'].includes(it.status) && (
                    <button className="btn btn-small" onClick={() => cancelUpload(it.id)}><IconClose size={12} />取消</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="transfers-section">
        <div className="section-head">
          <h4>后台任务{jobs.length > 0 && <span className="head-count">{jobs.length} 项</span>}{anyRunning && <span className="running-dot" />}</h4>
        </div>
        {jobs.length === 0 ? <div className="empty-hint">压缩、解压等任务将在这里显示进度</div> : (
          <div className="transfer-list">
            {jobs.map((j) => (
              <div key={j.id} className={`transfer-item t-${j.status === 'done' ? 'done' : j.status === 'error' ? 'error' : 'uploading'}`}>
                <span className="tr-icon"><FileIcon name={j.label} size={30} /></span>
                <div className="tr-info">
                  <div className="tr-top">
                    <div className="tr-name ellipsis">{j.label}</div>
                    {j.status === 'done' && <span className="tr-chip chip-ok">已完成</span>}
                    {j.status === 'error' && <span className="tr-chip chip-bad">失败</span>}
                  </div>
                  <div className="tr-sub">
                    {j.status === 'error' ? <span className="tr-error">{j.error}</span>
                      : j.status === 'done' ? '已完成' : `${j.progress}%`}
                  </div>
                  <div className="tr-bar"><i style={{ width: `${j.status === 'done' ? 100 : j.progress}%` }} /></div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function statusLabel(st) {
  return { pending: '排队中', paused: '已暂停', done: '已完成', canceled: '已取消', error: '失败' }[st] || st;
}
