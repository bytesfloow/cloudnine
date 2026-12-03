import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useStore, setWindowTitle, closeWindow, notify, bus, basename, extname, markWindowDirty, isWindowDirty } from '../store.js';
import { api } from '../api.js';
import { IconPlugin } from '../icons.jsx';
import { IconRefresh } from './finder/FinderIcons.jsx';
import { readThemeVars, createBootPageUrl } from '../pluginBoot.js';

/* ============================================================================
   插件宿主窗口（PluginHost）
   ----------------------------------------------------------------------------
   插件跑在 <iframe sandbox="allow-scripts allow-forms"> 里：没有 allow-same-origin
   就没有同源 —— 读不到宿主的 cookie / DOM，也不能直接调宿主接口，只能 postMessage。

   协议（sdk/v1/cloudnine.js 对端）：
     host → iframe  {type:'cn:init', v:1, pluginId, theme, locale, file}
     iframe → host  {type:'cn:ready'}
     iframe → host  {type:'cn:call', id, method, params}
     host → iframe  {type:'cn:result', id, ok, value|error}
     host → iframe  {type:'cn:theme', theme}（主题切换时增量下发）

   文件关联（props.fileRel → cn:init 里的 file: {rel,name,ext}）：
     插件窗口有两种来源：应用图标（file 为 null）与文件关联 / 打开方式（带 fileRel）。
     后者不把内容塞进消息里，只告诉插件“哪个文件”——插件用 fs.readText(file.rel) 自己读，
     因为内容可能很大，而且写回必须走 fs.writeText 才能拿到“外部已修改”这类校验。

   安全边界：
     - 只接受 event.source === iframe.contentWindow 且 event.origin === 'null'
       的消息（沙箱 iframe 是 opaque origin，origin 一律是字符串 'null'）；
       其它窗口 / 宿主自己页面发来的一律丢弃。
     - 每个 method 都校验参数 + 权限声明（permissions），没有权限回 PERMISSION_DENIED。
     - `fs.readBinary` 是唯一返回二进制的接口，且只返回图片的 data URL（类型白名单 + 体积上限，
       见 docs/plugins.md §6.2）：宿主带 cookie 去 /api/download 取字节，插件拿不到原始文件句柄。
     - 单次调用 8 秒超时（SDK 侧也有，这里兜服务端卡住的场景）。
     - `ui.openExternal` 是唯一能“跳出沙箱”的出口：只放行 http / https / mailto，
       其它协议（javascript: / data: / file: …）一律 INVALID_ARGUMENT。
   ========================================================================== */

const CALL_TIMEOUT = 8000;
// iframe 加载后 10 秒还没 cn:ready：认定插件页面没接 SDK / 脚本挂了，给「重新加载」面板
const READY_TIMEOUT = 10000;

// 协议错误：只有宿主自己判定的错误才带 code，其余异常统一回 FAILED
class CallError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
    this.isProtocol = true;
  }
}

function withTimeout(promise, ms = CALL_TIMEOUT) {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise).finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new CallError('TIMEOUT', `调用超时（${ms} 毫秒）`)), ms);
    }),
  ]);
}

// 相对路径校验：必须是字符串、不含 ..、不是绝对路径（CloudNine 的 fs 接口以 FILE_ROOT 为根，'' = 根目录）
function checkRelPath(v, field = 'path') {
  if (typeof v !== 'string') throw new CallError('INVALID_ARGUMENT', `${field} 必须是字符串`);
  if (v.length > 4096) throw new CallError('INVALID_ARGUMENT', `${field} 过长`);
  if (v.split(/[\\/]/).some((seg) => seg === '..')) throw new CallError('INVALID_ARGUMENT', `${field} 不能包含 .. 路径段`);
  if (v.startsWith('/') || v.startsWith('\\') || /^[a-zA-Z]:/.test(v)) throw new CallError('INVALID_ARGUMENT', `${field} 必须是相对路径`);
  return v;
}

/**
 * fs.readBinary 的路径校验：规则与 checkRelPath 同一口径（字符串、≤4096、不含 ..、不是盘符），
 * 唯一放宽的是「允许以 / 开头」—— Markdown 里写成 ![](/pics/a.png) 时是「相对 FILE_ROOT 的根」，
 * 归一成 pics/a.png 之后与 fs.* 完全一致（服务端 safeJoin 只认相对 FILE_ROOT 的相对路径）。
 */
