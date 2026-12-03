// 桌面与「文件」窗口共用的文件操作。
// 桌面改为直接呈现主目录后，两处需要的能力完全一致，集中在这里避免行为分叉。
import {
  bus, notify, setClipboard, openWindow, openFile, promptDialog, confirmDialog, focusWindow,
  getState, setState, basename, dirname, joinPath, fileCat, extname, TEXT_EDITABLE,
} from './store.js';import { api } from './api.js';
import { addUploads, pickFiles } from './transfers.js';
import { resolveConflictPolicy } from './conflicts.js';
import {
  PLUGIN_WINDOW, pluginAppsForExt, defaultPluginForExt, pluginAppById,
} from './apps/registry.jsx';

// ---------- 新建 / 上传 ----------

// 新建文件夹 / 空白文件；返回创建后的路径，取消或失败返回 null
// dir = 文件夹；file / md / json = 空文件（默认名不同，建完由调用方决定是否开编辑器）
const NEW_FILE_PRESET = {
  file: { title: '新建空白文件', placeholder: '文件名称.md' },
  md: { title: '新建 Markdown 文档', placeholder: '未命名.md', value: '未命名.md' },
  json: { title: '新建 JSON 文档', placeholder: '未命名.json', value: '未命名.json' },
};

export async function createItem(cwd, kind) {
  const isDir = kind === 'dir';
  const preset = NEW_FILE_PRESET[kind] || NEW_FILE_PRESET.file;
  const v = await promptDialog({
    title: isDir ? '新建文件夹' : preset.title,
    fields: [{
      key: 'name', label: '名称', required: true, autofocus: true,
      placeholder: isDir ? '文件夹名称' : preset.placeholder,
      ...(preset.value ? { value: preset.value } : null),
    }],
  });
  if (!v?.name) return null;
  const p = joinPath(cwd, v.name);
  try {
    if (isDir) await api.mkdir(p); else await api.touch(p);
  } catch (e) {
    notify({ type: 'error', title: '创建失败', body: e.message });
    return null;
  }
  bus.emit('fs:changed', cwd);
  return p;
}

// 系统文件选择器上传
export const uploadTo = (cwd, folder = false) => pickFiles(cwd, folder);

// 拖入的文件直接进上传队列
export function uploadDropped(cwd, files, keepRelative = false) {
  return addUploads(files, cwd, (f) => (keepRelative ? (f.webkitRelativePath || f.name) : ''));
}

// ---------- 剪贴板 ----------

export const copyToClipboard = (paths, cwd) => setClipboard('copy', paths, cwd);
export const cutToClipboard = (paths, cwd) => setClipboard('cut', paths, cwd);

// 粘贴：先按目标目录里的同名项目问一次（替换 / 保留两者 / 取消），再带着策略发请求。
// SHELL-26：旧实现静默生成「xxx(1)」，用户既不知道重名，也没法选择覆盖。
export async function pasteInto(cwd) {
  const cb = getState().clipboard;
  if (!cb) return false;
  const names = cb.paths.map((p) => basename(p));
  const choice = await resolveConflictPolicy(cwd, names, {
    title: cb.mode === 'cut' ? '移动同名项目' : '粘贴同名项目',
    verb: cb.mode === 'cut' ? '移动' : '粘贴',
  });
  if (choice === null) return false; // 取消：源与目标都不动
  const policy = choice === 'replace' ? 'overwrite' : 'rename';
  // 「替换」时同目录内的复制/移动没有可替换的对象（源就是目标），逐项跳过：
  // 否则复制会被服务端当「复制到自身目录」另存一份 (1)，和用户选的「替换」相反。
  const paths = policy === 'overwrite'
    ? cb.paths.filter((p) => dirname(p) !== cwd)
    : cb.paths;
  try {
    if (!paths.length) {
      notify({ type: 'info', title: '无需替换', body: '选中的项目已经在目标文件夹里' });
      if (cb.mode === 'cut') setClipboard(null);
      return true;
    }
    const r = cb.mode === 'copy'
      ? await api.copy(paths, cwd, policy)
      : await api.move(paths, cwd, policy);
    const results = Array.isArray(r?.results) ? r.results : [];
    const errors = results.filter((x) => x.action === 'error');
    if (errors.length) {
      notify({
        type: 'error',
        title: `粘贴有 ${errors.length} 项失败`,
        body: errors.slice(0, 3).map((x) => `${x.name}：${x.error || '未知错误'}`).join('；'),
      });
    } else if (policy === 'overwrite') {
      notify({ type: 'success', title: '已替换同名项目', body: `${results.length || paths.length} 项已覆盖` });
    }
    if (cb.mode === 'cut' && !errors.length) setClipboard(null);
    bus.emit('fs:changed', cwd);
    bus.emit('fs:changed', cb.cwd);
    return !errors.length;
  } catch (e) {
    notify({ type: 'error', title: '粘贴失败', body: e.message });
    return false;
  }
}

