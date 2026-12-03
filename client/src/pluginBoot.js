/* ============================================================================
   插件窗口的「首帧启动载荷」（open-with 通道）
   ----------------------------------------------------------------------------
   问题：插件是独立 HTML，页面先按自己的默认态渲染（Markdown 的「新建」欢迎页、
   JSON 的欢迎页、待办的空气列表），宿主随后才 postMessage cn:init，插件再去
   fs.readText / storage.get —— 这一来一回就是用户看到的「先新建、后预览」。

   做法：宿主在创建窗口时就把「这次要打开什么」预读出来，连同主题一起注入插件
   HTML 的 <head>（window.__CN_BOOT__），再把插件页面放到 blob: URL 里加载。
   SDK 在插件脚本执行前就能同步拿到文件正文与存储快照，插件的第一次渲染就是
   目标文件 / 真实列表；injected guard 保证在插件完成首轮渲染前只露窗口底色，
   不会露出插件的默认空态。

   边界：
     - 只注入数据，不改变沙箱属性（仍由 PluginWindow 的 sandbox 决定）。
     - blob: 页面保持 opaque origin；SDK 与宿主的 postMessage 协议不变。
     - <base> 指回 /pa 签名入口，插件自己的相对资源照常加载。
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

const escapeHtmlAttr = (s) => String(s)
  .replace(/&/g, '&amp;')
  .replace(/"/g, '&quot;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;');

// JSON 放进 <script>：把 < 转义掉，文件正文里出现 </script> 也不会提前闭合标签。
const escapeJsonForScript = (value) => JSON.stringify(value)
  .replace(/</g, '\\u003c')
  .replace(/\u2028/g, '\\u2028')
  .replace(/\u2029/g, '\\u2029');

/**
 * 把启动载荷注入插件 HTML 的 <head> 最前面：
 *   <base>          相对资源仍按 /pa 入口解析（blob: 页面没有自己的路径）
 *   __CN_BOOT__     文件正文 / storage 快照 / 主题，SDK 同步读取
 *   guard style     SDK 完成首轮渲染前只显示窗口底色，不显示插件默认态
 */
export function injectBootPayload(html, entryUrl, boot) {
  const base = `<base href="${escapeHtmlAttr(new URL(entryUrl, location.href).href)}">`;
  const data = `<script id="cn-boot-data" type="application/json">${escapeJsonForScript(boot)}</script>`;
  const bootScript = `<script>(function(){var b;try{b=JSON.parse(document.getElementById('cn-boot-data').textContent)}catch(e){return}`
    + `window.__CN_BOOT__=b;`
    + `var r=document.documentElement;r.setAttribute('data-cn-boot','1');r.setAttribute('data-cn-host','1');`
    + `var t=(b&&b.theme)||{};for(var k in t){if(Object.prototype.hasOwnProperty.call(t,k)){try{r.style.setProperty(k,String(t[k]))}catch(e){}}}`
    // SDK 正常会在首轮渲染后移除 guard；lazy（大文件）要等插件读完正文，兜底放宽到 15 秒
    + `setTimeout(function(){try{r.removeAttribute('data-cn-boot')}catch(e){}},b&&b.lazy?15000:3000);`
    + `})();</script>`;
  const guard = `<style id="cn-boot-guard">`
    + `html[data-cn-boot],html[data-cn-boot] body{background:var(--win-bg,var(--bg,#f3f3f3))!important}`
    + `html[data-cn-boot] body>*{visibility:hidden!important}`
    + `</style>`;
  const inject = base + data + bootScript + guard;

  const head = html.search(/<head[^>]*>/i);
  if (head >= 0) {
    const end = html.indexOf('>', head);
    if (end >= 0) return html.slice(0, end + 1) + inject + html.slice(end + 1);
  }
  const htmlTag = html.search(/<html[^>]*>/i);
  if (htmlTag >= 0) {
    const end = html.indexOf('>', htmlTag);
    if (end >= 0) return `${html.slice(0, end + 1)}<head>${inject}</head>${html.slice(end + 1)}`;
  }
  return `<!doctype html><html><head>${inject}</head><body>${html}</body></html>`;
}

/** 生成可直接交给 iframe.src 的 blob: URL；调用方负责 revoke。 */
export function createBootPageUrl(html, entryUrl, boot) {
  const page = injectBootPayload(html, entryUrl, boot);
  return URL.createObjectURL(new Blob([page], { type: 'text/html;charset=utf-8' }));
}
