import React, { useEffect, useState, useRef, useCallback } from 'react';
import {
  useStore, getState, bus, openWindow,
  confirmDialog, notify, setClipboard, setWindowTitle, updateWindowProps,
  setState, setFinderSel, basename, dirname, joinPath,
} from '../store.js';
import { api } from '../api.js';
import { addUploads, pickFiles, uploadStats } from '../transfers.js';
import {
  createItem, uploadTo, copyToClipboard, cutToClipboard, pasteInto, trashItems, renameItem,
  downloadItem, downloadItems, compressItems, extractItem, shareItem, shareBlockReason, copyPathText, isArchive,
  syncTrashCount, openWithItems, openRecentItem, dropDeadRecents, openWithDefault,
} from '../fsops.js';
import FinderToolbar from './finder/FinderToolbar.jsx';
import FinderSidebar from './finder/FinderSidebar.jsx';
import FinderIconView from './finder/FinderIconView.jsx';
import FinderListView from './finder/FinderListView.jsx';
import FinderMenu from './finder/FinderMenu.jsx';
import { resolveConflictPolicy } from '../conflicts.js';
import EmptyState from '../components/EmptyState.jsx';
import ErrorBanner from '../components/ErrorBanner.jsx';
import { fmSize } from './finder/fmFormat.js';
import {
  IconDownload, IconCut, IconCopy, IconPaste, IconRename, IconDelete, IconInfo, IconShare,
  IconUpload, IconRefresh, IconSearchEmpty, IconClock, IconBin, IconFolderOutline,
  IconFolderOpen, IconTerminal, IconTrashX, IconRestoreItem, IconEye, IconEyeOff, IconSort,
  IconOpenWith, IconArchive, IconArchiveExtract, IconNewFolder, IconNewFile, IconNewMd, IconNewJson, IconEditor,
  IconSortAZ, IconSortSize, IconSortTime, IconSortAsc, IconArrowDown,
  IconViewGrid, IconViewList,
} from './finder/FinderIcons.jsx';

