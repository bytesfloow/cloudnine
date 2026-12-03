/*!
 * CloudNine 插件 SDK v1
 * 用 <script src="/plugin-sdk/v1/cloudnine.js"></script> 引入，挂到 window.cloudnine。
 *
 * 协议（全部走 window.postMessage，插件永远不直接访问 parent/top 的其它属性）：
 *   iframe → host: {type:'cn:hello', v:1}（SDK 一执行就发，要首帧载荷）
 *   host → iframe: {type:'cn:boot', v:1, pluginId, theme, locale, file, storage}
 *                  file 带 text（≤2MB 整份）/ 只有标识（大文件或预读失败）
 *   iframe → host: {type:'cn:painted', v:1}（插件首轮渲染已上屏，宿主可以撤遮罩）
 *   host → iframe: {type:'cn:init', v:1, pluginId, theme:{--var:'值'}, locale, file}
 *                  file = {rel, name, ext}（文件关联打开）或 null（从图标 / 开始菜单启动）
 *   iframe → host: {type:'cn:ready', v:1}
 *   iframe → host: {type:'cn:call', id, method, params}
 *   host → iframe: {type:'cn:result', id, ok:true, value} | {id, ok:false, error:{code,message}}
 *   host → iframe: {type:'cn:event', name:'focus'|'blur'|'resize', payload}
 *
 * 约定：
 *   - 收到 cn:init / cn:boot 之前不发起任何调用；3 秒内没有的就以 NOT_READY 拒绝。
 *   - 每次调用 8 秒超时 → TIMEOUT；host 返回的错误原样变成带 code 的 Error。
 *   - 不使用 eval，不读 parent/top 的任何属性（只调 parent.postMessage）。
 */
