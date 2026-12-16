#!/usr/bin/env node
/**
 * 文件资源管理器 · 阶段 B 端到端验收（图标视图 / 列表视图 / 菜单 / 空状态 / 回收站 / 响应式）
 *
 * 覆盖「可交互原型 index.html」阶段 B 验收点，并在阶段 A 的 53 条基础上逐条恢复行为断言：
 *   ① 标题栏 48px / 控制按钮 28×28 r8 / 16·600 名称省略
 *   ② 工具栏单行（无分享 / 无排序 / 粘贴单按钮 / 32px r6 / 16px 图标）
 *   ③ 面包屑 `/` 分隔 / 点击跳转 / Ctrl+L 编辑 / 路径错误
 *   ④ 禁用态（叠 opacity .42，禁用与可用对比度差 ≥2.0 档）
 *   ⑤ 多选 + 状态栏（N 个项目 · 已选择 K 个 · 合计大小）
 *   ⑥ 侧边栏（图标 / 回收站徽标 / 存储计量条）
 *   ⑦ 图标视图（124px 列宽、标签居中、56×56 图标盒、两行截断）
 *   ⑧ 列表视图（行高 40、四列 200/160/140/96、列头 36、中文类型、大小格式）
 *   ⑨ 列头排序（10px 箭头、方向反转）
 *   ⑩ 相邻多选合并成圆角块（块内无描边）
 *   ⑪ 响应式（≤820 隐类型列、≤640 隐日期列 + 侧栏 180、1024 无横向滚动）
 *   ⑫ 空状态三种（空文件夹 / 搜索无结果 / 回收站为空，插画 64 / 16·600 标题 / 说明 ≤36ch / 动作）
 *   ⑬ Finder 专用菜单（面板 r12 + padding 6 + stroke 描边、项高 36 r8 16px 图标、键盘可走）
 *   ⑭ 回收站（还原 / 彻底删除 / 清空回收站 可用且可发现，还原往返）
 *   ⑮ 上传 / 长标题 / 长名单行 / 暗色
 *
 * 默认自起干净环境（临时目录 + 端口 8711），跑完杀进程删目录。
 * 用法同阶段 A：--url 复用实例 / --keep 保留临时目录 / --chrome 指定浏览器。
 */

import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const require = createRequire(import.meta.url);
const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(__dirname, '..');

function loadPuppeteer() {
  const candidates = [
    process.env.PUPPETEER_CORE,
    resolve(ROOT, '..', '.uitest', 'node_modules', 'puppeteer-core'),
    resolve(ROOT, 'node_modules', 'puppeteer-core'),
    'puppeteer-core',
  ].filter(Boolean);
  for (const c of candidates) {
    try { return require(c); } catch { /* 继续 */ }
  }
  console.error('找不到 puppeteer-core。请先安装：cd .. && mkdir -p .uitest && cd .uitest && npm install puppeteer-core');
  process.exit(2);
}

const puppeteer = loadPuppeteer();

const argv = process.argv.slice(2);
const arg = (name, def = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def;
};
const flag = (name) => argv.includes(`--${name}`);

const PORT = Number(arg('port', 8711));
const URL_BASE = (arg('url', `http://127.0.0.1:${PORT}/`) || '').replace(/\/$/, '');
const OWN_SERVER = !arg('url', null);
const USERNAME = arg('user', 'uitest');
const PASSWORD = arg('password', 'Uitest12345');
const CHROME = arg('chrome', process.platform === 'win32'
  ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
  : '/usr/bin/google-chrome');
const KEEP = flag('keep');
const OUT_DIR = resolve(ROOT, arg('out', 'shots/redesign/B'));

const LONG_DIR = '一个名字特别长的目录用来验证标题栏会不会压住最小化最大化关闭按钮_2026_ui_audit';
const LONG_FILE = '这是一个名字特别长的文件用来验证列表视图会不会折行把行高撑爆_abcdefghijklmnopqrstuvwxyz.txt';

const GREEN = '\x1b[32m', RED = '\x1b[31m', YELLOW = '\x1b[33m', CYAN = '\x1b[36m', DIM = '\x1b[2m', BOLD = '\x1b[1m', RESET = '\x1b[0m';
const passed = [];
const failed = [];
let currentShot = '';

function check(name, cond, detail = '') {
  if (cond) {
    passed.push(name);
    console.log(`${GREEN}  ✓${RESET} ${name}`);
  } else {
    failed.push([name, detail, currentShot]);
    console.log(`${RED}  ✗${RESET} ${name}  ${YELLOW}${detail}${RESET}`);
    if (currentShot) console.log(`${DIM}    📎 见截图 ${currentShot}${RESET}`);
  }
  return !!cond;
}
function section(t) { console.log(`\n${BOLD}${CYAN}▸ ${t}${RESET}`); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 与 store.fmtSize 同源（阶段 A 用），阶段 B 的 fmSize 在下方独立实现
const fmtSizeLegacy = (n) => {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
};
// 阶段 B 的 fmSize（严格按原型 fmt）：<1024 → "N 字节"；<10 两位、<100 一位、≥100 取整
const fmSize = (n) => {
  if (n == null) return '—';
  if (n < 1024) return `${Math.round(n)} 字节`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  const s = v >= 100 ? Math.floor(v) : v >= 10 ? Math.floor(v * 10) / 10 : Math.floor(v * 100) / 100;
  return `${s} ${units[i]}`;
};

// WCAG 对比度
function relLum([r, g, b]) {
  const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
function parseRgb(s) {
  const m = String(s).match(/rgba?\(([^)]+)\)/);
  if (!m) return [0, 0, 0];
  return m[1].split(',').map((x) => Number(x.trim()));
}
const contrast = (a, b) => {
  const l1 = relLum(parseRgb(a)), l2 = relLum(parseRgb(b));
  const hi = Math.max(l1, l2), lo = Math.min(l1, l2);
  return (hi + 0.05) / (lo + 0.05);
};

// ================= 1. 干净环境 =================
let child = null;
let tmpRoot = null;
let serverEnv = null;
let dataDir = null;

async function waitServer(base, ms = 40000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      const r = await fetch(`${base}/api/state`);
      if (r.ok) return true;
    } catch { /* 未起 */ }
    await sleep(200);
  }
  return false;
}

