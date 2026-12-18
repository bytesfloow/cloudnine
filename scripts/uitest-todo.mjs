#!/usr/bin/env node
/**
 * CloudNine 插件系统 · 「待办事项」示例插件端到端验收（第三期）
 *
 * 覆盖：
 *   桌面虚拟图标 → 双击开窗（标题 / iframe sandbox）→ 新增 3 条 → 勾选完成（剩余计数 / 已完成筛选）
 *   → 改文字（双击进入编辑 + Esc 取消）→ 刷新页面后数据还在（核对 <PLUGIN_DATA_DIR>/todo.json 落盘）
 *   → 重启服务进程后数据还在（真持久化，不是内存）→ 删除 / 清除已完成
 *   → 亮色 / 暗色主题各一张（插件界面必须跟随宿主）→ 窄宽度不错位
 *
 * 默认自己起一套干净环境（不碰仓库里正在跑的 dev / 生产实例）：
 *   DATA_DIR / PLUGINS_DIR / PLUGIN_DATA_DIR / FILE_ROOT 全部落在系统临时目录，
 *   examples/plugins/todo 复制进去当已安装插件，端口 8699，跑完杀进程 + 删目录。
 *
 * 依赖（puppeteer-core 不含 Chromium，复用系统 Chrome）：
 *   PUPPETEER_CORE=/path/to/puppeteer-core 或 ../../.uitest/node_modules/puppeteer-core
 *
 * 用法：
 *   node scripts/uitest-todo.mjs
 *   node scripts/uitest-todo.mjs --chrome "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"
 *   node scripts/uitest-todo.mjs --url http://127.0.0.1:8499/ --user u --password p   # 复用已起好的实例（不测重启）
 *   node scripts/uitest-todo.mjs --keep                # 保留临时目录（排障用）
 */

import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, cpSync, writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';

const require = createRequire(import.meta.url);
const __dirname = fileURLToPath(new URL('.', import.meta.url));
const ROOT = resolve(__dirname, '..');

// ---------- 解析 puppeteer-core ----------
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

// ---------- 参数 ----------
const argv = process.argv.slice(2);
const arg = (name, def = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def;
};
const flag = (name) => argv.includes(`--${name}`);

const PORT = Number(arg('port', 8699));
const URL_BASE = (arg('url', `http://127.0.0.1:${PORT}/`) || '').replace(/\/$/, '');
const OWN_SERVER = !arg('url', null);
const USERNAME = arg('user', 'uitest');
const PASSWORD = arg('password', 'Uitest12345');
const CHROME = arg('chrome', '/usr/bin/google-chrome');
const KEEP = flag('keep');
const OUT_DIR = resolve(ROOT, arg('out', 'shots/todo'));
// 富文本贴图用例用的小图片（1×1 PNG，测试期间写到 testroot/，跑完删掉）
const TEST_IMG = join(ROOT, 'testroot', 'todo-uitest-shot.png');
const TEST_IMG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
try { mkdirSync(join(ROOT, 'testroot'), { recursive: true }); writeFileSync(TEST_IMG, Buffer.from(TEST_IMG_B64, 'base64')); } catch { /* 忽略 */ }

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

// ================= 1. 干净环境 =================
let child = null;
let tmpRoot = null;
let serverEnv = null;
let dataDir = null;

async function waitServer(base, ms = 30000) {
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
  const log = [];
  child = spawn(process.execPath, [join(ROOT, 'server', 'src', 'index.js')], {
    cwd: join(ROOT, 'server'),
    env: serverEnv,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => log.push(String(d)));
  child.stderr.on('data', (d) => log.push(String(d)));
  child.on('exit', (code) => {
    if (code && code !== 0) console.error(`${RED}服务进程退出（${code}）${RESET}\n${log.join('')}`);
  });
  if (!await waitServer(URL_BASE)) {
    console.error(`${RED}服务 30 秒内没有起来${RESET}\n${log.join('').slice(-4000)}`);
    await cleanup();
    process.exit(2);
  }
  return log;
}

async function stopServer() {
  const c = child;
  child = null;
  if (!c || c.exitCode !== null) return;
  await new Promise((res) => {
    const done = () => res();
    c.once('exit', done);
    try { c.kill('SIGTERM'); } catch { /* 已退出 */ }
    setTimeout(() => {
      try { c.kill('SIGKILL'); } catch { /* 已退出 */ }
      res();
    }, 6000);
  });
  // 端口要真正释放，否则下一次 spawn 会 EADDRINUSE
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    try {
      await fetch(`${URL_BASE}/api/state`, { signal: AbortSignal.timeout(400) });
      await sleep(200);
    } catch {
      return; // 连不上了 = 端口已释放
    }
  }
}