// ---------- 删除 / 重命名 ----------

/**
 * 汇总报告「移入回收站」的部分失败（服务端返回 failed:[{path,error}]）。
 * - 字段不存在或为空（旧服务端 / 全部成功）→ 什么也不做，保持原有行为；
 * - 有失败 → 只弹一条汇总提示，按原因去重合并（不要一个文件一条）。
 */
export function reportTrashFailed(result) {
  const failed = Array.isArray(result?.failed) ? result.failed : [];
  if (!failed.length) return;
  const reasons = [...new Set(failed.map((f) => String(f?.error || '').trim()).filter(Boolean))];
  const unit = failed.length === 1 ? '该文件' : `${failed.length} 个文件`;
  notify({
    type: 'error',
    title: failed.length === 1 ? '未能移入回收站' : '部分文件未能移入回收站',
    body: `${unit}未能移入回收站${reasons.length ? `：${reasons.join('；')}` : ''}`,
  });
}

// ---------- 回收站徽标 ----------
// 服务端 /fs/trash、/fs/trash/restore、/fs/trash/delete 的响应里本来就带 trashCount，
// 直接用它更新桌面徽标：操作完成即刻 +1 / -1，不必等 App.jsx 那 30s 轮询，也不多发请求。
// 只有拿不到该字段（旧服务端）时才补一次 /fs/trash/count，且并发请求合并成一条。
let trashCountInflight = null;
export function syncTrashCount(result) {
  if (result && Number.isFinite(result.trashCount)) {
    setState({ trashCount: Math.max(0, result.trashCount) });
    return Promise.resolve();
  }
  if (trashCountInflight) return trashCountInflight;
  trashCountInflight = api.trashCount()
    .then((r) => setState({ trashCount: Math.max(0, Number(r?.count) || 0) }))
    .catch(() => {})
    .finally(() => { trashCountInflight = null; });
  return trashCountInflight;
}

// 移入回收站（paths 与 names 一一对应，names 只用于确认文案）
export async function trashItems(paths, names) {
  if (!paths.length) return false;
  const ok = await confirmDialog({
    title: '移入回收站',
    message: names.length === 1
      ? `要将“${names[0]}”移入回收站吗？`
      : `要将选中的 ${names.length} 项移入回收站吗？`,
    okText: '移入回收站',
  });
  if (!ok) return false;
  try {
    const r = await api.trash(paths);
    reportTrashFailed(r);
    syncTrashCount(r);
    bus.emit('fs:changed', dirname(paths[0]));
    bus.emit('fs:changed', '__trash__');
    return true;
  } catch (e) {
    notify({ type: 'error', title: '删除失败', body: e.message });
    return false;
  }
}

export async function renameItem(path, newName) {
  if (!newName) return false;
  try {
    await api.rename(path, newName);
    bus.emit('fs:changed', dirname(path));
    return true;
  } catch (e) {
    notify({ type: 'error', title: '重命名失败', body: e.message });
    return false;
  }
}

// ---------- 下载 / 压缩 ----------

export function downloadItem(path) {
  const a = document.createElement('a');
  a.href = api.downloadUrl(path);
  a.download = '';
  a.click();
}

