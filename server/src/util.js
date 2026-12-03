import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export const err = (status, message, code) => new HttpError(status, message, code);

// ---------- 二进制嗅探（按真实字节，不信扩展名） ----------
/**
 * 判断一段字节是不是「文本编辑器不能碰」的内容。
 *
 * 为什么需要它：文件扩展名会撒谎。把 PNG 改名成 .txt 后，编辑器按 UTF-8 解不出来就会
 * 回退 GB18030，把任意字节「解」成一堆汉字——看起来像文本，一保存就把原文件写坏。
 * 所以进编辑器之前必须看真实字节：已知容器/图片/压缩/可执行文件的魔数，或样本里出现 NUL。
 *
 * 返回 { binary, mime, kind }；binary=false 时 mime/kind 为 null。
 * 只用于「能不能当文本打开」这一件事，不做完整类型识别。
 */
const MAGIC = [
  ['image/png', 'png', '89504e470d0a1a0a'],
  ['image/jpeg', 'jpeg', 'ffd8ff'],
  ['image/gif', 'gif', '47494638'],
  ['image/bmp', 'bmp', '424d'],
  ['image/x-icon', 'ico', '00000100'],
  ['image/psd', 'psd', '38425053'],
  ['application/pdf', 'pdf', '25504446'],
  ['application/zip', 'zip', '504b0304'], // 也是 docx/xlsx/pptx/jar/apk
  ['application/gzip', 'gzip', '1f8b'],
  ['application/x-bzip2', 'bzip2', '425a68'],
  ['application/x-xz', 'xz', 'fd377a585a00'],
  ['application/x-7z-compressed', '7z', '377abcaf271c'],
  ['application/vnd.rar', 'rar', '526172211a07'],
  ['application/x-elf', 'elf', '7f454c46'],
  ['application/x-msdownload', 'pe', '4d5a'],
  ['application/x-mach-binary', 'macho', 'cffaedfe'],
  ['application/x-sqlite3', 'sqlite', '53514c69746520666f726d6174203300'],
  ['video/matroska', 'matroska', '1a45dfa3'],
  ['audio/flac', 'flac', '664c6143'],
  ['audio/ogg', 'ogg', '4f676753'],
  ['audio/mpeg', 'mp3', '494433'],
  ['application/wasm', 'wasm', '0061736d'],
  ['font/woff', 'woff', '774f4646'],
  ['font/woff2', 'woff2', '774f4632'],
  ['font/otf', 'otf', '4f54544f'],
  ['font/ttf', 'ttf', '00010000'],
  ['application/java-vm', 'class', 'cafebabe'],
];
// RIFF 容器（WAV / AVI / WEBP）要看到第 8 字节的 FOURCC 才能分辨
export function sniffBinary(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return { binary: false, mime: null, kind: null };
  const text = { binary: false, mime: null, kind: null };
  const head = buf.subarray(0, 16);
  for (const [mime, kind, hex] of MAGIC) {
    if (head.length >= hex.length / 2 && head.subarray(0, hex.length / 2).toString('hex') === hex) {
      return { binary: true, mime, kind };
    }
  }
  const fourcc = (off) => buf.subarray(off, off + 4).toString('latin1');
  if (buf.length >= 12 && fourcc(0) === 'RIFF') {
    const f = fourcc(8);
    if (f === 'WAVE') return { binary: true, mime: 'audio/wav', kind: 'wav' };
    if (f === 'AVI ') return { binary: true, mime: 'video/x-msvideo', kind: 'avi' };
    if (f === 'WEBP') return { binary: true, mime: 'image/webp', kind: 'webp' };
  }
  // ISO BMFF（mp4 / mov / heic）：第 4..8 字节是 'ftyp'
  if (buf.length >= 12 && fourcc(4) === 'ftyp') return { binary: true, mime: 'video/mp4', kind: 'mp4' };

  // UTF-16 BOM：当前解码链只有 UTF-8 / GB18030，进来必乱码，保存必毁文件，按不可编辑处理
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) {
    return { binary: true, mime: 'text/utf-16', kind: 'utf-16' };
  }

  // 采样（前 8KB）里的 NUL 与控制字符：文本几乎不会出现，二进制一定出现
  const sample = buf.subarray(0, Math.min(buf.length, 8192));
  let nul = 0, ctrl = 0;
  for (const b of sample) {
    if (b === 0) nul++;
    else if (b < 0x09 || (b > 0x0d && b < 0x20)) ctrl++;
  }
  if (nul > 0) return { binary: true, mime: 'application/octet-stream', kind: 'nul' };
  if (ctrl / sample.length > 0.1) return { binary: true, mime: 'application/octet-stream', kind: 'control' };
  return text;
}

// 越权校验：任何路径必须落在 root 内部
export function safeJoin(root, rel) {
  const r = path.resolve(root);
  const t = path.resolve(r, rel == null ? '' : String(rel).replace(/^\/+/, ''));
  if (t !== r && !t.startsWith(r + path.sep)) throw err(400, '非法路径');
  return t;
}

