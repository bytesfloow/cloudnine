import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  useStore, getState, setState, openWindow, openContextMenu, bus, notify,
  setDesktopSel, setDesktopSort, setDesktopShowHidden, setDesktopIconSize, setClipboard, joinPath, basename, confirmDialog,
  openApp, setAppDesktopVisible,
} from '../store.js';
import { api } from '../api.js';
// 桌面图标与文件窗口同源：都用 FinderIcons 里那套 48×48 彩色图标（阶段 A 起它是唯一真源），
// 不再用 icons.jsx 里旧的 FileIcon / 实心桶 —— 同一个文件夹在桌面和文件窗口长得必须一样。
import { FileTypeIcon, fileIconShape, HomeFolderIcon, TrashFolderIcon } from '../windows/finder/FinderIcons.jsx';
import {
  IconFolderOpen, IconOpenWith, IconEye, IconRename, IconCopy, IconCut, IconDelete,
  IconArchive, IconArchiveExtract, IconSendTo, IconShare, IconInfo, IconNewFolder,
  IconRefresh, IconPaste, IconUpload, IconTerminal, IconSort, IconSortAZ, IconSortSize,
  IconSortTime, IconSortAsc, IconArrowDown, IconTag, IconFolderOutline, IconEyeOff,
  IconGridLg, IconGridMd, IconGridSm, IconNewFile, IconNewMd, IconNewJson,
  IconClipboardClear, IconDownload, IconPackage, IconCopyPath, IconBin, IconTrashX,
  IconAppMinus, IconEditor,
} from '../windows/finder/FinderIcons.jsx';
import { desktopApps, AppIcon } from '../apps/registry.jsx';
import IconSlot from '../components/IconSlot.jsx';
import { groupDesktopIcons, flattenDesktopGroups } from './iconGroups.js';
import {
  createItem, uploadTo, uploadDropped, copyToClipboard, cutToClipboard, pasteInto,
  trashItems, renameItem, downloadItem, downloadItems, compressItems, extractItem,
  shareItem, shareBlockReason, copyPathText, openEntry, isArchive, openWithItems,
} from '../fsops.js';

// 桌面 = 用户主目录的直视图：每一个图标都是主目录里的真实文件 / 文件夹。
// 图标位置不再手工摆放（同属一个目录，拖到空白处移动无意义），完全由排序规则决定；
// 拖拽的语义改为「移动文件」：拖到文件夹上=移入该文件夹，拖到回收站上=删除。
const DRAG_TYPE = 'application/x-cloudnine';

// 桌面一次性渲染的图标上限：主目录条目极多时避免页面卡死，
// 超出的部分明确提示「去文件资源管理器看」，不做静默截断。
const MAX_ICONS = 400;

// 图标网格：左上开始、从左往右填满一行再换行向下（Windows 桌面语义）
// 列数不再手工算：CSS 用 repeat(auto-fill, 格子宽) 按容器宽度自动重算，
// 窗口变窄自然减少列数、增加行数，不存在横向溢出后的裁切。

// 三档图标大小：图标绘制尺寸与格子尺寸必须一起变，
// 否则大图标会顶到相邻标签、小图标又会留下大片空白。
// medium 是默认档，数值与改造前的 102×88 / 52px 一致，默认观感不变。
// icon 同时是「图标槽」的宽高（文件 / 插件 / 系统项共用，见 IconSlot.jsx）；
// labelH 是标签行的固定高度，单行 + 省略号，不让字形行高参与磁贴布局。
const ICON_TIERS = {
  large: { label: '大图标', icon: 64, cellW: 136, cellH: 116, labelSize: 12.5, labelH: 17 },
  medium: { label: '中等图标', icon: 52, cellW: 102, cellH: 88, labelSize: 11.5, labelH: 16 },
  small: { label: '小图标', icon: 32, cellW: 86, cellH: 68, labelSize: 11, labelH: 15 },
};
const ICON_TIER_ORDER = ['large', 'medium', 'small'];

// 系统项：与文件同处一个图标网格，但归类的判据是 trash 标记而不是名字
// （回收站有删除 / 清空等独立语义 → 应用行；主目录本质是文件夹入口 → 文件夹行）。
// 放在模块级：对象不随渲染重建，分组 useMemo 的依赖更稳定。
const SYS_ITEMS = [
  { key: '__root__', label: '主目录', Icon: HomeFolderIcon, trash: false },
  { key: '__trash__', label: '回收站', Icon: TrashFolderIcon, trash: true },
];