export function downloadItems(paths) {
  const a = document.createElement('a');
  a.href = api.zipUrl(paths);
  a.download = '';
  a.click();
  notify({ type: 'info', title: '开始打包下载', body: `${paths.length} 项，浏览器将下载 zip 文件` });
}

export async function compressItems(paths, destDir) {
  const v = await promptDialog({
    title: '压缩',
    wide: true,
    fields: [
      { key: 'format', label: '格式', type: 'select', value: 'zip', options: [{ value: 'zip', label: 'zip' }, { value: 'tar.gz', label: 'tar.gz' }, { value: 'tar', label: 'tar' }] },
      { key: 'name', label: '文件名（不含扩展名）', value: basename(paths[0]) || 'archive' },
    ],
    okText: '开始压缩',
  });
  if (!v) return false;
  try {
    await api.archiveCreate({ paths, format: v.format, destDir, name: v.name || 'archive' });
    notify({ type: 'info', title: '压缩任务已开始', body: '进度可在传输窗口查看' });
    openWindow('transfers');
    return true;
  } catch (e) {
    notify({ type: 'error', title: '压缩失败', body: e.message });
    return false;
  }
}

// 压缩包基名（去掉 .zip / .tar.gz / …）：与 server/src/media.js 的解压目标命名同一口径
const ARCHIVE_EXT_RE = /\.(zip|tar\.gz|tgz|tar\.bz2|tar\.xz|tar|gz|bz2|xz|7z|rar)$/i;
export const archiveBaseName = (p) => basename(p).replace(ARCHIVE_EXT_RE, '');

// 解压会碰到哪些同名项：解压到子目录 = 那个目录本身；解压到当前目录 = 包内顶层条目。
// 列不出条目时（7z/rar 依赖系统工具、或包已损坏）返回 null —— 不擅自拦，交给服务端默认策略。
async function archiveTopNames(path) {
  const ext = extname(path);
  if (['gz', 'bz2', 'xz'].includes(ext)) return [basename(path).replace(new RegExp(`\\.${ext}$`, 'i'), '')];
  if (['7z', 'rar'].includes(ext)) return null;
  try {
    const r = await api.archiveList(path);
    const names = new Set();
    for (const e of r?.entries || []) {
      const top = String(e.name || '').replace(/^\/+/, '').split('/')[0];
      if (top) names.add(top);
    }
    return [...names];
  } catch { return null; }
}

export async function extractItem(path, destDir) {
  const v = await promptDialog({
    title: `解压 ${basename(path)}`,
    wide: true,
    fields: [
      { key: 'destDir', label: '解压到（目录）', value: destDir },
      { key: 'intoSubdir', label: '解压到以包名命名的子目录', type: 'checkbox', value: true },
    ],
    okText: '开始解压',
  });
  if (!v) return false;
  const intoSubdir = !!v.intoSubdir;
  const parent = v.destDir || destDir;
  // SHELL-26 解压路径：与粘贴/上传共用同一个「取消 / 保留两者 / 替换」确认框与文案。
  const names = intoSubdir ? [archiveBaseName(path)] : await archiveTopNames(path);
  let conflictPolicy = 'overwrite';
  if (names && names.length) {
    const choice = await resolveConflictPolicy(parent, names, { title: '解压同名项目', verb: '解压' });
    if (choice === null) return false; // 取消：不发起任务，目标目录与压缩包都不动
    conflictPolicy = choice === 'replace' ? 'overwrite' : 'rename';
  }
  try {
    await api.archiveExtract({ path, destDir: parent, intoSubdir, conflictPolicy });
    notify({ type: 'info', title: '解压任务已开始', body: '进度可在传输窗口查看' });
    openWindow('transfers');
    return true;
  } catch (e) {
    notify({ type: 'error', title: '解压失败', body: e.message });
    return false;
  }
}

// ---------- 分享 / 路径 ----------

