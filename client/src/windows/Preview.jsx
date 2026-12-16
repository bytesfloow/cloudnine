import React, { useEffect, useRef, useState } from 'react';
import { useStore, setWindowTitle, updateWindowProps, notify, basename, fmtSize, fmtTime, fileCat, extname } from '../store.js';
import { api } from '../api.js';
import { FileIcon } from '../icons.jsx';
import { IconChevLeft, IconChevRight } from './finder/FinderIcons.jsx';
import ImageViewer, { useImageView, MIN_ZOOM, MAX_ZOOM } from './ImageViewer.jsx';
import { openInEditor } from '../fsops.js';
import DataTable from '../components/DataTable.jsx';
import ErrorBanner from '../components/ErrorBanner.jsx';
import Tooltip from '../components/Tooltip.jsx';

// 图片缩放/旋转工具组：预览窗口底部统一操作条与移动端预览共用
// onDownload：移动端预览把「下载」并入本工具条（旋转右侧），桌面预览窗口不用
function ZoomTools({ view, onDownload }) {
  return (
    <div className="preview-zoom">
      <button className="btn btn-small" onClick={() => view.setZoom((z) => Math.max(MIN_ZOOM, z - 0.25))} title="缩小">−</button>
      <span className="preview-zoom-val">{Math.round(view.zoom * 100)}%</span>
      <button className="btn btn-small" onClick={() => view.setZoom((z) => Math.min(MAX_ZOOM, z + 0.25))} title="放大">＋</button>
      <button className="btn btn-small zoom-fit" onClick={() => view.reset()} title="适应窗口（双击图片可复位）">适应</button>
      <button className="btn btn-small" onClick={() => view.setRotate((r) => (r + 90) % 360)}>旋转</button>
      {onDownload && <span className="preview-sep" />}
      {onDownload && <button className="btn btn-small zoom-download" onClick={onDownload}>下载</button>}
    </div>
  );
}

// 缩放/旋转/平移状态：预览窗口把缩放工具并入底部统一操作条，故由窗口持有并下传；
// 移动端预览未传 view 时，由本组件自持状态。
function useViewState(controlled) {
  const local = useImageView();
  return controlled || local;
}

// 视频预览：优先走 <video src> 直连流式播放；如果浏览器/插件拦截了 media 请求
// 导致直接报错，则自动用普通 fetch 把文件取回并通过 blob URL 交给播放器。
// 正常环境不会多下载一份；只有在直连失败时才兜底。
const VIDEO_MIME = {
  mp4: 'video/mp4', webm: 'video/webm', ogg: 'video/ogg', mov: 'video/quicktime', mkv: 'video/x-matroska',
};

function VideoPreview({ src, binarySrc = '', encodedSrc = '', mime = 'video/mp4' }) {
  const [blobSrc, setBlobSrc] = useState('');
  const [failed, setFailed] = useState(false);
  const triedRef = useRef(false);

  useEffect(() => {
    setBlobSrc('');
    setFailed(false);
    triedRef.current = false;
  }, [src]);

  useEffect(() => () => {
    if (blobSrc) URL.revokeObjectURL(blobSrc);
  }, [blobSrc]);

  async function onVideoError() {
    if (triedRef.current) { setFailed(true); return; }
    triedRef.current = true;
    // 兜底 1：用无视频特征的普通二进制响应取回字节，再本地还原成视频 Blob
    try {
      const r = await fetch(binarySrc || src, { credentials: 'same-origin' });
      if (!r.ok) throw new Error(String(r.status));
      const blob = await r.blob();
      if (!blob.size) throw new Error('empty');
      setBlobSrc(URL.createObjectURL(new Blob([blob], { type: mime })));
      return;
    } catch { /* 继续尝试文本编码通道 */ }
    // 兜底 2：连响应体魔数都被检查时，用纯文本 base64 取回再解码
    try {
      const r = await fetch(encodedSrc || binarySrc || src, { credentials: 'same-origin' });
      if (!r.ok) throw new Error(String(r.status));
      const text = (await r.text()).trim();
      if (!text) throw new Error('empty');
      const bin = atob(text);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      setBlobSrc(URL.createObjectURL(new Blob([bytes], { type: mime })));
    } catch {
      setFailed(true);
    }
  }

  if (failed) {
    return (
      <ErrorBanner
        className="preview-error"
        variant="block"
        severity="error"
        message="无法播放这个视频：浏览器不支持它的编码，或文件已损坏。可以下载后用本地播放器打开。"
      />
    );
  }
  return (
    <video
      key={blobSrc || src}
      className="preview-media"
      src={blobSrc || src}
      controls
      autoPlay
      playsInline
      preload="auto"
      onError={onVideoError}
    />
  );
}

