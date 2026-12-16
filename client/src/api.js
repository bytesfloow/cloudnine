// API 封装：所有请求携带 Cookie；401 时抛出 AuthError 由上层处理
export class AuthError extends Error {}

async function request(url, opts = {}) {
  const res = await fetch(url, {
    headers: opts.body && !(opts.body instanceof FormData) && typeof opts.body === 'object' && !(opts.body instanceof Blob)
      ? { 'Content-Type': 'application/json', ...(opts.headers || {}) }
      : opts.headers || {},
    ...opts,
    body: opts.body && typeof opts.body === 'object' && !(opts.body instanceof Blob) && !(opts.body instanceof FormData)
      ? JSON.stringify(opts.body)
      : opts.body,
  });
  let data = null;
  try { data = await res.json(); } catch { /* 非 JSON 响应 */ }
  if (!res.ok) {
    const e = new Error(data?.error || `请求失败（${res.status}）`);
    e.status = res.status;
    e.code = data?.code;
    // 结构化错误详情原样带上（409 覆盖确认要读 id / version，不靠解析文案）
    e.body = data;
    if (res.status === 401) e.auth = true;
    throw e;
  }
  return data;
}

const post = (url, body, opts) => request(url, { method: 'POST', body, ...opts });

export const api = {
  // 认证
  state: () => request('/api/state'),
  init: (data) => post('/api/init', data),
  login: (data) => post('/api/login', data),
  logout: () => post('/api/logout'),
  changePassword: (data) => post('/api/account/password', data),
  about: () => request('/api/about'),
  system: () => request('/api/system'),

  // 文件系统
  list: (path) => request(`/api/fs/list?path=${encodeURIComponent(path)}`),
  stat: (path) => request(`/api/fs/stat?path=${encodeURIComponent(path)}`),
  mkdir: (path) => post('/api/fs/mkdir', { path }),
  touch: (path) => post('/api/fs/touch', { path }),
  rename: (path, newName) => post('/api/fs/rename', { path, newName }),
  move: (paths, dest, policy) => post('/api/fs/move', { paths, dest, policy }),
  copy: (paths, dest, policy) => post('/api/fs/copy', { paths, dest, policy }),
  trash: (paths) => post('/api/fs/trash', { paths }),
  deleteForever: (paths) => post('/api/fs/delete', { paths }),
  trashList: () => request('/api/fs/trash/list'),
  trashCount: () => request('/api/fs/trash/count'),
  trashRestore: (ids) => post('/api/fs/trash/restore', { ids }),
  trashEmpty: () => post('/api/fs/trash/empty'),
  trashDelete: (ids) => post('/api/fs/trash/delete', { ids }),
  chmod: (path, mode) => post('/api/fs/chmod', { path, mode }),
  chown: (path, uid, gid) => post('/api/fs/chown', { path, uid, gid }),
  read: (path, maxKB) => request(`/api/fs/read?path=${encodeURIComponent(path)}${maxKB ? `&maxKB=${maxKB}` : ''}`),
  write: (data) => post('/api/fs/write', data),
  search: (path, q) => request(`/api/fs/search?path=${encodeURIComponent(path)}&q=${encodeURIComponent(q)}`),
  recents: () => request('/api/fs/recent'),
  addRecent: (path, name) => post('/api/fs/recent', { path, name }),
  home: () => request('/api/fs/home'),

  // 上传
  // opts.signal：取消上传时要能真的掐断在飞的请求（只改队列状态的话，请求还会继续跑完）
  uploadInit: (data, opts) => post('/api/upload/init', data, opts),
  uploadChunk: (id, blob, opts) => request(`/api/upload/chunk/${id}`, { method: 'PUT', body: blob, headers: { 'Content-Type': 'application/octet-stream' }, ...opts }),
  uploadFinish: (id, opts) => post(`/api/upload/finish/${id}`, undefined, opts),
  uploadAbort: (id) => post(`/api/upload/abort/${id}`),
  uploadStatus: (id, opts) => request(`/api/upload/status/${id}`, opts),

  // 下载
  downloadUrl: (path, inline) => `/api/download?path=${encodeURIComponent(path)}${inline ? '&inline=1' : ''}`,
  // 媒体预览专用：路径用 base64url 编码，URL 里不出现扩展名，规避部分网络链路对 .mp4 等
  // 字样的请求拦截/连接重置；服务端 /api/download 同样支持 enc 参数。
  mediaUrl: (path, inline = true, mode = '') => {
    const bytes = new TextEncoder().encode(path);
    let bin = '';
    for (const byte of bytes) bin += String.fromCharCode(byte);
    const enc = btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    return `/api/download?enc=${enc}${inline ? '&inline=1' : ''}${mode ? `&${mode}` : ''}`;
  },
  zipUrl: (paths) => `/api/download/zip?paths=${encodeURIComponent(JSON.stringify(paths))}`,

  // 插件（服务端运行时见 docs/plugins.md）
  plugins: () => request('/api/plugins'),
  pluginStorage: (id) => request(`/api/plugins/${encodeURIComponent(id)}/storage`),
  pluginStorageSet: (id, data) => request(`/api/plugins/${encodeURIComponent(id)}/storage`, { method: 'PUT', body: { data } }),
  // 安装：请求体是 zip 的**原始字节**（服务端上限 8MB），成功后返回新的插件对象；
  // 已存在同一个 id 且没带 overwrite → 409（code=PLUGIN_EXISTS，带 id / version）。
  // 这里用 XHR 而不是 fetch：只有 XHR 能拿到上传进度，8MB 的包干等没有任何反馈。
  pluginInstall(file, { overwrite = false, onProgress } = {}) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', `/api/plugins/install${overwrite ? '?overwrite=1' : ''}`);
      xhr.setRequestHeader('Content-Type', 'application/zip');
      xhr.upload.onprogress = (e) => {
        if (onProgress && e.lengthComputable && e.total > 0) onProgress(Math.min(1, e.loaded / e.total));
      };
      xhr.onload = () => {
        let data = null;
        try { data = JSON.parse(xhr.responseText); } catch { /* 非 JSON 响应（如 413 的纯文本） */ }
        if (xhr.status >= 200 && xhr.status < 300) return resolve(data);
        const e = new Error(data?.error || `请求失败（${xhr.status}）`);
        e.status = xhr.status;
        e.code = data?.code;
        // 409 的结构化字段（id / version）从这里取，不解析文案
        e.body = data;
        if (xhr.status === 401) e.auth = true;
        reject(e);
      };
      xhr.onerror = () => reject(new Error('网络错误：上传失败（无法连接服务器）'));
      xhr.onabort = () => reject(new Error('上传已取消'));
      xhr.ontimeout = () => reject(new Error('上传超时：服务器没有响应'));
      xhr.send(file);
    });
  },
  // 卸载：删插件目录 + 该插件的私有数据（服务端幂等）
  pluginDelete: (id) => request(`/api/plugins/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // 磁盘 / 任务 / 压缩
  disk: () => request('/api/disk'),
  jobs: () => request('/api/jobs'),
  archiveCreate: (data) => post('/api/archive/create', data),
  archiveExtract: (data) => post('/api/archive/extract', data),
  archiveList: (path) => request(`/api/archive/list?path=${encodeURIComponent(path)}`),

  // 分享（管理端）
  shares: () => request('/api/shares'),
  shareCreate: (data) => post('/api/shares', data),
  shareUpdate: (id, data) => request(`/api/shares/${id}`, { method: 'PATCH', body: data }),
  shareDelete: (id) => request(`/api/shares/${id}`, { method: 'DELETE' }),
  sharesCleanup: () => post('/api/shares/cleanup'),
};
