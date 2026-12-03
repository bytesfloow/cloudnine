/*!
 * CloudNine 插件 SDK v1
 * 用 <script src="/plugin-sdk/v1/cloudnine.js"></script> 引入，挂到 window.cloudnine。
 *
 * 协议（全部走 window.postMessage，插件永远不直接访问 parent/top 的其它属性）：
 *   host → iframe: {type:'cn:init', v:1, pluginId, theme:{--var:'值'}, locale, file}
 *                  file = {rel, name, ext}（文件关联打开）或 null（从图标 / 开始菜单启动）
 *   iframe → host: {type:'cn:ready', v:1}
 *   iframe → host: {type:'cn:call', id, method, params}
 *   host → iframe: {type:'cn:result', id, ok:true, value} | {id, ok:false, error:{code,message}}
 *   host → iframe: {type:'cn:event', name:'focus'|'blur'|'resize', payload}
 *
 * 约定：
 *   - 收到 cn:init 之前不发起任何调用；3 秒内没收到 init 的调用以 NOT_READY 拒绝。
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
  // 宿主注入的首帧启动载荷（见 client/src/pluginBoot.js）：插件脚本执行前就能同步拿到
  // 文件正文 / storage 快照 / 主题，第一次渲染就是目标文件，而不是插件的「新建」欢迎页
  var boot = null;
  var bootStorageUsed = false;
  try {
    boot = global.__CN_BOOT__ && typeof global.__CN_BOOT__ === 'object' ? global.__CN_BOOT__ : null;
  } catch (e) { boot = null; }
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

  if (boot) {
    pluginId = typeof boot.pluginId === 'string' ? boot.pluginId : null;
    theme = boot.theme && typeof boot.theme === 'object' ? boot.theme : {};
    locale = typeof boot.locale === 'string' ? boot.locale : null;
    file = normalizeFile(boot.file);
    // 主题已在注入头脚本里落到 documentElement；这里只更新 SDK 的 getter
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

  // 启动 guard：eager 首帧在微任务后撤；lazy 等第一次读取返回后再撤（见 fs.readText）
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
    if (boot && !booted && !bootStorageUsed && boot.storage != null) {
      bootStorageUsed = true;
      var seed = boot.storage;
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
        // lazy 大文件：正文第一次回来后再撤 guard（0ms 定时器在插件 .then 渲染之后、绘制之前）
        if (boot && boot.lazy && file && p === file.rel) {
          req = req.then(function (v) {
            setTimeout(clearBootGuard, 0);
            return v;
          }, function (e) {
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

  if (boot) {
    // 启动载荷已经给出 pluginId / theme / file：ready() 不必等宿主的 cn:init。
    // 插件在本 SDK 之后同步执行，它的 ready().then(...) 会在微任务里跑完首轮渲染；
    // 下面的 0ms 定时器在微任务之后才移除 guard —— 首帧只可能是目标文件或窗口底色。
    readyResolve({ pluginId: pluginId, theme: theme, locale: locale, file: file });
    // 启动载荷页面已经证明 SDK 在线：先回 cn:ready，宿主不必干等插件把 8MB 文本渲染完。
    // （插件自己的 ready().then 仍在同一轮微任务里跑，不影响首帧预览。）
    post({ type: 'cn:ready', v: 1 });
    if (!boot.lazy) setTimeout(clearBootGuard, 0);
  }
})(typeof window !== 'undefined' ? window : this);