function normalizeBinaryRel(v, field = 'path') {
  if (typeof v !== 'string') throw new CallError('INVALID_ARGUMENT', `${field} 必须是字符串`);
  if (v.length > 4096) throw new CallError('INVALID_ARGUMENT', `${field} 过长`);
  const slashed = v.replace(/\\/g, '/');
  if (slashed.split('/').some((seg) => seg === '..')) {
    throw new CallError('INVALID_ARGUMENT', `${field} 不能包含 .. 路径段`);
  }
  if (/^[a-zA-Z]:/.test(slashed)) throw new CallError('INVALID_ARGUMENT', `${field} 必须是相对路径`);
  const segs = [];
  for (const seg of slashed.split('/')) {
    if (!seg || seg === '.') continue;
    segs.push(seg);
  }
  const rel = segs.join('/');
  if (!rel) throw new CallError('INVALID_ARGUMENT', `${field} 不能是根目录`);
  return rel;
}

// Uint8Array → base64：分块走 String.fromCharCode，别一次性 apply 整个数组（大图会爆栈）
function bytesToBase64(bytes) {
  const CHUNK = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/**
 * 宿主自己（带 cookie）去 /api/download 取字节，转成 data URL 交给插件 —— 不新增服务端接口。
 * 沙箱 iframe 是 opaque origin，它的 fetch 既跨源又不带 cookie，所以这件事只能宿主做。
 *
 * 顺序很重要：先看 Content-Type（不支持的类型直接拒，不下载正文），
 * 再按 Content-Length / 流式累计卡体积（不信任头，谎报长度也拦得住）。
 */
async function readImageDataUrl(rel, maxBytes) {
  const res = await fetch(`/api/download?inline=1&path=${encodeURIComponent(rel)}`, {
    credentials: 'same-origin',
  });
  if (!res.ok) {
    let detail = '';
    try { detail = (await res.json())?.error || ''; } catch { /* 非 JSON 响应 */ }
    // 服务的 /api/download 对“文件不存在”抛的是 ENOENT → 500（不是 404），两种都当 FS_NOT_FOUND；
    // 对插件只说“文件不存在”，不把 ENOENT 绝对路径吐给插件
    if (res.status === 404 || /ENOENT|ENOTDIR|no such file/i.test(detail)) {
      throw new CallError('FS_NOT_FOUND', `${rel} 不存在`);
    }
    if (res.status === 401 || res.status === 403) {
      throw new CallError('PERMISSION_DENIED', detail || `没有权限读取：${rel}`);
    }
    throw new CallError('FAILED', detail || `读取失败（HTTP ${res.status}）：${rel}`);
  }
  // 服务端按扩展名给 Content-Type（mime-types），这里去掉 charset 之类的参数再比对
  const mime = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (!IMAGE_MIME_WHITELIST.has(mime)) {
    throw new CallError('UNSUPPORTED_TYPE',
      `${rel} 的类型是 ${mime || '未知'}，不是可预览的图片（只支持 png / jpeg / gif / webp / svg / bmp / avif）`);
  }
  const declared = Number(res.headers.get('content-length') || 0);
  if (declared > maxBytes) {
    throw new CallError('PAYLOAD_TOO_LARGE', `${rel} 是 ${fmtBytes(declared)}，超过上限 ${fmtBytes(maxBytes)}`);
  }
  const chunks = [];
  let total = 0;
  if (res.body) {
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        try { await reader.cancel(); } catch { /* 已经断了 */ }
        throw new CallError('PAYLOAD_TOO_LARGE', `${rel} 超过上限 ${fmtBytes(maxBytes)}（已读 ${fmtBytes(total)}）`);
      }
      chunks.push(value);
    }
  } else {
    const buf = new Uint8Array(await res.arrayBuffer());
    total = buf.length;
    if (total > maxBytes) {
      throw new CallError('PAYLOAD_TOO_LARGE', `${rel} 是 ${fmtBytes(total)}，超过上限 ${fmtBytes(maxBytes)}`);
    }
    chunks.push(buf);
  }
  const bytes = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { bytes.set(c, off); off += c.length; }
  return { dataUrl: `data:${mime};base64,${bytesToBase64(bytes)}`, mime, bytes: total };
}

