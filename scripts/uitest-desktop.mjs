#!/usr/bin/env node
/**
 * CloudNine · 桌面层 UI 自测（阶段 C：rail / 任务栏 / 壁纸）
 * @needs-fixture
 *
 * 覆盖范围（全部是本轮改版新增/必须不回归的桌面契约）：
 *   rail     宽 220 / padding 16-10-8-14 / 分组标题（位置·文件夹·文件）/ 每组 2 列卡片 /
 *            40×40 图标容器 / 名称 12px 单行省略 / 选中态蓝底胶囊 / 回收站徽标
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

  // 造两个种子文件：一个超长名（省略号），一个短名（对照）
  const homeRes = await apiFetch('GET', '/api/fs/home', undefined, `cloudnine_sid=${sid}`);
  const homeRel = homeRes.json?.homeRel || '';
  const rel = (n) => (homeRel ? `${homeRel}/${n}` : n);
  await apiFetch('POST', '/api/fs/write', { path: rel(longName), content: 'long name\n' }, `cloudnine_sid=${sid}`);
  await apiFetch('POST', '/api/fs/write', { path: rel(shortName), content: 'short name\n' }, `cloudnine_sid=${sid}`);

  await page.reload({ waitUntil: 'networkidle2', timeout: 45000 });
  await page.waitForSelector('.rail', { timeout: 20000 });
  await sleep(1500);
  await shot('桌面全景-亮色');

  // ======================= 1. rail 几何与分组 =======================
  section('rail：宽 220 / 分组标题 / 2 列网格');
  const rail = await page.evaluate(() => {
    const el = document.querySelector('.rail');
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const tb = document.querySelector('.taskbar').getBoundingClientRect();
    return {
      w: Math.round(r.width), top: Math.round(r.top), bottom: Math.round(r.bottom),
      taskTop: Math.round(tb.top),
      padding: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].join(' '),
    };
  });
  check('rail 宽 220', rail.w === 220, `实测 ${rail.w}`);
  check('rail 从桌面顶端开始、到任务栏上沿结束', rail.top === 0 && rail.bottom <= rail.taskTop,
    `top=${rail.top} bottom=${rail.bottom} taskTop=${rail.taskTop}`);
  check('rail 内边距 16 / 10 / 8 / 14', rail.padding === '16px 10px 8px 14px', rail.padding);

  const heads = await page.$$eval('.rail-h', (els) => els.map((e) => e.textContent.trim()));
  check('分组标题「位置 / 文件夹 / 文件」齐备', ['位置', '文件夹', '文件'].every((h) => heads.includes(h)), heads.join(' / '));
  const emptyGroups = await page.evaluate(() => [...document.querySelectorAll('.rail-group')]
    .filter((g) => g.querySelectorAll('.desk-item').length === 0).length);
  check('没有空分组（分组无条目时整组不渲染）', emptyGroups === 0, `空分组数 ${emptyGroups}`);

  const railApps = await page.evaluate(() => [...document.querySelectorAll('.desktop-launcher')]
    .map((el) => el.getAttribute('title')));
  check('「应用」分组有内置应用快捷方式（文件 / 终端 / 记事本 / 传输）',
    heads.includes('应用') && railApps.length === 4
    && ['文件资源管理器', '终端', '记事本', '传输'].every((n) => railApps.includes(n)),
    railApps.join(' / '));
  check('应用卡片与文件卡片同一套卡片样式', await page.evaluate(() => {
    const a = document.querySelector('.desktop-launcher');
    const f = document.querySelector('.desk-item[data-entry]');
    if (!a || !f) return false;
    const ca = getComputedStyle(a); const cf = getComputedStyle(f);
    return ca.padding === cf.padding && ca.borderRadius === cf.borderRadius
      && Math.round(a.getBoundingClientRect().width) === Math.round(f.getBoundingClientRect().width)
      && Math.round(a.querySelector('.desk-ico').getBoundingClientRect().width) === 40;
  }));

  const grids = await page.evaluate(() => [...document.querySelectorAll('.rail-group')].map((g) => {
    const grid = g.querySelector('.rail-grid');
    const cs = getComputedStyle(grid);
    const item = g.querySelector('.desk-item');
    return {
      head: g.querySelector('.rail-h')?.textContent.trim(),
      tracks: cs.gridTemplateColumns.split(' ').filter(Boolean).length,
      gap: cs.gap,
      itemW: item ? Math.round(item.getBoundingClientRect().width) : 0,
    };
  }));
  check('每组卡片都是 2 列网格', grids.length > 0 && grids.every((g) => g.tracks === 2),
    grids.map((g) => `${g.head}:${g.tracks}列`).join(' '));
  check('卡片宽 = 96（(220-14-10-4)/2）、列间距 4', grids.every((g) => g.itemW === 96 && g.gap === '4px'), JSON.stringify(grids));

  const cardStyle = await page.evaluate(() => {
    const card = document.querySelector('.desk-item');
    const cs = getComputedStyle(card);
    const ico = card.querySelector('.desk-ico').getBoundingClientRect();
    const scs = getComputedStyle(card.querySelector('.desk-ico'));
    return {
      padding: [cs.paddingTop, cs.paddingRight, cs.paddingBottom, cs.paddingLeft].join(' '),
      radius: cs.borderRadius, borderColor: cs.borderTopColor, borderW: cs.borderTopWidth,
      flexDir: cs.flexDirection, icoW: Math.round(ico.width), icoH: Math.round(ico.height),
      icoDisplay: scs.display,
    };
  });
  check('卡片：padding 6/4/4/4、圆角 10、透明边框、纵向排列',
    cardStyle.padding === '6px 4px 4px 4px' && cardStyle.radius === '10px'
    && cardStyle.borderW === '1px' && /rgba\(0, 0, 0, 0\)|transparent/.test(cardStyle.borderColor)
    && cardStyle.flexDir === 'column',
    JSON.stringify(cardStyle));
  check('图标容器 40×40、内容居中', cardStyle.icoW === 40 && cardStyle.icoH === 40 && cardStyle.icoDisplay === 'grid',
    `${cardStyle.icoW}×${cardStyle.icoH} ${cardStyle.icoDisplay}`);

  // ======================= 2. 名称单行省略 =======================
  section('名称单行省略（不得折行撑高）');
  const ellipsis = await page.evaluate((long) => {
    const cards = [...document.querySelectorAll('.desk-item[data-entry]')];
    const one = (n) => cards.find((c) => c.dataset.entry === n);
    const longCard = one(long);
    const shortCard = cards.find((c) => c !== longCard);
    if (!longCard || !shortCard) return null;
    const nm = longCard.querySelector('.nm');
    const ncs = getComputedStyle(nm);
    return {
      longH: Math.round(longCard.getBoundingClientRect().height),
      shortH: Math.round(shortCard.getBoundingClientRect().height),
      nmH: Math.round(nm.getBoundingClientRect().height),
      scrollW: nm.scrollWidth, clientW: nm.clientWidth,
      ws: ncs.whiteSpace, overflow: ncs.overflowX, textOverflow: ncs.textOverflow,
      fontSize: ncs.fontSize, lineHeight: ncs.lineHeight,
      label: nm.textContent, cardsTotal: cards.length,
    };
  }, longName);
  check('超长名卡片与普通卡片等高（没有折行变高）', !!ellipsis && ellipsis.longH === ellipsis.shortH,
    ellipsis ? `长 ${ellipsis.longH} / 短 ${ellipsis.shortH}` : '未找到卡片');
  check('名称单行 + 省略号（nowrap / hidden / ellipsis，scrollWidth > clientWidth）',
    !!ellipsis && ellipsis.ws === 'nowrap' && ellipsis.overflow === 'hidden'
    && ellipsis.textOverflow === 'ellipsis' && ellipsis.scrollW > ellipsis.clientW,
    ellipsis ? `${ellipsis.ws}/${ellipsis.overflow}/${ellipsis.textOverflow} ${ellipsis.scrollW}>${ellipsis.clientW}` : '');
  check('名称字号 12px / 行高 16px', !!ellipsis && ellipsis.fontSize === '12px' && ellipsis.lineHeight === '16px',
    ellipsis ? `${ellipsis.fontSize}/${ellipsis.lineHeight}` : '');
  await shot('rail-长名字省略');

  // ======================= 3. 选中态 =======================
  section('选中态：卡片底 + 名称蓝底胶囊');
  await page.evaluate((n) => {
    const el = [...document.querySelectorAll('.desk-item[data-entry]')].find((x) => x.dataset.entry === n);
    el?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  }, shortName);
  await sleep(350);
  const selStyle = await page.evaluate(() => {
    const card = document.querySelector('.desk-item.selected');
    if (!card) return null;
    const cs = getComputedStyle(card);
    const nm = getComputedStyle(card.querySelector('.nm'));
    return {
      bg: cs.backgroundColor, nmBg: nm.backgroundColor, nmRadius: nm.borderRadius,
      nmWeight: nm.fontWeight, nmPadding: nm.padding,
    };
  });
  check('选中卡片有底色、名称是 rgba(47,107,255,.4) 胶囊 + 字重 500',
    !!selStyle && selStyle.bg !== 'rgba(0, 0, 0, 0)'
    && selStyle.nmBg === 'rgba(47, 107, 255, 0.4)' && selStyle.nmRadius === '6px' && selStyle.nmWeight === '500',
    selStyle ? JSON.stringify(selStyle) : '没有 .desk-item.selected');
  await shot('rail-选中态');

  // ======================= 4. 回收站徽标 =======================
  section('回收站徽标（右上角 / accent 底 / 10px 600 / 2px 描边）');
  await page.evaluate((n) => {
    const el = [...document.querySelectorAll('.desk-item[data-entry]')].find((x) => x.dataset.entry === n);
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
    const b = document.querySelector('.desk-item .badge, .desktop-badge');
    if (!b) return null;
    const cs = getComputedStyle(b);
    const host = b.closest('.desk-item');
    const ico = host.querySelector('.desk-ico').getBoundingClientRect();
    const br = b.getBoundingClientRect();
    return {
      text: b.textContent.trim(), h: Math.round(br.height), minW: cs.minWidth,
      fs: cs.fontSize, fw: cs.fontWeight, bg: cs.backgroundColor, radius: cs.borderRadius,
      ring: cs.boxShadow,
      onTrash: host.innerText.includes('回收站'),
      // 原型把徽标挂在 40×40 图标容器的右上角（top:-4 / right:-6）
      atIconTopRight: br.top <= ico.top + 1 && br.right >= ico.right - 1,
    };
  });
  check('删除后回收站出现徽标（数量 1）', !!badge && badge.text === '1', badge ? `badge=${badge.text}` : '未找到徽标');
  check('徽标样式：16 高 / 10px 600 / accent 底 / 圆角 8 / 2px 同壁纸色描边',
    !!badge && badge.h === 16 && badge.fs === '10px' && badge.fw === '600'
    && badge.bg === 'rgb(47, 107, 255)' && badge.radius === '8px' && /rgb\(11, 26, 51\)/.test(badge.ring),
    badge ? JSON.stringify(badge) : '');
  check('徽标挂在回收站卡片的图标右上角', !!badge && badge.onTrash && badge.atIconTopRight, badge ? JSON.stringify(badge) : '');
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
  check('任务栏不再有开始按钮 / 固定应用 / 显示桌面细条', !tb.startBtn && tb.pinned === 0 && !tb.showdesk,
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
  check('任务栏居左出现一个窗口按钮（图标 20 + 名称）',
    !!winBtn && winBtn.count === 1 && winBtn.x === 16 && winBtn.icoW === 20 && winBtn.icoH === 20 && winBtn.label === '主目录',
    winBtn ? JSON.stringify(winBtn) : '没有 .tb-win');
  check('窗口按钮 32 高 / 圆角 8 / 当前窗口强调色底',
    !!winBtn && winBtn.h === 32 && winBtn.radius === '8px' && /rgba\(47, 107, 255/.test(winBtn.bg),
    winBtn ? `${winBtn.h} ${winBtn.radius} ${winBtn.bg}` : '');
  await shot('任务栏-窗口按钮');

  // 关掉窗口，回到桌面做框选
  await page.evaluate(() => document.querySelector('.window .tc-close')?.click());
  await sleep(800);
  check('关窗后任务栏窗口按钮消失', (await page.$$('.tb-win')).length === 0);

  // 框选：从桌面空白（右侧）拖到 rail 左上角，框选框出现并选中全部文件卡片；松开后消失
  await page.mouse.move(900, 780);
  await page.mouse.down();
  await page.mouse.move(30, 40, { steps: 14 });
  await sleep(200);
  const marqueeState = await page.evaluate(() => ({
    box: !!document.querySelector('.marquee'),
    selected: document.querySelectorAll('.desk-item[data-entry].selected').length,
    total: document.querySelectorAll('.desk-item[data-entry]').length,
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
  await page.keyboard.press('Escape');
  await sleep(300);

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
  const realErrors = consoleErrors.filter((t) => !/401|Unauthorized|favicon|404 \(Not Found\)|DevTools/i.test(t));
  check('无 JS 运行时错误', realErrors.length === 0, realErrors.slice(0, 3).join(' | '));

  // 清理种子文件
  if (sid) {
    for (const n of [longName, shortName]) {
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