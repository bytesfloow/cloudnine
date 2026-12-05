import { api } from './api.js';
import { getState, setState, nextId, notify, openWindow, fmtSize, basename } from './store.js';
import { resolveConflictPolicy } from './conflicts.js';

// 分片上传引擎：队列 + 并发 2 + 断点续传 + 重试
const CHUNK = 4 * 1024 * 1024;
const CONCURRENCY = 2;
const RETRIES = 3;

// 传输类通知：点击后打开「传输」窗口查看进度/结果。
// 文件选择器上传、粘贴上传及上传完成/失败提示统一复用，保证传输类通知可点、行为一致。
export function notifyTransfer({ type = 'info', title, body = '', ms = 5000, actionLabel = '查看传输' }) {
  return notify({
    type, title, body, ms, actionLabel,
    onClick: () => openWindow('transfers'),
  });
}

// policy：'auto'（默认，服务端同名自动改名）或 'overwrite'（用户在冲突确认里选了「替换」）。
// 选择在「进队前」问一次，整批文件共用一个答案，不会每个文件都弹一次。
export function addUpload(file, destDir, relativePath = '', policy = 'auto') {
  const item = {
    id: nextId(),
    policy,
    name: relativePath ? relativePath : file.name,
    displayName: basename(relativePath || file.name),
    size: file.size,
    destDir,
    file,
    relativePath,
    uploaded: 0,
    status: 'pending', // pending|uploading|paused|done|error|canceled
    speed: 0,
    error: '',
    uploadId: null,
    finalPath: '',
  };
  setState((s) => ({ transfers: [item, ...s.transfers] }));
  pump();
  return item.id;
}

/**
 * 一批文件入队（上传的唯一入口）：先做同名冲突确认，再整批带上策略入队。
 * 取消（含 Esc / 点遮罩）时一个文件也不入队——SHELL-26 要求「取消」绝不误覆盖。
 */
export async function addUploads(files, destDir, relativePathOf = () => '', { quiet = false } = {}) {
  const list = Array.from(files || []);
  if (!list.length) return [];
  const rels = list.map((f, i) => (typeof relativePathOf === 'function' ? relativePathOf(f, i) : '') || '');
  const names = list.map((f, i) => basename(rels[i] || f.name));
  const choice = await resolveConflictPolicy(destDir, names, {
    title: '上传同名文件',
    verb: '上传',
  });
  if (choice === null) return [];
  const policy = choice === 'replace' ? 'overwrite' : 'auto';
  const ids = list.map((f, i) => addUpload(f, destDir, rels[i], policy));
  if (!quiet) notifyTransfer({ type: 'info', title: '开始上传', body: `${list.length} 个文件 → /${destDir || ''}`, ms: 3000 });
  return ids;
}

// 打开系统文件选择器并把选中文件加入上传队列（供文件资源管理器工具栏/右键菜单与粘贴上传降级复用）
export function pickFiles(destDir, folder = false) {
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  if (folder) input.webkitdirectory = true;
  input.onchange = () => {
    const files = Array.from(input.files || []);
    // 与 Ctrl+V 粘贴上传对齐：入队前统一问同名冲突，选择文件后给出「开始上传」通知
    addUploads(files, destDir, (f) => (folder ? (f.webkitRelativePath || f.name) : ''));
  };
  input.click();
}

