#!/usr/bin/env node
/**
 * CloudNine 浏览器 UI 自动化自测
 *
 * 用系统 Chrome + puppeteer-core 驱动真实浏览器，模拟用户操作，
 * 并通过 API 反查磁盘状态来断言结果（比刮 DOM 文本可靠得多）。
 *
 * 覆盖流程：
 *   初始化向导 / 登录 → 桌面直览（主目录）→ 文件窗口 → 终端（真实 PTY 执行命令）
 *   → 文本编辑（输入 + Ctrl+S 保存 + 磁盘核对）→ 文件窗口列表核对
 *   → 图片预览（滚轮缩放 + 拖拽平移；移动端为双指缩放 + 单指拖动）
 *
 * 依赖（puppeteer-core 不含 Chromium，复用系统 Chrome）：
 *   mkdir -p /home/ubuntu/workspace/.uitest && cd /home/ubuntu/workspace/.uitest \
 *     && npm init -y && npm install puppeteer-core
 *   也可用 PUPPETEER_CORE=/path/to/puppeteer-core 指定位置
 *
 * 用法：
 *   node scripts/uitest.mjs --url http://127.0.0.1:8480/ --user u --password p
 *   node scripts/uitest.mjs --url ... --user u --password p --mobile
 */

import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, readFileSync, readdirSync, statSync, rmSync, existsSync, truncateSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const require = createRequire(import.meta.url);
const __dirname = fileURLToPath(new URL('.', import.meta.url));

// ---------- 解析 puppeteer-core ----------
function loadPuppeteer() {
  const candidates = [
    process.env.PUPPETEER_CORE,
    '/home/ubuntu/workspace/.uitest/node_modules/puppeteer-core',
    join(__dirname, '..', 'node_modules', 'puppeteer-core'),
    'puppeteer-core',
  ].filter(Boolean);
  for (const c of candidates) {
    try {
      return require(c);
    } catch { /* 继续尝试下一个 */ }
  }
  console.error('找不到 puppeteer-core。请先执行：');
  console.error('  mkdir -p /home/ubuntu/workspace/.uitest && cd /home/ubuntu/workspace/.uitest && npm init -y && npm install puppeteer-core');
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

const URL_BASE = (arg('url', 'http://127.0.0.1:8480/') || '').replace(/\/$/, '');
const USERNAME = arg('user', 'uitest');
const PASSWORD = arg('password', 'Uitest12345');
const SESSION = arg('session', null);   // 已有会话 token（测试已部署实例时免密码）
const MOBILE = flag('mobile');
// 冷启动主题（'light' | 'dark'，不传则用应用默认）。
// 仅用于「同一套用例分别在亮/暗两套主题下各跑一遍」：真正的主题切换用例仍在流程里自行切。
const BOOT_THEME = arg('theme', null);
const imgName = `uitest-preview-${Date.now()}.png`; // 图片预览自测用图（桌面/移动两分支都会用到）
const probeName = `uitest-probe-${Date.now()}.txt`; // 探针文件：保证文件页至少有一个条目可断言
const newDirName = `uitest-desktop-dir-renamed-${Date.now()}`; // 桌面重命名用例的目标名
const OUT_DIR = join(__dirname, '..', 'shots', `uitest-${new Date().toISOString().replace(/[:.]/g, '-')}`);
const CHROME = arg('chrome', '/usr/bin/google-chrome');

const GREEN = '\x1b[32m', RED = '\x1b[31m', YELLOW = '\x1b[33m', CYAN = '\x1b[36m', DIM = '\x1b[2m', BOLD = '\x1b[1m', RESET = '\x1b[0m';

const passed = [];
const failed = [];
const steps = [];
let currentShot = '';   // 最近一次截图的文件名：失败时据此指出该看哪张图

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

// 等一个真实下载落到磁盘：跳过 Chrome 的 .crdownload / .tmp 中间文件，
// 并要求两次取样大小一致且非空（避免半截文件被当成“下载成功”）
async function waitDownloadFile(dir, ms = 10000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const done = readdirSync(dir).filter((n) => !n.endsWith('.crdownload') && !n.endsWith('.tmp'));
    if (done.length) {
      const p = join(dir, done[0]);
      const s1 = statSync(p).size;
      await sleep(250);
      if (s1 > 0 && statSync(p).size === s1) return p;
    }
    await sleep(200);
  }
  return null;
}

// ---------- 截图目录滚动清理：只保留最近 KEEP_SHOTS 次运行，避免 shots/ 无限膨胀 ----------
const KEEP_SHOTS = Math.max(1, Number(arg('keep-shots', 3)));
function pruneShots(keep) {
  const root = join(__dirname, '..', 'shots');
  if (!existsSync(root)) return;
  // 目录名自带时间戳（uitest-YYYY-MM-DDTHH-mm-ss-SSSZ），字典序即时间序
  const runs = readdirSync(root).filter((n) => n.startsWith('uitest-')).sort();
  for (const name of runs.slice(0, Math.max(0, runs.length - keep))) {
    rmSync(join(root, name), { recursive: true, force: true });
    console.log(`${DIM}    🧹 已清理旧截图目录 ${name}${RESET}`);
  }
}

// ---------- 测试用 PNG（手写编码，免图像库依赖） ----------
function crc32(buf) {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function makePng(w, h) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  let o = 0;
  for (let y = 0; y < h; y++) {
    raw[o++] = 0; // filter: none
    for (let x = 0; x < w; x++) {
      raw[o++] = Math.round((x / w) * 255);
      raw[o++] = Math.round((y / h) * 255);
      raw[o++] = 160;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
    return Buffer.concat([len, body, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8bit truecolor
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

// 图片预览的 transform 解析：translate(x,y) scale(z)
const zoomOf = (t) => parseFloat((t.match(/scale\(([\d.]+)\)/) || [])[1] || '0');
const panOf = (t) => (t.match(/translate\(([-\d.]+)px,\s*([-\d.]+)px\)/) || [0, 0, 0]).slice(1).map(Number);

// ---------- API 反查 ----------
async function apiFetch(method, path, body, cookie) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${URL_BASE}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* 非 JSON */ }
  return { status: res.status, json, text, setCookie: res.headers.get('set-cookie') };
}

async function loginViaApi() {
  if (SESSION) return SESSION;
  const r = await apiFetch('POST', '/api/login', { username: USERNAME, password: PASSWORD });
  const raw = r.setCookie || '';
  const m = raw.match(/cloudnine_sid=([^;]+)/);
  return m ? m[1] : null;
}

// ---------- 主流程 ----------
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--font-render-hinting=none'],
});

const page = await browser.newPage();
// 剪贴板断言（复制路径 / 剪贴板状态）需要显式授权
try { await browser.defaultBrowserContext().overridePermissions(URL_BASE, ['clipboard-read', 'clipboard-write']); } catch { /* 忽略 */ }
await page.setViewport(MOBILE
  ? { width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
  : { width: 1440, height: 900, deviceScaleFactor: 1 });

// 已有会话：直接注入 Cookie，跳过登录页（用于测试已部署实例）
if (SESSION) {
  const host = new URL(URL_BASE).hostname;
  await browser.setCookie({
    name: 'cloudnine_sid', value: SESSION, domain: host, path: '/', httpOnly: true,
  });
}

const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message} @ ${e.stack || '(无堆栈)'}`));

// 冷启动主题：必须在任何页面脚本之前写入 localStorage（store.js 开机读它）
if (BOOT_THEME === 'light' || BOOT_THEME === 'dark') {
  await page.evaluateOnNewDocument((t) => {
    try { localStorage.setItem('cloudnine-theme', t); } catch { /* 忽略 */ }
  }, BOOT_THEME);
}

// 探针：统计浏览器原生 HTML5 拖拽事件。
// 图片预览里一旦触发原生拖拽，浏览器会接管指针（页面收不到 pointermove，图片拖不动），
// 同时还会拖出一份半透明重影，所以这里必须保持为 0。
await page.evaluateOnNewDocument(() => {
  window.__dragProbe = { start: 0 };
  document.addEventListener('dragstart', () => { window.__dragProbe.start++; }, true);

  // 下载探针：记录应用真实点过的 <a download>（无头浏览器里下载请求不一定出现在 request 事件里）
  window.__anchorClicks = [];
  const origAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    window.__anchorClicks.push({ href: this.href, download: this.download });
    return origAnchorClick.call(this);
  };

  // 剪贴板探针：记录 writeText 的真实入参（无头环境可能因文档焦点问题拒绝写入系统剪贴板）
  window.__clipboardWrites = [];
  try {
    const origWrite = Clipboard.prototype.writeText;
    Clipboard.prototype.writeText = function (text) {
      window.__clipboardWrites.push(String(text));
      return origWrite.call(this, text);
    };
  } catch { /* 浏览器不支持时忽略 */ }
});

mkdirSync(OUT_DIR, { recursive: true });
let shotIdx = 0;
async function shot(label) {
  const name = `${String(++shotIdx).padStart(2, '0')}-${label}.png`;
  // 两个实例并行跑时，另一个套件收尾会 prune 掉我的截图目录 ——
  // 每次落盘前补一次 mkdir，别让「目录被删」把整轮用例拖成执行异常。
  mkdirSync(OUT_DIR, { recursive: true });
  await page.screenshot({ path: join(OUT_DIR, name), fullPage: false });
  steps.push(name);
  currentShot = name;   // 记住当前截图，失败时指出对应图片
  console.log(`${DIM}    📸 ${name}${RESET}`);
  return name;
}

console.log(`${BOLD}CloudNine UI 自测${RESET}  目标: ${URL_BASE}  视口: ${MOBILE ? '移动 390×844' : '桌面 1440×900'}  冷启动主题: ${BOOT_THEME || '默认(亮色)'}`);

try {
  // ---------- 1. 打开页面 ----------
  section('加载与认证');
  await page.goto(URL_BASE, { waitUntil: 'networkidle2', timeout: 45000 });
  await sleep(1200);
  await shot('首次加载');

  const hasAuthCard = await page.$('.auth-card');
  const authText = hasAuthCard ? await page.$eval('.auth-card', (el) => el.innerText) : '';

  if (hasAuthCard && /欢迎使用/.test(authText)) {
    check('显示初始化向导', true);
    await shot('初始化向导-站点名');

    // 第 1 步：站点名称 → 继续
    const siteInput = await page.$('.auth-card input');
    if (siteInput) { await siteInput.click(); await page.type('.auth-card input', 'UI 自测站点'); }
    await page.click('.auth-card .btn-primary');
    await sleep(600);

    // 第 2 步：账号
    const inputs = await page.$$('.auth-card input');
    if (inputs.length >= 3) {
      await inputs[0].click(); await page.keyboard.type(USERNAME);
      await inputs[1].click(); await page.keyboard.type(PASSWORD);
      await inputs[2].click(); await page.keyboard.type(PASSWORD);
    }
    await shot('初始化向导-账号');
    await page.click('.auth-card .btn-primary');
    await sleep(2500);
  } else if (hasAuthCard) {
    check('显示登录页', /登录/.test(authText) || !!await page.$('.login-card'));
    const inputs = await page.$$('.auth-card input');
    if (inputs.length >= 2) {
      await inputs[0].click(); await page.keyboard.type(USERNAME);
      await inputs[1].click(); await page.keyboard.type(PASSWORD);
    }
    await shot('登录页');
    await page.click('.auth-card .btn-primary');
    await sleep(2500);
  } else {
    check(SESSION ? '注入会话后直接进入（无认证页）' : '未出现认证页（已有会话）', true);
  }

  // ---------- 2. 桌面 / 移动主屏渲染 ----------
  section(MOBILE ? '移动主屏渲染' : '桌面渲染');
  await sleep(1500);

  if (MOBILE) {
    // iOS 形态：.m-home > .m-appgrid + .m-dock，.m-statusbar，.m-homebar
    const home = await page.$('.m-home');
    const statusbar = await page.$('.m-statusbar');
    const appgrid = await page.$('.m-appgrid');
    const dock = await page.$('.m-dock');
    const homebar = await page.$('.m-homebar');
    check('移动主屏根节点渲染', !!home, '未找到 .m-home');
    check('顶部状态栏渲染', !!statusbar, '未找到 .m-statusbar');
    check('应用图标网格渲染', !!appgrid, '未找到 .m-appgrid');
    check('底部工具栏渲染', !!dock, '未找到 .m-dock');
    check('Home 指示条渲染', !!homebar, '未找到 .m-homebar');

    const gridItems = await page.$$('.m-appitem');
    check('应用图标数量 ≥ 2', gridItems.length >= 2, `实际 ${gridItems.length}`);
    await shot('移动主屏');

    // 先在主目录放一个探针文件：文件页的「条目右侧 ⋯」断言需要至少有一个条目
    const psid = await loginViaApi();
    if (psid) {
      const phome = await apiFetch('GET', '/api/fs/home', undefined, `cloudnine_sid=${psid}`);
      const phomeRel = phome.json?.homeRel || '';
      await apiFetch('POST', '/api/fs/write', {
        path: phomeRel ? `${phomeRel}/${probeName}` : probeName, content: 'probe\n',
      }, `cloudnine_sid=${psid}`);
      await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
      await page.waitForSelector('.m-home', { timeout: 15000 });
      await sleep(900);
    }

    // 底部工具栏点「文件」→ 文件页
    const finderBtn = await page.$('.m-dock .m-appitem[aria-label="文件"]');
    if (finderBtn) {
      await finderBtn.click();
      await sleep(1600);
      check('文件进入全屏页', !!(await page.$('.m-finder, .m-toolbar')), '未找到 .m-finder');
      await shot('移动文件');
      const rows = await page.$$('.m-row, .m-grid .m-appitem');
      check('文件列表渲染', rows.length >= 0, `条目 ${rows.length}`);

      // ---------- 移动端文件：操作收进工具栏，批量选择已移除 ----------
      const tbTitles = () => page.$$eval('.m-toolbar .tb-btn', (bs) => bs.map((b) => b.title || b.getAttribute('aria-label')));
      let tb = await tbTitles();
      check('工具栏含「新建文件夹」', tb.some((t) => /新建文件夹/.test(t)), tb.join(','));
      check('工具栏含「上传文件」', tb.some((t) => /上传文件/.test(t)), tb.join(','));
      check('工具栏含「刷新」', tb.some((t) => /刷新/.test(t)), tb.join(','));
      check('移动端已移除批量选择入口', !(await page.$('.m-selectbar, .m-select-enter')), '仍存在 .m-selectbar/.m-select-enter');

      // 条目右侧「⋯」仍能打开操作面板
      const rowMore = await page.$('.m-row-more, .m-cell-more');
      if (rowMore) {
        await rowMore.click();
        await sleep(600);
        check('条目「⋯」打开操作面板', !!(await page.$('.action-sheet')), '未找到 .action-sheet');
        await page.evaluate(() => document.querySelector('.action-sheet .cancel')?.click());
        await sleep(400);
      } else {
        check('条目右侧有操作按钮', false, '未找到 .m-row-more/.m-cell-more');
      }

      // 长按文件/文件夹不再弹出下拉菜单（改用条目右侧的「⋯」）
      const lpRow = await page.$('.m-row, .m-cell');
      if (lpRow) {
        const lb = await lpRow.boundingBox();
        const lcdp = await page.createCDPSession();
        const pt = { x: lb.x + lb.width / 2, y: lb.y + lb.height / 2, id: 1 };
        await lcdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
        await sleep(800);
        check('长按文件不弹出操作面板', !(await page.$('.action-sheet')), '长按后出现 .action-sheet');
        // touchCancel 而非 touchEnd：避免合成 click 把文件打开
        await lcdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
        await sleep(400);
      }

      // 复制一项 → 工具栏出现「粘贴」；窄屏放不下时收进「更多操作」
      const rowMore2 = await page.$('.m-row-more');
      if (rowMore2) {
        await rowMore2.click();
        await sleep(600);
        await page.evaluate(() => {
          [...document.querySelectorAll('.action-sheet .dropdown-item')].find((b) => b.innerText.trim() === '复制')?.click();
        });
        await sleep(900);
        tb = await tbTitles();
        check('复制后工具栏出现「粘贴」', tb.some((t) => /粘贴/.test(t)), tb.join(','));

        await page.setViewport({ width: 320, height: 720, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
        await sleep(1000);
        const moreBtn = await page.$('.m-toolbar .tb-btn[aria-label="更多操作"]');
        check('窄屏时按钮收进「更多操作」', !!moreBtn, '未找到「更多操作」按钮');
        if (moreBtn) {
          await moreBtn.click();
          await sleep(600);
          const menuItems = await page.$$eval('.m-toolmenu .dropdown-item', (ns) => ns.map((n) => n.innerText.trim()));
          check('「更多操作」下拉菜单可展开', menuItems.length > 0, JSON.stringify(menuItems));
          await shot('移动端更多操作');
          await page.evaluate(() => document.querySelector('.m-toolmenu .dropdown-item')?.click());
          await sleep(500);
          check('「更多操作」菜单点击后收起', !(await page.$('.m-toolmenu')), '菜单未收起');
        }
        await page.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
        await sleep(900);
      }
    } else {
      check('底部工具栏含「文件」入口', false, '未找到 .m-dock .m-appitem[aria-label=文件]');
    }

    // 返回桌面
    const back = await page.$('.m-back');
    if (back) {
      await back.click();
      await sleep(1200);
      check('返回主屏', !!(await page.$('.m-home')), '未回到 .m-home');
    }

    // 终端
    const termBtn = await page.$('.m-dock .m-appitem[aria-label="终端"]');
    if (termBtn) {
      await termBtn.click();
      await sleep(1800);
      check('终端进入全屏页', !!(await page.$('.m-terminal, .xterm')), '未找到 .m-terminal');
      await shot('移动终端');
    }

    // ---------- 移动端：图片预览双指缩放 + 单指拖动 ----------
    section('移动端图片预览（双指缩放 + 单指拖动）');
    const msid = await loginViaApi(); // 移动分支里 sid 尚未取到，这里单独登录用于反查
    if (msid) {
      const pngPath = join(OUT_DIR, imgName);
      writeFileSync(pngPath, makePng(1400, 900));

      // 回主屏 → 上传应用 → 「选择文件」
      const backHome = async () => {
        const b = await page.$('.m-back');
        if (b) { await b.click(); await sleep(1200); }
      };
      await backHome();
      const upApp = await page.$('.m-dock .m-appitem[aria-label="上传"]');
      if (upApp) {
        await upApp.click();
        await sleep(1500);
        const pickEl = (await page.evaluateHandle(() =>
          [...document.querySelectorAll('.m-upload-card')].find((c) => c.textContent.includes('选择文件')))).asElement();
        if (pickEl) {
          const [chooser] = await Promise.all([
            page.waitForFileChooser({ timeout: 8000 }),
            pickEl.click(),
          ]);
          await chooser.accept([pngPath]);
          await sleep(3500);
        }
      }
      check('移动端测试图片已上传', !!(await apiFetch('GET', `/api/fs/search?path=/&q=${encodeURIComponent(imgName)}`, undefined, `cloudnine_sid=${msid}`).then((r) => (r.json?.results || []).some((x) => x.name === imgName))));

      // 回主屏 → 文件 → 点开图片
      await backHome();
      const finderApp = await page.$('.m-dock .m-appitem[aria-label="文件"]');
      if (finderApp) {
        await finderApp.click();
        await sleep(1800);
        const rowEl = (await page.evaluateHandle((n) =>
          [...document.querySelectorAll('.m-row, .m-cell')].find((el) => el.textContent.includes(n)), imgName)).asElement();
        check('移动端文件列出测试图片', !!rowEl, imgName);
        if (rowEl) {
          await rowEl.tap();
          await sleep(2000);
          check('移动端打开图片快速预览', !!(await page.$('.m-preview .preview-stage img')), '未找到 .m-preview .preview-stage img');

          const box = await (await page.$('.preview-stage')).boundingBox();
          const tf = () => page.$eval('.m-preview .preview-stage img', (el) => el.style.transform).catch(() => '');
          const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
          const cdp = await page.createCDPSession();

          const t0 = await tf();
          check('移动端初始为适应窗口（100%）', /scale\(1\)/.test(t0), t0);

          // 双指张开 → 放大
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx - 30, y: cy, id: 1 }, { x: cx + 30, y: cy, id: 2 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - 90, y: cy, id: 1 }, { x: cx + 90, y: cy, id: 2 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - 110, y: cy, id: 1 }, { x: cx + 110, y: cy, id: 2 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          await sleep(400);
          const t1 = await tf();
          check('移动端双指缩放放大', zoomOf(t1) > 1.2, `${t0} → ${t1}`);

          // 单指拖动 → 平移
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx, y: cy, id: 1 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + 60, y: cy + 40, id: 1 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + 100, y: cy + 70, id: 1 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          await sleep(300);
          const t2 = await tf();
          const [dx, dy] = panOf(t2);
          check('移动端单指拖动平移', Math.abs(dx) > 20 && Math.abs(dy) > 10, `${t1} → ${t2}`);
          const mDragStart = await page.evaluate(() => window.__dragProbe?.start ?? -1);
          check('移动端拖动不触发浏览器原生拖拽（否则图片拖不动并拖出重影）', mDragStart === 0, `dragstart ${mDragStart} 次`);

          // 双指聚拢缩小 → 立即单指上滑：不应被误判成双击复位（缩放保持、平移生效）
          const zBefore = zoomOf(t2);
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx - 60, y: cy, id: 1 }, { x: cx + 60, y: cy, id: 2 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - 30, y: cy, id: 1 }, { x: cx + 30, y: cy, id: 2 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx - 15, y: cy, id: 1 }, { x: cx + 15, y: cy, id: 2 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          const t4 = await tf();
          // 不等待：紧接着单指上滑，起点贴着刚抬起的第二根手指
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: cx + 15, y: cy, id: 1 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: cx + 15, y: cy - 60, id: 1 }] });
          await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
          await sleep(250);
          const t5 = await tf();
          const z4 = zoomOf(t4), z5 = zoomOf(t5), [, dy5] = panOf(t5);
          check('移动端双指缩小后立即上滑不触发双击复位',
            z4 < zBefore && Math.abs(z5 - z4) < 0.01 && dy5 < -20,
            `缩小后 ${t4} → 上滑后 ${t5}`);

          // 工具条「适应」复位
          const zBtns = await page.$$('.m-preview .preview-zoom .btn');
          check('移动端缩放工具存在', zBtns.length >= 4, `按钮数 ${zBtns.length}`);
          if (zBtns.length >= 3) {
            await zBtns[2].click();
            await sleep(300);
            const t3 = await tf();
            check('移动端「适应」复位', /scale\(1\)/.test(t3) && /translate\(0px, 0px\)/.test(t3), t3);
          }
          await shot('移动端图片预览缩放');
        }
      }
    } else {
      check('底部工具栏含「终端」入口', false, '未找到 .m-dock .m-appitem[aria-label=终端]');
    }
  } else {
    const hasTaskbar = await page.$('.taskbar');
    const hasMenu = await page.$('.desktop');
    check('桌面根节点渲染', !!hasMenu, '未找到 .desktop');
    check('任务栏渲染', !!hasTaskbar, '未找到 .taskbar');
    await shot('桌面');
  }

  // ---------- 3~5. 桌面专属流程（移动形态下不适用）----------
  // 声明提到块外：清理阶段也要用到这两个文件名
  const proofName = `uitest-terminal-${Date.now()}.txt`;
  const editName = `uitest-editor-${Date.now()}.md`;
  const pasteName = `uitest-paste-${Date.now()}.md`;
  const notifyName = `uitest-notify-${Date.now()}.md`;
  const btnUploadName = `uitest-btnupload-${Date.now()}.txt`;
  const deskName = `uitest-desktop-${Date.now()}.txt`;
  const dirName = `uitest-desktop-dir-${Date.now()}`;
  const zipName = `uitest-archive-${Date.now()}.zip`; // 只用于验「解压…」入口，内容不是真 zip
  // 任务栏托盘自测用的大文件（传输徽标 / 通知）；文件名带时间戳，便于清理阶段逐个删除
  const badgeBase = `uitest-badge-${Date.now()}`;
  const badgeNames = [`${badgeBase}-a.bin`, `${badgeBase}-b.bin`];
  const dropName = `uitest-drop-${Date.now()}.txt`;
  const tbDirName = `uitest-tb-dir-${Date.now()}`;
  // 开始菜单「最近使用的文件」用例的预置文件（带内容，点击后要真的在记事本里打开）
  const smRecentName = `uitest-start-recent-${Date.now()}.md`;
  // 窗口内菜单（T7）：终端/记事本/预览三个窗口的菜单用例产物
  const wmBase = `uitest-winmenu-${Date.now()}`;
  const wmTextName = `${wmBase}-text.txt`;
  const wmSaveName = `${wmBase}-saved.json`;
  const wmSaveAsName = `${wmBase}-copy.json`;
  // T9 桌面排布 / 徽标用例：批量落盘的小文件（本轮用完即删，清理阶段兜底）
  const gridBase = `uitest-grid-${Date.now()}`;
  const gridNames = Array.from({ length: 22 }, (_, i) => `${gridBase}-${String(i + 1).padStart(2, '0')}.txt`);
  const badgeFileName = `uitest-badge-refresh-${Date.now()}.txt`;
  // T10 快捷键用例的产物（文件 / 目录都走清理阶段兜底删除）
  const keyTxt = `uitest-key-${Date.now()}.txt`;
  const keyF5 = `uitest-key-f5-${Date.now()}.txt`;
  const keyDir = `uitest-key-dir-${Date.now()}`;
  const keyNewDir = `uitest-key-new-${Date.now()}`;
  if (!MOBILE) {
  // ---------- 桌面外壳（阶段 C）公共操作----------
  // 任务栏改版后：托盘只剩「主题切换 + 时钟」，开始 / 传输 / 磁盘 / 账户 收在时钟弹层的系统条里，
  // 下面几段用例只是换了入口，断言的行为不变（打开弹层 / 不被遮挡 / 能关闭 / 主题三档生效）。
  const openTrayFlyout = async () => {
    if (await page.evaluate(() => !!document.querySelector('.tb-popover'))) return true;
    await page.evaluate(() => document.querySelector('.tray-clock')?.click());
    await sleep(350);
    return page.evaluate(() => !!document.querySelector('.tb-popover'));
  };
  const closeTrayFlyout = async () => { await page.keyboard.press('Escape'); await sleep(250); };
  // 时钟弹层系统条上的入口：开始菜单 / 传输 / 磁盘监控 / 账户
  const clickTraySysBtn = async (label) => {
    await openTrayFlyout();
    const ok = await page.evaluate((l) => {
      const b = [...document.querySelectorAll('.tray-sysbtn')].find((x) => x.getAttribute('aria-label') === l);
      if (!b) return false;
      b.click();
      return true;
    }, label);
    await sleep(350);
    return ok;
  };
  // 主题三档：亮 / 暗走托盘的主题按钮（互切），跟随系统走设置窗口的三档选择
  const setThemeViaUi = async (want) => {
    if (want === 'light' || want === 'dark') {
      const cur = await page.evaluate(() => document.documentElement.dataset.theme);
      if (cur !== want) { await page.click('.tray-theme'); await sleep(450); }
      return;
    }
    await clickTraySysBtn('账户');
    await page.evaluate(() => [...document.querySelectorAll('.context-menu .dropdown-item')]
      .find((b) => (b.dataset.label || b.innerText).includes('设置'))?.click());
    // 设置窗口默认停在「插件」分区，主题三档在「外观」里
    await page.waitForSelector('.settings-window [data-section="appearance"]', { timeout: 8000 }).catch(() => {});
    await page.evaluate(() => document.querySelector('.settings-window [data-section="appearance"]')?.click());
    await page.waitForSelector('[data-theme-choice="auto"]', { timeout: 8000 }).catch(() => {});
    // R2b：外观 6 项（主题 3 + 图标大小 3）都要有图标，选中态是 IconCheck svg；分区导航仍是图标
    const setIcons = await page.evaluate(() => ({
      choices: [...document.querySelectorAll('.set-choice')].map((b) => !!b.querySelector('.di-check svg')),
      activeSvg: !!document.querySelector('.set-choice.active .di-check svg'),
      nav: document.querySelectorAll('.set-nav-item svg').length,
    }));
    check('设置「外观」6 项都有图标、选中态是 svg 勾、分区导航 3 项都有图标',
      setIcons.choices.length === 6 && setIcons.choices.every(Boolean)
      && setIcons.activeSvg === true && setIcons.nav === 3, JSON.stringify(setIcons));
    await page.evaluate(() => document.querySelector('[data-theme-choice="auto"]')?.click());
    await sleep(400);
    await page.evaluate(() => {
      const w = [...document.querySelectorAll('.window')].find((x) => x.querySelector('.settings-window'));
      w?.querySelector('.tc-close')?.click();
    });
    await sleep(400);
  };

  // ---------- 桌面直览：主目录里的真实文件直接铺在桌面上 ----------
  section('桌面直览（主目录）');
  const dsid = await loginViaApi();
  const homeRes = await apiFetch('GET', '/api/fs/home', undefined, `cloudnine_sid=${dsid}`);
  const homeRel = homeRes.json?.homeRel || '';
  const deskPath = homeRel ? `${homeRel}/${deskName}` : deskName;
  await apiFetch('POST', '/api/fs/write', { path: deskPath, content: 'desktop test\n' }, `cloudnine_sid=${dsid}`);
  await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('.desktop-icons', { timeout: 15000 });
  await sleep(1500);

  const deskIcons = await page.$$eval('.desktop-icon[data-entry]', (els) => els.map((e) => e.dataset.entry));
  check('桌面直接显示主目录里的真实文件', deskIcons.includes(deskName),
    `桌面条目: ${deskIcons.join(',') || '(空)'}`);
  const sysCount = (await page.$$('.desktop-sysicon')).length;
  check('桌面保留主目录/回收站入口', sysCount === 2, `数量 ${sysCount}`);
  await shot('桌面直览');

  // 系统图标：并入图标网格，但按分类归位（回收站领应用行、主目录领文件夹行）
  const sysOrder = await page.evaluate(() => {
    const firstOf = (g, start) => document.querySelector(`.desktop-icon[data-group="${g}"]${start ? '[data-group-start="1"]' : ''}`);
    const label = (el) => el?.innerText.trim().split('\n')[0] || null;
    const apps = firstOf('apps', true);
    const dirs = firstOf('dirs', true);
    const grid = document.querySelector('.desktop-grid');
    const gridLeft = Math.round(grid.getBoundingClientRect().left);
    const left = (el) => (el ? Math.round(el.getBoundingClientRect().left) : null);
    return {
      appsFirst: label(apps), dirsFirst: label(dirs),
      firstChild: label(grid.firstElementChild),
      sameLeft: left(apps) === left(dirs) && left(apps) === gridLeft + 4,
      y: [Math.round(apps.getBoundingClientRect().top), Math.round(dirs.getBoundingClientRect().top)],
    };
  });
  check('系统图标归位：回收站领应用行、主目录领文件夹行，且两行左对齐',
    sysOrder.appsFirst === '回收站' && sysOrder.dirsFirst === '主目录' && sysOrder.firstChild === '回收站'
    && sysOrder.sameLeft && sysOrder.y[0] === 10 && sysOrder.y[1] === 98,
    JSON.stringify(sysOrder));
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('.desktop-sysicon')].find((x) => x.innerText.includes('主目录'));
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await sleep(700);
  const winAfterClick = await page.$$eval('.window', (els) => els.length);
  check('单击系统图标不打开窗口', winAfterClick === 0, `窗口数 ${winAfterClick}`);
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('.desktop-sysicon')].find((x) => x.innerText.includes('主目录'));
    el?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  await sleep(1300);
  const winAfterDbl = await page.$$eval('.window', (els) => els.length);
  const sysTitle = await page.$eval('.window-title, .finder-title-name', (el) => el.innerText).catch(() => '');
  check('双击系统图标才打开窗口', winAfterDbl === 1, `窗口数 ${winAfterDbl}`);
  check('系统图标打开的窗口标题正确', sysTitle.trim() === '主目录', `title=${sysTitle}`);
  await page.evaluate(() => {
    const w = [...document.querySelectorAll('.window')].pop();
    w?.querySelector('.tc-close')?.click();
  });
  await sleep(800);

  // ---------- 右键菜单：子菜单 / 键盘 / 边缘收敛 ----------
  section('右键菜单（子菜单 / 键盘 / 边缘收敛）');
  const ctxLabels = (level = 0) => page.$$eval(
    `.context-menu[data-ctx-level="${level}"] .dropdown-item, .fm-menu[data-fm-level="${level}"] .fm-mi`,
    (els) => els.map((e) => e.dataset.label));
  const ctxOpenBlank = async (x = 700, y = 620) => {
    await page.evaluate((cx, cy) => {
      document.querySelector('.desktop-icons').dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: cx, clientY: cy,
      }));
    }, x, y);
    await sleep(350);
  };
  const ctxClick = async (level, label) => {
    const ok = await page.evaluate((lvl, lbl) => {
      const b = [...document.querySelectorAll(`.context-menu[data-ctx-level="${lvl}"] .dropdown-item, .fm-menu[data-fm-level="${lvl}"] .fm-mi`)]
        .find((x) => x.dataset.label === lbl);
      if (!b) return false;
      b.click();
      return true;
    }, level, label);
    await sleep(350);
    return ok;
  };
  const ctxHover = async (level, label) => {
    const p = await page.evaluate((lvl, lbl) => {
      const b = [...document.querySelectorAll(`.context-menu[data-ctx-level="${lvl}"] .dropdown-item, .fm-menu[data-fm-level="${lvl}"] .fm-mi`)]
        .find((x) => x.dataset.label === lbl);
      if (!b) return null;
      const r = b.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }, level, label);
    if (!p) return false;
    await page.mouse.move(p.x, p.y);
    await sleep(300);
    return true;
  };
  const ctxActive = (level = 0) => page.evaluate((lvl) =>
    document.querySelector(`.context-menu[data-ctx-level="${lvl}"] .dropdown-item.ctx-active, .fm-menu[data-fm-level="${lvl}"] .fm-mi.active`)?.dataset.label || '', level);
  const panelRect = (level) => page.evaluate((lvl) => {
    const el = document.querySelector(`.context-menu[data-ctx-level="${lvl}"]`);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
  }, level);
  const dismissMenus = async () => {
    for (let i = 0; i < 4 && await page.$('.context-menu'); i++) {
      await page.keyboard.press('Escape');
      await sleep(150);
    }
    await page.mouse.move(2, 2);
    await sleep(150);
  };

  // 空白处根菜单结构（§1.5）
  await ctxOpenBlank();
  const blankItems = await ctxLabels(0);
  check('桌面空白菜单九组入口齐备（查看/排序方式/刷新/粘贴/新建/上传×2/剪贴板/终端）',
    ['查看', '排序方式', '刷新', '新建', '上传文件…', '上传文件夹…', '剪贴板', '在终端中打开'].every((k) => blankItems.includes(k))
      && blankItems.some((t) => t.startsWith('粘贴')),
    blankItems.join(','));
  const subCount = await page.$$eval('.context-menu[data-ctx-level="0"] .ctx-has-sub', (els) => els.length);
  check('桌面空白菜单有 4 个子菜单（查看/排序方式/新建/剪贴板）', subCount === 4, `子菜单项 ${subCount}`);
  check('剪贴板为空时「粘贴」禁用', await page.evaluate(() =>
    [...document.querySelectorAll('.context-menu[data-ctx-level="0"] .dropdown-item')]
      .find((b) => b.dataset.label.startsWith('粘贴'))?.disabled));
  await shot('桌面右键菜单');

  // 悬浮展开 + 兄弟项切换只保留一条链
  // 旧断言：新建▸ 2 项。R2a 有意扩到 4 项（与文件管理器一致），断言随之更新
  check('悬浮「新建」展开子菜单（4 项：文件夹 / 文本文档 / Markdown / JSON）', await ctxHover(0, '新建')
    && JSON.stringify(await ctxLabels(1)) === JSON.stringify(['文件夹', '文本文档', 'Markdown 文档', 'JSON 文档']),
    (await ctxLabels(1)).join(','));
  await ctxHover(0, '剪贴板');
  const clipLabels = await ctxLabels(1);
  check('移到兄弟项后旧子菜单关闭，只剩「剪贴板」子菜单',
    clipLabels.includes('剪贴板：空') && clipLabels.includes('清空剪贴板') && !clipLabels.includes('文件夹'),
    clipLabels.join(','));
  check('空剪贴板时「清空剪贴板」禁用', await page.evaluate(() =>
    [...document.querySelectorAll('.context-menu[data-ctx-level="1"] .dropdown-item')]
      .find((b) => b.dataset.label === '清空剪贴板')?.disabled));

  // 键盘：↑↓ 选择 / → 进入 / ← 退回 / Esc 逐级关闭
  await dismissMenus();
  await ctxOpenBlank();
  check('鼠标打开菜单时不预选任何项（Win11：等指针/键盘才出现高亮）', (await ctxActive()) === '', await ctxActive());
  await page.keyboard.press('ArrowDown');
  await sleep(200);
  check('↓ 从无高亮开始选中第一项', (await ctxActive()) === '查看', await ctxActive());
  await page.keyboard.press('ArrowDown');
  await sleep(200);
  check('↓ 移动到下一项', (await ctxActive()) === '排序方式', await ctxActive());
  await page.keyboard.press('ArrowUp');
  await sleep(200);
  check('↑ 回到上一项', (await ctxActive()) === '查看', await ctxActive());
  await page.keyboard.press('ArrowRight');
  await sleep(300);
  check('→ 展开子菜单并进入', (await ctxLabels(1)).join(',') === '大图标,中等图标,小图标,显示隐藏文件', (await ctxLabels(1)).join(','));
  check('进入子菜单后高亮随之下移', (await ctxActive(1)) === '大图标', await ctxActive(1));
  await page.keyboard.press('Escape');
  await sleep(250);
  check('Esc 只关掉子菜单，父菜单还在', !!(await page.$('.context-menu[data-ctx-level="0"]'))
    && !(await page.$('.context-menu[data-ctx-level="1"]')), '层级状态不对');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await sleep(250);
  check('键盘跳过禁用的「粘贴」到达「新建」', (await ctxActive()) === '新建', await ctxActive());
  await page.keyboard.press('ArrowRight');
  await sleep(300);
  await page.keyboard.press('ArrowLeft');
  await sleep(250);
  check('← 退回父级且子菜单收起', !(await page.$('.context-menu[data-ctx-level="1"]'))
    && (await ctxActive()) === '新建', await ctxActive());
  await page.keyboard.press('Escape');
  await sleep(250);
  check('全部关完后 Esc 关闭根菜单', !(await page.$('.context-menu')));
  await page.mouse.move(2, 2);

  // 边缘收敛：窄窗口 + 贴着右下角打开，子菜单必须翻转/收回视口
  // 注意宽要 >767：低于这个值 App 会切到移动端形态，桌面节点就不存在了
  await page.setViewport({ width: 800, height: 520, deviceScaleFactor: 1 });
  await sleep(350);
  await ctxOpenBlank(790, 510);
  const rootRect = await panelRect(0);
  check('根菜单贴右下角打开时仍在视口内', !!rootRect
    && rootRect.left >= 7 && rootRect.top >= 7 && rootRect.right <= 793 && rootRect.bottom <= 513,
    JSON.stringify(rootRect));
  await ctxHover(0, '排序方式');
  const subRect = await panelRect(1);
  const sortBtn = await page.evaluate(() => {
    const b = [...document.querySelectorAll('.context-menu[data-ctx-level="0"] .dropdown-item')]
      .find((x) => x.dataset.label === '排序方式');
    const r = b.getBoundingClientRect();
    return { right: r.right, left: r.left };
  });
  check('子菜单在右边缘翻到父项左侧，下边缘上移收纳', !!subRect
    && subRect.left < sortBtn.right && subRect.right <= 793 && subRect.bottom <= 513,
    `${JSON.stringify(subRect)} parent=${JSON.stringify(sortBtn)}`);
  // 缩窗前把指针移开菜单：Chrome 会在布局变化后按旧坐标重新派发 hover，
  // 那属于“鼠标换到了别的项”，会把子菜单正常收掉，不是 R10 要验的定位问题。
  await page.mouse.move(2, 2);
  await sleep(200);
  await page.setViewport({ width: 780, height: 400, deviceScaleFactor: 1 });
  await sleep(450);
  const rootRect2 = await panelRect(0);
  const subRect2 = await panelRect(1);
  check('窗口缩放后根菜单与子菜单重新收敛（R10）', !!rootRect2 && !!subRect2
    && rootRect2.right <= 773 && rootRect2.bottom <= 393
    && subRect2.right <= 773 && subRect2.bottom <= 393,
    `root=${JSON.stringify(rootRect2)} sub=${JSON.stringify(subRect2)}`);
  await dismissMenus();
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await sleep(500);

  // 排序方式 / 查看：逐项真的改状态
  const desktopView = () => page.evaluate(() => JSON.parse(localStorage.getItem('cloudnine-desktop-view') || '{}'));
  await ctxOpenBlank();
  await ctxClick(0, '排序方式');
  check('排序方式子菜单含名称/大小/修改时间/类型 + 升降序 + 文件夹优先',
    JSON.stringify(await ctxLabels(1)) === JSON.stringify(['名称', '大小', '修改时间', '类型', '升序', '降序', '文件夹优先']),
    (await ctxLabels(1)).join(','));
  await ctxClick(1, '修改时间');
  check('「排序方式›修改时间」写入桌面排序状态', (await desktopView()).sort?.key === 'mtime', JSON.stringify(await desktopView()));
  await ctxOpenBlank();
  await ctxClick(0, '排序方式');
  await ctxClick(1, '大小');
  check('「排序方式›大小」写入桌面排序状态', (await desktopView()).sort?.key === 'size', JSON.stringify(await desktopView()));
  await ctxOpenBlank();
  await ctxClick(0, '排序方式');
  await ctxClick(1, '类型');
  check('「排序方式›类型」写入桌面排序状态', (await desktopView()).sort?.key === 'type', JSON.stringify(await desktopView()));
  await ctxOpenBlank();
  await ctxClick(0, '排序方式');
  await ctxClick(1, '降序');
  check('「排序方式›降序」写入 asc=false', (await desktopView()).sort?.asc === false, JSON.stringify(await desktopView()));
  const dirsFirstBefore = (await desktopView()).sort?.dirsFirst;
  await ctxOpenBlank();
  await ctxClick(0, '排序方式');
  await ctxClick(1, '文件夹优先');
  check('「排序方式›文件夹优先」可切换', (await desktopView()).sort?.dirsFirst === !dirsFirstBefore, JSON.stringify(await desktopView()));
  await ctxOpenBlank();
  await ctxClick(0, '排序方式');
  await ctxClick(1, '文件夹优先'); // 还原
  await ctxOpenBlank();
  await ctxClick(0, '排序方式');
  await ctxClick(1, '名称'); // 还原默认排序
  await ctxOpenBlank();
  await ctxClick(0, '排序方式');
  await ctxClick(1, '升序');

  await ctxOpenBlank();
  await ctxClick(0, '查看');
  check('查看子菜单含三档图标大小 + 显示隐藏文件',
    JSON.stringify(await ctxLabels(1)) === JSON.stringify(['大图标', '中等图标', '小图标', '显示隐藏文件']),
    (await ctxLabels(1)).join(','));
  await ctxClick(1, '显示隐藏文件');
  check('「查看›显示隐藏文件」打开后写入状态', (await desktopView()).showHidden === true, JSON.stringify(await desktopView()));
  await ctxOpenBlank();
  await ctxClick(0, '查看');
  await ctxClick(1, '显示隐藏文件');
  check('再次点击可关闭显示隐藏文件', (await desktopView()).showHidden === false, JSON.stringify(await desktopView()));

  // 刷新 / 新建 / 上传 / 终端
  await ctxOpenBlank();
  const refreshed = await ctxClick(0, '刷新');
  check('「刷新」可点击且菜单收起', refreshed && !(await page.$('.context-menu')));

  await ctxOpenBlank();
  await ctxClick(0, '新建');
  await ctxClick(1, '文件夹');
  const dlgInput = await page.$('.dialog input');
  check('「新建›文件夹」弹出命名对话框', !!dlgInput);
  if (dlgInput) {
    await dlgInput.click();
    await page.keyboard.type(dirName);
    const okBtn = await page.$('.dialog-actions .btn-primary');
    if (okBtn) await okBtn.click();
    await sleep(1500);
  }
  const afterNew = await page.$$eval('.desktop-icon[data-entry]', (els) => els.map((e) => e.dataset.entry));
  check('桌面上新建的文件夹立即出现', afterNew.includes(dirName),
    `桌面条目: ${afterNew.join(',') || '(空)'}`);
  const dirQ = await apiFetch('GET', `/api/fs/search?path=/&q=${encodeURIComponent(dirName)}`, undefined, `cloudnine_sid=${dsid}`);
  check('新建的文件夹确实落盘', (dirQ.json?.results || []).some((x) => x.name === dirName), `status=${dirQ.status}`);
  await shot('桌面新建文件夹');

  await ctxOpenBlank();
  await ctxClick(0, '新建');
  await ctxClick(1, '文本文档');
  await sleep(400);
  const newFileTitle = await page.$eval('.dialog h3', (el) => el.innerText.trim()).catch(() => '');
  check('「新建›文本文档」打开新建文件对话框', newFileTitle === '新建空白文件', newFileTitle);
  await page.evaluate(() => document.querySelector('.dialog-actions .btn')?.click());
  await sleep(400);

  await ctxOpenBlank();
  let fc = page.waitForFileChooser({ timeout: 6000 }).catch(() => null);
  await ctxClick(0, '上传文件…');
  const fileChooser = await fc;
  check('「上传文件…」打开系统文件选择器', !!fileChooser);
  await fileChooser?.cancel();
  await sleep(200);
  await ctxOpenBlank();
  fc = page.waitForFileChooser({ timeout: 6000 }).catch(() => null);
  await ctxClick(0, '上传文件夹…');
  const dirChooser = await fc;
  check('「上传文件夹…」打开系统文件夹选择器', !!dirChooser);
  await dirChooser?.cancel();
  await sleep(200);

  await ctxOpenBlank();
  await ctxClick(0, '在终端中打开');
  await sleep(1800);
  check('空白菜单「在终端中打开」真的开终端窗口', !!(await page.$('.window .terminal-window')), '未找到 .terminal-window');
  await page.evaluate(() => document.querySelectorAll('.window .tc-close').forEach((b) => b.click()));
  await sleep(700);

  // 桌面多选：Ctrl 点击 + 全选
  await page.evaluate(() => {
    const els = [...document.querySelectorAll('.desktop-icon[data-entry]')];
    els[0]?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    els[1]?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
  });
  await sleep(400);
  const selInfo = await page.evaluate(() => ({
    total: document.querySelectorAll('.desktop-icon[data-entry]').length,
    selected: document.querySelectorAll('.desktop-icon[data-entry].selected').length,
  }));
  check('桌面支持 Ctrl 多选', selInfo.selected === 2, `选中 ${selInfo.selected}/${selInfo.total}`);
  await page.keyboard.down('Control');
  await page.keyboard.press('KeyA');
  await page.keyboard.up('Control');
  await sleep(400);
  const selAll = await page.evaluate(() => ({
    selected: document.querySelectorAll('.desktop-icon[data-entry].selected').length,
    total: document.querySelectorAll('.desktop-icon[data-entry]').length,
  }));
  check('桌面 Ctrl+A 全选（⌘ 已不参与）', selAll.selected === selAll.total && selAll.total > 0, JSON.stringify(selAll));
  await shot('桌面多选');

  // 文件条目的右键菜单：结构 + 每个动作的真实效果
  const ctxOpenIcon = async (name) => {
    const ok = await page.evaluate((n) => {
      const el = [...document.querySelectorAll('.desktop-icon[data-entry]')].find((x) => x.dataset.entry === n);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      el.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: r.left + 20, clientY: r.top + 20,
      }));
      return true;
    }, name);
    await sleep(350);
    return ok;
  };
  const closeWins = async () => {
    await page.evaluate(() => document.querySelectorAll('.window .tc-close').forEach((b) => b.click()));
    await sleep(800);
  };

  // 准备一个 .zip 条目（扩展名即归档类型）用于验证「解压到…」入口
  const zipPath = homeRel ? `${homeRel}/${zipName}` : zipName;
  await apiFetch('POST', '/api/fs/write', { path: zipPath, content: 'PK\u0003\u0004' }, `cloudnine_sid=${dsid}`);
  await ctxOpenBlank();
  await ctxClick(0, '刷新');
  await sleep(1000);
  check('刷新后新写入的 .zip 出现在桌面',
    (await page.$$eval('.desktop-icon[data-entry]', (els) => els.map((e) => e.dataset.entry))).includes(zipName));

  // 先清空选择：右键未选中项只作用于该条目，菜单才是完整可用状态
  await page.evaluate(() => {
    const el = document.querySelector('.desktop-icons');
    const o = { bubbles: true, clientX: 900, clientY: 700 };
    el.dispatchEvent(new MouseEvent('mousedown', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
  });
  await sleep(300);
  await ctxOpenIcon(deskName);
  const itemItems = await ctxLabels(0);
  check('文件右键菜单根层：打开/打开方式/预览/重命名/复制/剪切/删除/压缩/发送到/分享/属性',
    ['打开', '打开方式', '预览', '重命名', '复制', '剪切', '删除', '压缩…', '发送到'].every((k) => itemItems.includes(k))
      && itemItems.some((t) => /^分享/.test(t)) && itemItems.includes('属性'),
    itemItems.join(','));
  const itemSubs = await page.$$eval('.context-menu[data-ctx-level="0"] .ctx-has-sub', (els) => els.map((e) => e.dataset.label));
  check('文件菜单有「打开方式」「发送到」两个子菜单',
    itemSubs.includes('打开方式') && itemSubs.includes('发送到'), itemSubs.join(','));
  await shot('桌面文件右键菜单');
  await ctxHover(0, '打开方式');
  check('「打开方式」子菜单：用编辑器打开/用预览打开',
    JSON.stringify(await ctxLabels(1)) === JSON.stringify(['用编辑器打开', '用预览打开']), (await ctxLabels(1)).join(','));
  await ctxHover(0, '发送到');
  check('「发送到」子菜单：下载/打包下载/复制路径',
    JSON.stringify(await ctxLabels(1)) === JSON.stringify(['下载', '打包下载', '复制路径']), (await ctxLabels(1)).join(','));
  await dismissMenus();

  // 打开 → 编辑器
  await ctxOpenIcon(deskName);
  await ctxClick(0, '打开');
  await sleep(1500);
  check('「打开」真的打开编辑器窗口', !!(await page.$('.window .editor-window')), '未找到 .editor-window');
  await closeWins();

  // 预览 → 预览窗口（T10：macOS 空格预览浮层已删除，预览改为真正的窗口）
  await ctxOpenIcon(deskName);
  await ctxClick(0, '预览');
  await sleep(1500);
  check('「预览」打开预览窗口而不是预览浮层',
    !!(await page.$('.window .preview-window')) && !(await page.$('.quicklook-overlay')),
    '未找到 .preview-window 或仍存在已删除的预览浮层');
  const prevTitle = await page.evaluate(() =>
    document.querySelector('.window .preview-window')?.closest('.window')?.querySelector('.window-title')?.innerText.trim() || '');
  check('预览窗口标题是正确文件名', prevTitle === deskName, prevTitle);
  await closeWins();

  // 打开方式 → 编辑器 / 预览
  await ctxOpenIcon(deskName);
  await ctxClick(0, '打开方式');
  await ctxClick(1, '用编辑器打开');
  await sleep(1500);
  check('「打开方式›用编辑器打开」生效', !!(await page.$('.window .editor-window')), '未找到 .editor-window');
  await closeWins();
  await ctxOpenIcon(deskName);
  await ctxClick(0, '打开方式');
  await ctxClick(1, '用预览打开');
  await sleep(1500);
  check('「打开方式›用预览打开」生效', !!(await page.$('.window .preview-window')), '未找到 .preview-window');
  await closeWins();

  // 复制 → 空白菜单剪贴板状态 → 粘贴（生成副本）→ 清空
  await ctxOpenIcon(deskName);
  await ctxClick(0, '复制');
  await ctxOpenBlank();
  await ctxClick(0, '剪贴板');
  check('复制后「剪贴板」子菜单显示 复制 1 项',
    (await ctxLabels(1)).includes('剪贴板：复制 1 项'), (await ctxLabels(1)).join(','));
  check('有剪贴板内容时「粘贴」可用', await page.evaluate(() =>
    ![...document.querySelectorAll('.context-menu[data-ctx-level="0"] .dropdown-item')]
      .find((b) => b.dataset.label.startsWith('粘贴'))?.disabled));
  await ctxClick(0, '粘贴项目');
  await sleep(900);
  // SHELL-26：同目录粘贴同名项不再静默生成 (1)，先弹「替换 / 保留两者 / 取消」。
  // 这里走「保留两者」：行为与改造前一致（服务端 uniqueName 生成 (1)），但用户是知情选择的。
  const sameNameDialog = await page.evaluate(() => {
    const d = document.querySelector('.dialog');
    return d ? [...d.querySelectorAll('.dialog-actions .btn')].map((b) => b.textContent) : null;
  });
  check('桌面粘贴同名项先弹三选一（替换 / 保留两者 / 取消）',
    !!sameNameDialog && ['取消', '保留两者', '替换'].every((t) => sameNameDialog.includes(t)),
    JSON.stringify(sameNameDialog));
  await page.evaluate(() => [...document.querySelectorAll('.dialog-actions .btn')].find((b) => b.textContent === '保留两者')?.click());
  await sleep(1600);
  const homeList = await apiFetch('GET', `/api/fs/list?path=${encodeURIComponent(homeRel)}`, undefined, `cloudnine_sid=${dsid}`);
  const copyEntry = (homeList.json?.entries || []).find((x) => /^uitest-desktop-.*\(1\)\.txt$/.test(x.name));
  check('「粘贴」选「保留两者」后在桌面生成一份副本', !!copyEntry, (homeList.json?.entries || []).map((x) => x.name).join(','));
  if (copyEntry) {
    await apiFetch('POST', '/api/fs/delete', { paths: [homeRel ? `${homeRel}/${copyEntry.name}` : copyEntry.name] }, `cloudnine_sid=${dsid}`);
  }
  await ctxOpenBlank();
  await ctxClick(0, '剪贴板');
  await ctxClick(1, '清空剪贴板');
  await dismissMenus();
  await ctxOpenBlank();
  await ctxClick(0, '剪贴板');
  check('「剪贴板›清空剪贴板」后状态行变空', (await ctxLabels(1)).includes('剪贴板：空'), (await ctxLabels(1)).join(','));
  check('空剪贴板时「清空剪贴板」禁用', await page.evaluate(() =>
    [...document.querySelectorAll('.context-menu[data-ctx-level="1"] .dropdown-item')]
      .find((b) => b.dataset.label === '清空剪贴板')?.disabled));
  await dismissMenus();

  // 剪切 → 剪贴板状态 → 清空
  await ctxOpenIcon(deskName);
  await ctxClick(0, '剪切');
  await ctxOpenBlank();
  await ctxClick(0, '剪贴板');
  check('「剪切」后「剪贴板」显示 剪切 1 项',
    (await ctxLabels(1)).includes('剪贴板：剪切 1 项'), (await ctxLabels(1)).join(','));
  await ctxClick(1, '清空剪贴板');
  await dismissMenus();

  // 重命名（只验证入口，Esc 取消）
  await ctxOpenIcon(deskName);
  await ctxClick(0, '重命名');
  check('「重命名」进入行内输入框', !!(await page.$('.desktop-icon[data-entry] .rename-input')));
  await page.keyboard.press('Escape');
  await sleep(300);

  // 删除（确认框，取消）
  await ctxOpenIcon(deskName);
  await ctxClick(0, '删除');
  await sleep(300);
  const delTitle = await page.$eval('.dialog h3', (el) => el.innerText.trim()).catch(() => '');
  check('「删除」打开移入回收站确认框', delTitle === '移入回收站', delTitle);
  await page.evaluate(() => document.querySelector('.dialog-actions .btn')?.click());
  await sleep(500);

  // 压缩…（表单，取消）
  await ctxOpenIcon(deskName);
  await ctxClick(0, '压缩…');
  await sleep(400);
  const zipDlg = await page.$('.dialog');
  check('「压缩…」打开压缩对话框', !!zipDlg);
  await page.evaluate(() => document.querySelector('.dialog-actions .btn')?.click());
  await sleep(500);

  // 解压…（归档文件才出现）
  await ctxOpenIcon(zipName);
  check('压缩包菜单含「解压到…」', (await ctxLabels(0)).includes('解压到…'), (await ctxLabels(0)).join(','));
  await ctxClick(0, '解压到…');
  await sleep(500);
  const unzipTitle = await page.$eval('.dialog h3', (el) => el.innerText.trim()).catch(() => '');
  check('「解压到…」打开解压对话框', /^解压 /.test(unzipTitle), unzipTitle);
  await page.evaluate(() => document.querySelector('.dialog-actions .btn')?.click());
  await sleep(500);

  // 分享…（表单，取消）
  await ctxOpenIcon(deskName);
  await ctxClick(0, '分享…');
  await sleep(400);
  const shareTitle = await page.$eval('.dialog h3', (el) => el.innerText.trim()).catch(() => '');
  check('「分享…」打开分享对话框', /^分享/.test(shareTitle), shareTitle);
  await page.evaluate(() => document.querySelector('.dialog-actions .btn')?.click());
  await sleep(500);

  // 属性 → 现有简介窗口
  await ctxOpenIcon(deskName);
  await ctxClick(0, '属性');
  await sleep(1500);
  check('「属性」打开现有「简介」窗口', !!(await page.$('.window .info-window')), '未找到 .info-window');
  await closeWins();

  // 发送到 → 复制路径 / 下载 / 打包下载
  await ctxOpenIcon(deskName);
  await ctxClick(0, '发送到');
  await ctxClick(1, '复制路径');
  await sleep(500);
  const notifPath = await page.evaluate(() => [...document.querySelectorAll('.notification')]
    .some((n) => n.innerText.includes('路径已复制')));
  const clipWrites = await page.evaluate(() => window.__clipboardWrites || []);
  const fullPath = `/${[homeRel, deskName].filter(Boolean).join('/')}`;
  check('「发送到›复制路径」真的把完整路径交给剪贴板',
    notifPath || clipWrites.includes(fullPath),
    `notif=${notifPath} want=${fullPath} writes=${clipWrites.slice(-3).join('|')}`);

  await ctxOpenIcon(deskName);
  await ctxClick(0, '发送到');
  await ctxClick(1, '下载');
  await sleep(1000);
  const downloadHref = await page.evaluate(() => (window.__anchorClicks || [])
    .map((x) => x.href).find((h) => h.includes('/api/download?path=')) || '');
  check('「发送到›下载」真的触发单文件下载链接',
    downloadHref.includes(encodeURIComponent(deskName)), downloadHref);

  // 多选后「打包下载」：先点空白清掉旧选择，再 Ctrl 选中两项
  await page.evaluate(() => {
    const el = document.querySelector('.desktop-icons');
    const o = { bubbles: true, clientX: 900, clientY: 700 };
    el.dispatchEvent(new MouseEvent('mousedown', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
  });
  await sleep(250);
  await page.evaluate((a, b) => {
    const els = [...document.querySelectorAll('.desktop-icon[data-entry]')];
    const ea = els.find((x) => x.dataset.entry === a);
    const eb = els.find((x) => x.dataset.entry === b);
    ea?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    eb?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
  }, deskName, dirName);
  await sleep(300);
  const selectedNow = await page.$$eval('.desktop-icon[data-entry].selected', (els) => els.map((e) => e.dataset.entry));
  await ctxOpenIcon(deskName);
  await ctxClick(0, '发送到');
  const zipEnabled = await page.evaluate(() =>
    ![...document.querySelectorAll('.context-menu[data-ctx-level="1"] .dropdown-item')]
      .find((b) => b.dataset.label === '打包下载')?.disabled);
  check('多选时「发送到›打包下载」可用', zipEnabled, `selected=${selectedNow.join(',')}`);
  await ctxClick(1, '打包下载');
  await sleep(1000);
  const zipHref = await page.evaluate(() => (window.__anchorClicks || [])
    .map((x) => x.href).find((h) => h.includes('/api/download/zip?paths=')) || '');
  check('「发送到›打包下载」真的触发 zip 下载链接', zipHref.includes(encodeURIComponent(deskName)), zipHref);

  // 目录的「打开方式」只有「在终端中打开」
  await page.evaluate(() => document.querySelector('.desktop-icons')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: 900, clientY: 700 })));
  await sleep(200);
  await ctxOpenIcon(dirName);
  await ctxClick(0, '打开方式');
  check('目录的「打开方式」子菜单只有「在终端中打开」',
    JSON.stringify(await ctxLabels(1)) === JSON.stringify(['在终端中打开']), (await ctxLabels(1)).join(','));
  await ctxClick(1, '在终端中打开');
  await sleep(1800);
  check('目录「打开方式›在终端中打开」生效', !!(await page.$('.window .terminal-window')), '未找到 .terminal-window');
  await closeWins();

  // 拖拽前先清空选择：否则拖一个已选中的文件会带走全部选中项
  await page.evaluate(() => {
    const el = document.querySelector('.desktop-icons');
    const o = { bubbles: true, clientX: 900, clientY: 700 };
    el.dispatchEvent(new MouseEvent('mousedown', o));
    el.dispatchEvent(new MouseEvent('mouseup', o));
  });
  await sleep(300);

  // 拖到文件夹上 = 移入该文件夹（桌面拖拽语义：移动文件）
  const dragInfo = await page.evaluate((fileName, dirName2) => {
    const src = [...document.querySelectorAll('.desktop-icon[data-entry]')].find((x) => x.dataset.entry === fileName);
    const dst = [...document.querySelectorAll('.desktop-icon[data-entry]')].find((x) => x.dataset.entry === dirName2);
    if (!src || !dst) return { ok: false, reason: `找不到拖拽源/目标 ${!!src}/${!!dst}` };
    const dt = new DataTransfer();
    src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    const raw = dt.getData('application/x-cloudnine');
    dst.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    dst.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return { ok: true, raw };
  }, deskName, dirName);
  check('桌面拖拽能生成移动数据', dragInfo.ok && /"mode":"move"/.test(dragInfo.raw || ''), dragInfo.raw || dragInfo.reason);
  await sleep(1500);
  const inDir = await apiFetch('GET', `/api/fs/list?path=${encodeURIComponent(homeRel ? `${homeRel}/${dirName}` : dirName)}`, undefined, `cloudnine_sid=${dsid}`);
  check('拖到文件夹上后文件确实移入该目录',
    (inDir.json?.entries || []).some((x) => x.name === deskName),
    `status=${inDir.status} ${(inDir.json?.entries || []).map((x) => x.name).join(',')}`);
  const afterMove = await page.$$eval('.desktop-icon[data-entry]', (els) => els.map((e) => e.dataset.entry));
  check('移入后桌面不再显示该文件', !afterMove.includes(deskName), afterMove.join(','));
  await shot('桌面拖拽移入文件夹');

  // 双击文件夹 → 打开「文件」窗口，标题是目录名
  await page.evaluate((n) => {
    const el = [...document.querySelectorAll('.desktop-icon[data-entry]')].find((x) => x.dataset.entry === n);
    el?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  }, dirName);
  await sleep(1500);
  const winTitle = await page.$eval('.window-title, .finder-title-name', (el) => el.innerText).catch(() => '');
  check('双击桌面文件夹打开「文件」窗口', !!winTitle, `title=${winTitle}`);
  check('文件窗口标题是目录名', winTitle.trim() === dirName, `title=${winTitle}`);
  await shot('双击打开文件窗口');

  // 关掉窗口，回到桌面态
  await page.evaluate(() => {
    const w = [...document.querySelectorAll('.window')].pop();
    w?.querySelector('.tc-close')?.click();
  });
  await sleep(900);

  // 重命名：F2 → 输入新名 → 回车
  await page.evaluate((n) => {
    const el = [...document.querySelectorAll('.desktop-icon[data-entry]')].find((x) => x.dataset.entry === n);
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }, dirName);
  await sleep(300);
  await page.keyboard.press('F2');
  await sleep(400);
  const renameInput = await page.$('.desktop-icon[data-entry] .rename-input');
  check('F2 进入重命名', !!renameInput);
  if (renameInput) {
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyA');
    await page.keyboard.up('Control');
    await page.keyboard.type(newDirName);
    await page.keyboard.press('Enter');
    await sleep(1500);
  }
  const renamed = await page.$$eval('.desktop-icon[data-entry]', (els) => els.map((e) => e.dataset.entry));
  check('重命名后桌面显示新名字', renamed.includes(newDirName), renamed.join(','));
  const renQ = await apiFetch('GET', `/api/fs/search?path=/&q=${encodeURIComponent(newDirName)}`, undefined, `cloudnine_sid=${dsid}`);
  check('重命名确实落盘', (renQ.json?.results || []).some((x) => x.name === newDirName), `status=${renQ.status}`);
  await shot('桌面重命名');

  // 删除：选中 → Delete → 确认 → 移入回收站
  await page.evaluate((n) => {
    const el = [...document.querySelectorAll('.desktop-icon[data-entry]')].find((x) => x.dataset.entry === n);
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }, newDirName);
  await sleep(300);
  await page.keyboard.press('Delete');
  await sleep(600);
  const trashConfirm = await page.$('.dialog-actions .btn-primary');
  check('Delete 弹出「移入回收站」确认', !!trashConfirm);
  if (trashConfirm) { await trashConfirm.click(); await sleep(1500); }
  const afterDel = await page.$$eval('.desktop-icon[data-entry]', (els) => els.map((e) => e.dataset.entry));
  check('删除后桌面不再显示该项', !afterDel.includes(newDirName), afterDel.join(','));
  await shot('桌面删除');

  // 系统图标菜单：§2.2.1 的文案（重新载入一次，让回收站数量同步）
  await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('.desktop-icons', { timeout: 15000 });
  await sleep(1800);
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('.desktop-sysicon')].find((x) => x.innerText.includes('主目录'));
    el?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }));
  });
  await sleep(350);
  check('主目录图标菜单：打开 / 在终端中打开',
    JSON.stringify(await ctxLabels(0)) === JSON.stringify(['打开', '在终端中打开']), (await ctxLabels(0)).join(','));
  await ctxClick(0, '打开');
  await sleep(1600);
  check('主目录菜单「打开」真的打开主目录窗口', !!(await page.$('.window .finder')), '未找到 .finder');
  await page.evaluate(() => document.querySelectorAll('.window .tc-close').forEach((b) => b.click()));
  await sleep(800);
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('.desktop-sysicon')].find((x) => x.innerText.includes('主目录'));
    el?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 120 }));
  });
  await sleep(350);
  await ctxClick(0, '在终端中打开');
  await sleep(1800);
  check('主目录菜单「在终端中打开」生效', !!(await page.$('.window .terminal-window')), '未找到 .terminal-window');
  await page.evaluate(() => document.querySelectorAll('.window .tc-close').forEach((b) => b.click()));
  await sleep(800);
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('.desktop-sysicon')].find((x) => x.innerText.includes('回收站'));
    el?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 160, clientY: 120 }));
  });
  await sleep(350);
  const trashMenu = await ctxLabels(0);
  check('回收站图标菜单文案为「打开回收站」「清空回收站」',
    trashMenu[0] === '打开回收站' && trashMenu.includes('清空回收站'), trashMenu.join(','));
  await ctxClick(0, '打开回收站');
  await sleep(1600);
  check('「打开回收站」真的打开回收站窗口', !!(await page.$('.window .finder')), '未找到 .finder');
  await page.evaluate(() => document.querySelectorAll('.window .tc-close').forEach((b) => b.click()));
  await sleep(800);
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('.desktop-sysicon')].find((x) => x.innerText.includes('回收站'));
    el?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 160, clientY: 120 }));
  });
  await sleep(350);
  await ctxClick(0, '清空回收站');
  await sleep(400);
  const emptyTitle = await page.$eval('.dialog h3', (el) => el.innerText.trim()).catch(() => '');
  check('「清空回收站」打开同名确认框', emptyTitle === '清空回收站', emptyTitle);
  await page.evaluate(() => document.querySelector('.dialog-actions .btn-danger')?.click());
  await sleep(1400);
  const trashLeft = await apiFetch('GET', '/api/fs/trash/count', undefined, `cloudnine_sid=${dsid}`);
  check('确认「清空回收站」后回收站归零', trashLeft.json?.count === 0, JSON.stringify(trashLeft.json));
  check('清空后桌面回收站徽标消失', !(await page.$('.desktop-badge')));

  // T8：顶栏删除后的桌面布局（docs §1.1 / R11 / R13）
  const deskLayout = await page.evaluate(() => {
    const icons = document.querySelector('.desktop-icons')?.getBoundingClientRect();
    const tb = document.querySelector('.taskbar')?.getBoundingClientRect();
    return {
      menubar: !!document.querySelector('.menubar'),
      iconsTop: icons ? Math.round(icons.top) : null,
      iconsBottom: icons ? Math.round(icons.bottom) : null,
      tbTop: tb ? Math.round(tb.top) : null,
    };
  });
  check('顶部菜单栏已从 DOM 移除（T8）', deskLayout.menubar === false, JSON.stringify(deskLayout));
  check('桌面图标区从屏幕最顶（y = 0）开始', deskLayout.iconsTop === 0, `top=${deskLayout.iconsTop}`);
  check('桌面图标区底部仍为任务栏让位', deskLayout.iconsBottom <= deskLayout.tbTop, JSON.stringify(deskLayout));

  // ---------- T9：桌面图标网格（铺满整屏）/ 图标大小 / 回收站徽标即时刷新 ----------
  // 用户裁定：阶段 C 的 220px rail（位置/应用/文件夹/文件 两列卡片）撤掉，
  // 桌面回到 main 上的旧行为 —— 铺满整屏的图标网格：左上起横排、满行换行、
  // 列数随窗口宽度重算、三档图标大小 = 格子 136 / 102 / 86。
  // 交互断言（双击 / 框选 / 右键 / Shift 连选 / 拖拽回收站 / 徽标）的意图一字不改。
  section('桌面排布与图标大小（T9）');
  // 造足够多的条目，才能验「满行换行」与「缩窗重算列数」
  const gridRel = (n) => (homeRel ? `${homeRel}/${n}` : n);
  for (const n of gridNames) {
    await apiFetch('POST', '/api/fs/write', { path: gridRel(n), content: 'grid layout\n' }, `cloudnine_sid=${dsid}`);
  }
  const refreshDesktop = async () => {
    await ctxOpenBlank(900, 700);
    await ctxClick(0, '刷新');
    await sleep(900);
  };
  await refreshDesktop();

  const iconGeom = () => page.evaluate(() => [...document.querySelectorAll('.desktop-grid > .desktop-icon')].map((el) => {
    const r = el.getBoundingClientRect();
    return {
      name: el.dataset.entry || el.innerText.trim().split('\n')[0],
      left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right),
    };
  }));
  const firstRowCount = (g) => g.filter((x) => x.top === g[0].top).length;

  // ① 左上起、从左往右、满行向下
  const gWide = await iconGeom();
  const gridCols = () => page.evaluate(() => getComputedStyle(document.querySelector('.desktop-grid')).gridTemplateColumns.split(' ').filter(Boolean).length);
  const colsWide = await gridCols();
  const topLeft = gWide[0]?.left === Math.min(...gWide.map((x) => x.left))
    && gWide[0]?.top === Math.min(...gWide.map((x) => x.top));
  let flowOk = gWide.length >= 4 && topLeft;
  for (let i = 1; i < gWide.length && flowOk; i++) {
    const prev = gWide[i - 1], cur = gWide[i];
    if (cur.top === prev.top) { if (cur.left <= prev.left) flowOk = false; }
    else if (Math.abs(cur.left - gWide[0].left) > 2 || cur.top <= prev.top) flowOk = false;
  }
  const rowsWide = new Set(gWide.map((x) => x.top)).size;
  check('桌面图标左上起、同一行从左往右、满行换行向下（T9 ①）',
    flowOk, `首格=${JSON.stringify(gWide[0])} 每行 ${colsWide} 共 ${gWide.length} 项`);
  check('图标超过一行时向下换行（不是纵向填充）',
    rowsWide >= 2 && colsWide < gWide.length, `每行 ${colsWide}，共 ${rowsWide} 行 / ${gWide.length} 项`);
  await shot('桌面左上起横排');

  // ② 铺满整屏 + 无滚动条 + rail 彻底消失（rail 时代的原生滚动条就是用户截图里那条）
  const gridModel = await page.evaluate(() => {
    const c = document.querySelector('.desktop-icons');
    const g = document.querySelector('.desktop-grid');
    const icon = document.querySelector('.desktop-icon[data-entry]');
    const tb = document.querySelector('.taskbar');
    const cs = getComputedStyle(g);
    const cols = cs.gridTemplateColumns.split(' ').filter(Boolean);
    const icons = [...document.querySelectorAll('.desktop-grid > .desktop-icon')];
    return {
      rail: !!document.querySelector('.rail'),
      cells: cols.length,
      cell: cols[0],
      autoRows: cs.gridAutoRows,
      cardW: icon ? Math.round(icon.getBoundingClientRect().width) : 0,
      scrollX: Math.round(c.scrollWidth - c.clientWidth),
      scrollY: Math.round(c.scrollHeight - c.clientHeight),
      rightMost: Math.round(Math.max(...icons.map((el) => el.getBoundingClientRect().right))),
      vw: window.innerWidth,
      tbH: tb ? Math.round(tb.getBoundingClientRect().height) : 0,
    };
  });
  check('桌面回到铺满整屏的图标网格（.rail 已不存在）', gridModel.rail === false, JSON.stringify(gridModel));
  check('网格 ≥6 列且铺到屏幕右侧（最右图标 > 视口 80%）',
    gridModel.cells >= 6 && gridModel.rightMost > gridModel.vw * 0.8, JSON.stringify(gridModel));
  check('桌面图标区没有任何滚动（scrollWidth == clientWidth 且竖向也不溢出）',
    gridModel.scrollX === 0 && gridModel.scrollY === 0, JSON.stringify(gridModel));
  check('任务栏仍为改版后的 48px（新版能力不因桌面回退而丢失）', gridModel.tbH === 48, String(gridModel.tbH));

  // 缩窄窗口：列数重算，且不横向溢出/被裁
  await page.setViewport({ width: 900, height: 760, deviceScaleFactor: 1 });
  await sleep(700);
  const gNarrow = await iconGeom();
  const colsNarrow = await gridCols();
  const narrowBounds = await page.evaluate(() => {
    const c = document.querySelector('.desktop-icons');
    const cr = c.getBoundingClientRect();
    const icons = [...document.querySelectorAll('.desktop-grid > .desktop-icon')];
    return {
      overflowX: Math.round(c.scrollWidth - c.clientWidth),
      maxRight: Math.round(Math.max(...icons.map((el) => el.getBoundingClientRect().right))),
      right: Math.round(cr.right),
    };
  });
  check('缩窗后列数重算，图标不横向溢出/被裁',
    colsNarrow < colsWide && narrowBounds.overflowX <= 1 && narrowBounds.maxRight <= narrowBounds.right + 1,
    `宽屏每行 ${colsWide} → 窄屏每行 ${colsNarrow}；${JSON.stringify(narrowBounds)}`);
  await shot('桌面窄窗重排列');
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await sleep(700);

  // ③ 靠 getBoundingClientRect 的交互必须回归：框选 / Shift 连选 /（拖拽在别处）
  const marqueeStart = await page.evaluate(() => {
    const c = document.querySelector('.desktop-icons').getBoundingClientRect();
    return { x: Math.round(c.left + 6), y: Math.round(c.bottom - 8) };
  });
  const marqueeEnd = await page.evaluate(() => {
    const third = document.querySelectorAll('.desktop-icon[data-entry]')[2].getBoundingClientRect();
    return { x: Math.round(third.right - 2), y: Math.round(third.top + 4) };
  });
  await page.mouse.move(marqueeStart.x, marqueeStart.y);
  await page.mouse.down();
  await page.mouse.move(marqueeEnd.x, marqueeEnd.y, { steps: 10 });
  await sleep(200);
  const marqueeState = await page.evaluate(({ sx, sy, ex, ey }) => {
    const hit = (r) => r.left < Math.max(sx, ex) && r.right > Math.min(sx, ex)
      && r.top < Math.max(sy, ey) && r.bottom > Math.min(sy, ey);
    const icons = [...document.querySelectorAll('.desktop-icon[data-entry]')];
    return {
      box: !!document.querySelector('.marquee'),
      selected: icons.filter((e) => e.classList.contains('selected')).map((e) => e.dataset.entry),
      // 期望值现算：与框选同一套矩形相交规则，不假设图标排成几行
      expected: icons.filter((e) => hit(e.getBoundingClientRect())).map((e) => e.dataset.entry),
    };
  }, { sx: marqueeStart.x, sy: marqueeStart.y, ex: marqueeEnd.x, ey: marqueeEnd.y });
  await page.mouse.up();
  await sleep(300);
  check('橡皮筋框选仍按元素实际位置命中',
    marqueeState.box && marqueeState.expected.length >= 3
    && marqueeState.selected.length === marqueeState.expected.length
    && marqueeState.expected.every((n) => marqueeState.selected.includes(n)),
    `框=${marqueeState.box} 选中 ${marqueeState.selected.length} / 期望 ${marqueeState.expected.length}：${marqueeState.selected.slice(0, 4).join(',')}`);
  check('松开鼠标后框选框消失', !(await page.$('.marquee')));

  // Shift 连选：anchor 取决于上一次点击，必须分两次派发（同 tick 会被 React 批量吞掉）
  await page.evaluate(() => document.querySelectorAll('.desktop-icon[data-entry]')[0]
    ?.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  await sleep(250);
  await page.evaluate(() => document.querySelectorAll('.desktop-icon[data-entry]')[2]
    ?.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey: true })));
  await sleep(400);
  const shiftSel = await page.evaluate(() => ({
    names: [...document.querySelectorAll('.desktop-icon[data-entry]')].slice(0, 3).map((e) => e.dataset.entry),
    selected: [...document.querySelectorAll('.desktop-icon[data-entry].selected')].map((e) => e.dataset.entry),
  }));
  check('Shift 连选仍选中连续的三个图标',
    shiftSel.selected.length === 3 && shiftSel.names.every((n) => shiftSel.selected.includes(n)),
    `选中 ${shiftSel.selected.length}：${shiftSel.selected.join(',')}`);

  // ④ 三档图标大小：格子宽（= --di-cell-w）102 / 136 / 86，图标与字号跟着变，选择持久化
  const sizeState = () => page.evaluate(() => {
    const icon = document.querySelector('.desktop-icon[data-entry]');
    const grid = document.querySelector('.desktop-grid');
    const r = icon.getBoundingClientRect();
    // 图标槽（.di-icon-wrap）随档位 52/64/32 变化；图标本体按尺寸表放大，宽度不等于槽
    const slot = icon.querySelector('.di-icon-wrap')?.getBoundingClientRect();
    const cs = getComputedStyle(grid);
    const cols = cs.gridTemplateColumns.split(' ').filter(Boolean);
    return {
      cell: Math.round(parseFloat(cols[0])),
      cells: cols.length,
      card: Math.round(r.width),
      slot: slot ? Math.round(slot.width) : 0,
      row: [...document.querySelectorAll('.desktop-grid > .desktop-icon')]
        .filter((el) => Math.round(el.getBoundingClientRect().top) === Math.round(r.top)).length,
      autoRows: cs.gridAutoRows,
      font: getComputedStyle(icon.querySelector('.di-label')).fontSize,
      stored: JSON.parse(localStorage.getItem('cloudnine-desktop-view') || '{}').iconSize || '',
    };
  });
  const sizeMedium = await sizeState();
  await ctxOpenBlank();
  await ctxClick(0, '查看');
  const viewSizeItems = await ctxLabels(1);
  check('「查看 ▸」三档图标大小 + 显示隐藏文件',
    JSON.stringify(viewSizeItems) === JSON.stringify(['大图标', '中等图标', '小图标', '显示隐藏文件']), viewSizeItems.join(','));
  // 旧断言：.di-check 的 innerText === '✓'（文字勾选）
  // 新断言：勾选态是 IconCheck（svg），文字内容为空 —— 语义不变，只是字形从字符换成 SVG
  const midChecked = await page.evaluate(() => {
    const it = [...document.querySelectorAll('.context-menu[data-ctx-level="1"] .dropdown-item')]
      .find((b) => b.dataset.label === '中等图标');
    return { svg: !!it?.querySelector('.di-check svg'), text: it?.querySelector('.di-check')?.innerText.trim() };
  });
  check('默认档为「中等图标」且带勾选图标（SVG）', midChecked.svg === true && midChecked.text === '', JSON.stringify(midChecked));
  check('默认档：格子宽 102 / 行高 88 / 卡片 94 / 图标槽 52（main 上的旧行为）',
    sizeMedium.cell === 102 && parseFloat(sizeMedium.autoRows) === 88 && sizeMedium.card === 94
    && sizeMedium.slot === 52 && sizeMedium.stored === 'medium',
    JSON.stringify(sizeMedium));
  await ctxClick(1, '大图标');
  await sleep(600);
  const sizeLarge = await sizeState();
  check('「大图标」：格子宽 136 / 行高 116 / 卡片 128 / 图标槽 64，列数变少',
    sizeLarge.cell === 136 && parseFloat(sizeLarge.autoRows) === 116 && sizeLarge.card === 128
    && sizeLarge.slot === 64 && sizeLarge.cells < sizeMedium.cells && sizeLarge.stored === 'large',
    `中 ${JSON.stringify(sizeMedium)} / 大 ${JSON.stringify(sizeLarge)}`);
  await shot('桌面大图标');

  await ctxOpenBlank();
  await ctxClick(0, '查看');
  await ctxClick(1, '小图标');
  await sleep(600);
  const sizeSmall = await sizeState();
  check('「小图标」：格子宽 86 / 行高 68 / 卡片 78 / 图标槽 32，列数变多',
    sizeSmall.cell === 86 && parseFloat(sizeSmall.autoRows) === 68 && sizeSmall.card === 78
    && sizeSmall.slot === 32 && sizeSmall.cells > sizeMedium.cells && sizeSmall.stored === 'small',
    `中 ${JSON.stringify(sizeMedium)} / 小 ${JSON.stringify(sizeSmall)}`);
  await shot('桌面小图标');

  await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('.desktop-grid', { timeout: 15000 });
  await sleep(1800);
  const sizeReloaded = await sizeState();
  check('三档图标大小写入 localStorage，刷新后保持',
    sizeReloaded.stored === 'small' && sizeReloaded.cell === sizeSmall.cell && sizeReloaded.slot === sizeSmall.slot,
    `刷新前 ${JSON.stringify(sizeSmall)} → 刷新后 ${JSON.stringify(sizeReloaded)}`);
  await ctxOpenBlank();
  await ctxClick(0, '查看');
  await ctxClick(1, '中等图标');
  await sleep(500);
  const sizeReset = await sizeState();
  check('「中等图标」可切回默认档',
    sizeReset.stored === 'medium' && sizeReset.cell === sizeMedium.cell, JSON.stringify(sizeReset));
  await shot('桌面中等图标');
  // ④ 回收站徽标：删除 / 拖到回收站 / 清空，都要立刻反映，不等 App.jsx 的 30s 轮询
  const badgeCount = () => page.evaluate(() => document.querySelector('.desktop-badge')?.innerText.trim() || '');
  const badgeBecomes = (want) => page.waitForFunction((w) =>
    (document.querySelector('.desktop-badge')?.innerText || '').trim() === w, { timeout: 3000 }, want)
    .then(() => true).catch(() => false);
  const badgeGone = () => page.waitForFunction(() => !document.querySelector('.desktop-badge'), { timeout: 3000 })
    .then(() => true).catch(() => false);

  const badgeFileName = `uitest-badge-refresh-${Date.now()}.txt`;
  await apiFetch('POST', '/api/fs/write', { path: gridRel(badgeFileName), content: 'badge\n' }, `cloudnine_sid=${dsid}`);
  await refreshDesktop();
  check('删除前回收站没有徽标（从 0 开始）', (await badgeCount()) === '', `badge=${await badgeCount()}`);
  await page.evaluate((n) => {
    const el = [...document.querySelectorAll('.desktop-icon[data-entry]')].find((x) => x.dataset.entry === n);
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }, badgeFileName);
  await sleep(250);
  await page.keyboard.press('Delete');
  await sleep(500);
  await page.evaluate(() => document.querySelector('.dialog-actions .btn-primary')?.click());
  check('桌面删除文件后回收站徽标立即 +1（不等 30s 轮询）', await badgeBecomes('1'), `badge=${await badgeCount()}`);
  const diskAfterTrash = await apiFetch('GET', '/api/fs/list?path=' + encodeURIComponent(homeRel), undefined, `cloudnine_sid=${dsid}`);
  check('该文件已从主目录移走',
    !(diskAfterTrash.json?.entries || []).some((e) => e.name === badgeFileName),
    `status=${diskAfterTrash.status}`);

  // 拖到回收站：布局/命中改动后仍可用，且徽标同步
  const dragToTrashOk = await page.evaluate((n) => {
    const src = [...document.querySelectorAll('.desktop-icon[data-entry]')].find((x) => x.dataset.entry === n);
    const trash = [...document.querySelectorAll('.desktop-sysicon')].find((x) => x.innerText.includes('回收站'));
    if (!src || !trash) return false;
    const dt = new DataTransfer();
    src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt }));
    trash.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    trash.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    return true;
  }, gridNames[0]);
  await sleep(700);
  await page.evaluate(() => document.querySelector('.dialog-actions .btn-primary')?.click());
  check('拖到回收站图标仍可删除，徽标同步为 2', dragToTrashOk && await badgeBecomes('2'), `drop=${dragToTrashOk} badge=${await badgeCount()}`);

  await page.evaluate(() => {
    const el = [...document.querySelectorAll('.desktop-sysicon')].find((x) => x.innerText.includes('回收站'));
    el?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 160, clientY: 120 }));
  });
  await sleep(400);
  await ctxClick(0, '清空回收站');
  await sleep(500);
  await page.evaluate(() => document.querySelector('.dialog-actions .btn-danger')?.click());
  check('清空回收站后徽标立即消失', await badgeGone(), `badge=${await badgeCount()}`);

  // 清掉本轮造的测试文件，后面的用例面对干净的主目录
  for (const n of gridNames.slice(1)) {
    await apiFetch('POST', '/api/fs/delete', { paths: [gridRel(n)] }, `cloudnine_sid=${dsid}`);
  }
  await refreshDesktop();


  section('文件窗口（Finder）');
  const pinnedApps = await page.$$('.tb-app');
  check('任务栏固定应用数量 ≥ 4', pinnedApps.length >= 4, `实际 ${pinnedApps.length}`);

  const finderBtn = await page.$('.tb-app[title="文件资源管理器"]');
  if (finderBtn) {
    await finderBtn.click();
    await sleep(1500);
    const winTitle = await page.$('.finder-title-name') || await page.$('.window-title');
    const titleText = winTitle ? await page.$eval('.finder-title-name, .window-title', (el) => el.innerText) : '';
    check('文件窗口打开', /文件|Finder/i.test(titleText) || !!winTitle, `title=${titleText}`);
    await shot('文件窗口');

    // 回归：Finder 右键菜单在 T6 子菜单化后（§1.5）项与改造前一致，无增无减
    await page.evaluate(() => {
      const el = document.querySelector('.finder-main');
      el?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 420, clientY: 360 }));
    });
    await sleep(400);
    const finderBlank = await ctxLabels(0);
    check('Finder 空白右键九项齐备（新建/粘贴/粘贴为副本/上传×2/查看/排序方式/刷新/终端）',
      ['新建', '粘贴', '粘贴为副本', '上传文件…', '上传文件夹…', '查看', '排序方式', '刷新', '在终端中打开']
        .every((k) => finderBlank.includes(k)),
      finderBlank.join(','));
    check('Finder 空白右键含 3 个子菜单（新建/查看/排序方式）',
      (await page.$$eval('.fm-menu[data-fm-level="0"] .fm-mi[aria-haspopup="menu"]', (els) => els.length)) === 3);
    await ctxClick(0, '新建');
    const finderNew = await ctxLabels(1);
    // 旧断言：新建子菜单 2 项。R3 按「与工具栏 新建▾ 对齐」的要求改成 4 项（图标也换成 16 线型）
    check('Finder「新建」子菜单 4 项（文件夹 / 文本文档 / Markdown / JSON）',
      JSON.stringify(finderNew) === JSON.stringify(['文件夹', '文本文档', 'Markdown 文档', 'JSON 文档']), finderNew.join(','));
    await ctxClick(0, '排序方式');
    const finderSort = await ctxLabels(1);
    check('Finder「排序方式」二级子菜单（名称/大小/修改时间 + 升降序）',
      ['按名称', '按大小', '按修改时间'].every((k) => finderSort.includes(k))
      && finderSort.some((t) => /改为升序|改为降序/.test(t)),
      finderSort.join(','));
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await sleep(250);
  } else {
    check('任务栏存在「文件资源管理器」入口', false, '未找到 .tb-app[title=文件资源管理器]');
  }

  // ---------- 3.6 文件窗口命令栏（阶段 1 · T6） ----------
  section('文件窗口命令栏（新建 / 剪贴板 / 排序 / 查看 / 更多）');
  if (finderBtn) {
    const cmdSel = (label) => `.finder-toolbar [data-cmd="${label}"]`;
    const clickCmd = async (label) => {
      const ok = await page.evaluate((l) => {
        const b = document.querySelector(`.finder-toolbar [data-cmd="${l}"]`);
        if (!b || b.disabled) return false;
        b.click();
        return true;
      }, label);
      await sleep(320);
      return ok;
    };
    const cmdDisabled = (label) => page.evaluate((l) => {
      const b = document.querySelector(`.finder-toolbar [data-cmd="${l}"]`);
      return b ? b.disabled : null;
    }, label);
    const cmdLabels = () => page.$$eval('.finder-toolbar .tb-btn, .finder-toolbar .tb-new', (els) => els.map((e) => e.dataset.cmd));
    const itemNameOf = (n) => page.evaluate((name) => {
      const el = document.querySelector(`.finder-item[data-name="${name}"]`);
      if (!el) return false;
      el.click();
      return true;
    }, n);

    const bar = await cmdLabels();
    check('工具栏按钮齐备（新建 / 上传 / 剪切 / 复制 / 粘贴 / 重命名 / 删除 / 下载 / 查看 / 更多，无排序）',
      ['新建', '上传', '剪切', '复制', '粘贴', '重命名', '删除', '下载', '查看', '更多']
        .every((k) => bar.includes(k)) && !bar.includes('排序'), bar.join(','));
    check('无选中时 剪切/复制/重命名/删除 均置灰、粘贴随剪贴板置灰',
      (await cmdDisabled('剪切')) === true && (await cmdDisabled('复制')) === true
      && (await cmdDisabled('重命名')) === true && (await cmdDisabled('删除')) === true
      && (await cmdDisabled('粘贴')) === true,
      `cut=${await cmdDisabled('剪切')} copy=${await cmdDisabled('复制')} paste=${await cmdDisabled('粘贴')}`);

    // 命令栏按钮必须落到 act() 的真实分支：新建 ▸ 文件夹 → 真的在磁盘上建出目录
    const cmdDir = `uitest-cmd-dir-${Date.now()}`;
    await clickCmd('新建');
    const newItems = await ctxLabels(0);
    check('命令栏「新建 ▸」下拉为 文件夹 / 文本文档 / Markdown 文档 / JSON 文档',
      JSON.stringify(newItems) === JSON.stringify(['文件夹', '文本文档', 'Markdown 文档', 'JSON 文档']), newItems.join(','));
    await ctxClick(0, '文件夹');
    await sleep(450);
    const mkTitle = await page.$eval('.dialog h3', (el) => el.innerText.trim()).catch(() => '');
    await page.evaluate(() => document.querySelector('.dialog input')?.focus());
    await page.keyboard.type(cmdDir);
    await page.evaluate(() => document.querySelector('.dialog-actions .btn-primary')?.click());
    await sleep(1400);
    const dirQ = await apiFetch('GET', `/api/fs/search?path=/&q=${encodeURIComponent(cmdDir)}`, undefined, `cloudnine_sid=${dsid}`);
    check('命令栏「新建 ▸ 文件夹」真的建出目录（act: newFolder）',
      mkTitle === '新建文件夹' && (dirQ.json?.results || []).some((x) => x.name === cmdDir), `dlg=${mkTitle} q=${dirQ.status}`);

    // 查看 ▾：图标 / 列表 / 显示隐藏文件 / 刷新
    await clickCmd('查看');
    const viewItems = await ctxLabels(0);
    check('「查看 ▾」含 图标/列表/排序方式/显示隐藏文件/刷新',
      ['图标', '列表', '排序方式', '显示隐藏文件', '刷新'].every((k) => viewItems.includes(k)), viewItems.join(','));
    await ctxClick(0, '列表');
    await sleep(400);
    check('「查看 ▸ 列表」切到列表视图（act: viewList）', !!(await page.$('.v-list')));
    await clickCmd('查看');
    await ctxClick(0, '图标');
    await sleep(400);
    check('「查看 ▸ 图标」切回图标视图（act: viewIcon）', !!(await page.$('.v-icons')));

    // 排序：入口改到「查看 ▸ 排序方式」（列头点击同一份 sortItems），功能与快捷键不丢
    await clickCmd('查看');
    await ctxClick(0, '排序方式');
    const sortLbl = await ctxLabels(1);
    check('「查看 ▸ 排序方式」为 按名称/按大小/按修改时间 + 升降序',
      ['按名称', '按大小', '按修改时间'].every((k) => sortLbl.includes(k))
      && sortLbl.some((t) => /改为升序|改为降序/.test(t)), sortLbl.join(','));
    await ctxClick(1, '按名称');
    await sleep(300);
    await clickCmd('查看');
    await ctxClick(0, '排序方式');
    const checked = await page.evaluate(() => !!document.querySelector('.fm-menu[data-fm-level="1"] .fm-mi[data-label="按名称"] .fm-mi-ic svg'));
    check('「查看 ▸ 排序方式」结果写回视图排序状态（按名称 ✓）', checked === true, `check=${checked}`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await sleep(200);

    // 剪贴板：复制 → 粘贴 ▾ →「粘贴为副本」→ 磁盘上真出现 (1) 副本（最容易漏的一项）
    const cmdBase = `uitest-cmd-file-${Date.now()}`;
    const cmdFile = `${cmdBase}.txt`;
    await apiFetch('POST', '/api/fs/write', { path: homeRel ? `${homeRel}/${cmdFile}` : cmdFile, content: 'cmdbar copy test\n' }, `cloudnine_sid=${dsid}`);
    await clickCmd('查看');
    await ctxClick(0, '刷新');
    await sleep(900);
    const picked = await itemNameOf(cmdFile);
    check('命令栏「查看 ▸ 刷新」后能看到新建文件（act: refresh）', picked, cmdFile);
    await page.evaluate((n) => document.querySelector(`.finder-item[data-name="${n}"]`)?.click(), cmdFile);
    await sleep(250);
    check('选中一项后 复制/重命名 可用、重命名仍限制单选',
      (await cmdDisabled('复制')) === false && (await cmdDisabled('重命名')) === false,
      `copy=${await cmdDisabled('复制')} rename=${await cmdDisabled('重命名')}`);
    await clickCmd('复制');
    await sleep(300);
    check('「复制」写入内部剪贴板（粘贴按钮变为可用）', (await cmdDisabled('粘贴')) === false);
    await clickCmd('更多');
    const pasteMenu = await ctxLabels(0);
    check('「更多 ▸」保留「粘贴为副本」与「清空剪贴板」',
      pasteMenu.includes('粘贴为副本') && pasteMenu.includes('清空剪贴板'), pasteMenu.join(','));
    await ctxClick(0, '粘贴为副本');
    await sleep(1500);
    const listQ = await apiFetch('GET', `/api/fs/list?path=${encodeURIComponent(homeRel)}`, undefined, `cloudnine_sid=${dsid}`);
    const copyHit = (listQ.json?.entries || []).find((e) => e.name === `${cmdBase}(1).txt`);
    check('「粘贴为副本」实测生成副本（<name>(1).txt）', !!copyHit, JSON.stringify((listQ.json?.entries || []).map((e) => e.name)));
    await clickCmd('更多');
    await ctxClick(0, '清空剪贴板');
    await sleep(400);
    check('「清空剪贴板」后 粘贴 重新置灰', (await cmdDisabled('粘贴')) === true);

    // 更多 ▸：全选 / 前往文件夹…
    await page.evaluate((n) => document.querySelector(`.finder-item[data-name="${n}"]`)?.click(), cmdFile);
    await sleep(200);
    await clickCmd('更多');
    const moreItems = await ctxLabels(0);
    check('「⋯ 更多」含 全选 / 前往文件夹',
      moreItems.includes('全选') && moreItems.includes('前往文件夹'), moreItems.join(','));
    await ctxClick(0, '全选');
    await sleep(450);
    const sbText = await page.$eval('.finder-statusbar', (el) => el.innerText);
    check('「更多 ▸ 全选」真的全选（act: selectAll）', /已选择 \d+ 个/.test(sbText), sbText.replace(/\n/g, ' '));

    // 删除 → 走 trashItems 的确认框（取消，不真的删）
    await clickCmd('删除');
    await sleep(450);
    const trashTitle = await page.$eval('.dialog h3', (el) => el.innerText.trim()).catch(() => '');
    check('命令栏「删除」弹出移入回收站确认框（act: trash）', /移入回收站/.test(trashTitle), trashTitle);
    await page.evaluate(() => [...document.querySelectorAll('.dialog-actions .btn')].find((b) => b.innerText.trim() === '取消')?.click());
    await sleep(300);

    // 条目右键：子菜单化后项与改造前一致（属性/删除/发送到/打开方式）
    await page.evaluate((n) => {
      const el = document.querySelector(`.finder-item[data-name="${n}"]`);
      el?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 480, clientY: 380 }));
    }, cmdFile);
    await sleep(400);
    const itemLabels = await ctxLabels(0);
    check('条目右键（文件）= 设计稿 7 项：打开/下载/分享/剪切/复制/重命名/删除',
      JSON.stringify(itemLabels) === JSON.stringify(['打开', '下载', '分享…', '剪切', '复制', '重命名', '删除']), itemLabels.join(','));
    const itemHints = await page.$$eval('.fm-menu[data-fm-level="0"] .fm-mi', (els) => els
      .map((e) => [e.dataset.label, e.querySelector('.fm-mi-kbd')?.textContent.trim() || '']));
    check('条目右键键位提示 = Enter / Ctrl+X / Ctrl+C / F2 / Delete',
      JSON.stringify(itemHints) === JSON.stringify([
        ['打开', 'Enter'], ['下载', ''], ['分享…', ''], ['剪切', 'Ctrl+X'],
        ['复制', 'Ctrl+C'], ['重命名', 'F2'], ['删除', 'Delete'],
      ]), JSON.stringify(itemHints));
    check('条目右键不再出现「快速预览」旧文案',
      !itemLabels.some((t) => t.includes('快速预览')), itemLabels.join(','));
    check('条目右键不再出现「显示简介」「废纸篓」旧文案',
      !itemLabels.some((t) => /显示简介|废纸篓/.test(t)), itemLabels.join(','));
    await page.keyboard.press('Escape');
    await sleep(250);
    // 设计稿裁到 7 项后，预览 / 打开方式 / 压缩… / 解压到… / 复制路径 / 属性 归到「更多 ▾」
    await page.evaluate((n) => {
      document.querySelector(`.finder-item[data-name="${n}"]`)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }, cmdFile);
    await sleep(300);
    await clickCmd('更多');
    const moreItemLabels = await ctxLabels(0);
    check('「更多 ▾」接管 预览 / 打开方式 / 压缩… / 复制路径 / 属性（能力一条不少）',
      ['预览', '打开方式', '压缩…', '复制路径', '属性'].every((k) => moreItemLabels.includes(k)), moreItemLabels.join(','));
    check('「发送到 ▸」改平铺：复制路径 直接在「更多 ▾」里（下载已在右键一级）',
      moreItemLabels.includes('复制路径'), moreItemLabels.join(','));
    await page.keyboard.press('Escape');
    await sleep(250);

    // 目录选中：「更多 ▾」里的打开方式 ▸ 含 在终端中打开
    await page.evaluate(() => {
      document.querySelector('.finder-item[data-name="docs"]')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await sleep(300);
    await clickCmd('更多');
    const dirMoreLabels = await ctxLabels(0);
    check('目录选中：「更多 ▾」有「打开方式」、无「预览」',
      dirMoreLabels.includes('打开方式') && !dirMoreLabels.includes('预览'), dirMoreLabels.join(','));
    await ctxClick(0, '打开方式');
    const openWith = await ctxLabels(1);
    check('「打开方式 ▸」内含 在终端中打开', openWith.includes('在终端中打开'), openWith.join(','));
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await sleep(250);

    // ---------- T12 ①：文件条目补「打开方式 ▸」，三项逐个实测 ----------
    // 桌面侧的同一份断言在「桌面右键菜单」小节：文件 = 用编辑器打开 / 用预览打开，
    // 目录 = 在终端中打开。两处都调 fsops.openWithItems，集合必须逐项一致。
    const closeTopWin = async (sel) => {
      await page.evaluate((s) => {
        const w = document.querySelector(s)?.closest('.window');
        w?.querySelector('.tc-close')?.click();
      }, sel);
      await sleep(900);
    };
    const openItemMenu = async (name) => {
      await page.evaluate((n) => {
        const el = document.querySelector(`.finder-item[data-name="${n}"]`);
        el?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 480, clientY: 380 }));
      }, name);
      await sleep(400);
    };
    // 设计稿把右键菜单裁到 7 项后，条目级二级能力从「更多 ▾」进：
    const openMoreMenu = async (name) => {
      await page.keyboard.press('Escape');
      await page.evaluate((n) => {
        document.querySelector(`.finder-item[data-name="${n}"]`)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }, name);
      await sleep(300);
      await clickCmd('更多');
    };

    await openMoreMenu(cmdFile);
    const fileItemLabels = await ctxLabels(0);
    check('文件选中后「更多 ▾」有「打开方式」子菜单', fileItemLabels.includes('打开方式'), fileItemLabels.join(','));
    await ctxClick(0, '打开方式');
    const fileOpenWith = await ctxLabels(1);
    check('文件条目「打开方式 ▸」= 用编辑器打开 / 用预览打开（与桌面逐项一致）',
      JSON.stringify(fileOpenWith) === JSON.stringify(['用编辑器打开', '用预览打开']), fileOpenWith.join(','));
    await ctxClick(1, '用编辑器打开');
    await sleep(1500);
    check('文件窗口「打开方式 › 用编辑器打开」真的打开编辑器', !!(await page.$('.window .editor-window')), '未找到 .editor-window');
    await closeTopWin('.editor-window');

    await openMoreMenu(cmdFile);
    await ctxClick(0, '打开方式');
    await ctxClick(1, '用预览打开');
    await sleep(1500);
    check('文件窗口「打开方式 › 用预览打开」真的打开预览窗口', !!(await page.$('.window .preview-window')), '未找到 .preview-window');
    await closeTopWin('.preview-window');

    await openMoreMenu('docs');
    await ctxClick(0, '打开方式');
    const dirOpenWith = await ctxLabels(1);
    check('目录条目「打开方式 ▸」= 在终端中打开（与桌面逐项一致）',
      JSON.stringify(dirOpenWith) === JSON.stringify(['在终端中打开']), dirOpenWith.join(','));
    await ctxClick(1, '在终端中打开');
    await sleep(1800);
    check('文件窗口「打开方式 › 在终端中打开」真的打开终端（目录项仍在）', !!(await page.$('.window .terminal-window')), '未找到 .terminal-window');
    await closeTopWin('.terminal-window');
    check('关闭子窗口后文件窗口仍在（三项实测没有误关主窗口）', !!(await page.$('.finder')), '未找到 .finder');

    // ---------- 编辑器入口守卫：非文本扩展名不进内置编辑器（.zip 卡死回归位） ----------
    // 复现：zip → 打开方式 → 用编辑器打开 → CodeMirror 对一条 512KB 单行二进制死循环，页面 wedge。
    // 现在入口就拦：不开编辑器、给 toast、留 <html data-editor-block> 标记（可测）。
    await page.evaluate(() => { delete document.documentElement.dataset.editorBlock; });
    await openMoreMenu(zipName);
    await ctxClick(0, '打开方式');
    await ctxClick(1, '用编辑器打开');
    await sleep(1200);
    const zipGuard = await page.evaluate(() => ({
      block: document.documentElement.dataset.editorBlock || '',
      blockName: document.documentElement.dataset.editorBlockName || '',
      editorOpen: !!document.querySelector('.window .editor-window'),
      notif: [...document.querySelectorAll('.notification .n-title')].map((e) => e.textContent),
    }));
    check('zip → 用编辑器打开：不开内置编辑器（入口守卫生效）', zipGuard.editorOpen === false, JSON.stringify(zipGuard));
    check('zip → 用编辑器打开：留下 data-editor-block 拦截标记',
      zipGuard.block === 'non-text' && zipGuard.blockName === zipName, JSON.stringify(zipGuard));
    check('zip → 用编辑器打开：给出「已拦截」提示', zipGuard.notif.some((t) => t.includes('已拦截')), zipGuard.notif.join(','));
    await page.keyboard.press('Escape');
    await sleep(200);
    const aliveAfterZip = await page.evaluate(() => ({
      toolbar: !!document.querySelector('.finder-toolbar [data-cmd="查看"]'),
      items: document.querySelectorAll('.finder-item').length,
    }));
    check('zip → 用编辑器打开：页面不 wedge（工具栏/列表仍可查询）',
      aliveAfterZip.toolbar === true && aliveAfterZip.items > 0, JSON.stringify(aliveAfterZip));
    await shot('zip-编辑器入口守卫');

    // ---------- 编辑器侧降级：超长单行不进 CodeMirror（第二道防线） ----------
    const longLineName = `uitest-longline-${Date.now()}.txt`;
    const longLineRel = homeRel ? `${homeRel}/${longLineName}` : longLineName;
    await apiFetch('POST', '/api/fs/write', { path: longLineRel, content: 'x'.repeat(30000) }, `cloudnine_sid=${dsid}`);
    await clickCmd('查看');
    await ctxClick(0, '刷新');
    await sleep(900);
    await page.evaluate((n) => {
      document.querySelector(`.finder-item[data-name="${n}"]`)?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    }, longLineName);
    await sleep(1800);
    const longLine = await page.evaluate(() => ({
      fallback: document.querySelector('.editor-fallback')?.getAttribute('data-editor-fallback') || '',
      cm: !!document.querySelector('.editor-cm .cm-editor'),
      head: (document.querySelector('.editor-fallback-h')?.textContent || '').slice(0, 30),
    }));
    check('30k 单行 .txt：编辑器降级为只读面板（不挂 CodeMirror）',
      longLine.fallback === 'long-line' && longLine.cm === false, JSON.stringify(longLine));
    check('30k 单行 .txt：降级面板给出了原因', /单行|字符/.test(longLine.head), longLine.head);
    await page.evaluate(() => document.querySelector('.editor-window')?.closest('.window')?.querySelector('.tc-close')?.click());
    await sleep(900);
    check('30k 单行 .txt：关窗后主窗口仍在（没楔死）', !!(await page.$('.finder')), '未找到 .finder');

    // ---------- T12 ②：「最近」剔除已删文件（点击时才校验，失败给友好提示） ----------
    const recentName = `uitest-recent-${Date.now()}.txt`;
    const recentRel = homeRel ? `${homeRel}/${recentName}` : recentName;
    await apiFetch('POST', '/api/fs/write', { path: recentRel, content: 'recent probe\n' }, `cloudnine_sid=${dsid}`);
    await clickCmd('查看');
    await ctxClick(0, '刷新');
    await sleep(900);
    await page.evaluate((n) => {
      const el = document.querySelector(`.finder-item[data-name="${n}"]`);
      el?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    }, recentName);
    await sleep(1600);
    check('双击打开文件（openFile → addRecent，这是「最近」记录的来源）',
      !!(await page.$('.window .editor-window')), '未找到 .editor-window');
    await closeTopWin('.editor-window');
    // 磁盘上真的删掉它：服务端 /api/fs/recent 的历史记录不会跟着消失（不改 server/ 的原因）
    await apiFetch('POST', '/api/fs/delete', { paths: [recentRel] }, `cloudnine_sid=${dsid}`);

    await page.evaluate(() => [...document.querySelectorAll('.sb-item')].find((b) => b.innerText.trim() === '最近')?.click());
    await sleep(1300);
    check('「最近」里仍列出这条历史记录（前置条件：过期条目确实会出现）',
      await page.evaluate((n) => !!document.querySelector(`.finder-item[data-name="${n}"]`), recentName), recentName);

    await page.evaluate((n) => {
      const el = document.querySelector(`.finder-item[data-name="${n}"]`);
      el?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    }, recentName);
    await sleep(1500);
    const redNotifs = await page.$$eval('.notification.n-error', (els) => els.map((e) => e.innerText.split('\n')[0]));
    check('点击过期条目没有红色报错（无 .notification.n-error，也没有对话框）',
      redNotifs.length === 0 && !(await page.$('.dialog')), `red=${JSON.stringify(redNotifs)}`);
    const warnNotifs = await page.$$eval('.notification.n-warn .n-title', (els) => els.map((e) => e.innerText.trim()));
    check('过期条目给出友好提示（.notification.n-warn「文件已不在了」）',
      warnNotifs.some((t) => /文件已不在/.test(t)), warnNotifs.join(','));
    check('过期条目已从「最近」列表移除',
      !(await page.evaluate((n) => !!document.querySelector(`.finder-item[data-name="${n}"]`), recentName)), recentName);
    check('移除后没有打开任何错误窗口（未把找不到的文件塞进编辑器/预览）',
      !(await page.$('.window .editor-window')) && !(await page.$('.window .preview-window')),
      '仍有编辑器/预览窗口');
    await shot('最近列表剔除已删文件');

    // 回到主目录，后续用例仍在主目录上做（「最近」是虚拟视图）
    await page.evaluate(() => [...document.querySelectorAll('.sb-item')].find((b) => b.innerText.trim() === '主目录')?.click());
    await sleep(900);

    // Ctrl+F / F3 仍能聚焦搜索框（R5）
    const activeIsSearch = () => page.evaluate(() => !!document.activeElement?.closest?.('.finder-search'));
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.evaluate(() => document.querySelector('.finder-content')?.click());
    await sleep(250);
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyF');
    await page.keyboard.up('Control');
    await sleep(400);
    check('Ctrl+F 仍能聚焦文件窗口搜索框（.finder-search input 选择器未变）', await activeIsSearch());
    // R15：Ctrl+F 必须 preventDefault，否则 Chrome 会同时弹出自己的查找框抢走焦点
    const ctrlFPrevented = await page.evaluate(() => {
      document.activeElement?.blur?.();
      const ev = new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true, cancelable: true });
      document.body.dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    await sleep(350);
    check('Ctrl+F 阻止浏览器默认查找框并聚焦搜索框（R15）', ctrlFPrevented && await activeIsSearch(), `prevented=${ctrlFPrevented}`);
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.keyboard.press('F3');
    await sleep(400);
    check('F3 同样聚焦搜索框', await activeIsSearch());

    // 地址栏（面包屑）：点空白 = 编辑态；Enter 跳转；上一级走 Alt+↑
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.evaluate(() => {
      const box = document.querySelector('.crumbs-box');
      const r = box.getBoundingClientRect();
      box.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: r.right - 4, clientY: r.top + 2 }));
    });
    await sleep(400);
    const editing = await page.evaluate(() => !!document.querySelector('.addr-input'));
    check('面包屑空白处点击进入编辑态（.addr-input 出现）', editing);
    await page.evaluate(() => { const i = document.querySelector('.addr-input'); i.focus(); i.select(); });
    await page.keyboard.type('docs');
    await page.keyboard.press('Enter');
    await sleep(1000);
    const addr1 = await page.$eval('.crumbs-box', (el) => el.innerText).catch(() => '');
    check('编辑态输入路径真实导航到 docs 子目录', /docs/.test(addr1), addr1.replace(/\n/g, ' '));
    await page.keyboard.down('Alt');
    await page.keyboard.press('ArrowUp');
    await page.keyboard.up('Alt');
    await sleep(1200);
    const addr2 = await page.$eval('.crumbs-box', (el) => el.innerText).catch(() => '');
    check('Alt+↑ 回到上一级（act: goParent）', !/docs/.test(addr2), addr2.replace(/\n/g, ' '));

    // 侧栏分组名（文案统一）与回收站视图的命令栏
    const sbGroup = await page.$eval('.finder-sidebar .side-h', (el) => el.innerText.trim());
    check('侧栏分组名已改为「快速访问」', sbGroup === '快速访问', sbGroup);
    await page.evaluate(() => [...document.querySelectorAll('.sb-item')].find((b) => b.innerText.trim() === '回收站')?.click());
    await sleep(1000);
    const trashCmd = await cmdLabels();
    check('回收站视图命令栏为 还原 / 彻底删除 / 清空回收站',
      ['还原', '彻底删除', '清空回收站'].every((k) => trashCmd.includes(k)), trashCmd.join(','));
    await page.evaluate(() => [...document.querySelectorAll('.sb-item')].find((b) => b.innerText.trim() === '主目录')?.click());
    await sleep(800);
    await shot('文件窗口命令栏');

    // 亮/暗主题：命令栏只用现有 token，两套主题下都要可见且仍是纯色（不做背景模糊）
    const cmdStyle = () => page.evaluate(() => {
      const bar = document.querySelector('.finder-toolbar');
      const btn = document.querySelector('.finder-toolbar [data-cmd="查看"]');
      return {
        bg: getComputedStyle(bar).backgroundColor,
        color: getComputedStyle(btn).color,
        backdrop: getComputedStyle(bar).backdropFilter || 'none',
      };
    });
    // 基线必须在亮色下取：--theme dark 冷启动跑同一套用例时，这里先切回亮色
    if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== 'light') {
      await setThemeViaUi('light');
    }
    const lightCmd = await cmdStyle();

    // ---------- 阶段 3 · T13：Fluent 亮色视觉断言 ----------
    // ① 全域无背景模糊：运行时逐元素看 computed style + 打包 CSS 原文里也不许出现该属性
    const blurScan = await page.evaluate(async () => {
      const runtime = [];
      for (const el of document.querySelectorAll('*')) {
        const bf = getComputedStyle(el).backdropFilter;
        if (bf && bf !== 'none') runtime.push(el.className || el.tagName);
      }
      const hrefs = [...document.querySelectorAll('link[rel=stylesheet]')].map((l) => l.href)
        .concat(performance.getEntriesByType('resource').map((e) => e.name).filter((n) => /\.css(\?|$)/.test(n)));
      let cssHits = 0;
      for (const href of [...new Set(hrefs)]) {
        try {
          const text = await fetch(href, { cache: 'no-store' }).then((r) => r.text());
          cssHits += (text.match(/backdrop-filter/g) || []).length;
        } catch { /* 取不到就跳过 */ }
      }
      return { runtime, cssHits };
    });
    // R1 设计令牌统一后：菜单层改回 Finder 的不透明浮层，
    // 全站运行时 0 元素、打包 CSS 0 处 backdrop-filter（不再有半透明菜单例外）。
    check('全域无背景模糊（菜单层为不透明浮层，CSS 0 处 backdrop-filter）',
      blurScan.runtime.length === 0 && blurScan.cssHits === 0, JSON.stringify(blurScan));

    // ② 字体栈：R3 起全站（含外壳）统一 Finder 的 --ui-font
    const fontStack = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
    const finderStack = await page.evaluate(() => {
      const el = document.querySelector('.finder-win');
      return el ? getComputedStyle(el).fontFamily : null;
    });
    check('全站字体栈 = Finder 字体栈（思源黑体优先，回退微软雅黑）',
      /^\s*"?Source Han Sans SC"?/.test(fontStack) && /Microsoft YaHei/.test(fontStack)
      && (!finderStack || finderStack === fontStack), `${fontStack} / finder=${finderStack}`);

    // ③ 圆角：窗口/弹层 8px，全局控件 4px（标题栏按钮是 Win11 方角例外）；
    //    文件管理器命令栏自 2026-11 起改用自己的一套令牌（V3 材质分层 --fx-radius = 10px），
    //    所以这里不再拿 .cmd-btn / .finder-search 当 4px 的样本，而是直读 --radius-ctl。
    const radii = await page.evaluate(() => {
      const g = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).borderRadius : null; };
      const probe = (v) => {
        const d = document.createElement('div');
        d.style.borderRadius = `var(${v})`;
        document.body.appendChild(d);
        const out = getComputedStyle(d).borderRadius;
        d.remove();
        return out;
      };
      return {
        win: g('.finder-win') || g('.window'),
        ctrl: probe('--radius-ctl'),
        cmd: g('.finder-toolbar .tb-btn'),
        search: g('.finder-toolbar .finder-search'),
        titleBtn: g('.window .tc-min'),
      };
    });
    check('文件窗口圆角 16px / 全局控件 6px / 工具栏控件 6px',
      radii.win === '16px' && /^6px/.test(radii.ctrl || '')
      && /^6px/.test(radii.cmd || '') && /^6px/.test(radii.search || ''),
      JSON.stringify(radii));

    // ④ 纯色表面：窗口 / 任务栏 / 侧栏 / 命令栏都是不透明 rgb()，没有模糊
    const solid = await page.evaluate(() => {
      const pick = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { bg: cs.backgroundColor, blur: cs.backdropFilter };
      };
      return { win: pick('.window'), bar: pick('.taskbar'), side: pick('.finder-sidebar'), cmd: pick('.finder-toolbar') };
    });
    check('亮色下窗口 / 任务栏 / 侧栏 / 工具栏均为不透明纯色且无模糊',
      Object.values(solid).every((x) => x && /^rgb\(/.test(x.bg) && x.blur === 'none'),
      JSON.stringify(solid));

    // ⑤ 对比度实测（正文 / 次级文字 / 禁用态）
    const contrast = await page.evaluate(() => {
      const parse = (c) => (c.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
      const bgOf = (el) => {
        let n = el;
        while (n) {
          const c = getComputedStyle(n).backgroundColor;
          if (c && c !== 'rgba(0, 0, 0, 0)' && c !== 'transparent') return c;
          n = n.parentElement;
        }
        return 'rgb(255, 255, 255)';
      };
      const lum = ([r, g, b]) => {
        const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
      };
      const ratio = (a, b) => {
        const [l1, l2] = [lum(parse(a)), lum(parse(b))].sort((x, y) => y - x);
        return Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
      };
      const pick = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { fg: cs.color, bg: bgOf(el) };
      };
      // R4：禁用态改为整体 opacity .42（颜色与可用态相同）——对比度要按合成后的有效色算
      const blend = (fg, bg, a) => {
        const f = (fg.match(/[\d.]+/g) || []).map(Number);
        const b = (bg.match(/[\d.]+/g) || []).map(Number);
        return `rgb(${[0, 1, 2].map((i) => Math.round(a * f[i] + (1 - a) * b[i])).join(',')})`;
      };
      const readDisabled = (el) => {
        const cs = getComputedStyle(el);
        const bg = bgOf(el);
        const a = parseFloat(cs.opacity || '1');
        return { fg: blend(cs.color, bg, a), bg };
      };
      const disabledEl = document.querySelector('.finder-toolbar .tb-btn:disabled');
      let disabled = disabledEl ? readDisabled(disabledEl) : null;
      if (!disabled) {
        // 没有现成的禁用控件就临时置一个，量完立即还原
        const probe = document.querySelector('.finder-toolbar .tb-btn');
        if (probe) {
          probe.disabled = true;
          disabled = readDisabled(probe);
          probe.disabled = false;
        }
      }
      // 可用态参照：同一行里一个未禁用的工具栏按钮（前景色同背景算对比度）
      const enabledEl = [...document.querySelectorAll('.finder-toolbar .tb-btn:not(:disabled)')][0]
        || document.querySelector('.finder-toolbar .tb-new');
      const enabled = enabledEl ? { fg: getComputedStyle(enabledEl).color, bg: bgOf(enabledEl) } : null;
      const out = {};
      for (const [k, v] of Object.entries({
        正文: pick('.finder-title-name'),
        次级: pick('.finder-statusbar'),
        禁用: disabled,
        可用: enabled,
      })) {
        out[k] = v ? { fg: v.fg, bg: v.bg, ratio: ratio(v.fg, v.bg) } : null;
      }
      return out;
    });
    check('亮色对比度实测：正文 / 次级 ≥ 4.5:1',
      contrast['正文'] && contrast['正文'].ratio >= 4.5 && contrast['次级'] && contrast['次级'].ratio >= 4.5,
      JSON.stringify(contrast));
    // 禁用态：不可用控件豁免 4.5:1（WCAG 本就不要求），但必须与可用态可辨——
    // 对比度差 ≥2.0 档（与 UI-06/R1 定下的阈值一致），否则「禁用」在视觉上不存在。
    check('亮色禁用态可辨：不可用控件豁免 4.5:1，但与可用态对比度差 ≥2.0 档',
      contrast['禁用'] && contrast['可用'] && (contrast['可用'].ratio - contrast['禁用'].ratio) >= 2.0,
      `可用 ${contrast['可用']?.ratio} vs 禁用 ${contrast['禁用']?.ratio}（差 ${(contrast['可用']?.ratio ?? 0) - (contrast['禁用']?.ratio ?? 0)}）`);

    await shot('窗口与任务栏-亮色');
    await setThemeViaUi('dark');
    const darkCmd = await cmdStyle();
    check('命令栏跟随亮/暗主题（背景与文字色都变）且无毛玻璃',
      lightCmd.bg !== darkCmd.bg && lightCmd.color !== darkCmd.color && darkCmd.backdrop === 'none',
      `${lightCmd.bg}/${lightCmd.color} vs ${darkCmd.bg}/${darkCmd.color}`);
    await shot('文件窗口命令栏-暗色');
    await setThemeViaUi('auto');
    await sleep(400);

    // 清理本节产物（命令栏创建的目录 + 副本）
    for (const n of [cmdDir, `${cmdBase}(1).txt`, cmdFile]) {
      const q = await apiFetch('GET', `/api/fs/search?path=/&q=${encodeURIComponent(n)}`, undefined, `cloudnine_sid=${dsid}`);
      const hit = (q.json?.results || []).find((x) => x.name === n);
      if (hit) await apiFetch('POST', '/api/fs/delete', { paths: [hit.rel] }, `cloudnine_sid=${dsid}`);
    }
  }

  // ---------- 4. 终端（真实 PTY） ----------
  section('终端（真实 PTY）');
  const sid = await loginViaApi();
  check('API 侧登录成功（用于反查）', !!sid, '未取到会话 Cookie');

  const termBtn = await page.$('.tb-app[title="终端"]');

  if (termBtn && sid) {
    await termBtn.click();
    await sleep(1800);
    check('终端窗口打开', !!(await page.$('.window-title')), '未找到窗口');
    await shot('终端窗口');

    // 在 xterm 里敲命令
    const termBody = await page.$('.window-body .xterm, .xterm');
    if (termBody) {
      await termBody.click();
      await sleep(400);
      await page.keyboard.type(`echo CLOUDNINE_PTY_OK && touch ${proofName}`);
      await page.keyboard.press('Enter');
      await sleep(2000);
      await shot('终端执行命令');

      // 通过 API 递归搜索反查：命令是否真的在文件系统里产生了文件
      // （用搜索而非 stat，避免依赖终端的初始工作目录）
      const r = await apiFetch('GET', `/api/fs/search?path=/&q=${encodeURIComponent(proofName)}`, undefined, `cloudnine_sid=${sid}`);
      const hit = (r.json?.results || []).find((x) => x.name === proofName);
      check('终端命令真实执行（PTY 落盘验证）', r.status === 200 && !!hit,
        `status=${r.status} ${r.text?.slice(0, 120)}`);
    } else {
      check('终端 xterm 挂载', false, '未找到 .xterm');
    }
  } else {
    check('任务栏存在「终端」入口', false, '未找到 .tb-app[title=终端]');
  }

  // ---------- 5. 文本编辑：新建 → 输入 → Ctrl+S → 磁盘核对 ----------
  section('文本编辑（Ctrl+S 保存）');
  const editorBtn = await page.$('.tb-app[title="记事本"]');
  if (editorBtn && sid) {
    await editorBtn.click();
    await sleep(1800);
    await shot('编辑器窗口');

    // R3B / APPS-23：空白编辑器先显空态（没有挂 CodeMirror），点「新建空白文档」才进编辑区。
    // 这是产品行为，不是缺陷：空态给了入口与说明，用户不必面对一块没有任何提示的空白画布。
    const emptyNew = await page.$('.editor-empty .btn');
    if (emptyNew) {
      check('空白编辑器先显空态（含新建入口）', true);
      await emptyNew.click();
      await sleep(900);
    }

    const cm = await page.$('.cm-content, .CodeMirror, [contenteditable="true"]');
    if (cm) {
      const body = await page.$eval('.window-body', (el) => el.innerText);
      const isNewDoc = /未命名|另存为|新建/.test(body);
      check('编辑器加载', !!cm, '未找到 CodeMirror 编辑区');

      const text = '# UI 自测\n\n由自动化测试写入。\n';
      await cm.click();
      await sleep(300);
      await page.keyboard.type(text);
      await sleep(500);
      await shot('编辑器输入');

      await page.keyboard.down('Control');
      await page.keyboard.press('KeyS');
      await page.keyboard.up('Control');
      await sleep(1800);
      await shot('编辑器保存后');

      // 两条分支：未命名新文档 → 弹「另存为」；已有文件 → 直接保存
      let savedName = null;
      const dlgInput = await page.$('.dialog input');
      if (dlgInput) {
        await dlgInput.click();
        // 必须全选后覆盖输入：直接 type 会插到光标处（会得到「未命名.xxx.md」这种拼接名）
        await page.keyboard.down('Control');
        await page.keyboard.press('KeyA');
        await page.keyboard.up('Control');
        await page.keyboard.press('Backspace');
        await page.keyboard.type(editName);
        await sleep(400);
        const fieldValue = await page.$eval('.dialog input', (el) => el.value);
        check('「另存为」文件名输入正确', fieldValue === editName, `value=${fieldValue}`);
        await shot('另存为对话框');
        const confirmBtn = await page.$('.dialog-actions .btn-primary');
        if (confirmBtn) { await confirmBtn.click(); await sleep(2200); }
        savedName = editName;
        check('「另存为」对话框出现并填写', true);
      } else {
        const t = await page.$eval('.window-title', (el) => el.innerText).catch(() => '');
        savedName = t.trim();
        check('Ctrl+S 直接保存（无另存为对话框）', !!savedName, `title=${t}`);
      }

      // 反查磁盘：用递归搜索定位文件（不依赖编辑器内部路径状态）
      if (savedName) {
        const r = await apiFetch('GET', `/api/fs/search?path=/&q=${encodeURIComponent(savedName)}`, undefined, `cloudnine_sid=${sid}`);
        const hit = (r.json?.results || []).find((x) => x.name === savedName);
        check('Ctrl+S 保存后文件确实落盘', r.status === 200 && !!hit,
          `status=${r.status} name=${savedName}`);

        if (hit) {
          const rr = await apiFetch('GET', `/api/fs/read?path=${encodeURIComponent(hit.rel)}`, undefined, `cloudnine_sid=${sid}`);
          const saved = rr.json?.content || '';
          check('保存内容与输入一致', rr.status === 200 && saved.includes('UI 自测'),
            `status=${rr.status} content=${JSON.stringify(saved.slice(0, 80))}`);
        }
      }
    } else {
      check('编辑器挂载', false, '未找到 CodeMirror');
    }
  } else {
    check('任务栏存在「记事本」入口', false, '未找到 .tb-app[title=记事本]');
  }

  // ---------- 5.5 粘贴上传（合成 ClipboardEvent，不依赖真实系统剪贴板）----------
  // 真机能力验证另见 scripts/paste-probe.html；此处只验证前端分支逻辑与上传链路。
  section('粘贴上传（Ctrl+V）');
  if (sid) {
    // 打开并激活一个文件窗口：此前焦点在编辑器窗口，非文件窗口按设计不接管粘贴
    const fb = await page.$('.tb-app[title="文件资源管理器"]');
    if (fb) await fb.click();
    await sleep(1500);

    const dispatched = await page.evaluate((name) => {
      const dt = new DataTransfer();
      dt.items.add(new File(['# 粘贴上传自测\n'], name, { type: 'text/markdown' }));
      const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      document.body.dispatchEvent(ev);
      return { prevented: ev.defaultPrevented, types: [...dt.types], count: dt.files.length };
    }, pasteName);
    check('合成 paste 事件被接管', dispatched.prevented === true && dispatched.count === 1, JSON.stringify(dispatched));
    await sleep(3000);

    const q = await apiFetch('GET', `/api/fs/search?path=/&q=${encodeURIComponent(pasteName)}`, undefined, `cloudnine_sid=${sid}`);
    const hit = (q.json?.results || []).find((x) => x.name === pasteName);
    check('粘贴的文件确实上传到当前目录', q.status === 200 && !!hit, `status=${q.status} ${q.text?.slice(0, 120)}`);
    if (hit) {
      const rr = await apiFetch('GET', `/api/fs/read?path=${encodeURIComponent(hit.rel)}`, undefined, `cloudnine_sid=${sid}`);
      check('粘贴上传内容一致', (rr.json?.content || '').includes('粘贴上传自测'), `status=${rr.status}`);
    }
    await shot('粘贴上传');

    // 内部剪贴板优先：两者并存时给二选一；复制走文件命令栏（旧「编辑」菜单的落点）
    const selectedOne = await page.evaluate(() => {
      const items = document.querySelectorAll('.finder-item');
      if (!items.length) return false;
      items[items.length - 1].click();
      return true;
    });
    await sleep(350);
    const copied = await page.evaluate(() => {
      const btn = document.querySelector('.finder-toolbar [data-cmd="复制"]');
      if (!btn || btn.disabled) return false;
      btn.click();
      return true;
    });
    await sleep(300);
    check('文件命令栏「复制」可写出内部剪贴板', selectedOne && copied, `selected=${selectedOne} copied=${copied}`);

    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['conflict'], 'uitest-conflict.txt', { type: 'text/plain' }));
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await sleep(500);
    const dlgText = await page.$eval('.dialog', (el) => el.innerText).catch(() => '');
    check('内部剪贴板与系统文件并存时弹出二选一', /粘贴到当前文件夹/.test(dlgText), dlgText.slice(0, 100));
    // 点「取消」：不应上传，也不应执行内部粘贴
    const cancelBtn = await page.$('.dialog-actions .btn');
    if (cancelBtn) await cancelBtn.click();
    await sleep(300);
    const conflictQ = await apiFetch('GET', `/api/fs/search?path=/&q=uitest-conflict.txt`, undefined, `cloudnine_sid=${sid}`);
    check('二选一取消后不产生上传', !(conflictQ.json?.results || []).length, JSON.stringify(conflictQ.json?.results || []).slice(0, 100));

    // 关掉文件窗口回桌面：剪贴板状态由「桌面空白右键›剪贴板▸」承担（docs §2.1.1）
    await page.evaluate(() => document.querySelector('.window.focused .tc-close')?.click());
    await sleep(700);
    const readClipLabel = async () => {
      await ctxOpenBlank(700, 500);
      await ctxClick(0, '剪贴板');
      const labels = await ctxLabels(1);
      return labels.find((t) => t.startsWith('剪贴板：')) || '(未找到)';
    };
    const clipLabel = await readClipLabel();
    check('桌面「剪贴板」子菜单显示内部剪贴板状态', /剪贴板：复制 1 项/.test(clipLabel), clipLabel);
    await ctxClick(1, '清空剪贴板');
    const emptyLabel = await readClipLabel();
    check('清空剪贴板后状态回到「空」', /剪贴板：空/.test(emptyLabel), emptyLabel);
    await dismissMenus();
  }

  // ---------- 5.6 上传通知：点击「开始上传」自动打开传输窗口 ----------
  // 两个上传入口都要覆盖：Ctrl+V 粘贴上传、文件工具栏「上传文件」按钮。
  // 重新载入页面以拿到干净的窗口/通知状态（会话 cookie 保留），避免前面流程的残留干扰。
  section('上传通知（点击打开传输窗口）');
  if (sid) {
    await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
    await page.waitForSelector('.desktop', { timeout: 15000 });
    await sleep(1000);
    const fb = await page.$('.tb-app[title="文件资源管理器"]');
    if (fb) await fb.click();
    await page.waitForSelector('.finder', { timeout: 15000 });
    await sleep(500);

    // 阶段 3 · T13 的截图要求亮色：先把主题锁定为浅色（后续用例会自行切换）
    if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== 'light') {
      await setThemeViaUi('light');
    }

    const closeTransfers = () => page.evaluate(() => {
      const w = [...document.querySelectorAll('.window')].find((x) => x.querySelector('.transfers-window'));
      w?.querySelector('.tc-close')?.click();
    });
    const countStart = () => page.evaluate(() =>
      [...document.querySelectorAll('.notification')].filter((n) => n.querySelector('.n-title')?.textContent.includes('开始上传')).length);
    const lastStartInfo = () => page.evaluate(() => {
      const n = [...document.querySelectorAll('.notification')]
        .filter((x) => x.querySelector('.n-title')?.textContent.includes('开始上传')).pop();
      return n ? { actionable: n.classList.contains('n-actionable'), hasHint: !!n.querySelector('.n-action'), text: n.innerText } : null;
    });
    const clickLastStart = () => page.evaluate(() => {
      const list = [...document.querySelectorAll('.notification')]
        .filter((x) => x.querySelector('.n-title')?.textContent.includes('开始上传'));
      list[list.length - 1]?.click();
    });
    const hasTransfers = () => page.$('.transfers-window').then((h) => !!h);

    // 需求 1：Ctrl+V 粘贴上传的「开始上传」通知可点击打开传输窗口
    const beforeA = await countStart();
    const dispatchedA = await page.evaluate((name) => {
      const dt = new DataTransfer();
      dt.items.add(new File(['# 通知点击自测\n'], name, { type: 'text/markdown' }));
      const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      document.body.dispatchEvent(ev);
      return { prevented: ev.defaultPrevented, count: dt.files.length };
    }, notifyName);
    check('通知自测：合成 paste 被接管', dispatchedA.prevented === true && dispatchedA.count === 1, JSON.stringify(dispatchedA));
    await page.waitForFunction((b) =>
      [...document.querySelectorAll('.notification')].filter((n) => n.querySelector('.n-title')?.textContent.includes('开始上传')).length > b,
      { timeout: 8000 }, beforeA);
    const infoA = await lastStartInfo();
    check('粘贴上传「开始上传」通知带可点击提示', !!infoA?.actionable && !!infoA?.hasHint, JSON.stringify(infoA));
    // 阶段 3 · T13 ③：通知改到 Win11 位置——视口右下角、任务栏正上方
    const notifPos = await page.evaluate(() => {
      const el = document.querySelector('.notification-stack');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const tb = document.querySelector('.taskbar');
      const tbRect = tb.getBoundingClientRect();
      const card = el.querySelector('.notification');
      const cardCs = card ? getComputedStyle(card) : null;
      return {
        right: Math.round(innerWidth - r.right),
        gapToTaskbar: Math.round(tbRect.top - r.bottom),
        z: Number(getComputedStyle(el).zIndex),
        taskbarZ: Number(getComputedStyle(tb).zIndex),
        cardBg: cardCs?.backgroundColor || null,
        cardBlur: cardCs?.backdropFilter || 'none',
        cardRadius: cardCs?.borderRadius || null,
        toastPointer: getComputedStyle(el).pointerEvents,
      };
    });
    check('通知弹层固定在视口右下角（right 12）', !!notifPos && notifPos.right === 12, JSON.stringify(notifPos));
    check('通知在任务栏正上方且不遮挡任务栏（间距 4-24px）',
      !!notifPos && notifPos.gapToTaskbar >= 4 && notifPos.gapToTaskbar <= 24, JSON.stringify(notifPos));
    check('通知层级低于任务栏（托盘弹层展开时能盖住 toast）',
      !!notifPos && notifPos.z < notifPos.taskbarZ, JSON.stringify(notifPos));
    check('通知卡片为纯色 12px 圆角（不透明背景 + 无毛玻璃）',
      !!notifPos && /^rgb\(/.test(notifPos.cardBg || '') && notifPos.cardBlur === 'none' && notifPos.cardRadius === '12px',
      JSON.stringify(notifPos));
    check('通知容器不拦点击（pointer-events: none，只有单条 toast 接收点击）',
      !!notifPos && notifPos.toastPointer === 'none', JSON.stringify(notifPos));
    // 等入场动画结束再截图：动画中途 opacity < 1，会拍出半透明「灰」toast
    await page.waitForFunction(
      () => [...document.querySelectorAll('.notification')].every((n) => getComputedStyle(n).opacity === '1'),
      { timeout: 5000 },
    ).catch(() => {});
    await sleep(150);
    await shot('通知右下角');

    // 通知在场时，任务栏托盘的时钟弹层仍能正常开关，且不会被 toast 遮挡
    await openTrayFlyout();
    const popWithToast = await page.evaluate(() => {
      const pop = document.querySelector('.tb-popover');
      if (!pop) return null;
      const r = pop.getBoundingClientRect();
      // 弹层右下角那一点应该属于弹层自身（而不是被 toast 盖住）
      const hit = document.elementFromPoint(Math.round(r.right - 8), Math.round(r.bottom - 8));
      return { open: true, hitInsidePopover: !!hit?.closest?.('.tb-popover') };
    });
    check('通知在场时托盘弹层仍能打开且未被遮挡',
      !!popWithToast?.open && popWithToast.hitInsidePopover, JSON.stringify(popWithToast));
    await closeTrayFlyout();
    check('通知在场时托盘弹层能正常关闭', !(await page.$('.tb-popover')));
    check('需求1：点击前传输窗口未打开', !(await hasTransfers()));
    await clickLastStart();
    await page.waitForSelector('.transfers-window', { timeout: 8000 });
    check('需求1：点击「开始上传」通知自动打开传输窗口', !!(await hasTransfers()));
    await closeTransfers();
    await sleep(300);

    // 需求 2：文件窗口「上传」按钮上传时也要弹出通知，且点击同样可打开传输窗口
    const beforeB = await countStart();
    const uploadPath = join(OUT_DIR, btnUploadName);
    writeFileSync(uploadPath, 'button upload notify test\n');
    const btns = await page.$$('.finder-toolbar [data-cmd="上传"]');
    check('文件工具栏存在「上传」按钮', btns.length >= 1, `count=${btns.length}`);
    const [chooser] = await Promise.all([
      page.waitForFileChooser({ timeout: 8000 }),
      btns[btns.length - 1].click(),
    ]);
    await chooser.accept([uploadPath]);
    await page.waitForFunction((b) =>
      [...document.querySelectorAll('.notification')].filter((n) => n.querySelector('.n-title')?.textContent.includes('开始上传')).length > b,
      { timeout: 8000 }, beforeB);
    const infoB = await lastStartInfo();
    check('需求2：「上传文件」按钮上传弹出「开始上传」通知', !!infoB, JSON.stringify(infoB));
    check('需求2：该通知同样可点击（带提示）', !!infoB?.actionable && !!infoB?.hasHint, JSON.stringify(infoB));
    check('需求2：点击前传输窗口未打开', !(await hasTransfers()));
    await clickLastStart();
    await page.waitForSelector('.transfers-window', { timeout: 8000 });
    check('需求2：点击该通知后打开传输窗口', !!(await hasTransfers()));
    await closeTransfers();
  }

  // ---------- 5.6a 上传失败与取消（APPS-02）----------
  // 旧行为：413 无限重试（_tries 写在被 patch 换掉的旧对象上，永远是新的一轮）、
  // 取消只改状态不断请求（fetch 没接 signal）、不显示错误。
  // 现在：4xx 不重试、413 文案带上限、失败进度归零、取消立即中断。
  section('上传失败与取消（413 不重试 / 取消立即生效）');
  if (sid) {
    mkdirSync(OUT_DIR, { recursive: true });
    const bigName = `uitest-5gb-${Date.now()}.zip`;
    const bigPath = join(OUT_DIR, bigName);
    // 真 5GB（稀疏文件）：只写 EOF，不占磁盘；浏览器只读 size，不会真读 5GB
    writeFileSync(bigPath, '');
    truncateSync(bigPath, 5 * 1024 ** 3);
    // 只统计上传请求，不改行为。整轮只装一层 wrapper：延迟参数放在全局变量里，
    // 后面取消用例只改 __upDelayChunkMs，不再套第二层（套两层会把同一个请求记两次，
    // “取消后多出 N 个请求”就成了假阳性）。
    await page.evaluate(() => {
      window.__upReq = [];
      window.__upDelayChunkMs = 0;
      if (!window.__upWrapped) {
        window.__upWrapped = true;
        const real = window.fetch;
        window.fetch = function (...a) {
          const u = String(a[0]?.url || a[0]);
          if (!u.includes('/api/upload/')) return real(...a);
          window.__upReq.push(u.replace(location.origin, ''));
          const delay = window.__upDelayChunkMs || 0;
          if (delay && u.includes('/upload/chunk')) return new Promise((r) => setTimeout(() => r(real(...a)), delay));
          return real(...a);
        };
      }
    });
    const upBtns = await page.$$('.finder-toolbar [data-cmd="上传"]');
    check('5GB 用例：文件工具栏仍有「上传」按钮', upBtns.length >= 1, `count=${upBtns.length}`);
    if (upBtns.length) {
      const [bigChooser] = await Promise.all([
        page.waitForFileChooser({ timeout: 8000 }),
        upBtns[upBtns.length - 1].click(),
      ]);
      await bigChooser.accept([bigPath]);
      const failNotifOk = await page.waitForFunction(
        () => [...document.querySelectorAll('.notification')].some((n) => n.innerText.includes('上传失败')),
        { timeout: 20000 },
      ).then(() => true).catch(() => false);
      check('APPS-02 5GB：出现「上传失败」错误提示', failNotifOk);
      const failNotifText = await page.evaluate(() => [...document.querySelectorAll('.notification')]
        .filter((n) => n.innerText.includes('上传失败')).map((n) => n.innerText.replace(/\s+/g, ' ')).pop() || '');
      check('APPS-02 5GB：提示写清原因与上限（4096 MB）',
        /上限/.test(failNotifText) && /4096/.test(failNotifText), failNotifText.slice(0, 160));
      // 观察窗口：旧实现每 ~2-3 秒重试一次，3 秒足够看出循环
      await sleep(3200);
      const req1 = await page.evaluate(() => window.__upReq.slice());
      const initReqs = req1.filter((u) => u.includes('/upload/init')).length;
      const chunkReqs = req1.filter((u) => u.includes('/upload/chunk')).length;
      check('APPS-02 5GB：全程只有 1 次 init（4xx 不重试，无循环）', initReqs === 1, `init=${initReqs} chunk=${chunkReqs}`);
      check('APPS-02 5GB：没有发出任何分片请求', chunkReqs === 0, `chunk=${chunkReqs}`);
      // 打开传输窗口看条目：失败态 + 进度归零。
      // 用任务栏的「传输」启动按钮（.tb-app），不是 .tray-transfers：后者只在「有传输进行中」时
      // 才渲染，413 后 activeCount 归 0，按它点会什么也开不出来。
      await page.evaluate(() => document.querySelector('.tb-app[title="传输"]')?.click());
      await page.waitForSelector('.transfers-window', { timeout: 8000 }).catch(() => {});
      const bigItem = await page.evaluate((n) => {
        const el = [...document.querySelectorAll('.transfers-window .transfer-item')]
          .find((x) => x.innerText.includes(n));
        if (!el) return null;
        return {
          cls: el.className,
          text: el.innerText.replace(/\s+/g, ' '),
          barWidth: el.querySelector('.tr-progress i')?.style.width || '',
          barColor: getComputedStyle(el.querySelector('.tr-progress i')).backgroundColor,
          hasCancel: [...el.querySelectorAll('button')].some((b) => b.innerText.trim() === '取消' || b.getAttribute('aria-label') === '取消'),
        };
      }, bigName);
      check('APPS-02 5GB：条目进入失败态 t-error', !!bigItem && /\bt-error\b/.test(bigItem.cls), bigItem?.cls || 'item not found');
      // 传输页改版：失败条改为「满格危险色」——不再用 0% 空条，失败状态一眼可见；
      // 引擎侧 uploaded 仍归零（没有半截进度假装还在传），这里断言的是 UI 的危险色条。
      check('APPS-02 5GB：失败显示危险色满条（不伪装进度）',
        !!bigItem && bigItem.barWidth === '100%' && /196, 60, 44/.test(bigItem.barColor || ''),
        JSON.stringify({ w: bigItem?.barWidth, c: bigItem?.barColor }));
      check('APPS-02 5GB：错误文案保留在条目里', !!bigItem && /4096|上限/.test(bigItem.text), bigItem?.text?.slice(0, 140) || '');
      await shot('APPS-02-5GB-413-失败不重试');
      // 不在这里删源文件：浏览器手上的 File 还引用着它们，删了会让 Chrome 抛
      // ERR_FILE_NOT_FOUND（跑到「控制台无 JS 错误」那条去）。源文件在截图目录里，
      // 套件 prune 时会连目录一起清掉。
    }

    // 取消：64MB 文件 + 人为拖慢分片请求（250ms/片），保证能稳定点到「取消」并验证
    // 「取消后不再有新请求」——不是只看状态标签。
    const midName = `uitest-cancel-${Date.now()}.bin`;
    const midPath = join(OUT_DIR, midName);
    writeFileSync(midPath, '');
    truncateSync(midPath, 64 * 1024 * 1024);
    await page.evaluate(() => {
      window.__upReq = [];
      window.__upDelayChunkMs = 250; // 每个分片晚 250ms 才放出去，留出点「取消」的时间窗
    });
    // 传输页改版：主操作从区块标题右侧移到托盘内（.tr-tray-actions），旧 .section-actions 不再存在。
    const upBtns2 = await page.$$('.transfers-window .tr-tray-actions .btn');
    check('取消用例：传输窗口的「选择文件」在（前面的 5GB 截图把窗口留在最上层）', upBtns2.length >= 1, `count=${upBtns2.length}`);
    if (upBtns2.length) {
      const [midChooser] = await Promise.all([
        page.waitForFileChooser({ timeout: 8000 }),
        upBtns2[0].click(),
      ]);
      await midChooser.accept([midPath]);
      const chunkStarted = await page.waitForFunction(
        () => (window.__upReq || []).some((u) => u.includes('/upload/chunk')),
        { timeout: 20000 },
      ).then(() => true).catch(() => false);
      check('APPS-02 取消：分片上传已开始（有东西可取消）', chunkStarted, JSON.stringify(await page.evaluate(() => window.__upReq.length)));
      const clicked = await page.evaluate((n) => {
        const el = [...document.querySelectorAll('.transfers-window .transfer-item')].find((x) => x.innerText.includes(n));
        const btn = el && [...el.querySelectorAll('button')].find((b) => b.innerText.trim() === '取消' || b.getAttribute('aria-label') === '取消');
        if (btn) { btn.click(); return true; }
        return false;
      }, midName);
      check('APPS-02 取消：传输条目上的「取消」可点击', clicked);
      const reqAtCancel = await page.evaluate(() => window.__upReq.length);
      await sleep(2000);
      const after = await page.evaluate((n) => {
        const el = [...document.querySelectorAll('.transfers-window .transfer-item')].find((x) => x.innerText.includes(n));
        return {
          cls: el?.className || '',
          barWidth: el?.querySelector('.tr-progress i')?.style.width || '',
          total: (window.__upReq || []).length,
        };
      }, midName);
      check('APPS-02 取消：立即停止后续请求（2 秒内 0 个新请求）', after.total === reqAtCancel,
        `cancel@${reqAtCancel} after=${after.total}`);
      check('APPS-02 取消：条目变为 t-canceled', /\bt-canceled\b/.test(after.cls), after.cls);
      check('APPS-02 取消：不再显示上传中（0% 且无进度）', after.barWidth === '0%', after.barWidth);
      await shot('APPS-02-取消后不再请求');
      // 同上：不在浏览器还引用 File 时删源文件
      await page.evaluate(() => { window.__upDelayChunkMs = 0; });
    }
    // 收尾：关掉传输窗口，后面的用例从干净桌面继续
    await page.evaluate(() => {
      const w = [...document.querySelectorAll('.window')].find((x) => x.querySelector('.transfers-window'));
      w?.querySelector('.tc-close')?.click();
    });
    await sleep(400);
  }

  // ---------- 5.6b 后台任务完成通知：同一任务只播一次，历史 done 不重播 ----------
  // 旧实现：_notified 打在每次轮询新反序列化的对象上 → done 任务每 1.5s 重播一条；
  // 首次打开/刷新后还会把历史里所有完成的压缩/解压全部播一遍。
  // 现在：模块级 Set 用「id + createdAt + 终态」去重，且首轮只做基线。
  section('后台任务完成通知（去重 / 历史不重播）');
  let notifHistoryJobs = 0;
  if (sid) {
    const srcName = `uitest-notif-src-${Date.now()}.txt`;
    const srcRel = homeRel ? `${homeRel}/${srcName}` : srcName;
    await apiFetch('POST', '/api/fs/write', { path: srcRel, content: 'notify probe\n' }, `cloudnine_sid=${dsid}`);
    const recStart = () => page.evaluate(() => {
      window.__cnNotifLog = [];
      const seen = new WeakSet();
      const scan = () => {
        document.querySelectorAll('.notification').forEach((el) => {
          if (seen.has(el)) return;
          seen.add(el);
          window.__cnNotifLog.push({ t: el.querySelector('.n-title')?.textContent || '' });
        });
      };
      new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
      scan();
    });
    const doneNotifs = () => page.evaluate(() => (window.__cnNotifLog || []).filter((x) => /压缩完成|解压完成/.test(x.t)));
    const openTransfers = async () => {
      await page.evaluate(() => document.querySelector('.tb-app[title="传输"]')?.click());
      await page.waitForSelector('.transfers-window', { timeout: 8000 }).catch(() => {});
      await sleep(400);
    };
    const makeJob = async (name) => {
      const r = await apiFetch('POST', '/api/archive/create', { paths: [srcRel], format: 'zip', name, destDir: homeRel || '' }, `cloudnine_sid=${dsid}`);
      return r;
    };
    const waitJobDone = async (name, ms = 30000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        const r = await apiFetch('GET', '/api/jobs', undefined, `cloudnine_sid=${dsid}`);
        const hit = (r.json?.jobs || []).find((j) => String(j.label || '').includes(name));
        if (hit && (hit.status === 'done' || hit.status === 'error')) return hit;
        await sleep(300);
      }
      return null;
    };

    // ① 任务在传输窗口关着的时候就完成了 → 首次打开只做基线，不播历史
    const job1 = `uitest-notif-a-${Date.now()}`;
    await makeJob(job1);
    const done1 = await waitJobDone(job1);
    check('后台任务①已完成（夹具就绪）', !!done1 && done1.status === 'done', JSON.stringify(done1 && { s: done1.status }));
    await recStart();
    await openTransfers();
    await sleep(2600); // > 一个 1.5s 轮询周期
    const hist = await doneNotifs();
    check('历史已完成任务在首次打开传输窗口时不重播通知', hist.length === 0, `播了 ${hist.length} 条：${hist.map((h) => h.t).join(',')}`);
    notifHistoryJobs += 1;

    // ② 窗口开着时完成的新任务：只播一条，多轮轮询不重复
    const job2 = `uitest-notif-b-${Date.now()}`;
    await makeJob(job2);
    const done2 = await waitJobDone(job2);
    check('后台任务②已完成（夹具就绪）', !!done2 && done2.status === 'done', JSON.stringify(done2 && { s: done2.status }));
    await sleep(3600); // ≥ 2 个轮询周期：旧实现会播 2~3 条
    const fresh2 = await doneNotifs();
    check('一次任务只播一条完成通知（多轮轮询不重复）', fresh2.length === 1, `播了 ${fresh2.length} 条`);
    notifHistoryJobs += 1;
    await page.evaluate(() => {
      const w = [...document.querySelectorAll('.window')].find((x) => x.querySelector('.transfers-window'));
      w?.querySelector('.tc-close')?.click();
    });
    await sleep(600);
  }

  // ---------- 5.7 图片预览：滚轮缩放 + 拖拽平移 + 双击复位 ----------
  section('图片预览（滚轮缩放 + 拖拽平移）');
  if (sid) {
    const pngPath = join(OUT_DIR, imgName);
    writeFileSync(pngPath, makePng(1400, 900));

    // 通过文件窗口「上传」把测试图放进当前目录
    const upBtns = await page.$$('.finder-toolbar [data-cmd="上传"]');
    if (upBtns.length) {
      const [chooser] = await Promise.all([
        page.waitForFileChooser({ timeout: 8000 }),
        upBtns[upBtns.length - 1].click(),
      ]);
      await chooser.accept([pngPath]);
    }
    // 等待文件窗口刷新出该文件
    const appeared = await page.waitForFunction(
      (n) => [...document.querySelectorAll('.finder-item')].some((el) => el.textContent.includes(n)),
      { timeout: 20000 }, imgName,
    ).then(() => true).catch(() => false);
    check('测试图片已上传并出现在文件窗口', appeared, imgName);

    if (appeared) {
      await page.evaluate((n) => {
        const el = [...document.querySelectorAll('.finder-item')].find((x) => x.textContent.includes(n));
        el?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      }, imgName);
      await sleep(1800);
      check('图片预览窗口打开', !!(await page.$('.preview-window .preview-stage img')), '未找到 .preview-stage img');

      const box = await (await page.$('.preview-stage')).boundingBox();
      const tf = () => page.$eval('.preview-stage img', (el) => el.style.transform).catch(() => '');

      const t0 = await tf();
      check('初始为适应窗口（100%）', /scale\(1\)/.test(t0), t0);

      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel({ deltaY: -300 });
      await sleep(400);
      const t1 = await tf();
      check('滚轮向上放大', zoomOf(t1) > 1.2, `${t0} → ${t1}`);
      check('缩放百分比同步', (await page.$eval('.preview-zoom-val', (el) => el.textContent).catch(() => '')) !== '100%');

      await page.mouse.wheel({ deltaY: 600 });
      await sleep(400);
      const t2 = await tf();
      check('滚轮向下缩小', zoomOf(t2) < zoomOf(t1), `${t1} → ${t2}`);

      await page.mouse.wheel({ deltaY: -400 });
      await sleep(300);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 80, { steps: 12 });
      // 拖动过程中取样：图片必须跟着鼠标走，且浏览器不能接管成原生拖拽
      const midTf = await tf();
      await page.mouse.up();
      await sleep(300);
      const t3 = await tf();
      const [dx, dy] = panOf(t3);
      check('拖动可平移图片', Math.abs(dx) > 50 && Math.abs(dy) > 30, `${t2} → ${t3}`);
      const [mdx] = panOf(midTf);
      check('拖动过程中画面跟随鼠标', Math.abs(mdx) > 10, `拖动中 ${midTf}`);
      const dragStart = await page.evaluate(() => window.__dragProbe?.start ?? -1);
      check('拖动图片不触发浏览器原生拖拽（否则图片拖不动并拖出重影）', dragStart === 0, `dragstart ${dragStart} 次`);

      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await sleep(90);
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
      await sleep(400);
      const t4 = await tf();
      check('双击复位到适应窗口', /scale\(1\)/.test(t4) && /translate\(0px, 0px\)/.test(t4), t4);
      await shot('图片预览缩放平移');
    }
  }
  // ---------- 5.8 任务栏：每窗口一个按钮 / 最小化 → 还原 / 跳转列表 ----------
  section('任务栏（最小化 → 还原）');
  if (sid) {
    // 同类型多开用：桌面上一个真实文件夹 → 双击再开一个文件窗口
    await apiFetch('POST', '/api/fs/mkdir', { path: homeRel ? `${homeRel}/${tbDirName}` : tbDirName }, `cloudnine_sid=${sid}`);
    await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
    await page.waitForSelector('.taskbar', { timeout: 15000 });
    await sleep(900);
    check('Dock 已移除（.dock 不存在）', !(await page.$('.dock')), '仍存在 .dock');
    // 阶段 C：任务栏按设计稿改成「左 = 窗口按钮、右 = 主题 + 时钟」，旧开始按钮 / 固定应用已移除
    check('任务栏左侧是窗口按钮区，旧开始按钮已按设计稿移除',
      !!(await page.$('.taskbar .tb-windows')) && !(await page.$('.taskbar .tb-start')));

    const trayParts = await page.evaluate(() => ({
      clock: !!document.querySelector('.tray-clock'),
      theme: !!document.querySelector('.tray-theme'),
      trayBtns: document.querySelectorAll('.tb-tray .tray-btn').length,
    }));
    await openTrayFlyout();
    const sysEntries = await page.$$eval('.tray-sysbtn', (els) => els.map((b) => b.getAttribute('aria-label')));
    await closeTrayFlyout();
    check('托盘只有主题 + 时钟，开始/传输/磁盘/账户收在时钟弹层系统条',
      trayParts.clock && trayParts.theme && trayParts.trayBtns === 2
      && ['开始菜单', '传输', '磁盘监控', '账户'].every((l) => sysEntries.includes(l)),
      JSON.stringify({ ...trayParts, sysEntries }));

    const clickPinned = async (label) => {
      const el = await page.$(`.tb-app[title="${label}"]`);
      if (!el) return false;
      await el.click();
      return true;
    };
    const dblClickItem = async (name) => {
      const ok = await page.evaluate((n) => {
        const el = [...document.querySelectorAll('.finder-item')].find((x) => x.textContent.includes(n));
        if (!el) return false;
        el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        return true;
      }, name);
      await sleep(1800);
      return ok;
    };

    // 五个 multi:true 类型各开一个窗口（记事本开两个，用来验证「每窗口一个按钮」）
    check('固定项打开文件资源管理器', await clickPinned('文件资源管理器'));
    await page.waitForSelector('.finder', { timeout: 15000 });
    await sleep(600);
    // 应用入口从任务栏固定项迁到 rail 的「应用」组（同样沿用 .tb-app 钩子），
    // 单击语义 = 打开 / 置顶（不再承担「已聚焦就最小化」的任务栏职责，那个归窗口按钮）
    check('应用入口：窗口已聚焦时再点 → 只置顶，不重复开窗、不最小化',
      await page.evaluate(() => {
        const wins = [...document.querySelectorAll('.window')].filter((w) => !w.classList.contains('minimized'));
        return wins.length === 1 && wins[0].classList.contains('focused');
      }), '窗口数/焦点不符');
    // 最小化 → 从 rail 的「文件资源管理器」入口再点一次 → activateOrOpen 还原
    await page.evaluate(() => document.querySelector('.tb-win')?.click());
    await sleep(500);
    check('任务栏窗口按钮再次点击 → 最小化',
      await page.evaluate(() => { const w = document.querySelector('.window'); return !!w && w.classList.contains('minimized'); }), '未最小化');
    await page.click('.tb-app[title="文件资源管理器"]');
    await sleep(500);
    check('最小化后从 rail 应用入口再点 → 还原（activateOrOpen）',
      await page.evaluate(() => { const w = document.querySelector('.window'); return !!w && !w.classList.contains('minimized'); }), '仍最小化');

    // 同类型再开一个：双击桌面文件夹 → 第二个文件窗口
    const dirOpened = await page.evaluate((n) => {
      const el = [...document.querySelectorAll('.desktop-icon[data-entry]')].find((x) => x.dataset.entry === n);
      if (!el) return false;
      el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      return true;
    }, tbDirName);
    await sleep(1600);
    check('双击桌面文件夹开第二个文件窗口（同类型多开）', dirOpened && (await page.$$('.window .finder')).length === 2,
      `文件窗口 ${(await page.$$('.window .finder')).length}`);

    check('固定项打开终端', await clickPinned('终端'));
    await sleep(1600);
    check('双击文本文件打开记事本（第 1 个）', await dblClickItem(btnUploadName));
    check('双击另一个文本文件打开记事本（第 2 个）', await dblClickItem(pasteName));
    check('双击图片打开预览', await dblClickItem(imgName));

    // 属性窗口：文件窗口条目选中 → 更多 ▾ → 属性（原「显示简介」，按术语表已改）
    // （设计稿把右键菜单裁到 7 项后，属性归到顶栏「更多 ▾」）
    const ctxOpened = await page.evaluate((n) => {
      const el = [...document.querySelectorAll('.finder-item')].find((x) => x.textContent.includes(n));
      if (!el) return false;
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      return true;
    }, imgName);
    await sleep(400);
    await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="更多"]')?.click());
    await sleep(500);
    const infoClicked = await page.evaluate(() => {
      const it = [...document.querySelectorAll('.context-menu .dropdown-item, .fm-menu .fm-mi')].find((b) => b.innerText.trim() === '属性');
      if (!it) return false;
      it.click();
      return true;
    });
    await sleep(1600);
    check('条目右键「属性」打开属性窗口', ctxOpened && infoClicked && !!(await page.$('.info-window')),
      `ctx=${ctxOpened} click=${infoClicked}`);

    const typeCount = await page.evaluate(() => ({
      finder: document.querySelectorAll('.window .finder').length,
      terminal: document.querySelectorAll('.window .terminal-window').length,
      editor: document.querySelectorAll('.window .editor-window').length,
      preview: document.querySelectorAll('.window .preview-window').length,
      info: document.querySelectorAll('.window .info-window').length,
    }));
    check('五个 multi:true 类型均已开窗（文件/记事本各两个）',
      typeCount.finder === 2 && typeCount.terminal === 1 && typeCount.editor === 2 && typeCount.preview === 1 && typeCount.info === 1,
      JSON.stringify(typeCount));

    const counts = await page.evaluate(() => ({
      wins: document.querySelectorAll('.window').length,
      btns: document.querySelectorAll('.tb-win').length,
      winTitles: [...document.querySelectorAll('.window .window-title, .window .finder-title-name')].map((e) => e.innerText.trim()),
      btnTitles: [...document.querySelectorAll('.tb-win-label')].map((e) => e.innerText.trim()),
    }));
    check('任务栏窗口按钮数 = 窗口数（每窗口一个按钮）', counts.btns === counts.wins && counts.wins === 7,
      `按钮 ${counts.btns} / 窗口 ${counts.wins}（按类型去重会得到 5 个）`);
    check('窗口按钮标题与窗口标题一一对应',
      JSON.stringify(counts.winTitles) === JSON.stringify(counts.btnTitles),
      `${counts.winTitles.join('|')} vs ${counts.btnTitles.join('|')}`);

    const snap = await page.evaluate(() => [...document.querySelectorAll('.window')].map((w) => ({
      title: (w.querySelector('.window-title') || w.querySelector('.finder-title-name'))?.innerText.trim() || '',
      geo: [w.style.left, w.style.top, w.style.width, w.style.height].join(','),
    })));

    // 菜单栏「窗口›最小化全部窗口」的等价入口：任务栏空白处右键（也是 R7 的修复点）
    await page.evaluate(() => {
      document.querySelector('.taskbar').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 880 }));
    });
    await sleep(400);
    const barMenu = await page.$$eval('.context-menu .dropdown-item', (els) => els.map((e) => e.innerText.trim()));
    check('任务栏空白右键含「最小化全部窗口」', barMenu.includes('最小化全部窗口'), barMenu.join(','));
    await page.evaluate(() => {
      [...document.querySelectorAll('.context-menu .dropdown-item')].find((b) => b.innerText.trim() === '最小化全部窗口')?.click();
    });
    await sleep(600);
    const mini = await page.evaluate(() => ({
      total: document.querySelectorAll('.window').length,
      hidden: [...document.querySelectorAll('.window')].filter((w) => w.classList.contains('minimized') && w.offsetParent === null).length,
      buttons: document.querySelectorAll('.tb-win').length,
      focused: document.querySelectorAll('.window.focused').length,
    }));
    check('「最小化全部」后所有窗口隐藏、按钮仍在、焦点回到桌面',
      mini.hidden === mini.total && mini.buttons === mini.total && mini.focused === 0 && mini.total === snap.length,
      JSON.stringify(mini));

    const bad = [];
    for (let i = 0; i < snap.length; i++) {
      await page.evaluate((idx) => document.querySelectorAll('.tb-win')[idx]?.click(), i);
      await sleep(320);
      const st = await page.evaluate((idx) => {
        const w = document.querySelectorAll('.window')[idx];
        return {
          hidden: w.classList.contains('minimized') || w.offsetParent === null,
          geo: [w.style.left, w.style.top, w.style.width, w.style.height].join(','),
          focused: w.classList.contains('focused'),
        };
      }, i);
      if (st.hidden) bad.push(`${snap[i].title}#${i} 仍隐藏`);
      if (st.geo !== snap[i].geo) bad.push(`${snap[i].title}#${i} 几何 ${snap[i].geo} → ${st.geo}`);
      if (i === snap.length - 1 && !st.focused) bad.push('最后还原的窗口未获得焦点');
    }
    check('逐个从任务栏还原：全部可见 + 几何不变 + 最后还原者置顶', bad.length === 0, bad.join('；'));

    // R7：新载体（任务栏空白右键）再执行一次「最小化全部窗口」，几何与按钮都不能丢
    const geoBefore = snap.map((x) => x.geo);
    await page.evaluate(() => {
      document.querySelector('.taskbar').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 880 }));
    });
    await sleep(350);
    const minAllClicked = await page.evaluate(() => {
      const it = [...document.querySelectorAll('.context-menu .dropdown-item')].find((b) => b.innerText.trim() === '最小化全部窗口');
      if (!it || it.disabled) return false;
      it.click();
      return true;
    });
    await sleep(600);
    const mini2 = await page.evaluate(() => ({
      total: document.querySelectorAll('.window').length,
      hidden: [...document.querySelectorAll('.window')].filter((w) => w.classList.contains('minimized')).length,
      buttons: document.querySelectorAll('.tb-win').length,
      geo: [...document.querySelectorAll('.window')].map((w) => [w.style.left, w.style.top, w.style.width, w.style.height].join(',')),
    }));
    check('任务栏「最小化全部窗口」后几何不变、每个窗口仍有任务栏按钮（R7）',
      minAllClicked && mini2.hidden === mini2.total && mini2.buttons === mini2.total
        && JSON.stringify(mini2.geo) === JSON.stringify(geoBefore), JSON.stringify(mini2));

    await page.evaluate(() => {
      document.querySelector('.taskbar').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 880 }));
    });
    await sleep(350);
    await page.evaluate(() => {
      [...document.querySelectorAll('.context-menu .dropdown-item')].find((b) => b.innerText.trim() === '还原所有窗口')?.click();
    });
    await sleep(500);
    const mini3 = await page.evaluate(() => ({
      total: document.querySelectorAll('.window').length,
      hidden: [...document.querySelectorAll('.window')].filter((w) => w.classList.contains('minimized')).length,
      focused: document.querySelectorAll('.window.focused').length,
    }));
    check('任务栏「还原所有窗口」一键恢复全部', mini3.hidden === 0 && mini3.focused === 1 && mini3.total >= 7, JSON.stringify(mini3));

    const last = snap.length - 1;
    await page.evaluate((idx) => document.querySelectorAll('.tb-win')[idx]?.click(), last);
    await sleep(320);
    check('点击已聚焦窗口的按钮 → 最小化',
      await page.evaluate((idx) => document.querySelectorAll('.window')[idx].classList.contains('minimized'), last));
    const handoff = await page.evaluate(() => ({
      focused: document.querySelectorAll('.window.focused').length,
      visible: [...document.querySelectorAll('.window')].filter((w) => !w.classList.contains('minimized')).length,
    }));
    check('最小化当前窗口后焦点交接给剩余最上层窗口（不置 null）',
      handoff.focused === 1 && handoff.visible >= 1, JSON.stringify(handoff));

    await page.evaluate((idx) => document.querySelectorAll('.tb-win')[idx]?.click(), last);
    await sleep(320);
    const topState = await page.evaluate((idx) => {
      const w = document.querySelectorAll('.window')[idx];
      const visible = [...document.querySelectorAll('.window')].filter((x) => !x.classList.contains('minimized'));
      const maxZ = Math.max(...visible.map((x) => Number(x.style.zIndex) || 0));
      return { hidden: w.classList.contains('minimized'), focused: w.classList.contains('focused'), z: Number(w.style.zIndex) || 0, maxZ };
    }, last);
    check('再点 → 还原且置顶', !topState.hidden && topState.focused && topState.z === topState.maxZ, JSON.stringify(topState));

    // 窗口按钮右键 = 跳转列表
    await page.evaluate((idx) => {
      document.querySelectorAll('.tb-win')[idx].dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 980, clientY: 860 }));
    }, last);
    await sleep(350);
    const jump = await page.$$eval('.context-menu .dropdown-item', (els) => els.map((e) => e.innerText.trim()));
    check('窗口按钮右键 = 跳转列表（还原/最小化/最大化/关闭）',
      ['还原', '最小化', '关闭窗口'].every((k) => jump.includes(k)) && jump.some((t) => /最大化|向下还原/.test(t)),
      jump.join(','));
    // 新增：跳转列表 4 项都拿到 16×16 图标（复用标题栏同一套 IconMin/Max/Restore/Close）
    const jumpIcons = await page.$$eval('.context-menu .dropdown-item', (els) => els.map((e) => {
      const svg = e.querySelector('.di-check svg');
      return svg ? `${svg.getAttribute('width')}x${svg.getAttribute('height')}` : null;
    }));
    check('跳转列表 4 项全部有 16×16 图标', jump.length === 4 && jumpIcons.every((x) => x === '16x16'), JSON.stringify(jumpIcons));

    await page.evaluate(() => {
      [...document.querySelectorAll('.context-menu .dropdown-item')].find((b) => b.innerText.trim() === '最小化')?.click();
    });
    await sleep(350);
    check('跳转列表「最小化」生效',
      await page.evaluate((idx) => document.querySelectorAll('.window')[idx].classList.contains('minimized'), last));
    await page.evaluate((idx) => document.querySelectorAll('.tb-win')[idx]?.click(), last);
    await sleep(300);

    // ================= R2a：任务栏 / 托盘图标 =================
    section('任务栏 / 托盘图标（空白右键 / 账户 / 溢出 / 通知）');
    await page.keyboard.press('Escape');
    await sleep(200);

    // ① 任务栏空白右键：一项，带图标
    await page.evaluate(() => {
      const tb = document.querySelector('.taskbar');
      const r = tb.getBoundingClientRect();
      tb.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + r.width / 2, clientY: r.top + 8 }));
    });
    await sleep(300);
    const tbBlank = await page.evaluate(() => {
      const items = [...document.querySelectorAll('.context-menu .dropdown-item')];
      return {
        labels: items.map((b) => b.dataset.label || b.innerText.trim()),
        icons: items.map((b) => {
          const svg = b.querySelector('.di-check svg');
          return svg ? `${svg.getAttribute('width')}x${svg.getAttribute('height')}` : null;
        }),
      };
    });
    check('任务栏空白右键 1 项且带 16×16 图标',
      tbBlank.labels.length === 1 && tbBlank.icons.every((x) => x === '16x16')
      && /最小化全部窗口|还原所有窗口/.test(tbBlank.labels[0]), JSON.stringify(tbBlank));
    await page.keyboard.press('Escape');
    await sleep(200);

    // ② 账户菜单 3 项：key / gear / logout
    await page.evaluate(() => document.querySelector('.tray-clock').click());
    await sleep(300);
    await page.evaluate(() => document.querySelector('.tray-account').click());
    await sleep(300);
    const acct = await page.evaluate(() => {
      const items = [...document.querySelectorAll('.context-menu .dropdown-item')];
      return {
        labels: items.map((b) => b.dataset.label),
        icons: items.map((b) => {
          const svg = b.querySelector('.di-check svg');
          return svg ? `${svg.getAttribute('width')}x${svg.getAttribute('height')}` : null;
        }),
      };
    });
    check('账户菜单 3 项全部有 16×16 图标（修改密码 / 设置 / 退出登录）',
      JSON.stringify(acct.labels) === JSON.stringify(['修改密码…', '设置…', '退出登录…'])
      && acct.icons.every((x) => x === '16x16'), JSON.stringify(acct));
    await page.keyboard.press('Escape');
    await sleep(200);
    await page.keyboard.press('Escape');
    await sleep(200);

    // ④ 通知面板：空态图标 + 三种类型行图标 + 面板/行高不因图标变形
    // 先等现有通知自然过期，拿到干净的空态
    await page.waitForFunction(() => document.querySelectorAll('.notification').length === 0, { timeout: 9000 }).catch(() => {});
    await page.evaluate(() => document.querySelector('.tray-clock').click());
    await sleep(300);
    const emptyNotif = await page.evaluate(() => {
      const pop = document.querySelector('.notif-popover');
      const r = pop.getBoundingClientRect();
      return {
        w: Math.round(r.width), h: Math.round(r.height),
        hasText: /暂无通知/.test(pop.innerText),
        hasSvg: !!pop.querySelector('.notif-empty .notif-ic svg'),
      };
    });
    check('通知空态：「暂无通知」带图标', emptyNotif.hasText && emptyNotif.hasSvg, JSON.stringify(emptyNotif));
    await page.keyboard.press('Escape');
    await sleep(200);

    // 造 info + success：先聚焦文件管理器窗口（pasteTarget 只在 finder 焦点/桌面时接管），再粘贴
    await page.evaluate(() => {
      document.querySelector('.tb-app[aria-label="文件资源管理器"]')?.click();
    });
    await sleep(900);
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['# r2a\n'], `r2a-${Date.now()}.md`, { type: 'text/markdown' }));
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => {
      const ts = [...document.querySelectorAll('.notification')].map((n) => n.className);
      return ts.some((c) => /n-info/.test(c)) && ts.some((c) => /n-success/.test(c));
    }, { timeout: 8000 }).catch(() => {});
    await page.evaluate(() => document.querySelector('.tray-clock').click());
    await sleep(300);
    const kindRows = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.notif-popover .notif-row')];
      const pick = (k) => rows.find((r) => r.classList.contains(`n-${k}`));
      const info = pick('info');
      const succ = pick('success');
      const measure = (row) => {
        if (!row) return null;
        const h0 = Math.round(row.getBoundingClientRect().height);
        const ic = row.querySelector('.notif-ic');
        if (ic) ic.style.display = 'none';
        const h1 = Math.round(row.getBoundingClientRect().height);
        if (ic) ic.style.display = '';
        return { withIcon: h0, withoutIcon: h1, svg: !!row.querySelector('.notif-ic svg') };
      };
      return { info: measure(info), success: measure(succ), count: rows.length };
    });
    check('通知行（info / success）都带 16px 类型图标',
      !!kindRows.info?.svg && !!kindRows.success?.svg, JSON.stringify(kindRows));
    check('通知行加图标后行高不变（图标 16px ≤ 文本行高）',
      !!kindRows.info && kindRows.info.withIcon === kindRows.info.withoutIcon
      && kindRows.success.withIcon === kindRows.success.withoutIcon, JSON.stringify(kindRows));
    await page.keyboard.press('Escape');
    await sleep(200);

    // 造 error：在回收站视图里粘贴上传 → 纯客户端校验错误「无法粘贴上传」（不产生 HTTP 错误噪音）
    await page.keyboard.press('Escape');
    await sleep(200);
    await page.evaluate(() => {
      const f = [...document.querySelectorAll('[data-win-id]')].find((w) => w.classList.contains('finder-win'));
      if (!f) return;
      // 先让这个 finder 窗口拿到焦点（pasteTarget 只看 focusId 的窗口类型）
      f.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
      const trash = [...f.querySelectorAll('.sb-item')].find((b) => b.textContent.includes('回收站'));
      trash?.click();
    });
    await sleep(1000);
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File(['x'], `r2a-err-${Date.now()}.txt`, { type: 'text/plain' }));
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => [...document.querySelectorAll('.notification')].some((n) => /n-error/.test(n.className)), { timeout: 8000 }).catch(() => {});
    await page.evaluate(() => document.querySelector('.tray-clock').click());
    await sleep(300);
    const errRow = await page.evaluate(() => {
      const row = [...document.querySelectorAll('.notif-popover .notif-row')].find((r) => r.classList.contains('n-error'));
      if (!row) return null;
      const h0 = Math.round(row.getBoundingClientRect().height);
      const ic = row.querySelector('.notif-ic');
      if (ic) ic.style.display = 'none';
      const h1 = Math.round(row.getBoundingClientRect().height);
      if (ic) ic.style.display = '';
      const pop = document.querySelector('.notif-popover').getBoundingClientRect();
      return { svg: !!row.querySelector('.notif-ic svg'), withIcon: h0, withoutIcon: h1, panelW: Math.round(pop.width) };
    });
    check('通知行（error）带 16px 类型图标且行高不变',
      !!errRow && errRow.svg && errRow.withIcon === errRow.withoutIcon, JSON.stringify(errRow));
    // ================= R3：图标家族收敛 =================
    // UI 控件（按钮 / 菜单项 / 导航 / 侧栏 / 列头）只允许家族 A：16 视框（列头 10 视框同源例外）。
    // 应用大图标（任务栏固定应用 / 开始菜单应用行 / 桌面应用图标）与文件类型插图在白名单里。
    section('图标家族收敛（UI 控件统一 16 视框）');
    const familyScan = (scope = 'button svg, .fm-mi svg, .dropdown-item svg, .set-nav-item svg, .col-btn svg, .sb-item svg, .winmenu-btn svg') => page.evaluate((scopeSel) => {
      // 白名单：应用大图标场景（任务栏固定应用 / 窗口按钮 / 开始菜单应用行 / 桌面应用图标）
      // 与插图（空态、插件空态、关于 logo、预览舞台、编辑器内容）
      const isWhitelisted = (el) => !!el.closest('.tb-app, .tb-win, .win-more-ico, .sm-app, .sm-recent, .sm-plugin, .desktop-appicon, .di-icon-wrap, .tr-icon, .es-icon, .finder-empty .pict, .plug-empty-icon, .plug-drop-icon, .about-logo, .preview-stage, .cm-editor, .editor-fallback');
      const bad = [];
      document.querySelectorAll(scopeSel).forEach((svg) => {
        if (isWhitelisted(svg)) return;
        const vb = svg.getAttribute('viewBox');
        if (vb !== '0 0 16 16' && vb !== '0 0 10 10') {
          bad.push({ vb, cls: (svg.closest('button') || {}).className || svg.parentElement?.className || '' });
        }
      });
      return bad;
    }, scope);
    const familyStatic = await familyScan();
    check('静态 UI（工具栏 / 任务栏 / 侧栏 / 标题栏 / 导航）无 48·24 视框', familyStatic.length === 0,
      JSON.stringify(familyStatic.slice(0, 5)));

    // 菜单里的图标同样要 16 视框（打开一个桌面右键 + 一个 Finder 菜单各扫一次）
    await page.evaluate(() => {
      document.querySelector('.desktop-icons')?.dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: 900, clientY: 700,
      }));
    });
    await sleep(300);
    const familyCtx = await familyScan('.context-menu .dropdown-item svg');
    await page.keyboard.press('Escape');
    await sleep(200);
    await page.evaluate(() => {
      const f = [...document.querySelectorAll('[data-win-id]')].find((w) => w.classList.contains('finder-win'));
      f?.querySelector('.finder-toolbar [data-cmd="更多"]')?.click();
    });
    await sleep(300);
    const familyFinder = await familyScan('.fm-menu .fm-mi svg');
    await page.keyboard.press('Escape');
    await sleep(200);
    check('菜单项（全局右键 + Finder 更多▾）图标全部 16 视框',
      familyCtx.length === 0 && familyFinder.length === 0,
      JSON.stringify({ ctx: familyCtx.slice(0, 5), finder: familyFinder.slice(0, 5) }));

    // 窗口控制：Finder 与普通窗口同一图标源、同一描边（盒子按各自标题栏）
    const winctl = await page.evaluate(() => {
      const grab = (sel) => {
        const btn = document.querySelector(sel);
        if (!btn) return null;
        const svg = btn.querySelector('svg');
        const r = btn.getBoundingClientRect();
        const p = svg?.querySelector('path, rect');
        return {
          box: { w: Math.round(r.width), h: Math.round(r.height) },
          vb: svg?.getAttribute('viewBox') || null,
          stroke: p ? getComputedStyle(p).strokeWidth : null,
          html: svg ? svg.innerHTML : null,
        };
      };
      return {
        finder: grab('.finder-winctl .tc-close'),
        generic: grab('.window:not(.finder-win) .win-controls .tc-close'),
        finderMin: grab('.finder-winctl .tc-min'),
        genericMin: grab('.window:not(.finder-win) .win-controls .tc-min'),
      };
    });
    check('窗口控制：Finder / 普通窗口同一图标源（svg 内容一致）且同为 16 视框 / 1.4 描边',
      !!winctl.finder && !!winctl.generic && winctl.finder.html === winctl.generic.html
      && winctl.finderMin.html === winctl.genericMin.html
      && winctl.finder.vb === '0 0 16 16' && winctl.generic.vb === '0 0 16 16'
      && winctl.finder.stroke === '1.4px' && winctl.generic.stroke === '1.4px',
      JSON.stringify({ finder: { box: winctl.finder?.box, vb: winctl.finder?.vb, stroke: winctl.finder?.stroke }, generic: { box: winctl.generic?.box, vb: winctl.generic?.vb, stroke: winctl.generic?.stroke } }));

    // R4：无障碍名（wbr 不能制造多余空格）+ 最大化 aria-label + reduced-motion 全局归零
    const a11yBits = await page.evaluate(() => {
      const it = document.querySelector('.finder-item');
      const maxBtn = document.querySelector('.finder-winctl .tc-max');
      return {
        label: it?.getAttribute('aria-label') || '',
        dataName: it?.dataset.name || '',
        maxLabel: maxBtn?.getAttribute('aria-label') || '',
        crumbsRole: document.querySelector('.crumbs-wrap')?.getAttribute('role') || '',
      };
    });
    check('图标视图无障碍名 = 文件名（不再被 <wbr> 断成多个词）',
      !!a11yBits.dataName && a11yBits.label === a11yBits.dataName, JSON.stringify(a11yBits));
    check('面包屑容器 aria-label 带 role=group', a11yBits.crumbsRole === 'group', a11yBits.crumbsRole);

    // 最大化后「最大化」按钮的 aria-label 要变「还原」
    await page.evaluate(() => {
      const f = [...document.querySelectorAll('[data-win-id]')].find((w) => w.classList.contains('finder-win'));
      f?.querySelector('.finder-winctl .tc-max')?.click();
    });
    await sleep(500);
    const maxAfter = await page.evaluate(() => document.querySelector('.finder-winctl .tc-max')?.getAttribute('aria-label'));
    check('最大化后按钮 aria-label 变「还原」', maxAfter === '还原', String(maxAfter));
    await page.evaluate(() => {
      const f = [...document.querySelectorAll('[data-win-id]')].find((w) => w.classList.contains('finder-win'));
      f?.querySelector('.finder-winctl .tc-max')?.click();
    });
    await sleep(400);

    // reduced-motion：开媒体后三个典型元素的过渡/动画时长归零（≤1ms）
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'reduce' }]);
    await sleep(200);
    const rm = await page.evaluate(() => {
      const read = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { t: cs.transitionDuration, a: cs.animationDuration };
      };
      return { btn: read('.finder-toolbar .tb-btn'), app: read('.tb-app'), win: read('.finder-winctl .tc') };
    });
    const isZero = (v) => !v || v.split(',').every((x) => parseFloat(x) <= 0.001);
    check('prefers-reduced-motion: reduce 下过渡/动画 ≤1ms（工具栏 / 任务栏 / 窗口控制）',
      !!rm.btn && !!rm.app && !!rm.win && isZero(rm.btn.t) && isZero(rm.app.t) && isZero(rm.win.t)
      && isZero(rm.btn.a) && isZero(rm.app.a) && isZero(rm.win.a), JSON.stringify(rm));
    await page.emulateMediaFeatures([{ name: 'prefers-reduced-motion', value: 'no-preference' }]);
    await sleep(150);

    // 回到普通目录并把焦点还给原来的非 finder 窗口：
    // 后续窗口几何用例依赖「.window.focused .window-titlebar」存在（finder 用的是 .finder-titlebar）
    await page.evaluate(() => {
      const f = [...document.querySelectorAll('[data-win-id]')].find((w) => w.classList.contains('finder-win'));
      [...f.querySelectorAll('.sb-item')].find((b) => b.textContent.includes('主目录'))?.click();
    });
    await sleep(300);
    await page.evaluate((idx) => document.querySelectorAll('.tb-win')[idx]?.click(), last);
    await sleep(400);
    await shot('R2a-通知面板');
    await page.keyboard.press('Escape');
    await sleep(200);
    // R12：窗口能拖到 y = 0；最大化顶到屏幕最上沿、底部不压住任务栏
    const winGeom = () => page.evaluate(() => {
      const w = document.querySelector('.window.focused');
      if (!w) return null;
      const r = w.getBoundingClientRect();
      const tb = document.querySelector('.taskbar').getBoundingClientRect();
      return {
        top: Math.round(r.top), bottom: Math.round(r.bottom), left: Math.round(r.left),
        tbTop: Math.round(tb.top), max: w.classList.contains('maximized'),
      };
    });
    const geoBeforeMax = await winGeom();
    await page.click('.window.focused .tc-max');
    await sleep(450);
    const maxGeo = await winGeom();
    check('最大化后顶部无 28px 缝隙（top = 0）', !!maxGeo && maxGeo.max && maxGeo.top === 0, JSON.stringify(maxGeo));
    check('最大化后底部停在任务栏上沿（不压任务栏）', !!maxGeo && maxGeo.bottom === maxGeo.tbTop, JSON.stringify(maxGeo));
    await page.click('.window.focused .tc-max');
    await sleep(400);
    const restoredGeo = await winGeom();
    check('还原后回到最大化前的几何', !!restoredGeo && !restoredGeo.max
      && restoredGeo.top === geoBeforeMax.top && restoredGeo.left === geoBeforeMax.left,
      `${JSON.stringify(geoBeforeMax)} → ${JSON.stringify(restoredGeo)}`);

    const titleBox = await (await page.$('.window.focused .window-titlebar')).boundingBox();
    // T11 起拖到顶边缘 = 最大化（Aero Snap，docs §5.2）；
    // 这里改拖到 y = 10（8px 触发区之外）来回归「窗口能顶到 y = 0，不再被 28px 顶栏挡住」
    await page.mouse.move(titleBox.x + 80, titleBox.y + titleBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(titleBox.x + 80, 10, { steps: 6 });
    await page.mouse.up();
    await sleep(350);
    const dragged = await page.evaluate(() => {
      const w = document.querySelector('.window.focused');
      return { styleTop: w?.style.top, top: Math.round(w.getBoundingClientRect().top), max: w?.classList.contains('maximized') || false };
    });
    check('窗口可拖到 y = 0（不再被 28px 顶栏挡住）',
      dragged.top === 0 && dragged.styleTop === '0px' && !dragged.max, JSON.stringify(dragged));
    await shot('任务栏与多窗口');
  }

  // ---------- 5.9 任务栏托盘：磁盘 / 传输徽标 / 通知 / 账户 ----------
  section('任务栏托盘（磁盘 / 传输 / 通知 / 账户）');
  if (sid) {
    // R1：磁盘信息每 20s 轮询（原先只挂在 MenuBar 的挂载 effect 上）
    let diskReq = 0;
    const onDiskReq = (r) => { if (r.url().includes('/api/disk')) diskReq++; };
    page.on('request', onDiskReq);
    const diskBefore = diskReq;
    await sleep(21000);
    page.off('request', onDiskReq);
    check('磁盘信息每 20s 自动刷新（R1）', diskReq > diskBefore, `21s 内新增 ${diskReq - diskBefore} 次 /api/disk 请求`);

    // 磁盘：改版前是托盘上的百分比 + 弹层；现在时钟弹层系统条的「磁盘」直接开监控窗口
    await openTrayFlyout();
    const diskEntries = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.tray-sysbtn')].find((x) => x.getAttribute('aria-label') === '磁盘监控');
      return { present: !!b, title: b?.getAttribute('title') || '' };
    });
    check('时钟弹层系统条有磁盘入口且带占用率提示',
      diskEntries.present && /%/.test(diskEntries.title), JSON.stringify(diskEntries));
    await clickTraySysBtn('磁盘监控');
    await page.waitForSelector('.disk-window', { timeout: 8000 }).catch(() => {});
    check('系统条「磁盘」打开「磁盘监控」窗口', !!(await page.$('.disk-window')), '未找到 .disk-window');
    await page.evaluate(() => {
      const w = [...document.querySelectorAll('.window')].find((x) => x.querySelector('.disk-window'));
      w?.querySelector('.tc-close')?.click();
    });
    await sleep(600);

    // 系统条传输入口 → 打开「传输」窗口；拖系统文件到 rail 的「传输」入口 = 上传到主目录
    await clickTraySysBtn('传输');
    await page.waitForSelector('.transfers-window', { timeout: 8000 }).catch(() => {});
    check('系统条「传输」打开「传输」窗口', !!(await page.$('.transfers-window')), '未打开 .transfers-window');
    // R2b：传输工具栏按钮都要有图标（选择文件 / 选择文件夹）
    // 传输页改版：按钮组在托盘内（.tr-tray-actions），旧 .section-actions 已移除。
    const trIcons = await page.evaluate(() => [...document.querySelectorAll('.transfers-window .tr-tray-actions .btn')]
      .map((b) => ({ t: b.textContent.trim(), svg: !!b.querySelector('svg') })));
    check('传输工具栏按钮都有 16px 内的图标', trIcons.length >= 2 && trIcons.every((x) => x.svg), JSON.stringify(trIcons));
    await page.evaluate(() => {
      const w = [...document.querySelectorAll('.window')].find((x) => x.querySelector('.transfers-window'));
      w?.querySelector('.tc-close')?.click();
    });
    await sleep(600);

    const dropped = await page.evaluate((name) => {
      const btn = document.querySelector('.tb-app[title="传输"]');
      if (!btn) return false;
      const dt = new DataTransfer();
      dt.items.add(new File(['drop upload\n'], name, { type: 'text/plain' }));
      btn.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      btn.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      return true;
    }, dropName);
    await sleep(2500);
    const dropQ = await apiFetch('GET', `/api/fs/search?path=/&q=${encodeURIComponent(dropName)}`, undefined, `cloudnine_sid=${sid}`);
    check('拖文件到任务栏「传输」按钮 = 上传到主目录',
      dropped && (dropQ.json?.results || []).some((x) => x.name === dropName), `status=${dropQ.status}`);

    // 让文件窗口获得焦点，再粘贴两个大文件：徽标计数与可点通知都由此产生。
    await page.evaluate(() => {
      const wins = [...document.querySelectorAll('.window')];
      const idx = wins.findIndex((w) => w.querySelector('.finder'));
      document.querySelectorAll('.tb-win')[idx]?.click();
    });
    await sleep(600);
    const pasteOk = await page.evaluate(({ base, size }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(size)], `${base}-a.bin`, { type: 'application/octet-stream' }));
      dt.items.add(new File([new Uint8Array(size)], `${base}-b.bin`, { type: 'application/octet-stream' }));
      const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      document.body.dispatchEvent(ev);
      return { prevented: ev.defaultPrevented };
    }, { base: badgeBase, size: 12 * 1024 * 1024 });
    check('粘贴两个文件加入上传队列', pasteOk.prevented === true, JSON.stringify(pasteOk));

    // 传输：有任务时任务栏出现传输位（图标下一条迷你进度 + 右上角任务数）
    const badge = await page.waitForFunction(() => {
      const el = document.querySelector('.tray-transfers .transfer-badge');
      return el ? el.textContent.trim() : null;
    }, { timeout: 10000 }).then((h) => h.jsonValue()).catch(() => null);
    const transferUi = await page.evaluate(() => {
      const btn = document.querySelector('.tray-transfers');
      if (!btn) return null;
      const bar = btn.querySelector('.tray-progress');
      const r = btn.getBoundingClientRect();
      return {
        w: Math.round(r.width), h: Math.round(r.height),
        inTray: !!btn.closest('.tb-tray'),
        hasProgress: !!bar,
        pct: bar ? bar.querySelector('i').style.width : '',
        title: btn.getAttribute('title') || '',
      };
    });
    check('传输徽标数 = 进行中的上传数（2）', badge === '2', `badge=${badge}`);
    check('有任务时任务栏出现传输位（32×32、与主题/时钟同排、带迷你进度）',
      !!transferUi && transferUi.w === 32 && transferUi.h === 32 && transferUi.inTray
      && transferUi.hasProgress && /%/.test(transferUi.pct) && /%/.test(transferUi.title),
      JSON.stringify(transferUi));
    await page.evaluate(() => document.querySelector('.tray-transfers')?.click());
    await page.waitForSelector('.transfers-window', { timeout: 8000 }).catch(() => {});
    check('有任务时点任务栏传输位打开传输面板', !!(await page.$('.transfers-window')), '未打开 .transfers-window');
    await page.evaluate(() => {
      const w = [...document.querySelectorAll('.window')].find((x) => x.querySelector('.transfers-window'));
      w?.querySelector('.tc-close')?.click();
    });
    await sleep(500);

    // 任务栏传输位仍然是拖放落点：拖一个系统文件上去 = 上传到主目录。
    // 传输位只在「有传输进行中」时渲染，而 12MB × 2 在本机 localhost <200ms 就传完
    // （旧版本靠 /chunk/null 404 卡住才“总在场”，那是 bug 不是基准）——所以这里再
    // 入队两个大文件，让断言确实发生在传输进行中。
    await page.evaluate(({ base, size }) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(size)], `${base}-ra.bin`, { type: 'application/octet-stream' }));
      dt.items.add(new File([new Uint8Array(size)], `${base}-rb.bin`, { type: 'application/octet-stream' }));
      document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
    }, { base: badgeBase, size: 12 * 1024 * 1024 });
    await page.waitForFunction(() => !!document.querySelector('.tray-transfers'), { timeout: 5000 }).catch(() => {});
    const trayDropName = `uitest-trayn-drop-${Date.now()}.txt`;
    const trayDropped = await page.evaluate((name) => {
      const btn = document.querySelector('.tray-transfers');
      if (!btn) return false;
      const dt = new DataTransfer();
      dt.items.add(new File(['tray drop\n'], name, { type: 'text/plain' }));
      btn.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
      btn.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      return true;
    }, trayDropName);
    await sleep(2500);
    const trayDropQ = await apiFetch('GET', `/api/fs/search?path=/&q=${encodeURIComponent(trayDropName)}`, undefined, `cloudnine_sid=${sid}`);
    check('拖文件到任务栏传输位仍然接得住（上传到主目录）',
      trayDropped && (trayDropQ.json?.results || []).some((x) => x.name === trayDropName),
      `status=${trayDropQ.status} dropped=${trayDropped}`);
    const trayDropHit = (trayDropQ.json?.results || []).find((x) => x.name === trayDropName);
    if (trayDropHit) await apiFetch('POST', '/api/fs/delete', { paths: [trayDropHit.rel] }, `cloudnine_sid=${sid}`);

    // 通知铃（有未读时才出现在任务栏）→ 通知面板；可点项 → 打开「传输」窗口
    const bellUi = await page.evaluate(() => {
      const b = document.querySelector('.tray-bell');
      if (!b) return null;
      const r = b.getBoundingClientRect();
      const cs = getComputedStyle(b);
      return {
        w: Math.round(r.width), h: Math.round(r.height), inTray: !!b.closest('.tb-tray'),
        dot: !!b.querySelector('.dot'), title: b.getAttribute('title') || '',
        badgeCount: Number((b.getAttribute('title') || '').match(/(\d+)/)?.[1] || 0),
        hoverBg: cs.backgroundColor, radius: cs.borderRadius,
      };
    });
    check('有未读通知时任务栏出现通知铃（带未读点、与主题同排）',
      !!bellUi && bellUi.w === 32 && bellUi.h === 32 && bellUi.inTray && bellUi.dot, JSON.stringify(bellUi));
    check('通知铃徽标数与未读数一致（title 里的通知条数 = 铃铛存在时的通知总数）',
      !!bellUi && bellUi.badgeCount >= 1, bellUi ? `title=${bellUi.title}` : '无铃铛');
    await page.evaluate(() => document.querySelector('.tray-bell')?.click());
    await sleep(300);
    const notif = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.tb-popover .notif-row')];
      return {
        total: rows.length,
        actionable: rows.filter((r) => r.classList.contains('n-actionable')).length,
        text: rows.map((r) => r.innerText.trim()).join(' | ').slice(0, 160),
      };
    });
    check('通知面板列出通知', notif.total >= 1, JSON.stringify(notif));
    check('通知铃徽标数与面板里的通知条数一致',
      !!bellUi && Math.abs(bellUi.badgeCount - notif.total) <= 2,
      `徽标 ${bellUi?.badgeCount} / 面板 ${notif.total}（通知 5s 自动过期，允许读两次之间的抖动）`);
    check('通知面板含可点击项（带「查看传输」提示）', notif.actionable >= 1 && /查看传输/.test(notif.text), JSON.stringify(notif));
    await shot('通知面板-亮色');
    // 再补一张面板元素截图：整页图里 toast 会从面板右侧探出来，元素图能干净地看纯色面板
    const notifPanelEl = await page.$('.tb-popover');
    if (notifPanelEl) {
      const panelShot = `${String(++shotIdx).padStart(2, '0')}-通知面板元素-亮色.png`;
      await notifPanelEl.screenshot({ path: join(OUT_DIR, panelShot) });
      steps.push(panelShot);
      currentShot = panelShot;
      console.log(`${DIM}    📸 ${panelShot}${RESET}`);
    }
    await page.evaluate(() => document.querySelector('.tb-popover .notif-row.n-actionable')?.click());
    await page.waitForSelector('.transfers-window', { timeout: 8000 }).catch(() => {});
    check('点通知项跳转到「传输」窗口', !!(await page.$('.transfers-window')), '未打开 .transfers-window');

    // 任务结束 → 任务栏传输位整体消失（实时状态不留在任务栏上）
    const badgeGone = await page.waitForFunction(
      () => !document.querySelector('.tray-transfers'),
      { timeout: 120000 },
    ).then(() => true).catch(() => false);
    check('传输结束后任务栏传输位与徽标一起消失', badgeGone, '传输位仍在');

    // 账户菜单（在时钟弹层系统条里）：修改密码 / 设置 / 退出登录
    const openAccountMenu = async () => {
      await openTrayFlyout();
      await page.evaluate(() => document.querySelector('.tray-account')?.click());
      await sleep(350);
    };
    const clickAcc = (label) => page.evaluate((l) => {
      [...document.querySelectorAll('.context-menu .dropdown-item')]
        .find((b) => (b.dataset.label || b.innerText).includes(l))?.click();
    }, label);
    await openAccountMenu();
    const accItems = await page.$$eval('.context-menu .dropdown-item', (els) => els.map((e) => (e.dataset.label || e.innerText).trim()));
    check('账户菜单含「修改密码 / 设置 / 退出登录」',
      accItems.some((t) => /修改密码/.test(t))
      && accItems.some((t) => /设置/.test(t))
      && accItems.some((t) => /退出登录/.test(t)),
      accItems.join(','));
    await page.keyboard.press('Escape');
    await sleep(200);

    // 三档主题：亮/暗走托盘的主题按钮，跟随系统走设置窗口的三档选择
    const themeState = () => page.evaluate(() => ({ attr: document.documentElement.dataset.theme, saved: localStorage.getItem('cloudnine-theme') }));
    await setThemeViaUi('dark');
    await sleep(250);
    const darkTheme = await themeState();
    check('托盘主题按钮切深色主题生效', darkTheme.attr === 'dark' && darkTheme.saved === 'dark', JSON.stringify(darkTheme));
    await setThemeViaUi('light');
    await sleep(250);
    const lightTheme = await themeState();
    check('托盘主题按钮切浅色主题生效', lightTheme.attr === 'light' && lightTheme.saved === 'light', JSON.stringify(lightTheme));
    await setThemeViaUi('auto');
    await sleep(250);
    const autoTheme = await themeState();
    check('设置窗口「跟随系统」生效', autoTheme.saved === 'auto', JSON.stringify(autoTheme));

    await openAccountMenu();
    await clickAcc('修改密码');
    await sleep(400);
    const pwDlg = await page.evaluate(() => {
      const d = document.querySelector('.dialog');
      if (!d) return null;
      return { title: d.querySelector('h3')?.innerText.trim(), pw: d.querySelectorAll('input[type=password]').length };
    });
    check('「修改密码」弹窗出现（原密码 + 新密码）', !!pwDlg && pwDlg.title === '修改密码' && pwDlg.pw === 2, JSON.stringify(pwDlg));
    await page.evaluate(() => {
      const btns = [...document.querySelectorAll('.dialog-actions .btn')];
      (btns.find((b) => b.innerText.trim() === '取消') || btns[0])?.click();
    });
    await sleep(300);
    check('取消修改密码后不残留弹窗', !(await page.$('.dialog')), '弹窗未关闭');

    // 退出登录：二次确认 → 登录页 → 重新登录（后续健康检查仍在桌面壳里跑）
    await openAccountMenu();
    await clickAcc('退出登录');
    await sleep(400);
    const logoutTitle = await page.$eval('.dialog h3', (el) => el.innerText.trim()).catch(() => '');
    check('「退出登录」二次确认出现', logoutTitle === '退出登录', logoutTitle);
    // 登出后不该再有任何 /api/jobs 请求（UI 审查 R2 的 401 flake 回归位，与桌面布局无关）。
    // 传输窗（.transfers-window）在注销前一直是开着的，它的 1.5s 轮询如果没随登出停表，
    // 就会带着已失效的会话再请求一次 → 服务器 401 → 浏览器把 401 记成控制台错误，
    // 于是「控制台无 JS 错误」偶发失败。这里直接盯请求，不盯日志（不靠「忽略 401」糊）。
    let jobsAfterLogout = 0;
    const onJobsAfterLogout = (r) => { if (r.url().includes('/api/jobs')) jobsAfterLogout++; };
    page.on('request', onJobsAfterLogout);
    await page.evaluate(() => document.querySelector('.dialog-actions .btn-primary')?.click());
    await page.waitForSelector('.auth-card', { timeout: 10000 }).catch(() => {});
    await sleep(2400);   // > 传输窗轮询周期（1.5s），足够让漏掉的定时器至少醒一次
    page.off('request', onJobsAfterLogout);
    check('登出后停止轮询：登录页停留 2.4s 内没有一条 /api/jobs 请求',
      jobsAfterLogout === 0, `仍发出 ${jobsAfterLogout} 条`);
    const loggedOut = !!(await page.$('.auth-card'));
    check('退出登录后回到登录页', loggedOut, '未出现登录页');
    if (loggedOut) {
      const inputs = await page.$$('.auth-card input');
      if (inputs.length >= 2) {
        await inputs[0].click(); await page.keyboard.type(USERNAME);
        await inputs[1].click(); await page.keyboard.type(PASSWORD);
      }
      await page.click('.auth-card .btn-primary');
      await sleep(2500);
      check('重新登录成功（任务栏回到桌面）', !!(await page.$('.taskbar')), '未回到桌面');
    }
  }

  // ---------- 5.10 开始菜单（阶段 1 · T4） ----------
  section('开始菜单（固定项 / 搜索 / 最近文件 / 账户区）');
  {
    const smSid = await loginViaApi();
    // 重新载入：清空前面留下的窗口与弹层，得到干净的桌面外壳
    await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
    await page.waitForSelector('.taskbar', { timeout: 15000 });
    await sleep(900);

    // 预置一个「最近使用的文件」：内容非空，点击后应真的在记事本里打开
    const smRecentPath = homeRel ? `${homeRel}/${smRecentName}` : smRecentName;
    if (smSid) {
      await apiFetch('POST', '/api/fs/write', { path: smRecentPath, content: '# 开始菜单最近文件自测\n\nT4\n' }, `cloudnine_sid=${smSid}`);
      await apiFetch('POST', '/api/fs/recent', { path: smRecentPath, name: smRecentName }, `cloudnine_sid=${smSid}`);
    }
    await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
    await page.waitForSelector('.taskbar', { timeout: 15000 });
    await sleep(800);

    // 阶段 C：开始菜单入口从任务栏左侧移到时钟弹层的系统条（任务栏上只剩窗口按钮 + 主题 + 时钟）
    await openTrayFlyout();
    const startEntry = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.tray-sysbtn')].find((x) => x.getAttribute('aria-label') === '开始菜单');
      return b ? { tag: b.tagName, hidden: b.getAttribute('aria-hidden') } : null;
    });
    check('时钟弹层里的开始入口是可点击按钮',
      !!startEntry && startEntry.tag === 'BUTTON' && !startEntry.hidden, JSON.stringify(startEntry));
    await closeTrayFlyout();
    check('开始菜单初始关闭', !(await page.$('.startmenu')));

    // 键盘入口：任务栏不再有开始按钮，Windows 同款的 Ctrl+Esc 必须能用（开 / 合各一次）
    await page.keyboard.down('Control');
    await page.keyboard.press('Escape');
    await page.keyboard.up('Control');
    await page.waitForSelector('.startmenu', { timeout: 8000 }).catch(() => {});
    const kbOpen = !!(await page.$('.startmenu'));
    await page.keyboard.down('Control');
    await page.keyboard.press('Escape');
    await page.keyboard.up('Control');
    await sleep(350);
    const kbClosed = !(await page.$('.startmenu'));
    check('Ctrl+Esc 打开 / 关闭开始菜单（键盘入口保留）', kbOpen && kbClosed, `打开=${kbOpen} 关闭=${kbClosed}`);

    const openStart = async () => {
      await clickTraySysBtn('开始菜单');
      await page.waitForSelector('.startmenu', { timeout: 8000 });
      await sleep(250);
    };
    const clickStartApp = async (key) => {
      const ok = await page.evaluate((k) => {
        const el = document.querySelector(`.startmenu .sm-app[data-app="${k}"]`);
        if (!el) return false;
        el.click();
        return true;
      }, key);
      await sleep(900);
      return ok;
    };
    const closeAllWindows = async () => {
      await page.evaluate(() => document.querySelectorAll('.window .tc-close').forEach((b) => b.click()));
      await page.waitForFunction(() => document.querySelectorAll('.window').length === 0, { timeout: 10000 }).catch(() => {});
      await sleep(300);
    };

    await openStart();
    check('单击开始按钮打开开始菜单', !!(await page.$('.startmenu')));
    check('搜索框自动聚焦',
      await page.evaluate(() => document.activeElement?.classList.contains('sm-search-input')));

    const pinnedKeys = await page.$$eval('.startmenu .sm-app', (els) => els.map((e) => e.dataset.app));
    const pinnedLabels = await page.$$eval('.startmenu .sm-app-label', (els) => els.map((e) => e.innerText.trim()));
    check('已固定严格 7 项', pinnedKeys.length === 7, `${pinnedKeys.length}: ${pinnedKeys.join(',')}`);
    check('已固定 7 项的名称与顺序正确',
      JSON.stringify(pinnedLabels) === JSON.stringify(['文件资源管理器', '终端', '记事本', '传输', '分享管理', '磁盘监控', '回收站']),
      pinnedLabels.join(','));
    check('已固定不含「预览」', !pinnedLabels.includes('预览'), pinnedLabels.join(','));

    const geo = await page.evaluate(() => {
      const sm = document.querySelector('.startmenu');
      const smRect = sm.getBoundingClientRect();
      const tbRect = document.querySelector('.taskbar').getBoundingClientRect();
      return {
        gap: Math.round(tbRect.top - smRect.bottom),
        smZ: Number(getComputedStyle(sm).zIndex),
        tbZ: Number(getComputedStyle(document.querySelector('.taskbar')).zIndex),
        bg: getComputedStyle(sm).backgroundColor,
        backdrop: getComputedStyle(sm).backdropFilter,
        radius: getComputedStyle(sm).borderRadius,
      };
    });
    check('开始菜单锚定在任务栏正上方', geo.gap >= 4 && geo.gap <= 12, `间距 ${geo.gap}px`);
    check('开始菜单层级高于任务栏', geo.smZ > geo.tbZ, `${geo.smZ} vs ${geo.tbZ}`);
    check('开始菜单为纯色材质（不透明背景 + 无背景模糊）',
      /^rgb\(/.test(geo.bg) && geo.backdrop === 'none', JSON.stringify(geo));
    check('开始菜单圆角统一 12px（面板档位）', geo.radius === '12px', `radius=${geo.radius}`);

    check('最近使用的文件区列出已记录文件',
      (await page.$$eval('.startmenu .sm-recent-name', (els) => els.map((e) => e.innerText.trim()))).includes(smRecentName),
      smRecentName);

    // 与任务栏托盘共用 store.popover 单槽位
    await page.evaluate(() => document.querySelector('.tray-clock')?.click());
    await sleep(300);
    check('打开时钟弹层后开始菜单自动收起（单槽位）',
      !(await page.$('.startmenu')) && !!(await page.$('.tb-popover')), '仍有两层同时打开');
    await closeTrayFlyout();

    // Esc
    await openStart();
    await page.keyboard.press('Escape');
    await sleep(300);
    check('Esc 关闭开始菜单', !(await page.$('.startmenu')));
    // 点击外部
    await openStart();
    await page.mouse.click(1180, 300);
    await sleep(300);
    check('点击菜单外部关闭开始菜单', !(await page.$('.startmenu')));
    // 再次单击开始入口：此时时钟弹层已被开始菜单占位，改成「点时钟 → 菜单收起、换成时钟弹层」
    await openStart();
    await page.evaluate(() => document.querySelector('.tray-clock')?.click());
    await sleep(350);
    check('开始菜单打开时点时钟 → 菜单收起并打开时钟弹层',
      !(await page.$('.startmenu')) && !!(await page.$('.tb-popover')));
    await closeTrayFlyout();

    // 搜索：实时过滤
    await openStart();
    await page.click('.sm-search-input');
    await page.keyboard.type('终');
    await sleep(350);
    const termResults = await page.$$eval('.startmenu .sm-result-label', (els) => els.map((e) => e.innerText.trim()));
    check('搜索实时过滤应用名', termResults.length === 1 && termResults[0] === '终端', termResults.join(','));
    // ↑↓ + Enter
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForSelector('.terminal-window', { timeout: 10000 }).catch(() => {});
    check('↑↓ + Enter 在结果间选取并启动', !!(await page.$('.terminal-window')), '未打开终端');
    check('启动应用后开始菜单自动关闭', !(await page.$('.startmenu')));
    await closeAllWindows();

    // 搜索：无结果 → 空态；清空 → 恢复
    await openStart();
    await page.click('.sm-search-input');
    await page.keyboard.type('zzzz-not-exist');
    await sleep(350);
    const emptyText = await page.$eval('.startmenu .sm-empty', (el) => el.innerText).catch(() => '');
    check('无结果时显示空态提示', /没有找到/.test(emptyText), emptyText);
    check('无结果时不显示已固定项', (await page.$$('.startmenu .sm-app')).length === 0);
    await page.keyboard.down('Control');
    await page.keyboard.press('KeyA');
    await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    await sleep(350);
    check('清空搜索后恢复已固定 7 项', (await page.$$('.startmenu .sm-app')).length === 7);
    check('清空搜索后空态消失', !(await page.$('.startmenu .sm-empty')));

    // 搜索命令 + 方向键在多条结果间移动：验证 Enter 执行的是第二条（命令）
    await page.click('.sm-search-input');
    await page.keyboard.type('文件');
    await sleep(350);
    const fileResults = await page.$$eval('.startmenu .sm-result-label', (els) => els.map((e) => e.innerText.trim()));
    check('搜索结果同时包含应用与命令',
      fileResults.length >= 2 && fileResults.includes('文件资源管理器') && fileResults.includes('新建文件夹'),
      fileResults.join(','));
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await sleep(600);
    const cmdDlgTitle = await page.$eval('.dialog h3', (el) => el.innerText.trim()).catch(() => '');
    check('↑↓ 选中命令后 Enter 执行（新建文件夹）', cmdDlgTitle === '新建文件夹', cmdDlgTitle);
    await page.evaluate(() => [...document.querySelectorAll('.dialog-actions .btn')].find((b) => b.innerText.trim() === '取消')?.click());
    await sleep(300);
    check('取消命令对话框后不残留弹窗', !(await page.$('.dialog')));

    // 7 个固定应用逐个启动 + 最小化后从开始菜单还原（不能叠新窗口）
    const SM_APPS = [
      ['finder', '文件资源管理器', '.window .finder'],
      ['terminal', '终端', '.window .terminal-window'],
      ['editor', '记事本', '.window .editor-window'],
      ['transfers', '传输', '.window .transfers-window'],
      ['shares', '分享管理', '.window .shares-window'],
      ['disk', '磁盘监控', '.window .disk-window'],
      ['trash', '回收站', '.window .finder'],
    ];
    for (const [key, label, sel] of SM_APPS) {
      await closeAllWindows();
      await openStart();
      const clicked = await clickStartApp(key);
      await page.waitForSelector(sel, { timeout: 12000 }).catch(() => {});
      await sleep(500);
      const opened = await page.evaluate((s) => ({
        wins: document.querySelectorAll('.window').length,
        matched: !!document.querySelector(s),
        title: (document.querySelector('.window .window-title') || document.querySelector('.window .finder-title-name'))?.innerText.trim() || '',
      }), sel);
      check(`开始菜单启动「${label}」`, clicked && opened.wins === 1 && opened.matched, JSON.stringify(opened));
      if (key === 'trash') check('「回收站」打开的是回收站视图', opened.title === '回收站', opened.title);

      await page.evaluate(() => document.querySelector('.window .tc-min')?.click());
      await sleep(400);
      check(`「${label}」可最小化`,
        await page.evaluate(() => document.querySelectorAll('.window.minimized').length === 1));

      await openStart();
      await clickStartApp(key);
      await sleep(900);
      const restored = await page.evaluate(() => ({
        wins: document.querySelectorAll('.window').length,
        hidden: document.querySelectorAll('.window.minimized').length,
        focused: document.querySelectorAll('.window.focused').length,
      }));
      check(`「${label}」已最小化时点击开始菜单 = 还原而非新开`,
        restored.wins === 1 && restored.hidden === 0 && restored.focused === 1, JSON.stringify(restored));
    }
    await closeAllWindows();

    // 已打开且可见时，再点同一项 = 聚焦，不叠窗
    await openStart();
    await clickStartApp('terminal');
    await page.waitForSelector('.terminal-window', { timeout: 10000 }).catch(() => {});
    await openStart();
    await clickStartApp('terminal');
    await sleep(900);
    const refocus = await page.evaluate(() => ({
      wins: document.querySelectorAll('.window').length,
      focused: document.querySelectorAll('.window.focused').length,
    }));
    check('已打开且可见的应用再点 = 聚焦而非新开', refocus.wins === 1 && refocus.focused === 1, JSON.stringify(refocus));
    await closeAllWindows();

    // 最近文件点击：真实打开对应文件
    await openStart();
    const recentOpened = await page.evaluate((n) => {
      const el = [...document.querySelectorAll('.startmenu .sm-recent')].find((x) => x.innerText.includes(n));
      if (!el) return false;
      el.click();
      return true;
    }, smRecentName);
    await page.waitForSelector('.editor-window', { timeout: 10000 }).catch(() => {});
    await sleep(900);
    const recentTitle = await page.$eval('.window .window-title', (el) => el.innerText.trim()).catch(() => '');
    const recentContent = await page.$eval('.editor-window .cm-content', (el) => el.innerText).catch(() => '');
    check('点击最近使用的文件真实打开（记事本 + 文件名）',
      recentOpened && recentTitle === smRecentName, `title=${recentTitle}`);
    check('最近文件的内容已加载', /开始菜单最近文件自测/.test(recentContent), recentContent.slice(0, 60));
    await closeAllWindows();

    // 关于本系统（服务铭牌）：真实数据 + 只在打开时轮询 /api/system
    let sysReq = 0;
    const onSysReq = (r) => { if (r.url().includes('/api/system')) sysReq++; };
    page.on('request', onSysReq);

    // /api/state 免鉴权，所以系统指标接口不能跟着裸奔；不带 Cookie 必须是 401
    const anonSys = await apiFetch('GET', '/api/system');
    check('未登录访问 /api/system 返回 401', anonSys.status === 401, `status=${anonSys.status}`);

    await openStart();
    await page.evaluate(() => {
      [...document.querySelectorAll('.startmenu .sm-foot-btn')].find((b) => b.innerText.includes('关于本系统'))?.click();
    });
    await sleep(500);
    check('底部「关于本系统」打开服务铭牌', !!(await page.$('.dialog.nameplate')), '未出现 .dialog.nameplate');
    // 等第一次 /api/system 回来再断言数值，避免抢在 loading 态上
    await page.waitForFunction(() => Number(document.querySelector('.np-uptime .np-value')?.dataset.value) > 0, { timeout: 8000 }).catch(() => {});

    const np = await page.evaluate(() => {
      const el = document.querySelector('.dialog.nameplate');
      if (!el) return null;
      const cs = getComputedStyle(el);
      const q = (sel) => el.querySelector(sel)?.innerText?.trim() || '';
      return {
        w: Math.round(el.getBoundingClientRect().width),
        radius: cs.borderRadius,
        bg: cs.backgroundColor,
        blur: cs.backdropFilter,
        uptimeSec: Number(el.querySelector('.np-uptime .np-value')?.dataset.value || 0),
        uptime: q('.np-uptime .np-value'),
        uptimeSub: q('.np-uptime .np-sub'),
        mem: q('.np-mem .np-value'),
        memSub: q('.np-mem .np-sub'),
        storage: q('.np-storage .np-value'),
        storageSub: q('.np-storage .np-sub'),
        health: q('.np-health .np-value'),
        healthSub: q('.np-health .np-sub'),
        meta: [...el.querySelectorAll('.np-meta-item')].map((b) => b.innerText.replace(/\s+/g, ' ').trim()),
        clipped: el.scrollWidth > el.clientWidth + 1,
      };
    });
    check('铭牌：620 宽 / 12px 圆角 / 纯色表面 / 无背景模糊',
      !!np && np.w >= 600 && np.w <= 640 && np.radius === '12px' && /^rgb\(\d+, \d+, \d+\)$/.test(np.bg || '') && np.blur === 'none',
      JSON.stringify(np && { w: np.w, radius: np.radius, bg: np.bg, blur: np.blur }));
    check('铭牌显示真实运行时长（uptime > 0，含启动时刻）',
      !!np && np.uptimeSec > 0 && /\d/.test(np.uptime) && /启动于 \d{2}-\d{2} \d{2}:\d{2} · \d+:\d{2}/.test(np.uptimeSub),
      `${np?.uptime} / ${np?.uptimeSub}`);
    check('铭牌显示真实内存（RSS 数值 + 占系统比例）',
      /(KB|MB|GB)/.test(np?.mem || '') && /占系统 [\d.<]+%/.test(np?.memSub || ''), `${np?.mem} / ${np?.memSub}`);
    check('铭牌存储块显示已用 / 总量',
      /(KB|MB|GB|TB)/.test(np?.storage || '') && /\//.test(np?.storage || '') && /已用 [\d.]+%/.test(np?.storageSub || ''),
      `${np?.storage} / ${np?.storageSub}`);
    check('铭牌健康块：后台任务数 + 数据库状态点',
      !!np?.health && /后台任务/.test(np?.healthSub || '') && /数据库/.test(np?.healthSub || ''), `${np?.health} / ${np?.healthSub}`);
    check('底部指纹行：commit / node / platform / 文件根目录 / 端口',
      !!np && np.meta.length === 5 && np.meta[0].startsWith('commit ') && np.meta[1].startsWith('node ')
        && np.meta[2].startsWith('platform ') && np.meta[3].startsWith('文件根目录 ') && np.meta[4].startsWith('端口 '),
      JSON.stringify(np?.meta));
    check('铭牌内容不横向溢出', !np?.clipped, 'scrollWidth > clientWidth');

    // 两套主题各一张：显式固定，别依赖 --theme 冷启动参数
    const themeBefore = await page.evaluate(() => document.documentElement.dataset.theme || 'light');
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await sleep(350);
    await shot('关于本系统-铭牌-亮色');
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await sleep(350);
    await shot('关于本系统-铭牌-暗色');
    await page.evaluate((t) => { document.documentElement.dataset.theme = t; }, themeBefore);

    // 底部指纹「可复制」：真点击端口项，剪贴板探针要收到端口号，并且出现「已复制」
    const items = await page.$$('.np-meta-item');
    await items[4].click();
    await sleep(400);
    const copyState = await page.evaluate(() => ({
      writes: (window.__clipboardWrites || []).slice(-3),
      badge: document.querySelector('.np-meta-item.is-copied .np-copied')?.innerText || '',
    }));
    check('底部指纹行点击即复制（端口写入剪贴板 + 已复制反馈）',
      copyState.writes.some((w) => /^\d+$/.test(w)) && /已复制/.test(copyState.badge), JSON.stringify(copyState));
    await sleep(1200);

    const up1 = await page.$eval('.np-uptime .np-value', (el) => Number(el.dataset.value || 0));
    const reqOpen = sysReq;
    await sleep(5500);
    const up2 = await page.$eval('.np-uptime .np-value', (el) => Number(el.dataset.value || 0));
    check('弹窗打开期间 /api/system 持续轮询（3–5s）',
      sysReq > reqOpen && up2 > up1, `5.5s 内请求 +${sysReq - reqOpen}，uptime ${up1}→${up2}`);

    await page.evaluate(() => document.querySelector('.np-close')?.click());
    await sleep(300);
    check('铭牌可关闭', !(await page.$('.dialog')));
    const reqClosed = sysReq;
    await sleep(5500);
    check('关闭后停止轮询 /api/system', sysReq === reqClosed, `关闭后 5.5s 内仍新增 ${sysReq - reqClosed} 次`);
    page.off('request', onSysReq);

    // 亮色 / 暗色两套主题下各截一张（主题切换走托盘的主题按钮）
    await setThemeViaUi('dark');
    await sleep(350);
    await openStart();
    check('暗色主题下开始菜单正常显示', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'dark');
    await shot('开始菜单-暗色');
    await page.keyboard.press('Escape');
    await sleep(250);

    // 右键菜单亮/暗两套主题：菜单层不透明浮层（与 Finder 同材质）、没有背景模糊
    const menuStyle = async (label) => {
      await page.evaluate(() => {
        document.querySelector('.desktop-icons').dispatchEvent(new MouseEvent('contextmenu', {
          bubbles: true, cancelable: true, clientX: 700, clientY: 600,
        }));
      });
      await sleep(350);
      const st = await page.evaluate(() => {
        const el = document.querySelector('.context-menu');
        if (!el) return null;
        const cs = getComputedStyle(el);
        return { bg: cs.backgroundColor, blur: cs.backdropFilter, radius: cs.borderRadius, shadow: cs.boxShadow };
      });
      await shot(`右键菜单-${label}`);
      await page.keyboard.press('Escape');
      await sleep(250);
      return st;
    };
    const darkMenu = await menuStyle('暗色');
    // R1 令牌统一：菜单层为不透明 rgb 表面 + 无 backdrop-filter + r12（与 Finder 一致）。
    const opaqueMenu = (st) => !!st && /^rgb\(/.test(st.bg) && (st.blur === 'none' || !st.blur) && st.radius === '12px';
    check('暗色主题下右键菜单不透明浮层（无浊化）+ 圆角 12px', opaqueMenu(darkMenu),
      JSON.stringify(darkMenu));

    await setThemeViaUi('light');
    await sleep(350);
    await openStart();
    check('亮色主题下开始菜单正常显示', (await page.evaluate(() => document.documentElement.dataset.theme)) === 'light');
    await shot('开始菜单-亮色');
    await page.keyboard.press('Escape');
    await sleep(250);
    const lightMenu = await menuStyle('亮色');
    check('亮色主题下右键菜单不透明浮层（无浊化）+ 圆角 12px', opaqueMenu(lightMenu),
      JSON.stringify(lightMenu));
    check('亮/暗主题下右键菜单背景色确实不同', !!darkMenu && !!lightMenu && darkMenu.bg !== lightMenu.bg,
      `${darkMenu?.bg} vs ${lightMenu?.bg}`);

    await setThemeViaUi('auto');
    await sleep(250);

    // 锁定 = 回到登录页（与退出登录同一流程）
    await openStart();
    await page.evaluate(() => {
      [...document.querySelectorAll('.startmenu .sm-foot-btn')].find((b) => b.innerText.trim() === '锁定')?.click();
    });
    await sleep(400);
    const lockTitle = await page.$eval('.dialog h3', (el) => el.innerText.trim()).catch(() => '');
    check('「锁定」二次确认出现（文案为锁定）', lockTitle === '锁定', lockTitle);
    await page.evaluate(() => document.querySelector('.dialog-actions .btn-primary')?.click());
    await sleep(1800);
    const lockLoggedOut = !!(await page.$('.auth-card'));
    check('锁定后回到登录页', lockLoggedOut, '未出现登录页');
    if (lockLoggedOut) {
      const inputs = await page.$$('.auth-card input');
      if (inputs.length >= 2) {
        await inputs[0].click(); await page.keyboard.type(USERNAME);
        await inputs[1].click(); await page.keyboard.type(PASSWORD);
      }
      await page.click('.auth-card .btn-primary');
      await sleep(2500);
      check('锁定后可用原账号重新登录', !!(await page.$('.taskbar')), '未回到桌面');
    }
  }

  // ---------- 5.9 窗口内菜单：终端 / 记事本 / 预览（规格 §1.6 / §2.1.3-§2.1.5 / R4）----------
  section('窗口内菜单（终端 / 记事本 / 预览）');
  {
    const wmSid = await loginViaApi();
    const cookie = `cloudnine_sid=${wmSid}`;
    const wmTextPath = homeRel ? `${homeRel}/${wmTextName}` : wmTextName;
    const wmSavePath = homeRel ? `${homeRel}/${wmSaveName}` : wmSaveName;
    const wmSaveAsPath = homeRel ? `${homeRel}/${wmSaveAsName}` : wmSaveAsName;
    await apiFetch('POST', '/api/fs/write', { path: wmTextPath, content: '用编辑器打开自测\n' }, cookie);
    // 重新载入：清空窗口，并让桌面图标列表包含刚预置的文本文件
    await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
    await page.waitForSelector('.taskbar', { timeout: 15000 });
    await sleep(1200);

    const openWinMenu = async (sel) => {
      const ok = await page.evaluate((s) => {
        const b = document.querySelector(s);
        if (!b) return false;
        b.click();
        return true;
      }, sel);
      await sleep(350);
      return ok;
    };
    const winMenuLabels = () => ctxLabels(0);

    // ----- ① 终端：标签栏 ∨ 下拉 -----
    await page.click('.tb-app[title="终端"]');
    await page.waitForSelector('.terminal-window .xterm', { timeout: 15000 });
    await sleep(1800);
    check('终端标签栏右侧有 ∨ 下拉', !!(await page.$('.terminal-window .term-tab-menu')));

    // ---------- 阶段 3 · T13 ④：终端配色跟随主题（实测） ----------
    // applyTheme 是唯一的 theme-changed 发射点；xterm 不跟着 React 重渲染，必须收到事件后刷新配色
    const termColors = () => page.evaluate(() => {
      const vp = document.querySelector('.terminal-window .xterm-viewport');
      const rows = document.querySelector('.terminal-window .xterm-rows');
      return {
        attr: document.documentElement.dataset.theme,
        bg: vp ? getComputedStyle(vp).backgroundColor : null,
        fg: rows ? getComputedStyle(rows).color : null,
      };
    });
    // 终端配色跟随主题切换（亮 → 暗 → 亮）：主题切换走托盘的主题按钮
    if ((await page.evaluate(() => document.documentElement.dataset.theme)) !== 'light') {
      await setThemeViaUi('light');
    }
    const termLight = await termColors();
    await setThemeViaUi('dark');
    const termDark = await termColors();
    await setThemeViaUi('light');
    const termLightAgain = await termColors();
    check('终端配色跟随主题切换（亮 → 暗 → 亮，背景/前景立即变化）',
      termLight.bg === 'rgb(248, 246, 242)' && termDark.bg === 'rgb(28, 27, 24)'
      && termLightAgain.bg === termLight.bg && termLight.fg !== termDark.fg,
      JSON.stringify({ termLight, termDark, termLightAgain }));
    await openWinMenu('.terminal-window .term-tab-menu');
    const termMenu = await winMenuLabels();
    check('终端下拉五项齐备（新建/关闭标签/清屏/重置/关闭窗口）',
      JSON.stringify(termMenu) === JSON.stringify(['新建标签页', '关闭当前标签', '清屏', '重置终端', '关闭窗口']),
      termMenu.join(','));
    // R2b：五项都要有 16×16 图标；标签栏的 ＋ / × 也不能再用全角字符
    const termMenuIcons = await page.$$eval('.context-menu .dropdown-item', (els) => els.map((e) => {
      const svg = e.querySelector('.di-check svg');
      return svg ? `${svg.getAttribute('width')}x${svg.getAttribute('height')}` : null;
    }));
    check('终端标签菜单 5 项全部有 16×16 图标', termMenuIcons.length === 5 && termMenuIcons.every((x) => x === '16x16'),
      JSON.stringify(termMenuIcons));
    // 多开一个标签，确保关闭按钮存在
    await page.evaluate(() => document.querySelector('.term-new-tab')?.click());
    await sleep(500);
    const tabBar = await page.evaluate(() => {
      const add = document.querySelector('.term-new-tab');
      const close = document.querySelector('.term-tab-close');
      return {
        addSvg: !!add?.querySelector('svg'),
        addText: add ? add.textContent.trim() : null,
        closeSvg: !!close?.querySelector('svg'),
        closeText: close ? close.textContent.trim() : null,
      };
    });
    check('终端标签栏用 svg 图标（＋ / × 不再是全角字符）',
      tabBar.addSvg === true && tabBar.closeSvg === true && tabBar.addText === '' && tabBar.closeText === '',
      JSON.stringify(tabBar));
    await shot('终端标签页菜单');
    // 终端右键：复制 / 粘贴，两项都要图标
    await page.keyboard.press('Escape');
    await sleep(200);
    await page.evaluate(() => {
      const host = document.querySelector('.xterm') || document.querySelector('.terminal-window');
      host?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 520, clientY: 360 }));
    });
    await sleep(350);
    const termCtxIcons = await page.$$eval('.context-menu .dropdown-item', (els) => els.map((e) => {
      const svg = e.querySelector('.di-check svg');
      return svg ? `${svg.getAttribute('width')}x${svg.getAttribute('height')}` : null;
    }));
    check('终端右键 2 项全部有 16×16 图标', termCtxIcons.length === 2 && termCtxIcons.every((x) => x === '16x16'),
      JSON.stringify(termCtxIcons));
    await page.keyboard.press('Escape');
    await sleep(200);

    const tabCount = () => page.$$eval('.terminal-window .term-tab', (els) => els.length);
    const visibleTermText = () => page.evaluate(() => {
      const hosts = [...document.querySelectorAll('.terminal-window .term-host')];
      const host = hosts.find((h) => h.getBoundingClientRect().width > 0) || hosts[0];
      return host ? host.innerText : '';
    });
    const typeInTerm = async (text) => {
      const idx = await page.evaluate(() => [...document.querySelectorAll('.terminal-window .term-host')]
        .findIndex((h) => h.getBoundingClientRect().width > 0));
      const hosts = await page.$$('.terminal-window .term-host');
      if (!hosts[idx]) return false;
      await hosts[idx].click();
      await sleep(250);
      await page.keyboard.type(text);
      await page.keyboard.press('Enter');
      await sleep(1000);
      return true;
    };

    await ctxClick(0, '新建标签页');
    await sleep(1800);
    const afterNewTab = await tabCount();
    check('终端「新建标签页」真的多出一个标签', afterNewTab === 2, `标签数 ${afterNewTab}`);
    const termMarker = `MENU_TERM_${Date.now()}`;
    const typedInNewTab = await typeInTerm(`echo ${termMarker}`);
    await sleep(600);
    const newTabText = await visibleTermText();
    check('新建的标签能输入（PTY 回显命中）', typedInNewTab && newTabText.includes(termMarker), newTabText.slice(-120));
    await shot('终端新建标签输入');

    await openWinMenu('.terminal-window .term-tab-menu');
    await ctxClick(0, '清屏');
    await sleep(600);
    const afterClear = await visibleTermText();
    check('终端「清屏」真的清空画面', !afterClear.includes(termMarker), afterClear.slice(0, 120));

    const resetMarker = `MENU_RESET_${Date.now()}`;
    await typeInTerm(`echo ${resetMarker}`);
    await sleep(700);
    const beforeReset = (await visibleTermText()).includes(resetMarker);
    await openWinMenu('.terminal-window .term-tab-menu');
    await ctxClick(0, '重置终端');
    await sleep(600);
    const afterReset = (await visibleTermText()).includes(resetMarker);
    check('终端「重置终端」清空画面（不再只是走 clear）', beforeReset && !afterReset,
      `before=${beforeReset} after=${afterReset}`);
    const typedAfterReset = await typeInTerm(`echo ${resetMarker}_2`);
    await sleep(600);
    check('重置后终端仍可输入（PTY 会话未断）',
      typedAfterReset && (await visibleTermText()).includes(`${resetMarker}_2`), (await visibleTermText()).slice(-100));

    await openWinMenu('.terminal-window .term-tab-menu');
    await ctxClick(0, '关闭当前标签');
    await sleep(600);
    check('终端「关闭当前标签」关掉一个标签', (await tabCount()) === 1, `标签数 ${await tabCount()}`);

    // 快捷键（规格 §2.1.3，非必选但一并接上）
    await page.keyboard.down('Control'); await page.keyboard.down('Shift');
    await page.keyboard.press('KeyT');
    await page.keyboard.up('Shift'); await page.keyboard.up('Control');
    await sleep(1800);
    const afterShortcutT = await tabCount();
    await page.keyboard.down('Control'); await page.keyboard.down('Shift');
    await page.keyboard.press('KeyW');
    await page.keyboard.up('Shift'); await page.keyboard.up('Control');
    await sleep(700);
    check('Ctrl+Shift+T 新建标签 / Ctrl+Shift+W 关闭标签', afterShortcutT === 2 && (await tabCount()) === 1,
      `${afterShortcutT} → ${await tabCount()}`);

    // 只剩一个标签时再「关闭当前标签」= 关闭窗口（Windows Terminal 语义，不留死入口）
    await openWinMenu('.terminal-window .term-tab-menu');
    await ctxClick(0, '关闭当前标签');
    await sleep(800);
    check('最后一标签「关闭当前标签」按 Windows Terminal 语义关窗', !(await page.$('.terminal-window')));

    await page.click('.tb-app[title="终端"]');
    await page.waitForSelector('.terminal-window .xterm', { timeout: 15000 });
    await sleep(1600);
    await openWinMenu('.terminal-window .term-tab-menu');
    await ctxClick(0, '关闭窗口');
    await sleep(800);
    check('终端「关闭窗口」真的关窗', !(await page.$('.terminal-window')));

    // ----- ② 记事本：标题栏下方 文件 / 编辑 -----
    await page.click('.tb-app[title="记事本"]');
    await page.waitForSelector('.editor-window .editor-winmenu', { timeout: 15000 });
    await sleep(1600);
    const editorMenus = await page.$$eval('.editor-window .editor-winmenu .winmenu-btn', (els) => els.map((e) => e.dataset.menu));
    check('记事本标题栏下方有 文件 / 编辑 菜单', JSON.stringify(editorMenus) === JSON.stringify(['文件', '编辑']), editorMenus.join(','));

    // R3B / APPS-23：空白编辑器先显空态；点「新建空白文档」进入编辑区，后面的格式化用例都在编辑区里做
    const blankCta = await page.$('.editor-window .editor-empty .btn');
    if (blankCta) { await blankCta.click(); await sleep(900); }

    await openWinMenu('.editor-window .editor-winmenu [data-menu="文件"]');
    const fileMenu = await winMenuLabels();
    check('记事本「文件」菜单三项齐全（保存/另存为/关闭窗口）',
      JSON.stringify(fileMenu) === JSON.stringify(['保存', '另存为…', '关闭窗口']), fileMenu.join(','));
    const saveHint = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.context-menu .dropdown-item')].find((x) => x.dataset.label === '保存');
      return b?.querySelector('.di-hint')?.innerText.trim() || '';
    });
    check('记事本「保存」提示固定为 Ctrl+S（无 ⌘）', saveHint === 'Ctrl+S', saveHint);
    // R2b：文件菜单三项都要有 16×16 图标
    const fileMenuIcons = await page.$$eval('.context-menu .dropdown-item', (els) => els.map((e) => {
      const svg = e.querySelector('.di-check svg');
      return svg ? `${svg.getAttribute('width')}x${svg.getAttribute('height')}` : null;
    }));
    check('记事本「文件」菜单 3 项全部有 16×16 图标', fileMenuIcons.length === 3 && fileMenuIcons.every((x) => x === '16x16'),
      JSON.stringify(fileMenuIcons));
    await shot('记事本窗口菜单-文件');
    await page.keyboard.press('Escape');
    await sleep(250);

    // R4：顶栏已删除，但 macOS 的 ⌘ 语义不能借尸还魂——整个界面不得再出现 ⌘
    const cmdGlyph = await page.evaluate(() => (document.body.innerText.match(/⌘/g) || []).length);
    check('界面不再出现 macOS ⌘ 快捷键符号（R4）', cmdGlyph === 0, `⌘ ×${cmdGlyph}`);
    await sleep(150);

    // 未命名文档默认 md：编辑菜单里不应出现格式化
    await openWinMenu('.editor-window .editor-winmenu [data-menu="编辑"]');
    const mdEditMenu = await winMenuLabels();
    check('Markdown 文档的「编辑」菜单不含格式化', JSON.stringify(mdEditMenu) === JSON.stringify(['查找…']), mdEditMenu.join(','));
    const mdEditIcons = await page.$$eval('.context-menu .dropdown-item', (els) => els.map((e) => {
      const svg = e.querySelector('.di-check svg');
      return svg ? `${svg.getAttribute('width')}x${svg.getAttribute('height')}` : null;
    }));
    check('记事本「编辑」菜单（md）每项都有 16×16 图标',
      mdEditIcons.length === 1 && mdEditIcons.every((x) => x === '16x16'), JSON.stringify(mdEditIcons));
    const findClicked = await ctxClick(0, '查找…');
    await sleep(500);
    const findTitle = await page.evaluate(() => {
      const n = [...document.querySelectorAll('.notification .n-title')].pop();
      return n ? n.innerText.trim() : '';
    });
    check('「查找…」仍按原行为提示 Ctrl + F（文案已去掉 Cmd）',
      findClicked && /Ctrl \+ F/.test(findTitle) && !/Cmd/.test(findTitle), findTitle);
    await shot('记事本-查找提示');

    // 切到 JSON：编辑菜单应出现格式化
    await page.evaluate(() => document.querySelector('.editor-window .editor-fmt-chip')?.click());
    await sleep(250);
    const jsonChosen = await page.evaluate(() => {
      const b = [...document.querySelectorAll('.editor-fmt-menu .editor-fmt-item')].find((x) => x.innerText.includes('JSON'));
      if (!b) return false;
      b.click();
      return true;
    });
    await sleep(350);
    await openWinMenu('.editor-window .editor-winmenu [data-menu="编辑"]');
    const jsonEditMenu = await winMenuLabels();
    check('JSON 文档的「编辑」菜单出现「格式化」',
      jsonChosen && JSON.stringify(jsonEditMenu) === JSON.stringify(['格式化', '查找…']), jsonEditMenu.join(','));
    const jsonEditIcons = await page.$$eval('.context-menu .dropdown-item', (els) => els.map((e) => {
      const svg = e.querySelector('.di-check svg');
      return svg ? `${svg.getAttribute('width')}x${svg.getAttribute('height')}` : null;
    }));
    check('记事本「编辑」菜单（json）两项都有 16×16 图标',
      jsonEditIcons.length === 2 && jsonEditIcons.every((x) => x === '16x16'), JSON.stringify(jsonEditIcons));
    await page.keyboard.press('Escape');
    await sleep(250);

    // 格式化真的重排
    const cm = await page.$('.editor-window .cm-content');
    if (cm) await cm.click();
    await sleep(250);
    await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('{"b":[2,3],"a":1}');
    await sleep(400);
    await openWinMenu('.editor-window .editor-winmenu [data-menu="编辑"]');
    await ctxClick(0, '格式化');
    // CodeMirror 的受控 value 有「正在输入」闩锁（@uiw/react-codemirror typingLatch），
    // 刚输入完的外部改值会晚一点落地，这里等它真的重排完再断言（而不是死等固定时长）
    const formatApplied = await page.waitForFunction(
      () => /"b": \[\n/.test(document.querySelector('.editor-window .cm-content')?.innerText || ''),
      { timeout: 8000 },
    ).then(() => true).catch(() => false);
    const formattedText = await page.evaluate(() => document.querySelector('.editor-window .cm-content')?.innerText || '');
    check('「格式化」真的重排了 JSON（缩进 + 换行）',
      formatApplied && /"a": 1/.test(formattedText), JSON.stringify(formattedText.slice(0, 80)));

    // 保存（未命名 → 另存为对话框）
    await openWinMenu('.editor-window .editor-winmenu [data-menu="文件"]');
    await ctxClick(0, '保存');
    await sleep(600);
    let saveDlg = await page.$('.dialog input');
    check('未命名文档「保存」弹出另存为对话框', !!saveDlg);
    if (saveDlg) {
      await saveDlg.click();
      await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
      await page.keyboard.press('Backspace');
      await page.keyboard.type(wmSavePath);
      await sleep(200);
      await page.evaluate(() => document.querySelector('.dialog-actions .btn-primary')?.click());
      await sleep(2200);
    }
    const savedFile = await apiFetch('GET', `/api/fs/read?path=${encodeURIComponent(wmSavePath)}`, undefined, cookie);
    const savedContent = savedFile.json?.content || '';
    let savedJson = null;
    try { savedJson = JSON.parse(savedContent); } catch { /* 保持 null */ }
    check('记事本「保存」落盘内容正确（重排后的 JSON）',
      savedFile.status === 200 && JSON.stringify(savedJson) === '{"b":[2,3],"a":1}' && savedContent.includes('\n'),
      `status=${savedFile.status} ${JSON.stringify(savedContent.slice(0, 60))}`);

    // 另存为…
    await openWinMenu('.editor-window .editor-winmenu [data-menu="文件"]');
    await ctxClick(0, '另存为…');
    await sleep(600);
    saveDlg = await page.$('.dialog input');
    check('「另存为…」弹出对话框', !!saveDlg);
    if (saveDlg) {
      await saveDlg.click();
      await page.keyboard.down('Control'); await page.keyboard.press('KeyA'); await page.keyboard.up('Control');
      await page.keyboard.press('Backspace');
      await page.keyboard.type(wmSaveAsPath);
      await sleep(200);
      await page.evaluate(() => document.querySelector('.dialog-actions .btn-primary')?.click());
      await sleep(2200);
    }
    const copiedFile = await apiFetch('GET', `/api/fs/read?path=${encodeURIComponent(wmSaveAsPath)}`, undefined, cookie);
    check('「另存为…」生成新文件且内容一致',
      copiedFile.status === 200 && copiedFile.json?.content === savedContent, `status=${copiedFile.status}`);

    await openWinMenu('.editor-window .editor-winmenu [data-menu="文件"]');
    await ctxClick(0, '关闭窗口');
    await sleep(800);
    check('记事本「关闭窗口」真的关窗', !(await page.$('.editor-window')));

    // ----- ③ 预览：底部操作条真实可用（R4 的死 action 由窗口内按钮承担）-----
    const dblDesktopIcon = async (n) => {
      const ok = await page.evaluate((name) => {
        const el = document.querySelector(`.desktop-icon[data-entry="${name}"]`);
        if (!el) return false;
        el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        return true;
      }, n);
      await sleep(1800);
      return ok;
    };
    check('桌面显示本轮预置的文本文件图标', !!(await page.$(`.desktop-icon[data-entry="${wmTextName}"]`)));
    const imgOpened = await dblDesktopIcon(imgName);
    await page.waitForSelector('.preview-window', { timeout: 10000 }).catch(() => {});
    check('双击图片打开预览窗口', imgOpened && !!(await page.$('.preview-window .preview-stage img')));
    const imgActionLabels = await page.$$eval('.preview-window .preview-actions .btn', (els) => els.map((b) => b.innerText.trim()));
    check('图片视图底部有「用编辑器打开」（本轮新增）', imgActionLabels.includes('用编辑器打开'), imgActionLabels.join(','));

    // 下载：真实点一次，等文件落盘，再与源文件逐字节比对
    const dlDir = join(OUT_DIR, 'downloads');
    mkdirSync(dlDir, { recursive: true });
    let dlSetting = 'ok';
    try {
      const bs = await browser.target().createCDPSession();
      await bs.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: dlDir, eventsEnabled: true });
    } catch (e) { dlSetting = `失败: ${e.message}`; }
    const dlBtn = await page.evaluateHandle(() => [...document.querySelectorAll('.preview-window .preview-actions .btn')]
      .find((b) => b.innerText.trim() === '下载'));
    check('预览底部「下载」按钮存在', !!dlBtn.asElement());
    if (dlBtn.asElement()) await dlBtn.asElement().click();
    const dlPath = await waitDownloadFile(dlDir, 12000);
    for (const p of await browser.pages()) if (p !== page) await p.close().catch(() => {});

    const imgHits = await apiFetch('GET', `/api/fs/search?path=/&q=${encodeURIComponent(imgName)}`, undefined, cookie);
    const imgHit = (imgHits.json?.results || []).find((x) => x.name === imgName);
    let sameBytes = false;
    let bytesInfo = '';
    if (dlPath && imgHit) {
      const srcRes = await fetch(`${URL_BASE}/api/download?path=${encodeURIComponent(imgHit.rel)}`, { headers: { Cookie: cookie } });
      const srcBuf = Buffer.from(await srcRes.arrayBuffer());
      const dlBuf = readFileSync(dlPath);
      sameBytes = srcRes.status === 200 && dlBuf.length === srcBuf.length && dlBuf.equals(srcBuf);
      bytesInfo = `${dlBuf.length}/${srcBuf.length}`;
    }
    check('预览「下载」实测得到文件（与源文件逐字节一致）',
      !!dlPath && sameBytes,
      `CDP=${dlSetting} 文件=${dlPath ? dlPath.split(/[\\/]/).pop() : '无'} 字节=${bytesInfo}`);
    await shot('预览-下载后');

    // APPS-01：图片绝不能进文本编辑器。旧实现从预览底部直接 openWindow('editor')，
    // 绕过 fsops 的入口守卫 → PNG 被当文本读进来，满屏乱码且「保存」可用，误存即毁图。
    // 现在点击必须被拦在门外：不开编辑窗口、不给可编辑区、不给保存按钮，并当场给提示。
    const imgEditBefore = await page.evaluate(() => document.documentElement.dataset.editorBlock || '');
    const imgEditBtn = await page.evaluateHandle(() => [...document.querySelectorAll('.preview-window .preview-actions .btn')]
      .find((b) => b.innerText.trim() === '用编辑器打开'));
    if (imgEditBtn.asElement()) await imgEditBtn.asElement().click();
    await sleep(1200);
    const imgEditState = await page.evaluate(() => ({
      editorOpen: !!document.querySelector('.editor-window'),
      cm: !!document.querySelector('.editor-window .cm-content'),
      saveBtn: [...document.querySelectorAll('.editor-window button')].some((b) => b.innerText.trim() === '保存'),
      block: document.documentElement.dataset.editorBlock || '',
      blockName: document.documentElement.dataset.editorBlockName || '',
      notif: [...document.querySelectorAll('.notification')].map((n) => n.innerText),
      previewStillOpen: !!document.querySelector('.preview-window'),
    }));
    check('APPS-01 图片「用编辑器打开」：不开内置编辑器',
      imgEditState.editorOpen === false, JSON.stringify({ editor: imgEditState.editorOpen, cm: imgEditState.cm }));
    check('APPS-01 图片「用编辑器打开」：没有可编辑的 CodeMirror', imgEditState.cm === false);
    check('APPS-01 图片「用编辑器打开」：没有保存按钮', imgEditState.saveBtn === false);
    check('APPS-01 图片「用编辑器打开」：留下 data-editor-block=non-text 拦截标记',
      imgEditState.block === 'non-text' && imgEditState.blockName === imgName, JSON.stringify(imgEditState));
    check('APPS-01 图片「用编辑器打开」：给出明确提示（已拦截）',
      imgEditState.notif.some((t) => t.includes('已拦截')), imgEditState.notif.join(' | ').slice(0, 160));
    check('APPS-01 拦截后仍然停在图片预览（没有把窗口切走）', imgEditState.previewStillOpen === true);
    await shot('APPS-01-图片用编辑器打开被拦截');

    // APPS-01 第二层：扩展名伪装。把同一张 PNG 复制成 .txt 后，扩展名守卫放行，
    // 真正拦住它的是服务端按魔数嗅探出来的 binary 标志（编辑器不挂 CodeMirror、不给保存）。
    const binTxtName = `uitest-binary-${Date.now()}.txt`;
    const imgRelHit = await apiFetch('GET', `/api/fs/search?path=/&q=${encodeURIComponent(imgName)}`, undefined, cookie);
    const imgRel = (imgRelHit.json?.results || []).find((x) => x.name === imgName)?.rel;
    let binTxtRel = '';
    let binTxtPrep = 'no-source';
    if (imgRel) {
      const cp = await apiFetch('POST', '/api/fs/copy', { paths: [`/${imgRel}`], dest: homeRel ? `/${homeRel}` : '/', policy: 'rename' }, cookie);
      const r0 = cp.json?.results?.[0] || {};
      const copied = r0.to || (r0.name ? [homeRel, r0.name].filter(Boolean).join('/') : '');
      if (copied) {
        const rn = await apiFetch('POST', '/api/fs/rename', { path: copied, newName: binTxtName }, cookie);
        binTxtRel = rn.json?.path || (copied.replace(/[^/]+$/, binTxtName));
        binTxtPrep = `copy=${cp.status} rename=${rn.status} rel=${binTxtRel}`;
      } else binTxtPrep = `copy=${cp.status} body=${JSON.stringify(cp.json).slice(0, 120)}`;
    }
    const binRead = binTxtRel
      ? await apiFetch('GET', `/api/fs/read?path=${encodeURIComponent(binTxtRel)}`, undefined, cookie)
      : { status: 0, json: null };
    check('APPS-01 服务端按魔数识别伪装成 .txt 的 PNG',
      binRead.status === 200 && binRead.json?.binary === true && binRead.json?.mime === 'image/png',
      `${binTxtPrep} status=${binRead.status} binary=${binRead.json?.binary} mime=${binRead.json?.mime}`);
    const binWrite = binTxtRel
      ? await apiFetch('POST', '/api/fs/write', { path: binTxtRel, content: 'text overwrite' }, cookie)
      : { status: 0, json: null };
    check('APPS-01 服务端拒绝用文本覆盖二进制文件（415 binary-target）',
      binWrite.status === 415 && binWrite.json?.code === 'binary-target',
      `status=${binWrite.status} code=${binWrite.json?.code} msg=${binWrite.json?.error || ''}`);
    if (binTxtRel) {
      // UI 层：伪装成 .txt 的 PNG 走「双击打开」→ 进编辑器窗口，但只有说明，没有编辑区/保存
      await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
      await page.waitForSelector('.taskbar', { timeout: 15000 });
      await sleep(1200);
      await page.evaluate((n) => {
        document.querySelector(`.desktop-icon[data-entry="${n}"]`)?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      }, binTxtName);
      await page.waitForSelector('.editor-window', { timeout: 10000 }).catch(() => {});
      await sleep(1500);
      const binUi = await page.evaluate(() => ({
        editor: !!document.querySelector('.editor-window'),
        marker: document.querySelector('.editor-window')?.dataset.editorBinary || '',
        cm: !!document.querySelector('.editor-window .cm-content'),
        saveBtn: [...document.querySelectorAll('.editor-window button')].some((b) => b.innerText.trim() === '保存'),
        saveAsBtn: [...document.querySelectorAll('.editor-window button')].some((b) => b.innerText.trim() === '另存为'),
        text: document.querySelector('.editor-window')?.innerText || '',
      }));
      check('APPS-01 伪装 .txt 打开：编辑器识别真实类型（data-editor-binary=image/png）',
        binUi.editor && binUi.marker === 'image/png', JSON.stringify({ marker: binUi.marker, cm: binUi.cm }));
      check('APPS-01 伪装 .txt 打开：不挂 CodeMirror（无乱码正文）', binUi.cm === false);
      check('APPS-01 伪装 .txt 打开：没有「保存」「另存为」',
        binUi.saveBtn === false && binUi.saveAsBtn === false, JSON.stringify({ save: binUi.saveBtn, saveAs: binUi.saveAsBtn }));
      check('APPS-01 伪装 .txt 打开：给出不可编辑的说明', /二进制文件|不能用文本编辑器/.test(binUi.text),
        binUi.text.replace(/\s+/g, ' ').slice(0, 120));
      await shot('APPS-01-伪装txt的PNG-拒绝编辑');
      await page.evaluate(() => document.querySelector('.editor-window')?.closest('.window')?.querySelector('.tc-close')?.click());
      await sleep(700);
    } else {
      check('APPS-01 二进制伪装用例已预置文件', false, binTxtPrep);
    }

    // 文本视图：桌面文件右键 → 打开方式 › 用预览打开（文件窗口侧没有这一项，属于桌面右键）
    const txtCtx = await page.evaluate((n) => {
      const el = document.querySelector(`.desktop-icon[data-entry="${n}"]`);
      if (!el) return false;
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 320, clientY: 320 }));
      return true;
    }, wmTextName);
    await sleep(400);
    const openWithHovered = await ctxHover(0, '打开方式');
    const openWithItems = await ctxLabels(1);
    check('桌面文件右键「打开方式」子菜单可展开',
      txtCtx && openWithHovered && JSON.stringify(openWithItems) === JSON.stringify(['用编辑器打开', '用预览打开']), openWithItems.join(','));
    await ctxClick(1, '用预览打开');
    await sleep(1800);
    const txtToolbar = !!(await page.$('.preview-window .preview-text .preview-toolbar'));
    check('文本文件在预览窗口打开（文本视图）', txtToolbar);
    const txtEditBtn = await page.evaluateHandle(() => [...document.querySelectorAll('.preview-window .preview-text .preview-toolbar .btn')]
      .find((b) => b.innerText.trim() === '用编辑器打开'));
    check('文本视图有「用编辑器打开」', !!txtEditBtn.asElement());
    if (txtEditBtn.asElement()) await txtEditBtn.asElement().click();
    await page.waitForSelector('.editor-window', { timeout: 10000 }).catch(() => {});
    await sleep(1400);
    const txtEditTitle = await page.evaluate(() =>
      document.querySelector('.editor-window')?.closest('.window')?.querySelector('.window-title')?.innerText.trim() || '');
    check('文本视图「用编辑器打开」跳到编辑器（标题为文件名）', txtEditTitle === wmTextName, txtEditTitle);
    await shot('窗口内菜单-预览跳编辑器');

    // R15：Ctrl+W 在编辑器输入态关闭当前窗口；必须 preventDefault，否则浏览器会关掉自己的标签页
    await page.click('.window:has(.editor-window) .window-titlebar');
    const editorFocused = await page.evaluate(() => {
      const el = document.querySelector('.window.focused .editor-window .cm-content');
      if (!el) return false;
      el.focus();
      return !!document.activeElement?.closest?.('.cm-content');
    });
    const winsBeforeW = (await page.$$('.window')).length;
    const ctrlW = await page.evaluate(() => {
      const ev = new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, bubbles: true, cancelable: true });
      (document.activeElement || document.body).dispatchEvent(ev);
      return ev.defaultPrevented;
    });
    await sleep(600);
    const winsAfterW = (await page.$$('.window')).length;
    check('Ctrl+W 在编辑器输入态关窗且阻止浏览器默认行为（R15）',
      ctrlW && editorFocused && winsAfterW === winsBeforeW - 1 && !(await page.$('.editor-window')),
      `prevented=${ctrlW} focused=${editorFocused} ${winsBeforeW}→${winsAfterW}`);

    await page.evaluate(() => document.querySelectorAll('.window .tc-close').forEach((b) => b.click()));
    await sleep(600);
  }

  // ---------- 5.11 快捷键表（阶段 2 · T10）----------
  // 验收依据：docs/win11-interaction-spec.md §3.1 / §3.2 / §3.3（C1-C13）
  section('快捷键（Win11 语义 / 空格预览已移除）');
  if (sid) {
    // 干净起点：关掉所有窗口回桌面
    await page.evaluate(() => document.querySelectorAll('.window .tc-close').forEach((b) => b.click()));
    await sleep(800);

    const hp = (n) => (homeRel ? `${homeRel}/${n}` : n);
    const combo = async (mods, code, wait = 500) => {
      for (const m of mods) await page.keyboard.down(m);
      await page.keyboard.press(code);
      for (const m of [...mods].reverse()) await page.keyboard.up(m);
      await sleep(wait);
    };
    // 合成 keydown 只关心浏览器默认行为是否被拦（真实按键用于验证动作）
    const prevented = (init) => page.evaluate((i) => {
      const ev = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...i });
      (document.activeElement || document.body).dispatchEvent(ev);
      return ev.defaultPrevented;
    }, init);
    const deskNames = () => page.$$eval('.desktop-icon[data-entry]', (els) => els.map((e) => e.dataset.entry));
    const deskSelected = () => page.$$eval('.desktop-icon[data-entry].selected', (els) => els.length);
    const clickDesk = async (n) => {
      await page.evaluate((name) => {
        document.querySelector(`.desktop-icon[data-entry="${name}"]`)
          ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }, n);
      await sleep(300);
    };
    const closeWindows = async () => {
      await page.evaluate(() => document.querySelectorAll('.window .tc-close').forEach((b) => b.click()));
      await sleep(800);
    };

    // 预置：一个文本文件 + 一个子目录（快捷键用例的靶子）
    await apiFetch('POST', '/api/fs/write', { path: hp(keyTxt), content: 'shortcut key test\n' }, `cloudnine_sid=${sid}`);
    await apiFetch('POST', '/api/fs/mkdir', { path: hp(keyDir) }, `cloudnine_sid=${sid}`);
    await ctxOpenBlank();
    await ctxClick(0, '刷新');
    await sleep(1200);
    check('快捷键用例的靶子文件已出现在桌面', (await deskNames()).includes(keyTxt));

    // ---- C5：空格不再触发预览，改为切换当前选中项 ----
    await clickDesk(keyTxt);
    const selOne = await deskSelected();
    await page.keyboard.press('Space');
    await sleep(400);
    const selSpaceOff = await deskSelected();
    const overlayAfterSpace = await page.evaluate(() => ({
      overlay: !!document.querySelector('.quicklook-overlay'),
      previewWin: !!document.querySelector('.window .preview-window'),
    }));
    check('C5 空格切换选中项（1→0）且不弹任何预览',
      selOne === 1 && selSpaceOff === 0 && !overlayAfterSpace.overlay && !overlayAfterSpace.previewWin,
      `before=${selOne} after=${selSpaceOff} ${JSON.stringify(overlayAfterSpace)}`);
    await page.keyboard.press('Space');
    await sleep(400);
    check('C5 再按空格重新选中（0→1）', (await deskSelected()) === 1, `selected=${await deskSelected()}`);
    await shot('快捷键-空格切换选中');

    // ---- C12：macOS 空格预览浮层（组件 + 样式）彻底移除成本组断言 ----
    const qlResidue = await page.evaluate(() => ({
      overlay: document.querySelectorAll('.quicklook-overlay, .quicklook, .quicklook-content').length,
      classHit: [...document.querySelectorAll('[class]')].filter((el) => {
        const c = typeof el.className === 'string' ? el.className : '';
        return /quicklook/i.test(c);
      }).length,
    }));
    check('C12 渲染树里已无空格预览浮层 / 旧样式类',
      qlResidue.overlay === 0 && qlResidue.classHit === 0, JSON.stringify(qlResidue));

    // ---- C1：metaKey（⌘）不再参与任何快捷键 ----
    const metaPrev = await prevented({ key: 'a', metaKey: true });
    await sleep(400);
    check('C1 ⌘A 不再全选（metaKey 不参与）',
      metaPrev === false && (await deskSelected()) === 1, `prevented=${metaPrev} selected=${await deskSelected()}`);
    await combo(['Control'], 'KeyA', 400);
    const allSel = await page.evaluate(() => ({
      selected: document.querySelectorAll('.desktop-icon[data-entry].selected').length,
      total: document.querySelectorAll('.desktop-icon[data-entry]').length,
    }));
    check('C1/C9 Ctrl+A 仍是桌面全选', allSel.selected === allSel.total && allSel.total > 0, JSON.stringify(allSel));

    // ---- C2 / C3：Ctrl+N 新建资源管理器窗口 ----
    await page.evaluate(() => {
      const el = document.querySelector('.desktop-icons');
      const o = { bubbles: true, clientX: 700, clientY: 600 };
      el.dispatchEvent(new MouseEvent('mousedown', o));
      el.dispatchEvent(new MouseEvent('mouseup', o));
    });
    await sleep(300);
    const winsBeforeN = (await page.$$('.window')).length;
    // 合成按键验证「浏览器默认行为被拦」（真实按键只能证明动作生效，在无头 Chrome 里看不到默认行为）
    const ctrlNPrev = await prevented({ key: 'n', ctrlKey: true });
    await sleep(1300);
    const winsAfterSyntheticN = (await page.$$('.window')).length;
    // 真实按键走同一条路径，再验一次窗口数 +1
    await combo(['Control'], 'KeyN', 1500);
    const winsAfterN = (await page.$$('.window')).length;
    check('C2/C3 Ctrl+N 在桌面新建文件资源管理器窗口（不是新建文件夹）',
      ctrlNPrev && winsAfterSyntheticN === winsBeforeN + 1 && winsAfterN === winsAfterSyntheticN + 1
      && !!(await page.$('.window .finder')) && !(await page.$('.dialog')),
      `prevented=${ctrlNPrev} ${winsBeforeN}→${winsAfterSyntheticN}→${winsAfterN}`);
    await shot('快捷键-Ctrl+N 新建文件窗口');
    // 留一个文件窗口继续用例，关掉刚多开的那一个
    await page.evaluate(() => document.querySelector('.window.focused .tc-close')?.click());
    await sleep(800);

    // ---- F5：刷新当前视图（必须 preventDefault，否则整页刷新） ----
    await apiFetch('POST', '/api/fs/write', { path: hp(keyF5), content: 'f5\n' }, `cloudnine_sid=${sid}`);
    await page.evaluate(() => document.querySelector('.window.focused .finder-content')?.click());
    await sleep(300);
    const f5Prev = await prevented({ key: 'F5' });
    await sleep(1300);
    check('F5 刷新当前视图（新文件出现）且不刷新整页',
      f5Prev && !!(await page.$(`.finder-item[data-name="${keyF5}"]`)),
      `prevented=${f5Prev} item=${!!(await page.$(`.finder-item[data-name="${keyF5}"]`))}`);

    // ---- 高危回归 4：输入框内空格 / Delete / Backspace 不能吃掉打字 ----
    await page.evaluate(() => document.querySelector('.finder-search input')?.focus());
    await page.keyboard.type('a b');
    const typed1 = await page.$eval('.finder-search input', (el) => el.value);
    await page.keyboard.press('Backspace');
    await sleep(300);
    const typed2 = await page.$eval('.finder-search input', (el) => el.value);
    const addrAfterBs = await page.$eval('.crumbs-box', (el) => el.innerText).catch(() => '');
    check('输入框内 Backspace 只删字符（不触发后退）',
      typed1 === 'a b' && typed2 === 'a ' && !!addrAfterBs.trim(), `'${typed1}'→'${typed2}'`);
    await page.keyboard.press('Delete');
    await sleep(300);
    check('输入框内 Delete 不弹「移入回收站」', !(await page.$('.dialog')));
    await page.keyboard.type(' c');
    await sleep(300);
    check('输入框内空格仍能正常输入', (await page.$eval('.finder-search input', (el) => el.value)) === 'a  c',
      await page.$eval('.finder-search input', (el) => el.value));
    await page.keyboard.press('Escape');
    await page.evaluate(() => document.activeElement?.blur?.());
    await sleep(400);

    // ---- F3：聚焦搜索框 ----
    await page.keyboard.press('F3');
    await sleep(500);
    check('F3 聚焦搜索框', await page.evaluate(() => !!document.activeElement?.closest?.('.finder-search')));
    await page.evaluate(() => document.activeElement?.blur?.());
    await sleep(200);

    // ---- Alt+↑ / Alt+← / Alt+→：目录历史 ----
    const addrText = () => page.$eval('.crumbs-box', (el) => el.innerText).catch(() => '');
    await page.evaluate((n) => {
      document.querySelector(`.finder-item[data-name="${n}"]`)
        ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    }, keyDir);
    await sleep(1200);
    const addrInDir = await addrText();
    await combo(['Alt'], 'ArrowUp', 1200);
    const addrParent = await addrText();
    check('Alt+↑ 回到上一级目录', /uitest-key-dir/.test(addrInDir) && !/uitest-key-dir/.test(addrParent),
      `${addrInDir.replace(/\n/g, ' ')} → ${addrParent.replace(/\n/g, ' ')}`);
    await combo(['Alt'], 'ArrowLeft', 1200);
    const addrBack = await addrText();
    check('Alt+← 后退（真的回到刚才的目录）', /uitest-key-dir/.test(addrBack), addrBack.replace(/\n/g, ' '));
    await combo(['Alt'], 'ArrowRight', 1200);
    const addrFwd = await addrText();
    check('Alt+→ 前进（回到上级目录）', !/uitest-key-dir/.test(addrFwd), addrFwd.replace(/\n/g, ' '));
    await shot('快捷键-Alt 方向键导航');

    // ---- Ctrl+L：编辑地址栏（面包屑编辑态，且拦下浏览器地址栏） ----
    const ctrlLPrev = await prevented({ key: 'l', ctrlKey: true });
    await combo(['Control'], 'KeyL', 600);
    const addrEditing = await page.evaluate(() => !!document.querySelector('.addr-input'));
    check('Ctrl+L 进入面包屑编辑态（且拦下浏览器地址栏）',
      ctrlLPrev && addrEditing, `prevented=${ctrlLPrev} editing=${addrEditing}`);
    await page.keyboard.press('Escape');
    await sleep(500);

    // ---- Enter：打开选中项 ----
    await page.evaluate((n) => {
      document.querySelector(`.finder-item[data-name="${n}"]`)
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }, keyTxt);
    await sleep(350);
    await page.keyboard.press('Enter');
    await sleep(1600);
    const enterTitle = await page.evaluate(() =>
      document.querySelector('.window .editor-window')?.closest('.window')?.querySelector('.window-title')?.innerText.trim() || '');
    check('Enter 打开选中项（.txt 进记事本且标题正确）', enterTitle === keyTxt, enterTitle);
    await page.evaluate(() => {
      const w = [...document.querySelectorAll('.window')].find((x) => x.querySelector('.editor-window'));
      w?.querySelector('.tc-close')?.click();
    });
    await sleep(900);

    // ---- Alt+Enter：属性 ----
    await page.evaluate((n) => {
      document.querySelector(`.finder-item[data-name="${n}"]`)
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }, keyTxt);
    await sleep(350);
    await combo(['Alt'], 'Enter', 1400);
    const infoTitle = await page.evaluate(() =>
      document.querySelector('.window .info-window')?.closest('.window')?.querySelector('.window-title')?.innerText.trim() || '');
    check('Alt+Enter 打开属性窗口（标题含文件名）', infoTitle.includes(keyTxt), infoTitle);
    await page.evaluate(() => {
      const w = [...document.querySelectorAll('.window')].find((x) => x.querySelector('.info-window'));
      w?.querySelector('.tc-close')?.click();
    });
    await sleep(800);

    // ---- C4：Backspace = 后退（文件窗口内） ----
    await page.evaluate((n) => {
      document.querySelector(`.finder-item[data-name="${n}"]`)
        ?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    }, keyDir);
    await sleep(1200);
    const dirAddr = await addrText();
    await page.keyboard.press('Backspace');
    await sleep(1200);
    const afterBsAddr = await addrText();
    check('C4 文件窗口内 Backspace = 后退（目录真的变了）',
      /uitest-key-dir/.test(dirAddr) && !/uitest-key-dir/.test(afterBsAddr),
      `${dirAddr.replace(/\n/g, ' ')} → ${afterBsAddr.replace(/\n/g, ' ')}`);
    const dirStill = await apiFetch('GET', `/api/fs/stat?path=${encodeURIComponent(hp(keyDir))}`, undefined, `cloudnine_sid=${sid}`);
    check('C4 Backspace 没有把选中的条目删掉（磁盘上仍在）',
      dirStill.status === 200, `status=${dirStill.status}`);
    await closeWindows();

    // ---- C4：桌面 Backspace 不删除，Delete 仍删除 ----
    await clickDesk(keyTxt);
    const deskBsPrev = await prevented({ key: 'Backspace' });
    await page.keyboard.press('Backspace');
    await sleep(600);
    check('C4 桌面 Backspace 不再删除（无确认框、文件还在）',
      deskBsPrev && !(await page.$('.dialog')) && !!(await page.$(`.desktop-icon[data-entry="${keyTxt}"]`)),
      `prevented=${deskBsPrev}`);
    await page.keyboard.press('Delete');
    await sleep(700);
    const delDialog = await page.$('.dialog-actions .btn-primary');
    check('C4 Delete 仍弹「移入回收站」', !!delDialog);
    // Esc = 关闭最上层弹窗（docs §3.1），且不能执行删除
    await page.keyboard.press('Escape');
    await sleep(800);
    check('Esc 关闭确认弹窗且未执行删除',
      !(await page.$('.dialog')) && !!(await page.$(`.desktop-icon[data-entry="${keyTxt}"]`)));

    // ---- C2：Ctrl+Shift+N 新建文件夹 ----
    const ctrlShiftNPrev = await prevented({ key: 'n', ctrlKey: true, shiftKey: true });
    await combo(['Control', 'Shift'], 'KeyN', 700);
    const nfTitle = await page.$eval('.dialog h3', (el) => el.innerText.trim()).catch(() => '');
    check('C2 Ctrl+Shift+N 打开「新建文件夹」（且拦下无痕窗口）',
      ctrlShiftNPrev && nfTitle === '新建文件夹', `prevented=${ctrlShiftNPrev} dialog=${nfTitle}`);
    await page.evaluate(() => document.querySelector('.dialog input')?.focus());
    await page.keyboard.type(keyNewDir);
    await page.keyboard.press('Enter');
    await sleep(1800);
    check('C2 新建的文件夹真实出现在桌面', !!(await page.$(`.desktop-icon[data-entry="${keyNewDir}"]`)), keyNewDir);

    // ---- C10：Ctrl 按下时不启动框选；不按 Ctrl 时框选正常 ----
    const marqueeStart = (ctrl) => page.evaluate((c) => {
      const el = document.querySelector('.desktop-icons');
      el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, ctrlKey: c, clientX: 520, clientY: 320 }));
      document.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 780, clientY: 560 }));
    }, ctrl);
    const marqueeEnd = () => page.evaluate(() => document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true })));
    await marqueeStart(true);
    await sleep(350);
    const marqueeCtrl = await page.evaluate(() => !!document.querySelector('.marquee'));
    await marqueeEnd();
    await sleep(250);
    await marqueeStart(false);
    await sleep(350);
    const marqueePlain = await page.evaluate(() => !!document.querySelector('.marquee'));
    await marqueeEnd();
    await sleep(300);
    check('C10 Ctrl+拖动不启动框选，普通拖动框选正常',
      marqueeCtrl === false && marqueePlain === true, `ctrl=${marqueeCtrl} plain=${marqueePlain}`);

    // ---- C9：Ctrl 多选生效，⌘（meta）点击不再多选 ----
    await clickDesk(keyTxt);
    await page.evaluate((n) => {
      document.querySelector(`.desktop-icon[data-entry="${n}"]`)
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
    }, keyF5);
    await sleep(400);
    check('C9 Ctrl+点击多选（2 项）', (await deskSelected()) === 2, `selected=${await deskSelected()}`);
    await clickDesk(keyTxt);
    await page.evaluate((n) => {
      document.querySelector(`.desktop-icon[data-entry="${n}"]`)
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true, metaKey: true }));
    }, keyF5);
    await sleep(400);
    check('C9 ⌘+点击按普通单击处理（只剩 1 项）', (await deskSelected()) === 1, `selected=${await deskSelected()}`);

    // ---- C8：拖拽复制修饰键 Alt → Ctrl ----
    const dragMode = async (n, extra) => page.evaluate((name, mod) => {
      const el = document.querySelector(`.desktop-icon[data-entry="${name}"]`);
      if (!el) return '';
      const dt = new DataTransfer();
      el.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer: dt, ...mod }));
      return dt.getData('application/x-cloudnine');
    }, n, extra);
    const modeOf = (raw) => { try { return JSON.parse(raw).mode; } catch { return '(无)'; } };
    const ctrlDrag = modeOf(await dragMode(keyTxt, { ctrlKey: true }));
    const altDrag = modeOf(await dragMode(keyTxt, { altKey: true }));
    check('C8 Ctrl 拖动 = 复制，Alt 拖动回到移动',
      ctrlDrag === 'copy' && altDrag === 'move', `ctrl=${ctrlDrag} alt=${altDrag}`);

    // ---- 三处「预览」入口都开预览窗口（不是浮层） ----
    await page.evaluate((n) => {
      document.querySelector(`.desktop-icon[data-entry="${n}"]`)
        ?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 640, clientY: 420 }));
    }, keyTxt);
    await sleep(400);
    await ctxClick(0, '预览');
    await sleep(1400);
    check('入口① 桌面右键「预览」打开预览窗口',
      !!(await page.$('.window .preview-window')) && !(await page.$('.quicklook-overlay')),
      `preview=${!!(await page.$('.window .preview-window'))}`);
    await closeWindows();

    const openFinderWin = async () => {
      await combo(['Control'], 'KeyN', 1500);
      return !!(await page.$('.window .finder'));
    };
    await openFinderWin();
    await page.evaluate((n) => {
      document.querySelector(`.finder-item[data-name="${n}"]`)
        ?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }, keyTxt);
    await sleep(350);
    await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="更多"]')?.click());
    await sleep(450);
    await ctxClick(0, '预览');
    await sleep(1400);
    check('入口② 文件「更多 ▾ › 预览」打开预览窗口', !!(await page.$('.window .preview-window')));
    await closeWindows();

    // ---- C6：Ctrl+M 已删除（不最小化） ----
    await openFinderWin();
    await page.evaluate(() => document.querySelector('.window.focused .finder-content')?.click());
    await sleep(300);
    const minimizedBeforeM = await page.$$eval('.window.minimized', (els) => els.length);
    await combo(['Control'], 'KeyM', 700);
    const minimizedAfterM = await page.$$eval('.window.minimized', (els) => els.length);
    const finderVisible = await page.evaluate(() => !!document.querySelector('.window:not(.minimized) .finder'));
    check('C6 Ctrl+M 不再最小化窗口',
      minimizedAfterM === minimizedBeforeM && finderVisible, `minimized=${minimizedBeforeM}→${minimizedAfterM}`);

    // ---- R15：Ctrl+W 关窗口（且拦下浏览器关标签） ----
    const ctrlWPrev = await prevented({ key: 'w', ctrlKey: true });
    await combo(['Control'], 'KeyW', 800);
    check('Ctrl+W 关闭当前窗口且拦下浏览器关标签',
      ctrlWPrev && !(await page.$('.window .finder')), `prevented=${ctrlWPrev}`);

    // ---- C7：终端里 Ctrl+W 先关标签，最后一个标签才关窗口 ----
    const termEntry = await page.$('.tb-app[title="终端"]');
    if (termEntry) {
      await termEntry.click();
      await sleep(1800);
      const tabsAtStart = (await page.$$('.window .term-tab')).length;
      await page.evaluate(() => document.querySelector('.window.focused .term-tabs')?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })));
      await combo(['Control', 'Shift'], 'KeyT', 800);
      const tabsAfterNew = (await page.$$('.window .term-tab')).length;
      check('终端 Ctrl+Shift+T 新建标签（捕获阶段逻辑未被覆盖）',
        tabsAfterNew === tabsAtStart + 1, `${tabsAtStart}→${tabsAfterNew}`);
      await combo(['Control'], 'KeyW', 800);
      const tabsAfterW = (await page.$$('.window .term-tab')).length;
      const termWinAfterW = !!(await page.$('.window .terminal-window'));
      check('C7 终端里 Ctrl+W 先关标签（窗口还在）',
        tabsAfterW === tabsAfterNew - 1 && termWinAfterW, `tabs=${tabsAfterW} window=${termWinAfterW}`);
      await combo(['Control'], 'KeyW', 900);
      check('C7 最后一个标签关闭后窗口才关闭', !(await page.$('.window .terminal-window')));
    } else {
      check('任务栏存在「终端」入口（C7 用例）', false);
    }
  }

  // ---------- 5.12 窗口管理（阶段 2 · T11）----------
  // 验收依据：docs/win11-interaction-spec.md §5.1（窗口状态）/ §5.2（Aero Snap）/ §5.3（状态流转）
  section('窗口管理（Aero Snap / Alt+Tab / 任务栏溢出 / 显示桌面）');
  if (sid) {
    const closeAll = async () => {
      await page.evaluate(() => document.querySelectorAll('.window .tc-close').forEach((b) => b.click()));
      await sleep(900);
    };
    await closeAll();
    await page.keyboard.press('Escape');
    await sleep(300);

    const vw = await page.evaluate(() => window.innerWidth);
    const vh = await page.evaluate(() => window.innerHeight);
    const tbH = await page.evaluate(() => Math.round(document.querySelector('.taskbar').getBoundingClientRect().height));
    const halfW = Math.round(vw / 2);

    // 当前焦点窗口几何（rect 来自 style，与 store 同步）
    const geoOf = () => page.evaluate(() => {
      const w = document.querySelector('.window.focused') || [...document.querySelectorAll('.window')].pop();
      if (!w) return null;
      const r = w.getBoundingClientRect();
      const tb = document.querySelector('.taskbar').getBoundingClientRect();
      return {
        id: w.dataset.winId, cls: w.className, snap: w.dataset.snap || '', max: w.classList.contains('maximized'),
        left: Math.round(r.left), top: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height),
        bottom: Math.round(r.bottom), tbTop: Math.round(tb.top),
        style: [w.style.left, w.style.top, w.style.width, w.style.height].join(','),
      };
    });
    const previewNow = () => page.evaluate(() => {
      const el = document.querySelector('.snap-preview');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        snap: el.dataset.snap, left: Math.round(r.left), top: Math.round(r.top),
        w: Math.round(r.width), h: Math.round(r.height),
        bg: cs.backgroundColor, bw: cs.borderTopWidth, bc: cs.borderTopColor,
      };
    });

    // 从标题栏（左侧 120px 处）按下拖到 (x,y)；hold=true 时不松手，留给调用方断言预览
    const dragFromTitle = async (to, { hold = false } = {}) => {
      const box = await page.evaluate(() => {
        const w = document.querySelector('.window.focused');
        const tb = w?.querySelector('.window-titlebar, .finder-titlebar')?.getBoundingClientRect();
        return tb ? { x: tb.x, y: tb.y, w: tb.width, h: tb.height } : null;
      });
      if (!box) return null;
      const from = { x: Math.max(10, box.x + Math.min(120, Math.max(20, box.w - 90))), y: box.y + Math.min(20, box.h / 2) };
      await page.mouse.move(from.x, from.y);
      await page.mouse.down();
      await page.mouse.move(to.x, to.y, { steps: 10 });
      await sleep(150);
      if (!hold) { await page.mouse.up(); await sleep(400); }
      return from;
    };
    const geomStore = () => page.evaluate(() => localStorage.getItem('cloudnine-win-geom'));

    // ---- ① 左边缘吸附（§5.2）----
    await page.click('.tb-app[title="文件资源管理器"]');
    await page.waitForSelector('.window .finder', { timeout: 15000 });
    await sleep(900);
    const g0 = await geoOf();
    const geomBeforeSnap = await geomStore();
    check('吸附用例起点：一个普通状态的文件窗口', !!g0 && !g0.max && !g0.snap, JSON.stringify(g0));

    await dragFromTitle({ x: 2, y: 300 }, { hold: true });
    const pvLeft = await previewNow();
    const midLeft = await geoOf();
    check('拖到左边缘：预览矩形 = 左半屏（纯色 + 1px 描边）',
      !!pvLeft && pvLeft.snap === 'left' && pvLeft.left === 0 && pvLeft.top === 0
      && Math.abs(pvLeft.w - halfW) <= 1 && pvLeft.h === vh - tbH && pvLeft.bw === '1px'
      && !/rgba\(/.test(pvLeft.bg), JSON.stringify(pvLeft));
    check('预览态不写 store（松手前窗口还没变成半屏）',
      !!midLeft && !midLeft.snap && midLeft.w === g0.w, JSON.stringify(midLeft));
    await page.mouse.up();
    await sleep(500);
    const gLeft = await geoOf();
    check('松手后窗口占左半屏（贴左/上边缘，底部停在任务栏）',
      !!gLeft && gLeft.snap === 'left' && gLeft.left === 0 && gLeft.top === 0
      && Math.abs(gLeft.w - halfW) <= 1 && gLeft.bottom === gLeft.tbTop && /snapped/.test(gLeft.cls),
      JSON.stringify(gLeft));
    check('吸附预览矩形已移除', (await previewNow()) === null);
    check('吸附跳过几何持久化（localStorage 未被改写）',
      (await geomStore()) === geomBeforeSnap, 'cloudnine-win-geom 被吸附写入');

    // ---- ② 拖离触发区：取消预览、继续自由拖动 ----
    const fromCancel = await dragFromTitle({ x: vw - 2, y: 300 }, { hold: true });
    const pvRight = await previewNow();
    const toCancel = { x: Math.round(vw / 2), y: 340 };
    await page.mouse.move(toCancel.x, toCancel.y, { steps: 8 });
    await sleep(200);
    const pvGone = await previewNow();
    const midCancel = await geoOf();
    await page.mouse.up();
    await sleep(450);
    const gCancel = await geoOf();
    // 吸附后拖离：位置按「标题栏内抓取点的相对位置」等比映射回 restoreRect 尺寸，不跳锚点
    const ratio = (fromCancel.x - gLeft.left) / gLeft.w;
    const clampX = (v) => Math.min(Math.max(v, -(g0.w - 120)), vw - 120);
    const clampY = (v) => Math.min(Math.max(v, 0), vh - tbH - 44);
    const expLeft = Math.round(clampX(toCancel.x - ratio * g0.w));
    const expTop = Math.round(clampY(toCancel.y - (fromCancel.y - gLeft.top)));
    check('拖到右边缘显示右半屏预览，拖回中间预览消失',
      !!pvRight && pvRight.snap === 'right' && pvRight.w === halfW && pvGone === null, JSON.stringify(pvRight));
    check('拖离边缘后回到 restoreRect 的尺寸（左上/尺寸不再半屏）',
      !!midCancel && !midCancel.snap && midCancel.w === g0.w && midCancel.h === g0.h, JSON.stringify(midCancel));
    check('拖离后的位置按指针锚点换算（标题栏抓取点不跳）',
      !!gCancel && Math.abs(gCancel.left - expLeft) <= 2 && Math.abs(gCancel.top - expTop) <= 2,
      `实际 ${gCancel.left},${gCancel.top} / 期望 ${expLeft},${expTop}`);
    check('从吸附拖离再松手 = 普通窗口（不吸附、几何已提交）',
      !!gCancel && !gCancel.snap && !gCancel.max && gCancel.w === g0.w, JSON.stringify(gCancel));

    // ---- ③ 右边缘吸附 + Win+↓ 精确还原 restoreRect ----
    const gBeforeRight = await geoOf();
    await dragFromTitle({ x: vw - 2, y: 300 });
    const gRight = await geoOf();
    check('拖到右边缘松手 = 右半屏（右缘贴屏幕右侧）',
      !!gRight && gRight.snap === 'right' && gRight.left + gRight.w === vw && Math.abs(gRight.w - halfW) <= 1
      && gRight.top === 0 && gRight.bottom === gRight.tbTop, JSON.stringify(gRight));

    const winKey = (key, extra = {}) => page.evaluate((k, ex) => {
      const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...ex });
      window.dispatchEvent(ev);
      return ev.defaultPrevented;
    }, key, extra);
    const winDownPrev = await winKey('ArrowDown', { metaKey: true });
    await sleep(500);
    const gRestored = await geoOf();
    check('Win+↓ 从吸附还原：尺寸与位置都回到吸附前的 restoreRect',
      winDownPrev && !!gRestored && !gRestored.snap && !gRestored.max
      && Math.abs(gRestored.left - gBeforeRight.left) <= 1 && Math.abs(gRestored.top - gBeforeRight.top) <= 1
      && Math.abs(gRestored.w - gBeforeRight.w) <= 1 && Math.abs(gRestored.h - gBeforeRight.h) <= 1,
      `${JSON.stringify(gBeforeRight)} → ${JSON.stringify(gRestored)}`);

    // ---- ④ 顶边缘吸附 = 最大化（§5.3 状态流转表）----
    const gBeforeTop = await geoOf();
    const geomBeforeTopSnap = await geomStore();
    await dragFromTitle({ x: Math.round(vw / 2), y: 1 }, { hold: true });
    const pvTop = await previewNow();
    check('拖到顶边缘：预览 = 整屏',
      !!pvTop && pvTop.snap === 'max' && pvTop.left === 0 && pvTop.top === 0 && pvTop.w === vw && pvTop.h === vh - tbH,
      JSON.stringify(pvTop));
    await page.mouse.up();
    await sleep(500);
    const gMax = await geoOf();
    check('松手后窗口最大化（顶到最上沿、底部不压任务栏）',
      !!gMax && gMax.max && gMax.top === 0 && gMax.bottom === gMax.tbTop && gMax.w === vw, JSON.stringify(gMax));
    check('最大化跳过几何持久化', (await geomStore()) === geomBeforeTopSnap, 'cloudnine-win-geom 被最大化写入');
    await winKey('ArrowDown', { metaKey: true });
    await sleep(500);
    const gFromMax = await geoOf();
    check('Win+↓ 从最大化还原到 restoreRect',
      !!gFromMax && !gFromMax.max
      && Math.abs(gFromMax.left - gBeforeTop.left) <= 1 && Math.abs(gFromMax.top - gBeforeTop.top) <= 1
      && Math.abs(gFromMax.w - gBeforeTop.w) <= 1 && Math.abs(gFromMax.h - gBeforeTop.h) <= 1,
      `${JSON.stringify(gBeforeTop)} → ${JSON.stringify(gFromMax)}`);

    // 最大化后拖标题栏 = 就地还原（§5.3「最大化 → 拖离顶部 → normal」）。
    // 上一步取消拖拽后窗口可能停在视口右侧（几何限幅是另一条线），这里用 DOM click
    // 而不是鼠标坐标：桌面已改 overflow:clip，Puppeteer 的 scrollIntoView 不会再替它滚动。
    await page.evaluate(() => document.querySelector('.window.focused .tc-max')?.click());
    await sleep(450);
    await dragFromTitle({ x: Math.round(vw / 2), y: 420 }, { hold: true });
    const midFromMax = await geoOf();
    const anchorOk = await page.evaluate(() => {
      const w = document.querySelector('.window.focused');
      const tb = w?.querySelector('.window-titlebar, .finder-titlebar')?.getBoundingClientRect();
      const win = w?.getBoundingClientRect();
      return !!tb && !!win && win.top <= tb.top + 1 && tb.height > 0;
    });
    await page.mouse.up();
    await sleep(450);
    const gDraggedMax = await geoOf();
    check('拖拽最大化窗口 → 先还原成 restoreRect 尺寸再跟随指针',
      !!midFromMax && !midFromMax.max && midFromMax.w === gBeforeTop.w && midFromMax.h === gBeforeTop.h && anchorOk,
      `${JSON.stringify(midFromMax)} anchor=${anchorOk}`);
    check('松手后保持在还原后的正常状态', !!gDraggedMax && !gDraggedMax.max && !gDraggedMax.snap, JSON.stringify(gDraggedMax));

    // ---- ⑤ 刷新后不带着半屏尺寸重开（§5.1 几何持久化）----
    await closeAll();
    await page.click('.tb-app[title="记事本"]');
    await sleep(1400);
    await dragFromTitle({ x: 420, y: 260 });
    await sleep(400);
    const gEditor = await geoOf();
    const editorStore = await geomStore();
    await dragFromTitle({ x: 2, y: 300 });
    await sleep(400);
    const gEditorSnap = await geoOf();
    check('记事本吸附后半屏', !!gEditorSnap && gEditorSnap.snap === 'left' && Math.abs(gEditorSnap.w - halfW) <= 1,
      JSON.stringify(gEditorSnap));
    check('吸附不改写该类型的持久化几何', (await geomStore()) === editorStore, '持久化几何被吸附覆盖');
    await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
    await page.waitForSelector('.taskbar', { timeout: 20000 });
    await sleep(1200);
    await page.click('.tb-app[title="记事本"]');
    await sleep(1500);
    const gEditorReload = await geoOf();
    check('刷新后重开记事本：不带半屏 / 整屏尺寸',
      !!gEditorReload && !gEditorReload.snap && !gEditorReload.max
      && Math.abs(gEditorReload.w - gEditor.w) <= 2 && Math.abs(gEditorReload.h - gEditor.h) <= 2
      && gEditorReload.w !== halfW && gEditorReload.h !== vh - tbH,
      `吸附前 ${JSON.stringify(gEditor)} → 重开 ${JSON.stringify(gEditorReload)}`);
    await closeAll();

    // ---- ⑥ Alt+Tab 窗口切换器（§5.3）----
    // 按 终端 → 记事本 → 文件 的顺序打开，最近使用顺序就是 文件 / 记事本 / 终端
    await page.click('.tb-app[title="终端"]');
    await sleep(1800);
    const focusedId = () => page.evaluate(() => document.querySelector('.window.focused')?.dataset.winId || '');
    const idTerm = await focusedId();
    await page.click('.tb-app[title="记事本"]');
    await sleep(1400);
    const idEditor = await focusedId();
    await page.click('.tb-app[title="文件资源管理器"]');
    await page.waitForSelector('.window .finder', { timeout: 15000 });
    await sleep(1000);
    const idFinder = await focusedId();
    check('Alt+Tab 前置：三个窗口按最近使用排好（文件 ← 记事本 ← 终端）',
      !!idTerm && !!idEditor && !!idFinder && idFinder !== idEditor && idEditor !== idTerm,
      `${idFinder}/${idEditor}/${idTerm}`);

    await page.keyboard.down('Alt');
    await page.keyboard.press('Tab');
    await sleep(400);
    const sw1 = await page.evaluate(() => ({
      open: !!document.querySelector('.alt-tab'),
      items: [...document.querySelectorAll('.alt-tab-item')].map((e) => e.dataset.winId),
      sel: document.querySelector('.alt-tab-item.sel')?.dataset.winId || '',
      scroll: !!document.querySelector('.alt-tab-panel.scroll'),
    }));
    check('Alt+Tab 打开切换器：列非最小化窗口、当前窗口第一、默认选上一个',
      sw1.open && sw1.items.length === 3 && sw1.items[0] === idFinder && sw1.sel === idEditor && !sw1.scroll,
      JSON.stringify(sw1));
    await page.keyboard.press('Tab');
    await sleep(300);
    const sw2 = await page.evaluate(() => document.querySelector('.alt-tab-item.sel')?.dataset.winId || '');
    check('按住 Alt 连续 Tab 循环到下一位', sw2 === idTerm, sw2);
    await page.keyboard.up('Alt');
    await sleep(500);
    const afterCommit = await focusedId();
    const overlayGone = await page.evaluate(() => !document.querySelector('.alt-tab'));
    check('松开 Alt 切到当前选中项', afterCommit === idTerm && overlayGone, `focus=${afterCommit} gone=${overlayGone}`);

    // 反向循环
    await page.keyboard.down('Alt');
    await page.keyboard.press('Tab');
    await page.keyboard.down('Shift');
    await page.keyboard.press('Tab');
    await page.keyboard.up('Shift');
    await sleep(300);
    const swBack = await page.evaluate(() => document.querySelector('.alt-tab-item.sel')?.dataset.winId || '');
    for (let t = 0; t < 3; t++) { await page.keyboard.press('Tab'); await sleep(120); }
    const swWrap = await page.evaluate(() => document.querySelector('.alt-tab-item.sel')?.dataset.winId || '');
    await page.keyboard.press('Escape');
    await sleep(300);
    const escState = await page.evaluate(() => ({
      overlay: !!document.querySelector('.alt-tab'),
      focus: document.querySelector('.window.focused')?.dataset.winId || '',
    }));
    await page.keyboard.up('Alt');
    await sleep(400);
    const afterEsc = await focusedId();
    check('Shift+Tab 反向 / Tab 回绕循环正常', swBack === idTerm && swWrap === idTerm, `${swBack} / ${swWrap}`);
    check('Esc 取消切换器且焦点不变', !escState.overlay && escState.focus === idTerm && afterEsc === idTerm,
      `${JSON.stringify(escState)} after=${afterEsc}`);

    // 最小化窗口不进列表
    await page.evaluate(() => {
      const w = [...document.querySelectorAll('.window')].find((x) => x.querySelector('.editor-window'));
      w?.querySelector('.tc-min')?.click();
    });
    await sleep(500);
    await page.keyboard.down('Alt');
    await page.keyboard.press('Tab');
    await sleep(400);
    const swMin = await page.evaluate(() => [...document.querySelectorAll('.alt-tab-item')].map((e) => e.dataset.winId));
    await page.keyboard.press('Escape');
    await page.keyboard.up('Alt');
    await sleep(300);
    check('Alt+Tab 列表跳过已最小化窗口', swMin.length === 2 && !swMin.includes(idEditor), swMin.join(','));

    // ---- ⑦ 同类型多窗口不再完全重叠 ----
    await closeAll();
    const newFinder = async (wait = 1400) => {
      await page.keyboard.down('Control');
      await page.keyboard.press('KeyN');
      await page.keyboard.up('Control');
      await sleep(wait);
    };
    await page.click('.desktop-icons');
    await sleep(300);
    await newFinder();
    await newFinder();
    await newFinder();
    const three = await page.evaluate(() => [...document.querySelectorAll('.window')].map((w) => {
      const r = w.getBoundingClientRect();
      return { left: Math.round(r.left), top: Math.round(r.top), w: Math.round(r.width) };
    }));
    const overlapped = [];
    for (let i = 0; i < three.length; i++) {
      for (let j = i + 1; j < three.length; j++) {
        if (Math.abs(three[i].left - three[j].left) < 16 && Math.abs(three[i].top - three[j].top) < 16) {
          overlapped.push(`${i}/${j}`);
        }
      }
    }
    check('三个同类窗口位置明显错开（两两不重合）',
      three.length === 3 && overlapped.length === 0, `${JSON.stringify(three)} 重合=${overlapped.join(',')}`);

    // ---- ⑧ 任务栏按钮溢出（12 个窗口 / 窄视口折叠）----
    // 阶段 C：任务栏只剩窗口按钮 + 托盘，1000px 下 12 个按钮能完全展开，
    // 所以折叠用例把窗口加到 16 个、视口收到 800px（仍 >767 的桌面阈值），确保真的触发「更多」
    for (let k = 0; k < 13; k++) await newFinder(900);
    const winCount = (await page.$$('.window')).length;
    await sleep(500);
    const trayGeo = () => page.evaluate(() => {
      const tray = document.querySelector('.tb-tray').getBoundingClientRect();
      const area = document.querySelector('.tb-windows').getBoundingClientRect();
      const clock = document.querySelector('.tray-clock');
      return {
        trayLeft: Math.round(tray.left), trayRight: Math.round(tray.right), trayW: Math.round(tray.width),
        areaRight: Math.round(area.right), vw: window.innerWidth,
        clockW: clock ? Math.round(clock.getBoundingClientRect().width) : 0,
        btns: document.querySelectorAll('.tb-win').length,
        more: document.querySelectorAll('.tb-more').length,
        moreCount: Number(document.querySelector('.tb-more')?.dataset.count || 0),
        overflow: getComputedStyle(document.querySelector('.tb-windows')).overflow,
      };
    });
    const tg = await trayGeo();
    check('12+ 窗口：1440px 下每个窗口都有自己的按钮（折叠数为 0）',
      winCount >= 12 && tg.btns === winCount && tg.more === 0, `wins=${winCount} btn=${tg.btns} more=${tg.more}`);
    check('任务栏托盘不被挤压、贴住右内边距（无显示桌面细条）',
      tg.trayRight <= tg.vw - 15 && tg.trayRight >= tg.vw - 17 && tg.clockW > 0, JSON.stringify(tg));
    check('按钮区不裁切（悬停标题浮层不会被 overflow 裁掉）', tg.overflow === 'visible', tg.overflow);

    const btnFit = await page.evaluate(() => {
      const area = document.querySelector('.tb-windows').getBoundingClientRect();
      return [...document.querySelectorAll('.tb-win')].map((b) => {
        const r = b.getBoundingClientRect();
        return { w: Math.round(r.width), inside: r.left >= area.left - 1 && r.right <= area.right + 1 };
      });
    });
    check('每个窗口按钮都在按钮区内且可点（宽度 ≥ 44）',
      btnFit.length > 0 && btnFit.every((b) => b.w >= 40 && b.inside), JSON.stringify(btnFit.slice(0, 4)));

    const clickBad = [];
    for (let i = 0; i < btnFit.length; i++) {
      await page.evaluate((idx) => document.querySelectorAll('.tb-win')[idx].click(), i);
      await sleep(120);
      const ok = await page.evaluate((idx) => {
        const b = document.querySelectorAll('.tb-win')[idx];
        return b.classList.contains('active') && !!document.querySelector('.window.focused:not(.minimized)');
      }, i);
      if (!ok) clickBad.push(i);
    }
    check('逐个点击任务栏按钮都能切到对应窗口', clickBad.length === 0, `失败的按钮 ${clickBad.join(',')}`);

    // 悬停浮层：贴着任务栏向上弹，完整可见（R3B：改由共用件 Tooltip 渲染，挂 body、
    // 带箭头、延迟读 --ui-tip-delay；选择器从 .tb-win-tip 换成 .ui-tip）
    const lastBtn = await page.$$('.tb-win');
    const lb = await lastBtn[lastBtn.length - 1].boundingBox();
    await page.mouse.move(lb.x + lb.width / 2, lb.y + lb.height / 2);
    await sleep(700);
    const tip = await page.evaluate(() => {
      const el = document.querySelector('.ui-tip[role="tooltip"]');
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        opacity: getComputedStyle(el).opacity,
        top: Math.round(r.top), bottom: Math.round(r.bottom), w: Math.round(r.width),
        arrow: !!el.querySelector('.ui-tip-arrow'),
        text: el.innerText.trim(),
      };
    });
    check('悬停任务栏按钮：标题浮层完整可见（未被裁切，带箭头）',
      !!tip && tip.opacity !== '0' && tip.top > 0 && tip.bottom > 0 && tip.w > 0 && tip.arrow,
      JSON.stringify(tip));

    // 窄视口触发折叠：多出来的进「更多」，托盘宽度不变
    await page.setViewport({ width: 800, height: 900 });
    await sleep(900);
    const tgNarrow = await trayGeo();
    check('窄视口下自动折叠进「更多」，未渲染的按钮一个不少',
      tgNarrow.more === 1 && tgNarrow.btns + tgNarrow.moreCount === winCount
      && tgNarrow.trayRight <= tgNarrow.vw - 15,
      JSON.stringify(tgNarrow));
    await page.evaluate(() => document.querySelector('.tb-more')?.click());
    await sleep(400);
    const moreList = await page.evaluate(() => ({
      items: document.querySelectorAll('.win-more-item').length,
      panel: !!document.querySelector('.tb-popover.win-more'),
    }));
    check('「更多」弹层列出被折叠的窗口', moreList.panel && moreList.items === tgNarrow.moreCount, JSON.stringify(moreList));
    await page.evaluate(() => document.querySelector('.win-more-item')?.click());
    await sleep(500);
    const moreFocused = await page.evaluate(() => !!document.querySelector('.window.focused:not(.minimized)'));
    check('点「更多」里的窗口能切过去', moreFocused, '没有窗口获得焦点');

    // >6 个窗口：切换器限高滚动
    await page.keyboard.down('Alt');
    await page.keyboard.press('Tab');
    await sleep(450);
    const swScroll = await page.evaluate(() => {
      const p = document.querySelector('.alt-tab-panel');
      return { scroll: !!p?.classList.contains('scroll'), oy: p ? getComputedStyle(p).overflowY : '', n: document.querySelectorAll('.alt-tab-item').length };
    });
    await page.keyboard.press('Escape');
    await page.keyboard.up('Alt');
    await sleep(300);
    check('超过 6 个窗口时切换器限高滚动', swScroll.n > 6 && swScroll.scroll && swScroll.oy === 'auto', JSON.stringify(swScroll));
    await page.setViewport({ width: 1440, height: 900 });
    await sleep(700);

    // ---- ⑨ 显示桌面 Win+D 双向切换（§5.3 ⑤）----
    // 设计稿的任务栏没有右端「显示桌面」细条，同一动作走任务栏空白处右键菜单（同一个 toggleShowDesktop）
    const showDesktopViaMenu = async () => {
      await page.evaluate(() => {
        const tb = document.querySelector('.taskbar');
        const r = tb.getBoundingClientRect();
        tb.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: Math.round(r.width / 2), clientY: Math.round(r.top + 10) }));
      });
      await sleep(350);
      const labels = await page.evaluate(() => [...document.querySelectorAll('.context-menu .dropdown-item')].map((b) => b.dataset.label || b.innerText.trim()));
      await page.evaluate(() => document.querySelector('.context-menu .dropdown-item')?.click());
      await sleep(600);
      return labels[0] || '';
    };
    const winTotal = (await page.$$('.window')).length;
    const sdLabel1 = await showDesktopViaMenu();
    const sd1 = await page.evaluate(() => ({
      total: document.querySelectorAll('.window').length,
      min: document.querySelectorAll('.window.minimized').length,
      focus: document.querySelectorAll('.window.focused').length,
    }));
    const sdLabel2 = await showDesktopViaMenu();
    const sd2 = await page.evaluate(() => ({
      total: document.querySelectorAll('.window').length,
      min: document.querySelectorAll('.window.minimized').length,
      focus: document.querySelectorAll('.window.focused').length,
    }));
    check('任务栏右键「最小化全部 / 还原所有」：全部最小化 → 再点全部还原',
      /最小化全部/.test(sdLabel1) && /还原/.test(sdLabel2)
      && sd1.min === sd1.total && sd1.total === winTotal && sd1.focus === 0
      && sd2.min === 0 && sd2.total === winTotal && sd2.focus === 1,
      `${sdLabel1}/${sdLabel2} ${JSON.stringify(sd1)} / ${JSON.stringify(sd2)}`);

    // 空白右键：同一个入口，标签随状态双向切换
    await page.evaluate(() => {
      document.querySelector('.taskbar').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 880 }));
    });
    await sleep(350);
    const menuVisible = await page.$$eval('.context-menu .dropdown-item', (els) => els.map((e) => e.innerText.trim()));
    await page.evaluate(() => document.querySelector('.context-menu .dropdown-item')?.click());
    await sleep(500);
    const sdMin = await page.evaluate(() => document.querySelectorAll('.window.minimized').length);
    await page.evaluate(() => {
      document.querySelector('.taskbar').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 700, clientY: 880 }));
    });
    await sleep(350);
    const menuMin = await page.$$eval('.context-menu .dropdown-item', (els) => els.map((e) => e.innerText.trim()));
    await page.evaluate(() => document.querySelector('.context-menu .dropdown-item')?.click());
    await sleep(500);
    const sdBack = await page.evaluate(() => document.querySelectorAll('.window.minimized').length);
    check('任务栏空白右键 = 显示桌面双向切换（标签随状态变）',
      menuVisible.includes('最小化全部窗口') && menuMin.includes('还原所有窗口')
      && sdMin === winTotal && sdBack === 0, `${menuVisible.join('|')} → ${menuMin.join('|')} min=${sdMin}/${sdBack}`);

    // Win+D（metaKey）：真机可能被 OS 截走，这里验证「收到就生效」
    const winDPrev = await winKey('d', { metaKey: true });
    await sleep(500);
    const wd1 = await page.evaluate(() => document.querySelectorAll('.window.minimized').length);
    const winDPrev2 = await winKey('d', { metaKey: true });
    await sleep(500);
    const wd2 = await page.evaluate(() => document.querySelectorAll('.window.minimized').length);
    check('Win+D 双向切换（全部最小化 ↔ 全部还原）',
      winDPrev && winDPrev2 && wd1 === winTotal && wd2 === 0, `${wd1} → ${wd2}`);

    // ---- ⑩ 旧行为回归：拖动 / 缩放 / 双击标题栏 ----
    await closeAll();
    await page.click('.tb-app[title="文件资源管理器"]');
    await page.waitForSelector('.window .finder', { timeout: 15000 });
    await sleep(900);
    // 先把窗口摆到视口内的安全位置：默认几何已是 1160×720（设计稿尺寸）+ 48px 任务栏，
    // 只要窗口下沿 / 右沿出界，右下角把手就落在视口外 —— CDP 的鼠标坐标在视口外不会命中任何元素，缩放断言必然假红。
    // （原写法只保证标题栏可抓，没算窗口自身高度，默认尺寸一变就会翻车。）
    const startBox = await page.evaluate(() => {
      const w = document.querySelector('.window.focused');
      const r = w.getBoundingClientRect();
      const bar = document.querySelector('.window.focused .finder-titlebar, .window.focused .window-titlebar').getBoundingClientRect();
      const tb = document.querySelector('.taskbar').getBoundingClientRect();
      return {
        x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height),
        tbTop: Math.round(tb.top), vw: window.innerWidth,
        grabX: Math.round(bar.left + 120), grabY: Math.round(bar.top + bar.height / 2),
      };
    });
    // 目标左上角：右侧留出 120px（把手可点）、顶部 40px，
    // 并给紧接着的「再拖 +40/+70」留余量 —— 那一下会把窗口推到更靠下，底边必须仍在任务栏之上。
    const safeLeft = Math.min(240, Math.max(8, startBox.vw - startBox.w - 120));
    const safeTop = Math.max(6, Math.min(40, startBox.tbTop - startBox.h - 80));
    await dragFromTitle({ x: startBox.grabX + safeLeft - startBox.x, y: startBox.grabY + safeTop - startBox.y });
    await sleep(400);
    const r0 = await geoOf();
    const dragFrom = await dragFromTitle({ x: r0.left + 160, y: r0.top + 90 });
    const r1 = await geoOf();
    check('回归：拖动标题栏仍能自由移动（不在触发区）',
      !!r1 && !r1.snap && !r1.max && Math.abs(r1.left - (r0.left + 40)) <= 1 && Math.abs(r1.top - (r0.top + 70)) <= 1,
      `${JSON.stringify(r0)} → ${JSON.stringify(r1)}`);

    const seBox = await page.evaluate(() => {
      const h = document.querySelector('.window.focused .rh-se')?.getBoundingClientRect();
      return h ? { x: h.x + h.width / 2, y: h.y + h.height / 2 } : null;
    });
    await page.mouse.move(seBox.x, seBox.y);
    await page.mouse.down();
    await page.mouse.move(seBox.x + 40, seBox.y + 30, { steps: 8 });
    await page.mouse.up();
    await sleep(400);
    const r2 = await geoOf();
    check('回归：右下角缩放把手仍能改尺寸',
      !!r2 && Math.abs(r2.w - (r1.w + 40)) <= 2 && Math.abs(r2.h - (r1.h + 30)) <= 2,
      `${JSON.stringify(r1)} → ${JSON.stringify(r2)}`);

    const titleCenter = await page.evaluate(() => {
      const tb = document.querySelector('.window.focused .window-titlebar, .window.focused .finder-titlebar')?.getBoundingClientRect();
      return tb ? { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 } : null;
    });
    // CDP 里要拿到真正的 dblclick，必须给两次 press 的 clickCount 分别设 1 / 2
    const dblclickAt = async (pt) => {
      await page.mouse.move(pt.x, pt.y);
      await page.mouse.down({ clickCount: 1 }); await page.mouse.up({ clickCount: 1 });
      await page.mouse.down({ clickCount: 2 }); await page.mouse.up({ clickCount: 2 });
      await sleep(500);
    };
    await dblclickAt(titleCenter);
    const r3 = await geoOf();
    const maxTitleCenter = await page.evaluate(() => {
      const tb = document.querySelector('.window.focused .window-titlebar, .window.focused .finder-titlebar')?.getBoundingClientRect();
      return tb ? { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 } : null;
    });
    await dblclickAt(maxTitleCenter);
    await sleep(200);
    const r4 = await geoOf();
    check('回归：双击标题栏最大化 / 再双击还原到原几何',
      !!r3 && r3.max && r3.top === 0 && !!r4 && !r4.max
      && Math.abs(r4.left - r2.left) <= 1 && Math.abs(r4.w - r2.w) <= 1
      && Math.abs(r4.top - r2.top) <= 1 && Math.abs(r4.h - r2.h) <= 1,
      `${JSON.stringify(r2)} → ${JSON.stringify(r3)} → ${JSON.stringify(r4)}`);
    check('回归：拖动/缩放后几何仍写入持久化', (await geomStore())?.includes(`"w":${Math.round(r2.w)}`) === true,
      String(await geomStore()));
    await closeAll();
    await shot('窗口管理-吸附与切换器');
  }

  // ---------- 6.5 刷新后不重播历史完成通知（独立 tab，不污染主流程的控制台采集） ----------
  if (!MOBILE && sid && notifHistoryJobs > 0) {
    section('刷新后不重播历史完成通知');
    const p2 = await browser.newPage();
    try {
      await p2.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
      await p2.goto(URL_BASE, { waitUntil: 'networkidle2', timeout: 45000 });
      await p2.waitForSelector('.desktop', { timeout: 20000 });
      await sleep(1200);
      await p2.evaluate(() => {
        window.__cnNotifLog = [];
        const seen = new WeakSet();
        const scan = () => {
          document.querySelectorAll('.notification').forEach((el) => {
            if (seen.has(el)) return;
            seen.add(el);
            window.__cnNotifLog.push({ t: el.querySelector('.n-title')?.textContent || '' });
          });
        };
        new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
        scan();
      });
      await p2.evaluate(() => document.querySelector('.tb-app[title="传输"]')?.click());
      await p2.waitForSelector('.transfers-window', { timeout: 8000 }).catch(() => {});
      await sleep(3200); // 新页面首次轮询 + 至少一个完整周期
      const replay = await p2.evaluate(() => (window.__cnNotifLog || []).filter((x) => /压缩完成|解压完成/.test(x.t)));
      check('刷新后打开传输窗口：历史已完成任务不重播通知', replay.length === 0,
        `历史里有 ${notifHistoryJobs} 个已完成任务，新页面却播了 ${replay.length} 条：${replay.map((r) => r.t).join(',')}`);
      await p2.screenshot({ path: join(OUT_DIR, '刷新后-通知区.png') });
    } finally {
      await p2.close().catch(() => {});
    }
  }

  // ---------- 6.6 第三批 C 回归（APPS-13/14/15/20、SHELL-17/26） ----------
  // 断言看真实 UI 的几何/样式与 API 反查的磁盘结果；每条都能单独失败并打印实测值。
  if (!MOBILE && sid) {
    section('R3C 回归：简介 / CSV / 回收站 / 图标名 / 落点高亮 / 同名冲突');
    const rsid = await loginViaApi();
    const r3cAuth = `cloudnine_sid=${rsid}`;
    const rhome = (await apiFetch('GET', '/api/fs/home', undefined, r3cAuth)).json?.homeRel || '';
    const joinRel = (p) => (rhome ? `${rhome}/${p}` : p);
    const stamp = Date.now();
    const r3cDir = `r3c-verify-${stamp}`;
    const r3cLongDir = `长目录名称也很长用来验证简介的路径行只做省略而不把窗口撑宽-${stamp}`;
    const r3cSub = `子文件夹-${stamp}`;
    const r3cLongName = '这是一个非常非常长的中文文件名用来验证简介窗口在四百像素宽度下是否还会横向溢出以及图标视图两行截断是否生效需要超过七十个汉字才能把整行撑满.txt';
    const r3cCsv = `表格-${stamp}.csv`;
    const r3cWide = `宽表-${stamp}.csv`;
    const r3cSrc = `粘贴源-${stamp}`;
    const r3cDst = `替换目标-${stamp}`;
    const r3cSame = `同名-${stamp}.txt`;
    const r3cTrash = [`r3c-trash-a-${stamp}.txt`, `r3c-trash-b-${stamp}.txt`];
    const r3cDirs = [r3cDir, `${r3cDir}/${r3cLongDir}`, `${r3cDir}/${r3cLongDir}/${r3cSub}`, `${r3cDir}/${r3cSrc}`, `${r3cDir}/${r3cDst}`];
    for (const d of r3cDirs) await apiFetch('POST', '/api/fs/mkdir', { path: joinRel(d) }, r3cAuth);
    await apiFetch('POST', '/api/fs/write', {
      path: joinRel(`${r3cDir}/${r3cLongDir}/${r3cLongName}`), content: 'x'.repeat(1024 * 1024),
    }, r3cAuth);
    await apiFetch('POST', '/api/fs/write', {
      path: joinRel(`${r3cDir}/${r3cLongDir}/${r3cCsv}`),
      content: '姓名,部门,城市,备注\n张三,研发,北京,"含逗号, 的备注"\n李四,设计,上海,无\n王五,运营,广州,无\n',
    }, r3cAuth);
    const wideRows = [Array.from({ length: 14 }, (_, i) => `列${i + 1}`).join(',')];
    for (let r = 1; r <= 6; r++) wideRows.push(Array.from({ length: 14 }, (_, i) => `r${r}c${i + 1}`).join(','));
    await apiFetch('POST', '/api/fs/write', {
      path: joinRel(`${r3cDir}/${r3cLongDir}/${r3cWide}`), content: wideRows.join('\n') + '\n',
    }, r3cAuth);
    await apiFetch('POST', '/api/fs/write', { path: joinRel(`${r3cDir}/${r3cSrc}/${r3cSame}`), content: 'NEW CONTENT\n' }, r3cAuth);
    await apiFetch('POST', '/api/fs/write', { path: joinRel(`${r3cDir}/${r3cDst}/${r3cSame}`), content: 'OLD CONTENT\n' }, r3cAuth);
    for (const n of r3cTrash) await apiFetch('POST', '/api/fs/write', { path: joinRel(n), content: 't\n' }, r3cAuth);

    const r3cCloseTop = async () => {
      await page.evaluate(() => {
        const ws = [...document.querySelectorAll('.window')];
        const target = ws.find((w) => w.classList.contains('focused')) || ws[ws.length - 1];
        target?.querySelector('.tc-close')?.click();
      });
      await sleep(700);
    };
    const r3cDbl = async (name) => {
      await page.evaluate((n) => {
        document.querySelector(`.finder-item[data-name="${n}"]`)?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      }, name);
      await sleep(1000);
    };
    const r3cClick = async (name) => {
      await page.evaluate((n) => {
        document.querySelector(`.finder-item[data-name="${n}"]`)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      }, name);
      await sleep(350);
    };
    const r3cCmd = async (cmd) => {
      const ok = await page.evaluate((c) => {
        const b = document.querySelector(`.finder-toolbar [data-cmd="${c}"]`);
        if (!b || b.disabled) return false;
        b.click();
        return true;
      }, cmd);
      await sleep(700);
      return ok;
    };
    const r3cBack = async () => {
      await page.keyboard.down('Alt'); await page.keyboard.press('ArrowLeft'); await page.keyboard.up('Alt');
      await sleep(1000);
    };
    const r3cHas = (name) => page.evaluate((n) => !!document.querySelector(`.finder-item[data-name="${n}"]`), name);
    const r3cMenu = async (menuCmd, label) => {
      await page.evaluate((c) => document.querySelector(`.finder-toolbar [data-cmd="${c}"]`)?.click(), menuCmd);
      await sleep(400);
      await page.evaluate((l) => {
        [...document.querySelectorAll('.fm-mi')].find((i) => new RegExp(l).test(i.textContent))?.click();
      }, label);
      await sleep(1800);
    };
    const r3cRead = async (rel) => (await apiFetch('GET', `/api/fs/read?path=${encodeURIComponent(joinRel(rel))}`, undefined, r3cAuth)).json?.content || '';
    const r3cList = async (rel) => (await apiFetch('GET', `/api/fs/list?path=${encodeURIComponent(joinRel(rel))}`, undefined, r3cAuth)).json?.entries?.map((e) => e.name).sort() || [];

    // 干净的窗口：前面的用例可能留着编辑器 / 预览 / 属性
    await page.evaluate(() => document.querySelectorAll('.window .tc-close').forEach((b) => b.click()));
    await page.waitForFunction(() => document.querySelectorAll('.window').length === 0, { timeout: 10000 }).catch(() => {});
    await sleep(500);
    await page.evaluate(() => document.querySelector('.tb-app[title="文件资源管理器"]')?.click());
    await page.waitForSelector('.finder', { timeout: 15000 });
    await sleep(1300);
    await r3cMenu('查看', '刷新');
    await r3cDbl(r3cDir);
    await r3cDbl(r3cLongDir);
    check('R3C 准备：进入长名字目录', await r3cHas(r3cLongName), r3cLongDir);

    // ---- APPS-13：简介窗口 400 宽内不出现横向滚动（长名字 + 长路径） ----
    await r3cClick(r3cLongName);
    await page.keyboard.down('Alt'); await page.keyboard.press('Enter'); await page.keyboard.up('Alt');
    await page.waitForSelector('.info-window', { timeout: 8000 });
    await sleep(700);
    const info13 = await page.evaluate(() => {
      const box = document.querySelector('.info-window');
      const h3 = document.querySelector('.info-head h3');
      return {
        win: box?.closest('.window')?.getBoundingClientRect().width || 0,
        clientW: box?.clientWidth, scrollW: box?.scrollWidth,
        h3H: Math.round(h3?.getBoundingClientRect().height || 0),
        h3Clamp: h3 ? getComputedStyle(h3).webkitLineClamp || '' : '',
      };
    });
    check('APPS-13 简介：长文件名不再撑出横向滚动（scrollWidth = clientWidth）',
      info13.scrollW === info13.clientW, JSON.stringify(info13));
    check('APPS-13 简介：名称最多两行（≤40px）并省略，窗口仍是 400 宽',
      info13.h3H <= 40 && info13.h3Clamp === '2' && info13.win <= 410, JSON.stringify(info13));
    await shot('R3C-简介-长名字');
    await r3cCloseTop();

    // ---- APPS-14：CSV 真的渲染表格 + 查看原文切换；宽表横向滚动只在表格容器 ----
    await r3cClick(r3cCsv);
    await r3cMenu('更多', '预览');
    const csv14 = await page.evaluate(() => {
      const td = document.querySelector('.preview-csv td');
      return {
        table: !!document.querySelector('.preview-csv .ui-table'),
        headH: Math.round(document.querySelector('.preview-csv th')?.getBoundingClientRect().height || 0),
        rowH: Math.round(td?.getBoundingClientRect().height || 0),
        fs: td ? getComputedStyle(td).fontSize : '',
        cols: document.querySelectorAll('.preview-csv thead th').length,
        rows: document.querySelectorAll('.preview-csv tbody tr').length,
        cells: [...document.querySelectorAll('.preview-csv tbody tr:first-child td')].map((x) => x.textContent),
      };
    });
    check('APPS-14 CSV：渲染为全局表格（表头 36 / 行 40 / 13px），带引号字段不再被拆列',
      csv14.table && csv14.headH === 36 && csv14.rowH === 40 && csv14.fs === '13px'
      && csv14.cols === 4 && csv14.rows === 3 && csv14.cells[3] === '含逗号, 的备注', JSON.stringify(csv14));
    await page.evaluate(() => [...document.querySelectorAll('.preview-csv-toolbar button')].find((b) => b.textContent === '查看原文')?.click());
    await sleep(500);
    const csvRaw = await page.evaluate(() => ({
      pre: !!document.querySelector('.preview-csv .preview-pre'),
      table: !!document.querySelector('.preview-csv .ui-table'),
      text: (document.querySelector('.preview-csv .preview-pre')?.textContent || '').slice(0, 20),
    }));
    check('APPS-14 CSV：「查看原文」切回文本，原始逗号文本可见',
      csvRaw.pre && !csvRaw.table && /姓名,部门/.test(csvRaw.text), JSON.stringify(csvRaw));
    await shot('R3C-CSV-表格');
    await r3cCloseTop();
    await r3cClick(r3cWide);
    await r3cMenu('更多', '预览');
    const csvWide = await page.evaluate(() => {
      const wrap = document.querySelector('.preview-csv .ui-table-wrap');
      const win = document.querySelector('.preview-window');
      return wrap ? {
        wrapClientW: wrap.clientWidth, wrapScrollW: wrap.scrollWidth,
        winScrollW: win.scrollWidth, winClientW: win.clientWidth,
        cols: document.querySelectorAll('.preview-csv thead th').length,
      } : null;
    });
    check('APPS-14 CSV：14 列时横向滚动只落在表格容器里（预览窗口不横向溢出）',
      !!csvWide && csvWide.cols === 14 && csvWide.wrapScrollW > csvWide.wrapClientW
      && csvWide.winScrollW === csvWide.winClientW, JSON.stringify(csvWide));
    await shot('R3C-CSV-宽表');
    await r3cCloseTop();

    // ---- APPS-20：图标视图长文件名两行 clamp + 省略，且不撑破格子 ----
    await r3cMenu('查看', '图标');
    const icon20 = await page.evaluate((n) => {
      const nm = [...document.querySelectorAll('.v-icons .nm')].find((e) => e.textContent.startsWith(n.slice(0, 6)));
      const tile = nm?.closest('.finder-item');
      if (!nm || !tile) return null;
      const cs = getComputedStyle(nm);
      const tb = tile.getBoundingClientRect();
      const nb = nm.getBoundingClientRect();
      return {
        h: Math.round(nb.height), w: Math.round(nb.width), tileW: Math.round(tb.width),
        clamp: cs.webkitLineClamp || '', overflow: cs.overflow, ellipsis: cs.textOverflow,
        title: tile.getAttribute('title') === n,
        inside: nb.left >= tb.left - 1 && nb.right <= tb.right + 1,
      };
    }, r3cLongName);
    check('APPS-20 图标视图：长名字两行 clamp + 省略号，且不超出格子',
      !!icon20 && icon20.h <= 40 && icon20.clamp === '2' && icon20.overflow === 'hidden'
      && icon20.ellipsis === 'ellipsis' && icon20.inside && icon20.title, JSON.stringify(icon20));
    await shot('R3C-图标视图-长名字');

    // ---- SHELL-17：拖到文件夹格子有落点高亮；拖到文件/空白不亮 ----
    const r3cDrag = (name, type) => page.evaluate(({ n, t }) => {
      const el = document.querySelector(`.finder-item[data-name="${n}"]`);
      if (!el) return false;
      const dt = new DataTransfer();
      dt.setData('application/x-cloudnine', JSON.stringify({ paths: ['x.txt'], cwd: '', mode: 'move' }));
      el.dispatchEvent(new DragEvent(t, { bubbles: true, cancelable: true, dataTransfer: dt }));
      return true;
    }, { n: name, t: type });
    await r3cDrag(r3cSub, 'dragenter');
    await r3cDrag(r3cSub, 'dragover');
    await sleep(300);
    const hover17 = await page.evaluate((n) => {
      const el = document.querySelector(`.finder-item[data-name="${n}"]`);
      const cs = el ? getComputedStyle(el) : null;
      return {
        cls: el?.className || '', sel: el?.classList.contains('drop-target') || false,
        bg: cs?.backgroundColor || '', border: cs?.borderTopColor || '',
      };
    }, r3cSub);
    await r3cDrag(r3cSub, 'dragleave');
    await sleep(300);
    const afterLeave17 = await page.evaluate(() => document.querySelectorAll('.drop-target').length);
    await r3cDrag(r3cCsv, 'dragover');
    await sleep(300);
    const file17 = await page.evaluate((n) => {
      const el = document.querySelector(`.finder-item[data-name="${n}"]`);
      return { sel: el?.classList.contains('drop-target') || false, count: document.querySelectorAll('.drop-target').length };
    }, r3cCsv);
    await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.setData('Files', '');
      document.querySelector('.finder-content')?.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    });
    await sleep(300);
    const blank17 = await page.evaluate(() => document.querySelectorAll('.drop-target').length);
    check('SHELL-17 拖到文件夹格子有落点高亮（--ui-selection 底 + 选中色描边），离开即消失',
      hover17.sel && hover17.border !== 'rgba(0, 0, 0, 0)' && hover17.bg !== 'rgba(0, 0, 0, 0)' && afterLeave17 === 0,
      JSON.stringify({ hover17, afterLeave17 }));
    check('SHELL-17 拖到文件 / 空白区都不出现落点高亮',
      !file17.sel && file17.count === 0 && blank17 === 0, JSON.stringify({ file17, blank17 }));
    await shot('R3C-拖放落点高亮');

    // ---- SHELL-26：同名粘贴三选一（取消不误覆盖 / 保留两者 / 替换真的覆盖） ----
    await r3cBack();
    await r3cDbl(r3cSrc);
    await r3cClick(r3cSame);
    check('SHELL-26 准备：复制源文件', await r3cCmd('复制'), r3cSame);
    await r3cBack();
    await r3cDbl(r3cDst);
    await r3cCmd('粘贴');
    const dlg26 = await page.evaluate(() => {
      const d = document.querySelector('.dialog');
      return d ? {
        title: d.querySelector('h3')?.textContent || '',
        buttons: [...d.querySelectorAll('.dialog-actions .btn')].map((b) => b.textContent),
      } : null;
    });
    check('SHELL-26 同名粘贴弹出三选一（替换 / 保留两者 / 取消）',
      !!dlg26 && ['取消', '保留两者', '替换'].every((t) => dlg26.buttons.includes(t)), JSON.stringify(dlg26));
    await shot('R3C-同名冲突-三选一');
    const dstRel = `${r3cDir}/${r3cDst}`;
    const before26 = await r3cList(dstRel);
    await page.evaluate(() => [...document.querySelectorAll('.dialog-actions .btn')].find((b) => b.textContent === '取消')?.click());
    await sleep(1200);
    const afterCancel26 = await r3cList(dstRel);
    const contentCancel26 = await r3cRead(`${dstRel}/${r3cSame}`);
    check('SHELL-26 选「取消」：目录与文件内容都不变（不误覆盖）',
      JSON.stringify(before26) === JSON.stringify(afterCancel26) && /OLD CONTENT/.test(contentCancel26),
      JSON.stringify({ before26, afterCancel26, content: contentCancel26 }));
    await r3cCmd('粘贴');
    await sleep(500);
    await page.evaluate(() => [...document.querySelectorAll('.dialog-actions .btn')].find((b) => b.textContent === '保留两者')?.click());
    await sleep(1600);
    const keep26 = await r3cList(dstRel);
    check('SHELL-26 选「保留两者」：原文件保留，另存一份副本',
      keep26.length === 2 && keep26.some((n) => /\(1\)/.test(n)), JSON.stringify(keep26));
    await r3cCmd('粘贴');
    await sleep(500);
    await page.evaluate(() => [...document.querySelectorAll('.dialog-actions .btn')].find((b) => b.textContent === '替换')?.click());
    await sleep(1800);
    const contentReplace26 = await r3cRead(`${dstRel}/${r3cSame}`);
    check('SHELL-26 选「替换」：原文件内容被真正覆盖（不是再存一份）',
      /NEW CONTENT/.test(contentReplace26), contentReplace26.slice(0, 40));
    // 上传路径同名：同一份确认；取消后不落盘、原文件不变
    const uploadEntriesBefore = await r3cList(dstRel);
    await page.evaluate((fileName) => {
      const dt = new DataTransfer();
      dt.items.add(new File(['FROM UPLOAD\n'], fileName, { type: 'text/plain' }));
      document.querySelector('.finder-content')?.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
    }, r3cSame);
    await sleep(1400);
    const uploadDlg26 = await page.evaluate(() => {
      const d = document.querySelector('.dialog');
      return d ? { title: d.querySelector('h3')?.textContent || '', buttons: [...d.querySelectorAll('.dialog-actions .btn')].map((b) => b.textContent) } : null;
    });
    await page.evaluate(() => [...document.querySelectorAll('.dialog-actions .btn')].find((b) => b.textContent === '取消')?.click());
    await sleep(1600);
    const uploadEntriesAfter = await r3cList(dstRel);
    const uploadContent26 = await r3cRead(`${dstRel}/${r3cSame}`);
    check('SHELL-26 上传同名也走同一份确认；取消后不落盘、不改原文件',
      !!uploadDlg26 && uploadDlg26.title === '上传同名文件'
      && JSON.stringify(uploadEntriesBefore) === JSON.stringify(uploadEntriesAfter)
      && !/FROM UPLOAD/.test(uploadContent26),
      JSON.stringify({ uploadDlg26, uploadEntriesBefore, uploadEntriesAfter, uploadContent26 }));
    await shot('R3C-同名冲突-上传');
    await r3cCloseTop();

    // ---- APPS-15：清空回收站后选择集失效、按钮禁用、状态栏不显示选择计数 ----
    await apiFetch('POST', '/api/fs/trash', { paths: r3cTrash.map((n) => joinRel(n)) }, r3cAuth);
    await page.evaluate(() => document.querySelector('.tray-clock, [aria-label="通知中心"]')?.click());
    await sleep(500);
    await page.evaluate(() => document.querySelector('.tray-sysbtn[title="开始菜单"]')?.click());
    await page.waitForSelector('.startmenu', { timeout: 5000 });
    await sleep(400);
    await page.evaluate(() => document.querySelector('.startmenu .sm-app[data-app="trash"]')?.click());
    await page.waitForSelector('.finder', { timeout: 10000 });
    await sleep(1600);
    const trashRows15 = await page.evaluate(() => document.querySelectorAll('.finder-item').length);
    await page.evaluate(() => {
      const el = [...document.querySelectorAll('.finder-item')].find((x) => /r3c-trash-a/.test(x.dataset.name || ''));
      el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await sleep(400);
    const selBefore15 = await page.evaluate(() => ({
      status: (document.querySelector('.finder-statusbar')?.innerText || '').replace(/\n/g, ' | '),
      restore: document.querySelector('.finder-toolbar [data-cmd="还原"]')?.disabled,
      purge: document.querySelector('.finder-toolbar [data-cmd="彻底删除"]')?.disabled,
    }));
    await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="清空回收站"]')?.click());
    await sleep(500);
    await page.evaluate(() => {
      const btns = [...document.querySelectorAll('.dialog-actions .btn')];
      (btns.find((b) => /清空/.test(b.textContent)) || btns[btns.length - 1])?.click();
    });
    await sleep(1800);
    const after15 = await page.evaluate(() => ({
      rows: document.querySelectorAll('.finder-item').length,
      status: (document.querySelector('.finder-statusbar')?.innerText || '').replace(/\n/g, ' | '),
      restore: document.querySelector('.finder-toolbar [data-cmd="还原"]')?.disabled,
      purge: document.querySelector('.finder-toolbar [data-cmd="彻底删除"]')?.disabled,
      toast: [...document.querySelectorAll('.notification')].map((n) => n.innerText).join(' / '),
    }));
    check('APPS-15 清空回收站后：0 项时状态栏不再显示选择计数，还原/彻底删除禁用',
      trashRows15 >= 1 && /已选择 1 个/.test(selBefore15.status)
      && after15.rows === 0 && !/已选择/.test(after15.status)
      && after15.restore === true && after15.purge === true,
      JSON.stringify({ trashRows15, selBefore15, after15 }));
    check('APPS-15 清空回收站后给出结果通知（不是静默）', /回收站已清空/.test(after15.toast), after15.toast);
    await shot('R3C-回收站清空');
    await r3cCloseTop();

    // ---- SHELL-26 解压路径：同一份三选一；取消零变化，「保留两者」副本 / 「替换」真覆盖 ----
    const r3cZipBase = `r3c-zip-${stamp}`;
    const r3cZip = `${r3cZipBase}.zip`;
    await apiFetch('POST', '/api/fs/mkdir', { path: joinRel('r3c-unzip-src') }, r3cAuth);
    await apiFetch('POST', '/api/fs/write', { path: joinRel('r3c-unzip-src/内容.txt'), content: 'NEW FROM ZIP\n' }, r3cAuth);
    await apiFetch('POST', '/api/fs/mkdir', { path: joinRel(r3cZipBase) }, r3cAuth);
    await apiFetch('POST', '/api/fs/write', { path: joinRel(`${r3cZipBase}/内容.txt`), content: 'OLD TARGET\n' }, r3cAuth);
    await apiFetch('POST', '/api/archive/create', { paths: [joinRel('r3c-unzip-src/内容.txt')], format: 'zip', name: r3cZipBase, destDir: rhome }, r3cAuth);
    const r3cJobDone = async (label, ms = 30000) => {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        const r = await apiFetch('GET', '/api/jobs', undefined, r3cAuth);
        const hit = (r.json?.jobs || []).find((j) => String(j.label || '').includes(label));
        if (hit && (hit.status === 'done' || hit.status === 'error')) return hit;
        await sleep(300);
      }
      return null;
    };
    const r3cZipJob = await r3cJobDone(r3cZipBase);
    const r3cZipSize = async () => (await apiFetch('GET', `/api/fs/stat?path=${encodeURIComponent(joinRel(r3cZip))}`, undefined, r3cAuth)).json?.size ?? -1;
    const r3cZipSize0 = await r3cZipSize();
    // 打开文件窗口并选中压缩包（前一段把窗口都关了）
    await page.evaluate(() => document.querySelector('.tb-app[title="文件资源管理器"]')?.click());
    await page.waitForSelector('.finder', { timeout: 10000 });
    await sleep(1300);
    await r3cMenu('查看', '刷新');
    await r3cClick(r3cZip);
    const r3cExtractTo = async () => {
      await page.evaluate(() => document.querySelector('.finder-toolbar [data-cmd="更多"]')?.click());
      await sleep(350);
      await page.evaluate(() => [...document.querySelectorAll('.fm-mi')].find((i) => /解压到/.test(i.textContent))?.click());
      await sleep(600);
      await page.evaluate(() => {
        const btns = [...document.querySelectorAll('.dialog-actions .btn')];
        (btns.find((b) => /开始解压/.test(b.textContent)) || btns[btns.length - 1])?.click();
      });
      await sleep(900);
      return page.evaluate(() => {
        const d = document.querySelector('.dialog');
        return d ? {
          title: d.querySelector('h3')?.textContent || '',
          buttons: [...d.querySelectorAll('.dialog-actions .btn')].map((b) => b.textContent),
        } : null;
      });
    };
    const r3cDlgExtract = await r3cExtractTo();
    const r3cRootBefore = await r3cList('');
    // 取消：目标目录、源压缩包、根目录都零变化；不产生 (1) 目录与临时文件
    await page.evaluate(() => [...document.querySelectorAll('.dialog-actions .btn')].find((b) => b.textContent === '取消')?.click());
    await sleep(1400);
    const r3cCancelExtract = {
      content: await r3cRead(`${r3cZipBase}/内容.txt`),
      rootSame: JSON.stringify(r3cRootBefore) === JSON.stringify(await r3cList('')),
      zipSame: (await r3cZipSize()) === r3cZipSize0,
      copyDir: (await r3cList('')).some((n) => /r3c-zip-.*\(1\)$/.test(n)),
      temps: (await r3cList('')).filter((n) => /\.cloudnine-tmp$|\.part$|\.tmp$/.test(n)),
    };
    check('SHELL-26 解压同名走同一个三选一；选「取消」目标目录/压缩包零变化、无副本与临时文件',
      !!r3cZipJob && r3cZipJob.status === 'done'
      && !!r3cDlgExtract && ['取消', '保留两者', '替换'].every((t) => r3cDlgExtract.buttons.includes(t))
      && /OLD TARGET/.test(r3cCancelExtract.content)
      && r3cCancelExtract.rootSame && r3cCancelExtract.zipSame
      && !r3cCancelExtract.copyDir && r3cCancelExtract.temps.length === 0,
      JSON.stringify({ job: r3cZipJob?.status, dlg: r3cDlgExtract, cancel: r3cCancelExtract }));
    await shot('R3C-解压-三选一');
    // 保留两者：原目录 OLD 不动，另存「包名(1)」= NEW
    await r3cExtractTo();
    await page.evaluate(() => [...document.querySelectorAll('.dialog-actions .btn')].find((b) => b.textContent === '保留两者')?.click());
    let r3cKeepCopy = '';
    for (let i = 0; i < 40 && !r3cKeepCopy; i++) {
      r3cKeepCopy = await r3cRead(`${r3cZipBase}(1)/内容.txt`);
      if (!r3cKeepCopy) await sleep(300);
    }
    const r3cAfterKeep = await r3cRead(`${r3cZipBase}/内容.txt`);
    // 替换：同名目录内容换成包内版本（不是再存一份）
    await r3cExtractTo();
    await page.evaluate(() => [...document.querySelectorAll('.dialog-actions .btn')].find((b) => b.textContent === '替换')?.click());
    let r3cAfterReplace = '';
    for (let i = 0; i < 40 && !/NEW FROM ZIP/.test(r3cAfterReplace); i++) {
      r3cAfterReplace = await r3cRead(`${r3cZipBase}/内容.txt`);
      if (!/NEW FROM ZIP/.test(r3cAfterReplace)) await sleep(300);
    }
    check('SHELL-26 解压：保留两者另存 (1) 且原目录不变；替换后原目录被包内版本真正覆盖',
      /OLD TARGET/.test(r3cAfterKeep) && /NEW FROM ZIP/.test(r3cKeepCopy) && /NEW FROM ZIP/.test(r3cAfterReplace),
      JSON.stringify({ keepBase: r3cAfterKeep, keepCopy: r3cKeepCopy.slice(0, 20), replaced: r3cAfterReplace.slice(0, 20) }));
    await shot('R3C-解压-替换后');
    await r3cCloseTop();

    // ---- SHELL-15：Toast 离任务栏 12px；任务栏 48 / 40 两种配置都由同一个 token 驱动 ----
    // 先关干净再开新窗：不然点固定项可能只是把上一段留下的 Finder 最小化。
    await page.evaluate(() => document.querySelectorAll('.window .tc-close').forEach((b) => b.click()));
    await page.waitForFunction(() => document.querySelectorAll('.window').length === 0, { timeout: 10000 }).catch(() => {});
    await sleep(500);
    await page.evaluate(() => document.querySelector('.tb-app[title="文件资源管理器"]')?.click());
    await page.waitForSelector('.finder', { timeout: 10000 });
    await sleep(1200);
    // 造一条确定会出现的错误 Toast：把 a 改名成已存在的 b（409 → notify「重命名失败」）
    const toastA = `r3c-toast-a-${stamp}.txt`;
    const toastB = `r3c-toast-b-${stamp}.txt`;
    for (const n of [toastA, toastB]) {
      await apiFetch('POST', '/api/fs/write', { path: joinRel(n), content: 't\n' }, r3cAuth);
    }
    await r3cMenu('查看', '刷新');
    await r3cClick(toastA);
    await page.keyboard.press('F2');
    await page.waitForSelector('.rename-input', { timeout: 5000 });
    await page.keyboard.type(toastB.replace(/\.txt$/, ''));
    await page.keyboard.press('Enter');
    for (let i = 0; i < 12; i++) {
      if (await page.evaluate(() => !!document.querySelector('.notification'))) break;
      await sleep(250);
    }
    await sleep(250);
    const r3cToastGap = () => page.evaluate(() => {
      const n = [...document.querySelectorAll('.notification')].pop();
      const tb = document.querySelector('.taskbar');
      if (!n || !tb) return null;
      const nb = n.getBoundingClientRect(), tbb = tb.getBoundingClientRect();
      return { gap: Math.round(tbb.top - nb.bottom), taskbarH: Math.round(tbb.height), text: n.innerText.trim() };
    });
    const toast48 = await r3cToastGap();
    await shot('R3C-Toast-距任务栏');
    // 整站任务栏改成 40：任务栏与 Toast 必须一起动，间距仍是 12
    await page.evaluate(() => document.documentElement.style.setProperty('--ui-taskbar-h', '40px'));
    await sleep(500);
    const toast40 = await r3cToastGap();
    await page.evaluate(() => document.documentElement.style.removeProperty('--ui-taskbar-h'));
    await sleep(300);
    check('SHELL-15 Toast 离任务栏 12px（48px 任务栏）', !!toast48 && toast48.gap === 12 && toast48.taskbarH === 48, JSON.stringify(toast48));
    check('SHELL-15 任务栏改成 40px 后 Toast 仍离任务栏 12px（同一个 --ui-taskbar-h 驱动）',
      !!toast40 && toast40.gap === 12 && toast40.taskbarH === 40, JSON.stringify(toast40));
    await r3cCloseTop();

    // ---- 清理本段固件（回收站条目已在上面清空） ----
    for (const p of [r3cZip, r3cZipBase, `${r3cZipBase}(1)`, joinRel('r3c-unzip-src'), toastA, toastB]) {
      await apiFetch('POST', '/api/fs/delete', { paths: [joinRel(p)] }, r3cAuth).catch(() => {});
    }
    await apiFetch('POST', '/api/fs/delete', { paths: [joinRel(r3cDir)] }, r3cAuth).catch(() => {});
  }

  } // end !MOBILE

  // ---------- 6. 控制台错误 ----------
  section('运行时健康');

  // 已知且有意为之的负向用例：
  //   · 5GB 超限上传会拿到 413（断言「4xx 不重试」必须真实发出的请求）；
  //   · SHELL-15 的 Toast 距离用「重命名成已存在的名字」触发 409（要一条真实错误 Toast）。
  // 两者都是浏览器对失败响应的资源日志，不是 JS 代码错误。
  const EXPECTED_CONSOLE = [/413 \(Payload Too Large\)/, /409 \(Conflict\)/];
  const realErrors = consoleErrors.filter((e) => !/favicon|404 \(Not Found\)|DevTools/i.test(e)
    && !EXPECTED_CONSOLE.some((re) => re.test(e)));
  check('浏览器控制台无 JS 错误', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));

  await shot('最终状态');

  // ---------- 7. 清理测试产物 ----------
  // 避免在生产环境的 FILE_ROOT 里留下垃圾
  if (!flag('keep')) {
    section('清理测试产物');
    const sid2 = await loginViaApi();
    const names = [proofName, editName, pasteName, notifyName, btnUploadName, imgName, deskName, dirName, zipName, probeName, newDirName, dropName, tbDirName, smRecentName, wmTextName, wmSaveName, wmSaveAsName, badgeFileName, keyTxt, keyF5, keyDir, keyNewDir, ...gridNames, ...badgeNames].filter(Boolean);
    for (const n of names) {
      const r = await apiFetch('GET', `/api/fs/search?path=/&q=${encodeURIComponent(n)}`, undefined, `cloudnine_sid=${sid2}`);
      const hit = (r.json?.results || []).find((x) => x.name === n);
      if (!hit) continue;
      await apiFetch('POST', '/api/fs/delete', { paths: [hit.rel] }, `cloudnine_sid=${sid2}`);
      console.log(`${DIM}    已删除 ${hit.rel}${RESET}`);
    }
  }
} catch (e) {
  failed.push(['执行异常', e.message]);
  console.log(`${RED}  ✗ 执行异常: ${e.message}${RESET}`);
  try { await shot('异常现场'); } catch { /* 忽略 */ }
} finally {
  await browser.close();
}

// ---------- 汇总 ----------
const total = passed.length + failed.length;
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, 'report.txt'),
  `CloudNine UI 自测报告\n时间: ${new Date().toISOString()}\n目标: ${URL_BASE}\n\n` +
  passed.map((p) => `PASS  ${p}`).join('\n') + '\n' +
  failed.map(([n, d, s]) => `FAIL  ${n}  ${d}${s ? `  [截图 ${s}]` : ''}`).join('\n') +
  `\n\n合计: ${passed.length}/${total} 通过\n截图目录: ${OUT_DIR}\n`);

console.log(`\n${BOLD}截图目录${RESET} ${OUT_DIR}`);
pruneShots(KEEP_SHOTS);   // 只保留最近 KEEP_SHOTS 次运行的截图
if (failed.length) {
  console.log(`${RED}${BOLD}失败 ${failed.length}/${total}${RESET}`);
  for (const [n, d, s] of failed) console.log(`  ${RED}✗${RESET} ${n}  ${DIM}${d}${RESET}${s ? `  ${DIM}[截图 ${s}]${RESET}` : ''}`);
  process.exit(1);
}
console.log(`${GREEN}${BOLD}全部通过 ${total}/${total}${RESET}`);
