import { Router } from 'express';
import fsp from 'node:fs/promises';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import archiver from 'archiver';
import mime from 'mime-types';
import { config, dirs, toAbs, toRel } from './config.js';
import { safeJoin, sanitizeName, uid, err, uniqueName } from './util.js';
import { requireLogin } from './auth.js';

export const transferRouter = Router();
transferRouter.use(requireLogin);

// ================= 流错误处理 =================
// 裸 pipe 不转发错误：没人监听 'error' 时 Node 会让整个进程退出（这些链路跑在流回调里，
// index.js 的 next(e) 接不到）。下面两个函数的职责：两端都挂 'error'，并且失败时
// 该返回 JSON 就返回 JSON，已经发了数据就直接断开连接。
function onceError(fn) {
  let called = false;
  return (e) => { if (called) return; called = true; fn(e); };
}

/**
 * 文件流 → 响应（单文件下载，含 Range 请求）。
 * - 源流报错（文件被删、磁盘读错）：头还没发出去就交给 express 返回中文错误；
 *   已经在传了（headersSent）就 res.destroy()，不能挂着一个永远传不完的响应。
 * - 客户端中途断开（关标签页/取消下载）：销毁读流，别继续白读磁盘。
 */
function pipeFileToResponse(stream, res, next) {
  const fail = onceError((e) => {
    stream.destroy();
    console.error('[transfer] 下载流出错:', e?.code || e?.message || e);
    if (res.headersSent || res.writableEnded) return res.destroy();
    // 头还没发出去：撤掉与文件相关的响应头，否则 Content-Length 是文件大小、
    // 实际要返回 JSON 错误，客户端会一直等剩余字节
    res.removeHeader('Content-Length');
    res.removeHeader('Content-Range');
    res.removeHeader('Content-Type');
    res.removeHeader('Content-Disposition');
    next(err(500, '读取文件失败，下载已中断（文件可能已被移动或删除）'));
  });
  stream.on('error', fail);
  res.on('error', fail);
  res.on('close', () => { if (!res.writableEnded) stream.destroy(); });
  stream.pipe(res);
}

// ================= 分片上传 =================
// init → PUT chunk*（顺序追加）→ finish；断点续传：init 传 uploadId 续传 .part
const uploads = new Map(); // id -> {destDir, finalName, partPath, received, size}

transferRouter.post('/upload/init', async (req, res, next) => {
  try {
    const { destDir, name, size, relativePath, policy, uploadId } = req.body || {};
    let dest = safeJoin(config.fileRoot, destDir || '');
    const rawName = path.basename(String(relativePath || name || ''));
    const fileName = sanitizeName(rawName);
    const maxBytes = config.maxUploadMB * 1024 * 1024;
    if (size && Number(size) > maxBytes) throw err(413, `文件超过大小上限（${config.maxUploadMB} MB）`);

    // 保留相对目录结构（文件夹上传）
    const subDir = path.posix.dirname(String(relativePath || '').replace(/\\/g, '/'));
    if (relativePath && subDir && subDir !== '.') {
      dest = safeJoin(dest, subDir);
      await fsp.mkdir(dest, { recursive: true });
    }

    let finalName = fileName;
    const exists = fs.existsSync(path.join(dest, fileName));
    if (exists) {
      if (policy === 'skip') return res.json({ skip: true });
      if (policy !== 'overwrite') finalName = uniqueName(dest, fileName); // 默认自动重命名
    }

    const id = (uploadId && fs.existsSync(path.join(dirs.uploads, String(uploadId) + '.part'))) ? String(uploadId) : uid();
    const partPath = path.join(dirs.uploads, id + '.part');
    let received = 0;
    try { received = (await fsp.stat(partPath)).size; } catch { /* 新上传 */ }

    uploads.set(id, { destDir: dest, finalName, partPath, received, size: Number(size) || 0 });
    res.json({ uploadId: id, finalName, offset: received });
  } catch (e) { next(e); }
});

const rawBody = express.raw({ type: () => true, limit: '17mb' });

transferRouter.put('/upload/chunk/:id', rawBody, async (req, res, next) => {
  try {
    const rec = uploads.get(req.params.id);
    if (!rec) throw err(404, '上传会话不存在或已过期');
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw err(400, '空分片');
    if (rec.size && rec.received + req.body.length > rec.size + 1024 * 1024) throw err(413, '超出声明大小');
    await fsp.appendFile(rec.partPath, req.body);
    rec.received += req.body.length;
    res.json({ offset: rec.received });
  } catch (e) { next(e); }
});

transferRouter.post('/upload/finish/:id', async (req, res, next) => {
  try {
    const rec = uploads.get(req.params.id);
    if (!rec) throw err(404, '上传会话不存在或已过期');
    const target = path.join(rec.destDir, rec.finalName);
    try { await fsp.rename(rec.partPath, target); }
    catch (e) {
      if (e.code === 'EXDEV') { await fsp.copyFile(rec.partPath, target); await fsp.rm(rec.partPath, { force: true }); }
      else throw e;
    }
    const st = await fsp.stat(target);
    uploads.delete(req.params.id);
    res.json({ path: toRel(target), name: rec.finalName, size: st.size });
  } catch (e) { next(e); }
});