export function pauseUpload(id) {
  const it = getState().transfers.find((x) => x.id === id);
  if (it && it.status === 'uploading') {
    it._abort?.abort();
    patch(id, { status: 'paused' });
  }
}
export function resumeUpload(id) {
  const it = getState().transfers.find((x) => x.id === id);
  if (it && (it.status === 'paused' || it.status === 'error')) {
    // 手动重试是用户意图，清零自动重试计数：否则一次 5xx 用完额度后再点重试就只试一次。
    // 失败后的进度归零（断点续传仍由 uploadId/uploadStatus 在后台恢复）；暂停恢复保留已传进度。
    patch(id, { status: 'pending', error: '', _tries: 0, ...(it.status === 'error' ? { uploaded: 0 } : {}) });
    pump();
  }
}
export async function cancelUpload(id) {
  const it = getState().transfers.find((x) => x.id === id);
  if (!it) return;
  // 先切断在飞的请求（fetch 的 signal 收在 _abort 里），再改状态。
  // 顺序很重要：反过来的话，abort 之前成功发出的一片会在 await 之后把状态又推回 uploading。
  it._abort?.abort();
  patch(id, { status: 'canceled', speed: 0, uploaded: 0, error: '' });
  if (it.uploadId) api.uploadAbort(it.uploadId).catch(() => {});
  pump();
}
// 从列表移除一条已结束的上传（done / canceled / error）。
// 还在跑的条目必须先走 cancelUpload：直接过滤会让 runItem 以为「没人在乎了」，
// 但上传请求仍在飞，取消按钮看起来生效了、后台却继续写盘。
export function removeUpload(id) {
  const it = getState().transfers.find((x) => x.id === id);
  if (!it || ['pending', 'uploading', 'paused'].includes(it.status)) return;
  setState((s) => ({ transfers: s.transfers.filter((x) => x.id !== id) }));
}
export function clearFinishedUploads() {
  setState((s) => ({ transfers: s.transfers.filter((x) => !['done', 'canceled'].includes(x.status)) }));
}

function patch(id, fields) {
  setState((s) => ({ transfers: s.transfers.map((x) => (x.id === id ? { ...x, ...fields } : x)) }));
}
function get(id) { return getState().transfers.find((x) => x.id === id); }

function pump() {
  const items = getState().transfers;
  const active = items.filter((x) => x.status === 'uploading').length;
  let slots = CONCURRENCY - active;
  for (const it of items) {
    if (slots <= 0) break;
    if (it.status === 'pending') {
      slots--;
      // 先落状态再进 runItem：后者靠这个状态判断「还有没有人要我继续」（取消/暂停就退出）
      patch(it.id, { status: 'uploading', _tries: 0, error: '', speed: 0 });
      runItem(get(it.id) || it);
    }
  }
}

async function runItem(it0) {
  const id = it0.id;
  // 自动重试只救「网络错误 / 5xx」：4xx 是服务端把理由说清楚了（超限 413、会话 404…），
  // 重试一百次也是同一个结果，只会把一次失败变成一个永远 0% 的循环。
  // 计数必须落在 store 里的对象上（patch 换的是新对象，写在局部 it 上下一轮就丢了——
  // 这正是旧版本「无限重试」的根因）。
  let tries = Number(get(id)?._tries) || 0;

  for (;;) {
    const cur = get(id);
    // 暂停/取消/删除后，重试链必须停在这里；否则下一轮会把状态又改回 uploading
    if (!cur || cur.status !== 'uploading') return pump();

    const ac = new AbortController();
    patch(id, { _abort: ac, speed: 0, error: '' });
    try {
      await uploadOnce(id, ac.signal);
      return;
    } catch (e) {
      const now = get(id);
      if (!now || now.status !== 'uploading') return pump(); // 已取消/暂停
      if (e.name === 'AbortError') return pump();

      const retryable = !e.status || e.status >= 500; // 无 status = 网络层失败
      tries += 1;
      if (retryable && tries <= RETRIES) {
        patch(id, { _tries: tries, speed: 0, error: '' });
        await new Promise((r) => setTimeout(r, 800 * tries));
        continue; // 回到循环顶部重新判状态（取消要立即生效）
      }
      const msg = describeUploadError(e, now, retryable ? tries : 0);
      // 进度归零：失败的任务不能留着半截进度假装还在传
      patch(id, { status: 'error', error: msg, speed: 0, uploaded: 0, _abort: null });
      notifyTransfer({ type: 'error', title: '上传失败', body: `${now.displayName}：${msg}` });
      return pump();
    }
  }
}