// 预览内容组件：桌面预览窗口、移动端预览共用
// onDownload：移动端预览传入后，「下载」按钮出现在底部缩放工具条内
export function PreviewContent({ path, compact = false, onEdit, view, onDownload }) {
  const cat = fileCat(path, 'file');
  const v = useViewState(view);
  const [mdView, setMdView] = useState('render');
  // APPS-14：csv/tsv 走表格预览；「查看原文」是显式切换（默认表格），不再是不可达分支
  const [csvView, setCsvView] = useState('table');
  const isCsv = ['csv', 'tsv'].includes(extname(path));
  const [text, setText] = useState(null);
  const [archiveEntries, setArchiveEntries] = useState(null);
  const [officeHtml, setOfficeHtml] = useState(null);
  const [stat, setStat] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setError(''); setText(null); setArchiveEntries(null); setOfficeHtml(null);
    setCsvView('table');
    // 受控模式（预览窗口）由窗口在切换文件时重置缩放/旋转
    if (!view) v.reset();
    if (!view) v.setRotate(0);
    api.stat(path).then(setStat).catch(() => {});
    if (['text', 'code'].includes(cat)) {
      api.read(path).then((r) => setText(r)).catch((e) => setError(e.message));
    } else if (cat === 'archive') {
      api.archiveList(path).then((r) => setArchiveEntries(r.entries)).catch((e) => setArchiveEntries({ error: e.message }));
    }
  }, [path]);

  if (error) return <ErrorBanner className="preview-error" variant="block" severity="error" message={error} />;

  const src = ['video', 'audio'].includes(cat) ? api.mediaUrl(path) : api.downloadUrl(path, true);

  if (cat === 'image') {
    return (
      <div className="preview-image">
        {/* 滚轮/双指缩放 + 拖拽平移，由 ImageViewer 承载手势 */}
        <ImageViewer src={src} alt={basename(path)} view={v} />
        {/* 缩放工具统一放在窗口底部操作条里；独立使用时（移动端）才自带 */}
        {!view && (
          <div className="preview-toolbar">
            <ZoomTools view={v} onDownload={onDownload} />
            <span className="preview-hint">
              <span className="hint-fine">滚轮缩放 · </span>
              <span className="hint-coarse">双指缩放 · </span>
              拖动平移 · 双击复位
            </span>
          </div>
        )}
      </div>
    );
  }
  if (cat === 'video') return (
    <VideoPreview
      src={src}
      binarySrc={api.mediaUrl(path, true, 'raw=1')}
      encodedSrc={api.mediaUrl(path, true, 'raw=1&b64=1')}
      mime={VIDEO_MIME[extname(path)] || 'video/mp4'}
    />
  );
  if (cat === 'audio') return (
    <div className="preview-audio">
      <div className="audio-art">♪</div>
      <audio src={src} controls autoPlay />
    </div>
  );
  if (cat === 'pdf') return <iframe className="preview-pdf" src={src} title={basename(path)} />;

  // csv/tsv 的分类仍是 text（编辑器 / 类型角标不受影响），但预览优先走表格：
  // 只有「查看原文」才回到文本分支（旧实现把 csv 归到 text 后表格分支永远不可达）。
  if ((cat === 'text' || cat === 'code') && !isCsv) {
    if (!text) return <Spin />;
    const isMd = extname(path) === 'md';
    return (
      <div className="preview-text">
        {isMd && (
          <div className="preview-toolbar">
            <button className={`btn btn-small${mdView === 'render' ? ' active' : ''}`} onClick={() => setMdView('render')}>渲染</button>
            <button className={`btn btn-small${mdView === 'source' ? ' active' : ''}`} onClick={() => setMdView('source')}>源码</button>
            {onEdit && <button className="btn btn-small" onClick={onEdit}>编辑</button>}
          </div>
        )}
        {isMd && mdView === 'render'
          ? <MdRender source={text.content} />
          : <pre className={`preview-pre mono${cat === 'code' ? ' code' : ''}`}>{text.content}{text.truncated ? '\n\n…（文件过大，已截断显示）' : ''}</pre>}
        {onEdit && !isMd && (
          <div className="preview-toolbar">
            <button className="btn btn-small" onClick={onEdit}>用编辑器打开</button>
          </div>
        )}
      </div>
    );
  }
  // 分隔符：优先按扩展名（.tsv 用制表符）；其余逗号。带引号的字段按 RFC 4180 解析，
  // 否则「a,"b,c",d」会被拆成 4 列，比原始文本更难读。
  if (isCsv) {
    if (!text) return <Spin />;
    const sep = extname(path) === 'tsv' ? '\t' : ',';
    const all = parseDelimited(text.content, sep);
    const rows = all.slice(0, 1000);
    const head = rows[0] || [];
    const body = rows.slice(1).map((cells, i) => ({ i, cells }));
    const columns = head.map((h, i) => ({
      key: `c${i}`,
      label: h || `列 ${i + 1}`,
      width: 160,
      sortValue: (r) => r.cells[i],
      render: (r) => r.cells[i],
    }));
    // 列多时表格自己变宽（每列 160），横向滚动只发生在 .ui-table-wrap 内
    const minWidth = columns.length ? columns.length * 160 : 0;
    const truncated = text.truncated || all.length > rows.length;
    return (
      <div className="preview-csv">
        <div className="preview-csv-toolbar">
          <button
            className={`btn btn-small${csvView === 'table' ? ' active' : ''}`}
            onClick={() => setCsvView('table')}
            aria-pressed={csvView === 'table'}
          >表格</button>
          <button
            className={`btn btn-small${csvView === 'raw' ? ' active' : ''}`}
            onClick={() => setCsvView('raw')}
            aria-pressed={csvView === 'raw'}
          >查看原文</button>
          <span className="preview-csv-meta">
            {body.length} 行 · {columns.length} 列{truncated ? ' · 已截断显示前 1000 行' : ''}
          </span>
          {onEdit && csvView === 'raw' && <button className="btn btn-small" onClick={onEdit}>用编辑器打开</button>}
        </div>
        {csvView === 'table' ? (
          <DataTable
            columns={columns}
            rows={body}
            rowKey={(r) => r.i}
            minWidth={minWidth}
            ariaLabel="CSV 预览"
          />
        ) : (
          <pre className="preview-pre mono">{text.content}{truncated ? '\n\n…（文件过大，已截断显示）' : ''}</pre>
        )}
      </div>
    );
  }
  if (cat === 'archive') {
    const columns = [
      { key: 'name', label: '包内路径', width: '78%', sortValue: (e) => e.name, render: (e) => e.name },
      { key: 'size', label: '大小', width: '22%', align: 'right', sortValue: (e) => (e.dir ? -1 : e.size), render: (e) => (e.dir ? '—' : fmtSize(e.size)) },
    ];
    return (
      <div className="preview-archive">
        {archiveEntries?.error ? <ErrorBanner className="preview-error" variant="inline" severity="error" message={archiveEntries.error} /> : (
          <DataTable
            columns={columns}
            rows={archiveEntries || []}
            rowKey={(e, i) => `${i}:${e.name}`}
            compact
            ariaLabel="压缩包内清单"
          />
        )}
      </div>
    );
  }
  if (cat === 'office') {
    const e = extname(path);
    if (!officeHtml && !error) {
      loadOffice(e, src).then(setOfficeHtml).catch((err2) => setError(`无法在线预览：${err2.message}，请下载后查看`));
    }
    if (officeHtml?.error) return (
      <ErrorBanner
        className="preview-error"
        variant="block"
        severity="error"
        message={officeHtml.error}
        actions={<button className="btn btn-small" onClick={() => window.open(api.downloadUrl(path))}>下载文件</button>}
      />
    );
    return <div className="preview-office" dangerouslySetInnerHTML={{ __html: officeHtml?.html || '' }} />;
  }
  // 其他/未知：文件信息卡
  return (
    <div className="preview-unknown">
      <FileIcon name={path} type="file" size={64} />
      <h3>{basename(path)}</h3>
      {stat && (
        <table className="ui-table about-table">
          <tbody>
            <tr><td>大小</td><td>{fmtSize(stat.size)}</td></tr>
            <tr><td>修改时间</td><td>{fmtTime(stat.mtimeMs)}</td></tr>
            <tr><td>权限</td><td className="mono">{stat.modeStr}</td></tr>
          </tbody>
        </table>
      )}
      <button className="btn btn-primary" onClick={() => window.open(api.downloadUrl(path))}>下载文件</button>
    </div>
  );
}