// 分享只支持普通文件；目录与软链接提前给出可读原因，不用等后端报错
// （返回空字符串表示可以分享）
export function shareBlockReason(entry) {
  if (!entry) return '';
  if (entry.type === 'dir') return '文件夹暂不支持分享，请先压缩成压缩包';
  if (entry.type === 'symlink' || entry.type === 'broken' || entry.target) return '软链接不能分享';
  return '';
}

export async function shareItem(path, name, entry) {
  const blocked = shareBlockReason(entry);
  if (blocked) {
    notify({ type: 'error', title: '无法分享', body: blocked });
    return false;
  }
  const v = await promptDialog({
    title: `分享“${name}”`,
    wide: true,
    fields: [
      { key: 'expiresIn', label: '有效期', type: 'select', value: '604800', options: [
        { value: '3600', label: '1 小时' }, { value: '86400', label: '1 天' }, { value: '604800', label: '7 天' },
        { value: '2592000', label: '30 天' }, { value: '', label: '永久' },
      ] },
      { key: 'password', label: '访问密码（可选）', type: 'text' },
      { key: 'allowDownload', label: '允许下载', type: 'checkbox', value: true },
      { key: 'maxDownloads', label: '下载次数上限（可选）', type: 'number' },
      { key: 'note', label: '备注（可选）', type: 'text' },
    ],
    okText: '创建分享',
  });
  if (!v) return false;
  try {
    const r = await api.shareCreate({
      path,
      expiresIn: v.expiresIn || null,
      password: v.password || null,
      allowDownload: !!v.allowDownload,
      maxDownloads: v.maxDownloads || null,
      note: v.note,
    });
    const url = `${location.origin}/s/${r.share.token}`;
    navigator.clipboard?.writeText(url).catch(() => {});
    notify({ type: 'success', title: '分享链接已创建并复制', body: url });
    return true;
  } catch (e) {
    notify({ type: 'error', title: '创建分享失败', body: e.message });
    return false;
  }
}

export function copyPathText(path) {
  navigator.clipboard?.writeText('/' + path)
    .then(() => notify({ title: '路径已复制' }))
    .catch(() => {});
}

// ---------- 打开 ----------

// 文件名的扩展名（带点、小写）：'note.md' → '.md'；没有扩展名 / 只有前导点的文件名 → ''
const extOf = (relOrName) => {
  const e = extname(relOrName);
  return e ? `.${e}` : '';
};

/**
 * 用插件打开一个文件（文件关联 / 「打开方式 ▸ 用插件打开」共用）。
 * 宿主给 PluginWindow 的只有 {pluginId, fileRel}，插件自己用 fs.readText(file.rel) 读内容。
 * 同一插件 + 同一文件已经开着 → 只聚焦，不叠第二个窗口（一个文件一个窗口）。
 */
export function openWithPlugin(pluginId, fileRel) {
  const st = getState();
  const rel = String(fileRel || '');
  const app = pluginAppById(st.plugins, pluginId);
  if (!app) {
    notify({ type: 'error', title: '插件不可用', body: `插件「${pluginId}」未安装或已被卸载。` });
    return null;
  }
  const existing = st.windows.find((w) => w.type === PLUGIN_WINDOW
    && w.props?.pluginId === pluginId && (w.props?.fileRel || '') === rel);
  if (existing) { focusWindow(existing.id); return existing.id; }
  api.addRecent(rel, basename(rel)).catch(() => {});
  return openWindow(PLUGIN_WINDOW, { pluginId, fileRel: rel }, {
    // 文件关联窗口的标题从第一帧就是目标文件名：不再先显示插件名、等插件 setTitle 再改
    title: rel ? basename(rel) : app.name,
    size: app.size,
    // 窗口身份 = 插件 + 文件：换一个文件就是另一个窗口，不会被 multi:false 误判成「同一个」
    match: (w) => w.props?.pluginId === pluginId && (w.props?.fileRel || '') === rel,
    geomKey: app.geomKey,
  });
}

// 双击文件的默认程序：声明了 defaultFor 且没有冲突的插件优先，否则走「打开方式」选择器 / 内置。
// 冲突（多个插件抢同一个扩展名）时返回 null —— 宁可不默认，也不猜。
const defaultPluginFor = (path) => {
  const hit = defaultPluginForExt(getState().plugins, extOf(path));
  return hit && !hit.conflict ? hit.app : null;
};