// 失败文案：把「为什么」和「上限是多少」写清楚（413 特别重要，用户要知道分界在哪）
function describeUploadError(e, it, tries) {
  if (e.status === 413) {
    // 服务端文案形如「文件超过大小上限（4096 MB）」，自带上限；补上文件名/大小更好定位
    return `${e.message || '文件超过大小上限'}（${fmtSize(it.size)}，未上传）`;
  }
  if (!e.status) return `网络错误：${e.message || '无法连接服务器'}（已重试 ${tries} 次）`;
  if (e.status >= 500) return `服务器错误 ${e.status}${e.message ? `：${e.message}` : ''}（已重试 ${tries} 次）`;
  return e.message || `请求被拒绝（${e.status}）`;
}

// 一次完整尝试：init → chunk* → finish。signal 传到每个 fetch，取消能真的掐断在飞的请求
async function uploadOnce(id, signal) {
  const it = get(id);
  if (!it) return;

  // uploadId 必须用局部变量：init 之后 store 里换了新对象，而这里的 it 是开始时快照，
  // 接着读 it.uploadId 会永远是 null（旧实现的 `/upload/chunk/null` 404 就是这么来的）。
  let uploadId = it.uploadId;
  let offset = it.uploaded || 0;
  if (!uploadId) {
    const r = await api.uploadInit({
      destDir: it.destDir,
      name: it.displayName,
      size: it.size,
      relativePath: it.relativePath,
      // 'overwrite' 是用户在冲突确认里选的「替换」；DEFAULT 由服务端 uniqueName 保留两者
      policy: it.policy || 'auto',
    }, { signal });
    if (r.skip) { patch(id, { status: 'done', uploaded: it.size, finalPath: 'skipped', _abort: null }); return pump(); }
    uploadId = r.uploadId;
    patch(id, { uploadId, uploaded: r.offset });
    offset = r.offset;
  } else {
    const st = await api.uploadStatus(uploadId, { signal });
    offset = st.offset;
    patch(id, { uploaded: offset });
  }

  let lastTime = Date.now();
  let lastBytes = offset;
  while (offset < it.size) {
    if (get(id)?.status !== 'uploading') return; // 被暂停/取消
    const end = Math.min(offset + CHUNK, it.size);
    const blob = it.file.slice(offset, end);
    const r = await api.uploadChunk(uploadId, blob, { signal });
    offset = r.offset;
    const now = Date.now();
    const speed = (offset - lastBytes) / Math.max(0.2, (now - lastTime) / 1000);
    lastTime = now; lastBytes = offset;
    patch(id, { uploaded: offset, speed: it.size > CHUNK ? speed : 0 });
  }

  const fin = await api.uploadFinish(uploadId, { signal });
  patch(id, { status: 'done', uploaded: it.size, finalPath: fin.path, speed: 0, _abort: null });
  notifyTransfer({ type: 'success', title: '上传完成', body: it.displayName });
  const { bus } = await import('./store.js');
  bus.emit('fs:changed', it.destDir);
  pump();
}

export function uploadStats() {
  const items = getState().transfers;
  const active = items.filter((x) => x.status === 'uploading' || x.status === 'pending');
  return {
    activeCount: active.length,
    totalProgress: active.length
      ? Math.round(active.reduce((a, x) => a + (x.size ? Math.min(x.uploaded / x.size, 1) : 0), 0) / active.length * 100)
      : 0,
  };
}

export function fmtProgress(it) {
  const pct = it.size ? Math.min(100, Math.round((it.uploaded / it.size) * 100)) : (it.status === 'done' ? 100 : 0);
  return pct;
}
export const fmtUploaded = (it) => `${fmtSize(it.uploaded)} / ${fmtSize(it.size)}`;
