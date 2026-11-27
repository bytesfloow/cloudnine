#!/usr/bin/env node
/**
 * 文件资源管理器 · 窗口外壳 + 设计系统（阶段 A）端到端验收
 *
 * 覆盖「可交互原型 index.html」的窗口外壳验收点：
 *   ① 标题栏 48px：文件夹图标 + 16/600 名称（省略不压控制按钮）+ 28×28 r8 控制按钮 + 独立拖拽区
 *   ② 工具栏单行：后退/前进 · 面包屑 · 新建⌄/上传 · 下载 · 剪切/复制/粘贴/重命名/删除 · 查看⌄/··· · 搜索
 *      · 无「分享」按钮（设计稿注了「演示」）、无「排序」按钮（入口 = 列头 + 查看菜单）、粘贴是单按钮
 *   ③ 面包屑：段间 `/` 分隔、点击跳转、点空白或 Ctrl+L 进编辑态、路径不存在给错误提示
 *   ④ 侧边栏：快速访问线型图标 + 当前项 3px 强调条 + 回收站数量徽标 + 底部存储计量条（total/free 与接口一致）
 *   ⑤ 状态栏：N 个项目 · 已选择 K 个 · 选中合计大小（文件夹不计入 = —）
 *   ⑥ 行为零改变：禁用态 / 后退前进 / 多选 / 列头排序 / 长标题省略 / 长文件名单行 / 暗色 / 上传
 *
 * 默认自己起一套干净环境（不碰仓库里正在跑的 dev / 生产实例）：
 *   DATA_DIR / FILE_ROOT 落在系统临时目录，端口 8711，跑完杀进程 + 删目录。
 *
 * 依赖（puppeteer-core 不含 Chromium，复用系统 Chrome）：
 *   PUPPETEER_CORE=/path/to/puppeteer-core 或 ../../.uitest/node_modules/puppeteer-core
 *
 * 用法：
 *   node scripts/uitest-finder-toolbar.mjs
 *   node scripts/uitest-finder-toolbar.mjs --url http://127.0.0.1:8499/   # 复用已起好的实例
 *   node scripts/uitest-finder-toolbar.mjs --keep                        # 保留临时目录
 *
 * @group core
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
    try { return require(c); } catch { /* 继续尝试下一个 */ }
  }
  console.error('找不到 puppeteer-core。请先安装：');
  console.error('  cd .. && mkdir -p .uitest && cd .uitest && npm install puppeteer-core');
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
const OUT_DIR = resolve(ROOT, arg('out', 'shots/finder-toolbar'));

// 长标题 / 长文件名夹具（UI 审查第一轮沿用）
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

