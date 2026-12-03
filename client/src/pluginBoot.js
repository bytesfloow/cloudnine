/* ============================================================================
   插件首帧载荷 · 主题变量采集（宿主侧）
   ----------------------------------------------------------------------------
   历史（67654ec 的 blob 方案，已废弃）：宿主把「这次要打开什么」预读出来，
   连主题一起注入插件 HTML 的 <head>（window.__CN_BOOT__），再把整页放进 blob: URL
   加载，用注入的 guard 盖住插件的默认态。

   为什么不再用 blob（事故复盘）：
     1) blob 页要先 fetch 一遍入口 HTML 才能生成 —— 窗口在第一帧之前要等
        stat / read / storage / 入口 HTML 四件事，任何一件卡住窗口就一直是
        「只有标题、正文空白」，而且没有任何超时兜底（ready 计时器挂在载荷之后）。
     2) 载荷一律塞在页面里，插件没机会说「我还没画完」；guard 只能靠插件脚本
        自己撤（或 3s / 15s 的常量定时器），宿主完全失去控制权。
     3) blob: URL 在沙箱 iframe（opaque origin）里多一层「谁能加载它」的归属问题，
        控制台真出现「Not allowed to load local resource: blob:…」时很难自证清白。

   现在的做法（见 windows/PluginWindow.jsx）：
     - 窗口第一帧就挂 <iframe src={entryUrl}>，永远是正常的 /pa 入口（没有 blob）。
     - 载荷改走 postMessage：SDK 一执行就发 cn:hello，宿主答 cn:boot（正文 + storage）。
     - 宿主在 iframe 上盖一层与窗口同色的遮罩，收到 cn:painted（插件首帧已上屏）才撤；
       遮罩有 4s 硬上限，插件再慢也不会留下空白窗。

   本文件只负责「把当前主题算成一张 CSS 变量表」，供 cn:boot / cn:init / cn:theme 使用。
   ========================================================================== */

let themeVarNames = null;

// 主题注入兜底名单：正常走「扫描样式表里的 --* 变量」，扫描拿不到时退回这一组
const THEME_FALLBACK_VARS = [
  '--bg', '--text', '--text-2', '--win-bg', '--win-border', '--panel-bg', '--sidebar-bg',
  '--hover', '--active', '--line', '--menu-bg', '--input-bg', '--accent', '--accent-text',
  '--accent-hover', '--accent-active', '--accent-soft', '--accent-soft-solid', '--on-accent',
  '--danger', '--danger-soft', '--ok', '--warn', '--radius-win', '--radius-menu', '--radius-ctl',
  '--font', '--mono',
];

// 从样式表里收集所有自定义属性名（--foo），只收集一次；换主题时值是重新计算的
function collectThemeVarNames() {
  const names = new Set();
  const walk = (rules) => {
    for (const rule of rules || []) {
      if (rule.style && typeof rule.style.length === 'number') {
        for (let i = 0; i < rule.style.length; i++) {
          const n = rule.style[i];
          if (typeof n === 'string' && n.startsWith('--')) names.add(n);
        }
      }
      if (rule.cssRules) walk(rule.cssRules);
    }
  };
  for (const sheet of document.styleSheets) {
    try { walk(sheet.cssRules); } catch { /* 跨源样式表读不到规则：跳过 */ }
  }
  return names.size ? [...names] : THEME_FALLBACK_VARS.slice();
}

/**
 * 主题色值表：逐个从 :root 的**实际计算值**取值。
 * 插件拿到的是当前亮 / 暗主题下的真实色（含 rgba、字体栈、圆角），
 * 不是宿主 CSS 源码里的静态声明。
 */
export function readThemeVars() {
  if (!themeVarNames) themeVarNames = collectThemeVarNames();
  const cs = getComputedStyle(document.documentElement);
  const out = {};
  for (const name of themeVarNames) {
    const v = cs.getPropertyValue(name);
    if (v && v.trim()) out[name] = v.trim();
  }
  return out;
}