(function (global) {
  'use strict';

  var CALL_TIMEOUT = 8000;
  var INIT_TIMEOUT = 3000;

  var booted = false;        // 收到 cn:init
  var initTimedOut = false;  // 3 秒内没收到 init
  var pluginId = null;
  var theme = {};
  var locale = null;
  var file = null;
  // 宿主首帧载荷（cn:boot）：插件脚本执行后几毫秒内到，插件第一次渲染就是目标文件。
  // 不再走 blob 注入（__CN_BOOT__ 删除）：窗口始终直出 /pa 入口，由宿主遮罩等这一帧。
  var boot = null;
  var bootApplied = false;
  var bootStorageUsed = false;
  var paintedSent = false;
  var seq = 0;
  var pending = Object.create(null);   // callId -> {ok, fail}
  var waiters = [];                    // 等 init 的回调
  var handlers = { focus: [], blur: [], resize: [] };
  var readyResolve;
  var readyPromise = new Promise(function (resolve) { readyResolve = resolve; });

  function post(msg) {
    try {
      global.parent.postMessage(msg, '*');
    } catch (e) { /* 没有宿主（直接打开页面）时静默失败，调用方会拿到 NOT_READY */ }
  }

  function makeError(code, message) {
    var e = new Error(message || code);
    e.code = code;
    return e;
  }

  function flushWaiters() {
    var list = waiters;
    waiters = [];
    for (var i = 0; i < list.length; i++) {
      try { list[i](); } catch (e) { /* 单个等待者出错不影响其它 */ }
    }
  }

  // 等 init：已就绪立刻放行；已超时立刻拒绝；否则排队
  function waitInit(cb) {
    if (booted) return cb(null);
    if (initTimedOut) return cb(makeError('NOT_READY', '插件宿主尚未初始化（3 秒内未收到 cn:init）'));
    waiters.push(function () { cb(booted ? null : makeError('NOT_READY', '插件宿主尚未初始化')); });
  }

  function applyTheme(next) {
    if (!next || typeof next !== 'object') return;
    theme = next;
    var root = document.documentElement;
    for (var k in next) {
      if (!Object.prototype.hasOwnProperty.call(next, k)) continue;
      var v = next[k];
      if (v === null || v === undefined) continue;
      try { root.style.setProperty(k, String(v)); } catch (e) { /* 非法属性名，跳过 */ }
    }
  }

  // host 传来的 file 可能是 null（图标启动）/ 缺字段（旧宿主）：一律归一成三字段对象或 null，
  // 这样插件里不用写 `host.file && host.file.rel` 这种防御代码。
  // 启动载荷里多了 text / size / truncated 等正文元数据，原样保留。
  function normalizeFile(f) {
    if (!f || typeof f !== 'object' || typeof f.rel !== 'string' || !f.rel) return null;
    var out = {
      rel: f.rel,
      name: typeof f.name === 'string' ? f.name : f.rel.split('/').pop(),
      ext: typeof f.ext === 'string' ? f.ext.toLowerCase() : ''
    };
    if (typeof f.text === 'string') out.text = f.text;
    if (typeof f.encoding === 'string') out.encoding = f.encoding;
    if (typeof f.truncated === 'boolean') out.truncated = f.truncated;
    if (typeof f.size === 'number') out.size = f.size;
    if (typeof f.mtimeMs === 'number') out.mtimeMs = f.mtimeMs;
    if (typeof f.readKB === 'number') out.readKB = f.readKB;
    if (f.lazy) out.lazy = true;
    return out;
  }

  function dirOf(p) {
    var s = String(p || '');
    var i = s.lastIndexOf('/');
    return i < 0 ? '' : s.slice(0, i);
  }

  // 启动载荷命中：只用于宿主预读过的那个文件，init 到达后一律走真实宿主调用
  function bootFileData(p) {
    if (!boot || booted || !file || typeof file.text !== 'string' || p !== file.rel) return null;
    return {
      text: file.text,
      encoding: file.encoding || 'utf-8',
      truncated: !!file.truncated,
      size: typeof file.size === 'number' ? file.size : 0,
      mtimeMs: typeof file.mtimeMs === 'number' ? file.mtimeMs : 0
    };
  }

  // 首轮渲染已上屏：宿主听到这个信号就撤遮罩。
  // 两次 rAF = 至少跨过一次绘制，插件的 ready().then(...) 渲染已经可见。
  function markPainted() {
    if (paintedSent) return;
    paintedSent = true;
    post({ type: 'cn:painted', v: 1 });
  }

  function schedulePainted() {
    if (paintedSent) return;
    var raf = global.requestAnimationFrame;
    if (typeof raf !== 'function') { setTimeout(markPainted, 32); return; }
    try {
      raf(function () { raf(markPainted); });
    } catch (e) { setTimeout(markPainted, 32); }
  }

  // 大文件（lazy）的首帧要等插件把正文渲染出来：那一步往往是几十毫秒的长任务，
  // 两次 rAF 会在渲染中途就撤遮罩（用户会看到插件自己的「加载中 / 欢迎页」）。
  // 用 requestIdleCallback（渲染长任务之后的空闲点）当信号，1500ms 兜底；
  // 插件自己调 cloudnine.painted() 会更准（md 插件在正文上屏时调）。
  function schedulePaintedAfterRender() {
    if (paintedSent) return;
    var ric = global.requestIdleCallback;
    if (typeof ric === 'function') {
      try { ric(function () { markPainted(); }, { timeout: 1500 }); return; } catch (e) { /* 落下面 */ }
    }
    setTimeout(function () { schedulePainted(); }, 120);
  }

  // 宿主应答 cn:hello 的首帧载荷：给 pluginId / theme / file（含正文），ready() 立即放行。
  // lazy（大文件）不带正文：正文读完（fs.readText 回来）后才算首帧，见下面的 readText。
  function applyBoot(d) {
    if (bootApplied || booted) return;  // init 已先到：已经渲染过，不再回改
    bootApplied = true;
    boot = d && typeof d === 'object' ? d : { v: 1 };
    if (typeof boot.pluginId === 'string') pluginId = boot.pluginId;
    if (typeof boot.locale === 'string') locale = boot.locale;
    file = normalizeFile(boot.file);
    try { document.documentElement.setAttribute('data-cn-host', '1'); } catch (e) { /* ignore */ }
    applyTheme(boot.theme);
    readyResolve({ pluginId: pluginId, theme: theme, locale: locale, file: file });
    post({ type: 'cn:ready', v: 1 });
    if (boot.lazy || (file && file.lazy)) return;  // 等正文回来再撤遮罩
    schedulePainted();
  }

  // 启动 guard（旧宿主注入 blob 页时用）：加载后撤掉；新宿主不再注入，调用无副作用
  function clearBootGuard() {
    try { document.documentElement.removeAttribute('data-cn-boot'); } catch (e) { /* ignore */ }
  }

  function emit(name, payload) {
    var list = handlers[name];
    if (!list || !list.length) return;
    for (var i = 0; i < list.length; i++) {
      try { list[i](payload); } catch (e) {
        if (global.console && console.error) console.error('[cloudnine] ' + name + ' 监听器抛错:', e);
      }
    }
  }

  global.addEventListener('message', function (ev) {
    // 只接受宿主窗口发来的消息：页面上其它 iframe / 第三方脚本不能伪造请求
    if (ev.source !== global.parent) return;
    var d = ev.data;
    if (!d || typeof d !== 'object' || typeof d.type !== 'string') return;

    if (d.type === 'cn:init') {
      if (d.v !== undefined && d.v !== 1) {
        if (global.console && console.warn) console.warn('[cloudnine] 不支持的协议版本:', d.v);
      }
      pluginId = d.pluginId || pluginId;
      if (d.locale) locale = d.locale;
      // 文件关联：init 只带 {rel,name,ext}；正文若来自启动载荷，合并时保留 text 等字段
      var incoming = normalizeFile(d.file);
      if (incoming) {
        if (file && file.rel === incoming.rel) {
          var merged = {};
          for (var fk in file) merged[fk] = file[fk];
          for (var ik in incoming) merged[ik] = incoming[ik];
          incoming = merged;
        }
        file = incoming;
      } else if (!boot) {
        file = null;
      }
      applyTheme(d.theme);
      booted = true;
      initTimedOut = false;
      readyResolve({ pluginId: pluginId, theme: theme, locale: locale, file: file });
      flushWaiters();
      post({ type: 'cn:ready', v: 1 });
      // 没有首帧载荷的旧宿主 / 非 lazy：init 就是首帧输入，否则遮罩只能等硬上限才撤。
      // lazy（大文件，正文还没到）绝不能在这里撤遮罩：那时插件露的还是「欢迎 / 加载中」，
      // 撤遮罩就等于把插件默认态闪给用户。等 fs.readText 回来（或插件显式 painted()）。
      if (!(boot && boot.lazy)) schedulePainted();
      return;
    }

    if (d.type === 'cn:boot') {
      applyBoot(d);
      return;
    }

    if (d.type === 'cn:result') {
      var p = pending[d.id];
      if (!p) return; // 超时后迟到的结果直接丢掉
      delete pending[d.id];
      if (d.ok) p.ok(d.value);
      else {
        var e = d.error || {};
        p.fail(makeError(e.code || 'ERROR', e.message || '调用失败'));
      }
      return;
    }

    if (d.type === 'cn:theme' && d.theme) { applyTheme(d.theme); return; }

    if (d.type === 'cn:event' && typeof d.name === 'string') { emit(d.name, d.payload); return; }
    if (d.type === 'cn:focus' || d.type === 'cn:blur' || d.type === 'cn:resize') {
      emit(d.type.slice(3), d.payload);
    }
  }, false);

  // 3 秒没等到 init：之后的调用直接 NOT_READY，不让插件页面一直转圈
  setTimeout(function () {
    if (booted) return;
    initTimedOut = true;
    var list = waiters;
    waiters = [];
    for (var i = 0; i < list.length; i++) {
      try { list[i](); } catch (e) { /* ignore */ }
    }
  }, INIT_TIMEOUT);

  function call(method, params) {
    return new Promise(function (resolve, reject) {
      if (typeof method !== 'string' || !method) {
        return reject(makeError('INVALID_ARGUMENT', 'call(method, params) 的 method 必须是非空字符串'));
      }
      var id = pluginId ? pluginId + '-' : '';
      id += (++seq).toString(36) + '-' + Math.random().toString(36).slice(2, 8);
      var settled = false;
      var timer = setTimeout(function () {
        finish(makeError('TIMEOUT', '调用超时（8 秒）：' + method));
      }, CALL_TIMEOUT);

      function finish(e, value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        delete pending[id];
        if (e) reject(e); else resolve(value);
      }

      pending[id] = {
        ok: function (value) { finish(null, value); },
        fail: function (e) { finish(e); }
      };

      waitInit(function (e) {
        if (e) return finish(e);
        post({ type: 'cn:call', id: id, method: method, params: params === undefined ? null : params });
      });
    });
  }

  // storage.get 解包一层 {data}：宿主直接转发 /api/plugins/:id/storage 的响应，
  // 插件作者拿到的是自己存进去的那个值，不用关心服务端包了一层
  function storageGet() {
    // 首帧已经由宿主预读过 storage：插件启动时同步拿到快照，不会先露空列表 / 默认欢迎页
    if (boot && !booted && !bootStorageUsed) {
      bootStorageUsed = true;
      var seed = boot.storage;
      if (seed === null || seed === undefined) {
        // 宿主预读 storage 超时/失败：直接按「还没有偏好」放行。
        // 不能在这里等宿主回包 —— 插件（如 md）会 await 它才渲染正文，
        // 一个卡住的 storage 请求就会变成整个窗口的空白。init 之后的调用照常走宿主。
        return Promise.resolve(null);
      }
      if (seed && typeof seed === 'object' && Object.prototype.hasOwnProperty.call(seed, 'data')) return Promise.resolve(seed.data);
      return Promise.resolve(seed);
    }
    return call('storage.get').then(function (v) {
      if (v && typeof v === 'object' && Object.prototype.hasOwnProperty.call(v, 'data')) return v.data;
      return v;
    });
  }

  function on(name, fn) {
    if (!handlers[name]) throw makeError('INVALID_ARGUMENT', '不支持的事件：' + name + '（只支持 focus / blur / resize）');
    if (typeof fn !== 'function') throw makeError('INVALID_ARGUMENT', 'on(name, fn) 的 fn 必须是函数');
    handlers[name].push(fn);
    return function off() {
      var i = handlers[name].indexOf(fn);
      if (i >= 0) handlers[name].splice(i, 1);
    };
  }

  function notify(title, body) {
    var params = typeof title === 'string' ? { title: title, body: body } : (title || {});
    return call('notify', params);
  }

  global.cloudnine = {
    // 可选：插件在「首帧内容已上屏」时自己调一次，宿主会立刻撤遮罩（比自动信号更准）。
    // 不调也不影响：自动信号（ready 后 2 帧 / lazy 读完后空闲点）会兜底。
    painted: function () { markPainted(); },
    v: 1,
    get pluginId() { return pluginId; },
    get theme() { return theme; },
    get locale() { return locale; },
    // 文件关联打开时的 {rel, name, ext}；从图标启动时为 null
    get file() { return file; },
    ready: function () { return readyPromise; },
    call: call,
    on: on,
    notify: notify,
    storage: {
      get: storageGet,
      set: function (data) { return call('storage.set', { data: data }); }
    },
    fs: {
      list: function (p) {
        // 插件 statSize() 只关心目标文件所在目录里那一条；先答启动载荷里的真实 size
        if (boot && !booted && file && typeof file.text === 'string' && String(p || '') === dirOf(file.rel)) {
          return Promise.resolve({
            entries: [{
              name: file.name,
              dir: false,
              size: typeof file.size === 'number' ? file.size : 0,
              mtime: typeof file.mtimeMs === 'number' ? file.mtimeMs : 0
            }]
          });
        }
        return call('fs.list', { path: p });
      },
      // opts.maxKB：可显式请求读取上限（宿主透传给 /api/fs/read）；不传 = 默认 512KB。
      // 服务端硬上限 8MB，超过的按 8MB 读，返回值里的 truncated 告诉你是否被截断。
      readText: function (p, opts) {
        var seed = bootFileData(p);
        if (seed) return Promise.resolve(seed);
        var params = { path: p };
        if (opts && typeof opts === 'object' && opts.maxKB != null) params.maxKB = Number(opts.maxKB);
        var req = call('fs.readText', params);
        // lazy 大文件：正文第一次回来后再上行「首帧已渲染」（宿主撤遮罩）
        if (boot && boot.lazy && file && p === file.rel) {
          req = req.then(function (v) {
            schedulePaintedAfterRender();
            setTimeout(clearBootGuard, 0);
            return v;
          }, function (e) {
            schedulePaintedAfterRender();
            setTimeout(clearBootGuard, 0);
            throw e;
          });
        }
        return req;
      },
      // 读图片（本地图片预览）：沙箱是 opaque origin，相对路径会被解析成
      // /pa/<token>/<id>/<rel> 而 404，插件也拿不到二进制 —— 所以由宿主代读，
      // 返回 data URL 直接塞给 <img src>。
      //
      //   opts.maxBytes：请求的体积上限，默认 4MB；宿主硬上限 8MB（超过按 8MB 算）。
      //
      // 返回 {dataUrl, mime, bytes}；失败 reject，code 有：
      //   UNSUPPORTED_TYPE（不是图片：只支持 png/jpeg/gif/webp/svg/bmp/avif）
      //   PAYLOAD_TOO_LARGE（超过上限，message 带真实体积）
      //   FS_NOT_FOUND / PERMISSION_DENIED（没声明 fs.read）
      // 相对路径的基准是 FILE_ROOT：传「当前 md 所在目录 + 文件名」的 rel，
      // 不能带 ..（宿主拒绝），根相对写法请自己归一成不带开头的 / 的形式。
      readBinary: function (p, opts) {
        var params = { path: p };
        if (opts && typeof opts === 'object' && opts.maxBytes != null) params.maxBytes = Number(opts.maxBytes);
        return call('fs.readBinary', params);
      },
      writeText: function (p, text) { return call('fs.writeText', { path: p, text: text }); }
    },
    clipboard: {
      writeText: function (text) { return call('clipboard.writeText', { text: String(text) }); }
    },
    ui: {
      setTitle: function (title) { return call('ui.setTitle', { title: String(title) }); },
      // 脏状态：true 时窗口标题前加 *，用户点 X / 刷新页面都会被拦一遭
      markDirty: function (dirty) { return call('ui.markDirty', { dirty: !!dirty }); },
      // 在用户浏览器里打开外链：插件沙箱没有 allow-popups，只能请宿主代劳。
      // 宿主只放行 http / https / mailto，其余协议回 INVALID_ARGUMENT（javascript:/data:/file: 全拒）。
      // 返回 {ok, opened, copied, url}：opened=false 时宿主已尝试把链接复制到剪贴板。
      openExternal: function (url) { return call('ui.openExternal', { url: String(url) }); },
      close: function () { return call('ui.close'); }
    }
  };

  // SDK 一执行就要首帧载荷：这时插件的代码还没跑，ready() 会在微任务里拿到结果。
  // 宿主用 useLayoutEffect 挂监听器，消息不会掉在「监听器未就绪」的空档里。
  post({ type: 'cn:hello', v: 1 });
})(typeof window !== 'undefined' ? window : this);