// 内置程序的可读名字（选择器里的第一项）：与 openFile 的分流规则一致
const builtinOpenerLabel = (name) => (TEXT_EDITABLE(name) ? '内置：文本编辑' : '内置：预览');

/**
 * 双击一个文件的**唯一入口**（桌面图标 / 文件管理器窗口 / 「最近」都走这里）。
 * 三条分支与 docs/plugins.md §2.1 一一对应：
 *   1. 有唯一默认插件（defaultFor）→ 直接进插件；
 *   2. 有候选（fileTypes 命中）但没有默认（含多插件抢 defaultFor）→ 弹「打开方式」选择器，
 *      内置项永远在第一位且是默认选中项（用户直接回车还是改造前那个行为）；
 *   3. 没候选 → 内置分流，与安装插件前完全一致。
 * 返回 'plugin' | 'builtin' | 'cancel'（供自测断言）。
 */
export async function openWithDefault(path, name = basename(path)) {
  const def = defaultPluginFor(path);
  if (def) {
    openWithPlugin(def.pluginId, path);
    return 'plugin';
  }
  const apps = pluginAppsForExt(getState().plugins, extOf(path));
  if (!apps.length) {
    await openFile(path, name);
    return 'builtin';
  }
  const options = [
    { value: 'builtin', label: builtinOpenerLabel(name) },
    ...apps.map((a) => ({ value: `plugin:${a.pluginId}`, label: `${a.name}（插件）` })),
  ];
  const v = await promptDialog({
    title: '打开方式',
    message: `选择用什么打开“${name}”`,
    fields: [{ key: 'app', label: '打开方式', type: 'select', value: 'builtin', options }],
    okText: '打开',
  });
  if (!v) return 'cancel';
  if (v.app === 'builtin' || !String(v.app).startsWith('plugin:')) {
    await openFile(path, name);
    return 'builtin';
  }
  openWithPlugin(String(v.app).slice('plugin:'.length), path);
  return 'plugin';
}

// 文件夹打开「文件」窗口；文件按类型分流：插件默认关联 → 插件 / 选择器，否则编辑器 / 预览
export function openEntry(entry, cwd) {
  const path = joinPath(cwd, entry.name);
  if (entry.type === 'dir') {
    openWindow('finder', { cwd: path });
    return;
  }
  return openWithDefault(path, entry.name);
}

// 是否为可解压的归档包
export const isArchive = (entry) => entry.type !== 'dir' && fileCat(entry.name) === 'archive';

// ---------- 打开方式 ▸ ----------

// 内置编辑器的入口守卫。
// 背景：`用编辑器打开` 以前直接 openWindow('editor')，绕过 openFile 里的 TEXT_EDITABLE 分流；
// 于是一个 512KB 的 .zip 会被当文本读进来，CodeMirror + markdown 解析器对着一条 512K 字符的
// 「行」死循环 —— 页面直接 wedge（双击 .zip 走预览是正常的，所以只有这条路卡）。
// 现在：非文本扩展名一律不进编辑器，给 toast + 可测标记 <html data-editor-block>。
//
// 二次加固（2026-12 UI 审计 APPS-01）：扩展名会撒谎（PNG 改名成 .txt 照样混进来），
// 所以真正的类型判定在服务端按魔数做（/api/fs/read 返回 binary），编辑器自己不挂
// CodeMirror、不给保存；这里只负责拦住「明显不是文本」的入口，让用户当场得到提示。
// 返回 true = 已开编辑器，false = 已拦截。
const markEditorBlock = (reason, name) => {
  if (typeof document === 'undefined') return;
  const de = document.documentElement.dataset;
  de.editorBlock = reason;
  de.editorBlockName = name || '';
};
const clearEditorBlock = () => {
  if (typeof document === 'undefined') return;
  const de = document.documentElement.dataset;
  delete de.editorBlock;
  delete de.editorBlockName;
};