// ---------- 分享路径校验 ----------
/**
 * 分享只允许 FILE_ROOT 内的普通文件。三道关卡缺一不可：
 *   1. 目标是目录 → 拒绝（分享只发单个文件）
 *   2. 目标本身是符号链接 → 拒绝（lstat 才能看到链接本身）
 *   3. 路径上任何一级是符号链接 → 拒绝（软链可以藏在父目录里，只查文件本身不够）
 *   4. 解析后的真实路径必须仍在根目录内（兜住上面逐级检查漏掉的情况）
 * 返回解析后的真实路径，调用方应使用它读写，避免检查与实际打开的是两个文件（TOCTOU）。
 */
export async function resolveShareTarget(root, rel) {
  const base = path.resolve(root);
  const abs = safeJoin(base, rel);
  const lstat = async (p) => {
    try { return await fs.promises.lstat(p); } catch (e) {
      if (e.code === 'ENOENT' || e.code === 'ENOTDIR') throw err(404, '文件不存在', 'fs_not_found');
      throw e;
    }
  };

  const self = await lstat(abs);
  if (self.isSymbolicLink()) throw err(400, '软链接不能分享', 'share_symlink');
  if (self.isDirectory()) throw err(400, '文件夹暂不支持分享，请先压缩成压缩包', 'share_dir_unsupported');
  if (!self.isFile()) throw err(400, '只能分享普通文件', 'share_path_unsupported');

  // 逐级检查根目录之下每一段（根目录本身允许是软链，它由管理员配置）
  const parts = path.relative(base, abs).split(path.sep).filter(Boolean);
  let cur = base;
  for (const seg of parts) {
    cur = path.join(cur, seg);
    const st = await lstat(cur);
    if (st.isSymbolicLink()) throw err(400, '路径经过软链接，不能分享', 'share_path_unsupported');
  }

  const rootReal = await fs.promises.realpath(base).catch(() => base);
  const real = await fs.promises.realpath(abs).catch(() => null);
  if (!real || (real !== rootReal && !real.startsWith(rootReal + path.sep))) {
    throw err(400, '路径经过软链接，不能分享', 'share_path_unsupported');
  }
  const final = await fs.promises.stat(real).catch(() => null);
  if (!final) throw err(404, '文件不存在', 'fs_not_found');
  if (final.isDirectory()) throw err(400, '文件夹暂不支持分享，请先压缩成压缩包', 'share_dir_unsupported');
  if (!final.isFile()) throw err(400, '只能分享普通文件', 'share_path_unsupported');
  return { abs, real, stat: final };
}

export function modeStr(mode) {
  const m = mode & 0o777;
  const bits = 'rwxrwxrwx';
  let out = '';
  for (let i = 0; i < 9; i++) out += m & (1 << (8 - i)) ? bits[i] : '-';
  const t = mode & 0o170000;
  return (t === 0o40000 ? 'd' : t === 0o120000 ? 'l' : '-') + out;
}

export const randomToken = (bytes = 24) => crypto.randomBytes(bytes).toString('base64url').replace(/[-_]/g, 'x');
export const uid = () => crypto.randomBytes(8).toString('hex');

export function sanitizeName(name) {
  if (typeof name !== 'string' || !name.trim()) throw err(400, '名称不能为空');
  const n = name.trim();
  if (n === '.' || n === '..') throw err(400, '名称不合法');
  if (/[/\\\0]/.test(n)) throw err(400, '名称不能包含 / \\ 等字符');
  if (n.length > 255) throw err(400, '名称过长（最多 255 字符）');
  return n;
}

export function existsSync(p) {
  try { fs.statSync(p); return true; } catch { return false; }
}

// 目标目录下生成不冲突的名称：file(1).txt
export function uniqueName(dir, name) {
  if (!existsSync(path.join(dir, name))) return name;
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  for (let i = 1; ; i++) {
    const candidate = `${base}(${i})${ext}`;
    if (!existsSync(path.join(dir, candidate))) return candidate;
  }
}

export async function existsAsync(p) {
  try { await fs.promises.stat(p); return true; } catch { return false; }
}

// 递归收集目录下的全部文件（上限保护），返回绝对路径数组
export async function walkFiles(abs, { cap = 200000, hidden = true } = {}) {
  const out = [];
  const walk = async (dir, depth) => {
    if (out.length >= cap || depth > 32) return;
    let entries;
    try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const d of entries) {
      if (out.length >= cap) return;
      if (!hidden && d.name.startsWith('.')) continue;
      const full = path.join(dir, d.name);
      if (d.isDirectory()) {
        out.push({ abs: full, isDir: true });
        await walk(full, depth + 1);
      } else if (d.isFile()) {
        out.push({ abs: full, isDir: false });
      }
    }
  };
  await walk(abs, 0);
  return out;
}
