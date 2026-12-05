#!/usr/bin/env node
/**
 * CloudNine · 桌面层 UI 自测（桌面图标网格 / 任务栏 / 壁纸）
 * @needs-fixture
 *
 * 覆盖范围（全部是本轮改版新增/必须不回归的桌面契约）：
 *   图标网格  铺满整屏 / repeat(auto-fill, 102px) 按宽度重算列数 / 无滚动条 /
 *            三档格子 136·102·86 / 名称单行省略 / 选中态 / 回收站徽标
 *   任务栏   左 = 每窗口一个按钮（20px 图标 + 名称），右 = 主题切换 + 时钟；
 *            高 48 / --desk-task 底色 / 主题互切生效 / 时钟格式
 *   壁纸     纯 CSS（无 url() 外链）+ 底部 42% 光晕层
 *   行为     双击打开窗口 / 橡皮筋框选 / 卡片右键菜单 / 空白处右键菜单 —— 一个都不能变
 *
 * 运行：
 *   node scripts/uitest-desktop.mjs --url http://127.0.0.1:8711/ --user uitest --password Uitest12345
 *   node scripts/run-tests.mjs --only=desktop      # 由 runner 起临时实例（@needs-fixture）
 *
 * 依赖 puppeteer-core（复用系统 Chrome），解析顺序与 scripts/uitest.mjs 一致。
 */

import { createRequire } from 'node:module';
import { groupDesktopIcons, flattenDesktopGroups, countRows } from '../client/src/desktop/iconGroups.js';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = fileURLToPath(new URL('.', import.meta.url));

function loadPuppeteer() {
  const candidates = [
    process.env.PUPPETEER_CORE,
    '/home/ubuntu/workspace/.uitest/node_modules/puppeteer-core',
    join(__dirname, '..', 'node_modules', 'puppeteer-core'),
    'puppeteer-core',
  ].filter(Boolean);
  for (const c of candidates) {
    try { return require(c); } catch { /* 继续尝试下一个 */ }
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
const CHROME = arg('chrome', '/usr/bin/google-chrome');
const KEEP = flag('keep');
const OUT_DIR = join(__dirname, '..', 'shots', `uitest-desktop-${new Date().toISOString().replace(/[:.]/g, '-')}`);

const GREEN = '\x1b[32m', RED = '\x1b[31m', YELLOW = '\x1b[33m', DIM = '\x1b[2m', BOLD = '\x1b[1m', RESET = '\x1b[0m';

const passed = [];
const failed = [];
const steps = [];
let currentShot = '';

function section(title) {
  console.log(`\n${BOLD}${title}${RESET}`);
}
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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let shotIdx = 0;
async function shot(label) {
  mkdirSync(OUT_DIR, { recursive: true });
  const name = `${String(++shotIdx).padStart(2, '0')}-${label}.png`;
  await page.screenshot({ path: join(OUT_DIR, name), fullPage: false });
  steps.push(name);
  currentShot = name;
  console.log(`${DIM}    📸 ${name}${RESET}`);
  return name;
}

// ---------- API（用于造数据 / 反查） ----------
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

// ---------- 浏览器 ----------
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: true,
  args: ['--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu', '--font-render-hinting=none'],
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });

const consoleErrors = [];
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('pageerror', (e) => consoleErrors.push(`pageerror: ${e.message}`));

// 冷启动固定亮色：主题互切用例要有确定的起点（否则跟随系统会让断言随机器变化）
await page.evaluateOnNewDocument(() => {
  try { localStorage.setItem('cloudnine-theme', 'light'); } catch { /* 忽略 */ }
});

console.log(`${BOLD}CloudNine 桌面层 UI 自测${RESET}  目标: ${URL_BASE}  视口: 1440×900`);

// 种子文件：长名字用来验「单行省略」，短名字作为对照
const longName = `桌面超长名字验收用文件-${Date.now()}.md`;
const shortName = `d-${String(Date.now()).slice(-6)}.txt`;
const zipName = `z-${String(Date.now()).slice(-6)}.zip`; // 压缩包右键多一项「解压到…」→ 12 项

async function loginViaApi() {
  const r = await apiFetch('POST', '/api/login', { username: USERNAME, password: PASSWORD });
  const m = (r.setCookie || '').match(/cloudnine_sid=([^;]+)/);
  return m ? m[1] : null;
}

async function ensureAuth() {
  await page.goto(URL_BASE, { waitUntil: 'networkidle2', timeout: 45000 });
  await sleep(1200);
  const hasAuthCard = await page.$('.auth-card');
  const authText = hasAuthCard ? await page.$eval('.auth-card', (el) => el.innerText) : '';
  if (hasAuthCard && /欢迎使用/.test(authText)) {
    const siteInput = await page.$('.auth-card input');
    if (siteInput) { await siteInput.click(); await page.keyboard.type('桌面层自测站点'); }
    await page.click('.auth-card .btn-primary');
    await sleep(600);
    const inputs = await page.$$('.auth-card input');
    if (inputs.length >= 3) {
      await inputs[0].click(); await page.keyboard.type(USERNAME);
      await inputs[1].click(); await page.keyboard.type(PASSWORD);
      await inputs[2].click(); await page.keyboard.type(PASSWORD);
    }
    await page.click('.auth-card .btn-primary');
    await sleep(2500);
  } else if (hasAuthCard) {
    const inputs = await page.$$('.auth-card input');
    if (inputs.length >= 2) {
      await inputs[0].click(); await page.keyboard.type(USERNAME);
      await inputs[1].click(); await page.keyboard.type(PASSWORD);
    }
    await page.click('.auth-card .btn-primary');
    await sleep(2200);
  }
  await page.waitForSelector('.desktop', { timeout: 20000 });
}