function checkText(v, field, max = 1024 * 1024) {
  if (typeof v !== 'string') throw new CallError('INVALID_ARGUMENT', `${field} 必须是字符串`);
  if (v.length > max) throw new CallError('INVALID_ARGUMENT', `${field} 过长`);
  return v;
}

// ---- 插件读写接口的体积上限（docs/plugins.md §6.2） ----
// readText 走 /api/fs/read?maxKB，服务端默认 512KB、硬上限 8MB（server/src/fs.js）
const READ_MAX_KB = 8192;
// 首帧启动载荷的读取口径与 fs.readText 一致：≤8MB 整份读，超过只读前 2MB
const READ_MAX_BYTES = 8 * 1024 * 1024;
const PEEK_KB = 2048;
// 超过这个体积不在 HTML 里塞正文（8MB 字符串会让首帧 HTML 解析/JSON.parse 变慢），
// 改成 lazy 启动：插件照旧走 fs.readText，guard 等第一次读取完成后再撤。
const LAZY_BOOT_BYTES = READ_MAX_BYTES; // 只有超过 8MB 硬上限、只能读前 2MB 的文件才走 lazy
// writeText 的上限按 UTF-8 字节算（中文一个字 3 字节，按字符数卡会让上限飘）
const MAX_WRITE_BYTES = 8 * 1024 * 1024;
// ui.openExternal 的协议白名单：多一个都不行（javascript:/data:/file: 全拒）
const OPEN_EXTERNAL_PROTOCOLS = ['http:', 'https:', 'mailto:'];
// clipboard 只写文本，上限 256KB（整棵 JSON 子树也能塞下）
const MAX_CLIPBOARD_BYTES = 256 * 1024;

// ---- fs.readBinary（本地图片预览，docs/plugins.md §6.2） ----
// 插件不传 maxBytes 时的默认读取上限，以及插件的请求值宿主的硬上限。
// 一次 8MB 的图片转成 base64 是 ~10.7MB 字符串，再大就没意义了（内存 / 克隆开销）。
const BINARY_DEFAULT_BYTES = 4 * 1024 * 1024;
const BINARY_HARD_MAX_BYTES = 8 * 1024 * 1024;
// 只放行浏览器能直接当 <img> 用的图片类型：其余（text/*、pdf、zip、任意二进制）一律 UNSUPPORTED_TYPE。
// 白名单而不是黑名单 —— 未知的新类型默认拒绝，别让插件把宿主当成任意文件读取器。
const IMAGE_MIME_WHITELIST = new Set([
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml', 'image/bmp', 'image/avif',
]);

function utf8Bytes(s) {
  return new TextEncoder().encode(s).length;
}