// CSV / TSV 解析（RFC 4180）：带引号的字段内部可以包含分隔符、换行与 "" 转义。
// 只在前端做展示，不追求完整方言支持；解析失败就退回按行 split。
function parseDelimited(content, sep) {
  const text = String(content ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === '') { quoted = true; continue; }
    if (ch === sep) { row.push(cell); cell = ''; continue; }
    if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; continue; }
    cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  // 末尾空行不算数据行
  while (rows.length && rows[rows.length - 1].length === 1 && rows[rows.length - 1][0] === '') rows.pop();
  return rows;
}

async function loadOffice(ext, src) {
  try {
    if (ext === 'docx') {
      const mammoth = (await import('mammoth')).default;
      const res = await fetch(src);
      const buf = await res.arrayBuffer();
      const r = await mammoth.convertToHtml({ arrayBuffer: buf });
      return { html: r.value };
    }
    if (ext === 'xlsx' || ext === 'xls') {
      const XLSX = await import('xlsx');
      const res = await fetch(src);
      const buf = await res.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      let html = '';
      for (const name of wb.SheetNames.slice(0, 5)) {
        html += `<h4>${name}</h4>` + XLSX.utils.sheet_to_html(wb.Sheets[name]);
      }
      return { html };
    }
    return { error: '该格式暂不支持在线预览' };
  } catch (e) {
    return { error: `预览失败：${e.message}` };
  }
}