try {
  await ensureAuth();
  const sid = await loginViaApi();
  check('登录成功（桌面壳渲染）', !!sid && !!(await page.$('.desktop')), sid ? '.desktop 已渲染' : '未取到会话');

  // ======================= 0. 桌面分组逻辑（纯函数单测） =======================
  // 分类判据只有 type / trash 标记，不看名字：这里用「名字故意错位」的夹具守住这条。
  section('桌面图标分组：应用 → 文件夹 → 文件（纯函数）');
  const SYS_FIXTURE = [
    { key: '__root__', label: '主目录', trash: false },
    { key: '__trash__', label: '回收站', trash: true },
  ];
  const gFixture = groupDesktopIcons(
    SYS_FIXTURE,
    [{ id: 'p1', name: '插件甲' }],
    [
      { name: '目录 B', type: 'dir' },
      { name: 'b.md', type: 'file' },
      { name: '主目录', type: 'file' }, // 同名文件仍归文件类
      { name: '目录 A', type: 'dir' },
      { name: 'JSON 工具', type: 'dir' }, // 同名目录仍归文件夹类
    ],
  );
  const namesOf = (g) => g.entries.map((e) => (e.kind === 'sys' ? e.item.label : e.item.name));
  check('分组顺序固定：应用 → 文件夹 → 文件（空类不出现）',
    gFixture.map((g) => g.key).join(',') === 'apps,dirs,files',
    gFixture.map((g) => g.key).join(','));
  check('回收站归应用行首、主目录归文件夹行首、插件归应用行',
    namesOf(gFixture[0]).join(',') === '回收站,插件甲'
    && namesOf(gFixture[1]).join(',') === '主目录,目录 B,目录 A,JSON 工具',
    `${namesOf(gFixture[0]).join(',')} | ${namesOf(gFixture[1]).join(',')}`);
  check('分类不写死名字：同名文件仍进文件类、同名目录仍进文件夹类',
    namesOf(gFixture[2]).join(',') === 'b.md,主目录'
    && gFixture[1].entries.some((e) => e.kind === 'file' && e.item.name === 'JSON 工具'),
    `files=${namesOf(gFixture[2]).join(',')}`);
  check('类内顺序沿用传入顺序（排序规则不被改写）',
    namesOf(gFixture[1]).join(',') === '主目录,目录 B,目录 A,JSON 工具', namesOf(gFixture[1]).join(','));

  const flatFixture = flattenDesktopGroups(gFixture);
  check('段首标记：只有第 2 / 3 类的首项带 breakBefore（段首强制回第 1 列）',
    flatFixture.filter((x) => x.breakBefore).length === 2
    && flatFixture[0].breakBefore === false
    && flatFixture.filter((x) => x.breakBefore).every((x) => x.groupStart && x.breakBefore),
    flatFixture.filter((x) => x.breakBefore).map((x) => x.group).join(','));

  const gNoFiles = groupDesktopIcons(SYS_FIXTURE, [{ id: 'p1', name: '插件甲' }], []);
  check('空类：没有文件时只剩应用 / 文件夹两行，文件类整行不出现',
    gNoFiles.length === 2 && !gNoFiles.some((g) => g.key === 'files'),
    gNoFiles.map((g) => g.key).join(','));
  const gOnlyApps = groupDesktopIcons([SYS_FIXTURE[1]], [], []);
  check('空类：只剩回收站时只有一行（无主目录也没有空文件夹行）',
    gOnlyApps.length === 1 && gOnlyApps[0].key === 'apps' && gOnlyApps[0].entries.length === 1,
    JSON.stringify(gOnlyApps.map((g) => `${g.key}:${g.entries.length}`)));
  check('换行行数：13 列下 7 项 = 1 行，16 项 = 2 行（后续类下推 1 行 = 88px）',
    countRows(7, 13) === 1 && countRows(16, 13) === 2 && countRows(0, 13) === 0
    && 88 * (countRows(16, 13) - countRows(7, 13)) === 88,
    `7/13=${countRows(7, 13)} 16/13=${countRows(16, 13)}`);

  // 造两个种子文件：一个超长名（省略号），一个短名（对照）
  const homeRes = await apiFetch('GET', '/api/fs/home', undefined, `cloudnine_sid=${sid}`);
  const homeRel = homeRes.json?.homeRel || '';
  const rel = (n) => (homeRel ? `${homeRel}/${n}` : n);
  await apiFetch('POST', '/api/fs/write', { path: rel(longName), content: 'long name\n' }, `cloudnine_sid=${sid}`);
  await apiFetch('POST', '/api/fs/write', { path: rel(shortName), content: 'short name\n' }, `cloudnine_sid=${sid}`);
  await apiFetch('POST', '/api/fs/write', { path: rel(zipName), content: 'zip placeholder\n' }, `cloudnine_sid=${sid}`);

  await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('.desktop-grid', { timeout: 20000 });
  await sleep(1500);
  await shot('桌面全景-亮色');

  // ======================= 1. 桌面图标网格（铺满整屏） =======================
  // 用户裁定：阶段 C 的 220px rail 撤掉，桌面回到铺满整屏的图标网格（main 上的旧行为）。
  section('桌面图标网格：铺满整屏 / 列数随宽度重算 / 无滚动条');
  const gridInfo = await page.evaluate(() => {
    const layer = document.querySelector('.desktop-icons');
    const g = document.querySelector('.desktop-grid');
    const cs = getComputedStyle(g);
    const cols = cs.gridTemplateColumns.split(' ').filter(Boolean);
    const icons = [...g.querySelectorAll('.desktop-icon')];
    const lr = layer.getBoundingClientRect();
    const tb = document.querySelector('.taskbar').getBoundingClientRect();
    return {
      rail: !!document.querySelector('.rail'),
      cellW: cols[0], cellH: cs.gridAutoRows, cols: cols.length, gap: cs.columnGap,
      layerTop: Math.round(lr.top), layerBottom: Math.round(lr.bottom), taskTop: Math.round(tb.top),
      rightMost: Math.round(Math.max(...icons.map((el) => el.getBoundingClientRect().right))),
      vw: window.innerWidth,
      scrollX: Math.round(layer.scrollWidth - layer.clientWidth),
      scrollY: Math.round(layer.scrollHeight - layer.clientHeight),
      count: icons.length,
    };
  });
  check('桌面不再有 rail（分组快捷方式栏已按裁定撤掉）', gridInfo.rail === false, JSON.stringify(gridInfo));
  check('图标区铺满桌面：从 y = 0 到任务栏上沿',
    gridInfo.layerTop === 0 && gridInfo.layerBottom <= gridInfo.taskTop,
    `top=${gridInfo.layerTop} bottom=${gridInfo.layerBottom} taskTop=${gridInfo.taskTop}`);
  check('默认档：格子 102×88、列间距 6px',
    gridInfo.cellW === '102px' && gridInfo.cellH === '88px' && gridInfo.gap === '6px',
    `${gridInfo.cellW} / ${gridInfo.cellH} / gap ${gridInfo.gap}`);
  // 网格容量铺满屏宽（条目少时最右图标不一定到边，比的是「列 × 格子 + 间距」的可用宽度）
  const gridSpan = gridInfo.cols * parseFloat(gridInfo.cellW) + (gridInfo.cols - 1) * parseFloat(gridInfo.gap);
  check('1440 宽下至少 6 列，且网格容量铺满屏宽（≥ 视口 80%）',
    gridInfo.cols >= 6 && gridSpan > gridInfo.vw * 0.8,
    `${gridInfo.cols} 列 = ${Math.round(gridSpan)}px / ${gridInfo.vw}；条目少时最右图标并在 ${gridInfo.rightMost}`);
  check('没有任何滚动条（scrollWidth == clientWidth，竖向也不溢出）',
    gridInfo.scrollX === 0 && gridInfo.scrollY === 0, JSON.stringify(gridInfo));

  // 三行分组：应用 / 文件夹 / 文件，每行从最左列开始、同一网格间距
  const grouped = await page.evaluate(() => {
    const icons = [...document.querySelectorAll('.desktop-grid > .desktop-icon[data-group]')];
    const groups = {};
    for (const el of icons) {
      const g = el.dataset.group;
      const r = el.getBoundingClientRect();
      if (!groups[g]) groups[g] = { key: g, y: Math.round(r.y), xs: [], names: [], starts: 0 };
      groups[g].xs.push(Math.round(r.x));
      groups[g].names.push(el.querySelector('.di-label')?.textContent || '');
      if (el.dataset.groupStart === '1') groups[g].starts += 1;
    }
    const list = Object.values(groups);
    const firstX = list.map((g) => g.xs[0]);
    const pitch = list.slice(1).map((g, i) => g.y - list[i].y);
    return {
      order: list.map((g) => g.key),
      rows: list.map((g) => ({ key: g.key, y: g.y, x: g.xs[0], n: g.xs.length, starts: g.starts })),
      firstX,
      pitch,
      appsFirst: list[0]?.names[0],
      dirsFirst: list.find((g) => g.key === 'dirs')?.names[0],
    };
  });
  check('桌面按 应用 → 文件夹 → 文件 三行渲染（数据属性标记分组）',
    grouped.order.join(',') === 'apps,dirs,files', JSON.stringify(grouped.rows));
  check('三行左对齐：每行首图标 x 相同',
    new Set(grouped.firstX).size === 1, grouped.firstX.join(','));
  check('行距沿用同一网格 88px（三行 y = 10 / 98 / 186）',
    grouped.rows.map((r) => r.y).join(',') === '10,98,186'
    && grouped.pitch.every((p) => p === 88), JSON.stringify(grouped.rows));
  check('分成三类的首项：回收站领应用行、主目录领文件夹行、文件行单独一段',
    grouped.appsFirst === '回收站' && grouped.dirsFirst === '主目录'
    && grouped.rows.every((r) => r.starts === 1)
    && grouped.rows.find((r) => r.key === 'files')?.n > 0,
    JSON.stringify({ appsFirst: grouped.appsFirst, dirsFirst: grouped.dirsFirst, rows: grouped.rows }));

  // 列数随宽度重算
  await page.setViewport({ width: 1024, height: 768, deviceScaleFactor: 1 });
  await sleep(700);
  const gridNarrow = await page.evaluate(() => {
    const layer = document.querySelector('.desktop-icons');
    const cs = getComputedStyle(document.querySelector('.desktop-grid'));
    return {
      cols: cs.gridTemplateColumns.split(' ').filter(Boolean).length,
      scrollX: Math.round(layer.scrollWidth - layer.clientWidth),
    };
  });
  check('缩到 1024 后列数减少、仍不横向溢出',
    gridNarrow.cols < gridInfo.cols && gridNarrow.scrollX === 0,
    `1440 ${gridInfo.cols} 列 → 1024 ${gridNarrow.cols} 列`);
  await shot('桌面-1024');
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await sleep(700);

  // 三档图标大小（桌面空白右键 → 查看 ▸ 大 / 中 / 小）
  const tierState = () => page.evaluate(() => {
    const grid = document.querySelector('.desktop-grid');
    const cs = getComputedStyle(grid);
    const icon = document.querySelector('.desktop-icon[data-entry]');
    const slot = icon?.querySelector('.di-icon-wrap');
    return {
      cellW: Math.round(parseFloat(cs.gridTemplateColumns.split(' ')[0])),
      cellH: Math.round(parseFloat(cs.gridAutoRows)),
      cols: cs.gridTemplateColumns.split(' ').filter(Boolean).length,
      cardW: icon ? Math.round(icon.getBoundingClientRect().width) : 0,
      slot: slot ? Math.round(slot.getBoundingClientRect().width) : 0,
      labelFs: icon ? getComputedStyle(icon.querySelector('.di-label')).fontSize : '',
    };
  });
  const setTier = async (label) => {
    await page.evaluate(() => {
      const layer = document.querySelector('.desktop-icons').getBoundingClientRect();
      document.querySelector('.desktop-icons').dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: Math.round(layer.left + 600), clientY: Math.round(layer.top + 400),
      }));
    });
    await sleep(350);
    await page.evaluate(() => [...document.querySelectorAll('.context-menu .dropdown-item')]
      .find((b) => b.dataset.label === '查看')?.click());
    await sleep(350);
    await page.evaluate((l) => [...document.querySelectorAll('.context-menu[data-ctx-level="1"] .dropdown-item')]
      .find((b) => b.dataset.label === l)?.click(), label);
    await sleep(500);
  };

  /* 磁贴的「可见外接框」：真实绘制边界，不是元素盒。
     SVG：逐个可绘制子元素取 getBBox（把描边向外扩半个线宽）后映射到屏幕；
     插件 <img>：把图绘进 canvas，扫不透明像素的包围盒再按显示框换算。
     元素盒（.di-icon-art）故意比槽大、底部是透明留白，量它等于量空白。 */
  const slotAlign = () => page.evaluate(() => {
    const ink = (icon) => {
      if (!icon) return null;
      let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
      if (icon.tagName.toLowerCase() === 'svg') {
        for (const n of icon.querySelectorAll('path,rect,circle,ellipse,line,polyline,polygon,image,text,use')) {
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
      } else {
        const nw = icon.naturalWidth, nh = icon.naturalHeight;
        const c = document.createElement('canvas'); c.width = nw; c.height = nh;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(icon, 0, 0);
        const d = ctx.getImageData(0, 0, nw, nh).data;
        let x0 = nw, y0 = nh, x1 = -1, y1 = -1;
        for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
          if (d[(y * nw + x) * 4 + 3] > 8) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
        }
        const r0 = icon.getBoundingClientRect();
        l = r0.left + (x0 / nw) * r0.width; t = r0.top + (y0 / nh) * r0.height;
        r = r0.left + ((x1 + 1) / nw) * r0.width; b = r0.top + ((y1 + 1) / nh) * r0.height;
      }
      return { w: +(r - l).toFixed(2), h: +(b - t).toFixed(2), b: +b.toFixed(2) };
    };
    const tiles = [...document.querySelectorAll('.desktop-grid > .desktop-icon')];
    const of = (el) => {
      if (!el) return null;
      const wrap = el.querySelector('.di-icon-wrap').getBoundingClientRect();
      const art = el.querySelector('.di-icon-art');
      const icon = el.querySelector('.di-icon-art svg, .di-icon-art img');
      const label = el.querySelector('.di-label').getBoundingClientRect();
      const v = ink(icon);
      return {
        name: el.querySelector('.di-label')?.textContent || '',
        shape: art?.dataset.shape || null,
        slotW: Math.round(wrap.width), slotH: Math.round(wrap.height),
        slotB: +wrap.bottom.toFixed(1),
        inkW: v?.w ?? null, inkH: v?.h ?? null, inkB: v?.b ?? null,
        labelT: +label.top.toFixed(1), labelH: Math.round(label.height),
      };
    };
    return {
      sys: of(tiles.find((el) => el.classList.contains('desktop-sysicon'))),
      app: of(tiles.find((el) => el.classList.contains('desktop-appicon'))),
      dir: of(tiles.find((el) => el.dataset.entry === 'docs')),
      file: of(tiles.find((el) => /\.md$/.test(el.dataset.entry || ''))),
    };
  });
  const itemsOf = (a) => [a?.sys, a?.dir, a?.file, a?.app].filter(Boolean);
  const spread = (items, k) => Math.max(...items.map((x) => x[k])) - Math.min(...items.map((x) => x[k]));
  const alignOk = (a, size) => {
    const items = itemsOf(a);
    if (items.length < 3 || items.some((x) => x.slotW !== size || x.slotH !== size)) return false;
    if (items.some((x) => x.inkB == null)) return false;
    const heights = items.map((x) => x.inkH);
    // 图标分三类后，系统项 / 文件夹 / 文件不再同处一行：跟“是否同线”的判据改成
    // 每个图标自己的不变式 —— 可见底边贴自己的槽底、槽底到标签顶仍是 7px。
    return items.every((x) => Math.abs(x.inkB - x.slotB) <= 1)
      && new Set(items.map((x) => x.labelH)).size === 1
      && items.every((x) => x.labelT - x.inkB >= 6 && x.labelT - x.inkB <= 8)
      && Math.max(...heights) / Math.min(...heights) <= 1.1;
  };
  const alignDetail = (a) => itemsOf(a)
    .map((x) => `${x.name}(${x.shape}): 可见${x.inkW}×${x.inkH} 底${x.inkB} 标签顶${x.labelT} 间距${(x.labelT - x.inkB).toFixed(1)}`)
    .join(' | ');
  // 尺寸表守卫：可见尺寸 / 槽 的比值必须与 desktop.css 的「图标尺寸表」一致（±0.015 槽）
  const TABLE = { folder: [1.0, 0.75], page: [0.616, 0.808], app: [0.808, 0.808], trash: [0.765, 0.808] };
  const tableOk = (a, size) => itemsOf(a).every((x) => {
    const e = TABLE[x.shape];
    return e && Math.abs(x.inkW / size - e[0]) <= 0.015 && Math.abs(x.inkH / size - e[1]) <= 0.015;
  });

  const medium = await tierState();
  check('中等图标：格子 102×88 / 卡片 94 / 图标槽 52', medium.cellW === 102 && medium.cellH === 88
    && medium.cardW === 94 && medium.slot === 52, JSON.stringify(medium));
  const alignMedium = await slotAlign();
  check('中等图标：系统项 / 文件夹 / 插件 / 文件的图标槽 52×52，可见底边贴本槽槽底（≤1px）、图标-标签间距 6–8px、可见高差 ≤10%',
    alignOk(alignMedium, 52), alignDetail(alignMedium));
  check('中等图标：可见尺寸符合尺寸表（文件夹 52×39 / 纸张 32×42 / 插件 42×42）',
    tableOk(alignMedium, 52), alignDetail(alignMedium));
  await setTier('大图标');
  const large = await tierState();
  check('大图标：格子 136×116 / 卡片 128 / 图标槽 64，列数减少',
    large.cellW === 136 && large.cellH === 116 && large.cardW === 128 && large.slot === 64 && large.cols < medium.cols,
    `中 ${JSON.stringify(medium)} / 大 ${JSON.stringify(large)}`);
  const alignLarge = await slotAlign();
  check('大图标：图标槽 64×64，可见底边贴本槽槽底（≤1px）、间距 6–8px、可见高差 ≤10%',
    alignOk(alignLarge, 64), alignDetail(alignLarge));
  check('大图标：可见尺寸符合尺寸表（同比放大 64/52）', tableOk(alignLarge, 64), alignDetail(alignLarge));
  await shot('桌面-大图标');
  await setTier('小图标');
  const small = await tierState();
  check('小图标：格子 86×68 / 卡片 78 / 图标槽 32，列数增加',
    small.cellW === 86 && small.cellH === 68 && small.cardW === 78 && small.slot === 32 && small.cols > medium.cols,
    `中 ${JSON.stringify(medium)} / 小 ${JSON.stringify(small)}`);
  const alignSmall = await slotAlign();
  check('小图标：图标槽 32×32，可见底边贴本槽槽底（≤1px）、间距 6–8px、可见高差 ≤10%',
    alignOk(alignSmall, 32), alignDetail(alignSmall));
  check('小图标：可见尺寸符合尺寸表（同比缩小 32/52）', tableOk(alignSmall, 32), alignDetail(alignSmall));
  await shot('桌面-小图标');
  await setTier('中等图标');

  // 卡片几何（默认档）
  const cardStyle = await page.evaluate(() => {
    const card = document.querySelector('.desktop-icon[data-entry]');
    const cs = getComputedStyle(card);
    const ico = card.querySelector('.di-icon-wrap').getBoundingClientRect();
    return {
      padding: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].join(' '),
      radius: cs.borderRadius, flexDir: cs.flexDirection, gap: cs.gap,
      icoW: Math.round(ico.width), icoH: Math.round(ico.height),
      w: Math.round(card.getBoundingClientRect().width),
    };
  });
  check('卡片：纵向排列、padding 6/2、宽 = 格子 - 8（94）、图标槽↔标签 gap 7px',
    cardStyle.flexDir === 'column' && cardStyle.padding === '6px 2px 6px 2px' && cardStyle.w === 94
    && cardStyle.gap === '7px',
    JSON.stringify(cardStyle));
  check('图标槽随档位固定为 52×52（图标按尺寸表放大后仍落在同一个槽里）', cardStyle.icoW === 52 && cardStyle.icoH === 52, JSON.stringify(cardStyle));

  // ======================= 2. 名称单行省略 =======================
  section('名称单行省略（不得折行撑高）');
  const ellipsis = await page.evaluate((long) => {
    const cards = [...document.querySelectorAll('.desktop-icon[data-entry]')];
    const longCard = cards.find((c) => c.dataset.entry === long);
    const shortCard = cards.find((c) => c !== longCard);
    if (!longCard || !shortCard) return null;
    const nm = longCard.querySelector('.di-label');
    const ncs = getComputedStyle(nm);
    return {
      longH: Math.round(longCard.getBoundingClientRect().height),
      shortH: Math.round(shortCard.getBoundingClientRect().height),
      scrollW: nm.scrollWidth, clientW: nm.clientWidth,
      ws: ncs.whiteSpace, overflow: ncs.overflowX, textOverflow: ncs.textOverflow,
      fontSize: ncs.fontSize, cardsTotal: cards.length,
    };
  }, longName);
  check('超长名卡片与普通卡片等高（没有折行变高）', !!ellipsis && ellipsis.longH === ellipsis.shortH,
    ellipsis ? `长 ${ellipsis.longH} / 短 ${ellipsis.shortH}` : '未找到卡片');
  check('名称单行 + 省略号（nowrap / hidden / ellipsis，scrollWidth > clientWidth）',
    !!ellipsis && ellipsis.ws === 'nowrap' && ellipsis.overflow === 'hidden'
    && ellipsis.textOverflow === 'ellipsis' && ellipsis.scrollW > ellipsis.clientW,
    ellipsis ? `${ellipsis.ws}/${ellipsis.overflow}/${ellipsis.textOverflow} ${ellipsis.scrollW}>${ellipsis.clientW}` : '');
  check('名称字号 11.5px（中等档）', !!ellipsis && ellipsis.fontSize === '11.5px', ellipsis ? ellipsis.fontSize : '');
  await shot('桌面-长名字省略');

  // ======================= 3. 选中态 =======================
  section('选中态：卡片底 + 强调色描边');
  await page.evaluate((n) => {
    const el = [...document.querySelectorAll('.desktop-icon[data-entry]')].find((x) => x.dataset.entry === n);
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }, shortName);
  await sleep(350);
  const selStyle = await page.evaluate(() => {
    const card = document.querySelector('.desktop-icon.selected');
    if (!card) return null;
    const cs = getComputedStyle(card);
    return { bg: cs.backgroundColor, shadow: cs.boxShadow, ariaSelected: card.getAttribute('aria-selected') };
  });
  check('选中卡片有底色 + 强调色内描边（.selected / aria-selected 双钩子）',
    !!selStyle && selStyle.bg !== 'rgba(0, 0, 0, 0)' && /inset/.test(selStyle.shadow),
    selStyle ? JSON.stringify(selStyle) : '没有 .desktop-icon.selected');
  await shot('桌面-选中态');

  // ======================= 4. 回收站徽标 =======================
  section('回收站徽标（右上角 / accent 底 / 10px 600 / 2px 描边）');
  await page.evaluate((n) => {
    const el = [...document.querySelectorAll('.desktop-icon[data-entry]')].find((x) => x.dataset.entry === n);
    el?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 300 }));
  }, longName);
  await sleep(400);
  const menuLabels = await page.$$eval('.context-menu .dropdown-item', (els) => els.map((e) => e.dataset.label || e.innerText));
  check('卡片右键菜单仍能打开（含 打开/重命名/删除/属性）',
    ['打开', '重命名', '删除', '属性'].every((k) => menuLabels.includes(k)), menuLabels.join(','));
  await page.evaluate(() => {
    [...document.querySelectorAll('.context-menu .dropdown-item')].find((b) => (b.dataset.label || b.innerText) === '删除')?.click();
  });
  await sleep(700);
  await page.evaluate(() => {
    document.querySelector('.dialog-actions .btn-primary, .dialog-actions .btn-danger')?.click();
  });
  await sleep(1200);
  const badge = await page.evaluate(() => {
    const b = document.querySelector('.desktop-badge');
    if (!b) return null;
    const cs = getComputedStyle(b);
    const host = b.closest('.desktop-icon');
    const ico = host.querySelector('.di-icon-wrap').getBoundingClientRect();
    const br = b.getBoundingClientRect();
    return {
      text: b.textContent.trim(), h: Math.round(br.height), minW: cs.minWidth,
      fs: cs.fontSize, fw: cs.fontWeight, bg: cs.backgroundColor, radius: cs.borderRadius,
      ring: cs.boxShadow,
      onTrash: host.innerText.includes('回收站'),
      atIconTopRight: br.top <= ico.top + 1 && br.right >= ico.right - 1,
    };
  });
  check('删除后回收站出现徽标（数量 1）', !!badge && badge.text === '1', badge ? `badge=${badge.text}` : '未找到徽标');
  check('徽标样式：16 高 / 10px 600 / accent 底 / 圆角 8 / 2px 同壁纸色描边',
    !!badge && badge.h === 16 && badge.fs === '10px' && badge.fw === '600'
    && badge.bg === 'rgb(47, 107, 255)' && badge.radius === '8px' && /rgb\(11, 26, 51\)/.test(badge.ring),
    badge ? JSON.stringify(badge) : '');
  check('徽标挂在回收站图标的右上角', !!badge && badge.onTrash && badge.atIconTopRight, badge ? JSON.stringify(badge) : '');
  await shot('回收站徽标');
  // ======================= 5. 壁纸 =======================
  section('壁纸：纯 CSS + 底部 42% 光晕层');
  const wall = await page.evaluate(() => {
    const el = document.querySelector('.wallpaper');
    if (!el) return null;
    const cs = getComputedStyle(el);
    const after = getComputedStyle(el, '::after');
    const box = el.getBoundingClientRect();
    const afterH = parseFloat(after.height);
    return {
      hasUrl: /url\(/.test(cs.backgroundImage),
      hasGradient: /linear-gradient/.test(cs.backgroundImage),
      filter: after.filter, backdrop: after.backdropFilter,
      afterH, boxH: Math.round(box.height),
      afterBottom: after.bottom, afterLeft: after.left,
      ratio: box.height ? afterH / box.height : 0,
    };
  });
  check('壁纸是纯 CSS 渐变（background-image 里没有 url()，不加载外部图片）',
    !!wall && wall.hasGradient && wall.hasUrl === false, wall ? `url=${wall.hasUrl} gradient=${wall.hasGradient}` : '没有 .wallpaper');
  check('底部光晕层（::after）高度 = 桌面高 42%', !!wall && Math.abs(wall.ratio - 0.42) < 0.02,
    wall ? `${wall.afterH}/${wall.boxH} = ${wall.ratio.toFixed(3)}` : '');
  check('光晕层带 blur(8px)（云雾效果）', !!wall && /blur\(8px\)/.test(wall.filter), wall ? wall.filter : '');

  // ======================= 6. 任务栏结构 =======================
  section('任务栏：左窗口按钮 + 右托盘（主题 / 时钟）');
  const tb = await page.evaluate(() => {
    const el = document.querySelector('.taskbar');
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const trayBtns = [...document.querySelectorAll('.tb-tray .tray-btn')];
    return {
      h: Math.round(r.height), bottom: Math.round(r.bottom), w: Math.round(r.width),
      pad: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].join(' '),
      bg: cs.backgroundColor, border: cs.borderTopColor,
      blur: cs.backdropFilter,
      tray: trayBtns.map((b) => b.getAttribute('aria-label')),
      clockText: document.querySelector('.tray-clock')?.textContent.trim() || '',
      clockFs: getComputedStyle(document.querySelector('.tray-clock')).fontSize,
      themeIcon: document.querySelector('.tray-theme svg') ? true : false,
      startBtn: !!document.querySelector('.tb-start'),
      pinned: document.querySelectorAll('.taskbar .tb-app').length,
      showdesk: !!document.querySelector('.tb-showdesk'),
    };
  });
  check('任务栏高 48、贴底、padding 0 16', tb.h === 48 && tb.bottom === 900 && tb.pad === '0px 16px 0px 16px',
    `h=${tb.h} bottom=${tb.bottom} pad=${tb.pad}`);
  check('任务栏底色 = 桌面层 --task 等效色（rgb(12,33,60)，无背景模糊）',
    tb.bg === 'rgb(12, 33, 60)' && tb.blur === 'none', `${tb.bg} blur=${tb.blur}`);
  check('托盘常驻主题 + 时钟（无未读 / 无传输时铃铛与传输位不渲染）', tb.tray.length === 2 && tb.tray.includes('通知中心') && tb.tray.some((t) => /模式/.test(t)),
    tb.tray.join(' / '));
  check('时钟格式「11月29日 13:44」/ 13px', /^\d{1,2}月\d{1,2}日\s+\d{2}:\d{2}$/.test(tb.clockText) && tb.clockFs === '13px',
    `${tb.clockText} ${tb.clockFs}`);
  check('任务栏左侧仍无开始按钮 / 显示桌面细条，固定应用 4 项回到任务栏（rail 拆掉后入口归位）',
    !tb.startBtn && tb.pinned === 4 && !tb.showdesk,
    `start=${tb.startBtn} pinned=${tb.pinned} showdesk=${tb.showdesk}`);

  // 主题互切
  const themeNow = await page.evaluate(() => document.documentElement.dataset.theme);
  await page.click('.tray-theme');
  await sleep(400);
  const themeAfter = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    label: document.querySelector('.tray-theme').getAttribute('aria-label'),
    stored: localStorage.getItem('cloudnine-theme'),
  }));
  check('主题切换按钮把亮色切到暗色（并记住选择）',
    themeNow === 'light' && themeAfter.theme === 'dark' && themeAfter.stored === 'dark' && /浅色/.test(themeAfter.label),
    `${themeNow} → ${themeAfter.theme} stored=${themeAfter.stored} label=${themeAfter.label}`);
  await shot('桌面全景-暗色');
  await page.click('.tray-theme');
  await sleep(400);
  const themeBack = await page.evaluate(() => ({
    theme: document.documentElement.dataset.theme,
    label: document.querySelector('.tray-theme').getAttribute('aria-label'),
  }));
  check('再点一次切回亮色（亮/暗互切）',
    themeBack.theme === 'light' && /深色/.test(themeBack.label), `${themeBack.theme} ${themeBack.label}`);
  await shot('主题切回亮色');

  // ======================= 7. 双击打开（行为不回归） =======================
  section('桌面行为：双击 / 框选 / 右键');
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('.desktop-sysicon')].find((x) => x.innerText.includes('主目录'));
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
  await sleep(400);
  check('单击系统图标不打开窗口', (await page.$$('.window')).length === 0);
  await page.evaluate(() => {
    const el = [...document.querySelectorAll('.desktop-sysicon')].find((x) => x.innerText.includes('主目录'));
    el?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  });
  await sleep(1500);
  const winCount = (await page.$$('.window')).length;
  check('双击系统图标打开一个窗口', winCount === 1, `窗口数 ${winCount}`);
  await shot('双击打开窗口');

  // 任务栏窗口按钮：图标 20 + 名称
  const winBtn = await page.evaluate(() => {
    const b = document.querySelector('.tb-win');
    if (!b) return null;
    const r = b.getBoundingClientRect();
    const cs = getComputedStyle(b);
    const ico = b.querySelector('.tb-win-ico')?.getBoundingClientRect();
    return {
      w: Math.round(r.width), h: Math.round(r.height), x: Math.round(r.x),
      label: b.querySelector('.tb-win-label')?.textContent.trim() || b.innerText.trim(),
      icoW: ico ? Math.round(ico.width) : 0, icoH: ico ? Math.round(ico.height) : 0,
      radius: cs.borderRadius, pad: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].join(' '),
      bg: cs.backgroundColor,
      count: document.querySelectorAll('.tb-win').length,
    };
  });
  check('任务栏出现一个窗口按钮（图标 20 + 名称，排在固定应用之后）',
    !!winBtn && winBtn.count === 1 && winBtn.x > 16 && winBtn.icoW === 20 && winBtn.icoH === 20 && winBtn.label === '主目录',
    winBtn ? JSON.stringify(winBtn) : '没有 .tb-win');
  check('窗口按钮 32 高 / 圆角 8 / 当前窗口强调色底',
    !!winBtn && winBtn.h === 32 && winBtn.radius === '8px' && /rgba\(47, 107, 255/.test(winBtn.bg),
    winBtn ? `${winBtn.h} ${winBtn.radius} ${winBtn.bg}` : '');
  await shot('任务栏-窗口按钮');

  // 关掉窗口，回到桌面做框选
  await page.evaluate(() => document.querySelector('.window .tc-close')?.click());
  await sleep(800);
  check('关窗后任务栏窗口按钮消失', (await page.$$('.tb-win')).length === 0);

  // 框选：全屏网格里从右下空白拖到左上角，框选框出现并选中全部文件卡片；松开后消失
  await page.mouse.move(1200, 760);
  await page.mouse.down();
  await page.mouse.move(4, 4, { steps: 14 });
  await sleep(200);
  const marqueeState = await page.evaluate(() => ({
    box: !!document.querySelector('.marquee'),
    selected: document.querySelectorAll('.desktop-icon[data-entry].selected').length,
    total: document.querySelectorAll('.desktop-icon[data-entry]').length,
  }));
  await page.mouse.up();
  await sleep(300);
  check('橡皮筋框选仍可用（框出现且框内卡片全部选中）',
    marqueeState.box && marqueeState.total > 0 && marqueeState.selected === marqueeState.total,
    JSON.stringify(marqueeState));
  check('松开鼠标后框选框消失', !(await page.$('.marquee')));

  // 空白处右键菜单（保持现有能力）
  await page.evaluate(() => {
    document.querySelector('.desktop-icons').dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 900, clientY: 700,
    }));
  });
  await sleep(400);
  const blankLabels = await page.$$eval('.context-menu .dropdown-item', (els) => els.map((e) => e.dataset.label || e.innerText));
  check('桌面空白处右键菜单保持现有能力（查看/排序方式/刷新/新建/上传）',
    ['查看', '排序方式', '刷新', '新建', '上传文件…'].every((k) => blankLabels.includes(k)), blankLabels.join(','));

  // ==================== 全系统右键菜单统一规格 ====================
  // R1 令牌统一：全局菜单向 FinderMenu 对齐（r12 / 行高 36 / 图标槽 16 / 缩进 36 / 140ms）
  // + 菜单层不透明浮层（与 Finder 一致，无 backdrop-filter），主文本对比度 ≥ 4.5:1。
  section('全系统右键菜单统一规格（r12 / 行高 36 / 图标槽 16 / 不透明浮层）');
  const readMenu = async () => page.evaluate(() => {
    const menu = document.querySelector('.context-menu');
    if (!menu) return null;
    const item = menu.querySelector('.dropdown-item');
    const slot = item.querySelector('.di-check');
    const cs = getComputedStyle(menu), is = getComputedStyle(item);
    const ir = item.getBoundingClientRect(), sr = slot.getBoundingClientRect();
    const labelNode = item.querySelector('.di-text') || [...item.childNodes].find((n) => n.nodeType === 3 && n.textContent.trim());
    let textX = null;
    if (item.querySelector('.di-text')) textX = item.querySelector('.di-text').getBoundingClientRect().x;
    else if (labelNode) { const rg = document.createRange(); rg.selectNodeContents(labelNode); textX = rg.getBoundingClientRect().x; }
    return {
      rowH: Math.round(ir.height), minWidth: cs.minWidth, radius: cs.borderTopLeftRadius,
      pad: cs.paddingTop,
      bg: cs.backgroundColor, blur: cs.backdropFilter || 'none',
      alpha: (String(cs.backgroundColor).match(/[\d.]+/g) || []).length > 3
        ? Number((String(cs.backgroundColor).match(/[\d.]+/g) || [])[3]) : 1,
      slotW: Math.round(sr.width), slotH: Math.round(sr.height),
      indent: textX == null ? null : Math.round(textX - ir.x),
      labels: [...menu.querySelectorAll('.dropdown-item')].map((b) => b.dataset.label || b.innerText.trim()),
      icons: [...menu.querySelectorAll('.dropdown-item')].map((b) => {
        const svg = b.querySelector('.di-check svg');
        return svg ? `${svg.getAttribute('width')}x${svg.getAttribute('height')}` : null;
      }),
    };
  });
  const blankMenuSpec = await readMenu();
  check('面板规格：r12 / min-width 200 / padding 6（与 FinderMenu 同一套）',
    !!blankMenuSpec && blankMenuSpec.radius === '12px' && blankMenuSpec.minWidth === '200px'
    && blankMenuSpec.pad === '6px',
    JSON.stringify(blankMenuSpec));
  check('行高 36（旧口径 27 → 新口径 36，有意变更）', !!blankMenuSpec && blankMenuSpec.rowH === 36, `rowH=${blankMenuSpec?.rowH}`);
  check('菜单层为不透明浮层（无 backdrop-filter，与 Finder 同材质）', !!blankMenuSpec
    && (blankMenuSpec.blur === 'none' || !blankMenuSpec.blur) && blankMenuSpec.alpha === 1,
    JSON.stringify({ blur: blankMenuSpec?.blur, alpha: blankMenuSpec?.alpha }));
  check('桌面空白右键 9 项全部有 16×16 图标', !!blankMenuSpec && blankMenuSpec.labels.length === 9
    && blankMenuSpec.icons.every((x) => x === '16x16'), JSON.stringify(blankMenuSpec?.icons));
  await page.keyboard.press('Escape');
  await sleep(250);

  // 选压缩包（longName 在回收站徽标那节已被删除）：文件右键固定 12 项，逐项都要有 16×16 图标
  await page.evaluate((n) => {
    const pick = [...document.querySelectorAll('.desktop-icon[data-entry]')].find((x) => x.dataset.entry === n);
    const r = pick.getBoundingClientRect();
    pick.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 12, clientY: r.top + 12 }));
  }, zipName);
  await sleep(350);
  const fileMenuSpec = await readMenu();
  check('桌面文件右键 12 项全部有 16×16 图标',
    !!fileMenuSpec && fileMenuSpec.labels.length === 12
    && fileMenuSpec.icons.every((x) => x === '16x16'),
    JSON.stringify({ n: fileMenuSpec?.labels.length, icons: fileMenuSpec?.icons }));
  check('图标槽 16×16、文字缩进 36（10 padding + 16 槽 + 10 gap）',
    !!fileMenuSpec && fileMenuSpec.slotW === 16 && fileMenuSpec.slotH === 16
    && fileMenuSpec.indent === 36 && fileMenuSpec.rowH === 36,
    JSON.stringify(fileMenuSpec));

  // R2a：文件右键的两个子菜单
  const subMenuIcons = async (parentLabel) => {
    await page.evaluate((l) => {
      [...document.querySelectorAll('.context-menu[data-ctx-level="0"] .dropdown-item')]
        .find((b) => (b.dataset.label || b.innerText.trim()) === l)?.click();
    }, parentLabel);
    await sleep(300);
    const r = await page.evaluate(() => ({
      labels: [...document.querySelectorAll('.context-menu[data-ctx-level="1"] .dropdown-item')].map((b) => b.dataset.label),
      icons: [...document.querySelectorAll('.context-menu[data-ctx-level="1"] .dropdown-item')].map((b) => {
        const svg = b.querySelector('.di-check svg');
        return svg ? `${svg.getAttribute('width')}x${svg.getAttribute('height')}` : null;
      }),
    }));
    await page.keyboard.press('Escape');
    await sleep(150);
    return r;
  };
  const sendTo = await subMenuIcons('发送到');
  check('发送到▸ 3 项全部有 16×16 图标', sendTo.labels.length === 3 && sendTo.icons.every((x) => x === '16x16'),
    JSON.stringify(sendTo));
  const openWith = await subMenuIcons('打开方式');
  check('打开方式▸ 2 项全部有 16×16 图标', openWith.labels.length === 2 && openWith.icons.every((x) => x === '16x16'),
    JSON.stringify(openWith));
  await page.keyboard.press('Escape');
  await sleep(250);

  // R2a：系统图标右键（主目录 / 回收站）
  const sysMenuIcons = async (label) => {
    await page.evaluate((l) => {
      const icon = [...document.querySelectorAll('.desktop-sysicon')].find((x) => x.textContent.includes(l));
      const r = icon.getBoundingClientRect();
      icon.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 10, clientY: r.top + 10 }));
    }, label);
    await sleep(300);
    const r = await page.evaluate(() => ({
      labels: [...document.querySelectorAll('.context-menu[data-ctx-level="0"] .dropdown-item')].map((b) => b.dataset.label),
      icons: [...document.querySelectorAll('.context-menu[data-ctx-level="0"] .dropdown-item')].map((b) => {
        const svg = b.querySelector('.di-check svg');
        return svg ? `${svg.getAttribute('width')}x${svg.getAttribute('height')}` : null;
      }),
    }));
    await page.keyboard.press('Escape');
    await sleep(150);
    return r;
  };
  const homeMenu = await sysMenuIcons('主目录');
  check('主目录图标右键 2 项全部有 16×16 图标', homeMenu.labels.length === 2 && homeMenu.icons.every((x) => x === '16x16'),
    JSON.stringify(homeMenu));
  const trashMenu = await sysMenuIcons('回收站');
  check('回收站图标右键 2 项全部有 16×16 图标', trashMenu.labels.length === 2 && trashMenu.icons.every((x) => x === '16x16'),
    JSON.stringify(trashMenu));

  // R2a：空白右键的四个子菜单
  const blankSub = async (parentLabel) => {
    await page.evaluate(() => {
      document.querySelector('.desktop-icons').dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: 900, clientY: 700,
      }));
    });
    await sleep(300);
    const r = await subMenuIcons(parentLabel);
    await page.keyboard.press('Escape');
    await sleep(150);
    return r;
  };
  const viewSub = await blankSub('查看');
  check('查看▸ 4 项全部有 16×16 图标（选中态是 svg 勾）', viewSub.labels.length === 4 && viewSub.icons.every((x) => x === '16x16'),
    JSON.stringify(viewSub));
  const checkedIsSvg = await page.evaluate(() => {
    document.querySelector('.desktop-icons').dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 900, clientY: 700,
    }));
    return null;
  });
  await sleep(250);
  await page.evaluate(() => {
    [...document.querySelectorAll('.context-menu[data-ctx-level="0"] .dropdown-item')]
      .find((b) => b.dataset.label === '查看')?.click();
  });
  await sleep(250);
  const checkedSvg = await page.evaluate(() => {
    const checked = [...document.querySelectorAll('.context-menu[data-ctx-level="1"] .dropdown-item')]
      .find((b) => b.querySelector('.di-check svg'));
    const slot = checked?.querySelector('.di-check');
    return { has: !!checked, text: slot ? slot.innerText.trim() : null };
  });
  check('查看▸ 当前档勾选是 IconCheck（svg），不是文字「✓」', checkedSvg.has === true && checkedSvg.text === '',
    JSON.stringify(checkedSvg));
  await page.keyboard.press('Escape');
  await sleep(150);
  const sortSub = await blankSub('排序方式');
  check('排序方式▸ 7 项全部有 16×16 图标', sortSub.labels.length === 7 && sortSub.icons.every((x) => x === '16x16'),
    JSON.stringify(sortSub));
  const newSub = await blankSub('新建');
  check('新建▸ 4 项全部有 16×16 图标', newSub.labels.length === 4 && newSub.icons.every((x) => x === '16x16'),
    JSON.stringify(newSub));
  const clipSub = await blankSub('剪贴板');
  check('剪贴板▸ 2 项全部有 16×16 图标', clipSub.labels.length === 2 && clipSub.icons.every((x) => x === '16x16'),
    JSON.stringify(clipSub));

  // R2a：新建▸ 4 项各自真能建出来（同名冲突用时间戳后缀）
  const stamp = String(Date.now()).slice(-6);
  const created = [];
  const createViaMenu = async (label, name) => {
    await page.evaluate(() => {
      document.querySelector('.desktop-icons').dispatchEvent(new MouseEvent('contextmenu', {
        bubbles: true, cancelable: true, clientX: 900, clientY: 700,
      }));
    });
    await sleep(300);
    await page.evaluate(() => {
      [...document.querySelectorAll('.context-menu[data-ctx-level="0"] .dropdown-item')]
        .find((b) => b.dataset.label === '新建')?.click();
    });
    await sleep(250);
    await page.evaluate((l) => {
      [...document.querySelectorAll('.context-menu[data-ctx-level="1"] .dropdown-item')]
        .find((b) => b.dataset.label === l)?.click();
    }, label);
    await page.waitForSelector('.dialog input', { timeout: 5000 });
    await page.evaluate((v) => {
      const i = document.querySelector('.dialog input');
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(i, v);
      i.dispatchEvent(new Event('input', { bubbles: true }));
      document.querySelector('.dialog-actions .btn-primary').click();
    }, name);
    await page.waitForFunction(() => !document.querySelector('.dialog'), { timeout: 8000 });
    await sleep(600);
    created.push(name);
  };
  await createViaMenu('文件夹', `r2a-dir-${stamp}`);
  await createViaMenu('文本文档', `r2a-file-${stamp}.md`);
  await createViaMenu('Markdown 文档', `r2a-md-${stamp}.md`);
  await createViaMenu('JSON 文档', `r2a-json-${stamp}.json`);
  const listRes = await apiFetch('GET', '/api/fs/list?path=', undefined, `cloudnine_sid=${sid}`);
  const createdNames = new Set((listRes.json?.entries || []).map((e) => e.name));
  check('新建▸ 四项各自真能建出来（文件夹 / txt / md / json）',
    created.every((n) => createdNames.has(n)), JSON.stringify({ created, hit: created.filter((n) => createdNames.has(n)) }));
  // 清理刚建的四个条目
  for (const n of created) {
    await apiFetch('POST', '/api/fs/delete', { paths: [rel(n)] }, `cloudnine_sid=${sid}`);
  }
  await page.keyboard.press('Escape');
  await sleep(200);

  // 半透明不能把字看糊：主文本与合成后底色的对比度，亮/暗都 ≥ 4.5:1
  const menuContrast = async () => page.evaluate(() => {
    const el = document.querySelector('.context-menu');
    if (!el) return null;
    const cs = getComputedStyle(el);
    const item = getComputedStyle(el.querySelector('.dropdown-item'));
    const parse = (str) => (String(str).match(/[\d.]+/g) || []).map(Number);
    const bg = parse(cs.backgroundColor);
    const a = bg.length > 3 ? bg[3] : 1;
    const under = parse(getComputedStyle(document.querySelector('.desktop-grid')).backgroundColor);
    const comp = [0, 1, 2].map((i) => Math.round(a * bg[i] + (1 - a) * (under[i] ?? 255)));
    const lum = (c) => {
      const f = (v) => { const x = v / 255; return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    };
    const fg = parse(item.color);
    const l1 = lum(comp), l2 = lum(fg);
    return Math.round(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)) * 10) / 10;
  });
  await page.evaluate(() => {
    document.querySelector('.desktop-icons').dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 900, clientY: 700,
    }));
  });
  await sleep(300);
  const lightContrast = await menuContrast();
  await page.keyboard.press('Escape');
  await sleep(200);
  check('亮色主题：菜单主文本对比度 ≥ 4.5:1（半透明合成后）', lightContrast >= 4.5, `${lightContrast}:1`);
  await page.evaluate(() => document.querySelector('.tray-theme').click());
  await sleep(450);
  await page.evaluate(() => {
    document.querySelector('.desktop-icons').dispatchEvent(new MouseEvent('contextmenu', {
      bubbles: true, cancelable: true, clientX: 900, clientY: 700,
    }));
  });
  await sleep(300);
  const darkContrast = await menuContrast();
  await page.keyboard.press('Escape');
  await sleep(200);
  check('暗色主题：菜单主文本对比度 ≥ 4.5:1（半透明合成后）', darkContrast >= 4.5, `${darkContrast}:1`);
  await page.evaluate(() => document.querySelector('.tray-theme').click());
  await sleep(400);

  // 托盘：时钟弹层里仍能到达 开始 / 传输 / 磁盘 / 账户（改版前挤在任务栏上的入口）
  await page.evaluate(() => document.querySelector('.tray-clock').click());
  await sleep(500);
  const sysBar = await page.evaluate(() => ({
    open: !!document.querySelector('.tb-popover'),
    labels: [...document.querySelectorAll('.tray-sysbtn')].map((b) => b.getAttribute('aria-label')),
  }));
  check('时钟弹层保留 开始 / 传输 / 磁盘 / 账户 入口',
    sysBar.open && ['开始菜单', '传输', '磁盘监控', '账户'].every((l) => sysBar.labels.includes(l)),
    JSON.stringify(sysBar));
  await page.keyboard.press('Escape');
  await sleep(200);

  // 控制台错误：favicon / 静态资源 404 与 401（会话轮询偶发）是已知噪音，不算桌面层缺陷
  // ================= R2a：任务栏「更多 N」窗口溢出 =================
  // 放在最后：会故意多开窗口逼出溢出按钮，不影响前面的窗口数/位置断言
  section('任务栏「更多 N」溢出（按钮图标 + 弹层窗口应用图标）');
  // 收窄到 800（桌面壳）再多开几个轻量文件夹窗口，逼出溢出按钮；本块在套件最末，测完恢复视口
  await page.setViewport({ width: 800, height: 640, deviceScaleFactor: 1 });
  await sleep(700);
  for (let round = 0; round < 3; round++) {
    await page.evaluate(() => {
      const icon = [...document.querySelectorAll('.desktop-icon[data-entry]')].find((x) => !x.dataset.entry.includes('.'));
      if (!icon) return;
      for (let i = 0; i < 5; i++) {
        icon.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
        icon.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
        icon.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
        icon.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true, detail: 2 }));
      }
    });
    await sleep(900);
    if (await page.$('.tb-more')) break;
  }
  const moreBtn = await page.evaluate(() => {
    const b = document.querySelector('.tb-more');
    return b ? { hasSvg: !!b.querySelector('svg'), text: b.innerText.trim(), wins: document.querySelectorAll('.tb-win').length } : null;
  });
  check('「更多 N」溢出按钮带 16px 图标', !!moreBtn?.hasSvg, JSON.stringify(moreBtn || { wins: await page.evaluate(() => document.querySelectorAll('.tb-win').length) }));
  if (moreBtn) {
    await page.evaluate(() => document.querySelector('.tb-more').click());
    await sleep(350);
    const moreRows = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.win-more .win-more-item')];
      return {
        n: rows.length,
        icons: rows.map((r) => {
          const svg = r.querySelector('.win-more-ico svg');
          return svg ? `${svg.getAttribute('width')}x${svg.getAttribute('height')}` : null;
        }),
      };
    });
    check('溢出弹层每行带窗口应用图标（16×16）', moreRows.n > 0 && moreRows.icons.every((x) => x === '16x16'), JSON.stringify(moreRows));
    await shot('R2a-溢出弹层');
    await page.keyboard.press('Escape');
    await sleep(200);
  }
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await sleep(500);

  // ================= R4：1024 首帧限幅写回几何 =================
  section('窗口几何：1024 首帧限幅结果写回持久化');
  const openFinder = async () => {
    await page.evaluate(() => document.querySelector('.tb-app[aria-label="文件资源管理器"]')?.click());
    await page.waitForSelector('.finder-win', { timeout: 8000 }).catch(() => {});
    await sleep(600);
  };
  const closeAll = async () => {
    await page.evaluate(() => document.querySelectorAll('[data-win-id] .tc-close').forEach((b) => b.click()));
    await sleep(400);
  };
  const finderRect = () => page.evaluate(() => {
    const f = [...document.querySelectorAll('[data-win-id]')].find((w) => w.classList.contains('finder-win'));
    if (!f) return null;
    const r = f.getBoundingClientRect();
    return { x: Math.round(r.x), w: Math.round(r.width), right: Math.round(r.right), vw: innerWidth };
  });
  await closeAll();
  await page.evaluate(() => {
    const g = JSON.parse(localStorage.getItem('cloudnine-win-geom') || '{}');
    delete g.finder;
    localStorage.setItem('cloudnine-win-geom', JSON.stringify(g));
  });
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await sleep(400);
  await openFinder();                       // 1440 下开：默认 1160，不应触发限幅写回
  await closeAll();
  await page.setViewport({ width: 1024, height: 768, deviceScaleFactor: 1 });
  await sleep(500);
  await openFinder();                       // 1024 下开：首帧限幅到 984
  const r1024 = await finderRect();
  const savedGeom = await page.evaluate(() => (JSON.parse(localStorage.getItem('cloudnine-win-geom') || '{}').finder) || null);
  check('1024 首帧窗口限幅到视口内（宽 ≤ 视口-40、右缘不越界）',
    !!r1024 && r1024.w <= r1024.vw - 40 && r1024.right <= r1024.vw, JSON.stringify(r1024));
  check('限幅结果写回几何库（finder.w = 实际宽度）',
    !!savedGeom && Math.abs(savedGeom.w - r1024.w) <= 1, JSON.stringify({ savedGeom, r1024 }));
  await closeAll();
  await openFinder();                       // 重开：读回已收敛的几何，不再越界
  const rReopen = await finderRect();
  check('重开（1024）不越界', !!rReopen && rReopen.right <= rReopen.vw && rReopen.w <= rReopen.vw - 40, JSON.stringify(rReopen));
  await closeAll();
  await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 1 });
  await sleep(400);

  // ================= 桌面分组边界：类内换行下推 / 空类不留空档 =================
  // 用 API 造 14 个临时文件夹把「文件夹」行撑到两行，验证后续类整体下推；
  // 再删光所有普通文件，验证文件类为空时整行消失、不留空行。
  section('桌面分组边界：类内换行下推 / 空类不留空档');
  const grpStamp = String(Date.now()).slice(-6);
  const extraDirs = Array.from({ length: 14 }, (_, i) => `grp-${grpStamp}-${String(i + 1).padStart(2, '0')}`);
  for (const n of extraDirs) await apiFetch('POST', '/api/fs/mkdir', { path: rel(n) }, `cloudnine_sid=${sid}`);
  await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('.desktop-icon[data-group="dirs"]', { timeout: 20000 });
  await sleep(1000);
  await shot('分组-文件夹换行');
  const wrapRows = await page.evaluate(() => {
    const layer = document.querySelector('.desktop-icons');
    const icons = [...document.querySelectorAll('.desktop-grid > .desktop-icon[data-group]')];
    const cols = getComputedStyle(document.querySelector('.desktop-grid')).gridTemplateColumns.split(' ').filter(Boolean).length;
    const rowsOf = (g) => [...new Set(icons.filter((el) => el.dataset.group === g).map((el) => Math.round(el.getBoundingClientRect().y)))].sort((a, b) => a - b);
    const dirsY = rowsOf('dirs');
    const filesY = rowsOf('files');
    const dirsN = icons.filter((el) => el.dataset.group === 'dirs').length;
    const firstX = [...new Set(icons.filter((el) => el.dataset.groupStart === '1').map((el) => Math.round(el.getBoundingClientRect().x)))];
    return {
      cols, dirsN, dirsY, filesY, firstX,
      dirsRows: dirsY.length,
      dirsExpectedRows: Math.ceil(dirsN / cols),
      scrollX: Math.round(layer.scrollWidth - layer.clientWidth),
    };
  });
  check('文件夹类超过一行：在本类内部换行（行距仍 88px），不横向溢出',
    wrapRows.dirsRows === wrapRows.dirsExpectedRows && wrapRows.dirsRows >= 2
    && wrapRows.dirsY.every((y, i) => i === 0 || y - wrapRows.dirsY[i - 1] === 88)
    && wrapRows.scrollX === 0,
    JSON.stringify(wrapRows));
  check('后续类整体下推：文件行 y = 10 + 88 × (应用 1 行 + 文件夹行数)，且每段首项仍左对齐',
    wrapRows.filesY.length === 1
    && wrapRows.filesY[0] === 10 + 88 * (1 + wrapRows.dirsRows)
    && wrapRows.firstX.length === 1,
    JSON.stringify(wrapRows));

  for (const n of extraDirs) await apiFetch('POST', '/api/fs/delete', { paths: [rel(n)] }, `cloudnine_sid=${sid}`);
  const listForEmpty = await apiFetch('GET', '/api/fs/list?path=', undefined, `cloudnine_sid=${sid}`);
  const plainFiles = (listForEmpty.json?.entries || []).filter((e) => e.type !== 'dir' && !e.hidden).map((e) => e.name);
  for (const n of plainFiles) await apiFetch('POST', '/api/fs/delete', { paths: [rel(n)] }, `cloudnine_sid=${sid}`);
  await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('.desktop-icon[data-group="apps"]', { timeout: 20000 });
  await sleep(800);
  await shot('分组-文件类为空');
  const emptyState = await page.evaluate(() => {
    const icons = [...document.querySelectorAll('.desktop-grid > .desktop-icon[data-group]')];
    const rowYs = [...new Set(icons.map((el) => Math.round(el.getBoundingClientRect().y)))].sort((a, b) => a - b);
    return {
      groups: [...new Set(icons.map((el) => el.dataset.group))],
      rowYs,
      hasFiles: icons.some((el) => el.dataset.group === 'files'),
      scrollX: Math.round(document.querySelector('.desktop-icons').scrollWidth - document.querySelector('.desktop-icons').clientWidth),
    };
  });
  check('文件类为空：文件行整行消失、不留空行（只剩应用 / 文件夹 2 行）',
    emptyState.groups.join(',') === 'apps,dirs' && !emptyState.hasFiles
    && emptyState.rowYs.join(',') === '10,98' && emptyState.scrollX === 0,
    JSON.stringify(emptyState));

  const realErrors = consoleErrors.filter((t) => !/401|Unauthorized|favicon|404 \(Not Found\)|DevTools/i.test(t));
  check('无 JS 运行时错误', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));

  // 清理种子文件
  if (sid) {
    for (const n of [longName, shortName, zipName]) {
      await apiFetch('POST', '/api/fs/delete', { paths: [rel(n)] }, `cloudnine_sid=${sid}`);
    }
  }
} catch (e) {
  failed.push(['用例执行异常', e.message, currentShot]);
  console.log(`${RED}用例执行异常：${e.message}${RESET}`);
} finally {
  const total = passed.length + failed.length;
  console.log('');
  if (failed.length === 0) {
    console.log(`${GREEN}${BOLD}全部通过 ${passed.length}/${total}${RESET}`);
  } else {
    console.log(`${RED}${BOLD}失败 ${failed.length}/${total}${RESET}`);
    for (const [name, detail] of failed) console.log(`  ${RED}✗${RESET} ${name}${detail ? `  ${YELLOW}${detail}${RESET}` : ''}`);
  }
  if (steps.length) console.log(`${DIM}截图：${OUT_DIR}${RESET}`);
  console.log(`${DIM}console errors: ${consoleErrors.length}${RESET}`);
  if (KEEP) console.log(`${DIM}--keep：浏览器保持打开（pid=${process.pid}）${RESET}`);
  else await browser.close();
  process.exit(failed.length === 0 ? 0 : 1);
}