async function prepareEnv() {
  if (!existsSync(resolve(ROOT, 'client', 'dist', 'index.html'))) {
    console.error('client/dist 不存在，请先运行 npm run build');
    process.exit(2);
  }
  tmpRoot = mkdtempSync(join(os.tmpdir(), 'cn-todo-uitest-'));
  dataDir = join(tmpRoot, 'data');
  const filesRoot = join(tmpRoot, 'files');
  mkdirSync(join(dataDir, 'plugins'), { recursive: true });
  mkdirSync(join(filesRoot, 'docs'), { recursive: true });
  writeFileSync(join(filesRoot, 'readme.txt'), 'cloudnine todo uitest\n');

  // 「安装」示例插件：与 zip 安装后的磁盘布局一致（<PLUGINS_DIR>/<id>/plugin.json）
  const src = join(ROOT, 'examples', 'plugins', 'todo');
  if (!existsSync(join(src, 'plugin.json'))) {
    console.error(`找不到示例插件：${src}`);
    process.exit(2);
  }
  cpSync(src, join(dataDir, 'plugins', 'todo'), { recursive: true });

  serverEnv = {
    ...process.env,
    PORT: String(PORT),
    HOST: '127.0.0.1',
    DATA_DIR: dataDir,
    PLUGINS_DIR: join(dataDir, 'plugins'),
    PLUGIN_DATA_DIR: join(dataDir, 'plugin-data'),
    FILE_ROOT: filesRoot,
    SITE_NAME: 'CloudNine 待办自测',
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
  try { rmSync(TEST_IMG, { force: true }); } catch { /* 忽略 */ }
  if (tmpRoot && !KEEP) {
    try { rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* Windows 上偶发占用：留着不影响 */ }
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

const todoFile = () => join(dataDir, 'plugin-data', 'todo.json');
const readTodoFile = () => {
  const f = todoFile();
  if (!existsSync(f)) return null;
  try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return 'invalid-json'; }
};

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
  const badResponses = [];
  page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));
  page.on('response', (r) => { if (r.status() >= 400) badResponses.push(`${r.status()} ${r.url()}`); });

  let shotIdx = 0;
  const shot = async (label) => {
    const name = `${String(++shotIdx).padStart(2, '0')}-${label}.png`;
    await page.screenshot({ path: join(OUT_DIR, name), fullPage: false });
    currentShot = name;
    console.log(`${DIM}    📸 ${name}${RESET}`);
    return name;
  };

  const dblclickAt = async (x, y) => {
    await page.mouse.move(x, y);
    await page.mouse.down({ clickCount: 1 }); await page.mouse.up({ clickCount: 1 });
    await page.mouse.down({ clickCount: 2 }); await page.mouse.up({ clickCount: 2 });
  };
  const appIconCenter = () => page.evaluate(() => {
    const r = document.querySelector('.desktop-appicon[data-app="plugin:todo"]').getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  });
  const closeAllWindows = async () => {
    await page.evaluate(() => document.querySelectorAll('.window .tc-close').forEach((b) => b.click()));
    await page.waitForFunction(() => document.querySelectorAll('.window').length === 0, { timeout: 8000 }).catch(() => {});
    await sleep(250);
  };
  const frameHref = (f) => f.evaluate(() => document.querySelector('base')?.href || location.href).catch(() => '');
  const todoFrame = async () => {
    for (let i = 0; i < 80; i++) {
      for (const f of page.frames().filter((x) => x !== page.mainFrame())) {
        const href = await frameHref(f);
        if (href && href.includes('/todo/')) return f;
      }
      await sleep(200);
    }
    return null;
  };
  // 等插件把数据渲染出来（宿主 cn:init → storage.get → 首次渲染）
  const waitReady = async (f, ms = 15000) => {
    const ok = await f.waitForFunction(
      () => document.getElementById('new-input') && !document.getElementById('new-input').disabled,
      { timeout: ms, polling: 100 },
    ).then(() => true).catch(() => false);
    return ok;
  };
  const readTodo = (f) => f.evaluate(() => {
    const all = [...document.querySelectorAll('#list .todo-item')];
    const visible = all.filter((li) => !li.hidden);
    const txt = (li) => (li.querySelector('.todo-text')?.textContent || '').trim();
    return {
      total: Number(document.getElementById('cnt-all').textContent),
      active: Number(document.getElementById('cnt-active').textContent),
      done: Number(document.getElementById('cnt-done').textContent),
      visibleCount: visible.length,
      visibleTexts: visible.map(txt),
      visibleDone: visible.map((li) => li.dataset.done === '1'),
      allTexts: all.map(txt),
      remaining: document.getElementById('remaining').textContent.trim(),
      status: document.getElementById('status').textContent.trim(),
      emptyHidden: document.getElementById('empty').hidden,
      emptyTitle: document.getElementById('empty-title').textContent.trim(),
      clearDisabled: document.getElementById('clear-done').disabled,
      pressed: [...document.querySelectorAll('[data-filter]')]
        .filter((b) => b.getAttribute('aria-pressed') === 'true').map((b) => b.dataset.filter),
    };
  });
  const waitTodo = async (f, fn, ms = 8000) => f.waitForFunction(fn, { timeout: ms, polling: 100 }).then(() => true).catch(() => false);
  const waitSaved = (f) => f.waitForFunction(
    () => /已保存/.test(document.getElementById('status').textContent), { timeout: 8000, polling: 100 },
  ).then(() => true).catch(() => false);
  const setFilter = (f, which) => f.evaluate((w) => {
    const k = w === 'active' ? 'open' : w;
    document.querySelector(`[data-filter="${k}"]`).click();
  }, which);
  // 这个 puppeteer-core 版本的 Frame 没有 click/press：一律用 $eval 点 + 先 focus 再走 page.keyboard
  const clickIn = (f, sel) => f.$eval(sel, (el) => el.click());
  const typeIn = async (f, sel, text) => {
    await f.$eval(sel, (el) => { el.focus(); });
    await page.keyboard.type(text);
  };
  const itemAction = (f, text, act) => f.evaluate((t, a) => {
    const li = [...document.querySelectorAll('#list .todo-item')]
      .find((x) => (x.querySelector('.todo-text')?.textContent || '').trim() === t);
    if (!li) return false;
    const el = a === 'check' ? li.querySelector('.todo-check') : li.querySelector(`[data-act="${a}"]`);
    if (!el) return false;
    el.click();
    return true;
  }, text, act);
  const selectRow = (f, text) => f.evaluate((t) => {
    const li = [...document.querySelectorAll('#list .todo-item')]
      .find((x) => (x.querySelector('.todo-text')?.textContent || '').trim() === t);
    if (!li) return false;
    li.click();
    return true;
  }, text);
  const textCenter = async (f, text) => {
    const r = await f.evaluate((t) => {
      const li = [...document.querySelectorAll('#list .todo-item')]
        .find((x) => (x.querySelector('.todo-text')?.textContent || '').trim() === t);
      if (!li) return null;
      const b = li.querySelector('.todo-text').getBoundingClientRect();
      return { x: b.x, y: b.y, w: b.width, h: b.height };
    }, text);
    if (!r) return null;
    const off = await page.evaluate(() => {
      const b = document.querySelector('.window .plugin-frame').getBoundingClientRect();
      return { x: b.x, y: b.y };
    });
    return { x: off.x + r.x + Math.min(r.w / 2, 30), y: off.y + r.y + r.h / 2 };
  };
  const openTodo = async () => {
    const box = await appIconCenter();
    await dblclickAt(box.x, box.y);
    const ok = await page.waitForSelector('.window .plugin-window iframe.plugin-frame', { timeout: 15000 })
      .then(() => true).catch(() => false);
    if (!ok) return null;
    return todoFrame();
  };

  console.log(`${BOLD}CloudNine 待办事项插件自测${RESET}  目标: ${URL_BASE}  截图: ${OUT_DIR}`);

  // ---------- 1. 桌面虚拟图标 ----------
  section('桌面虚拟应用图标');
  await page.goto(URL_BASE, { waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('.desktop-icons', { timeout: 20000 });
  const iconOk = await page.waitForSelector('.desktop-appicon[data-app="plugin:todo"]', { timeout: 15000 })
    .then(() => true).catch(() => false);
  check('登录后桌面出现「待办事项」虚拟图标', iconOk);
  const iconMeta = await page.evaluate(() => {
    const el = document.querySelector('.desktop-appicon[data-app="plugin:todo"]');
    return {
      label: el?.querySelector('.di-label')?.textContent.trim() || '',
      img: el?.querySelector('img')?.getAttribute('src') || '',
      title: el?.getAttribute('title') || '',
    };
  });
  check('图标标签 / 提示都是插件名「待办事项」',
    iconMeta.label === '待办事项' && iconMeta.title === '待办事项', JSON.stringify(iconMeta));
  check('图标来自服务端拼好的 /pa iconUrl（不是内置通用图标）',
    /^\/pa\/[0-9a-f]{32}\/todo\/icon\.svg$/.test(iconMeta.img), iconMeta.img);
  await shot('桌面-待办图标');

  // ---------- 2. 双击开窗 + 沙箱 iframe ----------
  section('双击开窗 / iframe 沙箱属性');
  let frame = await openTodo();
  check('双击图标打开插件窗口（窗口里是 iframe）', !!frame);
  const attrs = await page.evaluate(() => {
    const f = document.querySelector('.window .plugin-window iframe.plugin-frame');
    if (!f) return null;
    return {
      sandbox: f.getAttribute('sandbox'),
      title: f.getAttribute('title'),
      src: f.getAttribute('src'),
      winTitle: document.querySelector('.window .window-title')?.innerText.trim() || '',
      winW: Math.round(document.querySelector('.window').getBoundingClientRect().width),
      winH: Math.round(document.querySelector('.window').getBoundingClientRect().height),
    };
  });
  check('窗口标题 = 「待办事项」', attrs?.winTitle === '待办事项', attrs?.winTitle);
  check('iframe title = 插件名', attrs?.title === '待办事项', attrs?.title);

  // 重设计版：安装副本版本 1.5.0 + 暖纸令牌 + 设计稿主按钮 42/r10/13.5
  const r3dEntry = await page.evaluate(async () => {
    const f = document.querySelector('.window iframe.plugin-frame');
    if (!f) return null;
    const res = await fetch(f.getAttribute('src'), { cache: 'no-store' });
    return { status: res.status, version: res.headers.get('X-Plugin-Version') };
  });
  check('插件入口带 X-Plugin-Version=1.5.0（安装副本随启动同步刷新）',
    !!r3dEntry && r3dEntry.status === 200 && r3dEntry.version === '1.5.0', JSON.stringify(r3dEntry));
  if (frame) { await waitReady(frame); await sleep(200); }
  const r3dSkin = frame ? await frame.evaluate(() => {
    const btn = document.getElementById('add-btn');
    const bcs = btn ? getComputedStyle(btn) : null;
    const bb = btn ? btn.getBoundingClientRect() : null;
    const ghost = document.getElementById('clear-done');
    const gcs = ghost ? getComputedStyle(ghost) : null;
    return {
      bg: getComputedStyle(document.body).backgroundColor,
      btnH: bb ? Math.round(bb.height) : 0,
      btnR: bcs?.borderRadius || '',
      btnFs: bcs?.fontSize || '',
      btnColor: bcs?.color || '',
      ghostH: ghost ? Math.round(ghost.getBoundingClientRect().height) : 0,
      ghostR: gcs?.borderRadius || '',
    };
  }) : null;
  check('插件内部读宿主暖纸令牌且主按钮为 42 / r10 / 13.5、次按钮 32 / r9',
    !!r3dSkin && /244, 241, 236|35, 33, 29/.test(r3dSkin.bg)
    && r3dSkin.btnH === 42 && r3dSkin.btnR === '10px' && r3dSkin.btnFs === '13.5px'
    && r3dSkin.btnColor === 'rgb(255, 255, 255)' && r3dSkin.ghostH === 32 && r3dSkin.ghostR === '9px',
    JSON.stringify(r3dSkin));
  check('iframe sandbox 恰为 "allow-scripts allow-forms"', attrs?.sandbox === 'allow-scripts allow-forms', attrs?.sandbox);
  check('iframe src 直接是服务端 entryUrl（/pa/<token>/todo/index.html，不再经 blob:）', /^\/pa\/[0-9a-f]{32}\/todo\/index\.html$/.test(attrs?.src || ''), attrs?.src);
  const todoBase = frame ? await frameHref(frame) : '';
  check('插件页地址 = 服务端 entryUrl（/pa/<token>/todo/index.html）', /\/pa\/[0-9a-f]{32}\/todo\/index\.html$/.test(todoBase), todoBase);
  check('窗口初始尺寸取 manifest 的 980×660（视口够大时不收敛）',
    Math.abs((attrs?.winW || 0) - 980) <= 1 && Math.abs((attrs?.winH || 0) - 660) <= 1,
    `${attrs?.winW}×${attrs?.winH}`);
  check('插件已就绪（输入框可用，说明 cn:init + storage.get 都通了）', await waitReady(frame));
  await sleep(350);
  const initial = await readTodo(frame);
  check('空列表：空状态可见、计数全 0、清除已完成禁用',
    !initial.emptyHidden && initial.total === 0 && initial.remaining.includes('剩余 0 项未完成')
    && initial.clearDisabled && initial.emptyTitle.length > 0,
    JSON.stringify(initial));
  await shot('插件窗口-空状态');

  // ---------- 3. 新增 3 条 ----------
  section('新增 3 条（回车 2 条 + 按钮 1 条）');
  const addViaEnter = async (text) => {
    await typeIn(frame, '#new-input', text);
    await page.keyboard.press('Enter');
    await sleep(150);
  };
  await addViaEnter('买牛奶');
  await addViaEnter('写周报');
  // 第 3 条走「添加」按钮
  await typeIn(frame, '#new-input', '倒垃圾');
  await clickIn(frame, '#add-btn');
  const added = await waitTodo(frame, () => document.getElementById('cnt-all').textContent === '3')
    .then(() => readTodo(frame));
  check('列表 3 条（顺序为最新在前）', added.visibleCount === 3 && added.total === 3, JSON.stringify(added.visibleTexts));
  check('三条文本与输入一致',
    JSON.stringify(added.visibleTexts) === JSON.stringify(['倒垃圾', '写周报', '买牛奶']), JSON.stringify(added.visibleTexts));
  check('剩余计数 = 剩余 3 项未完成', added.remaining === '剩余 3 项未完成', added.remaining);
  check('底部计数：全部 3 / 未完成 3 / 已完成 0',
    added.total === 3 && added.active === 3 && added.done === 0, JSON.stringify(added));
  check('新增后空状态消失', added.emptyHidden);
  check('改动已落盘（输入框变空、状态「已保存」）',
    await waitSaved(frame) && (await frame.$eval('#new-input', (el) => el.value)) === '',
    added.status);
  await shot('插件窗口-新增3条');

  // ---------- 3.2 打开即聚焦输入框 + 输入草稿时右侧显示草稿详情 ----------
  section('聚焦输入框 / 输入中的待办草稿详情');
  const focusInfo = await frame.evaluate(() => ({
    activeId: document.activeElement ? document.activeElement.id : '',
  }));
  check('窗口打开后焦点落在添加待办的输入框', focusInfo.activeId === 'new-input', JSON.stringify(focusInfo));
  await typeIn(frame, '#new-input', '正在输入的临时草稿');
  await sleep(120);
  const draftInfo = await frame.evaluate(() => ({
    draft: document.getElementById('detail').classList.contains('is-draft'),
    title: document.getElementById('d-title').value,
    pill: document.getElementById('status-pill').textContent,
    actionsHidden: getComputedStyle(document.querySelector('.detail-actions')).display === 'none',
    activeRows: document.querySelectorAll('#list .todo-item.is-active').length,
    detailHidden: document.getElementById('detail-body').hidden,
  }));
  check('输入时右侧详情面板显示正在输入的待办草稿（标题实时同步、标记草稿、不选中已有待办）',
    draftInfo.draft && draftInfo.title === '正在输入的临时草稿' && draftInfo.pill === '草稿'
    && draftInfo.actionsHidden && draftInfo.activeRows === 0 && !draftInfo.detailHidden,
    JSON.stringify(draftInfo));
  await shot('输入草稿-右侧显示草稿详情');
  await page.keyboard.press('Escape');
  await sleep(120);
  const restoredInfo = await frame.evaluate(() => ({
    draft: document.getElementById('detail').classList.contains('is-draft'),
    title: document.getElementById('d-title').value,
    input: document.getElementById('new-input').value,
    activeRows: document.querySelectorAll('#list .todo-item.is-active').length,
  }));
  check('Esc 清空输入后退出草稿，详情回到原来的选中项',
    !restoredInfo.draft && restoredInfo.input === '' && restoredInfo.title === '倒垃圾'
    && restoredInfo.activeRows === 1,
    JSON.stringify(restoredInfo));

  // ---------- 3.5 拖拽排序 ----------
  section('拖拽排序（整行内容区可拖 / 浮层卡片 / 实时预览 / 持久化）');
  const rowOrder = (fx) => fx.evaluate(() => [...document.querySelectorAll('#list .todo-item')]
    .filter((li) => !li.hidden)
    .map((li) => (li.querySelector('.todo-text')?.textContent || '').trim()));
  const sortableReady = await frame.evaluate(() => ({
    count: [...document.querySelectorAll('#list .todo-item')].filter((li) => !li.hidden).length,
    allHaveHandle: [...document.querySelectorAll('#list .todo-item')].filter((li) => !li.hidden)
      .every((li) => !!li.querySelector('.drag-handle svg')),
  }));
  check('每行保留拖拽握把（6 点手柄）',
    sortableReady.count === 3 && sortableReady.allHaveHandle, JSON.stringify(sortableReady));
  check('初始顺序：倒垃圾 / 写周报 / 买牛奶',
    JSON.stringify(await rowOrder(frame)) === JSON.stringify(['倒垃圾', '写周报', '买牛奶']),
    JSON.stringify(await rowOrder(frame)));

  const iframeOrigin = () => page.evaluate(() => {
    const b = document.querySelector('.window .plugin-frame').getBoundingClientRect();
    return { x: b.x, y: b.y };
  });
  const rowGeom = async (txt) => {
    const r = await frame.evaluate((t) => {
      const li = [...document.querySelectorAll('#list .todo-item')]
        .find((x) => !x.hidden && (x.querySelector('.todo-text')?.textContent || '').trim() === t);
      if (!li) return null;
      const b = li.getBoundingClientRect();
      const hb = li.querySelector('.drag-handle').getBoundingClientRect();
      const tb = li.querySelector('.todo-text').getBoundingClientRect();
      return {
        handleX: hb.left + hb.width / 2, handleY: hb.top + hb.height / 2,
        textX: tb.left + Math.min(tb.width / 2, 60), textY: tb.top + tb.height / 2,
        x: b.left + b.width / 2, top: b.top, bottom: b.bottom, h: b.height,
      };
    }, txt);
    if (!r) return null;
    const off = await iframeOrigin();
    return {
      fromHandle: { x: off.x + r.handleX, y: off.y + r.handleY },
      fromText: { x: off.x + r.textX, y: off.y + r.textY },
      x: off.x + r.x, top: off.y + r.top, bottom: off.y + r.bottom, h: r.h,
    };
  };
  const dragSnapshot = () => frame.evaluate(() => {
    const vis = [...document.querySelectorAll('#list .todo-item')].filter((li) => !li.hidden);
    return {
      order: vis.map((li) => (li.querySelector('.todo-text')?.textContent || '').trim()),
      dragging: vis.some((li) => li.classList.contains('is-drag-source')),
      ghost: !!document.querySelector('.drag-ghost'),
      leftover: !!document.querySelector('.is-drag-source, .drag-ghost'),
    };
  });

  const from1 = await rowGeom('倒垃圾');
  const last1 = await rowGeom('买牛奶');
  check('找到行内文字区域与目标行坐标（整行内容区可拖）', !!from1 && !!last1 && !!from1.fromText);
  await page.mouse.move(from1.fromText.x, from1.fromText.y);
  await page.mouse.down();
  await page.mouse.move(from1.fromText.x, from1.fromText.y + 10, { steps: 4 });
  await page.mouse.move(from1.fromText.x, last1.bottom - 6, { steps: 18 });
  await sleep(300);
  const midDrag = await dragSnapshot();
  check('拖动过程中列表项实时让位（已预览为新顺序 写周报 / 买牛奶 / 倒垃圾）',
    JSON.stringify(midDrag.order) === JSON.stringify(['写周报', '买牛奶', '倒垃圾']), JSON.stringify(midDrag));
  check('拖动过程中原位为占位、指针下有浮层卡片', midDrag.dragging && midDrag.ghost, JSON.stringify(midDrag));
  await shot('列表-拖拽排序中（实时预览）');
  await page.mouse.up();
  await sleep(360);
  const afterDrag = await dragSnapshot();
  check('松手后顺序保持 写周报 / 买牛奶 / 倒垃圾，拖拽状态已清理',
    JSON.stringify(afterDrag.order) === JSON.stringify(['写周报', '买牛奶', '倒垃圾']) && !afterDrag.leftover,
    JSON.stringify(afterDrag));
  check('排序后落盘为「已保存 HH:MM」', await waitSaved(frame),
    await frame.$eval('#status', (el) => el.textContent));
  const dragDisk = readTodoFile();
  check('新顺序已落盘（todo.json 的 items 顺序同步更新）',
    JSON.stringify((dragDisk?.items || []).map((it) => it.text)) === JSON.stringify(['写周报', '买牛奶', '倒垃圾']),
    JSON.stringify((dragDisk?.items || []).map((it) => it.text)));

  // 再从行内文字区把末尾项拖回顶部，恢复后续用例依赖的初始顺序
  const from2 = await rowGeom('倒垃圾');
  const first2 = await rowGeom('写周报');
  await page.mouse.move(from2.fromText.x, from2.fromText.y);
  await page.mouse.down();
  await page.mouse.move(from2.fromText.x, from2.fromText.y - 10, { steps: 4 });
  await page.mouse.move(from2.fromText.x, first2.top + first2.h * 0.22, { steps: 18 });
  await sleep(300);
  const midDrag2 = await dragSnapshot();
  check('往回拖时同样实时预览（顺序已预览回 倒垃圾 / 写周报 / 买牛奶）',
    JSON.stringify(midDrag2.order) === JSON.stringify(['倒垃圾', '写周报', '买牛奶']), JSON.stringify(midDrag2));
  await page.mouse.up();
  await sleep(360);
  const restoredOrder = await rowOrder(frame);
  check('再拖回顶部恢复 倒垃圾 / 写周报 / 买牛奶（后续用例顺序不变）',
    JSON.stringify(restoredOrder) === JSON.stringify(['倒垃圾', '写周报', '买牛奶']), JSON.stringify(restoredOrder));
  await waitSaved(frame);

  // ---------- 4. 勾选 1 条 ----------
  section('勾选完成 / 剩余计数 / 已完成筛选');
  check('勾选「买牛奶」', await itemAction(frame, '买牛奶', 'check'));
  const done1 = await waitTodo(frame, () => document.getElementById('cnt-done').textContent === '1')
    .then(() => readTodo(frame));
  check('该条变为已完成（data-done=1）',
    done1.visibleTexts.indexOf('买牛奶') === done1.visibleDone.indexOf(true), JSON.stringify(done1));
  check('剩余计数 = 剩余 2 项未完成', done1.remaining === '剩余 2 项未完成', done1.remaining);
  check('底部计数跟着变：未完成 2 / 已完成 1',
    done1.active === 2 && done1.done === 1, JSON.stringify(done1));
  await setFilter(frame, 'done');
  const filtered = await waitTodo(frame, () => document.getElementById('cnt-done').textContent === '1')
    .then(() => readTodo(frame));
  check('筛选「已完成」只剩 1 条（就是买牛奶）',
    filtered.visibleCount === 1 && filtered.visibleTexts[0] === '买牛奶', JSON.stringify(filtered.visibleTexts));
  check('筛选按钮的 aria-pressed 正确（只有「已完成」按下）',
    JSON.stringify(filtered.pressed) === JSON.stringify(['done']), JSON.stringify(filtered.pressed));
  await shot('插件窗口-已完成筛选');
  await setFilter(frame, 'active');
  const activeOnly = await readTodo(frame);
  check('筛选「未完成」剩 2 条', activeOnly.visibleCount === 2, JSON.stringify(activeOnly.visibleTexts));
  await setFilter(frame, 'all');
  check('切回「全部」是 3 条', (await readTodo(frame)).visibleCount === 3);

  // ---------- 5. 改文字 ----------
  section('改文字（双击进入编辑 / Enter 提交 / Esc 取消）');
  const target = await textCenter(frame, '写周报');
  check('找到「写周报」这一行', !!target);
  if (target) await dblclickAt(target.x, target.y);
  const editOk = await frame.waitForSelector('.todo-edit-input', { timeout: 5000 }).then(() => true).catch(() => false);
  check('双击文字进入编辑态（出现内联输入框且已全选）',
    editOk && await frame.$eval('.todo-edit-input', (el) => el.value === el.value && el.selectionEnd - el.selectionStart === el.value.length));
  await page.keyboard.type('写周报（v2）');
  await page.keyboard.press('Enter');
  const edited = await waitTodo(frame, () => [...document.querySelectorAll('#list .todo-item .todo-text')]
    .some((el) => el.textContent.trim() === '写周报（v2）')).then(() => readTodo(frame));
  check('内容确实改成「写周报（v2）」且原文字消失',
    edited.allTexts.includes('写周报（v2）') && !edited.allTexts.includes('写周报'), JSON.stringify(edited.allTexts));
  check('编辑后仍是 3 条、计数不变', edited.total === 3 && edited.done === 1, JSON.stringify(edited));

  // Esc 取消：改成别的再回退（用真实双击进入编辑，验证键盘输入真的落在输入框里）
  const cancelTarget = await textCenter(frame, '买牛奶');
  check('找到「买牛奶」这一行（准备测 Esc 取消）', !!cancelTarget);
  if (cancelTarget) await dblclickAt(cancelTarget.x, cancelTarget.y);
  await frame.waitForSelector('.todo-edit-input', { timeout: 5000 }).catch(() => {});
  await page.keyboard.type('不该保留的文字');
  const typedInEdit = await frame.$eval('.todo-edit-input', (el) => el.value).catch(() => '');
  check('编辑态确实拿到了焦点（键盘输入落在内联输入框里）', typedInEdit === '不该保留的文字', typedInEdit);
  await page.keyboard.press('Escape');
  await sleep(300);
  const cancelled = await readTodo(frame);
  check('Esc 取消编辑：文字没有被改掉',
    cancelled.allTexts.includes('买牛奶') && !cancelled.allTexts.some((t) => t.includes('不该保留')), JSON.stringify(cancelled.allTexts));
  check('取消后回到列表（编辑框消失）', await page.evaluate(() => true)
    && await frame.evaluate(() => !document.querySelector('.todo-edit-input')));
  await waitSaved(frame);
  await shot('插件窗口-改文字');

  // ---------- 5.5 富文本详情与贴图 ----------
  section('富文本详情（加粗 / 标题 / 列表 / 链接 / 粘贴清洗 / 贴图 / 灯箱）');
  const rtTarget = await textCenter(frame, '写周报（v2）');
  check('找到「写周报（v2）」这一行', !!rtTarget);
  if (rtTarget) await page.mouse.click(rtTarget.x, rtTarget.y);
  await sleep(300);
  const detailOpen = await frame.evaluate(() => ({
    bodyVisible: !document.getElementById('detail-body').hidden,
    title: document.getElementById('d-title').value,
    editor: !!document.getElementById('d-rich'),
  }));
  check('点击条目在右栏打开详情（标题一致、富文本编辑器存在）',
    detailOpen.bodyVisible && detailOpen.title === '写周报（v2）' && detailOpen.editor, JSON.stringify(detailOpen));

  const detailLayout = await frame.evaluate(() => {
    const q = (id) => document.getElementById(id);
    const detail = q('detail').getBoundingClientRect();
    const listPanel = document.querySelector('.list-panel').getBoundingClientRect();
    const created = q('d-created').getBoundingClientRect();
    const body = q('detail-body').getBoundingClientRect();
    const card = q('editor-card').getBoundingClientRect();
    const rich = q('d-rich').getBoundingClientRect();
    const pop = q('storage-pop');
    const toggle = q('detail-toggle-done');
    return {
      twoCol: detail.left >= listPanel.right + 4,
      hasDeleteBtn: !!q('d-delete'),
      backDisplay: getComputedStyle(q('d-close')).display,
      createdRightGap: Math.round(detail.right - created.right),
      richH: Math.round(rich.height),
      gapBelowCard: Math.round(body.bottom - card.bottom),
      popHidden: pop ? pop.hidden : null,
      toggleText: toggle ? toggle.textContent.trim() : '',
      statusPill: q('status-pill') ? q('status-pill').textContent.trim() : '',
    };
  });
  check('双栏布局（左列表 + 右详情），详情头部有完成切换与删除，宽屏隐藏返回按钮',
    detailLayout.twoCol && detailLayout.hasDeleteBtn && detailLayout.backDisplay === 'none'
    && detailLayout.createdRightGap >= 16 && detailLayout.createdRightGap <= 30
    && detailLayout.toggleText.includes('标记为已完成') && detailLayout.statusPill === '进行中',
    JSON.stringify(detailLayout));
  check('编辑器卡片撑满详情栏垂直剩余空间，存储气泡默认收起',
    detailLayout.richH > 280 && detailLayout.gapBelowCard >= 12 && detailLayout.gapBelowCard <= 28
    && detailLayout.popHidden === true,
    JSON.stringify(detailLayout));

  // 输入两行
  await frame.$eval('#d-rich', (el) => el.focus());
  await page.keyboard.type('周报要点');
  await page.keyboard.press('Enter');
  await page.keyboard.type('下周计划');
  // 选中第一行 → 加粗
  await frame.evaluate(() => {
    const root = document.getElementById('d-rich');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n; while ((n = walker.nextNode())) { if (n.nodeValue.includes('周报要点')) break; }
    const i = n.nodeValue.indexOf('周报要点');
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 4);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await frame.$eval('[data-rt="bold"]', (el) => el.click());
  await sleep(120);
  const boldState = await frame.evaluate(() => ({
    html: document.getElementById('d-rich').innerHTML,
    pressed: document.querySelector('[data-rt="bold"]').getAttribute('aria-pressed'),
  }));
  check('工具栏加粗：选区变 <b>/<strong> 且按钮为按下态',
    /<(b|strong)>(?:<a[^>]*>)?周报要点(?:<\/a>)?<\/(b|strong)>/.test(boldState.html) && boldState.pressed === 'true', boldState.html.slice(0, 180));

  // 第二行设为 H3
  await frame.evaluate(() => {
    const root = document.getElementById('d-rich');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n; while ((n = walker.nextNode())) { if (n.nodeValue.includes('下周计划')) break; }
    const i = n.nodeValue.indexOf('下周计划');
    const r = document.createRange(); r.setStart(n, i + 1); r.collapse(true);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await frame.$eval('[data-rt="h3"]', (el) => el.click());
  await sleep(120);
  check('工具栏小标题：该段变成 <h3>', await frame.evaluate(() =>
    [...document.querySelectorAll('#d-rich h3')].some((h) => h.textContent.includes('下周计划'))));

  // 在标题末尾回车新起一行 → 无序列表
  await frame.evaluate(() => {
    const root = document.getElementById('d-rich');
    const h3 = [...root.querySelectorAll('h3')].find((h) => h.textContent.includes('下周计划'));
    const r = document.createRange(); r.selectNodeContents(h3); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    root.focus();
  });
  await page.keyboard.press('Enter');
  await page.keyboard.type('整理文档');
  await frame.$eval('[data-rt="ul"]', (el) => el.click());
  await sleep(120);
  check('工具栏无序列表：生成 <ul><li>', await frame.evaluate(() =>
    [...document.querySelectorAll('#d-rich ul li')].some((li) => li.textContent.includes('整理文档'))));

  // 给「周报要点」加链接（浮层输入 example.org/notes → 自动补 https://）
  await frame.evaluate(() => {
    const root = document.getElementById('d-rich');
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let n; while ((n = walker.nextNode())) { if (n.nodeValue.includes('周报要点')) break; }
    const i = n.nodeValue.indexOf('周报要点');
    const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 4);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
  });
  await frame.$eval('[data-rt="link"]', (el) => el.click());
  await sleep(120);
  const linkPopOpen = await frame.evaluate(() => !document.getElementById('link-pop').hidden);
  check('点工具栏「链接」弹出地址浮层', linkPopOpen);
  await frame.$eval('#link-url', (el) => { el.value = 'example.org/notes'; });
  await frame.$eval('#link-apply', (el) => el.click());
  await sleep(200);
  const linkState = await frame.evaluate(() => ({
    hrefs: [...document.querySelectorAll('#d-rich a')].map((a) => [a.textContent, a.getAttribute('href')]),
    popHidden: document.getElementById('link-pop').hidden,
  }));
  check('链接自动补全协议且只保留 http/https/mailto（example.org → https://）',
    linkState.hrefs.some(([t, h]) => t.includes('周报要点') && h === 'https://example.org/notes') && linkState.popHidden,
    JSON.stringify(linkState.hrefs));

  // 粘贴外部 HTML：只保留白名单格式，脚本 / 事件属性 / javascript: 链接 / 外链图片都要清掉
  await frame.evaluate(() => {
    const root = document.getElementById('d-rich');
    const last = root.lastElementChild || root;
    const r = document.createRange(); r.selectNodeContents(last); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    const dt = new DataTransfer();
    dt.setData('text/html', '<b onclick="window.__cnPwn=1">粘贴加粗</b><img src="x" onerror="window.__cnPwn=2"><a href="javascript:alert(1)">坏链接</a>');
    dt.setData('text/plain', '粘贴加粗 坏链接');
    root.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  await sleep(250);
  const sanitized = await frame.evaluate(() => ({
    pwn: window.__cnPwn || 0,
    hasScript: !!document.querySelector('#d-rich script'),
    hasOnclick: !!document.querySelector('#d-rich [onclick]'),
    hasJsLink: !!document.querySelector('#d-rich a[href^="javascript"]'),
    hasBadImg: !!document.querySelector('#d-rich img:not([data-img])'),
    text: document.getElementById('d-rich').textContent,
  }));
  check('粘贴外部 HTML：<b> 保留、onclick / javascript: 链接 / 外链图片被清掉且不执行脚本',
    sanitized.pwn === 0 && !sanitized.hasScript && !sanitized.hasOnclick && !sanitized.hasJsLink && !sanitized.hasBadImg
    && sanitized.text.includes('粘贴加粗'),
    JSON.stringify({ pwn: sanitized.pwn, script: sanitized.hasScript, onclick: sanitized.hasOnclick, jsLink: sanitized.hasJsLink, badImg: sanitized.hasBadImg, tail: sanitized.text.slice(-24) }));

  // 贴图：光标放到正文末尾，通过隐藏的 file input 上传（1×1 PNG）
  await frame.evaluate(() => {
    const root = document.getElementById('d-rich');
    const r = document.createRange(); r.selectNodeContents(root); r.collapse(false);
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    root.focus();
  });
  const fileInput = await frame.$('#file-input');
  await fileInput.uploadFile(TEST_IMG);
  const imgInserted = await waitTodo(frame, () => !!document.querySelector('#d-rich img.rt-img[data-img]'), 12000);
  check('上传图片后压缩并以 <img data-img> 插入正文', imgInserted && await frame.evaluate(() =>
    document.querySelectorAll('#d-rich img.rt-img[src^="data:image"]').length >= 1));
  check('富文本与图片已自动保存（状态「已保存」）', await waitSaved(frame));
  const savedFlash = await frame.evaluate(() => {
    const s = document.getElementById('status');
    return { text: s.textContent.trim(), mode: s.getAttribute('data-mode') };
  });
  check('保存完成后底部状态显示「已保存 HH:MM」', /^已保存 \d{2}:\d{2}$/.test(savedFlash.text) && savedFlash.mode === 'saved', JSON.stringify(savedFlash));
  const imgState = await frame.evaluate(() => ({
    imgs: document.querySelectorAll('#d-rich img.rt-img').length,
    withSrc: document.querySelectorAll('#d-rich img.rt-img[src^="data:image"]').length,
    noteVisible: (() => { const n = document.querySelector('#list .todo-item[data-selected="1"] .todo-note'); return !!n && !n.hidden; })(),
    budget: document.getElementById('d-budget-num').textContent,
    lastTag: document.getElementById('d-rich').lastElementChild?.tagName || '',
    lastHtml: document.getElementById('d-rich').lastElementChild?.innerHTML || '',
    prevTag: document.getElementById('d-rich').lastElementChild?.previousElementSibling?.tagName || '',
  }));
  check('列表选中项显示「含描述」图标、容量条有数值、图片后保留可继续输入的段落',
    imgState.noteVisible && /\d+(\.\d+)? KB \/ 1 MB/.test(imgState.budget)
    && imgState.prevTag === 'IMG' && imgState.lastTag === 'P' && /^(<br>)?$/.test(imgState.lastHtml),
    JSON.stringify(imgState));
  await shot('富文本详情-内容与贴图');

  // 存储状态气泡：点「清除已完成」旁的「存储」按钮弹出，点外部 / 再点按钮关闭
  await frame.$eval('#storage-btn', (el) => el.click());
  await sleep(180);
  const popOpen = await frame.evaluate(() => {
    const p = document.getElementById('storage-pop');
    const b = document.getElementById('storage-btn');
    const pr = p.getBoundingClientRect();
    const br = b.getBoundingClientRect();
    return {
      open: !p.hidden,
      text: p.textContent.replace(/\s+/g, ' ').trim(),
      num: document.getElementById('d-budget-num').textContent,
      fill: document.getElementById('d-budget-fill').style.width,
      expanded: b.getAttribute('aria-expanded'),
      belowBtn: pr.top >= br.bottom && pr.top - br.bottom <= 20,
      inView: pr.left >= 0 && pr.right <= window.innerWidth && pr.top >= 0 && pr.bottom <= window.innerHeight,
      pointer: (() => { const s = getComputedStyle(p, '::before'); return s.content !== 'none' && parseFloat(s.right) > 0; })(),
    };
  });
  const headView = await frame.evaluate(() => {
    const title = document.getElementById('d-title').getBoundingClientRect();
    const descHead = document.querySelector('.desc-head').getBoundingClientRect();
    const label = document.getElementById('d-rich-label').getBoundingClientRect();
    const count = document.getElementById('d-desc-count');
    const cr = count.getBoundingClientRect();
    const root = document.getElementById('d-rich');
    const text = (root.innerText || root.textContent || '').replace(/\u200b/g, '').replace(/\n+$/, '');
    return {
      hasCheck: !!document.getElementById('d-check'),
      titleLeftGap: Math.round(title.left - document.querySelector('.detail-head').getBoundingClientRect().left),
      titleText: document.getElementById('d-title').value,
      countText: count.textContent.trim(),
      editorLen: text.length,
      countOnRight: Math.abs(descHead.right - cr.right) <= 14,
      countSameRow: Math.abs((cr.top + cr.height / 2) - (label.top + label.height / 2)) <= 3,
      labelText: document.getElementById('d-rich-label').textContent.trim(),
    };
  });
  check('详情头部无旧复选框，标题贴近左缘',
    !headView.hasCheck && headView.titleLeftGap <= 24, JSON.stringify(headView));
  check('描述标签在左、字数统计同行靠右，格式为 N / 5000 且与内容字数一致',
    headView.labelText === '描述' && headView.countText === headView.editorLen + ' / 5000'
    && headView.countOnRight && headView.countSameRow,
    JSON.stringify(headView));

  check('点「存储」按钮弹出气泡：显示占用 / 进度条 / 说明，贴在按钮下方且指向按钮',
    popOpen.open && /插件存储占用/.test(popOpen.text) && /图片占用/.test(popOpen.text)
    && /\d+(\.\d+)? KB \/ 1 MB/.test(popOpen.num) && parseFloat(popOpen.fill) > 0
    && popOpen.expanded === 'true' && popOpen.belowBtn && popOpen.inView && popOpen.pointer,
    JSON.stringify(popOpen));
  await shot('存储状态气泡');
  await frame.evaluate(() => document.getElementById('list').click());
  await sleep(150);
  check('点击气泡外部自动关闭，按钮 aria-expanded 回到 false',
    await frame.evaluate(() => document.getElementById('storage-pop').hidden
      && document.getElementById('storage-btn').getAttribute('aria-expanded') === 'false'));
  await frame.$eval('#storage-btn', (el) => el.click());
  await sleep(120);
  await frame.evaluate(() => document.getElementById('storage-btn').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
  await page.keyboard.press('Escape');
  await sleep(150);
  check('再点「存储」按钮 / 按 Esc 可收起气泡',
    await frame.evaluate(() => document.getElementById('storage-pop').hidden));

  // 灯箱：点正文图片打开，Esc 关闭
  await frame.$eval('#d-rich img.rt-img', (el) => el.click());
  await sleep(250);
  const lbOpen = await frame.evaluate(() => ({
    open: !document.getElementById('lightbox').hidden,
    name: document.getElementById('lb-name').textContent,
    size: document.getElementById('lb-size').textContent,
  }));
  check('点击正文图片打开灯箱（显示序号 / 分辨率 / 大小）',
    lbOpen.open && /\d+ \/ \d+/.test(lbOpen.name) && /\d+ × \d+/.test(lbOpen.size), JSON.stringify(lbOpen));
  await shot('富文本详情-图片灯箱');
  await page.keyboard.press('Escape');
  await sleep(200);
  check('Esc 关闭灯箱', await frame.evaluate(() => document.getElementById('lightbox').hidden));

  // 核对磁盘：v2 结构 + descHtml 标签 + images[] 数据
  const richDisk = readTodoFile();
  const richDiskItem = (richDisk?.items || []).find((it) => it.text === '写周报（v2）');
  check('落盘为 v2：descHtml 含加粗 / H3 / 列表 / 链接 / 图片引用（data-img）',
    richDisk?.version === 2 && !!richDiskItem
    && /<(b|strong)>(?:<a[^>]*>)?周报要点(?:<\/a>)?<\/(b|strong)>/.test(richDiskItem.descHtml || '')
    && /<h3>/.test(richDiskItem.descHtml || '')
    && /<ul>/.test(richDiskItem.descHtml || '')
    && /<a href="https:\/\/example\.org\/notes">/.test(richDiskItem.descHtml || '')
    && /<img[^>]+data-img="i[\w-]+"/.test(richDiskItem.descHtml || ''),
    JSON.stringify(richDiskItem)?.slice(0, 240));
  check('图片二进制存进 images[]（data:image/webp|jpeg，带尺寸与字节数），正文不重复存 data URL',
    Array.isArray(richDiskItem?.images) && richDiskItem.images.length === 1
    && /^data:image\/(webp|jpeg);base64,/.test(richDiskItem.images[0].dataUrl || '')
    && richDiskItem.images[0].bytes > 0 && richDiskItem.images[0].w > 0
    && !/data:image/.test(richDiskItem.descHtml || ''),
    JSON.stringify(richDiskItem?.images?.map((im) => ({ mime: im.mime, w: im.w, h: im.h, bytes: im.bytes }))));

  // ---------- 6. 刷新页面后数据还在 ----------
  section('刷新页面重开窗口（读回 storage）');
  const onDisk = readTodoFile();
  check('插件私有数据落在 <PLUGIN_DATA_DIR>/todo.json',
    onDisk && Array.isArray(onDisk.items) && onDisk.items.length === 3, JSON.stringify(onDisk)?.slice(0, 160));
  const diskItem = (onDisk?.items || []).find((it) => it.text === '写周报（v2）');
  check('落盘内容包含改动后的文字与完成状态',
    !!diskItem && diskItem.done === false
    && (onDisk?.items || []).find((it) => it.text === '买牛奶')?.done === true,
    JSON.stringify(onDisk?.items));

  await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('.desktop-appicon[data-app="plugin:todo"]', { timeout: 20000 });
  frame = await openTodo();
  const reloadReady = frame ? await waitReady(frame) : false;
  const afterReload = reloadReady && frame ? await readTodo(frame) : null;
  check('刷新后重开窗口：3 条都还在',
    afterReload && afterReload.visibleCount === 3 && afterReload.total === 3, JSON.stringify(afterReload?.visibleTexts));
  check('刷新后完成状态还在（买牛奶已完成 / 剩余 2 项未完成）',
    afterReload && afterReload.remaining === '剩余 2 项未完成' && afterReload.done === 1, JSON.stringify(afterReload));
  check('刷新后改过的文字还在（写周报（v2））',
    (afterReload?.allTexts || []).includes('写周报（v2）'), JSON.stringify(afterReload?.allTexts));
  // 刷新后点开「写周报（v2）」：富文本详情与图片仍在
  await selectRow(frame, '写周报（v2）');
  await sleep(350);
  const richReload = await frame.evaluate(() => ({
    bodyVisible: !document.getElementById('detail-body').hidden,
    html: document.getElementById('d-rich').innerHTML,
    h3: [...document.querySelectorAll('#d-rich h3')].some((h) => h.textContent.includes('下周计划')),
    link: [...document.querySelectorAll('#d-rich a')].some((a) => a.getAttribute('href') === 'https://example.org/notes'),
    imgs: document.querySelectorAll('#d-rich img.rt-img').length,
    withSrc: document.querySelectorAll('#d-rich img.rt-img[src^="data:image"]').length,
  }));
  check('刷新后富文本详情仍在（加粗 / 标题 / 链接 / 图片回填 src）',
    richReload.bodyVisible && /<(b|strong)>(?:<a[^>]*>)?周报要点(?:<\/a>)?<\/(b|strong)>/.test(richReload.html)
    && richReload.h3 && richReload.link && richReload.imgs >= 1 && richReload.withSrc === richReload.imgs,
    JSON.stringify({ bodyVisible: richReload.bodyVisible, h3: richReload.h3, link: richReload.link, imgs: richReload.imgs, withSrc: richReload.withSrc }));
  await shot('刷新后-数据仍在');

  // ---------- 7. 重启服务进程 ----------
  if (OWN_SERVER) {
    section('重启服务进程后再打开（真持久化）');
    await closeAllWindows();
    await stopServer();
    await startServer();
    check('服务进程已重启并重新可用', await waitServer(URL_BASE, 20000));
    await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
    await page.waitForSelector('.desktop-appicon[data-app="plugin:todo"]', { timeout: 20000 }).catch(() => {});
    frame = await openTodo();
    const restartReady = frame ? await waitReady(frame) : false;
    const afterRestart = restartReady && frame ? await readTodo(frame) : null;
    check('重启后桌面图标还在、窗口能打开', !!frame);
    check('重启后 3 条数据全在（不是内存里的）',
      afterRestart && afterRestart.visibleCount === 3 && afterRestart.total === 3 && afterRestart.done === 1,
      JSON.stringify(afterRestart));
    check('重启后文字与剩余计数不变',
      (afterRestart?.allTexts || []).includes('写周报（v2）') && afterRestart?.remaining === '剩余 2 项未完成',
      JSON.stringify(afterRestart));
    await selectRow(frame, '写周报（v2）');
    await sleep(350);
    const richRestart = await frame.evaluate(() => ({
      html: document.getElementById('d-rich').innerHTML,
      imgs: document.querySelectorAll('#d-rich img.rt-img[src^="data:image"]').length,
    }));
    check('重启服务后富文本与图片仍在（读的是磁盘 todo.json）',
      /<(b|strong)>(?:<a[^>]*>)?周报要点(?:<\/a>)?<\/(b|strong)>/.test(richRestart.html) && richRestart.imgs >= 1,
      JSON.stringify({ imgs: richRestart.imgs }));
    await shot('重启服务-数据仍在');
  } else {
    console.log(`${DIM}（复用外部实例，跳过重启服务用例）${RESET}`);
  }

  // ---------- 8. 删除 / 清除已完成 ----------
  section('删除一条 / 清除已完成');
  check('删除「倒垃圾」', await itemAction(frame, '倒垃圾', 'delete'));
  const afterDelete = await waitTodo(frame, () => document.getElementById('cnt-all').textContent === '2')
    .then(() => readTodo(frame));
  check('删除后剩 2 条', afterDelete.total === 2 && afterDelete.visibleCount === 2, JSON.stringify(afterDelete.allTexts));
  check('删除一条未完成项后剩余计数变 1',
    afterDelete.remaining === '剩余 1 项未完成', afterDelete.remaining);
  const delToast = await frame.evaluate(() => {
    const btn = [...document.querySelectorAll('.toast .toast-action')].find((b) => b.offsetParent);
    const toast = btn ? btn.closest('.toast') : null;
    return { text: toast?.querySelector('.toast-msg')?.textContent || '', label: btn?.textContent || '' };
  });
  check('删除后弹出带「撤销」的 Toast',
    delToast.text.includes('已删除「倒垃圾」') && delToast.label === '撤销', JSON.stringify(delToast));
  await frame.evaluate(() => {
    const btn = [...document.querySelectorAll('.toast .toast-action')].find((b) => b.offsetParent);
    if (btn) btn.click();
  });
  const afterUndo = await waitTodo(frame, () => document.getElementById('cnt-all').textContent === '3')
    .then(() => readTodo(frame));
  check('点「撤销」恢复被删条目与顺序',
    afterUndo.total === 3 && JSON.stringify(afterUndo.visibleTexts) === JSON.stringify(['倒垃圾', '写周报（v2）', '买牛奶']),
    JSON.stringify(afterUndo.visibleTexts));
  await waitSaved(frame);
  const diskUndo = readTodoFile();
  check('撤销后的 3 条数据已落盘',
    (diskUndo?.items || []).length === 3 && (diskUndo.items || []).some((it) => it.text === '倒垃圾'),
    JSON.stringify((diskUndo?.items || []).map((it) => it.text)));
  await shot('删除-撤销恢复');
  check('再次删除「倒垃圾」以继续清除已完备用例', await itemAction(frame, '倒垃圾', 'delete'));
  const afterDeleteAgain = await waitTodo(frame, () => document.getElementById('cnt-all').textContent === '2')
    .then(() => readTodo(frame));
  check('「清除已完成」可用', afterDeleteAgain.clearDisabled === false, JSON.stringify(afterDeleteAgain));
  await clickIn(frame, '#clear-done');
  const afterClear = await waitTodo(frame, () => document.getElementById('cnt-all').textContent === '1')
    .then(() => readTodo(frame));
  check('清除已完成后只剩 1 条（写周报（v2））',
    afterClear.total === 1 && afterClear.allTexts[0] === '写周报（v2）', JSON.stringify(afterClear.allTexts));
  check('清除已完成后按钮变禁用（没有已完成项）', afterClear.clearDisabled === true);
  await waitSaved(frame);
  const diskFinal = readTodoFile();
  check('清除后的状态也落盘了（todo.json 只剩 1 条未完成）',
    diskFinal && diskFinal.items.length === 1 && diskFinal.items[0].text === '写周报（v2）' && diskFinal.items[0].done === false,
    JSON.stringify(diskFinal?.items));
  await shot('插件窗口-清除已完成');

  // ---------- 8.5 v1 旧数据迁移 ----------
  section('v1 旧数据迁移（纯文本 desc → 富文本 descHtml，自动升级 v2）');
  const v1Payload = {
    version: 1,
    items: [{
      id: 'legacy-1', text: '旧版待办', done: false, createdAt: Date.now() - 86400000,
      desc: '旧描述第一行\n第二行 <b>不该当标签</b>',
    }],
  };
  const putV1 = await fetch(`${URL_BASE}/api/plugins/todo/storage`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Cookie: `cloudnine_sid=${sid}` },
    body: JSON.stringify({ data: v1Payload }),
  });
  check('通过 HTTP API 写入 v1 旧数据（PUT /api/plugins/todo/storage）', putV1.ok, `HTTP ${putV1.status}`);
  await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('.desktop-appicon[data-app="plugin:todo"]', { timeout: 20000 });
  frame = await openTodo();
  const v1Ready = frame ? await waitReady(frame) : false;
  const v1View = v1Ready && frame ? await frame.evaluate(() => ({
    listTexts: [...document.querySelectorAll('#list .todo-item .todo-text')].map((e) => e.textContent.trim()),
    html: document.getElementById('d-rich').innerHTML,
    hasBoldTag: !!document.querySelector('#d-rich p b'),
    count: document.getElementById('d-desc-count').textContent,
  })) : null;
  check('v1 纯文本 desc 迁移成富文本段落（换行拆段，HTML 被转义而不是当标签执行）',
    !!v1View && v1View.listTexts.includes('旧版待办')
    && v1View.html.includes('<p>旧描述第一行</p>')
    && v1View.html.includes('<p>第二行 &lt;b&gt;不该当标签&lt;/b&gt;</p>')
    && !v1View.hasBoldTag && /^\d+ \/ 5000$/.test(v1View.count || ''),
    JSON.stringify(v1View)?.slice(0, 280));
  await waitSaved(frame);
  const afterMigrate = readTodoFile();
  check('迁移后自动落盘为 v2（version=2、有 descHtml、不再有 desc）',
    afterMigrate?.version === 2 && typeof afterMigrate.items?.[0]?.descHtml === 'string'
    && afterMigrate.items[0].descHtml.includes('旧描述第一行') && afterMigrate.items[0].desc === undefined,
    JSON.stringify(afterMigrate)?.slice(0, 220));
  await shot('v1数据迁移-富文本段落');

  // ---------- 9. 明暗主题 ----------
  section('跟随宿主主题（亮 / 暗）');
  const hostToken = (name) => page.evaluate((n) => {
    const d = document.createElement('div');
    d.style.color = `var(${n})`;
    document.body.appendChild(d);
    const c = getComputedStyle(d).color;
    d.remove();
    return c;
  }, name);
  const pluginTheme = () => frame.evaluate(() => {
    const cs = getComputedStyle(document.body);
    return {
      bg: cs.backgroundColor,
      color: cs.color,
      accent: (getComputedStyle(document.documentElement).getPropertyValue('--accent') || '').trim(),
      scheme: document.documentElement.style.colorScheme,
      tokenCount: document.documentElement.style.length,
    };
  });
  // 任务栏的明暗开关（.tray-theme，点一下在 light / dark 间切换；弹层已收进任务栏按钮）。
  // 用 evaluate 触发点击，不受焦点停在插件 iframe 里的影响。
  const setHostTheme = async (label) => {
    const want = String(label).includes('深') ? 'dark' : 'light';
    let theme = await page.evaluate(() => document.documentElement.dataset.theme || 'light');
    for (let i = 0; i < 4 && theme !== want; i++) {
      await page.evaluate(() => document.querySelector('.tray-theme')?.click());
      await sleep(350);
      theme = await page.evaluate(() => document.documentElement.dataset.theme || 'light');
    }
    return { clicked: theme === want, theme };
  };

  const lightSwitch = await setHostTheme('浅色主题');
  check('账户菜单可以切主题（宿主 UI 本身可用）', lightSwitch.clicked && lightSwitch.theme === 'light',
    JSON.stringify(lightSwitch));

  await setHostTheme('浅色主题');
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light', { timeout: 8000 }).catch(() => {});
  const lightHostBg = await hostToken('--bg');
  const lightHostText = await hostToken('--text');
  let lightTheme = await pluginTheme();
  for (let i = 0; i < 30 && lightTheme.bg !== lightHostBg; i++) { await sleep(150); lightTheme = await pluginTheme(); }
  check('亮色：插件背景 = 宿主 --bg（跟随注入的主题变量）',
    lightTheme.bg === lightHostBg, `宿主=${lightHostBg} 插件=${lightTheme.bg}`);
  check('亮色：插件正文色 = 宿主 --text', lightTheme.color === lightHostText,
    `宿主=${lightHostText} 插件=${lightTheme.color}`);
  const hostAccentLight = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim());
  check('亮色：--accent 与宿主一致', lightTheme.accent === hostAccentLight, `${hostAccentLight} vs ${lightTheme.accent}`);
  check('亮色：原生控件配色 = light', lightTheme.scheme === 'light', lightTheme.scheme);
  await shot('亮色主题-插件跟随');

  const darkSwitch = await setHostTheme('深色主题');
  check('账户菜单切到深色主题生效', darkSwitch.clicked && darkSwitch.theme === 'dark', JSON.stringify(darkSwitch));
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', { timeout: 8000 }).catch(() => {});
  // 主题切换后宿主广播 theme-changed → cn:theme → SDK 重设变量；等它真的变过来
  const hostDarkBg = await hostToken('--bg');
  let darkTheme = await pluginTheme();
  for (let i = 0; i < 40 && darkTheme.bg !== hostDarkBg; i++) { await sleep(150); darkTheme = await pluginTheme(); }
  check('暗色：插件背景跟着变成宿主 --bg（live 切换，不用重开窗口）',
    darkTheme.bg === hostDarkBg, `宿主=${hostDarkBg} 插件=${darkTheme.bg}`);
  check('暗色：与亮色确实不同（不是亮色硬编码）',
    darkTheme.bg !== lightTheme.bg, `${lightTheme.bg} → ${darkTheme.bg}`);
  check('暗色：插件正文色 = 宿主 --text', darkTheme.color === await hostToken('--text'),
    `插件=${darkTheme.color}`);
  check('暗色：原生控件配色 = dark', darkTheme.scheme === 'dark', darkTheme.scheme);
  await shot('暗色主题-插件跟随');
  await setHostTheme('浅色主题');

  // ---------- 10. 窄宽度 ----------
  section('窄宽度（380px 窗口，不错位）');
  await page.evaluate(() => {
    const all = JSON.parse(localStorage.getItem('cloudnine-win-geom') || '{}');
    all['plugin:todo'] = { x: 24, y: 60, w: 380, h: 520 };
    localStorage.setItem('cloudnine-win-geom', JSON.stringify(all));
  });
  await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('.desktop-appicon[data-app="plugin:todo"]', { timeout: 20000 });
  frame = await openTodo();
  const narrowReady = frame ? await waitReady(frame) : false;
  const hostWin = await page.evaluate(() => {
    const w = document.querySelector('.window');
    if (!w) return null;
    const r = w.getBoundingClientRect();
    return { w: Math.round(r.width), h: Math.round(r.height) };
  });
  const narrowFrame = narrowReady && frame ? await frame.evaluate(() => ({
    docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    bodyOverflow: document.body.scrollWidth - document.body.clientWidth,
    inputVisible: !!document.getElementById('new-input').offsetWidth,
    addVisible: !!document.getElementById('add-btn').offsetWidth,
    filterVisible: [...document.querySelectorAll('[data-filter]')].every((b) => b.offsetWidth > 0),
    clearVisible: !!document.getElementById('clear-done').offsetWidth,
    storageVisible: !!document.getElementById('storage-btn').offsetWidth,
    footVisible: !!document.querySelector('.statusbar').offsetWidth,
    actionsOpacity: getComputedStyle(document.querySelector('#list .todo-item .todo-actions') || document.body).opacity,
    listCount: document.querySelectorAll('#list .todo-item').length,
  })) : null;
  const narrow = hostWin && narrowFrame ? { ...hostWin, ...narrowFrame } : null;
  check('窗口实际宽度收敛到 380px', narrow && Math.abs(narrow.w - 380) <= 1, String(narrow?.w));
  check('窄宽度下没有横向溢出（doc/body scrollWidth 不超过可视宽）',
    narrow && narrow.docOverflow <= 0 && narrow.bodyOverflow <= 0, JSON.stringify(narrow));
  check('窄宽度下输入框 / 添加 / 三个筛选 / 清除 / 存储 / 底栏都还看得见',
    narrow && narrow.inputVisible && narrow.addVisible && narrow.filterVisible && narrow.clearVisible
    && narrow.storageVisible && narrow.footVisible,
    JSON.stringify(narrow));
  await frame.$eval('#storage-btn', (el) => el.click());
  await sleep(180);
  const narrowPop = await frame.evaluate(() => {
    const p = document.getElementById('storage-pop');
    const r = p.getBoundingClientRect();
    return {
      open: !p.hidden, left: Math.round(r.left), right: Math.round(r.right),
      top: Math.round(r.top), bottom: Math.round(r.bottom),
      winW: window.innerWidth, winH: window.innerHeight,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  check('窄窗口里存储气泡完整落在可视区域内（不横向溢出）',
    narrowPop.open && narrowPop.left >= 0 && narrowPop.right <= narrowPop.winW
    && narrowPop.top >= 0 && narrowPop.bottom <= narrowPop.winH && narrowPop.overflow <= 0,
    JSON.stringify(narrowPop));
  await frame.$eval('#storage-btn', (el) => el.click());
  await sleep(120);
  check('窄宽度下条目动作按钮常显（触屏/窄窗没有 hover）',
    narrow && narrow.actionsOpacity === '1', String(narrow?.actionsOpacity));
  check('窄窗口里数据仍在', narrow && narrow.listCount === 1, String(narrow?.listCount));
  await shot('窄窗口-380px');

  // 窄窗口点条目：详情变成右滑覆盖层，占满宽度、有返回按钮
  await selectRow(frame, '旧版待办');
  await sleep(400);
  const narrowDetail = frame ? await frame.evaluate(() => {
    const d = document.getElementById('detail');
    const r = d.getBoundingClientRect();
    return {
      narrowClass: document.getElementById('app').classList.contains('narrow'),
      open: d.classList.contains('open'),
      w: Math.round(r.width),
      left: Math.round(r.left),
      closeVisible: getComputedStyle(document.getElementById('d-close')).display !== 'none',
      winW: window.innerWidth,
      overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  }) : null;
  check('窄窗口点条目：详情以覆盖层打开（左右留 8px 边距、返回按钮可见、无横向溢出）',
    !!narrowDetail && narrowDetail.narrowClass && narrowDetail.open
    && Math.abs(narrowDetail.left - 8) <= 1 && Math.abs(narrowDetail.w - (narrowDetail.winW - 16)) <= 2
    && narrowDetail.closeVisible && narrowDetail.overflow <= 0,
    JSON.stringify(narrowDetail));
  await shot('窄窗口-详情覆盖层');
  if (narrowDetail?.open) { await clickIn(frame, '#d-close'); await sleep(300); }
  check('点返回按钮收起详情覆盖层，回到列表',
    frame ? await frame.evaluate(() => !document.getElementById('detail').classList.contains('open')) : false);

  // ---------- 11. 控制台 ----------
  section('控制台');
  const ignorable = badResponses.filter((u) => /favicon\.ico/.test(u));
  const realBad = badResponses.filter((u) => !/favicon\.ico/.test(u));
  const realErrors = consoleErrors.filter((m) => !/Failed to load resource/.test(m));
  if (ignorable.length) console.log(`${DIM}    忽略 favicon 404：${ignorable.length} 条${RESET}`);
  check('浏览器控制台无 JS 错误、无无关 4xx/5xx',
    realErrors.length === 0 && realBad.length === 0,
    JSON.stringify({ errors: realErrors.slice(0, 3), responses: realBad.slice(0, 5) }));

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