export default function DesktopIcons() {
  const s = useStore();
  const cwd = s.homeRel || '';
  const sel = s.desktopSel;

  const [entries, setEntries] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [renaming, setRenaming] = useState(null);
  const [marquee, setMarquee] = useState(null);
  const [dragOver, setDragOver] = useState(false);
  const [dropTarget, setDropTarget] = useState(null);
  const [anchor, setAnchor] = useState(null);
  const [sysSel, setSysSel] = useState(null); // 选中的系统图标（主目录 / 回收站）
  const [appSel, setAppSel] = useState(null); // 选中的虚拟应用图标（插件）

  const layerRef = useRef(null);
  const tierKey = ICON_TIERS[s.desktopIconSize] ? s.desktopIconSize : 'medium';
  const tier = ICON_TIERS[tierKey];

  const load = useCallback(async (silent) => {
    if (!silent) setLoading(true);
    try {
      const r = await api.list(cwd);
      setEntries(r.entries);
      setError('');
    } catch (e) {
      setError(e.message);
      setEntries([]);
    } finally {
      setLoading(false);
    }
  }, [cwd]);

  useEffect(() => { load(); }, [load]);

  // 旧版本把图标位置存在本地；桌面改为自动排布后不再使用，顺手清掉
  useEffect(() => {
    try { localStorage.removeItem('cloudnine-icon-pos'); } catch { /* 忽略 */ }
  }, []);

  // 文件系统变更 → 刷新（终端里的操作不会广播，靠轮询与窗口聚焦兜底）
  useEffect(() => bus.on('fs:changed', (d) => {
    if (d === '__trash__') return;
    if (d === cwd || d === '' || (d && cwd.startsWith(d + '/'))) load(true);
  }), [cwd, load]);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') load(true);
    }, 20000);
    const onFocus = () => load(true);
    window.addEventListener('focus', onFocus);
    return () => { clearInterval(t); window.removeEventListener('focus', onFocus); };
  }, [load]);

  // 选中项里已被删除的条目要清掉
  useEffect(() => {
    if (!entries) return;
    const names = new Set(entries.map((e) => e.name));
    const alive = sel.filter((n) => names.has(n));
    if (alive.length !== sel.length) setDesktopSel(alive);
  }, [entries, sel]);

  // 排序：文件夹优先 + 主排序键
  const files = useMemo(() => {
    const list = (entries || []).filter((e) => s.desktopShowHidden || !e.hidden);
    const cmp = {
      name: (a, b) => a.name.localeCompare(b.name, 'zh'),
      size: (a, b) => (a.size || 0) - (b.size || 0),
      mtime: (a, b) => (a.mtimeMs || 0) - (b.mtimeMs || 0),
      type: (a, b) => (extOf(a.name).localeCompare(extOf(b.name), 'zh') || a.name.localeCompare(b.name, 'zh')),
    }[s.desktopSort.key] || ((a, b) => a.name.localeCompare(b.name, 'zh'));
    const dirFirst = s.desktopSort.dirsFirst
      ? (a, b) => (a.type === b.type ? 0 : a.type === 'dir' ? -1 : 1)
      : () => 0;
    return [...list].sort((a, b) => (dirFirst(a, b) || cmp(a, b)) * (s.desktopSort.asc ? 1 : -1));
  }, [entries, s.desktopShowHidden, s.desktopSort]);

  const selectedEntries = useMemo(() => files.filter((e) => sel.includes(e.name)), [files, sel]);
  const selectedPaths = useMemo(() => selectedEntries.map((e) => joinPath(cwd, e.name)), [selectedEntries, cwd]);
  const shownFiles = files.length > MAX_ICONS ? files.slice(0, MAX_ICONS) : files;

  // 虚拟应用图标（插件）：排进「应用」段（回收站之后），与真实文件同处一个网格。
  // 顺序固定按注册表 order（不受桌面「排序方式」影响）；也不进桌面选中集
  // （desktopSel 只装文件名），所以框选 / Ctrl+A / Delete / F2 / 批量删除都碰不到它们。
  const apps = useMemo(
    () => desktopApps(s.plugins, s.desktopAppsHidden),
    [s.plugins, s.desktopAppsHidden],
  );

  // 系统图标（主目录 / 回收站）：与文件同处一个图标网格，但不再固定占前两格 ——
  // 回收站进「应用」行、主目录进「文件夹」行（分类判据见 desktop/iconGroups.js）。
  // 排列逻辑和 Windows 桌面快捷方式一致；双击才打开，单击只选中。
  // 「主目录」的底就是普通文件夹（它打开的就是文件根这一层），只在正面右下角多一枚系统标识。
  const sysItems = SYS_ITEMS;

  // 渲染顺序 = 文件夹在前、文件在后（与三行分组一致）。Shift 连选 / 空格切换
  // 必须按「眼睛看到的顺序」走，不能再用排序数组的原始顺序（排序关闭「文件夹优先」
  // 时两者并不相同）。
  const visualFiles = useMemo(() => {
    const dirs = shownFiles.filter((e) => e.type === 'dir');
    const plain = shownFiles.filter((e) => e.type !== 'dir');
    return [...dirs, ...plain];
  }, [shownFiles]);
  const visualIndex = useMemo(
    () => new Map(visualFiles.map((e, i) => [e.name, i])),
    [visualFiles],
  );

  // 三行分组：应用 → 文件夹 → 文件（纯函数，见 desktop/iconGroups.js）。
  // 分类只看 type / trash 标记，不看名字；空类不会出现在 groups 里，因此不留空行。
  const groups = useMemo(() => groupDesktopIcons(sysItems, apps, shownFiles), [apps, shownFiles]);
  const tiles = useMemo(() => flattenDesktopGroups(groups), [groups]);

  function openSys(key) {
    if (key === '__trash__') openWindow('finder', { trash: true });
    else openWindow('finder', { cwd: '' });
  }

  // 打开预览窗口（旧版空格预览浮层已删除）：path/name 定位文件，siblings 供 ←/→ 切换
  function openPreview(paths) {
    if (!paths.length) return;
    openWindow('preview', { path: paths[0], name: basename(paths[0]), siblings: paths, index: 0 });
  }

  // 系统图标（主目录 / 回收站）右键：文案按 §2.2.1 统一为「打开」「打开回收站」「清空回收站」
  function sysMenu(e, key) {
    if (key !== '__trash__') {
      openContextMenu(e.clientX, e.clientY, [
        { label: '打开', icon: <IconFolderOpen />, action: () => openWindow('finder', { cwd: '' }) },
        { label: '在终端中打开', icon: <IconTerminal />, action: () => openWindow('terminal', { cwd: '' }) },
      ]);
      return;
    }
    openContextMenu(e.clientX, e.clientY, [
      { label: '打开回收站', icon: <IconBin />, action: () => openWindow('finder', { trash: true }) },
      ...(s.trashCount > 0 ? ['-', {
        label: '清空回收站', icon: <IconTrashX />, danger: true, action: async () => {
          if (!await confirmDialog({ title: '清空回收站', message: `将彻底删除回收站中的 ${s.trashCount} 项，此操作不可撤销。`, danger: true, okText: '清空' })) return;
          await api.trashEmpty();
          setState({ trashCount: 0 });
          bus.emit('fs:changed', '__trash__');
        },
      }] : []),
    ]);
  }

  // 虚拟应用图标右键：只给「打开」和「从桌面移除」（v1 不做重命名 / 卸载 / 删除）
  function appMenu(e, app) {
    e.preventDefault();
    e.stopPropagation();
    setAppSel(app.id);
    setDesktopSel([]);
    openContextMenu(e.clientX, e.clientY, [
      { label: '打开', icon: <IconOpenWith />, action: () => openApp(app) },
      { label: '从桌面移除', icon: <IconAppMinus />, action: () => setAppDesktopVisible(app.id, false) },
    ]);
  }

  // 「从桌面移除」的反向操作：把隐藏名单一次清空（图标随之回到桌面）。
  // setAppDesktopVisible 每次都从 localStorage 重读名单，逐条置为可见是安全的；
  // 没有它，移除就是死路（只能手改 localStorage，docs/win11-interaction-spec.md §1.7）。
  function restoreDesktopApps() {
    s.desktopAppsHidden.slice().forEach((id) => setAppDesktopVisible(id, true));
  }

  // ---------- 选择 ----------
  function clickItem(e, entry, idx) {
    setSysSel(null); // 选中文件时取消系统图标的选中态
    setAppSel(null);
    setState({ focusId: null }); // 点桌面图标：焦点回到桌面
    // C9：多选修饰键只认 Ctrl（meta 不参与），Shift 连选保留
    if (e.ctrlKey) {
      setDesktopSel((prev) => (prev.includes(entry.name) ? prev.filter((n) => n !== entry.name) : [...prev, entry.name]));
      setAnchor(idx);
    } else if (e.shiftKey && anchor != null) {
      const [a, b] = [Math.min(anchor, idx), Math.max(anchor, idx)];
      setDesktopSel(visualFiles.slice(a, b + 1).map((x) => x.name));
    } else {
      setDesktopSel([entry.name]);
      setAnchor(idx);
    }
  }

  // 橡皮筋框选
  function startMarquee(e) {
    // C10：框选修饰键只认 Ctrl
    if (e.button !== 0 || e.ctrlKey) return;
    if (e.target.closest('.desktop-icon, .desktop-sysicon, input, button')) return;
    // 重命名输入框激活时，点击空白区先让输入框失焦（失焦即提交并退出），
    // 不能 preventDefault 把焦点锁在输入框里。
    if (renaming != null) {
      layerRef.current?.querySelector('.rename-input')?.blur();
      return;
    }
    // 空白处只做橡皮筋框选，别让浏览器同时启动原生文本拖选（拖动会越过新开的窗口）
    e.preventDefault();
    const layer = layerRef.current;
    const box = layer.getBoundingClientRect();
    const sx = e.clientX, sy = e.clientY;
    const onMove = (ev) => {
      const r = { x: Math.min(sx, ev.clientX), y: Math.min(sy, ev.clientY), w: Math.abs(ev.clientX - sx), h: Math.abs(ev.clientY - sy) };
      // 框选层可能已竖向滚动：绝对定位的框要加上滚动偏移才能跟住指针
      setMarquee({
        ...r,
        left: r.x - box.left + layer.scrollLeft,
        top: r.y - box.top + layer.scrollTop,
      });
      const names = new Set();
      layer.querySelectorAll('.desktop-icon[data-entry]').forEach((el) => {
        const er = el.getBoundingClientRect();
        if (er.left < r.x + r.w && er.right > r.x && er.top < r.y + r.h && er.bottom > r.y) names.add(el.dataset.entry);
      });
      setDesktopSel([...names]);
    };
    const onUp = () => {
      setMarquee(null);
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }

  // ---------- 操作 ----------
  async function doCreate(kind) {
    const p = await createItem(cwd, kind);
    if (!p) return;
    setDesktopSel([basename(p)]);
    // 纯文本类新文件建完直接进编辑器（文件夹不弹窗），与文件管理器同一套行为
    if (kind !== 'dir') openWindow('editor', { path: p, name: basename(p) });
  }

  async function doTrash(paths = selectedPaths, names = selectedEntries.map((e) => e.name)) {
    if (!paths.length) return;
    const ok = await trashItems(paths, names);
    if (ok) setDesktopSel([]);
  }

  function selectAll() {
    setDesktopSel(files.map((e) => e.name));
  }

  function startRename() {
    if (selectedEntries.length !== 1) return;
    setRenaming(selectedEntries[0].name);
  }

  async function submitRename(oldName, newName) {
    setRenaming(null);
    if (!newName || newName === oldName) return;
    const ok = await renameItem(joinPath(cwd, oldName), newName);
    if (ok) setDesktopSel([newName]);
  }

  // ---------- 右键菜单 ----------
  function itemMenu(e, entry) {
    e.preventDefault();
    e.stopPropagation();
    // 右键未选中的条目 → 只作用于该条目；右键已选中的条目 → 作用于整个选中集
    const inSel = sel.includes(entry.name);
    const multi = inSel && selectedEntries.length > 1;
    if (!inSel) setDesktopSel([entry.name]);
    const path = joinPath(cwd, entry.name);
    const paths = multi ? selectedPaths : [path];
    const targets = multi ? selectedEntries : [entry];
    const filesOnly = targets.filter((x) => x.type !== 'dir').map((x) => joinPath(cwd, x.name));
    // 子菜单图标在桌面侧补（openWithItems 是纯数据模块，不能在这里塞 JSX）
    const openIn = openWithItems(path, entry, { siblings: filesOnly }).map((it) => ({
      ...it,
      icon: /编辑器/.test(it.label) ? <IconEditor /> : /预览/.test(it.label) ? <IconEye /> : <IconTerminal />,
    }));
    openContextMenu(e.clientX, e.clientY, [
      { label: '打开', icon: <IconFolderOpen />, action: () => openEntry(entry, cwd) },
      { label: '打开方式', icon: <IconOpenWith />, items: openIn },
      ...(entry.type !== 'dir' ? [{ label: '预览', icon: <IconEye />, action: () => openPreview(filesOnly.length ? filesOnly : [path]) }] : []),
      '-',
      { label: '重命名', icon: <IconRename />, action: startRename, disabled: multi },
      { label: '复制', icon: <IconCopy />, action: () => copyToClipboard(paths, cwd) },
      { label: '剪切', icon: <IconCut />, action: () => cutToClipboard(paths, cwd) },
      { label: '删除', icon: <IconDelete />, danger: true, action: () => doTrash(paths, targets.map((x) => x.name)) },
      '-',
      { label: '压缩…', icon: <IconArchive />, action: () => compressItems(paths, cwd) },
      ...(isArchive(entry) ? [{ label: '解压到…', icon: <IconArchiveExtract />, action: () => extractItem(path, cwd) }] : []),
      { label: '发送到', icon: <IconSendTo />, items: [
        { label: '下载', icon: <IconDownload />, disabled: entry.type === 'dir', action: () => downloadItem(path) },
        { label: '打包下载', icon: <IconPackage />, disabled: paths.length < 2, action: () => downloadItems(paths) },
        { label: '复制路径', icon: <IconCopyPath />, action: () => copyPathText(path) },
      ] },
      '-',
      { label: shareBlockReason(entry) ? `分享…（${shareBlockReason(entry)}）` : '分享…', icon: <IconShare />, disabled: !!shareBlockReason(entry), action: () => shareItem(path, entry.name, entry) },
      { label: '属性', icon: <IconInfo />, action: () => openWindow('info', { path }) },
    ]);
  }

  function blankMenu(e) {
    if (e.target.closest('.desktop-icon, .desktop-sysicon, input, button')) return;
    e.preventDefault();
    const cb = getState().clipboard;
    const sort = s.desktopSort;
    openContextMenu(e.clientX, e.clientY, [
      { label: '查看', icon: <IconEye />, items: [
        ...ICON_TIER_ORDER.map((k) => ({
          label: ICON_TIERS[k].label,
          icon: k === 'large' ? <IconGridLg /> : k === 'medium' ? <IconGridMd /> : <IconGridSm />,
          checked: tierKey === k,
          action: () => setDesktopIconSize(k),
        })),
        '-',
        { label: '显示隐藏文件', icon: <IconEyeOff />, checked: s.desktopShowHidden, action: () => setDesktopShowHidden(!s.desktopShowHidden) },
      ] },
      { label: '排序方式', icon: <IconSort />, items: [
        { label: '名称', icon: <IconSortAZ />, checked: sort.key === 'name', action: () => setDesktopSort({ ...sort, key: 'name' }) },
        { label: '大小', icon: <IconSortSize />, checked: sort.key === 'size', action: () => setDesktopSort({ ...sort, key: 'size' }) },
        { label: '修改时间', icon: <IconSortTime />, checked: sort.key === 'mtime', action: () => setDesktopSort({ ...sort, key: 'mtime' }) },
        { label: '类型', icon: <IconTag />, checked: sort.key === 'type', action: () => setDesktopSort({ ...sort, key: 'type' }) },
        '-',
        { label: '升序', icon: <IconSortAsc />, checked: sort.asc, action: () => setDesktopSort({ ...sort, asc: true }) },
        { label: '降序', icon: <IconArrowDown />, checked: !sort.asc, action: () => setDesktopSort({ ...sort, asc: false }) },
        '-',
        { label: '文件夹优先', icon: <IconFolderOutline />, checked: sort.dirsFirst, action: () => setDesktopSort({ ...sort, dirsFirst: !sort.dirsFirst }) },
      ] },
      { label: '刷新', icon: <IconRefresh />, action: () => load() },
      // 只有真的藏过插件图标时才出现（常态不干扰）；列表为空时整项不渲染
      ...(s.desktopAppsHidden.length ? [{ label: '恢复桌面应用图标', icon: <IconRefresh />, action: restoreDesktopApps }] : []),
      '-',
      {
        label: cb ? (cb.mode === 'copy' ? '粘贴项目' : '移动项目到此处') : '粘贴',
        icon: <IconPaste />,
        disabled: !cb,
        action: () => pasteInto(cwd),
      },
      { label: '新建', icon: <IconNewFolder />, items: [
        { label: '文件夹', icon: <IconNewFolder />, action: () => doCreate('dir') },
        { label: '文本文档', icon: <IconNewFile />, action: () => doCreate('file') },
        { label: 'Markdown 文档', icon: <IconNewMd />, action: () => doCreate('md') },
        { label: 'JSON 文档', icon: <IconNewJson />, action: () => doCreate('json') },
      ] },
      { label: '上传文件…', icon: <IconUpload />, action: () => uploadTo(cwd, false) },
      { label: '上传文件夹…', icon: <IconUpload />, action: () => uploadTo(cwd, true) },
      '-',
      { label: '剪贴板', icon: <IconPaste />, items: [
        {
          label: cb ? `剪贴板：${cb.mode === 'cut' ? '剪切' : '复制'} ${cb.paths?.length ?? 0} 项` : '剪贴板：空',
          icon: <IconPaste />,
          disabled: true,
        },
        '-',
        { label: '清空剪贴板', icon: <IconClipboardClear />, disabled: !cb, action: () => setClipboard(null) },
      ] },
      { label: '在终端中打开', icon: <IconTerminal />, action: () => openWindow('terminal', { cwd }) },
    ]);
  }

  // ---------- 拖拽 ----------
  function onDragStart(e, entry) {
    const names = sel.includes(entry.name) ? sel : [entry.name];
    const paths = names.map((n) => joinPath(cwd, n));
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ paths, cwd, mode: e.ctrlKey ? 'copy' : 'move' }));
    e.dataTransfer.effectAllowed = 'copyMove';
  }

  // 拖到文件夹上：移入该文件夹（C8：按住 Ctrl 为复制，Win 语义）
  async function onDropOnFolder(e, entry) {
    e.preventDefault();
    e.stopPropagation();
    setDropTarget(null);
    const target = joinPath(cwd, entry.name);
    const raw = e.dataTransfer.getData(DRAG_TYPE);
    if (raw) {
      try {
        const { paths, mode } = JSON.parse(raw);
        if (mode === 'copy') await api.copy(paths, target);
        else await api.move(paths, target);
        bus.emit('fs:changed', target);
        bus.emit('fs:changed', cwd);
      } catch (err) {
        notify({ type: 'error', title: '移动失败', body: err.message });
      }
      return;
    }
    if (e.dataTransfer.files.length) uploadDropped(target, e.dataTransfer.files);
  }

  // 拖到回收站上：删除
  async function onDropOnTrash(e) {
    e.preventDefault();
    e.stopPropagation();
    setDropTarget(null);
    const raw = e.dataTransfer.getData(DRAG_TYPE);
    if (!raw) return;
    try {
      const { paths } = JSON.parse(raw);
      const names = paths.map((p) => basename(p));
      const ok = await trashItems(paths, names);
      if (ok) setDesktopSel([]);
    } catch { /* 忽略 */ }
  }

  // 拖到桌面空白处：外部文件上传到主目录；内部拖拽原地放下（同目录移动无意义）
  function onContainerDrop(e) {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.getData(DRAG_TYPE)) return;
    if (e.dataTransfer.files.length) uploadDropped(cwd, e.dataTransfer.files);
  }

  // ---------- 桌面动作 / 快捷键动作 ----------
  useEffect(() => bus.on('desktop-action', ({ action }) => {
    switch (action) {
      case 'newFolder': return doCreate('dir');
      case 'newFile': return doCreate('file');
      case 'uploadFile': return uploadTo(cwd, false);
      case 'uploadFolder': return uploadTo(cwd, true);
      case 'paste': return pasteInto(cwd);
      case 'copy': if (selectedPaths.length) copyToClipboard(selectedPaths, cwd); return;
      case 'cut': if (selectedPaths.length) cutToClipboard(selectedPaths, cwd); return;
      case 'selectAll': return selectAll();
      case 'rename': return startRename();
      case 'trash': return doTrash();
      case 'refresh': return load();
      case 'open': {
        // Enter：打开选中项（多选时逐个打开，与 Win11 一致）
        selectedEntries.forEach((en) => openEntry(en, cwd));
        return;
      }
      case 'toggleSel': {
        // C5：空格 = 切换当前选中项，不再触发预览
        const cur = anchor != null ? visualFiles[anchor] : null;
        if (!cur) return;
        setDesktopSel((prev) => (prev.includes(cur.name) ? prev.filter((n) => n !== cur.name) : [...prev, cur.name]));
        return;
      }
      case 'properties': {
        if (selectedEntries.length === 1) openWindow('info', { path: joinPath(cwd, selectedEntries[0].name) });
        return;
      }
      case 'preview': {
        const previewFiles = selectedEntries.filter((e) => e.type !== 'dir').map((e) => joinPath(cwd, e.name));
        openPreview(previewFiles);
        return;
      }
      case 'toggleHidden': return setDesktopShowHidden(!getState().desktopShowHidden);
      case 'toggleSortDir': {
        const st = getState().desktopSort;
        return setDesktopSort({ ...st, asc: !st.asc });
      }
      case 'dirsFirst': {
        const st = getState().desktopSort;
        return setDesktopSort({ ...st, dirsFirst: !st.dirsFirst });
      }
      case 'goHome': return;
      case 'goRoot': return openWindow('finder', { cwd: '' });
      case 'goTrash': return openWindow('finder', { trash: true });
      case 'openTerminal': return openWindow('terminal', { cwd });
      default:
        if (action.startsWith('sort:')) {
          const st = getState().desktopSort;
          return setDesktopSort({ ...st, key: action.slice(5) });
        }
    }
  }), [cwd, selectedPaths, selectedEntries, files, anchor]);

  // ---------- 渲染 ----------
  return (
    <>
      <div
        ref={layerRef}
        className={`desktop-icons${dragOver ? ' drag-over' : ''}`}
        onContextMenu={blankMenu}
        onMouseDown={(e) => {
          if (e.target.closest('.desktop-icon, .desktop-sysicon')) return;
          startMarquee(e);
          if (sel.length) setDesktopSel([]);
          setSysSel(null);
          setAppSel(null);
          setAnchor(null);
          setState({ focusId: null }); // 焦点回到桌面
        }}
        onDragOver={(e) => {
          // 内部拖拽不接管：落到空白处等于原地放下
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            setDragOver(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setDragOver(false);
        }}
        onDrop={onContainerDrop}
      >
        {loading && <div className="desktop-loading"><div className="boot-spinner" /></div>}
        {!loading && error && <div className="desktop-hint err">⚠️ {error}</div>}
        {!loading && !error && files.length === 0 && apps.length === 0 && (
          <div className="desktop-hint">桌面为空 · 在此右键新建文件或上传</div>
        )}

        <div
          className="desktop-grid"
          style={{
            '--di-cell-w': `${tier.cellW}px`,
            '--di-cell-h': `${tier.cellH}px`,
            '--di-label-size': `${tier.labelSize}px`,
            '--di-icon-size': `${tier.icon}px`,
            '--di-label-h': `${tier.labelH}px`,
          }}
        >
          {tiles.map(({ entry, group, groupStart, breakBefore }, i) => {
            const groupProps = {
              'data-group': group,
              ...(groupStart ? { 'data-group-start': '1' } : {}),
              style: breakBefore ? { gridColumn: 1 } : undefined,
            };

            if (entry.kind === 'sys') {
              const it = entry.item;
              return (
                <div
                  key={`sys:${it.key}`}
                  {...groupProps}
                  className={`desktop-icon desktop-sysicon${sysSel === it.key ? ' selected' : ''}${dropTarget === it.key ? ' drop-target' : ''}`}
                  title={it.label}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => { e.stopPropagation(); setSysSel(it.key); setDesktopSel([]); setAppSel(null); setState({ focusId: null }); }}
                  onDoubleClick={(e) => { e.stopPropagation(); openSys(it.key); }}
                  onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); sysMenu(e, it.key); }}
                  onDragOver={it.trash ? (e) => { e.preventDefault(); e.stopPropagation(); setDropTarget(it.key); } : undefined}
                  onDragLeave={it.trash ? () => setDropTarget((t) => (t === it.key ? null : t)) : undefined}
                  onDrop={it.trash ? onDropOnTrash : undefined}
                >
                  <IconSlot shape={it.trash ? 'trash' : 'folder'}
                    badge={it.trash && s.trashCount > 0 ? s.trashCount : null}>
                    <it.Icon size={tier.icon} />
                  </IconSlot>
                  <span className="di-label">{it.label}</span>
                </div>
              );
            }

            if (entry.kind === 'app') {
              const app = entry.item;
              return (
                <div
                  key={`app:${app.id}`}
                  {...groupProps}
                  data-app={app.id}
                  className={`desktop-icon desktop-appicon${appSel === app.id ? ' selected' : ''}`}
                  title={app.name}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setAppSel(app.id);
                    setDesktopSel([]);
                    setSysSel(null);
                    // 同时清框选锚点：否则先框选 / 点过插件图标再点文件，
                    // 之后 Shift 点文件会按旧 anchor 连选出一串（docs §1.7）
                    setAnchor(null);
                    setState({ focusId: null }); // 点桌面图标：焦点回到桌面
                  }}
                  onDoubleClick={(e) => { e.stopPropagation(); openApp(app); }}
                  onContextMenu={(e) => appMenu(e, app)}
                >
                  <IconSlot shape="app">
                    <AppIcon app={app} size={tier.icon} />
                  </IconSlot>
                  <span className="di-label">{app.name}</span>
                </div>
              );
            }

            const file = entry.item;
            const isSel = sel.includes(file.name);
            const path = joinPath(cwd, file.name);
            const idx = visualIndex.get(file.name) ?? i;
            return (
              <div
                key={`file:${file.name}`}
                {...groupProps}
                data-entry={file.name}
                className={`desktop-icon${isSel ? ' selected' : ''}${dropTarget === path ? ' drop-target' : ''}`}
                draggable={renaming !== file.name}
                onClick={(e) => clickItem(e, file, idx)}
                onDoubleClick={() => { if (renaming) return; openEntry(file, cwd); }}
                onContextMenu={(e) => itemMenu(e, file)}
                onDragStart={(e) => onDragStart(e, file)}
                onDragOver={(e) => {
                  if (file.type !== 'dir') return;
                  e.preventDefault();
                  e.stopPropagation();
                  setDropTarget(path);
                }}
                onDragLeave={() => setDropTarget((t) => (t === path ? null : t))}
                onDrop={(e) => onDropOnFolder(e, file)}
                title={file.name}
              >
                <IconSlot shape={fileIconShape(file.name, file.type)} hasShadow={file.type !== 'dir'}>
                  <FileTypeIcon name={file.name} type={file.type} size={tier.icon} />
                </IconSlot>
                {renaming === file.name ? (
                  <RenameInput value={file.name} onSubmit={(v) => submitRename(file.name, v)} onCancel={() => setRenaming(null)} />
                ) : (
                  <span className="di-label">{file.name}</span>
                )}
              </div>
            );
          })}
        </div>

        {files.length > shownFiles.length && (
          <div className="desktop-hint">
            共 {files.length} 项，桌面只显示前 {MAX_ICONS} 项；其余请在「文件资源管理器」中查看。
          </div>
        )}

        {marquee && (
          <div className="marquee" style={{ left: marquee.left, top: marquee.top, width: marquee.w, height: marquee.h }} />
        )}
      </div>

    </>
  );
}

function extOf(name) {
  const i = name.lastIndexOf('.');
  return i > 0 ? name.slice(i + 1).toLowerCase() : '';
}

function RenameInput({ value, onSubmit, onCancel }) {
  const [v, setV] = useState(value);
  const ref = useRef(null);
  useEffect(() => {
    const input = ref.current;
    input?.focus();
    const dot = value.lastIndexOf('.');
    input?.setSelectionRange(0, dot > 0 ? dot : value.length);
  }, []);
  return (
    <input
      ref={ref}
      className="rename-input"
      value={v}
      onChange={(e) => setV(e.target.value)}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') onSubmit(v);
        if (e.key === 'Escape') onCancel();
      }}
      onBlur={() => onSubmit(v)}
      draggable
      onDragStart={(e) => e.preventDefault()}
    />
  );
}