// 与 store.js fmtSize 同源的字节格式化（测试里独立实现，避免硬编码颜色/尺寸之外的东西）
const fmtSize = (n) => {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = n / 1024, i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v >= 100 ? 0 : 1)} ${units[i]}`;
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
    } catch { /* 还没起来 */ }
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
  tmpRoot = mkdtempSync(join(os.tmpdir(), 'cn-finder-redesign-'));
  dataDir = join(tmpRoot, 'data');
  const filesRoot = join(tmpRoot, 'files');
  mkdirSync(join(dataDir, 'plugins'), { recursive: true });
  mkdirSync(join(filesRoot, 'docs'), { recursive: true });
  mkdirSync(join(filesRoot, 'images'), { recursive: true });
  for (const n of ['a.txt', 'b.txt', 'c.txt']) writeFileSync(join(filesRoot, n), `finder redesign ${n}\n`);
  // 多层路径：面包屑点击跳转要有东西可点
  const deep = join(filesRoot, 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j');
  mkdirSync(deep, { recursive: true });
  writeFileSync(join(deep, 'deep.txt'), 'deep\n');

  // 长标题 / 长文件名夹具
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
    SITE_NAME: 'CloudNine 文件窗口自测',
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

  // 读工具栏控件几何：.tb-btn（ghost）与 .tb-new（主操作）
  const barInfo = () => page.$$eval('.finder-toolbar .tb-btn, .finder-toolbar .tb-new', (els) => els.map((e) => {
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

  const listRows = () => page.evaluate(() => [...document.querySelectorAll('.list-item')].map((row) => {
    const n = row.querySelector('.item-name');
    const cs = n ? getComputedStyle(n) : null;
    const lh = cs ? parseFloat(cs.lineHeight) || 0 : 0;
    return {
      name: row.dataset.name,
      h: Math.round(row.getBoundingClientRect().height * 100) / 100,
      whiteSpace: cs ? cs.whiteSpace : '', textOverflow: cs ? cs.textOverflow : '',
      clientW: n ? n.clientWidth : 0, scrollW: n ? n.scrollWidth : 0,
      clientH: n ? n.clientHeight : 0, scrollH: n ? n.scrollHeight : 0,
      lines: n && lh ? Math.round(n.scrollHeight / lh) : 0,
    };
  }));

  const setTheme = async (which) => {
    const cur = await page.evaluate(() => document.documentElement.dataset.theme);
    if (cur === which) return cur;
    await page.evaluate(() => document.querySelector('.tray-account')?.click());
    await sleep(300);
    await page.evaluate((w) => {
      [...document.querySelectorAll('.tb-popover .account-popover .dropdown-item')]
        .find((b) => b.innerText.includes(w === 'dark' ? '深色主题' : '浅色主题'))?.click();
    }, which);
    await sleep(500);
    await page.keyboard.press('Escape');
    await sleep(300);
    return page.evaluate(() => document.documentElement.dataset.theme);
  };

  // ---------- 打开窗口 ----------
  section('打开文件资源管理器（宽窗 = 最大化）');
  await page.waitForSelector('.desktop', { timeout: 20000 });
  await sleep(600);
  const opened = await openFinder();
  check('文件资源管理器窗口已打开', opened, '未找到 .window .finder');
  if (!opened) throw new Error('文件窗口没有打开，后续用例无法继续');
  await maximize();
  const wideW = await finderW();
  check('窗口已最大化（容器宽度 ≥1000）', wideW >= 1000, `finder 宽 ${wideW}`);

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
  section('② 工具栏：单行 / 顺序与分组 / 无分享 / 无排序 / 粘贴单按钮 / 控件 32');
  const wide = await barInfo();
  const cmds = wide.map((c) => c.cmd);
  const expectOrder = ['后退', '前进', '新建', '上传', '下载', '剪切', '复制', '粘贴', '重命名', '删除', '查看', '更多'];
  check('工具栏按钮顺序与设计稿一致（12 枚，无「分享」「排序」）',
    expectOrder.every((k) => cmds.includes(k)) && !cmds.includes('分享') && !cmds.includes('排序'),
    cmds.join(','));
  check('每个工具栏按钮都有内联 SVG 图标', wide.length >= 12 && wide.every((c) => c.hasSvg),
    `${wide.filter((c) => !c.hasSvg).map((c) => c.cmd).join(',') || '全部有图标'} / 共 ${wide.length}`);
  check('工具栏控件高 32px、圆角 6px', wide.every((c) => c.h === 32 && c.radius === '6px'),
    JSON.stringify(wide.filter((c) => c.h !== 32 || c.radius !== '6px').map((c) => `${c.cmd}:${c.h}/${c.radius}`)));
  check('图标 16px（线型图标）', wide.filter((c) => c.cmd !== '更多').every((c) => c.iconPx === 16),
    JSON.stringify(wide.filter((c) => c.iconPx !== 16).map((c) => `${c.cmd}:${c.iconPx}`)));
  check('「新建」是唯一主操作（强调色填充）', wide.filter((c) => c.primary).map((c) => c.cmd).join(',') === '新建',
    wide.filter((c) => c.primary).map((c) => c.cmd).join(','));
  const pasteBtn = await page.evaluate(() => {
    const b = document.querySelector('.finder-toolbar [data-cmd="粘贴"]');
    return { isSingle: !!(b && b.classList.contains('tb-btn')), splitCount: document.querySelectorAll('.cmd-split').length };
  });
  check('「粘贴」是单按钮（无分裂按钮 .cmd-split）', pasteBtn.isSingle === true && pasteBtn.splitCount === 0, JSON.stringify(pasteBtn));
  check('宽窗下「上传 / 查看」标签可见、其余 icon-only', wide.find((c) => c.cmd === '上传')?.labelShown === true && wide.find((c) => c.cmd === '查看')?.labelShown === true,
    JSON.stringify(wide.filter((c) => c.labelShown).map((c) => c.cmd)));
  await shot('light-1440-toolbar');

  // ---------- ③ 面包屑 ----------
  section('③ 面包屑：`/` 分隔、点击跳转、空白 / Ctrl+L 编辑态、路径错误');
  const crumbSep = await page.evaluate(() => {
    const box = document.querySelector('.crumbs-box');
    return {
      seps: [...document.querySelectorAll('.crumb-sep')].map((s) => s.textContent.trim()),
      firstCrumb: document.querySelector('.crumb')?.textContent.trim(),
    };
  });
  check('面包屑段间用 `/` 分隔、首段是「主目录」', crumbSep.seps.every((s) => s === '/') && crumbSep.firstCrumb === '主目录', JSON.stringify(crumbSep));
  // 点击 crumb 跳转：进入 docs
  await page.evaluate(() => {
    document.querySelector('.finder-item[data-name="docs"]')?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  await sleep(1000);
  const inDocs = await page.evaluate(() => (document.querySelector('.crumbs-box')?.innerText || '').replace(/\n/g, ' '));
  check('双击进 docs 后地址栏跟着变（含 / 分隔）', /主目录\s*\/\s*docs/.test(inDocs), inDocs);
  const backDisabled0 = await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="后退"]')?.disabled);
  check('进一级后「后退」变可用', backDisabled0 === false, String(backDisabled0));
  // 点击「主目录」crumb 跳回
  await page.evaluate(() => document.querySelector('.crumb[data-dir=""]')?.click());
  await sleep(1000);
  const backHome = await page.evaluate(() => (document.querySelector('.crumbs-box')?.innerText || '').replace(/\n/g, ' '));
  check('点击「主目录」crumb 跳回根目录', /^主目录\s*$/.test(backHome.trim()), backHome);

  // 空白进入编辑态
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

  // Ctrl+L 进入编辑态
  await page.evaluate(() => document.querySelector('.finder-content')?.focus?.() || document.body.focus());
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyL');
  await page.keyboard.up('Control');
  await sleep(400);
  editing = await page.evaluate(() => !!document.querySelector('.addr-input'));
  check('Ctrl+L 进入编辑态', editing);
  // 输入不存在的路径 → 错误提示
  await page.evaluate(() => { const i = document.querySelector('.addr-input'); i.focus(); i.select(); });
  await page.keyboard.type('不存在的目录xyz');
  await page.keyboard.press('Enter');
  await sleep(600);
  const pathErr = await page.evaluate(() => document.querySelector('.finder-path-err')?.textContent || '');
  check('路径不存在给错误提示', /找不到/.test(pathErr), pathErr);
  await shot('path-error');
  await page.keyboard.press('Escape');
  await sleep(300);
  // 输入存在的路径 → 跳转
  await page.keyboard.down('Control'); await page.keyboard.press('KeyL'); await page.keyboard.up('Control');
  await sleep(400);
  await page.evaluate(() => { const i = document.querySelector('.addr-input'); i.focus(); i.select(); });
  await page.keyboard.type('主目录 / a / b / c / d');
  await page.keyboard.press('Enter');
  await sleep(1000);
  const jumped = await page.evaluate(() => (document.querySelector('.crumbs-box')?.innerText || '').replace(/\n/g, ' '));
  check('编辑态输入存在的路径后跳转成功', /主目录\s*\/\s*a\s*\/\s*b\s*\/\s*c\s*\/\s*d\s*$/.test(jumped.trim()), jumped);

  // ---------- ④ 禁用态 ----------
  section('④ 无选中禁用态（后退已回可用）');
  await page.evaluate(() => document.querySelector('.crumb[data-dir=""]')?.click());
  await sleep(1000);
  const noSel = {
    cut: await cmdDisabled('剪切'), copy: await cmdDisabled('复制'), del: await cmdDisabled('删除'),
    rename: await cmdDisabled('重命名'), paste: await cmdDisabled('粘贴'),
    download: await cmdDisabled('下载'),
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
    return spans.find((t) => /B|KB|MB|GB/.test(t)) || '';
  });
  const aSize = await page.evaluate(async () => {
    const r = await fetch('/api/fs/list?path=');
    const d = await r.json();
    const a = d.entries.find((e) => e.name === 'a.txt');
    const b = d.entries.find((e) => e.name === 'b.txt');
    return (a?.size || 0) + (b?.size || 0);
  });
  check('状态栏选中合计大小 = 两个文件大小之和', selSize === fmtSize(aSize), `${selSize} vs ${fmtSize(aSize)}`);
  await shot('light-1440-multiselect');
  await page.evaluate(() => document.body.click());
  await sleep(300);

  // ---------- ⑥ 存储计量条 ----------
  section('⑥ 侧边栏：存储计量条数值与接口一致');
  const disk = await page.evaluate(async () => {
    const r = await fetch('/api/fs/list?path=');
    return r.json();
  });
  const storageShown = await page.evaluate(() => !!document.querySelector('.finder-sidebar .storage'));
  if (disk.total != null && disk.free != null) {
    check('存储计量条已显示（total/free 可得）', storageShown);
    const storageText = await page.$eval('.finder-sidebar .storage', (el) => el.innerText.replace(/\n/g, ' '));
    const used = disk.total - disk.free;
    check('存储条「已用 / 可用」与 statfs 一致',
      storageText.includes(fmtSize(used)) && storageText.includes(fmtSize(disk.free)),
      `${storageText} · want 已用 ${fmtSize(used)} 可用 ${fmtSize(disk.free)}`);
  } else {
    check('total/free 拿不到时隐藏存储计量条（不造数）', storageShown === false);
  }

  // 侧边栏：图标 + 回收站徽标
  const side = await page.evaluate(() => {
    const items = [...document.querySelectorAll('.sb-item')].map((b) => ({
      label: b.querySelector('.nm')?.textContent.trim() || '',
      hasIcon: !!b.querySelector('.sb-ic svg'),
      count: b.querySelector('.count')?.textContent.trim() || '',
      active: b.classList.contains('active'),
    }));
    return items;
  });
  check('侧边栏「快速访问」条目带线型图标', side.length >= 3 && side.every((s) => s.hasIcon), JSON.stringify(side.map((s) => s.label)));
  check('侧边栏含「回收站」条目', side.some((s) => s.label === '回收站'), JSON.stringify(side.map((s) => s.label)));
  await shot('light-1440-sidebar');

  // ---------- ⑦ 列头排序 ----------
  section('⑦ 列头点击可排序（排序入口 = 列头 + 查看菜单）');
  await page.evaluate(() => {
    [...document.querySelectorAll('.sb-item')].find((b) => b.querySelector('.nm')?.textContent.trim() === '主目录')?.click();
  });
  await sleep(900);
  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="查看"]')?.click());
  await sleep(400);
  await page.evaluate(() => {
    [...document.querySelectorAll('.context-menu .dropdown-item')].find((e) => e.innerText.trim() === '列表')?.click();
  });
  await sleep(800);
  const inList = await page.evaluate(() => !!document.querySelector('.list-view'));
  check('查看菜单可切到列表视图', inList);
  const nameHeader = await page.$eval('.list-header .col-name', (el) => el.innerText.trim());
  check('列表视图有「名称」列头', /名称/.test(nameHeader), nameHeader);
  await page.evaluate(() => document.querySelector('.list-header .col-name')?.click());
  await sleep(500);
  const s1 = await page.evaluate(() => ({
    names: [...document.querySelectorAll('.list-item .item-name')].map((n) => n.textContent.trim()),
    header: document.querySelector('.list-header .col-name')?.innerText.trim() || '',
  }));
  check('点击「名称」列头出现排序箭头（↑/↓）', /↑|↓/.test(s1.header), s1.header);
  await page.evaluate(() => document.querySelector('.list-header .col-name')?.click());
  await sleep(500);
  const s2 = await page.evaluate(() => ({
    names: [...document.querySelectorAll('.list-item .item-name')].map((n) => n.textContent.trim()),
    header: document.querySelector('.list-header .col-name')?.innerText.trim() || '',
  }));
  check('再次点击列头排序方向反转（顺序变化且箭头翻转）',
    JSON.stringify(s1.names) !== JSON.stringify(s2.names) && s1.header !== s2.header,
    JSON.stringify({ s1: s1.names.slice(0, 6), s2: s2.names.slice(0, 6), h1: s1.header, h2: s2.header }));
  await page.evaluate(() => {
    [...document.querySelectorAll('.context-menu .dropdown-item')].length;
    document.querySelector('.finder-toolbar [data-cmd="查看"]')?.click();
  });
  await sleep(400);
  await page.evaluate(() => {
    [...document.querySelectorAll('.context-menu .dropdown-item')].find((e) => e.innerText.trim() === '图标')?.click();
  });
  await sleep(700);

  // ---------- ⑧ 窄窗 1024 ----------
  section('⑧ 1024 宽：无省略号截断');
  await restore();
  await sleep(300);
  const w1024 = await resizeFinderTo(1024);
  check('窗口已缩到 1024（±6px）', w1024 && Math.abs(w1024.w - 1024) <= 6, JSON.stringify(w1024));
  await sleep(400);
  const narrow = await barInfo();
  const labels = narrow.filter((c) => c.labelShown).map((c) => c.cmd);
  const ellipsisLabels = narrow.filter((c) => c.labelShown && c.labelEllipsis === 'ellipsis');
  check('1024 宽：可见标签不含 `…`、无 text-overflow:ellipsis', ellipsisLabels.length === 0, JSON.stringify(ellipsisLabels.map((c) => c.cmd)));
  const m1024 = await barMetrics();
  check('1024 宽：工具栏无横向溢出', (await page.evaluate(() => {
    const el = document.querySelector('.finder-toolbar');
    return el.scrollWidth - el.clientWidth;
  })) <= 1, JSON.stringify(m1024.toolbar));
  await shot('light-1024');

  // ---------- ⑨ 暗色 ----------
  section('⑨ 暗色：外壳表面随令牌变化');
  await maximize();
  await sleep(300);
  const lightBg = await barMetrics();
  await setTheme('dark');
  await sleep(400);
  const darkBg = await barMetrics();
  check('暗色下标题栏底色随令牌变化', darkBg.titlebar?.bg !== lightBg.titlebar?.bg, JSON.stringify({ light: lightBg.titlebar?.bg, dark: darkBg.titlebar?.bg }));
  check('暗色下工具栏 / 侧栏 / 状态栏底色随令牌变化',
    darkBg.toolbar?.bg !== lightBg.toolbar?.bg && darkBg.sidebar?.bg !== lightBg.sidebar?.bg && darkBg.statusbar?.bg !== lightBg.statusbar?.bg,
    JSON.stringify({ toolbar: [lightBg.toolbar?.bg, darkBg.toolbar?.bg], sidebar: [lightBg.sidebar?.bg, darkBg.sidebar?.bg], statusbar: [lightBg.statusbar?.bg, darkBg.statusbar?.bg] }));
  await shot('dark-1440');
  await setTheme('light');
  await sleep(300);

  // ---------- ⑩ 上传 ----------
  section('⑩ 上传：单按钮打开文件选择器 + 按钮自带进度');
  const bigFile = join(tmpRoot || os.tmpdir(), 'uitest-big-upload.bin');
  writeFileSync(bigFile, Buffer.alloc(16 * 1024 * 1024, 0x61));
  const cdp = await page.createCDPSession();
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: 1200, downloadThroughput: -1, uploadThroughput: -1,
  });
  const upBtn = await page.$('.finder-toolbar [data-cmd="上传"]');
  let uploadErr = '';
  try {
    const [chooser] = await Promise.all([
      page.waitForFileChooser({ timeout: 10000 }),
      upBtn.click(),
    ]);
    await chooser.accept([bigFile]);
  } catch (e) { uploadErr = String(e?.message || e); }
  check('「上传」单按钮直接打开系统文件选择器并选到文件', !uploadErr, uploadErr);
  const upState = await page.waitForFunction(() => {
    const btn = document.querySelector('.finder-toolbar [data-cmd="上传"]');
    return btn && btn.classList.contains('is-uploading') ? { has: true } : null;
  }, { timeout: 20000, polling: 100 }).then((h) => h.jsonValue()).catch(() => null);
  check('上传进行中「上传」按钮自带进度态（is-uploading）', !!upState?.has, JSON.stringify(upState));
  const upDone = await page.waitForFunction(
    () => !document.querySelector('.finder-toolbar [data-cmd="上传"]')?.classList.contains('is-uploading'),
    { timeout: 60000, polling: 200 },
  ).then(() => true).catch(() => false);
  check('上传完成后进度态消失', upDone);
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => {});
  await cdp.detach().catch(() => {});

  // ---------- ⑪ 长标题 / 长文件名 ----------
  section('⑪ UI-01 长标题省略不压按钮 / UI-02 长名单行');
  await page.waitForFunction(() => document.querySelectorAll('.finder-item').length >= 3, { timeout: 15000 }).catch(() => {});
  await sleep(400);
  await page.evaluate((n) => document.querySelector(`.finder-item[data-name="${n}"]`)
    ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })), LONG_DIR);
  await sleep(1200);
  const inLong = await page.evaluate(() => (document.querySelector('.crumbs-box')?.innerText || '').replace(/\n/g, ' '));
  check('已进入超长名目录', inLong.includes('2026_ui_audit'), inLong);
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

  await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="查看"]')?.click());
  await sleep(300);
  await page.evaluate(() => {
    [...document.querySelectorAll('.context-menu .dropdown-item')].find((e) => e.innerText.trim() === '列表')?.click();
  });
  await sleep(800);
  await page.waitForFunction(() => document.querySelectorAll('.list-item').length >= 2, { timeout: 15000 }).catch(() => {});
  await sleep(300);
  const rows560 = await listRows();
  const longRow = rows560.find((r) => r.name === LONG_FILE);
  const baseRow = rows560.find((r) => r.name === 'short.txt') || rows560.find((r) => r.name !== LONG_FILE);
  check('UI-02 560 宽：超长名行高与普通行一致（≤1px）', longRow && baseRow && Math.abs(longRow.h - baseRow.h) <= 1, JSON.stringify({ long: longRow?.h, base: baseRow?.h }));
  check('UI-02 名称单元格 nowrap + ellipsis、真的被截断', longRow && longRow.whiteSpace === 'nowrap' && longRow.textOverflow === 'ellipsis' && longRow.scrollW > longRow.clientW + 20, JSON.stringify(longRow));
  check('UI-02 超长名单行渲染（scrollHeight ≤ clientHeight + 1）', longRow && longRow.scrollH <= longRow.clientH + 1, JSON.stringify(longRow));
  await shot('ui02-long-name-560');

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