function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(2)} MB`;
}

// 超大文本：报「真实体积 + 上限」，别让插件看到一句没信息量的「过长」
function checkTextBytes(v, field, maxBytes, apiName) {
  if (typeof v !== 'string') throw new CallError('INVALID_ARGUMENT', `${field} 必须是字符串`);
  const bytes = utf8Bytes(v);
  if (bytes > maxBytes) {
    throw new CallError('PAYLOAD_TOO_LARGE',
      `${apiName} 的 ${field} 是 ${fmtBytes(bytes)}，超过上限 ${fmtBytes(maxBytes)}`);
  }
  return bytes;
}

// 文件关联的入参：props.fileRel（相对 FILE_ROOT 的路径，与 fs.* 接口同一口径）
// → cn:init 里的 file 对象，三种字段都只做展示/分流，读写一律用 rel。
// 正文只放进 __CN_BOOT__（首帧），不再走 postMessage —— 8MB 的文件复制一份进消息
// 既慢又占内存，SDK 收到 init 时会保留启动载荷里的正文。
function filePayloadOf(fileRel) {
  if (typeof fileRel !== 'string' || !fileRel) return null;
  const name = basename(fileRel);
  const ext = extname(name);
  return { rel: fileRel, name, ext: ext ? `.${ext}` : '' };
}

// 首帧启动载荷：文件正文 + storage 快照 + 主题，一次性塞进插件 HTML（见 pluginBoot.js）。
// 文件读取口径与插件 fs.readText 一致：≤8MB 整份读，超过只读前 2MB。
async function preparePluginBoot(plugin, fileRel) {
  const pluginId = plugin.id;
  const entryUrl = plugin.entryUrl;
  const perms = plugin.permissions || [];

  const fileP = (async () => {
    if (!fileRel || !perms.includes('fs.read')) return null;
    const name = basename(fileRel);
    const ext = extname(name);
    let size = 0;
    let mtimeMs = 0;
    try {
      const st = await api.stat(fileRel);
      size = Number(st?.size) || 0;
      mtimeMs = Number(st?.mtimeMs) || 0;
    } catch { /* 文件不存在 / 无权限：让插件按 fileRel 走正常的错误态 */ }
    let maxKB = READ_MAX_KB;
    if (size > READ_MAX_BYTES) maxKB = PEEK_KB;
    else if (size > 0) maxKB = Math.min(READ_MAX_KB, Math.ceil(size / 1024) + 1);

    // 大文件只带元数据：正文交给插件按原有 fs.readText 路径读（guard 会盖到读完）
    if (size > LAZY_BOOT_BYTES) {
      return { rel: fileRel, name, ext: ext ? `.${ext}` : '', size, mtimeMs, readKB: maxKB, lazy: true };
    }
    try {
      const r = await api.read(fileRel, maxKB);
      return {
        rel: fileRel,
        name,
        ext: ext ? `.${ext}` : '',
        text: typeof r?.content === 'string' ? r.content : '',
        encoding: r?.encoding || 'utf-8',
        truncated: !!r?.truncated,
        size: Number(r?.size) || size,
        mtimeMs: Number(r?.mtimeMs) || mtimeMs,
        readKB: maxKB,
      };
    } catch {
      return size > 0 ? { rel: fileRel, name, ext: ext ? `.${ext}` : '', size, mtimeMs, readKB: maxKB, lazy: true } : null;
    }
  })();

  const storageP = perms.includes('storage')
    ? api.pluginStorage(pluginId).catch(() => null)
    : Promise.resolve(null);

  const htmlP = fetch(entryUrl, { credentials: 'same-origin', cache: 'no-cache' }).then((r) => {
    if (!r.ok) throw new Error(`插件入口加载失败（HTTP ${r.status}）`);
    return r.text();
  });

  const [file, storage, html] = await Promise.all([fileP, storageP, htmlP]);
  const boot = { v: 1, pluginId, locale: 'zh-CN', theme: readThemeVars(), file, storage, lazy: !!file?.lazy };
  return { src: createBootPageUrl(html, entryUrl, boot), file };
}

export default function PluginWindow({ win }) {
  const s = useStore();
  const pluginId = win.props?.pluginId || '';
  const fileRel = win.props?.fileRel || '';
  const plugin = (s.plugins || []).find((p) => p.id === pluginId) || null;
  const entryUrl = plugin?.entryUrl || '';
  const perms = plugin?.permissions || [];

  const frameRef = useRef(null);
  const readyTimer = useRef(null);
  const readySeen = useRef(false);
  const bootUrlRef = useRef('');
  const [nonce, setNonce] = useState(0);   // 「重新加载」= 换 key 重建 iframe
  const [boot, setBoot] = useState(null);  // {src, file}：首帧页面就绪前的 src=null（只露窗口底色）
  const [failed, setFailed] = useState('');

  const clearReadyTimer = () => { if (readyTimer.current) { clearTimeout(readyTimer.current); readyTimer.current = null; } };

  // iframe 加载后 10 秒还没 cn:ready → 错误面板（含 load 事件都没来的 404 场景）
  const armReadyTimer = () => {
    clearReadyTimer();
    readyTimer.current = setTimeout(() => {
      readyTimer.current = null;
      setFailed('插件在 10 秒内没有响应（没有收到 cn:ready）。可能是页面没有引入插件 SDK，或入口脚本报错。');
    }, READY_TIMEOUT);
  };

  useEffect(() => clearReadyTimer, []);

  // 窗口消失（被关 / 被卸载）时清掉脏标记：否则 beforeunload 会为一个不存在的窗口拦住刷新
  useEffect(() => () => markWindowDirty(win.id, false), [win.id]);

  // 首帧启动载荷：entryUrl / 文件 / storage / 主题读齐后生成 blob: 页面。
  // 这段时间窗口只显示与 --win-bg 同色的底，不挂 spinner、不显示插件默认态。
  useEffect(() => {
    if (!plugin || !entryUrl) return undefined;
    let cancelled = false;
    readySeen.current = false;
    setBoot(null);
    preparePluginBoot(plugin, fileRel).then((next) => {
      if (cancelled) {
        if (next.src.startsWith('blob:')) URL.revokeObjectURL(next.src);
        return;
      }
      bootUrlRef.current = next.src.startsWith('blob:') ? next.src : '';
      setBoot(next);
    }, () => {
      // 启动载荷失败（入口 404 / 文件读不了）：退回原来的 iframe src，插件按旧路径自己读
      if (!cancelled) setBoot({ src: entryUrl, file: null, fallback: true });
    });
    return () => {
      cancelled = true;
      if (bootUrlRef.current) {
        URL.revokeObjectURL(bootUrlRef.current);
        bootUrlRef.current = '';
      }
    };
  }, [entryUrl, pluginId, fileRel, nonce]);

  // iframe 挂载（首次 / 重新加载）就开始计时：入口 404 时不会触发 load，只能靠它兜底
  useEffect(() => {
    if (failed || !entryUrl || !boot || readySeen.current) return undefined;
    armReadyTimer();
    return clearReadyTimer;
  }, [nonce, failed, entryUrl, boot]);

  // 插件已被卸载（或窗口比插件列表先恢复）时不留一个空白 iframe
  useEffect(() => {
    if (!pluginId) setFailed('窗口缺少插件标识（props.pluginId）');
    else if (!plugin) setFailed(`插件「${pluginId}」未安装或已被卸载`);
  }, [pluginId, plugin]);

  const send = useCallback((msg) => {
    const frame = frameRef.current;
    if (!frame?.contentWindow) return;
    // 沙箱 iframe 是 opaque origin，targetOrigin 只能是 '*'（'null' 不能作为 targetOrigin）
    try { frame.contentWindow.postMessage(msg, '*'); } catch { /* 窗口已销毁：忽略 */ }
  }, []);

  const sendInit = useCallback(() => {
    // file: 有文件关联时是 {rel,name,ext}，从应用图标启动时是 null（旧行为不变）
    send({ type: 'cn:init', v: 1, pluginId, theme: readThemeVars(), locale: 'zh-CN', file: filePayloadOf(fileRel) });
  }, [pluginId, send, fileRel]);

  // 主题切换：把新的变量表增量推给插件（协议里的可选 cn:theme）
  useEffect(() => bus.on('theme-changed', () => {
    if (!frameRef.current) return;
    send({ type: 'cn:theme', theme: readThemeVars() });
  }), [send]);

  const invoke = useCallback(async (method, params) => {
    const p = params && typeof params === 'object' ? params : {};
    const need = (perm) => {
      if (!perms.includes(perm)) throw new CallError('PERMISSION_DENIED', `插件没有声明 ${perm} 权限`);
    };
    switch (method) {
      case 'storage.get': {
        need('storage');
        return await api.pluginStorage(pluginId);
      }
      case 'storage.set': {
        need('storage');
        if (!('data' in p)) throw new CallError('INVALID_ARGUMENT', 'storage.set 缺少 data');
        return await api.pluginStorageSet(pluginId, p.data);
      }
      case 'fs.list': {
        need('fs.read');
        const rel = checkRelPath(p.path);
        const r = await api.list(rel);
        return { entries: (r.entries || []).map((e) => ({ name: e.name, dir: e.type === 'dir', size: e.size, mtime: e.mtimeMs })) };
      }
      case 'fs.readText': {
        need('fs.read');
        const rel = checkRelPath(p.path);
        // maxKB：插件可显式请求读取上限（服务端硬上限 8MB）；不传就保持历史行为（512KB）
        let maxKB;
        if (p.maxKB != null) {
          const n = Number(p.maxKB);
          if (!Number.isFinite(n) || n <= 0) throw new CallError('INVALID_ARGUMENT', 'fs.readText 的 maxKB 必须是正数');
          maxKB = Math.min(Math.ceil(n), READ_MAX_KB);
        }
        const r = await api.read(rel, maxKB);
        // 返回形状（docs §6.2）：{text, encoding, truncated, size, mtimeMs}
        return {
          text: r.content,
          encoding: r.encoding,
          truncated: !!r.truncated,
          size: r.size,
          mtimeMs: r.mtimeMs,
        };
      }
      case 'fs.readBinary': {
        // 本地图片预览：权限沿用 fs.read（不新增权限），返回 data URL —— 插件只能拿到
        // 「这张图长什么样」，拿不到原始字节，也读不了非图片类型
        need('fs.read');
        const rel = normalizeBinaryRel(p.path);
        let maxBytes = BINARY_DEFAULT_BYTES;
        if (p.maxBytes != null) {
          const n = Number(p.maxBytes);
          if (!Number.isFinite(n) || n <= 0) {
            throw new CallError('INVALID_ARGUMENT', 'fs.readBinary 的 maxBytes 必须是正数');
          }
          maxBytes = Math.min(Math.ceil(n), BINARY_HARD_MAX_BYTES);
        }
        return await readImageDataUrl(rel, maxBytes);
      }
      case 'fs.writeText': {
        need('fs.write');
        const rel = checkRelPath(p.path);
        checkTextBytes(p.text, 'text', MAX_WRITE_BYTES, 'fs.writeText');
        // force:true —— 插件的写入是一次完整覆盖，不带编辑器的「外部变更」冲突检测
        const r = await api.write({ path: rel, content: p.text, force: true });
        return { ok: true, size: r.size };
      }
      case 'clipboard.writeText': {
        need('clipboard.write');
        checkTextBytes(p.text, 'text', MAX_CLIPBOARD_BYTES, 'clipboard.writeText');
        await navigator.clipboard.writeText(p.text);
        return { ok: true };
      }
      case 'notify': {
        // 没有 notify 权限：忽略并 warn，不打断插件（文档 §3 的声明式约束）
        if (!perms.includes('notify')) {
          console.warn('[plugin] 忽略通知：插件没有 notify 权限', pluginId, p.title);
          return { ok: false, ignored: true };
        }
        const title = checkText(p.title ?? '', 'title', 200).trim() || plugin?.name || '插件通知';
        const body = checkText(p.body ?? '', 'body', 2000);
        notify({ type: 'info', title, body });
        return { ok: true };
      }
      case 'ui.setTitle': {
        const title = checkText(p.title, 'title', 200).trim();
        if (!title) throw new CallError('INVALID_ARGUMENT', 'title 不能为空');
        setWindowTitle(win.id, title);
        return { ok: true };
      }
      case 'ui.markDirty': {
        if (typeof p.dirty !== 'boolean') throw new CallError('INVALID_ARGUMENT', 'ui.markDirty 的 dirty 必须是布尔值');
        markWindowDirty(win.id, p.dirty);
        return { ok: true, dirty: p.dirty };
      }
      case 'ui.openExternal': {
        // 插件无法用 window.open（沙箱没有 allow-popups），外链统一交给宿主开：
        // 这里就是那道闸门 —— 只放行 http / https / mailto，其它协议一律 INVALID_ARGUMENT
        // （javascript: 会变成“在用户浏览器里执行代码”，data:/file: 同理，全部拒掉）
        const raw = typeof p.url === 'string' ? p.url.trim() : '';
        if (!raw) throw new CallError('INVALID_ARGUMENT', 'ui.openExternal 缺少 url');
        if (raw.length > 4096) throw new CallError('INVALID_ARGUMENT', 'ui.openExternal 的 url 过长');
        let parsed;
        try {
          parsed = new URL(raw);
        } catch {
          throw new CallError('INVALID_ARGUMENT', 'ui.openExternal 只接受绝对地址（需要带 http:// 或 https:// 或 mailto:）');
        }
        if (!OPEN_EXTERNAL_PROTOCOLS.includes(parsed.protocol)) {
          throw new CallError('INVALID_ARGUMENT',
            `ui.openExternal 只允许 http / https / mailto，收到 ${parsed.protocol}`);
        }
        const href = parsed.href;
        // 注意：`noopener` 在规范里要求 window.open 返回 null，所以不能拿返回值判断成败；
        // 只有“调用直接抛错”才算没打开，此时退化成复制链接（用户还能自己粘到浏览器）。
        let threw = false;
        try {
          window.open(href, '_blank', 'noopener,noreferrer');
        } catch {
          threw = true;
        }
        if (!threw) return { ok: true, opened: true, copied: false, url: href };
        let copied = false;
        try {
          await navigator.clipboard.writeText(href);
          copied = true;
        } catch {
          // 非安全上下文（http://IP 部署）里 navigator.clipboard 不可用，退回 execCommand
          try {
            const ta = document.createElement('textarea');
            ta.value = href;
            ta.setAttribute('readonly', '');
            ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
            document.body.appendChild(ta);
            ta.select();
            copied = document.execCommand('copy');
            ta.remove();
          } catch { copied = false; }
        }
        return { ok: true, opened: false, copied, url: href };
      }
      case 'ui.close': {
        // 脏状态不允许插件自己把窗口关掉：数据是用户的，宿主不替它丢；
        // 插件要关就先 markDirty(false)（如已保存），或者让用户点 X 确认
        if (isWindowDirty(win.id)) {
          throw new CallError('UNSAVED_CHANGES', '窗口还有未保存的更改，请先保存并 markDirty(false)');
        }
        closeWindow(win.id);
        return { ok: true };
      }
      default:
        throw new CallError('NOT_SUPPORTED', `不支持的调用：${String(method)}`);
    }
  }, [perms, pluginId, plugin, win.id]);

  // 收消息：source + origin 双校验（沙箱 iframe 的 origin 一定是 'null'）
  useEffect(() => {
    const onMessage = (ev) => {
      const frame = frameRef.current;
      if (!frame || !frame.contentWindow) return;
      if (ev.source !== frame.contentWindow) return;
      if (ev.origin !== 'null') return;
      const d = ev.data;
      if (!d || typeof d !== 'object') return;

      if (d.type === 'cn:ready') {
        readySeen.current = true;
        clearReadyTimer();
        return;
      }
      if (d.type !== 'cn:call') return;

      const id = d.id;
      if (typeof id !== 'string' && typeof id !== 'number') return;
      if (typeof d.method !== 'string' || !d.method) {
        send({ type: 'cn:result', id, ok: false, error: { code: 'INVALID_ARGUMENT', message: 'method 必须是非空字符串' } });
        return;
      }
      withTimeout(invoke(d.method, d.params)).then(
        (value) => send({ type: 'cn:result', id, ok: true, value }),
        (e) => send({
          type: 'cn:result',
          id,
          ok: false,
          error: {
            code: e?.isProtocol ? e.code : 'FAILED',
            message: e?.message || '调用失败',
          },
        }),
      );
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [invoke, send]);

  const onLoad = () => {
    sendInit();
    // 启动载荷页面会在 SDK 加载后立即回 cn:ready（早于 iframe load / 插件首轮渲染）；
    // 已经收到就不要再武装 10 秒兜底，否则 8MB 文档在慢 CPU 上会被误判成「插件没响应」。
    if (!readySeen.current) armReadyTimer();
  };

  const reload = () => {
    clearReadyTimer();
    readySeen.current = false;
    setFailed('');
    setNonce((n) => n + 1);
  };

  if (failed) {
    return (
      <div className="plugin-window">
        <div className="plugin-error" role="alert">
          <span className="plugin-error-icon"><IconPlugin size={34} /></span>
          <div className="plugin-error-title">插件无法加载</div>
          <div className="plugin-error-body">{failed}</div>
          <button type="button" className="btn plugin-error-retry" onClick={reload}>
            <IconRefresh size={14} /><span>重新加载</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="plugin-window">
      {boot ? (
        <iframe
          key={nonce}
          ref={frameRef}
          className="plugin-frame"
          // 正常是注入了 __CN_BOOT__ 的 blob: 页面；启动载荷失败时退回 entryUrl
          src={boot.src}
          title={plugin?.name || '插件'}
          // ⚠️ 绝不能加 allow-same-origin：加上就等于把宿主的 cookie / DOM 交给插件
          sandbox="allow-scripts allow-forms"
          referrerPolicy="no-referrer"
          onLoad={onLoad}
          onError={() => setFailed('插件入口页面加载失败（entryUrl 打不开），请检查插件包或重新安装。')}
        />
      ) : (
        <div className="plugin-boot" aria-hidden="true" />
      )}
    </div>
  );
}