function MdRender({ source }) {
  const [html, setHtml] = useState('');
  useEffect(() => {
    import('marked').then(({ marked }) => setHtml(marked.parse(source, { breaks: true })));
  }, [source]);
  return <div className="md-render" dangerouslySetInnerHTML={{ __html: html }} />;
}

const Spin = () => <div className="finder-loading"><div className="boot-spinner" /></div>;

// 预览窗口（含同目录导航）
export default function PreviewWindow({ win }) {
  const { path, siblings, index } = win.props;
  const s = useStore();
  // 缩放/旋转/平移由窗口持有：工具统一收敛到底部操作条，不再浮在图片上方
  const view = useImageView();
  useEffect(() => { setWindowTitle(win.id, basename(path)); }, [path, win.id]);
  // 切换文件时重置缩放/旋转/平移
  useEffect(() => { view.reset(); view.setRotate(0); }, [path]);

  const nav = (delta) => {
    if (!siblings || siblings.length < 2) return;
    const n = (index + delta + siblings.length) % siblings.length;
    updateWindowProps(win.id, { path: siblings[n], index: n });
  };

  const isImage = fileCat(path, 'file') === 'image';
  // 「用编辑器打开」只有一条路径：文本/Markdown 视图与图片视图共用。
  // 必须走 fsops.openInEditor 的入口守卫：图片/压缩包等非文本会被拦下并给出提示，
  // 而不是直接把 PNG 当文本塞进编辑器（旧实现绕过守卫，乱码且能保存，会写坏原图）。
  const openInEditorGuarded = () => openInEditor(path, basename(path));

  return (
    <div className="preview-window">
      {siblings?.length > 1 && (
        <div className="preview-nav">
          <Tooltip label="上一个" placement="bottom">
            <button className="tb-btn" onClick={() => nav(-1)} title="上一个"><IconChevLeft /></button>
          </Tooltip>
          <span className="preview-nav-count">{(index ?? 0) + 1} / {siblings.length}</span>
          <Tooltip label="下一个" placement="bottom">
            <button className="tb-btn" onClick={() => nav(1)} title="下一个"><IconChevRight /></button>
          </Tooltip>
        </div>
      )}
      <div className="preview-body">
        <PreviewContent
          path={path}
          view={view}
          onEdit={openInEditorGuarded}
        />
      </div>
      {/* 统一操作条：缩放/旋转 与 下载/复制路径 收拢在一起（文件名只在窗口标题栏出现一次） */}
      <div className="preview-actions">
        {isImage && <ZoomTools view={view} />}
        {isImage && <span className="preview-sep" />}
        {isImage && <button className="btn btn-small" onClick={openInEditorGuarded}>用编辑器打开</button>}
        <button className="btn btn-small" onClick={() => window.open(['video', 'audio'].includes(fileCat(path, 'file')) ? api.mediaUrl(path, false) : api.downloadUrl(path))}>下载</button>
        <button className="btn btn-small" onClick={() => navigator.clipboard?.writeText('/' + path).then(() => notify({ title: '路径已复制' }))}>复制路径</button>
      </div>
    </div>
  );
}