async function startServer() {
  child = spawn(process.execPath, [join(ROOT, 'server', 'src', 'index.js')], {
    cwd: join(ROOT, 'server'),
    env: serverEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const log = [];
  child.stdout.on('data', (d) => log.push(String(d)));
  child.stderr.on('data', (d) => log.push(String(d)));
  if (!await waitServer(URL_BASE)) {
    console.error(`${RED}服务 40 秒内没有起来${RESET}\n${log.join('').slice(-3000)}`);
    await cleanup();
    process.exit(2);
  }
}

async function prepareEnv() {
  if (!existsSync(resolve(ROOT, 'client', 'dist', 'index.html'))) {
    console.error('client/dist 不存在，请先运行 npm run build');
    process.exit(2);
  }
  tmpRoot = mkdtempSync(join(os.tmpdir(), 'cn-finder-b-'));
  dataDir = join(tmpRoot, 'data');
  const filesRoot = join(tmpRoot, 'files');
  mkdirSync(join(dataDir, 'plugins'), { recursive: true });
  mkdirSync(join(filesRoot, 'docs'), { recursive: true });
  mkdirSync(join(filesRoot, 'images'), { recursive: true });
  mkdirSync(join(filesRoot, 'empty-dir'), { recursive: true });
  for (const n of ['a.txt', 'b.txt', 'c.txt']) writeFileSync(join(filesRoot, n), `finder redesign ${n}\n`);
  // 阶段 B 夹具：中文类型名 + 大小格式（598 字节 / 1.59 KB / 4.11 MB）
  writeFileSync(join(filesRoot, '字节.txt'), Buffer.alloc(598, 0x61));
  writeFileSync(join(filesRoot, '千字节.bin'), Buffer.alloc(1630, 0x62));
  writeFileSync(join(filesRoot, '兆字节.bin'), Buffer.alloc(4310000, 0x63));
  writeFileSync(join(filesRoot, '图片.png'), Buffer.alloc(256, 0x64));
  writeFileSync(join(filesRoot, '归档.zip'), Buffer.alloc(512, 0x65));
  writeFileSync(join(filesRoot, '说明.md'), '# 说明\n');
  // 图标视图对齐夹具：插件（PlugIcon）与未知类型（.bin → PageIcon）各一份，
  // 加上文件夹 / 图片 / 文档，四种以上画法同屏可比可见底边。
  writeFileSync(join(filesRoot, '插件.plug'), 'plugin\n');
  const deep = join(filesRoot, 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j');
  mkdirSync(deep, { recursive: true });
  writeFileSync(join(deep, 'deep.txt'), 'deep\n');
  mkdirSync(join(filesRoot, LONG_DIR), { recursive: true });
  writeFileSync(join(filesRoot, LONG_DIR, LONG_FILE), 'long name\n');
  writeFileSync(join(filesRoot, LONG_DIR, 'short.txt'), 'short name\n');

  serverEnv = {
    ...process.env,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    DATA_DIR: dataDir,
    PLUGINS_DIR: join(dataDir, 'plugins'),
    PLUGIN_DATA_DIR: join(dataDir, 'plugin-data'),
    FILE_ROOT: filesRoot,
    SITE_NAME: 'CloudNine 文件窗口阶段 B 自测',
  };
  await startServer();
  console.log(`${DIM}临时数据目录：${tmpRoot}${RESET}`);
}

async function cleanup() {
  if (child && !child.killed) {
    child.kill();
    await sleep(300);
    try { child.kill('SIGKILL'); } catch { /* 已退出 */ }
  }
  if (tmpRoot && !KEEP) {
    try { rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* Windows 偶发占用 */ }
  } else if (tmpRoot) {
    console.log(`${DIM}已保留临时目录：${tmpRoot}${RESET}`);
  }
}

async function ensureAccount(base) {
  const post = async (p, body) => {
    const r = await fetch(`${base}${p}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await r.text();
    return { status: r.status, text, sid: (r.headers.get('set-cookie') || '').match(/cloudnine_sid=([^;]+)/)?.[1] || null };
  };
  const st = await (await fetch(`${base}/api/state`)).json();
  if (!st.initialized) await post('/api/init', { username: USERNAME, password: PASSWORD });
  const login = await post('/api/login', { username: USERNAME, password: PASSWORD });
  if (!login.sid) throw new Error(`登录失败（${login.status}）：${login.text.slice(0, 200)}`);
  return login.sid;
}

// ================= 2. 浏览器流程 =================
let browser = null;
let page = null;
let sid = null;

async function main() {
  if (OWN_SERVER) await prepareEnv();
  sid = await ensureAccount(URL_BASE);

  mkdirSync(OUT_DIR, { recursive: true });
  browser = await puppeteer.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--font-render-hinting=none'],
  });
  page = await browser.newPage();
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await browser.setCookie({
    name: 'cloudnine_sid', value: sid, domain: new URL(URL_BASE).hostname, path: '/', httpOnly: true,
  });

  const consoleErrors = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));

  let shotIdx = 0;
  await page.goto(URL_BASE, { waitUntil: 'networkidle2', timeout: 45000 });
  const shot = async (label, opts = {}) => {
    const name = `${String(++shotIdx).padStart(2, '0')}-${label}.png`;
    await page.screenshot({ path: join(OUT_DIR, name), fullPage: false, ...opts });
    currentShot = name;
    console.log(`${DIM}    📸 ${name}${RESET}`);
    return name;
  };

  const winBox = () => page.evaluate(() => {
    const el = document.querySelector('.window.focused') || document.querySelector('.window');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) };
  });

  const resizeFinderTo = async (targetW) => {
    const box = await winBox();
    if (!box) return null;
    if (Math.abs(box.w - targetW) <= 1) return box;
    const sx = box.x + box.w - 2;
    const sy = box.y + Math.round(box.h / 2);
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + (targetW - box.w), sy, { steps: 12 });
    await page.mouse.up();
    await sleep(500);
    return winBox();
  };

  const openFinder = async () => {
    const btn = await page.$('.tb-app[title="文件资源管理器"]');
    if (!btn) return false;
    await btn.click();
    await page.waitForSelector('.window .finder', { timeout: 15000 }).catch(() => {});
    await sleep(700);
    return !!(await page.$('.window .finder'));
  };

  const maximize = async () => {
    const isMax = await page.evaluate(() => !!document.querySelector('.window.focused.maximized'));
    if (!isMax) {
      await page.evaluate(() => document.querySelector('.window.focused .tc-max')?.click());
      await sleep(500);
    }
  };
  const restore = async () => {
    const isMax = await page.evaluate(() => !!document.querySelector('.window.focused.maximized'));
    if (isMax) {
      await page.evaluate(() => document.querySelector('.window.focused .tc-max')?.click());
      await sleep(500);
    }
  };

  const finderW = () => page.evaluate(() => Math.round(document.querySelector('.finder')?.getBoundingClientRect().width || 0));
  const cmdDisabled = (label) => page.evaluate((l) => {
    const b = document.querySelector(`.finder-toolbar [data-cmd="${l}"]`);
    return b ? b.disabled : null;
  }, label);

  const barInfo = () => page.$$eval('.finder-toolbar .tb-btn, .finder-toolbar .tb-new', (els) => els
    .filter((e) => e.getBoundingClientRect().width > 0)
    .map((e) => {
    const r = e.getBoundingClientRect();
    const cs = getComputedStyle(e);
    const label = e.querySelector('.tb-label');
    const ico = e.querySelector('svg');
    return {
      cmd: e.dataset.cmd || '',
      hasSvg: !!ico,
      label: label ? label.textContent.trim() : '',
      labelShown: !!label && getComputedStyle(label).display !== 'none' && label.getBoundingClientRect().width > 0,
      labelEllipsis: label ? getComputedStyle(label).textOverflow : '',
      w: Math.round(r.width), h: Math.round(r.height),
      radius: cs.borderTopLeftRadius,
      primary: e.classList.contains('tb-new'),
      disabled: !!e.disabled,
      iconPx: ico ? Math.round(ico.getBoundingClientRect().width) : 0,
      color: cs.color,
      opacity: cs.opacity,
    };
  }));

  const barMetrics = () => page.evaluate(() => {
    const box = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), bg: getComputedStyle(el).backgroundColor };
    };
    return {
      titlebar: box('.finder-titlebar'),
      toolbar: box('.finder-toolbar'),
      sidebar: box('.finder-sidebar'),
      statusbar: box('.finder-statusbar'),
      finder: box('.finder'),
      content: box('.finder-content'),
      winctl: (() => {
        const b = document.querySelector('.finder-winctl button');
        if (!b) return null;
        const r = b.getBoundingClientRect();
        const cs = getComputedStyle(b);
        return { w: Math.round(r.width), h: Math.round(r.height), radius: cs.borderTopLeftRadius };
      })(),
    };
  });

  const titleGeom = () => page.evaluate(() => {
    const win = document.querySelector('.finder')?.closest('.window');
    if (!win) return null;
    const t = win.querySelector('.finder-title-name');
    const ctl = win.querySelector('.finder-winctl');
    const close = win.querySelector('.tc-close');
    if (!t || !ctl || !close) return null;
    const cs = getComputedStyle(t);
    const r = t.getBoundingClientRect();
    const cr = ctl.getBoundingClientRect();
    const br = close.getBoundingClientRect();
    const cx = Math.round(br.x + br.width / 2), cy = Math.round(br.y + br.height / 2);
    const hit = document.elementFromPoint(cx, cy);
    return {
      fullLen: t.textContent.length,
      whiteSpace: cs.whiteSpace, textOverflow: cs.textOverflow, overflowX: cs.overflowX,
      fontSize: cs.fontSize, fontWeight: cs.fontWeight,
      clientW: t.clientWidth, scrollW: t.scrollWidth,
      controlsLeft: Math.round(cr.left * 10) / 10,
      gap: Math.round((cr.left - r.right) * 10) / 10,
      hitIsClose: !!hit?.closest?.('.tc-close'),
      hasIcon: !!win.querySelector('.finder-title-icon svg'),
    };
  });

  const listRows = () => page.evaluate(() => [...document.querySelectorAll('.v-list .item')].map((row) => {
    const n = row.querySelector('.c-name .nm');
    const cs = n ? getComputedStyle(n) : null;
    const lh = cs ? parseFloat(cs.lineHeight) || 0 : 0;
    return {
      name: row.dataset.name,
      h: Math.round(row.getBoundingClientRect().height * 100) / 100,
      whiteSpace: cs ? cs.whiteSpace : '', textOverflow: cs ? cs.textOverflow : '',
      clientW: n ? n.clientWidth : 0, scrollW: n ? n.scrollWidth : 0,
      clientH: n ? n.clientHeight : 0, scrollH: n ? n.scrollHeight : 0,
      type: row.querySelector('.c-type')?.textContent.trim() || '',
      size: row.querySelector('.c-size')?.textContent.trim() || '',
    };
  }));

  const iconGridInfo = () => page.evaluate(() => {
    const g = document.querySelector('.v-icons');
    if (!g) return null;
    const gs = getComputedStyle(g);
    const item = document.querySelector('.v-icons .item');
    const nm = document.querySelector('.v-icons .nm');
    const ico = document.querySelector('.v-icons .ico-box');
    const is = item ? getComputedStyle(item) : null;
    const ns = nm ? getComputedStyle(nm) : null;
    const ics = ico ? getComputedStyle(ico) : null;
    // 盒子高与「选定块上下留白」：分别取一行名称 / 两行名称的磁贴。
    // 上留白 = 图标盒顶 － 磁贴顶，下留白 = 磁贴底 － 名称底（含 1px 边框）。
    const items = [...document.querySelectorAll('.v-icons .item')];
    const nmH = (el) => el?.querySelector('.nm')?.getBoundingClientRect().height || 0;
    const one = items.find((el) => nmH(el) <= 20) || null;
    const two = items.find((el) => nmH(el) > 20) || null;
    const boxH = (el) => (el ? Math.round(el.getBoundingClientRect().height) : 0);
    const gaps = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const b = el.querySelector('.ico-box').getBoundingClientRect();
      const n = el.querySelector('.nm').getBoundingClientRect();
      return { top: +(b.top - r.top).toFixed(1), bottom: +(r.bottom - n.bottom).toFixed(1), nmH: Math.round(n.height) };
    };
    return {
      cols: gs.gridTemplateColumns.split(' ').filter(Boolean),
      gap: gs.gap,
      padding: gs.padding,
      justify: gs.justifyContent,
      itemsAlign: gs.alignItems,
      itemMinH: is ? is.minHeight : '',
      itemGap: is ? is.gap : '',
      itemPadding: is ? is.padding : '',
      itemAlign: is ? is.alignItems : '',
      itemH: boxH(one),
      itemH2: boxH(two),
      gap1: gaps(one),
      gap2: gaps(two),
      icoW: ics ? Math.round(ico.getBoundingClientRect().width) : 0,
      icoH: ics ? Math.round(ico.getBoundingClientRect().height) : 0,
      nmW: ns ? Math.round(nm.getBoundingClientRect().width) : 0,
      nmMaxH: ns ? ns.maxHeight : '',
      nmLineH: ns ? ns.lineHeight : '',
      nmTextAlign: ns ? ns.textAlign : '',
      nmFontSize: ns ? ns.fontSize : '',
    };
  });

  // 图标视图对齐：图标与桌面磁贴共用同一张静态尺寸表（components/IconSlot.jsx +
  // styles/icon-slot.css），量的是**可见外接框**（逐元素 getBBox + 半个描边），
  // 不是元素盒——元素盒故意比槽大、底部是透明留白。
  // 口径：同一行里各画法的可见底边同线（≤1px）、四类可见高度差 ≤10%、标签 top 不漂。
  const iconInkInfo = () => page.evaluate(() => {
    const ink = (svg) => {
      let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
      for (const n of svg.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon,image,text,use')) {
        if (n.closest('defs')) continue;
        let bb; try { bb = n.getBBox(); } catch { continue; }
        if (!bb || (!bb.width && !bb.height)) continue;
        const cs = getComputedStyle(n);
        const sw = cs.stroke && cs.stroke !== 'none' ? parseFloat(cs.strokeWidth) || 0 : 0;
        const m = n.getScreenCTM();
        const pts = [[bb.x - sw / 2, bb.y - sw / 2], [bb.x + bb.width + sw / 2, bb.y - sw / 2],
          [bb.x - sw / 2, bb.y + bb.height + sw / 2], [bb.x + bb.width + sw / 2, bb.y + bb.height + sw / 2]];
        for (const [x, y] of pts) {
          const px = m.a * x + m.c * y + m.e, py = m.b * x + m.d * y + m.f;
          l = Math.min(l, px); t = Math.min(t, py); r = Math.max(r, px); b = Math.max(b, py);
        }
      }
      return Number.isFinite(l) ? { w: +(r - l).toFixed(2), h: +(b - t).toFixed(2), b: +b.toFixed(2) } : null;
    };
    const items = [];
    for (const el of document.querySelectorAll('.v-icons .item')) {
      const ico = el.querySelector('.ico-box');
      const art = el.querySelector('.ico-box .di-icon-art');
      const svg = el.querySelector('.ico-box svg');
      const nm = el.querySelector('.nm');
      if (!ico || !svg || !nm) continue;
      const v = ink(svg);
      if (!v) continue;
      items.push({
        name: el.dataset.name, shape: art?.dataset.shape || null,
        rowTop: Math.round(ico.getBoundingClientRect().top),
        inkW: v.w, inkH: v.h, inkB: v.b, labelT: +nm.getBoundingClientRect().top.toFixed(1),
      });
    }
    return { items };
  });

  const listMetrics = () => page.evaluate(() => {
    const grab = (s) => {
      const el = document.querySelector(s);
      if (!el) return null;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height), cols: cs.gridTemplateColumns.split(' ').filter(Boolean), gap: cs.gap, padding: cs.padding, radius: cs.borderTopLeftRadius, display: cs.display };
    };
    const row = document.querySelector('.v-list .item');
    const dateBtn = document.querySelector('.colhead .c-date');
    const typeBtn = document.querySelector('.colhead .c-type');
    return {
      list: grab('.v-list'), colhead: grab('.colhead'), rowGrid: row ? grab('.v-list .item') : null,
      row: row ? { h: Math.round(row.getBoundingClientRect().height), radius: getComputedStyle(row).borderTopLeftRadius } : null,
      dateDivider: dateBtn ? getComputedStyle(dateBtn).borderLeftWidth : '',
      typeBtnDisplay: typeBtn ? getComputedStyle(typeBtn).display : '',
    };
  });

  const menuInfo = () => page.evaluate(() => {
    const panel = document.querySelector('.fm-menu');
    if (!panel) return null;
    const cs = getComputedStyle(panel);
    const r = panel.getBoundingClientRect();
    const item = document.querySelector('.fm-menu .fm-mi');
    const ics = item ? getComputedStyle(item) : null;
    const ir = item ? item.getBoundingClientRect() : null;
    const ic = item?.querySelector('.fm-mi-ic');
    return {
      pad: cs.padding, radius: cs.borderRadius, borderW: cs.borderTopWidth, borderColor: cs.borderTopColor,
      shadow: cs.boxShadow !== 'none',
      w: Math.round(r.width),
      itemH: ir ? Math.round(ir.height) : 0,
      itemRadius: ics ? ics.borderRadius : '',
      itemFontSize: ics ? ics.fontSize : '',
      icW: ic ? Math.round(ic.getBoundingClientRect().width) : 0,
    };
  });

  const emptyInfo = () => page.evaluate(() => {
    const el = document.querySelector('.finder-empty');
    if (!el) return null;
    return {
      h2: el.querySelector('h2')?.textContent.trim() || '',
      p: el.querySelector('p')?.textContent.trim() || '',
      actions: [...el.querySelectorAll('.actions .btn')].map((b) => b.textContent.trim()),
      pictW: Math.round(el.querySelector('.pict')?.getBoundingClientRect().width || 0),
      h2FontSize: el.querySelector('h2') ? getComputedStyle(el.querySelector('h2')).fontSize : '',
      h2FontWeight: el.querySelector('h2') ? getComputedStyle(el.querySelector('h2')).fontWeight : '',
      pMaxWidth: el.querySelector('p') ? getComputedStyle(el.querySelector('p')).maxWidth : '',
    };
  });

  const clickSidebar = (label) => page.evaluate((l) => {
    [...document.querySelectorAll('.sb-item')].find((b) => b.querySelector('.nm')?.textContent.trim() === l)?.click();
  }, label);

  const openViewMenu = async () => {
    await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="查看"]')?.click());
    await sleep(400);
  };
  const switchView = async (label) => {
    const hasViewBtn = await page.$('.finder-toolbar [data-cmd="查看"]');
    if (hasViewBtn) {
      await openViewMenu();
      await page.evaluate((l) => {
        [...document.querySelectorAll('.fm-menu .fm-mi')].find((b) => b.textContent.includes(l))?.click();
      }, label);
    } else {
      // 窄窗「查看」被收进「更多」：从 更多 ▸ 视图 子菜单里切
      await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="更多"]')?.click());
      await sleep(400);
      await page.evaluate(() => {
        [...document.querySelectorAll('.fm-menu .fm-mi')].find((b) => b.dataset.label === '视图')?.click();
      });
      await sleep(400);
      await page.evaluate((l) => {
        [...document.querySelectorAll('.fm-menu[data-fm-level="1"] .fm-mi')].find((b) => b.textContent.includes(l))?.click();
      }, label);
    }
    await sleep(800);
  };
  const setTheme = async (which) => {
    const cur = await page.evaluate(() => document.documentElement.dataset.theme);
    if (cur === which) return cur;
    // 阶段 C：任务栏托盘改成「主题切换 + 时钟」，账户弹层里的主题项已移除，直接点主题按钮互切
    await page.click('.tray-theme');
    await sleep(500);
    return page.evaluate(() => document.documentElement.dataset.theme);
  };

  // ---------- 打开窗口 ----------
  section('打开文件资源管理器（宽窗 = 最大化）');
  await page.waitForSelector('.desktop', { timeout: 20000 });
  await sleep(600);
  const opened = await openFinder();
  check('文件资源管理器窗口已打开', opened, '未找到 .window .finder');
  if (!opened) throw new Error('文件窗口没有打开，后续用例无法继续');
  // 默认几何：设计稿 1160×720（1440×900 下不会被限幅）
  const defGeom = await winBox();
  check('首开默认窗口 1160×720（设计稿值）',
    defGeom && Math.abs(defGeom.w - 1160) <= 2 && Math.abs(defGeom.h - 720) <= 2, JSON.stringify(defGeom));
  check('首开默认窗口不超出视口（留出任务栏与边距）',
    defGeom && defGeom.x >= 0 && defGeom.y >= 0 && defGeom.x + defGeom.w <= 1440 && defGeom.y + defGeom.h <= 900 - 40,
    JSON.stringify(defGeom));
  await shot('default-geometry-1440');
  // 工具栏几何：相对窗口左边量（不受窗口落点影响），与设计稿 1160 宽下的内部坐标对比
  const tbPos = await page.evaluate(() => {
    const win = document.querySelector('.window.focused') || document.querySelector('.window');
    const wr = win.getBoundingClientRect();
    const one = (cmd) => {
      const el = document.querySelector(`.finder-toolbar [data-cmd="${cmd}"]`);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { left: Math.round(r.left - wr.left), w: Math.round(r.width) };
    };
    const chev = (cmd) => {
      const el = document.querySelector(`.finder-toolbar [data-cmd="${cmd}"] .tb-chev`);
      return el ? { px: Math.round(el.getBoundingClientRect().width), opacity: getComputedStyle(el).opacity } : null;
    };
    const gap = document.querySelector('.finder-toolbar .tb-gap');
    return {
      new: one('新建'), upload: one('上传'), download: one('下载'), view: one('查看'), more: one('更多'),
      share: one('分享'),
      chevNew: chev('新建'), chevView: chev('查看'),
      gapW: gap ? Math.round(gap.getBoundingClientRect().width) : 0,
    };
  });
  // 参考图（1440×900、窗口 1160、窗口左 250）：新建 622 / 上传 714 / 下载 835 / 查看 1077 / 更多 1163
  // 工具栏文字标签在 Finder 里是 13px（设计稿 .btn-new 继承 body 14px，参考图实测按钮 90）——
  // 三个带文字的控件因此各窄 2px，右侧控件（右对齐）累计右移 6px，仍在 ±6 内。
  check('「新建」宽 88（icon + 13px 标签 + 12px ▾）',
    tbPos.new && Math.abs(tbPos.new.w - 88) <= 2 && tbPos.chevNew?.px === 12,
    JSON.stringify({ w: tbPos.new?.w, chev: tbPos.chevNew }));
  check('「新建」起点对位参考图（窗口内 372）', tbPos.new && Math.abs(tbPos.new.left - 372) <= 6, JSON.stringify(tbPos.new));
  check('「上传」起点对位参考图（窗口内 464）', tbPos.upload && Math.abs(tbPos.upload.left - 464) <= 6, JSON.stringify(tbPos.upload));
  check('「下载」起点对位参考图（窗口内 585）', tbPos.download && Math.abs(tbPos.download.left - 585) <= 4, JSON.stringify(tbPos.download));
  check('「查看」带 12px ▾（设计稿 82 宽）',
    tbPos.chevView?.px === 12 && tbPos.view && Math.abs(tbPos.view.w - 82) <= 3,
    JSON.stringify({ w: tbPos.view?.w, chev: tbPos.chevView }));
  check('「查看」起点对位参考图（窗口内 827）', tbPos.view && Math.abs(tbPos.view.left - 827) <= 4, JSON.stringify(tbPos.view));
  check('「更多」起点对位参考图（窗口内 913）', tbPos.more && Math.abs(tbPos.more.left - 913) <= 4, JSON.stringify(tbPos.more));
  // 旧断言：「没有分享按钮，用 32px 间距吸掉空位」。
  // 新断言（R1 用户裁定）：分享按钮回到上传与下载之间，占位空档（.tb-gap）彻底删除 => gapW 0
  check('「分享」按钮已归位（32px 宽，占位空档 0）',
    !!tbPos.share && Math.abs(tbPos.share.w - 32) <= 1 && tbPos.gapW === 0,
    JSON.stringify({ share: tbPos.share, gapW: tbPos.gapW }));
  // 设计稿首屏：1160 窗、默认图标视图 = 7 列
  const iconCols = await page.evaluate(() => {
    const g = document.querySelector('.v-icons');
    return g ? getComputedStyle(g).gridTemplateColumns.split(' ').filter(Boolean).length : 0;
  });
  check('默认 1160 窗口下图标视图 7 列（设计稿首屏）', iconCols === 7, `${iconCols} 列`);
  await maximize();
  const wideW = await finderW();
  check('窗口已最大化（容器宽度 ≥1000）', wideW >= 1000, `finder 宽 ${wideW}`);
  const backAtRoot = await cmdDisabled('后退');
  check('后退按钮在历史第 0 条时 disabled（初始态）', backAtRoot === true, String(backAtRoot));
  await page.waitForFunction(() => document.querySelectorAll('.finder-item').length >= 3, { timeout: 15000 }).catch(() => {});
  await sleep(300);

  // ---------- ① 标题栏 ----------
  section('① 标题栏：高 48 / 图标 + 16/600 名称 / 控制按钮 28×28 r8');
  const m0 = await barMetrics();
  check('标题栏高 48px', m0.titlebar?.h === 48, JSON.stringify(m0.titlebar));
  check('窗口控制按钮 28×28、圆角 8px', m0.winctl?.w === 28 && m0.winctl?.h === 28 && m0.winctl?.radius === '8px', JSON.stringify(m0.winctl));
  const t0 = await titleGeom();
  check('标题栏含文件夹图标 + 16px/600 名称', t0?.hasIcon === true && t0?.fontSize === '16px' && t0?.fontWeight === '600', JSON.stringify(t0));
  check('标题名称单行省略（nowrap + ellipsis）', t0?.whiteSpace === 'nowrap' && t0?.textOverflow === 'ellipsis', JSON.stringify(t0));
  await shot('light-1440-titlebar');

  // ---------- ② 工具栏结构 ----------
  section('② 工具栏：单行 / 顺序与分组 / 分享归位 / 无排序 / 粘贴单按钮 / 控件 32');
  const wide = await barInfo();
  const cmds = wide.map((c) => c.cmd);
  // 旧断言：12 枚、明确「无分享」。R1 按用户裁定把「分享」放回上传与下载之间（能力复用 shareItem），
  // 断言随之更新为 13 枚并校验分享的位置；其它顺序不变。
  const expectOrder = ['后退', '前进', '新建', '上传', '分享', '下载', '剪切', '复制', '粘贴', '重命名', '删除', '查看', '更多'];
  check('工具栏按钮顺序与设计稿一致（13 枚，含分享、无排序）',
    JSON.stringify(cmds) === JSON.stringify(expectOrder), cmds.join(','));
  check('「分享」位于上传与下载之间（R1 归位）',
    cmds.indexOf('分享') === cmds.indexOf('上传') + 1 && cmds.indexOf('下载') === cmds.indexOf('分享') + 1,
    cmds.join(','));
  check('每个工具栏按钮都有内联 SVG 图标', wide.length >= 12 && wide.every((c) => c.hasSvg),
    `${wide.filter((c) => !c.hasSvg).map((c) => c.cmd).join(',') || '全部有图标'} / 共 ${wide.length}`);
  check('工具栏控件高 32px、圆角 6px', wide.every((c) => c.h === 32 && c.radius === '6px'),
    JSON.stringify(wide.filter((c) => c.h !== 32 || c.radius !== '6px').map((c) => `${c.cmd}:${c.h}/${c.radius}`)));
  check('图标 16px（线型图标）', wide.filter((c) => c.cmd !== '更多').every((c) => c.iconPx === 16),
    JSON.stringify(wide.filter((c) => c.iconPx !== 16).map((c) => `${c.cmd}:${c.iconPx}`)));
  check('「新建」是唯一主操作（强调色填充）', wide.filter((c) => c.primary).map((c) => c.cmd).join(',') === '新建',
    wide.filter((c) => c.primary).map((c) => c.cmd).join(','));
  // P3-4 回归：「新建」白字在设计稿 #2F6BFF 上只有 4.49:1，这里同色系加深到 ≥4.5
  const newBtnContrast = await page.evaluate(() => {
    const b = document.querySelector('.finder-toolbar [data-cmd="新建"]');
    const l = b?.querySelector('.tb-label');
    if (!b || !l) return null;
    return { color: getComputedStyle(l).color, bg: getComputedStyle(b).backgroundColor };
  });
  check('「新建」白字对比度 ≥4.5（同色系加深，有意偏离设计稿 4.49）',
    !!newBtnContrast && contrast(newBtnContrast.color, newBtnContrast.bg) >= 4.5,
    newBtnContrast ? `${contrast(newBtnContrast.color, newBtnContrast.bg).toFixed(2)}:1（${newBtnContrast.color} on ${newBtnContrast.bg}）` : '未找到「新建」标签');
  const pasteBtn = await page.evaluate(() => {
    const b = document.querySelector('.finder-toolbar [data-cmd="粘贴"]');
    return { isSingle: !!(b && b.classList.contains('tb-btn')), splitCount: document.querySelectorAll('.cmd-split').length };
  });
  check('「粘贴」是单按钮（无分裂按钮 .cmd-split）', pasteBtn.isSingle === true && pasteBtn.splitCount === 0, JSON.stringify(pasteBtn));
  check('宽窗下「上传 / 查看」标签可见、其余 icon-only', wide.find((c) => c.cmd === '上传')?.labelShown === true && wide.find((c) => c.cmd === '查看')?.labelShown === true,
    JSON.stringify(wide.filter((c) => c.labelShown).map((c) => c.cmd)));
  // 旧断言：禁用态「不用 opacity」（opacity = 1，只换色）。
  // 新断言（R4 设计稿）：禁用态改叠 opacity .42 —— 与可用态同色，只整体降透明。
  check('工具栏禁用态叠 opacity .42（设计稿口径）', wide.filter((c) => c.disabled).every((c) => c.opacity === '0.42'),
    JSON.stringify(wide.filter((c) => c.disabled).map((c) => `${c.cmd}:${c.opacity}`)));
  await shot('light-1440-toolbar');

  // ---------- ②b 键盘焦点环 ----------
  section('②b 键盘焦点环：Tab 到工具栏每个控件都匹配 :focus-visible 且 outline ≥2px');
  // 先选中一项：剪切/复制/粘贴/重命名/删除/下载 解禁，Tab 才走得过去（disabled 不可聚焦）
  await page.evaluate(() => document.querySelector('.finder-item[data-name="a.txt"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await sleep(300);
  // 从未禁用的「新建」起走（根目录时「后退」是 disabled，focus() 不生效）
  const focusStops = [];
  const readStop = () => page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return null;
    const inBar = !!el.closest('.finder-toolbar');
    const cs = getComputedStyle(el);
    return {
      tag: el.tagName.toLowerCase(),
      cmd: el.dataset?.cmd || (el.querySelector?.('.tb-label')?.textContent.trim() || el.textContent.trim().slice(0, 8)),
      inBar,
      focusVisible: el.matches(':focus-visible'),
      outlineStyle: cs.outlineStyle,
      outlineWidth: cs.outlineWidth,
      wrapShadow: el.closest('.finder-search') ? getComputedStyle(el.closest('.finder-search')).boxShadow : '',
    };
  });
  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="新建"]')?.focus());
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Tab');
    await sleep(60);
    const info = await readStop();
    if (info?.inBar) focusStops.push(info);
  }
  // 再从「新建」倒着走 Shift+Tab：覆盖 前进 / 后退 / 面包屑段
  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="新建"]')?.focus());
  for (let i = 0; i < 4; i++) {
    await page.keyboard.down('Shift');
    await page.keyboard.press('Tab');
    await page.keyboard.up('Shift');
    await sleep(60);
    const info = await readStop();
    if (info?.inBar) focusStops.push(info);
  }
  const hasRing = (s) => {
    if (!s.focusVisible) return false;
    if (s.tag === 'input') return s.wrapShadow !== 'none' && s.wrapShadow !== '';
    return s.outlineStyle === 'solid' && parseFloat(s.outlineWidth) >= 2;
  };
  const ringIssues = focusStops.filter((s) => !hasRing(s));
  check('Tab 到工具栏的每个控件都匹配 :focus-visible 且 outline ≥2px（输入框用外层环形阴影）',
    focusStops.length >= 8 && ringIssues.length === 0,
    `命中 ${focusStops.length} 个：${focusStops.map((s) => s.cmd).join('/')}；异常 ${JSON.stringify(ringIssues.slice(0, 3))}`);
  // R4：新建按钮焦点环必须是白色（accent 底上 accent 环看不见）
  const newRing = await page.evaluate(() => {
    const b = document.querySelector('.finder-toolbar [data-cmd="新建"]');
    b.focus();
    return { color: getComputedStyle(b).outlineColor, width: getComputedStyle(b).outlineWidth, style: getComputedStyle(b).outlineStyle };
  });
  check('「新建」焦点环为 2px 白色（设计稿 outline-color:#fff）',
    newRing.style === 'solid' && newRing.width === '2px' && newRing.color === 'rgb(255, 255, 255)', JSON.stringify(newRing));
  // R4：窗口控制三键焦点环 2px accent（不是浏览器默认 1px auto）
  const tcRing = await page.evaluate(() => {
    const b = document.querySelector('.finder-winctl .tc-min');
    b.focus();
    const cs = getComputedStyle(b);
    return { color: cs.outlineColor, width: cs.outlineWidth, style: cs.outlineStyle };
  });
  check('窗口控制焦点环为 2px accent（非默认 1px auto）',
    tcRing.style === 'solid' && tcRing.width === '2px' && tcRing.color !== 'rgb(0, 0, 0)', JSON.stringify(tcRing));
  await page.evaluate(() => document.activeElement?.blur?.());
  await sleep(150);
  await page.evaluate(() => document.body.click());
  await sleep(200);

  // ---------- ③ 面包屑 ----------
  section('③ 面包屑：`/` 分隔、点击跳转、空白 / Ctrl+L 编辑态、路径错误');
  const crumbSep = await page.evaluate(() => ({
    seps: [...document.querySelectorAll('.crumb-sep')].map((s) => s.textContent.trim()),
    firstCrumb: document.querySelector('.crumb')?.textContent.trim(),
  }));
  check('面包屑段间用 `/` 分隔、首段是「主目录」', crumbSep.seps.every((s) => s === '/') && crumbSep.firstCrumb === '主目录', JSON.stringify(crumbSep));
  await page.evaluate(() => {
    document.querySelector('.finder-item[data-name="docs"]')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  await sleep(1000);
  const inDocs = await page.evaluate(() => (document.querySelector('.crumbs-box')?.innerText || '').replace(/\n/g, ' '));
  check('双击进 docs 后地址栏跟着变（含 / 分隔）', /主目录\s*\/\s*docs/.test(inDocs), inDocs);
  const backDisabled0 = await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="后退"]')?.disabled);
  check('进一级后「后退」变可用', backDisabled0 === false, String(backDisabled0));
  await page.evaluate(() => document.querySelector('.crumb[data-dir=""]')?.click());
  await sleep(1000);
  const backHome = await page.evaluate(() => (document.querySelector('.crumbs-box')?.innerText || '').replace(/\n/g, ' '));
  check('点击「主目录」crumb 跳回根目录', /^主目录\s*$/.test(backHome.trim()), backHome);
  await page.evaluate(() => {
    const box = document.querySelector('.crumbs-box');
    const r = box.getBoundingClientRect();
    box.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.right - 4, clientY: r.top + 2 }));
  });
  await sleep(300);
  let editing = await page.evaluate(() => !!document.querySelector('.addr-input'));
  check('点面包屑空白进入编辑态（.addr-input 出现）', editing);
  await page.keyboard.press('Escape');
  await sleep(300);
  editing = await page.evaluate(() => !!document.querySelector('.addr-input'));
  check('Esc 退出编辑态', editing === false);

  // 路径编辑态下点击文件列表应退出编辑态：空白区不能因框选 preventDefault 卡住焦点，文件项点击同理
  await page.evaluate(() => document.querySelector('.crumb-edit')?.click());
  await sleep(300);
  editing = await page.evaluate(() => !!document.querySelector('.addr-input'));
  check('点编辑按钮进入编辑态', editing);
  const contentPt = await page.evaluate(() => {
    const r = document.querySelector('.finder-content').getBoundingClientRect();
    return { x: Math.round(r.right - 24), y: Math.round(r.bottom - 24) };
  });
  await page.mouse.click(contentPt.x, contentPt.y);
  await sleep(300);
  editing = await page.evaluate(() => !!document.querySelector('.addr-input'));
  check('编辑态下点击列表空白区退出编辑态', editing === false);
  await page.evaluate(() => document.querySelector('.crumb-edit')?.click());
  await sleep(300);
  const itemPt = await page.evaluate(() => {
    const r = document.querySelector('.finder-item').getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  await page.mouse.click(itemPt.x, itemPt.y);
  await sleep(300);
  editing = await page.evaluate(() => !!document.querySelector('.addr-input'));
  check('编辑态下点击文件项退出编辑态', editing === false);

  await page.evaluate(() => document.querySelector('.finder-content')?.focus?.() || document.body.focus());
  await page.keyboard.down('Control'); await page.keyboard.press('KeyL'); await page.keyboard.up('Control');
  await sleep(400);
  editing = await page.evaluate(() => !!document.querySelector('.addr-input'));
  check('Ctrl+L 进入编辑态', editing);
  await page.evaluate(() => { const i = document.querySelector('.addr-input'); i.focus(); i.select(); });
  await page.keyboard.type('不存在的目录xyz');
  await page.keyboard.press('Enter');
  await sleep(600);
  const pathErr = await page.evaluate(() => document.querySelector('.finder-path-err')?.textContent || '');
  check('路径不存在给错误提示', /找不到/.test(pathErr), pathErr);
  await shot('path-error');
  await page.keyboard.press('Escape');
  await sleep(300);
  await page.keyboard.down('Control'); await page.keyboard.press('KeyL'); await page.keyboard.up('Control');
  await sleep(400);
  await page.evaluate(() => { const i = document.querySelector('.addr-input'); i.focus(); i.select(); });
  await page.keyboard.type('主目录 / a / b / c / d');
  await page.keyboard.press('Enter');
  await sleep(1000);
  const jumped = await page.evaluate(() => (document.querySelector('.crumbs-box')?.innerText || '').replace(/\n/g, ' '));
  check('编辑态输入存在的路径后跳转成功', /主目录\s*\/\s*a\s*\/\s*b\s*\/\s*c\s*\/\s*d\s*$/.test(jumped.trim()), jumped);
  await page.evaluate(() => document.querySelector('.crumb[data-dir=""]')?.click());
  await sleep(1000);

  // 重命名输入框激活时点击列表空白区应退出编辑态（失焦提交，不能被框选 preventDefault 卡住）
  const renameItemPt = await page.evaluate(() => {
    const el = document.querySelector('.finder-item[data-name="a.txt"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  await page.mouse.click(renameItemPt.x, renameItemPt.y);
  await sleep(300);
  await page.keyboard.press('F2');
  await sleep(300);
  let renamingNow = await page.evaluate(() => !!document.querySelector('.rename-input'));
  check('F2 进入重命名编辑态', renamingNow);
  const blankPt = await page.evaluate(() => {
    const r = document.querySelector('.finder-content').getBoundingClientRect();
    return { x: Math.round(r.right - 24), y: Math.round(r.bottom - 24) };
  });
  await page.mouse.click(blankPt.x, blankPt.y);
  await sleep(400);
  renamingNow = await page.evaluate(() => !!document.querySelector('.rename-input'));
  check('重命名编辑态下点击列表空白区退出编辑态', renamingNow === false);
  await page.evaluate(() => document.querySelector('.crumb[data-dir=""]')?.click());
  await sleep(400);

  // 点击列表空白区应清除选中高亮（单击空白不拖动也要生效）
  const selPt = await page.evaluate(() => {
    const el = document.querySelector('.finder-item[data-name="a.txt"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  await page.mouse.click(selPt.x, selPt.y);
  await sleep(250);
  let selectedCount = await page.evaluate(() => document.querySelectorAll('.finder-item.selected').length);
  check('点击文件项出现选中高亮', selectedCount === 1);
  await page.mouse.click(blankPt.x, blankPt.y);
  await sleep(300);
  selectedCount = await page.evaluate(() => document.querySelectorAll('.finder-item.selected').length);
  check('点击列表空白区清除选中高亮', selectedCount === 0);

  // 点击删除打开确认框 → 取消后焦点归还按钮，Tooltip 不应常驻
  await page.mouse.click(selPt.x, selPt.y);
  await sleep(250);
  const delPt = await page.evaluate(() => {
    const el = document.querySelector('.finder-toolbar [data-cmd="删除"]');
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  await page.mouse.click(delPt.x, delPt.y);
  await page.waitForSelector('.dialog-actions .btn', { timeout: 5000 });
  await sleep(250);
  const cancelPt = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.dialog-actions .btn')].find((x) => x.textContent.trim() === '取消');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };
  });
  await page.mouse.click(cancelPt.x, cancelPt.y);
  await sleep(500);
  const leftoverTip = await page.evaluate(() => document.querySelectorAll('.ui-tip[role="tooltip"]').length);
  check('取消删除确认后工具栏 Tooltip 不残留', leftoverTip === 0, `tooltip=${leftoverTip}`);
  await page.evaluate(() => document.querySelector('.crumb[data-dir=""]')?.click());
  await sleep(400);

  // ---------- ④ 禁用态 ----------
  section('④ 无选中禁用态（后退已回可用）');
  const noSel = {
    cut: await cmdDisabled('剪切'), copy: await cmdDisabled('复制'), del: await cmdDisabled('删除'),
    rename: await cmdDisabled('重命名'), paste: await cmdDisabled('粘贴'), download: await cmdDisabled('下载'),
  };
  check('无选中：剪切 / 复制 / 删除 disabled', noSel.cut === true && noSel.copy === true && noSel.del === true, JSON.stringify(noSel));
  check('无选中：重命名 / 粘贴 disabled（剪贴板空）', noSel.rename === true && noSel.paste === true, JSON.stringify(noSel));
  check('无选中：「下载」常显但禁用（<2 项）', noSel.download === true, JSON.stringify(noSel));

  // ---------- ⑤ 多选 + 状态栏 ----------
  section('⑤ 选中 2 项：动作启用 + 状态栏文案格式');
  await page.evaluate(() => {
    const [a, b] = ['a.txt', 'b.txt'].map((n) => document.querySelector(`.finder-item[data-name="${n}"]`));
    a?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    b?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
  });
  await sleep(400);
  const sbText = await page.$eval('.finder-statusbar', (el) => el.innerText.replace(/\n/g, ' '));
  check('状态栏显示「已选择 2 个」', /已选择 2 个/.test(sbText), sbText);
  check('状态栏显示「N 个项目」', /\d+ 个项目/.test(sbText), sbText);
  const sel2 = {
    cut: await cmdDisabled('剪切'), copy: await cmdDisabled('复制'), del: await cmdDisabled('删除'),
    rename: await cmdDisabled('重命名'), download: await cmdDisabled('下载'),
  };
  check('选中 2 项后 剪切 / 复制 / 删除 / 下载 均可用、重命名仍禁用（单选）',
    sel2.cut === false && sel2.copy === false && sel2.del === false && sel2.download === false && sel2.rename === true, JSON.stringify(sel2));
  const selSize = await page.evaluate(() => {
    const spans = [...document.querySelectorAll('.finder-statusbar span')].map((s) => s.textContent.trim());
    return spans.find((t) => /字节|KB|MB|GB/.test(t)) || '';
  });
  const aSize = await page.evaluate(async () => {
    const r = await fetch('/api/fs/list?path=');
    const d = await r.json();
    const a = d.entries.find((e) => e.name === 'a.txt');
    const b = d.entries.find((e) => e.name === 'b.txt');
    return (a?.size || 0) + (b?.size || 0);
  });
  check('状态栏选中合计大小 = 两个文件大小之和（中文单位）', selSize === fmSize(aSize), `${selSize} vs ${fmSize(aSize)}`);
  check('状态栏大小用「字节」单位（阶段 B 格式）', /字节|KB|MB/.test(selSize), selSize);
  await shot('light-1440-multiselect');
  await page.evaluate(() => document.body.click());
  await sleep(300);

  // ---------- ⑤b UI-10：常显按钮不横移 ----------
  section('⑤b UI-10：选中数变化不改变按钮位置（常显 + 条件禁用）');
  // 选中 1 项：「下载」仍是禁用（常显模式，<2 项禁用）
  await page.evaluate(() => document.querySelector('.finder-item[data-name="a.txt"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await sleep(300);
  check('UI-10 选中 1 项时「下载」仍禁用（常显 + <2 项禁用，与 0 项同规则）',
    (await cmdDisabled('下载')) === true, String(await cmdDisabled('下载')));
  // 悬停「删除」后把选中数 1→2：光标下的动作仍是「删除」（按钮不注入、不横移）
  const delPos = await page.evaluate(() => {
    const b = document.querySelector('.finder-toolbar [data-cmd="删除"]');
    const r = b.getBoundingClientRect();
    return { x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2) };
  });
  await page.mouse.move(delPos.x, delPos.y);
  await sleep(250);
  await page.evaluate(() => {
    document.querySelector('.finder-item[data-name="b.txt"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
  });
  await sleep(300);
  const hoverHit = await page.evaluate((p) => {
    const hit = document.elementFromPoint(p.x, p.y);
    return { cmd: hit?.closest?.('[data-cmd]')?.dataset?.cmd || '', delDisabled: document.querySelector('.finder-toolbar [data-cmd="删除"]')?.disabled };
  }, delPos);
  check('UI-10 悬停「删除」时选中数 1→2，光标下的动作仍是「删除」（无横移）',
    hoverHit.cmd === '删除' && hoverHit.delDisabled === false, JSON.stringify(hoverHit));
  await page.mouse.move(2, 2);
  await page.evaluate(() => document.body.click());
  await sleep(300);

  // ---------- ⑥ 侧边栏 ----------
  section('⑥ 侧边栏：存储计量条数值与接口一致');
  const disk = await page.evaluate(async () => (await fetch('/api/fs/list?path=')).json());
  const storageShown = await page.evaluate(() => !!document.querySelector('.finder-sidebar .storage'));
  if (disk.total != null && disk.free != null) {
    check('存储计量条已显示（total/free 可得）', storageShown);
    const storageText = await page.$eval('.finder-sidebar .storage', (el) => el.innerText.replace(/\n/g, ' '));
    const used = disk.total - disk.free;
    check('存储条「已用 / 可用」与 statfs 一致',
      storageText.includes(fmtSizeLegacy(used)) && storageText.includes(fmtSizeLegacy(disk.free)),
      `${storageText} · want 已用 ${fmtSizeLegacy(used)} 可用 ${fmtSizeLegacy(disk.free)}`);
  } else {
    check('total/free 拿不到时隐藏存储计量条（不造数）', storageShown === false);
  }
  const side = await page.evaluate(() => [...document.querySelectorAll('.sb-item')].map((b) => ({
    label: b.querySelector('.nm')?.textContent.trim() || '',
    hasIcon: !!b.querySelector('.sb-ic svg'),
    count: b.querySelector('.count')?.textContent.trim() || '',
    active: b.classList.contains('active'),
  })));
  check('侧边栏「快速访问」条目带线型图标', side.length >= 3 && side.every((s) => s.hasIcon), JSON.stringify(side.map((s) => s.label)));
  check('侧边栏含「回收站」条目', side.some((s) => s.label === '回收站'), JSON.stringify(side.map((s) => s.label)));
  // P2-6 回归：分组名对比度（设计稿 #8A847A on #E8E4DC 只有 2.92:1）
  const sideHead = await page.evaluate(() => {
    const h = document.querySelector('.finder-sidebar .side-h');
    const sb = document.querySelector('.finder-sidebar');
    if (!h || !sb) return null;
    return { text: h.textContent.trim(), color: getComputedStyle(h).color, bg: getComputedStyle(sb).backgroundColor, fs: getComputedStyle(h).fontSize };
  });
  check('侧栏分组名对比度 ≥4.5（有意偏离设计稿的 2.92:1）',
    !!sideHead && contrast(sideHead.color, sideHead.bg) >= 4.5,
    sideHead ? `${sideHead.text} ${contrast(sideHead.color, sideHead.bg).toFixed(2)}:1（${sideHead.color} on ${sideHead.bg}）` : '未找到 .side-h');
  check('侧栏分组名仍为 12px 同色系（只换色阶，不换字重/大小）',
    !!sideHead && sideHead.fs === '12px', JSON.stringify(sideHead));
  // 存储区：说明文字对比度 + aria-label 要有 role（axe aria-prohibited-attr）
  const storageA11y = await page.evaluate(() => {
    const st = document.querySelector('.finder-sidebar .storage');
    const m = document.querySelector('.storage-m');
    const sb = document.querySelector('.finder-sidebar');
    if (!st || !m || !sb) return null;
    return {
      role: st.getAttribute('role'), label: st.getAttribute('aria-label'),
      color: getComputedStyle(m).color, bg: getComputedStyle(sb).backgroundColor,
      fs: getComputedStyle(m).fontSize,
    };
  });
  check('存储说明文字（.storage-m）对比度 ≥4.5（设计稿 2.92:1）',
    !!storageA11y && contrast(storageA11y.color, storageA11y.bg) >= 4.5,
    storageA11y ? `${contrast(storageA11y.color, storageA11y.bg).toFixed(2)}:1（${storageA11y.color} on ${storageA11y.bg}）` : '未找到 .storage-m');
  check('存储区 aria-label 所在元素带 role=group（不再是裸 div）',
    !!storageA11y && storageA11y.role === 'group' && storageA11y.label === '存储空间', JSON.stringify(storageA11y));
  await shot('light-1440-sidebar');

  // ---------- ⑦ 图标视图几何（阶段 B） ----------
  section('⑦ 图标视图：124px 列宽 / 56×56 图标盒 / 标签居中两行');
  await clickSidebar('主目录');
  await sleep(900);
  const ig = await iconGridInfo();
  check('图标视图网格列宽 124px', ig && ig.cols.length >= 1 && ig.cols.every((c) => c === '124px'), JSON.stringify(ig?.cols));
  check('图标视图 gap 8px 4px', ig?.gap === '8px 4px', ig?.gap);
  check('图标视图 padding 16px 12px', ig?.padding === '16px 12px', ig?.padding);
  check('图标视图 justify-content: start', ig?.justify === 'start', ig?.justify);
  check('图标 item 纵向居中（align-items center）', ig?.itemAlign === 'center', ig?.itemAlign);
  check('图标 item gap 8px', ig?.itemGap === '8px', ig?.itemGap);
  check('图标 item padding 12px 8px 10px', ig?.itemPadding === '12px 8px 10px', ig?.itemPadding);
  // R6：磁贴不再留死底：盒子按内容高（边框1+padding12+图标盒56+gap8+名称+padding10+边框1），
  // 旧 min-height:120 会让一行名称下方多出 12px（名称到底边 11 → 23）。
  check('图标 item 按内容高（min-height auto，一行 108 / 两行 128）',
    ig?.itemMinH === 'auto' && ig?.itemsAlign === 'start' && ig?.itemH === 108 && ig?.itemH2 === 128,
    `${ig?.itemMinH} / align ${ig?.itemsAlign} · 一行 ${ig?.itemH} · 两行 ${ig?.itemH2}`);
  check('选定块上下留白差 ≤2px，且一行 / 两行的上留白一致',
    !!ig?.gap1 && !!ig?.gap2 && Math.abs(ig.gap1.top - ig.gap1.bottom) <= 2
      && Math.abs(ig.gap2.top - ig.gap2.bottom) <= 2 && Math.abs(ig.gap1.top - ig.gap2.top) <= 1,
    `一行 上${ig?.gap1?.top}/下${ig?.gap1?.bottom} · 两行 上${ig?.gap2?.top}/下${ig?.gap2?.bottom}`);
  check('ico-box 56×56', ig?.icoW === 56 && ig?.icoH === 56, `${ig?.icoW}×${ig?.icoH}`);
  // R5：图标槽（与桌面磁贴共用 IconSlot + 同一张静态尺寸表）就位后，
  // 同一行里各画法按尺寸表放大到同一个可见框：底边同线、四类可见高差 ≤10%，
  // 标签行（固定 56px 图标盒下方）位置不随类型变。
  const ia = await iconInkInfo();
  const pick = (n) => ia?.items.find((x) => x.name === n) || null;
  const four = ['docs', '说明.md', '图片.png', '插件.plug'].map(pick);
  const rowOf = (x) => ia?.items.filter((y) => y.rowTop === x?.rowTop) || [];
  const spreadOf = (list, k) => Math.max(...list.map((y) => y[k])) - Math.min(...list.map((y) => y[k]));
  const rowTops = [...new Set((ia?.items || []).map((x) => x.rowTop))];
  const maxInkB = Math.max(...rowTops.map((r) => spreadOf(ia.items.filter((x) => x.rowTop === r), 'inkB')));
  const maxLabel = Math.max(...rowTops.map((r) => spreadOf(ia.items.filter((x) => x.rowTop === r), 'labelT')));
  const rowHeights = four.filter(Boolean).map((x) => x.inkH);
  const hRatio = rowHeights.length ? Math.max(...rowHeights) / Math.min(...rowHeights) : Infinity;
  const inkDetail = (four.filter(Boolean)[0] ? rowOf(four.find(Boolean)) : [])
    .map((x) => `${x.name}(${x.shape}):可见${x.inkW}×${x.inkH} 底${x.inkB} 标签顶${x.labelT}`).join(' | ');
  check('图标视图：同一行图标可见底边同线（文件夹/文档/图片/插件，差 ≤1px）',
    four.every(Boolean) && maxInkB <= 1,
    `四类就位 ${four.filter(Boolean).length}/4 · 同行底边最大差 ${maxInkB.toFixed(2)}px · ${inkDetail}`);
  check('图标视图：四类可见外接框高度差 ≤10%，标签 top 不随类型漂移（差 ≤1px）',
    four.every(Boolean) && hRatio <= 1.1 && maxLabel <= 1,
    `可见高 ${four.filter(Boolean).map((x) => x.inkH).join('/')} · 高比 ${hRatio.toFixed(3)} · 标签 top 差 ${maxLabel}px · ${inkDetail}`);
  check('名称宽 112px', ig?.nmW === 112, String(ig?.nmW));
  check('名称最多两行（max-height 40 / line-height 20）', ig?.nmMaxH === '40px' && ig?.nmLineH === '20px', `${ig?.nmMaxH} / ${ig?.nmLineH}`);
  check('名称居中（text-align center，阶段 A 遗留修复）', ig?.nmTextAlign === 'center', ig?.nmTextAlign);
  await shot('light-1440-icons');

  // ---------- ⑧ 列表视图几何（阶段 B） ----------
  section('⑧ 列表视图：行高 40 / 四列 / 列头 36 / 中文类型 / 大小格式');
  await switchView('列表');
  const lm = await listMetrics();
  check('列表视图已切换（.v-list 存在）', !!lm.list, JSON.stringify(lm));
  check('列表行高 40px', lm.row?.h === 40, String(lm.row?.h));
  // R4：行内文字按设计稿 22px 行盒（原来 line-height: normal ≈17px，文字中心偏下约 1.5px）
  const lineBox = await page.evaluate(() => {
    const row = document.querySelector('.v-list .item');
    const nm = row?.querySelector('.c-name .nm');
    if (!row || !nm) return null;
    const rr = row.getBoundingClientRect(), nr = nm.getBoundingClientRect();
    return {
      lh: getComputedStyle(row.querySelector('.c-name')).lineHeight,
      rowH: Math.round(rr.height),
      offset: +(((nr.top + nr.height / 2) - (rr.top + rr.height / 2))).toFixed(2),
    };
  });
  check('列表行文字行盒 22px，与行中心偏差 ≤0.5px', !!lineBox && lineBox.lh === '22px' && Math.abs(lineBox.offset) <= 0.5,
    JSON.stringify(lineBox));
  check('列表行圆角 8px', lm.row?.radius === '8px', lm.row?.radius);
  check('列表 gap 1px', lm.list?.gap === '1px', lm.list?.gap);
  check('列表 padding 6px 8px 12px', lm.list?.padding === '6px 8px 12px', lm.list?.padding);
  check('列表四列：名称列 ≥200px + 160 + 140 + 96', lm.rowGrid && lm.rowGrid.cols.length === 4 && Number.parseFloat(lm.rowGrid.cols[0]) >= 200 && lm.rowGrid.cols[1] === '160px' && lm.rowGrid.cols[2] === '140px' && lm.rowGrid.cols[3] === '96px', JSON.stringify(lm.rowGrid?.cols));
  check('列头高 36px', lm.colhead?.h === 36, String(lm.colhead?.h));
  check('列头每列右 1px 分栏线（第二列 border-left）', lm.dateDivider === '1px', lm.dateDivider);
  const rows = await listRows();
  const byName = (n) => rows.find((r) => r.name === n);
  // R4：设计稿里文件夹的大小列是空的（原来是「—」）
  check('文件夹大小列为空（不再显示 —）', byName('docs')?.size === '', JSON.stringify(byName('docs')?.size));
  check('大小格式「598 字节」', byName('字节.txt')?.size === '598 字节', byName('字节.txt')?.size);
  check('大小格式「1.59 KB」', byName('千字节.bin')?.size === '1.59 KB', byName('千字节.bin')?.size);
  check('大小格式「4.11 MB」', byName('兆字节.bin')?.size === '4.11 MB', byName('兆字节.bin')?.size);
  check('类型列：文件夹', byName('docs')?.type === '文件夹', byName('docs')?.type);
  check('类型列：Markdown 文档', byName('说明.md')?.type === 'Markdown 文档', byName('说明.md')?.type);
  check('类型列：文本文档', byName('a.txt')?.type === '文本文档', byName('a.txt')?.type);
  check('类型列：ZIP 压缩文件', byName('归档.zip')?.type === 'ZIP 压缩文件', byName('归档.zip')?.type);
  check('类型列：图片', byName('图片.png')?.type === '图片', byName('图片.png')?.type);
  await shot('light-1440-list');

  // ---------- ⑨ 列头排序 ----------
  section('⑨ 列头点击可排序（10px 箭头、方向反转）');
  const nameHeader0 = await page.$eval('.colhead .c-name', (el) => el.innerText.trim());
  check('列表视图有「名称」列头', /名称/.test(nameHeader0), nameHeader0);
  await page.evaluate(() => document.querySelector('.colhead .c-name')?.click());
  await sleep(500);
  const s1 = await page.evaluate(() => ({
    names: [...document.querySelectorAll('.v-list .item .c-name .nm')].map((n) => n.textContent.trim()),
    header: document.querySelector('.colhead .c-name')?.getAttribute('aria-label') || '',
    arrow: Math.round(document.querySelector('.colhead .c-name svg')?.getBoundingClientRect().width || 0),
  }));
  check('点击「名称」列头出现排序箭头（10px）', s1.arrow === 10, `arrow=${s1.arrow}`);
  // R3：列头 10px 盒子 + 10 视框专用档，有效描边 1.4px（旧实现 16 视框缩到 10px = 0.94px）
  const arrowStroke = await page.evaluate(() => {
    const svg = document.querySelector('.colhead .c-name svg');
    if (!svg) return null;
    const path = svg.querySelector('path');
    const box = svg.getBoundingClientRect();
    const vbW = Number((svg.getAttribute('viewBox') || '').split(' ')[2]) || 16;
    const css = parseFloat(getComputedStyle(path).strokeWidth);
    return { vb: svg.getAttribute('viewBox'), box: Math.round(box.width), css, effective: +(css * box.width / vbW).toFixed(2) };
  });
  check('列头箭头有效描边 1.4px（改前 0.94）', !!arrowStroke && arrowStroke.effective === 1.4,
    JSON.stringify(arrowStroke));
  check('列头 aria-label 标注排序方向（升序/降序）', /升序|降序/.test(s1.header), s1.header);
  await page.evaluate(() => document.querySelector('.colhead .c-name')?.click());
  await sleep(500);
  const s2 = await page.evaluate(() => ({
    names: [...document.querySelectorAll('.v-list .item .c-name .nm')].map((n) => n.textContent.trim()),
    header: document.querySelector('.colhead .c-name')?.getAttribute('aria-label') || '',
  }));
  check('再次点击列头排序方向反转（顺序变化且箭头翻转）',
    JSON.stringify(s1.names) !== JSON.stringify(s2.names) && s1.header !== s2.header,
    JSON.stringify({ s1: s1.names.slice(0, 6), s2: s2.names.slice(0, 6), h1: s1.header, h2: s2.header }));

  // ---------- ⑩ 相邻多选合并成圆角块 ----------
  section('⑩ 相邻多选合并成圆角块（块内无描边）');
  await page.evaluate(() => {
    const names = [...document.querySelectorAll('.v-list .item')].map((e) => e.dataset.name);
    const a = document.querySelector(`.v-list .item[data-name="${names[0]}"]`);
    const b = document.querySelector(`.v-list .item[data-name="${names[1]}"]`);
    a?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    b?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
  });
  await sleep(400);
  const merged = await page.evaluate(() => {
    const sel = [...document.querySelectorAll('.v-list .item.sel')];
    if (sel.length < 2) return { n: sel.length };
    const first = sel[0], second = sel[1];
    const fcs = getComputedStyle(first), scs = getComputedStyle(second);
    return {
      n: sel.length,
      firstTop: fcs.borderTopLeftRadius, firstBot: fcs.borderBottomLeftRadius,
      secondTop: scs.borderTopLeftRadius, secondBot: scs.borderBottomLeftRadius,
      firstBorderBottom: fcs.borderBottomColor, secondBorderTop: scs.borderTopColor,
      secondMarginTop: scs.marginTop,
    };
  });
  check('选中相邻两行都带 .sel', merged.n === 2, JSON.stringify(merged));
  check('首行上圆角 8px（sel-top）', merged.firstTop === '8px' && merged.firstBot === '0px', JSON.stringify(merged));
  check('末行下圆角 8px（sel-bot）', merged.secondTop === '0px' && merged.secondBot === '8px', JSON.stringify(merged));
  check('相邻多选块内无描边（上下 border 透明）', merged.firstBorderBottom === 'rgba(0, 0, 0, 0)' && merged.secondBorderTop === 'rgba(0, 0, 0, 0)', JSON.stringify(merged));
  check('相邻多选合并（第二行 margin-top -1px）', merged.secondMarginTop === '-1px', merged.secondMarginTop);
  await shot('light-1440-list-multiselect');
  await page.evaluate(() => document.body.click());
  await sleep(300);

  // ---------- ⑪ 响应式 ----------
  section('⑪ 响应式：≤820 隐类型列 / ≤640 隐日期列 + 侧栏 180 / 1024 无横向滚动');
  await restore();
  await sleep(300);
  const w820 = await resizeFinderTo(800);
  check('窗口已缩到 800（≤820，±6px）', w820 && Math.abs(w820.w - 800) <= 6, JSON.stringify(w820));
  await sleep(400);
  const r820 = await page.evaluate(() => {
    const item = document.querySelector('.v-list .item');
    const typeCell = document.querySelector('.v-list .item .c-type');
    const typeBtn = document.querySelector('.colhead .c-type');
    return {
      cols: item ? getComputedStyle(item).gridTemplateColumns.split(' ').filter(Boolean) : [],
      typeCellDisplay: typeCell ? getComputedStyle(typeCell).display : '',
      typeBtnDisplay: typeBtn ? getComputedStyle(typeBtn).display : '',
    };
  });
  check('≤820 隐去类型列（单元格 display none）', r820.typeCellDisplay === 'none', JSON.stringify(r820));
  check('≤820 列头类型按钮也隐藏', r820.typeBtnDisplay === 'none', r820.typeBtnDisplay);
  check('≤820 列宽 minmax(160,1fr) 150 88', r820.cols.length === 3 && Number.parseFloat(r820.cols[0]) >= 160 && r820.cols[1] === '150px' && r820.cols[2] === '88px', JSON.stringify(r820.cols));
  // 第二段降级（≤980）：工具栏文字标签收成纯图标
  const labelAt800 = await page.evaluate(() => {
    const up = document.querySelector('.finder-toolbar [data-cmd="上传"] .tb-label');
    const view = document.querySelector('.finder-toolbar [data-cmd="查看"] .tb-label');
    return {
      upShown: up ? getComputedStyle(up).display !== 'none' : null,
      viewShown: view ? getComputedStyle(view).display !== 'none' : null,
    };
  });
  check('≤980 第二段降级：上传 / 查看文字标签收成纯图标', labelAt800.upShown === false && labelAt800.viewShown === false, JSON.stringify(labelAt800));
  // a11y：aria-label 不能给无 role 的 div（axe aria-prohibited-attr）
  const crumbsRole = await page.evaluate(() => {
    const w = document.querySelector('.crumbs-wrap');
    return w ? { role: w.getAttribute('role'), label: w.getAttribute('aria-label') } : null;
  });
  check('面包屑容器的 aria-label 带 role=group（不再是裸 div）',
    !!crumbsRole && crumbsRole.role === 'group' && crumbsRole.label === '路径', JSON.stringify(crumbsRole));
  await shot('light-800-list');
  const w640 = await resizeFinderTo(620);
  check('窗口已缩到 620（≤640，±6px）', w640 && Math.abs(w640.w - 620) <= 6, JSON.stringify(w640));
  await sleep(400);
  const r640 = await page.evaluate(() => {
    const item = document.querySelector('.v-list .item');
    const dateCell = document.querySelector('.v-list .item .c-date');
    const dateBtn = document.querySelector('.colhead .c-date');
    const sb = document.querySelector('.finder-sidebar');
    return {
      cols: item ? getComputedStyle(item).gridTemplateColumns.split(' ').filter(Boolean) : [],
      dateCellDisplay: dateCell ? getComputedStyle(dateCell).display : '',
      dateBtnDisplay: dateBtn ? getComputedStyle(dateBtn).display : '',
      sidebarW: sb ? Math.round(sb.getBoundingClientRect().width) : 0,
    };
  });
  check('≤640 隐去日期列（单元格 display none）', r640.dateCellDisplay === 'none', JSON.stringify(r640));
  check('≤640 列头日期按钮也隐藏', r640.dateBtnDisplay === 'none', r640.dateBtnDisplay);
  check('≤640 侧栏 180px', r640.sidebarW === 180, String(r640.sidebarW));
  check('≤640 列宽 minmax(140,1fr) 88', r640.cols.length === 2 && Number.parseFloat(r640.cols[0]) >= 140 && r640.cols[1] === '88px', JSON.stringify(r640.cols));
  await shot('light-620-list');
  const w1024 = await resizeFinderTo(1024);
  check('窗口已缩到 1024（±6px）', w1024 && Math.abs(w1024.w - 1024) <= 6, JSON.stringify(w1024));
  await sleep(400);
  const overflow1024 = await page.evaluate(() => {
    const c = document.querySelector('.finder-content');
    const t = document.querySelector('.finder-toolbar');
    const v = document.querySelector('.v-list');
    return { content: c.scrollWidth - c.clientWidth, toolbar: t.scrollWidth - t.clientWidth, list: v.scrollWidth - v.clientWidth };
  });
  check('1024 宽：内容区无横向滚动条', overflow1024.content <= 1, JSON.stringify(overflow1024));
  check('1024 宽：工具栏无横向溢出', overflow1024.toolbar <= 1, JSON.stringify(overflow1024));
  check('1024 宽：列表无横向溢出', overflow1024.list <= 1, JSON.stringify(overflow1024));
  const narrow = await barInfo();
  const ellipsisLabels = narrow.filter((c) => c.labelShown && c.labelEllipsis === 'ellipsis');
  check('1024 宽：可见标签不含 `…`、无 text-overflow:ellipsis', ellipsisLabels.length === 0, JSON.stringify(ellipsisLabels.map((c) => c.cmd)));
  await shot('light-1024');
  await maximize();
  await sleep(300);

  // ---------- ⑪b 窄窗工具栏：第三段降级 ----------
  section('⑪b 560 宽：按钮收进「更多」 + 搜索图标展开（第三段降级）');
  await restore();
  await sleep(300);
  const w560 = await resizeFinderTo(560);
  check('窗口已缩到 560（±6px）', w560 && Math.abs(w560.w - 560) <= 6, JSON.stringify(w560));
  await sleep(500);
  const tb560 = await page.evaluate(() => ({
    overflow: document.querySelector('.finder-toolbar').scrollWidth - document.querySelector('.finder-toolbar').clientWidth,
    cmds: [...document.querySelectorAll('.finder-toolbar [data-cmd]')].map((b) => b.dataset.cmd),
    searchToggleVisible: (() => { const el = document.querySelector('.search-toggle'); return el ? getComputedStyle(el).display !== 'none' : false; })(),
  }));
  check('560 宽：工具栏无横向溢出（收纳后 scrollWidth ≤ clientWidth）', tb560.overflow <= 1, JSON.stringify(tb560));
  check('560 宽：搜索收成图标（.search-toggle 可见）', tb560.searchToggleVisible === true, JSON.stringify(tb560));
  // R4：分隔线按可见分组条件渲染后，少了一条线、宽度更宽裕，「粘帖」因此能留在一级
  // （原来会被挤进更多）。关键约束仍是：查看 / 重命名 / 下载 必须收进「更多」。
  check('560 宽：查看 / 重命名 / 下载 已收进「更多」（不在工具栏一级）',
    !tb560.cmds.includes('查看') && !tb560.cmds.includes('重命名') && !tb560.cmds.includes('下载'),
    tb560.cmds.join(','));
  const sep560 = await page.evaluate(() => {
    const bar = document.querySelector('.finder-toolbar');
    const seps = [...bar.querySelectorAll(':scope > .tb-sep')];
    const vis = (el) => el && !el.classList.contains('tb-sep') && getComputedStyle(el).display !== 'none' && !el.hidden;
    const prevVis = (el) => { let p = el.previousElementSibling; while (p && (getComputedStyle(p).display === 'none')) p = p.previousElementSibling; return p; };
    const nextVis = (el) => { let p = el.nextElementSibling; while (p && (getComputedStyle(p).display === 'none')) p = p.nextElementSibling; return p; };
    return {
      count: seps.length,
      doubled: seps.filter((s) => s.previousElementSibling?.classList?.contains('tb-sep') || s.nextElementSibling?.classList?.contains('tb-sep')).length,
      dangling: seps.filter((s) => !vis(prevVis(s)) || !vis(nextVis(s))).length,
    };
  });
  check('560 宽：没有并排的双分隔线、也没有悬空分隔线',
    sep560.doubled === 0 && sep560.dangling === 0, JSON.stringify(sep560));
  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="更多"]')?.click());
  await sleep(400);
  const moreAt560 = await page.evaluate(() => [...document.querySelectorAll('.fm-menu .fm-mi')].map((b) => b.dataset.label));
  check('560 宽：「更多」菜单里上传 / 剪贴板 / 重命名 / 下载 / 排序 / 视图 / 刷新 一个不少',
    ['上传文件', '上传文件夹', '剪切', '复制', '粘贴', '重命名', '下载', '排序方式', '视图', '刷新']
      .every((k) => moreAt560.includes(k)), moreAt560.join(','));
  await page.keyboard.press('Escape');
  await sleep(300);
  // 搜索展开：焦点落入输入框，命令组再收一批进「更多」，仍无溢出
  const countBeforeExpand = await page.evaluate(() => document.querySelectorAll('.finder-toolbar [data-cmd]').length);
  await page.evaluate(() => document.querySelector('.search-toggle')?.click());
  await sleep(700);
  const expanded = await page.evaluate(() => ({
    searchVisible: (() => { const el = document.querySelector('.finder-search'); return el ? getComputedStyle(el).display !== 'none' : false; })(),
    focusInSearch: !!document.activeElement?.closest?.('.finder-search'),
    count: document.querySelectorAll('.finder-toolbar [data-cmd]').length,
    overflow: document.querySelector('.finder-toolbar').scrollWidth - document.querySelector('.finder-toolbar').clientWidth,
    hasMore: !!document.querySelector('.finder-toolbar [data-cmd="更多"]'),
  }));
  check('560 宽：点搜索图标展开输入框、焦点落在输入框里', expanded.searchVisible && expanded.focusInSearch, JSON.stringify(expanded));
  check('搜索展开后仍无横向溢出', expanded.overflow <= 1, JSON.stringify(expanded));
  check('搜索展开后命令组确实被收进「更多」（第三段降级真的在跑）',
    expanded.count < countBeforeExpand && expanded.hasMore, `展开前 ${countBeforeExpand} 个按钮 → 展开后 ${expanded.count} 个`);
  await shot('light-560-search-open');
  await page.keyboard.press('Escape');
  await sleep(500);

  // ---------- ⑪c 深路径面包屑折叠 ----------
  section('⑪c 深路径（10 级）面包屑折叠 + 折叠菜单跳转');
  await page.keyboard.down('Control'); await page.keyboard.press('KeyL'); await page.keyboard.up('Control');
  await sleep(400);
  await page.evaluate(() => { const i = document.querySelector('.addr-input'); i.focus(); i.select(); });
  await page.keyboard.type('主目录 / a / b / c / d / e / f / g / h / i / j');
  await page.keyboard.press('Enter');
  await sleep(1200);
  const fold = await page.evaluate(() => ({
    hasMore: !!document.querySelector('.crumb-more'),
    moreText: document.querySelector('.crumb-more')?.textContent.trim() || '',
    addrText: (document.querySelector('.crumbs-box')?.innerText || '').replace(/\n/g, ' '),
  }));
  check('深路径（560 宽）出现折叠「…」', fold.hasMore && fold.moreText === '…', JSON.stringify(fold));
  check('折叠后只留 首段 + 末两段（i / j 可见）',
    /主目录/.test(fold.addrText) && /j\s*$/.test(fold.addrText.trim()) && /i/.test(fold.addrText), fold.addrText);
  await page.evaluate(() => document.querySelector('.crumb-more')?.click());
  await sleep(400);
  const foldedItems = await page.evaluate(() => [...document.querySelectorAll('.fm-menu .fm-mi')].map((e) => e.dataset.label));
  check('点「…」弹出被折叠的段（b–h 共 7 级全在）',
    ['b', 'c', 'd', 'e', 'f', 'g', 'h'].every((k) => foldedItems.includes(k)), foldedItems.join(','));
  await shot('long-path-folded-menu');
  await page.evaluate(() => [...document.querySelectorAll('.fm-menu .fm-mi')].find((e) => e.dataset.label === 'd')?.click());
  await sleep(1000);
  const jumpedD = await page.evaluate(() => ({
    addr: (document.querySelector('.crumbs-box')?.innerText || '').replace(/\n/g, ' '),
    items: [...document.querySelectorAll('.finder-item')].map((e) => e.dataset.name),
  }));
  check('点折叠菜单里的「d」真的跳过去了（末段是 d，且 d 里能看到 e）',
    /d\s*$/.test(jumpedD.addr.trim()) && jumpedD.items.includes('e'), JSON.stringify(jumpedD));
  await clickSidebar('主目录');
  await sleep(900);
  await maximize();
  await sleep(300);

  // ---------- ⑫ 空状态 ----------
  section('⑫ 空状态三种（插画 64 / 16·600 标题 / 说明 ≤36ch / 动作）');
  await clickSidebar('主目录');
  await sleep(800);
  await switchView('图标');
  await page.evaluate(() => document.querySelector('.finder-item[data-name="empty-dir"]')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })));
  await sleep(900);
  const emptyFolder = await emptyInfo();
  check('空文件夹标题「这个文件夹是空的」', emptyFolder?.h2 === '这个文件夹是空的', JSON.stringify(emptyFolder));
  check('空文件夹说明文案', /上传/.test(emptyFolder?.p || '') && /新建/.test(emptyFolder?.p || ''), emptyFolder?.p);
  check('空文件夹动作：新建文件夹 + 上传', JSON.stringify(emptyFolder?.actions) === JSON.stringify(['新建文件夹', '上传']), JSON.stringify(emptyFolder?.actions));
  check('空态插画 64px', emptyFolder?.pictW === 64, String(emptyFolder?.pictW));
  check('空态标题 16px/600', emptyFolder?.h2FontSize === '16px' && emptyFolder?.h2FontWeight === '600', `${emptyFolder?.h2FontSize}/${emptyFolder?.h2FontWeight}`);
  check('空态说明 ≤36ch（max-width 有上限）', emptyFolder?.pMaxWidth && emptyFolder.pMaxWidth !== 'none' && Number.parseFloat(emptyFolder.pMaxWidth) > 0 && Number.parseFloat(emptyFolder.pMaxWidth) <= 300, emptyFolder?.pMaxWidth);
  const emptyActions = await page.evaluate(() => [...document.querySelectorAll('.finder-empty .actions .btn')].map((b) => {
    const cs = getComputedStyle(b);
    const r = b.getBoundingClientRect();
    return { text: b.textContent.trim(), h: Math.round(r.height), w: Math.round(r.width), radius: cs.borderTopLeftRadius, fs: cs.fontSize, bg: cs.backgroundColor, color: cs.color };
  }));
  check('空文件夹「新建文件夹 / 上传」同高 32 / r6 / 14px（同一套 --fm-*）',
    emptyActions.length === 2 && emptyActions.every((b) => b.h === 32 && b.radius === '6px' && b.fs === '14px'),
    JSON.stringify(emptyActions));
  const primaryBtn = emptyActions.find((b) => b.text === '新建文件夹');
  check('主按钮「新建文件夹」白字对比度 ≥4.5（设计稿原值 4.49）',
    !!primaryBtn && contrast(primaryBtn.color, primaryBtn.bg) >= 4.5,
    primaryBtn ? `${contrast(primaryBtn.color, primaryBtn.bg).toFixed(2)}:1（${primaryBtn.color} on ${primaryBtn.bg}）` : '未找到主按钮');
  await shot('light-empty-folder');
  // 搜索无结果
  await page.evaluate(() => document.querySelector('.crumb[data-dir=""]')?.click());
  await sleep(900);
  await page.evaluate(() => { const i = document.querySelector('.finder-search input'); i.focus(); });
  await page.keyboard.type('zzzz不存在的关键词');
  await sleep(500);
  const emptySearch = await emptyInfo();
  check('搜索无结果标题「没有找到匹配的项目」', emptySearch?.h2 === '没有找到匹配的项目', JSON.stringify(emptySearch));
  check('搜索无结果动作：清除搜索', JSON.stringify(emptySearch?.actions) === JSON.stringify(['清除搜索']), JSON.stringify(emptySearch?.actions));
  // 量底前先把鼠标移开：hover 会换成 var(--fm-content)，那不属于组件本身的令牌断言
  await page.mouse.move(2, 2);
  await sleep(200);
  // P2-2 回归：Finder 内的 .btn 只吃 --fm-*，不被外壳全局 .btn（31h/76/r4/#E5E5E5/12.5px）捕获
  const emptyBtn = await page.evaluate(() => {
    const b = document.querySelector('.finder-empty .actions .btn');
    if (!b) return null;
    const cs = getComputedStyle(b);
    const r = b.getBoundingClientRect();
    return {
      text: b.textContent.trim(), w: Math.round(r.width), h: Math.round(r.height),
      radius: cs.borderTopLeftRadius, bw: cs.borderTopWidth, bc: cs.borderTopColor, bg: cs.backgroundColor,
      fs: cs.fontSize, color: cs.color, minW: cs.minWidth, pad: cs.padding,
    };
  });
  check('「清除搜索」按钮走 Finder 令牌：32h / min-w 88 / r6 / 1px #C9C3B8 / #FFFCF8 / 14px',
    !!emptyBtn && emptyBtn.h === 32 && emptyBtn.minW === '88px' && emptyBtn.w >= 88 && emptyBtn.radius === '6px'
    && emptyBtn.bw === '1px' && emptyBtn.bc === 'rgb(201, 195, 184)' && emptyBtn.bg === 'rgb(255, 252, 248)'
    && emptyBtn.fs === '14px' && emptyBtn.pad === '0px 12px',
    JSON.stringify(emptyBtn));
  check('「清除搜索」按钮不再被全局 .btn 捕获（字号/圆角/底色均来自 --fm-*）',
    !!emptyBtn && emptyBtn.fs !== '12.5px' && emptyBtn.radius !== '4px' && emptyBtn.bg !== 'rgba(0, 0, 0, 0.04)',
    JSON.stringify(emptyBtn));
  await shot('light-empty-search');
  await page.evaluate(() => { const i = document.querySelector('.finder-search input'); i.value = ''; i.dispatchEvent(new Event('input', { bubbles: true })); });
  // 清除搜索按钮：点一下回到列表
  await sleep(400);
  // 回收站为空
  await clickSidebar('回收站');
  await sleep(900);
  const emptyTrash = await emptyInfo();
  check('回收站为空标题「回收站是空的」', emptyTrash?.h2 === '回收站是空的', JSON.stringify(emptyTrash));
  check('回收站为空说明文案', /还原|彻底删除/.test(emptyTrash?.p || ''), emptyTrash?.p);
  await shot('light-empty-trash');

  // ---------- ⑬ 菜单 ----------
  section('⑬ Finder 专用菜单：面板 r12 / padding 6 / stroke 描边 / 项高 36 / 键盘可走');
  await clickSidebar('主目录');
  await sleep(900);
  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="新建"]')?.click());
  await sleep(400);
  const menuGeo = await menuInfo();
  check('菜单面板 padding 6px', menuGeo?.pad === '6px', menuGeo?.pad);
  check('菜单面板 border-radius 12px', menuGeo?.radius === '12px', menuGeo?.radius);
  check('菜单面板 1px stroke 描边', menuGeo?.borderW === '1px', menuGeo?.borderW);
  check('菜单面板带投影（--fm-shadow-fly）', menuGeo?.shadow === true, String(menuGeo?.shadow));
  check('菜单项高 36px', menuGeo?.itemH === 36, String(menuGeo?.itemH));
  check('菜单项圆角 8px', menuGeo?.itemRadius === '8px', menuGeo?.itemRadius);
  check('菜单项 16px 图标', menuGeo?.icW === 16, String(menuGeo?.icW));
  const newMenuLabels = await page.evaluate(() => [...document.querySelectorAll('.fm-menu .fm-mi')].map((b) => (b.dataset.label || b.textContent.trim())));
  check('新建▾ 菜单含 文件夹 / 文本文档', ['文件夹', '文本文档'].every((k) => newMenuLabels.some((l) => l.includes(k))), newMenuLabels.join(','));
  check('新建▾ 菜单 = 设计 3 项 + JSON（项目支持新建 .json）',
    JSON.stringify(newMenuLabels) === JSON.stringify(['文件夹', '文本文档', 'Markdown 文档', 'JSON 文档']), newMenuLabels.join(','));
  // R3：新建菜单的图标必须来自 16 线型家族（不再用 48 彩色文件图标压 16）
  const newMenuVbs = await page.evaluate(() => [...document.querySelectorAll('.fm-menu .fm-mi .fm-mi-ic svg')]
    .map((s) => s.getAttribute('viewBox')));
  check('新建▾ 4 项图标均为 16 视框线型', newMenuVbs.length === 4 && newMenuVbs.every((v) => v === '0 0 16 16'),
    JSON.stringify(newMenuVbs));
  // R2b：更多▾ 及其三类子菜单逐项图标
  await page.keyboard.press('Escape');
  await sleep(250);
  const menuIconsOf = () => page.evaluate(() => {
    const items = [...document.querySelectorAll('.fm-menu[data-fm-level="0"] .fm-mi')];
    return {
      labels: items.map((b) => b.dataset.label),
      missing: items.filter((b) => !b.querySelector('.fm-mi-ic svg')).map((b) => b.dataset.label),
    };
  });
  const subIconsOf = (level = 1) => page.evaluate((lv) => {
    const items = [...document.querySelectorAll(`.fm-menu[data-fm-level="${lv}"] .fm-mi`)];
    return {
      labels: items.map((b) => b.dataset.label),
      missing: items.filter((b) => !b.querySelector('.fm-mi-ic svg')).map((b) => b.dataset.label),
    };
  }, level);
  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="更多"]')?.click());
  await sleep(350);
  const moreIcons = await menuIconsOf();
  check('更多▾ 每个条目都有图标', moreIcons.missing.length === 0 && moreIcons.labels.length > 10, JSON.stringify(moreIcons));
  const openWithItem = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.fm-menu[data-fm-level="0"] .fm-mi')]
      .find((x) => x.dataset.label === '打开方式');
    return b ? { disabled: b.disabled, chevron: !!b.querySelector('.fm-mi-sub') } : null;
  });
  check('打开方式父项（未选中时禁用）仍显示有子菜单的 chevron', !!openWithItem && openWithItem.disabled && openWithItem.chevron,
    JSON.stringify(openWithItem));
  await page.evaluate(() => {
    [...document.querySelectorAll('.fm-menu .fm-mi')].find((b) => b.dataset.label === '排序方式')?.click();
  });
  await sleep(300);
  const sortIcons = await subIconsOf(1);
  check('排序方式▸ 4 项都有图标', sortIcons.labels.length === 4 && sortIcons.missing.length === 0, JSON.stringify(sortIcons));
  await page.keyboard.press('Escape');
  await sleep(250);
  // 视图▸（从「更多」进）
  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="更多"]')?.click());
  await sleep(300);
  await page.evaluate(() => {
    [...document.querySelectorAll('.fm-menu .fm-mi')].find((b) => b.dataset.label === '视图')?.click();
  });
  await sleep(300);
  const viewIcons = await subIconsOf(1);
  check('视图▸（更多内）3 项都有图标', viewIcons.labels.length === 3 && viewIcons.missing.length === 0, JSON.stringify(viewIcons));
  await page.keyboard.press('Escape');
  await sleep(250);
  // 查看▾ 与 视图▸ 同一份实现：子项标签完全一致
  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="查看"]')?.click());
  await sleep(300);
  const viewInToolbar = await menuIconsOf();
  check('查看▾ 与 视图▸ 共用同一份子菜单（图标 / 列表 / 显示隐藏文件 三项目标一致）',
    ['图标', '列表', '显示隐藏文件'].every((l) => viewInToolbar.labels.includes(l))
    && JSON.stringify(viewIcons.labels) === JSON.stringify(['图标', '列表', '显示隐藏文件']),
    JSON.stringify({ view: viewIcons.labels, toolbar: viewInToolbar.labels }));
  await page.keyboard.press('Escape');
  await sleep(250);
  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="新建"]')?.click());
  await sleep(300);

  const newMenuBox = await page.evaluate(() => {
    const p = document.querySelector('.fm-menu');
    const r = p.getBoundingClientRect();
    const icons = [...p.querySelectorAll('.fm-mi .fm-mi-ic')].map((i) => Math.round(i.getBoundingClientRect().width));
    return { w: Math.round(r.width), h: Math.round(r.height), icons };
  });
  check('新建▾ 菜单 200×158（4 项 × 36 + padding 12 + 边框 2）',
    newMenuBox.w === 200 && Math.abs(newMenuBox.h - 158) <= 4, JSON.stringify(newMenuBox));
  check('新建▾ 四项都带 16px 类型图标', newMenuBox.icons.length === 4 && newMenuBox.icons.every((v) => v === 16), JSON.stringify(newMenuBox.icons));
  await shot('light-new-menu');
  // 键盘：↓ 移动高亮
  await page.keyboard.press('ArrowDown');
  await sleep(200);
  const kbActive = await page.evaluate(() => {
    const items = [...document.querySelectorAll('.fm-menu .fm-mi')];
    return items.findIndex((b) => b.classList.contains('active'));
  });
  check('菜单键盘 ↓ 移动高亮（active 到第二项）', kbActive === 1, String(kbActive));
  await page.keyboard.press('ArrowDown');
  await sleep(150);
  await page.keyboard.press('ArrowUp');
  await sleep(150);
  const kbUp = await page.evaluate(() => [...document.querySelectorAll('.fm-menu .fm-mi')].findIndex((b) => b.classList.contains('active')));
  check('菜单键盘 ↑ 回移高亮', kbUp === 1, String(kbUp));
  // 属性契约：动效时长上限 + prefers-reduced-motion 真的生效
  const menuAnim = await page.evaluate(() => {
    const el = document.querySelector('.fm-menu');
    return el ? getComputedStyle(el).animationDuration : '';
  });
  check('菜单进入动画有时长上限（≤200ms，设计稿 140ms）', menuAnim !== '' && parseFloat(menuAnim) <= 0.2, menuAnim);
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
  await sleep(200);
  const reducedAnim = await page.evaluate(() => {
    const el = document.querySelector('.fm-menu');
    return el ? getComputedStyle(el).animationDuration : '';
  });
  check('prefers-reduced-motion 下菜单动画归零（≤1ms，无动效障碍）', reducedAnim !== '' && parseFloat(reducedAnim) <= 0.001, reducedAnim);
  await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
  await sleep(200);
  // Enter 执行「文件夹」（当前高亮第二项 = 文件夹，因顺序 文件夹/文本文档）
  // 先回第一项再 Enter 会更稳：这里只验证 Enter 能触发动作（新建文件夹弹窗）
  await page.evaluate(() => {
    const items = [...document.querySelectorAll('.fm-menu .fm-mi')];
    items.find((b) => b.textContent.includes('文件夹'))?.click();
  });
  await sleep(500);
  const newDlg = await page.evaluate(() => !!document.querySelector('.dialog .form-fields'));
  check('菜单项点击执行动作（新建文件夹弹窗出现）', newDlg);
  await page.keyboard.press('Escape');
  await sleep(300);
  // 新建 Markdown（设计稿 04 的第三项）：弹窗要预填未命名.md
  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="新建"]')?.click());
  await sleep(350);
  await page.evaluate(() => { [...document.querySelectorAll('.fm-menu .fm-mi')].find((b) => b.dataset.label === 'Markdown 文档')?.click(); });
  await sleep(500);
  const mdField = await page.evaluate(() => {
    const inp = document.querySelector('.dialog .form-fields input');
    return { title: document.querySelector('.dialog h3')?.innerText.trim() || '', value: inp ? inp.value : '', placeholder: inp ? inp.placeholder : '' };
  });
  check('「Markdown 文档」打开新建弹窗且预填 未命名.md', mdField.value === '未命名.md', JSON.stringify(mdField));
  await page.keyboard.press('Escape');
  await sleep(300);
  // 查看菜单
  await openViewMenu();
  const viewMenuLabels = await page.evaluate(() => [...document.querySelectorAll('.fm-menu .fm-mi')].map((b) => b.textContent.trim()));
  check('查看▾ 菜单含 图标 / 列表 / 显示隐藏文件 / 刷新', ['图标', '列表', '显示隐藏文件', '刷新'].every((k) => viewMenuLabels.some((l) => l.includes(k))), viewMenuLabels.join(','));
  // P2-8 回归：勾选态是「单选/开关」语义，不是「有 checked 字段就画勾」
  const viewCheckState = () => page.evaluate(() => {
    const rows = [...document.querySelectorAll('.fm-menu .fm-mi')].map((b) => ({
      label: (b.dataset.label || b.textContent || '').trim(),
      checked: b.dataset.checked === 'true',
      checkable: b.dataset.checked != null,
      // 对勾图标路径（FinderIcons.IconCheck），用来确认「画出来的」就是 data-checked 说的那个
      hasCheck: !!b.querySelector('.fm-mi-ic svg path[d^="M3.5 8.4"]'),
    }));
    return { rows, iconView: !!document.querySelector('.v-icons') };
  });
  const vc0 = await viewCheckState();
  const checked0 = vc0.rows.filter((r) => r.checked).map((r) => r.label);
  check('查看▾ 视图项单选：只有当前视图带 ✓', checked0.length === 1 && checked0[0] === (vc0.iconView ? '图标' : '列表'), JSON.stringify(vc0.rows));
  check('查看▾ 画出的对勾 = data-checked（false 不再渲染 ✓）',
    vc0.rows.every((r) => (r.checkable ? r.hasCheck === r.checked : !r.hasCheck)), JSON.stringify(vc0.rows));
  check('查看▾ 显示隐藏文件在关闭时不打勾', vc0.rows.find((r) => r.label === '显示隐藏文件')?.checked === false, JSON.stringify(vc0.rows));
  await shot('light-view-menu');
  // 打开「显示隐藏文件」→ 菜单勾选要跟着真实状态走
  await page.evaluate(() => { [...document.querySelectorAll('.fm-menu .fm-mi')].find((b) => b.dataset.label === '显示隐藏文件')?.click(); });
  await sleep(800);
  await openViewMenu();
  const vc1 = await viewCheckState();
  const hiddenRow = vc1.rows.find((r) => r.label === '显示隐藏文件');
  check('显示隐藏文件打开后菜单带 ✓（勾选反映真实开关）', hiddenRow?.checked === true && hiddenRow?.hasCheck === true, JSON.stringify(vc1.rows));
  check('打开隐藏文件后视图项仍只有一项带 ✓', vc1.rows.filter((r) => r.checkable && ['图标', '列表'].includes(r.label) && r.checked).length === 1, JSON.stringify(vc1.rows.map((r) => `${r.label}:${r.checked}`)));
  await shot('light-view-menu-hidden-on');
  // 关回隐藏文件，后续用例按默认隐藏态
  await page.evaluate(() => { [...document.querySelectorAll('.fm-menu .fm-mi')].find((b) => b.dataset.label === '显示隐藏文件')?.click(); });
  await sleep(800);
  await page.keyboard.press('Escape');
  await sleep(200);
  // 更多菜单
  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="更多"]')?.click());
  await sleep(400);
  const moreLabels = await page.evaluate(() => [...document.querySelectorAll('.fm-menu .fm-mi')].map((b) => b.textContent.trim()));
  check('更多 菜单含 全选 / 取消选择 / 上传 / 刷新', ['全选', '取消选择', '上传文件', '刷新'].every((k) => moreLabels.some((l) => l.includes(k))), moreLabels.join(','));
  await shot('light-more-menu');
  await page.keyboard.press('Escape');
  await sleep(300);
  // 右键菜单：设计稿 ref03 = 7 项 + 每项键位提示；装不下时锁高 + 面板内滚动
  const ctxOpen = async (name, clientY = null) => {
    const ok = await page.evaluate((n, cy) => {
      const it = document.querySelector(n ? `.finder-item[data-name="${n}"]` : '.v-list .item, .v-icons .item');
      if (!it) return false;
      const r = it.getBoundingClientRect();
      it.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true,
        clientX: Math.round(r.left + 20), clientY: cy == null ? Math.round(r.top + 20) : cy,
      }));
      return true;
    }, name, clientY);
    await sleep(400);
    return ok;
  };
  const ctxOpened = await ctxOpen('a.txt');
  const ctxInfo = await page.evaluate(() => {
    const p = document.querySelector('.fm-menu');
    if (!p) return null;
    const r = p.getBoundingClientRect();
    return {
      w: Math.round(r.width), h: Math.round(r.height),
      items: [...p.querySelectorAll('.fm-mi')].map((b) => ({
        label: b.dataset.label || b.textContent.trim(),
        hint: b.querySelector('.fm-mi-kbd')?.textContent.trim() || '',
        sub: !!b.querySelector('.fm-mi-sub'),
      })),
    };
  });
  check('右键菜单打开（.fm-menu 出现）', ctxOpened && !!ctxInfo && ctxInfo.items.length > 0, JSON.stringify(ctxInfo?.items?.map((i) => i.label)));
  const ctxLabelsList = ctxInfo ? ctxInfo.items.map((i) => i.label) : [];
  check('右键菜单 = 设计稿 7 项（打开/下载/分享/剪切/复制/重命名/删除）',
    JSON.stringify(ctxLabelsList) === JSON.stringify(['打开', '下载', '分享…', '剪切', '复制', '重命名', '删除']),
    ctxLabelsList.join(','));
  check('右键菜单面板 200 × 288（设计稿 7 项：12 + 252 + 22 + 2）',
    ctxInfo?.w === 200 && Math.abs(ctxInfo.h - 288) <= 4, JSON.stringify({ w: ctxInfo?.w, h: ctxInfo?.h }));
  const ctxHints = Object.fromEntries((ctxInfo?.items || []).map((i) => [i.label, i.hint]));
  check('设计稿 5 项键位提示逐项对位（Enter / Ctrl+X / Ctrl+C / F2 / Delete；下载/分享无提示）',
    JSON.stringify(ctxHints) === JSON.stringify({ 打开: 'Enter', 下载: '', '分享…': '', 剪切: 'Ctrl+X', 复制: 'Ctrl+C', 重命名: 'F2', 删除: 'Delete' }),
    JSON.stringify(ctxHints));
  const renameOff = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.fm-menu .fm-mi')].find((x) => x.dataset.label === '重命名');
    return b ? { disabled: b.disabled, ariaDisabled: b.getAttribute('aria-disabled') } : null;
  });
  check('右键未选中项时菜单作用于该单项（重命名可用）',
    !!renameOff && renameOff.disabled === false, JSON.stringify(renameOff));
  await shot('light-context-menu');
  // 设计稿裁到 7 项后，预览/打开方式/压缩…/解压到…/复制路径/属性 归到顶栏「更多 ▾」
  await page.keyboard.press('Escape');
  await sleep(250);
  await page.evaluate(() => { [...document.querySelectorAll('.finder-item')].find((e) => e.dataset.name === 'a.txt')?.dispatchEvent(new MouseEvent('click', { bubbles: true })); });
  await sleep(250);
  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="更多"]')?.click());
  await sleep(400);
  const moreAll = await page.evaluate(() => [...document.querySelectorAll('.fm-menu .fm-mi')].map((b) => b.dataset.label));
  check('「更多 ▾」接管 预览 / 打开方式 / 压缩… / 复制路径 / 属性（能力一条不少）',
    ['预览', '打开方式', '压缩…', '复制路径', '属性'].every((k) => moreAll.includes(k)), moreAll.join(','));
  await page.evaluate(() => { [...document.querySelectorAll('.fm-menu .fm-mi')].find((b) => b.dataset.label === '打开方式')?.click(); });
  await sleep(400);
  const moreOpenWith = await page.evaluate(() => [...document.querySelectorAll('.fm-menu[data-fm-level="1"] .fm-mi')].map((b) => b.dataset.label));
  check('「更多 ▾ › 打开方式」子菜单 = 用编辑器打开 / 用预览打开',
    JSON.stringify(moreOpenWith) === JSON.stringify(['用编辑器打开', '用预览打开']), moreOpenWith.join(','));
  await shot('light-more-item-actions');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await sleep(300);
  // 面板装不下时：锁 max-height + 面板内滚动，绝不进入工具栏（ref03 的上翻盖工具栏）
  await page.setViewport({ width: 1440, height: 380, deviceScaleFactor: 1 });
  await sleep(500);
  await ctxOpen('a.txt', 372);
  const clamp = await page.evaluate(() => {
    const p = document.querySelector('.fm-menu');
    const tb = document.querySelector('.finder-toolbar');
    if (!p || !tb) return null;
    const pr = p.getBoundingClientRect();
    const cs = getComputedStyle(p);
    return {
      top: Math.round(pr.top), bottom: Math.round(pr.bottom),
      toolbarBottom: Math.round(tb.getBoundingClientRect().bottom),
      maxH: cs.maxHeight, overflowY: cs.overflowY,
      scrollH: p.scrollHeight, clientH: p.clientHeight, vh: window.innerHeight,
    };
  });
  check('光标落在底部时菜单不进入工具栏（top ≥ 工具栏底）', !!clamp && clamp.top >= clamp.toolbarBottom, JSON.stringify(clamp));
  check('放不下面板时锁 max-height 并在面板内滚动（不靠上翻遮盖）',
    !!clamp && clamp.maxH !== 'none' && clamp.overflowY === 'auto' && clamp.scrollH > clamp.clientH, JSON.stringify(clamp));
  check('夹紧后的面板不超出视口底部', !!clamp && clamp.bottom <= clamp.vh - 4, JSON.stringify(clamp));
  await shot('light-context-menu-low');
  await page.keyboard.press('Escape');
  await sleep(300);
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await sleep(500);

  // ---------- ⑭ 回收站 ----------
  section('⑭ 回收站：还原 / 彻底删除 / 清空回收站 可用且可发现（还原往返）');
  await clickSidebar('主目录');
  await sleep(900);
  await switchView('图标');
  await page.evaluate(() => document.querySelector('.finder-item[data-name="c.txt"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await sleep(300);
  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="删除"]')?.click());
  await sleep(400);
  await page.evaluate(() => document.querySelector('.dialog .btn-primary')?.click());
  await sleep(1000);
  await clickSidebar('回收站');
  await sleep(900);
  const trashBar = await page.evaluate(() => [...document.querySelectorAll('.finder-toolbar [data-cmd]')].map((b) => ({ cmd: b.dataset.cmd, disabled: b.disabled })));
  check('回收站工具栏含「还原」', trashBar.some((b) => b.cmd === '还原'), JSON.stringify(trashBar.map((b) => b.cmd)));
  check('回收站工具栏含「彻底删除」', trashBar.some((b) => b.cmd === '彻底删除'), JSON.stringify(trashBar.map((b) => b.cmd)));
  check('回收站工具栏含「清空回收站」', trashBar.some((b) => b.cmd === '清空回收站'), JSON.stringify(trashBar.map((b) => b.cmd)));
  check('回收站中可见刚删除的 c.txt', !!(await page.$('.finder-item[data-name="c.txt"]')), 'c.txt 不在回收站');
  // 选中 + 右键菜单
  await page.evaluate(() => document.querySelector('.finder-item[data-name="c.txt"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await sleep(300);
  await page.evaluate(() => {
    const it = document.querySelector('.finder-item[data-name="c.txt"]');
    const r = it.getBoundingClientRect();
    it.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: r.left + 20, clientY: r.top + 20 }));
  });
  await sleep(400);
  const trashCtx = await page.evaluate(() => [...document.querySelectorAll('.fm-menu .fm-mi')].map((b) => b.textContent.trim()));
  check('回收站右键菜单含 放回原处 / 彻底删除 / 清空回收站', ['放回原处', '彻底删除', '清空回收站'].every((k) => trashCtx.some((l) => l.includes(k))), trashCtx.join(','));
  await page.keyboard.press('Escape');
  await sleep(300);
  await shot('light-trash');
  // 还原往返
  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="还原"]')?.click());
  await sleep(1000);
  const trashAfter = await page.evaluate(() => !![...document.querySelectorAll('.finder-item')].find((e) => e.dataset.name === 'c.txt'));
  check('「还原」把 c.txt 放回（回收站中消失）', trashAfter === false, 'c.txt 仍在回收站');
  await clickSidebar('主目录');
  await sleep(900);
  const homeHasC = await page.evaluate(() => !![...document.querySelectorAll('.finder-item')].find((e) => e.dataset.name === 'c.txt'));
  check('还原后 c.txt 回到主目录', homeHasC === true, 'c.txt 不在主目录');
  await shot('light-trash-restored');

  // ---------- ⑮ 暗色 + 禁用对比度 ----------
  section('⑮ 暗色：外壳随令牌变化 + 禁用与可用对比度差 ≥2.0 档');
  await maximize();
  await sleep(300);
  const lightBg = await barMetrics();
  const lightDisabled = await page.evaluate(() => {
    const parse = (c) => (String(c).match(/[\d.]+/g) || []).map(Number);
    const blend = (fg, bg, a) => `rgb(${[0, 1, 2].map((i) => Math.round(a * fg[i] + (1 - a) * bg[i])).join(', ')})`;
    const dis = document.querySelector('.finder-toolbar .tb-btn:disabled');
    const en = [...document.querySelectorAll('.finder-toolbar .tb-btn:not(:disabled)')].find((b) => !b.classList.contains('tb-new'));
    const bg = getComputedStyle(document.querySelector('.finder-toolbar')).backgroundColor;
    const alpha = dis ? parseFloat(getComputedStyle(dis).opacity || '1') : 1;
    // R4：禁用态不再换色，而是整体 opacity .42 —— 对比度要按「合成后的有效色」算
    return {
      dis: dis ? blend(parse(getComputedStyle(dis).color), parse(bg), alpha) : '',
      en: en ? getComputedStyle(en).color : '', bg, alpha,
    };
  });
  await setTheme('dark');
  await sleep(400);
  const darkBg = await barMetrics();
  check('暗色下标题栏底色随令牌变化', darkBg.titlebar?.bg !== lightBg.titlebar?.bg, JSON.stringify({ light: lightBg.titlebar?.bg, dark: darkBg.titlebar?.bg }));
  check('暗色下工具栏 / 侧栏 / 状态栏底色随令牌变化',
    darkBg.toolbar?.bg !== lightBg.toolbar?.bg && darkBg.sidebar?.bg !== lightBg.sidebar?.bg && darkBg.statusbar?.bg !== lightBg.statusbar?.bg,
    JSON.stringify({ toolbar: [lightBg.toolbar?.bg, darkBg.toolbar?.bg], sidebar: [lightBg.sidebar?.bg, darkBg.sidebar?.bg], statusbar: [lightBg.statusbar?.bg, darkBg.statusbar?.bg] }));
  const darkDisabled = await page.evaluate(() => {
    const parse = (c) => (String(c).match(/[\d.]+/g) || []).map(Number);
    const blend = (fg, bg, a) => `rgb(${[0, 1, 2].map((i) => Math.round(a * fg[i] + (1 - a) * bg[i])).join(', ')})`;
    const dis = document.querySelector('.finder-toolbar .tb-btn:disabled');
    const en = [...document.querySelectorAll('.finder-toolbar .tb-btn:not(:disabled)')].find((b) => !b.classList.contains('tb-new'));
    const bg = getComputedStyle(document.querySelector('.finder-toolbar')).backgroundColor;
    const alpha = dis ? parseFloat(getComputedStyle(dis).opacity || '1') : 1;
    return {
      dis: dis ? blend(parse(getComputedStyle(dis).color), parse(bg), alpha) : '',
      en: en ? getComputedStyle(en).color : '', bg, alpha,
    };
  });
  const lightGap = contrast(lightDisabled.en, lightDisabled.bg) - contrast(lightDisabled.dis, lightDisabled.bg);
  const darkGap = contrast(darkDisabled.en, darkDisabled.bg) - contrast(darkDisabled.dis, darkDisabled.bg);
  check('亮色下禁用与可用对比度差 ≥2.0 档', lightGap >= 2.0, `light gap=${lightGap.toFixed(2)} (${lightDisabled.dis} vs ${lightDisabled.en})`);
  check('暗色下禁用与可用对比度差 ≥2.0 档', darkGap >= 2.0, `dark gap=${darkGap.toFixed(2)} (${darkDisabled.dis} vs ${darkDisabled.en})`);
  await shot('dark-1440');
  await setTheme('light');
  await sleep(300);

  // ---------- ⑯ 上传 ----------
  section('⑯ 上传：单按钮打开文件选择器 + 按钮自带进度');
  const bigFile = join(tmpRoot || os.tmpdir(), 'uitest-big-upload.bin');
  writeFileSync(bigFile, Buffer.alloc(16 * 1024 * 1024, 0x61));
  const cdp = await page.createCDPSession();
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 1200, downloadThroughput: -1, uploadThroughput: -1 });
  const upBtn = await page.$('.finder-toolbar [data-cmd="上传"]');
  let uploadErr = '';
  try {
    const [chooser] = await Promise.all([page.waitForFileChooser({ timeout: 10000 }), upBtn.click()]);
    await chooser.accept([bigFile]);
  } catch (e) { uploadErr = String(e?.message || e); }
  check('「上传」单按钮直接打开系统文件选择器并选到文件', !uploadErr, uploadErr);
  const upState = await page.waitForFunction(() => {
    const btn = document.querySelector('.finder-toolbar [data-cmd="上传"]');
    if (!btn || !btn.classList.contains('is-uploading')) return null;
    return { has: true, up: getComputedStyle(btn).getPropertyValue('--up').trim() };
  }, { timeout: 20000, polling: 100 }).then((h) => h.jsonValue()).catch(() => null);
  check('上传进行中「上传」按钮自带进度态（is-uploading）', !!upState?.has, JSON.stringify(upState));
  check('上传进度轨道在按钮上呈现（--up 有值）', !!upState?.up && /%/.test(upState.up), JSON.stringify(upState));
  // 进度值真的在走：另取一次 --up，必须比第一次采样大（不是静态徽标）
  const upFirst = parseFloat(upState?.up) || 0;
  const advanced = await page.waitForFunction((v) => {
    const btn = document.querySelector('.finder-toolbar [data-cmd="上传"]');
    if (!btn || !btn.classList.contains('is-uploading')) return false;
    const u = parseFloat(getComputedStyle(btn).getPropertyValue('--up'));
    return Number.isFinite(u) && u > v;
  }, { timeout: 30000, polling: 150 }, upFirst).then(() => true).catch(() => false);
  const upNow = await page.evaluate(() => getComputedStyle(document.querySelector('.finder-toolbar [data-cmd="上传"]')).getPropertyValue('--up'));
  check('进度百分比真的在走（--up 递增，不是静态）', advanced, `${upFirst}% → ${upNow}`);
  const upDone = await page.waitForFunction(
    () => !document.querySelector('.finder-toolbar [data-cmd="上传"]')?.classList.contains('is-uploading'),
    { timeout: 60000, polling: 200 },
  ).then(() => true).catch(() => false);
  check('上传完成后进度态消失', upDone);
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => {});
  await cdp.detach().catch(() => {});

  // ---------- ⑰ 长标题 / 长文件名 ----------
  section('⑰ UI-01 长标题省略不压按钮 / UI-02 长名单行');
  await clickSidebar('主目录');
  await sleep(900);
  await page.evaluate((n) => document.querySelector(`.finder-item[data-name="${n}"]`)?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })), LONG_DIR);
  await sleep(1200);
  const inLong = await page.evaluate(() => (document.querySelector('.crumbs-box')?.innerText || '').replace(/\n/g, ' '));
  check('已进入超长名目录', inLong.includes('2026_ui_audit'), inLong);
  // 先在宽窗切到列表视图（窄窗「查看」会被收进「更多」），再缩到 560
  await switchView('列表');
  await page.waitForFunction(() => document.querySelectorAll('.v-list .item').length >= 2, { timeout: 15000 }).catch(() => {});
  await sleep(300);
  await restore();
  await sleep(300);
  await resizeFinderTo(560);
  await sleep(400);
  const tg = await titleGeom();
  check('UI-01 560 宽 + 长目录名：标题单行省略（scrollWidth > clientWidth）',
    tg && tg.whiteSpace === 'nowrap' && tg.textOverflow === 'ellipsis' && tg.overflowX === 'hidden' && tg.scrollW > tg.clientW + 20,
    JSON.stringify(tg));
  check('UI-01 标题不压控制按钮（关闭键中心命中的是关闭键）', tg && tg.hitIsClose === true, JSON.stringify(tg));
  await shot('ui01-long-title-560');
  await page.waitForFunction(() => document.querySelectorAll('.v-list .item').length >= 2, { timeout: 15000 }).catch(() => {});
  await sleep(300);
  const rows560 = await listRows();
  const longRow = rows560.find((r) => r.name === LONG_FILE);
  const baseRow = rows560.find((r) => r.name === 'short.txt') || rows560.find((r) => r.name !== LONG_FILE);
  check('UI-02 560 宽：超长名行高与普通行一致（≤1px）', longRow && baseRow && Math.abs(longRow.h - baseRow.h) <= 1, JSON.stringify({ long: longRow?.h, base: baseRow?.h }));
  check('UI-02 名称单元格 nowrap + ellipsis、真的被截断', longRow && longRow.whiteSpace === 'nowrap' && longRow.textOverflow === 'ellipsis' && longRow.scrollW > longRow.clientW + 20, JSON.stringify(longRow));
  check('UI-02 超长名单行渲染（scrollHeight ≤ clientHeight + 1）', longRow && longRow.scrollH <= longRow.clientH + 1, JSON.stringify(longRow));
  check('560 宽列表无横向溢出（≤640 隐日期列生效）', await page.evaluate(() => document.querySelector('.v-list').scrollWidth - document.querySelector('.v-list').clientWidth) <= 1, String(await page.evaluate(() => document.querySelector('.v-list').scrollWidth - document.querySelector('.v-list').clientWidth)));
  await shot('ui02-long-name-560');

  // ---------- ⑱ 默认窗口几何的限幅（1024×768） ----------
  section('⑱ 默认窗口几何：1160×720，屏幕不够时自动限幅不超出可用区域');
  // 清掉持久化几何 + 关窗口重开 → 走「首开默认值」分支
  await page.evaluate(() => localStorage.removeItem('cloudnine-win-geom'));
  await page.setViewport({ width: 1024, height: 768, deviceScaleFactor: 1 });
  await sleep(500);
  await page.evaluate(() => [...document.querySelectorAll('.window .tc-close')].forEach((b) => b.click()));
  await sleep(900);
  const smallOpened = await openFinder();
  await sleep(600);
  const smallGeom = await winBox();
  check('1024×768 下文件窗口不超出视口（宽 ≤ 视口-40、高 ≤ 视口-任务栏-14）',
    smallOpened && smallGeom && smallGeom.w <= 1024 - 40 && smallGeom.h <= 768 - 48 - 14 && smallGeom.x >= 0 && smallGeom.y >= 0
    && smallGeom.x + smallGeom.w <= 1024 && smallGeom.y + smallGeom.h <= 768,
    JSON.stringify(smallGeom));
  check('1024×768 下限幅后的宽度取自设计尺寸（min(1160, 视口-40)）',
    smallGeom && Math.abs(smallGeom.w - (1024 - 40)) <= 4, JSON.stringify(smallGeom));
  await shot('default-geometry-1024');
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await sleep(400);
  await page.evaluate(() => localStorage.removeItem('cloudnine-win-geom'));

  // ---------- 控制台 ----------
  section('控制台');
  const realErrors = consoleErrors.filter((m) => !/Failed to load resource/.test(m));
  check('浏览器控制台无 JS 错误', realErrors.length === 0, JSON.stringify(realErrors.slice(0, 3)));

  await page.screenshot({ path: join(OUT_DIR, '99-final.png') });
}

// ================= 3. 收尾 =================
let exitCode = 0;
try {
  await main();
} catch (e) {
  console.error(`${RED}流程异常：${e?.stack || e}${RESET}`);
  failed.push(['流程异常', String(e?.message || e), currentShot]);
  exitCode = 1;
} finally {
  try { await browser?.close(); } catch { /* 忽略 */ }
  await cleanup();
}

console.log(`\n${BOLD}结果${RESET}  通过 ${GREEN}${passed.length}${RESET} · 失败 ${failed.length ? RED : DIM}${failed.length}${RESET}  截图目录 ${OUT_DIR}`);
if (failed.length) {
  for (const [name, detail, s] of failed) console.log(`${RED}  ✗${RESET} ${name}  ${detail}${s ? `  📎 ${s}` : ''}`);
  process.exit(exitCode || 1);
}
process.exit(exitCode);