export function openInEditor(path, name = basename(path)) {
  if (!TEXT_EDITABLE(name)) {
    const ext = extname(name) || '(无扩展名)';
    markEditorBlock('non-text', name);
    notify({
      type: 'warning',
      title: `已拦截：${name} 不是文本文件`,
      body: `.${ext} 是二进制/非文本文件，不能在文本编辑器里打开（只会显示乱码，保存还会破坏原文件）。请用预览查看，或下载后处理。`,
    });
    return false;
  }
  clearEditorBlock();
  openWindow('editor', { path, name });
  return true;
}

// 桌面图标右键与文件资源管理器条目右键共用这一份，两处的集合才不会分叉
// （docs §1.5：用编辑器打开 / 用预览打开 / 在终端中打开（目录））。
// 装了声明 fileTypes 的插件时，插件候选追加在末尾（「用「插件名」打开」）。
// siblings：预览窗口左右切换用的同批文件；不传则只预览这一个。
export function openWithItems(path, entry, { siblings = [] } = {}) {
  if (entry?.type === 'dir') {
    return [{ label: '在终端中打开', action: () => openWindow('terminal', { cwd: path }) }];
  }
  const list = siblings.length ? siblings : [path];
  const items = [
    { label: '用编辑器打开', action: () => openInEditor(path, basename(path)) },
    {
      label: '用预览打开',
      action: () => openWindow('preview', { path, siblings: list, index: Math.max(0, list.indexOf(path)) }),
    },
  ];
  // 插件关联：只有声明了 fileTypes（且包含该扩展名）的插件才出现在这里；
  // 没有 fileTypes 的插件永远不会是「打开方式」候选
  const apps = pluginAppsForExt(getState().plugins, extOf(path));
  for (const app of apps) {
    items.push({ label: `用「${app.name}」打开`, action: () => openWithPlugin(app.pluginId, path) });
  }
  return items;
}

// ---------- 「最近」里的过期记录 ----------
// api.recents() 是历史记录：文件被删 / 改名后条目还在，点进去才失败。
// 服务端不改，所以前端只补「用户点击」这一下：先确认条目还在（一次目录列举，
// 200 就是父目录健在），还在就照常打开、不在才剔除 —— 绝不为列表里的每条记录
// 预发请求，那会把列表加载变成 N 次往返。
// 用 list（而非 stat）：文件已删时 stat 会回 500，list 只是少一个条目，
// 不会在控制台留一条吓人的报错。
const deadRecents = new Set();

// 已被判定不存在的最近记录（虚拟路径集合，仅本次会话有效）
export const isDeadRecent = (path) => deadRecents.has(path);

// 载入「最近」时过滤掉已判定失效的条目
export const dropDeadRecents = (items = []) => (items || []).filter((x) => !deadRecents.has(x.path));

function markRecentMissing(item) {
  deadRecents.add(item.path);
  notify({
    type: 'warn',
    title: '文件已不在了',
    body: `「${item.name}」可能已被删除或移动，已从「最近」中移除。`,
    ms: 6000,
  });
  return 'missing';
}

// 点击「最近」条目：返回 'opened' | 'missing'（已剔除，调用方应从列表移除）| 'failed'
export async function openRecentItem(item) {
  const parent = dirname(item.path);
  const name = basename(item.path) || item.name;
  let hit = null;
  try {
    const r = await api.list(parent);
    hit = (r?.entries || []).find((e) => e.name === name) || null;
  } catch (e) {
    // 连父目录都不在了（404 / ENOENT）：同样算记录失效
    if (e?.status === 404 || e?.code === 'ENOENT') return markRecentMissing(item);
    // 网络 / 权限等临时问题：友好提示，但不把记录删掉（文件可能还在）
    notify({ type: 'warn', title: '暂时打不开', body: e?.message || '请稍后重试。', ms: 6000 });
    return 'failed';
  }
  if (!hit) return markRecentMissing(item);
  if (hit.type === 'dir') openWindow('finder', { cwd: item.path });
  else await openWithDefault(item.path, item.name); // 与双击同一套默认程序规则
  return 'opened';
}