export default function Finder({ win }) {
  const s = useStore();
  const clipboard = s.clipboard;
  const winIsTrash = !!win.props.trash;
  const [cwd, setCwd] = useState(winIsTrash ? '__trash__' : (win.props.cwd || ''));
  const [history, setHistory] = useState([winIsTrash ? '__trash__' : (win.props.cwd || '')]);
  const [hIdx, setHIdx] = useState(0);
  const [entries, setEntries] = useState(null);
  const [sel, setSel] = useState(new Set());
  const [anchor, setAnchor] = useState(null);
  const [view, setView] = useState(win.props.view || 'icon');
  const [showHidden, setShowHidden] = useState(!!win.props.showHidden);
  const [query, setQuery] = useState('');
  const [searchMode, setSearchMode] = useState(false);
  const [sort, setSort] = useState({ key: 'name', asc: true });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [free, setFree] = useState(null);
  const [total, setTotal] = useState(null);
  const [pathEditing, setPathEditing] = useState(false);
  const [pathError, setPathError] = useState('');
  const [renaming, setRenaming] = useState(null);
  const [marquee, setMarquee] = useState(null);
  const [recents, setRecents] = useState([]);
  const [recentMode, setRecentMode] = useState(false);
  const [menu, setMenu] = useState(null);
  const containerRef = useRef(null);
  const bodyRef = useRef(null);
  const selRef = useRef(sel);
  selRef.current = sel;
  const menuIdRef = useRef(0);
  const openMenu = (items, opts = {}) => {
    // 菜单一律夹在工具栏下方：素材上翻时不得盖住工具栏（见 FinderMenu 的 max-height + 内部滚动）。
    // 锚定在按钮上的菜单本来就在工具栏下方，这个下限对它们无副作用。
    const bar = containerRef.current?.querySelector('.finder-toolbar');
    const minY = bar ? Math.round(bar.getBoundingClientRect().bottom) + 4 : 0;
    // 下边界也夹在窗口内：FinderMenu 渲染在 .finder-clip（overflow:hidden）里，
    // 菜单一旦超出窗口底部就会被裁掉；行高 36 后更高的子菜单更容易踩到，用 maxY 锁高度 + 面板内滚动。
    const maxY = containerRef.current
      ? Math.round(containerRef.current.getBoundingClientRect().bottom) - 8
      : window.innerHeight - 8;
    setMenu({ id: ++menuIdRef.current, items, x: opts.x, y: opts.y, anchor: opts.anchor || null, minY, maxY });
  };
  const closeMenu = () => setMenu(null);
  // 「是否处于回收站视图」：仅跟随当前目录。回收站窗口初始 cwd 即 __trash__，
  // 导航离开（主目录/最近等）后自动退出；「最近」是虚拟视图，不算回收站
  const isTrash = !recentMode && cwd === '__trash__';

  // 窗口标题与菜单状态：标题栏显示当前目录名（「最近」是虚拟视图，保留原名）
  useEffect(() => {
    const title = recentMode ? '最近' : isTrash ? '回收站' : (cwd === '' ? '主目录' : basename(cwd));
    const titleIcon = recentMode ? 'recent' : isTrash ? 'trash' : (cwd === '' ? 'home' : 'folder');
    setWindowTitle(win.id, title);
    // pasteBlocked 供全局粘贴上传判断目标目录：虚拟视图/回收站不允许写入
    const pasteBlocked = recentMode ? '最近使用' : searchMode ? '搜索结果' : isTrash ? '回收站' : null;
    updateWindowProps(win.id, { view, showHidden, cwd, pasteBlocked, titleIcon });
  }, [cwd, isTrash, searchMode, query, view, showHidden, recentMode]);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const dir = currentRef.current;
      if (dir === '__trash__') {
        const r = await api.trashList();
        setEntries(r.entries.map((e) => ({ name: e.name, type: e.type, size: e.size, mtimeMs: e.mtimeMs, trashId: e.id })));
        setFree(null);
      } else if (recentRef.current) {
        const r = await api.recents();
        // 已判定失效（文件被删 / 改名）的记录不再出现；正常条目不改一发请求
        setEntries(dropDeadRecents(r.items).map((x) => ({ name: x.name, type: 'file', size: 0, mtimeMs: x.at, path: x.path, isRecent: true })));
        setFree(null);
      } else if (searchRef.current && queryRef.current) {
        const r = await api.search(dir, queryRef.current);
        setEntries(r.results.map((x) => ({ name: x.name, type: x.type, size: x.size, mtimeMs: x.mtimeMs, path: x.rel })));
        setFree(null);
        setTotal(null);
      } else {
        const r = await api.list(dir);
        setEntries(r.entries);
        setFree(r.free);
        setTotal(r.total);
      }
    } catch (e) {
      setError(e.message);
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }, []);
  const currentRef = useRef(cwd);
  currentRef.current = recentMode ? '__recent__' : cwd;
  const recentRef = useRef(false);
  recentRef.current = recentMode;
  const searchRef = useRef(false);
  searchRef.current = searchMode;
  const queryRef = useRef(query);
  queryRef.current = query;

  useEffect(() => { load(); }, [cwd, searchMode, query, recentMode]);

  // 侧边栏数据
  useEffect(() => {
    api.recents().then((r) => setRecents(r.items)).catch(() => {});
    // 磁盘信息喂给任务栏托盘/磁盘窗口，侧边栏不再展示挂载点（「位置」分组已移除）
    api.disk().then((d) => setState({ disk: d.mounts })).catch(() => {});
  }, []);

  // 文件系统变更 → 刷新
  useEffect(() => bus.on('fs:changed', (dir) => {
    if (dir === '__trash__') { if (currentRef.current === '__trash__') load(); return; }
    if (recentMode || searchMode) return;
    if (dir === cwd || cwd === '' || (dir && (cwd === dir || cwd.startsWith(dir + '/')))) load();
  }), [cwd, searchMode, recentMode, load]);

  // 选择集跟随条目：文件被删 / 被移走 / 回收站被清空后，旧名字不能继续占着「已选择 N 个」。
  // （APPS-15：清空回收站后状态栏还写着「已选择 1 个」，按钮也还可点）
  useEffect(() => {
    if (!entries) return;
    setSel((prev) => {
      if (!prev.size) return prev;
      const names = new Set(entries.map((e) => e.name));
      const next = new Set([...prev].filter((n) => names.has(n)));
      return next.size === prev.size ? prev : next;
    });
  }, [entries]);

  // 菜单动作
  // 这里不能只依赖 win.id：Finder 导航时组件不重挂载，固定依赖会让 act 闭包
  // 永远拿到打开窗口时的 cwd，导致菜单“粘贴”把文件放回复制时的源目录。
  useEffect(() => bus.on('win-action', ({ windowId, action, arg }) => {
    if (windowId !== win.id) return;
    act(action, arg);
  }));

  // F3 / F5 / Alt+←→↑ / Ctrl+L / Enter / Alt+Enter 已统一由桌面壳的全局 keydown 派发到
  // win-action（见 desktop/Desktop.jsx §3.2），窗口内不再重复挂监听，避免同一次按键执行两次。

  // 选择状态上报（外壳级选择操作 / 后续预览窗格）：上报完整相对路径而不是裸文件名，
  // 否则在子文件夹按空格会请求 /api/fs/stat?path=1.jpg 这类不存在的路径。
  useEffect(() => {
    const paths = [...sel]
      .map((name) => entries?.find((e) => e.name === name))
      .filter((e) => e && e.type !== 'dir' && !e.trashId)
      .map((e) => e.path || joinPath(cwd, e.name));
    setFinderSel(win.id, paths);
  }, [sel, entries, cwd, win.id]);

  function visibleNames() { return visible().map((e) => e.name); }

  function act(action, arg) {
    const st = getState();
    const selNames = [...selRef.current];
    const selPaths = selNames.map((n) => joinPath(cwd, n));
    const selectedEntries = entries?.filter((e) => selRef.current.has(e.name)) || [];
    switch (action) {
      case 'newFolder': return newItem('dir');
      case 'newFile': return newItem('file');
      case 'newMd': return newItem('md');
      case 'newJson': return newItem('json');
      case 'uploadFile': return pickUpload(false);
      case 'uploadFolder': return pickUpload(true);
      case 'openTerminal': return openWindow('terminal', { cwd: isTrash ? '' : cwd });
      case 'copy': if (!isTrash && selPaths.length) copyToClipboard(selPaths, cwd); return;
      case 'cut': if (!isTrash && selPaths.length) cutToClipboard(selPaths, cwd); return;
      case 'paste': return paste();
      // 命令栏「粘贴 ▾ › 粘贴为副本」：复制模式下的内部剪贴板再复制一份
      case 'pasteCopy': return pasteCopy();
      // 命令栏「粘贴 ▾ › 清空剪贴板」：原顶栏「编辑」菜单的 __clearClipboard 在这里的落点
      case 'clearClipboard': return setClipboard(null);
      case 'selectAll': return setSel(new Set(visibleNames()));
      case 'clearSel': return setSel(new Set());
      case 'rename': if (selectedEntries[0]) setRenaming(selectedEntries[0].name); return;
      case 'trash': return trashSelected();
      case 'viewIcon': setView('icon'); return;
      case 'viewList': setView('list'); return;
      case 'toggleHidden': setShowHidden((v) => !v); return;
      case 'refresh': return load();
      case 'focus-search': {
        setTimeout(() => containerRef.current?.querySelector('.finder-search input')?.focus(), 0);
        return;
      }
      case 'goHome': return navigate(st.homeRel || '');
      case 'goRoot': return navigate('');
      case 'goTrash': return navigate('__trash__');
      case 'goParent': return navigate(dirname(cwd));
      case 'goFolder': return startPathEdit();
      case 'download': if (selPaths.length === 1 && selectedEntries[0]?.type !== 'dir') downloadPath(selPaths[0]); else if (selPaths.length) downloadZip(selPaths); return;
      case 'compress': if (selPaths.length) return compressDialog(selPaths); return;
      case 'share': if (selectedEntries[0]) return shareDialog({ path: joinPath(cwd, selectedEntries[0].name), name: selectedEntries[0].name, entry: selectedEntries[0] }); return;
      // 预览窗口（旧版空格预览浮层已删除）：path/name 定位文件，siblings 供 ←/→ 切换
      case 'preview': {
        const files = selectedEntries.filter((e) => e.type !== 'dir').map((e) => joinPath(cwd, e.name));
        return openPreview(files);
      }
      // Enter：打开选中项（多选时逐个打开，与 Win11 一致）
      case 'open': {
        selectedEntries.forEach((en) => openEntry(en));
        return;
      }
      // 空格：切换当前选中项（不再触发预览）
      case 'toggleSel': return toggleCurrent();
      // Alt+Enter：属性
      case 'showInfo': {
        const one = selectedEntries.length === 1 ? selectedEntries[0] : null;
        if (one) openWindow('info', { path: one.path || joinPath(cwd, one.name) });
        return;
      }
      // Alt+← / →：目录历史后退 / 前进
      case 'goBack': return back();
      case 'goForward': return fwd();
      case 'emptyTrash': return emptyTrash();
      case 'restore': return restoreSelected();
      default: return;
    }
  }

  // ---------- 导航 ----------
  function navigate(dir) {
    setRecentMode(false);
    setSearchMode(false);
    setQuery('');
    setSel(new Set());
    if (dir === cwd) return load();
    setCwd(dir);
    setHistory((h) => [...h.slice(0, hIdx + 1), dir]);
    setHIdx((i) => i + 1);
  }
  const back = () => { if (hIdx > 0) { setHIdx(hIdx - 1); setRecentMode(false); setSearchMode(false); setCwd(history[hIdx - 1]); setSel(new Set()); } };
  const fwd = () => { if (hIdx < history.length - 1) { setHIdx(hIdx + 1); setRecentMode(false); setSearchMode(false); setCwd(history[hIdx + 1]); setSel(new Set()); } };

  // 面包屑编辑态（点空白 / Ctrl+L）：内联输入路径，回车跳转，路径不存在给错误提示
  function startPathEdit() { setPathError(''); setPathEditing(true); }
  function cancelPathEdit() { setPathError(''); setPathEditing(false); }
  async function commitPathEdit(text) {
    const t = String(text || '').trim();
    if (!t) { cancelPathEdit(); return; }
    if (t === '回收站') { setPathEditing(false); setPathError(''); navigate('__trash__'); return; }
    if (t === '最近') { setPathEditing(false); setPathError(''); setRecentMode(true); setCwd(''); setSel(new Set()); return; }
    let rel = t;
    if (rel === '主目录') rel = '';
    else if (rel.startsWith('主目录')) rel = rel.slice('主目录'.length).replace(/^\s*\/\s*/, '');
    rel = rel.replace(/^\/+|\/+$/g, '').replace(/\s*\/\s*/g, '/');
    if (rel) {
      try { await api.list(rel); }
      catch (e) { setPathError(`找不到「${t}」。可以输入「主目录 / 文档」这样的路径。`); return; }
    }
    setPathEditing(false); setPathError('');
    navigate(rel);
  }

  function runSearch(q) {
    setQuery(q);
    if (!q) { setSearchMode(false); return; }
    setSearchMode(true);
    setSel(new Set());
  }

  // ---------- 选择 ----------
  function clickItem(e, entry, idx) {
    const sorted = visible();
    // C9：多选修饰键只认 Ctrl（meta 不参与），Shift 连选保留
    if (e.ctrlKey) {
      setSel((s) => { const n = new Set(s); if (n.has(entry.name)) n.delete(entry.name); else n.add(entry.name); return n; });
      setAnchor(idx);
    } else if (e.shiftKey && anchor != null) {
      const [a, b] = [Math.min(anchor, idx), Math.max(anchor, idx)];
      setSel(new Set(sorted.slice(a, b + 1).map((x) => x.name)));
    } else {
      setSel(new Set([entry.name]));
      setAnchor(idx);
    }
  }

  // 橡皮筋框选
  function startMarquee(e) {
    // C10：框选修饰键只认 Ctrl
    if (e.button !== 0 || e.ctrlKey || e.target.closest('.finder-item, input, button, .rename-input')) return;
    // 点击空白处先清空选中高亮（随后若拖动框选，会按框内元素重新写入选择集）
    setSel(new Set());
    setAnchor(null);
    // 路径输入框处于编辑态时，点击列表空白区先退出编辑：
    // 下面的 preventDefault 会阻止浏览器把焦点从输入框移走（onBlur 不触发），
    // 所以这一下不拦默认行为、也不起框选，让点击自然结束编辑态。
    if (pathEditing) { cancelPathEdit(); return; }
    // 重命名输入框激活时同理：点击空白区先让输入框失焦（失焦即提交并退出），
    // 不能 preventDefault 把焦点锁在输入框里。
    if (renaming != null) {
      containerRef.current?.querySelector('.rename-input')?.blur();
      return;
    }
    // 空白处只做橡皮筋框选，别让浏览器同时启动原生文本拖选
    e.preventDefault();
    const box = bodyRef.current.getBoundingClientRect();
    const sx = e.clientX, sy = e.clientY;
    const onMove = (ev) => {
      const r = { x: Math.min(sx, ev.clientX), y: Math.min(sy, ev.clientY), w: Math.abs(ev.clientX - sx), h: Math.abs(ev.clientY - sy) };
      setMarquee({ ...r, left: r.x - box.left, top: r.y - box.top });
      const names = new Set();
      bodyRef.current.querySelectorAll('.finder-item').forEach((el) => {
        const er = el.getBoundingClientRect();
        if (er.left < r.x + r.w && er.right > r.x && er.top < r.y + r.h && er.bottom > r.y) names.add(el.dataset.name);
      });
      setSel(names);
    };
    const onUp = () => { setMarquee(null); document.removeEventListener('mousemove', onMove); document.removeEventListener('mouseup', onUp); };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  // ---------- 打开 ----------
  // 「最近」是虚拟视图：条目的真实路径存在 entry.path（而不是 cwd + 名字）
  const pathOf = (entry) => entry.path || joinPath(cwd, entry.name);

  function openEntry(entry) {
    if (entry.isRecent) return openRecent(entry);
    if (entry.trashId) return;
    if (entry.type === 'dir') {
      navigate(searchMode ? dirname(entry.path) : joinPath(cwd, entry.name));
      return;
    }
    // 文件：走与桌面双击同一份实现（defaultFor 插件 → 直接进；有候选但无默认 → 打开方式选择器；
    // 没候选 → 内置编辑器 / 预览）。判断逻辑只在 fsops.openWithDefault 里写一份。
    return openWithDefault(joinPath(cwd, entry.name), entry.name);
  }

  // 点击过期条目：只在点击这一下才发一次请求（绝不预发）。文件不在了 → 友好提示 + 从「最近」剔除
  async function openRecent(entry) {
    const r = await openRecentItem(entry);
    if (r === 'missing') setEntries((prev) => (prev || []).filter((e) => e.path !== entry.path));
  }

  // 打开预览窗口（旧版空格预览浮层已删除）：path/name 定位文件，siblings 供 ←/→ 切换
  function openPreview(paths) {
    if (!paths.length) return;
    openWindow('preview', { path: paths[0], name: basename(paths[0]), siblings: paths, index: 0 });
  }

  // 空格：切换当前项（锚点）的选中态
  function toggleCurrent() {
    const cur = anchor != null ? visible()[anchor] : null;
    if (!cur) return;
    setSel((prev) => {
      const n = new Set(prev);
      if (n.has(cur.name)) n.delete(cur.name); else n.add(cur.name);
      return n;
    });
  }

  // ---------- 新建 / 上传 / 重命名 / 剪贴板 ----------
  async function newItem(kind) {
    if (isTrash) return;
    const p = await createItem(cwd, kind);
    if (!p) return;
    // 纯文本类新文件建完直接进编辑器（文件夹不弹窗）
    if (kind !== 'dir') openWindow('editor', { path: p, name: basename(p) });
  }

  function pickUpload(folder) {
    if (isTrash) return;
    uploadTo(cwd, folder);
  }

  async function submitRename(oldName, newName) {
    setRenaming(null);
    if (!newName || newName === oldName) return;
    await renameItem(joinPath(cwd, oldName), newName);
  }

  async function paste() {
    if (isTrash) return;
    await pasteInto(cwd);
  }

  // 粘贴为副本：只对「复制」模式的内部剪贴板有意义（剪切没有副本可言）
  async function pasteCopy() {
    if (isTrash) return;
    const cb = getState().clipboard;
    if (!cb || cb.mode !== 'copy') return;
    try {
      await api.copy(cb.paths, cwd);
      bus.emit('fs:changed', cwd);
    } catch (e) {
      notify({ type: 'error', title: '粘贴失败', body: e.message });
    }
  }

  // ---------- 删除 ----------
  async function trashSelected() {
    if (isTrash || !sel.size) return;
    const names = [...sel];
    const ok = await trashItems(names.map((n) => joinPath(cwd, n)), names);
    if (ok) setSel(new Set());
  }

  async function restoreSelected() {
    if (!isTrash || !sel.size) return;
    const ids = entries.filter((e) => sel.has(e.name)).map((e) => e.trashId).filter(Boolean);
    if (!ids.length) return;
    try {
      const r = await api.trashRestore(ids);
      syncTrashCount(r);
      setSel(new Set());
      // 还原后不再逼用户去别处确认「好了没有」：给一条计数明确的 Toast
      notify({ type: 'success', title: '已放回原处', body: `${ids.length} 个项目已还原` });
      bus.emit('fs:changed', '__trash__');
    } catch (e) { notify({ type: 'error', title: '放回原处失败', body: e.message }); }
  }

  async function deleteForeverSelected() {
    if (!isTrash || !sel.size) return;
    const ids = entries.filter((e) => sel.has(e.name)).map((e) => e.trashId).filter(Boolean);
    if (!ids.length) return;
    const ok = await confirmDialog({ title: '彻底删除', message: `将彻底删除选中的 ${ids.length} 项，不可恢复。`, danger: true, okText: '删除' });
    if (!ok) return;
    try {
      const r = await api.trashDelete(ids);
      syncTrashCount(r);
      setSel(new Set());
      notify({ type: 'success', title: '已彻底删除', body: `${ids.length} 个项目已删除，不可恢复` });
      bus.emit('fs:changed', '__trash__');
    } catch (e) { notify({ type: 'error', title: '彻底删除失败', body: e.message }); }
  }

  async function emptyTrash() {
    if (!isTrash) return;
    const n = entries?.length || 0;
    const ok = await confirmDialog({ title: '清空回收站', message: `将彻底删除回收站中的全部 ${n} 项，不可恢复。`, danger: true, okText: '清空' });
    if (!ok) return;
    try {
      await api.trashEmpty();
      setState({ trashCount: 0 });
      // 条目没了，选择集必须同时清空：否则 0 项时仍显示「已选择 1 个」且按钮可点
      setSel(new Set());
      notify({ type: 'success', title: '回收站已清空', body: n ? `${n} 个项目已彻底删除` : '回收站已经是空的' });
      bus.emit('fs:changed', '__trash__');
    } catch (e) { notify({ type: 'error', title: '清空回收站失败', body: e.message }); }
  }

  // ---------- 下载 ----------
  function downloadPath(p) {
    downloadItem(p);
  }
  function downloadZip(paths) {
    downloadItems(paths);
  }

  // ---------- 压缩 / 解压 / 分享 ----------
  function compressDialog(paths) {
    return compressItems(paths, cwd);
  }

  function extractDialog(entry) {
    return extractItem(joinPath(cwd, entry.name), cwd);
  }

  function shareDialog({ path, name, entry }) {
    return shareItem(path, name, entry);
  }

  // ---------- 右键菜单 ----------
  // 设计稿 ref03 = 7 项 + 键位提示（打开·下载·分享 / 剪切·复制·重命名 / 删除），300 高上下。
  // 「预览 / 打开方式 / 压缩 / 解压 / 复制路径 / 属性」是项目真有的二级能力，
  // 按顶栏「更多 ▾」归位（见 selActionItems），面板不再为它们撑到 454/490 高。
  function itemMenu(e, entry) {
    e.preventDefault(); e.stopPropagation();
    if (!sel.has(entry.name)) setSel(new Set([entry.name]));
    const paths = pathOf(entry);
    // 右键未选中项时菜单作用于该单项（上面的 setSel 是异步的，这里按“右键后应有的选择”算）
    const one = sel.has(entry.name) ? sel.size === 1 : true;
    const items = isTrash ? [
      { label: '放回原处', icon: <IconRestoreItem />, action: restoreSelected, disabled: !sel.size },
      { label: '彻底删除…', icon: <IconDelete />, danger: true, action: deleteForeverSelected, disabled: !sel.size },
      '-',
      { label: '清空回收站…', icon: <IconTrashX />, danger: true, action: emptyTrash },
    ] : [
      { label: '打开', icon: <IconFolderOpen />, hint: 'Enter', action: () => openEntry(entry) },
      { label: '下载', icon: <IconDownload />, action: () => act('download') },
      { label: shareBlockReason(entry) ? `分享…（${shareBlockReason(entry)}）` : '分享…', icon: <IconShare />, disabled: !!shareBlockReason(entry), action: () => shareDialog({ path: paths, name: entry.name, entry }) },
      '-',
      { label: '剪切', icon: <IconCut />, hint: 'Ctrl+X', action: () => setClipboard('cut', [paths], cwd) },
      { label: '复制', icon: <IconCopy />, hint: 'Ctrl+C', action: () => setClipboard('copy', [paths], cwd) },
      { label: '重命名', icon: <IconRename />, hint: 'F2', action: () => setRenaming(entry.name), disabled: !one },
      '-',
      { label: '删除', icon: <IconDelete />, hint: 'Delete', danger: true, action: trashSelected },
    ];
    openMenu(items, { x: e.clientX, y: e.clientY });
  }

  // 「更多 ▾」里的条目级二级能力：按当前选择算可用性，能力与改造前逐项一致
  // （预览 / 打开方式 ▸ / 压缩… / 解压到… / 复制路径 / 属性）。
  function selActionItems() {
    const sels = (entries || []).filter((e) => sel.has(e.name));
    const one = sels.length === 1 ? sels[0] : null;
    const paths = sels.map((e) => e.path || joinPath(cwd, e.name));
    const onePath = one ? (one.path || joinPath(cwd, one.name)) : '';
    const none = sels.length === 0;
    return [
      ...(one && one.type !== 'dir' ? [{ label: '预览', icon: <IconEye />, action: () => openPreview([onePath]) }] : []),
      // 文件 = 用编辑器打开 / 用预览打开，目录 = 在终端中打开（§1.5，与桌面右键同一份）
      // 子项图标在这里补（openWithItems 是纯数据模块）；禁用时用 submenu 标记保住右向 chevron，
      // 否则「有子菜单」的视觉线索会随选择状态消失。
      {
        label: '打开方式',
        icon: <IconOpenWith />,
        disabled: !one,
        submenu: !one,
        items: one
          ? openWithItems(onePath, one).map((it) => ({
            ...it,
            icon: /编辑器/.test(it.label) ? <IconEditor /> : /预览/.test(it.label) ? <IconEye /> : <IconTerminal />,
          }))
          : [],
      },
      { label: '压缩…', icon: <IconArchive />, disabled: none, action: () => compressDialog(paths) },
      ...(one && isArchive(one) ? [{ label: '解压到…', icon: <IconArchiveExtract />, action: () => extractDialog(one) }] : []),
      { label: '复制路径', icon: <IconCopy />, disabled: none, action: () => copyPathText(paths) },
      '-',
      { label: '属性', icon: <IconInfo />, disabled: !one, action: () => one && openWindow('info', { path: onePath }) },
    ];
  }

  function blankMenu(e) {
    if (e.target.closest('.finder-item, input, button, .rename-input')) return;
    e.preventDefault();
    const cb = getState().clipboard;
    openMenu(isTrash ? [
      { label: '清空回收站…', icon: <IconBin />, danger: true, action: emptyTrash },
      { label: '刷新', icon: <IconRefresh />, action: () => act('refresh') },
    ] : [
      { label: '新建', icon: <IconNewFolder />, items: [
        { label: '文件夹', icon: <IconNewFolder />, action: () => newItem('dir') },
        { label: '文本文档', icon: <IconNewFile />, action: () => newItem('file') },
        { label: 'Markdown 文档', icon: <IconNewMd />, action: () => newItem('md') },
        { label: 'JSON 文档', icon: <IconNewJson />, action: () => newItem('json') },
      ] },
      '-',
      { label: cb ? (cb.mode === 'copy' ? '粘贴项目' : '移动项目到此处') : '粘贴', icon: <IconPaste />, disabled: !cb, action: paste },
      // 「粘贴为副本」只存在于文件窗口空白右键（命令栏里没有），搬动时最容易漏：
      // 命令栏「粘贴 ▾」也调用同一个 pasteCopy()
      { label: '粘贴为副本', icon: <IconPaste />, disabled: !cb || cb.mode !== 'copy', action: pasteCopy },
      '-',
      { label: '上传文件…', icon: <IconUpload />, action: () => pickUpload(false) },
      { label: '上传文件夹…', icon: <IconUpload />, action: () => pickUpload(true) },
      '-',
      { label: '查看', icon: <IconEye />, items: [
        { label: '显示隐藏文件', icon: <IconEyeOff />, checked: showHidden, action: () => act('toggleHidden') },
      ] },
      { label: '排序方式', icon: <IconSort />, items: sortItems() },
      { label: '刷新', icon: <IconRefresh />, action: () => act('refresh') },
      '-',
      { label: '在终端中打开', icon: <IconTerminal />, action: () => openWindow('terminal', { cwd }) },
    ], { x: e.clientX, y: e.clientY });
  }

  // 排序项：右键「排序方式 ▸」与命令栏「排序 ▾」共用同一份（不另写一套）
  function sortItems() {
    return [
      { label: '按名称', icon: <IconSortAZ />, checked: sort.key === 'name', action: () => setSort((s2) => ({ ...s2, key: 'name' })) },
      { label: '按大小', icon: <IconSortSize />, checked: sort.key === 'size', action: () => setSort((s2) => ({ ...s2, key: 'size' })) },
      { label: '按修改时间', icon: <IconSortTime />, checked: sort.key === 'mtime', action: () => setSort((s2) => ({ ...s2, key: 'mtime' })) },
      '-',
      { label: sort.asc ? '改为降序' : '改为升序', icon: sort.asc ? <IconArrowDown /> : <IconSortAsc />, action: () => setSort((s2) => ({ ...s2, asc: !s2.asc })) },
    ];
  }

  // ---------- 拖拽 ----------
  function onItemDragStart(e, entry) {
    const paths = sel.has(entry.name) ? [...sel].map((n) => joinPath(cwd, n)) : [joinPath(cwd, entry.name)];
    e.dataTransfer.setData('application/x-cloudnine', JSON.stringify({ paths, cwd, mode: e.ctrlKey ? 'copy' : 'move' }));
    e.dataTransfer.effectAllowed = 'copyMove';
  }
  async function onDropToDir(e, targetDir) {
    e.preventDefault(); e.stopPropagation();
    const raw = e.dataTransfer.getData('application/x-cloudnine');
    if (raw) {
      try {
        const { paths, mode } = JSON.parse(raw);
        if (!paths?.length) return;
        // 拖进文件夹也会撞名：与粘贴共用同一份三选一确认（SHELL-26），不静默改名 / 覆盖
        const names = paths.map((p) => basename(p));
        const choice = await resolveConflictPolicy(targetDir, names, {
          title: mode === 'copy' ? '复制同名项目' : '移动同名项目',
          verb: mode === 'copy' ? '复制' : '移动',
        });
        if (choice === null) return;
        const policy = choice === 'replace' ? 'overwrite' : 'rename';
        const r = mode === 'copy'
          ? await api.copy(paths, targetDir, policy)
          : await api.move(paths, targetDir, policy);
        const errors = (r?.results || []).filter((x) => x.action === 'error');
        if (errors.length) {
          notify({
            type: 'error',
            title: `有 ${errors.length} 项未能${mode === 'copy' ? '复制' : '移动'}`,
            body: errors.slice(0, 3).map((x) => `${x.name}：${x.error || '未知错误'}`).join('；'),
          });
        }
        bus.emit('fs:changed', targetDir);
        bus.emit('fs:changed', dirname(paths[0]));
      } catch (err2) { notify({ type: 'error', title: '操作失败', body: err2.message }); }
    } else if (e.dataTransfer.files.length) {
      addUploads(e.dataTransfer.files, targetDir);
    }
  }

  // ---------- 渲染辅助 ----------
  function visible() {
    if (!entries) return [];
    let list = (showHidden || isTrash) ? entries : entries.filter((e) => !e.hidden);
    if (query && !searchMode) list = list.filter((e) => e.name.toLowerCase().includes(query.toLowerCase()));
    const dirFirst = (a, b) => (a.type === b.type ? 0 : a.type === 'dir' ? -1 : 1);
    const cmp = {
      name: (a, b) => a.name.localeCompare(b.name, 'zh'),
      size: (a, b) => (a.size || 0) - (b.size || 0),
      mtime: (a, b) => (a.mtimeMs || 0) - (b.mtimeMs || 0),
    }[sort.key] || ((a, b) => a.name.localeCompare(b.name, 'zh'));
    return [...list].sort((a, b) => (dirFirst(a, b) || cmp(a, b)) * (sort.asc ? 1 : -1));
  }

  const shown = visible();
  // 地址栏面包屑：「最近」是虚拟视图，给一个不可点的静态段
  const crumbs = recentMode
    ? [{ label: '最近', dir: null }]
    : cwd === '__trash__'
      ? [{ label: '回收站', dir: '__trash__' }]
      : [{ label: '主目录', dir: '' }, ...cwd.split('/').filter(Boolean).map((seg, i, arr) => ({ label: seg, dir: arr.slice(0, i + 1).join('/') }))];
  const pathText = crumbs.map((c) => c.label).join(' / ');
  const hereName = recentMode ? '最近' : isTrash ? '回收站' : (cwd === '' ? '主目录' : basename(cwd));
  const writable = !isTrash && !recentMode && !searchMode;
  /* 空态：内容区三档文案（空目录 / 搜索无结果 / 回收站 / 最近）共用一套结构，
     外观走 EmptyState（lg 档 = 64 插画 + 16·600 标题 + 13 说明 + 32 动作）。
     className 仍带 finder-empty：Finder 自己的占位（flex:1 + 顶部 80 留白）与
     既有测试选择器都靠它，组件只负责字体/插画/动作区的统一。 */
  const emptyState = (icon, title, desc, actions) => (
    <EmptyState
      className="finder-empty"
      iconClassName="pict"
      size="lg"
      icon={icon}
      title={title}
      desc={desc}
      actions={actions}
    />
  );
  // 状态栏选中合计大小：文件夹不计入，含文件夹时用「—」
  // 工具栏「分享」：只对单个可分享的文件生效（多选 / 文件夹 / 软链接禁用，并在 title 里说明原因）
  const selEntries = (entries || []).filter((e) => sel.has(e.name));
  const shareEntry = selEntries.length === 1 ? selEntries[0] : null;
  const shareReason = shareEntry
    ? shareBlockReason(shareEntry)
    : (selEntries.length > 1 ? '多选不支持分享，请选中单个文件' : '分享（需选中一个文件）');
  const canShare = !!shareEntry && !shareReason;
  const shareSelected = () => {
    if (!canShare) return;
    const p = shareEntry.path || joinPath(cwd, shareEntry.name);
    shareDialog({ path: p, name: shareEntry.name, entry: shareEntry });
  };

  const selSizeText = (() => {
    const sels = entries?.filter((e) => sel.has(e.name)) || [];
    if (!sels.length) return null;
    if (sels.every((e) => e.type !== 'dir')) return fmSize(sels.reduce((a, e) => a + (e.size || 0), 0));
    return '—';
  })();

  return (
    <div className="finder" ref={containerRef} onContextMenu={blankMenu}>
      <FinderToolbar
        hIdx={hIdx}
        history={history}
        back={back}
        fwd={fwd}
        crumbs={crumbs}
        onCrumb={(dir) => navigate(dir)}
        pathText={pathText}
        pathEditing={pathEditing}
        pathError={pathError}
        onStartPathEdit={startPathEdit}
        onCommitPathEdit={commitPathEdit}
        onCancelPathEdit={cancelPathEdit}
        act={act}
        isTrash={isTrash}
        onDeleteForever={deleteForeverSelected}
        selCount={selEntries.length}
        clipboard={clipboard}
        view={view}
        showHidden={showHidden}
        sortItems={sortItems}
        query={query}
        setQuery={setQuery}
        runSearch={runSearch}
        searchMode={searchMode}
        upStats={uploadStats()}
        openMenu={openMenu}
        itemActions={isTrash ? [] : selActionItems()}
        onShare={shareSelected}
        shareDisabled={!canShare}
        shareTitle={shareReason}
      />

      <div className="finder-main">
        <FinderSidebar
          cwd={cwd}
          isTrash={isTrash}
          recentMode={recentMode}
          navigate={navigate}
          setRecentMode={setRecentMode}
          setCwd={setCwd}
          setSel={setSel}
          free={free}
          total={total}
        />

        <div className="finder-content" ref={bodyRef} onMouseDown={startMarquee}
          onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
          onDrop={(e) => {
            if (e.dataTransfer.files.length && !isTrash && !recentMode) {
              e.preventDefault();
              addUploads(e.dataTransfer.files, cwd);
            }
          }}
        >
          {loading ? (
            <div className="finder-loading"><div className="boot-spinner" /></div>
          ) : error ? (
            <ErrorBanner
              className="finder-error"
              variant="block"
              title="无法读取这个文件夹"
              message={error}
              actions={<button className="btn" onClick={() => load()}>重试</button>}
            />
          ) : shown.length === 0 ? (
            query ? emptyState(
              <IconSearchEmpty size={64} />,
              '没有找到匹配的项目',
              `在「${hereName}」中找不到包含「${query}」的文件或文件夹，换个关键词试试。`,
              <button type="button" className="btn" onClick={() => runSearch('')}>清除搜索</button>,
            ) : isTrash ? emptyState(
              <IconBin size={64} />,
              '回收站是空的',
              '删除的文件会出现在这里，可以还原或彻底删除。',
              null,
            ) : recentMode ? emptyState(
              <IconClock size={64} />,
              '还没有最近打开的项目',
              '打开过的文件会显示在这里。',
              null,
            ) : emptyState(
              <IconFolderOutline size={64} />,
              '这个文件夹是空的',
              '把文件上传到这里，或新建一个文件夹开始整理。',
              writable ? <>
                <button type="button" className="btn btn-primary" onClick={() => newItem('dir')}><IconNewFolder size={14} />新建文件夹</button>
                <button type="button" className="btn" onClick={() => pickUpload(false)}><IconUpload size={14} />上传</button>
              </> : null,
            )
          ) : view === 'icon' ? (
            <FinderIconView
              shown={shown}
              sel={sel}
              renaming={renaming}
              cwd={cwd}
              clickItem={clickItem}
              openEntry={openEntry}
              itemMenu={itemMenu}
              onItemDragStart={onItemDragStart}
              onDropToDir={onDropToDir}
              submitRename={submitRename}
              setRenaming={setRenaming}
            />
          ) : (
            <FinderListView
              shown={shown}
              sel={sel}
              renaming={renaming}
              cwd={cwd}
              clickItem={clickItem}
              openEntry={openEntry}
              itemMenu={itemMenu}
              onItemDragStart={onItemDragStart}
              onDropToDir={onDropToDir}
              submitRename={submitRename}
              setRenaming={setRenaming}
              sort={sort}
              setSort={setSort}
            />
          )}

          {marquee && <div className="marquee" style={{ left: marquee.left, top: marquee.top, width: marquee.w, height: marquee.h }} />}
        </div>
      </div>

      <div className="finder-statusbar">
        <span>{shown.length} 个项目</span>
        {selEntries.length > 0 && <span>已选择 {selEntries.length} 个</span>}
        {selSizeText != null && <span>{selSizeText}</span>}
      </div>

      <FinderMenu key={menu?.id} menu={menu} onClose={closeMenu} />
    </div>
  );
}