transferRouter.post('/upload/abort/:id', async (req, res, next) => {
  try {
    const rec = uploads.get(req.params.id);
    if (rec) { await fsp.rm(rec.partPath, { force: true }).catch(() => {}); uploads.delete(req.params.id); }
    res.json({ ok: true });
  } catch (e) { next(e); }
});

transferRouter.get('/upload/status/:id', async (req, res, next) => {
  try {
    const rec = uploads.get(req.params.id);
    if (!rec) throw err(404, '上传会话不存在');
    res.json({ offset: rec.received });
  } catch (e) { next(e); }
});

// ================= 下载（Range 支持） =================
transferRouter.get('/download', async (req, res, next) => {
  try {
    // path 为明文相对路径；enc 为 base64url 编码的等价写法（前端媒体预览用，
    // 避免请求 URL 里直接带出 .mp4 等扩展名被部分网络链路/安全软件按规则重置连接）。
    let rel = req.query.path;
    if (req.query.enc != null) {
      try { rel = Buffer.from(String(req.query.enc), 'base64url').toString('utf8'); }
      catch { throw err(400, '参数错误'); }
    }
    const full = safeJoin(config.fileRoot, rel);
    const st = await fsp.stat(full);
    if (st.isDirectory()) throw err(400, '目录请使用打包下载');
    const inline = req.query.inline === '1';
    const raw = req.query.raw === '1';
    const name = path.basename(full);
    // 媒体兜底中转：raw 去掉 video/mp4 与 .mp4 文件名特征；b64 再以纯文本 base64 输送字节，
    // 规避部分安全软件/网络链路按响应类型或文件魔数直接重置连接。
    if (req.query.b64 === '1') {
      const buf = await fsp.readFile(full);
      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.setHeader('Content-Disposition', 'inline; filename="media.txt"');
      return res.end(buf.toString('base64'));
    }
    const ctype = raw ? 'application/octet-stream' : (mime.lookup(name) || 'application/octet-stream');

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', ctype);
    if (raw) {
      res.setHeader('Content-Disposition', 'inline; filename="media"');
    } else {
      const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
      res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    }

    const range = req.headers.range;
    if (range) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (m) {
        let start = m[1] === '' ? null : parseInt(m[1], 10);
        let end = m[2] === '' ? null : parseInt(m[2], 10);
        if (start == null) { // suffix range: 最后 N 字节
          start = Math.max(0, st.size - (end || 0)); end = st.size - 1;
        } else if (end == null || end >= st.size) end = st.size - 1;
        if (start > end || start >= st.size) {
          res.status(416).setHeader('Content-Range', `bytes */${st.size}`);
          return res.end();
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${st.size}`);
        res.setHeader('Content-Length', end - start + 1);
        const stream = fs.createReadStream(full, { start, end });
        pipeFileToResponse(stream, res, next);
        return;
      }
    }
    res.setHeader('Content-Length', st.size);
    if (req.method === 'HEAD') return res.end();
    const stream = fs.createReadStream(full);
    // 源流错误 / 客户端断开都由 pipeFileToResponse 处理
    pipeFileToResponse(stream, res, next);
  } catch (e) { next(e); }
});

// 多选/文件夹打包 zip 流式下载：GET /api/download/zip?paths=["a","b"]
transferRouter.get('/download/zip', async (req, res, next) => {
  try {
    let paths;
    try { paths = JSON.parse(String(req.query.paths || '[]')); } catch { throw err(400, '参数错误'); }
    if (!Array.isArray(paths) || !paths.length) throw err(400, '未选择文件');
    if (paths.length > 50) throw err(400, '一次最多打包 50 个项目');

    const zipName = `archive-${new Date().toISOString().slice(0, 10)}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    const ascii = zipName.replace(/[^\x20-\x7e]/g, '_');
    res.setHeader('Content-Disposition', `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(zipName)}`);

    const archive = archiver('zip', { zlib: { level: 5 } });
    // 打包出错（源文件读不到、压缩失败）与客户端中途断开都要有出口：
    // 以前 archive.on('error', next) 在头已经发出去后调 next，是挂着一个半截响应
    const fail = onceError((e) => {
      console.error('[transfer] 打包下载失败:', e?.code || e?.message || e);
      try { archive.abort(); } catch { /* 已经结束 */ }
      if (res.headersSent || res.writableEnded) return res.destroy(); // 已经开传：只能断
      res.removeHeader('Content-Length');
      res.removeHeader('Content-Type');
      res.removeHeader('Content-Disposition');
      next(e?.status ? e : err(500, `打包下载失败：${e?.message || '压缩过程中出错'}`));
    });
    archive.on('error', fail);
    res.on('error', fail);
    // 客户端断开（关标签页 / 取消下载）：中止打包，别继续读盘
    res.on('close', () => { if (!res.writableEnded) archive.abort(); });
    archive.pipe(res);
    for (const rel of paths) {
      const full = safeJoin(config.fileRoot, rel);
      const st = await fsp.lstat(full).catch(() => null);
      if (!st) continue;
      if (st.isDirectory()) archive.directory(full, path.basename(full));
      else if (st.isFile()) archive.file(full, { name: path.basename(full) });
    }
    await archive.finalize().catch(fail);
  } catch (e) { next(e); }
});
