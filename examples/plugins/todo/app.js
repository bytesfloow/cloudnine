/* ==========================================================================
   待办事项 · Cobalt Ledger 交互逻辑
   CloudNine 插件：数据通过 cn.storage 持久化，图片以 images[] + data-img 引用
   ========================================================================== */
(function () {
  'use strict';

  var cn = window.cloudnine;

  var STORAGE_LIMIT = 1024 * 1024;
  var MAX_ITEMS = 500;
  var MAX_TEXT = 200;
  var MAX_INPUT = 120;
  var MAX_DETAIL_TITLE = 80;
  var MAX_DESC = 5000;
  var MAX_IMAGES = 8;
  var MAX_IMG_BYTES = 180 * 1024;
  var MAX_IMG_EDGE = 1440;
  var MAX_ACCEPT_BYTES = 25 * 1024 * 1024;
  var RING_C = 113.1;

  /* ------------------------------------------------------------------------
     基础工具
     ------------------------------------------------------------------------ */
  function $(id) { return document.getElementById(id); }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function nextId(prefix) {
    return (prefix || 't') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  function truncate(s, n) {
    var a = Array.from(String(s == null ? '' : s));
    return a.length > n ? a.slice(0, n).join('') + '…' : a.join('');
  }

  function formatDate(ts) {
    var d = new Date(ts);
    if (isNaN(d.getTime())) return '—';
    return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function hhmm(d) { return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }

  function fmtKB(bytes) {
    var kb = bytes / 1024;
    if (kb < 10) {
      var r = Math.round(kb * 10) / 10;
      return (r % 1 === 0 ? r.toFixed(0) : r.toFixed(1)) + ' KB';
    }
    return Math.round(kb) + ' KB';
  }

  function fmtSize(bytes) {
    if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + ' MB';
    return fmtKB(bytes);
  }

  function countDone() {
    var n = 0;
    for (var i = 0; i < state.items.length; i++) if (state.items[i].done) n += 1;
    return n;
  }

  function matchesFilter(item) {
    if (state.filter === 'open') return !item.done;
    if (state.filter === 'done') return item.done;
    return true;
  }

  function normalizeFilter(f) {
    if (f === 'active' || f === 'open') return 'open';
    if (f === 'done') return 'done';
    return 'all';
  }

  function descHasContent(html) {
    if (!html) return false;
    if (/<img\b/i.test(html)) return true;
    return richPlainText(html).trim().length > 0;
  }

  /* ------------------------------------------------------------------------
     DOM 引用
     ------------------------------------------------------------------------ */
  var el = {
    app: $('app'),
    workspace: $('workspace'),
    todayLabel: $('todayLabel'),
    ringValue: $('ringValue'),
    ringPct: $('ringPct'),
    progressFrac: $('progressFrac'),
    form: $('new-form'),
    input: $('new-input'),
    addBtn: $('add-btn'),
    filterTabs: $('filterTabs'),
    segThumb: $('segThumb'),
    filters: Array.prototype.slice.call(document.querySelectorAll('[data-filter]')),
    clearDone: $('clear-done'),
    storageWrap: $('storageWrap'),
    storageBtn: $('storage-btn'),
    storagePop: $('storage-pop'),
    budgetNum: $('d-budget-num'),
    budgetFill: $('d-budget-fill'),
    budgetNote: $('d-budget-note'),
    storageBar: $('storage-bar'),
    listScroll: $('listScroll'),
    list: $('list'),
    empty: $('empty'),
    emptyTitle: $('empty-title'),
    emptyHint: $('empty-hint'),
    remaining: $('remaining'),
    footerMeter: $('footer-meter'),
    status: $('status'),
    detailBackdrop: $('detail-backdrop'),
    detail: $('detail'),
    detailEmpty: $('detail-empty'),
    detailBody: $('detail-body'),
    emptyNewBtn: $('empty-new-btn'),
    dClose: $('d-close'),
    statusPill: $('status-pill'),
    dCreated: $('d-created'),
    dTitle: $('d-title'),
    detailToggleDone: $('detail-toggle-done'),
    detailToggleLabel: $('detail-toggle-label'),
    dDelete: $('d-delete'),
    dRichLabel: $('d-rich-label'),
    dDescCount: $('d-desc-count'),
    editorCard: $('editor-card'),
    rtToolbar: $('rt-toolbar'),
    rtBtns: Array.prototype.slice.call(document.querySelectorAll('[data-rt]')),
    linkPop: $('link-pop'),
    linkUrl: $('link-url'),
    linkApply: $('link-apply'),
    linkCancel: $('link-cancel'),
    dRich: $('d-rich'),
    lightbox: $('lightbox'),
    lbImg: $('lb-img'),
    lbName: $('lb-name'),
    lbSize: $('lb-size'),
    lbClose: $('lb-close'),
    lbPrev: $('lb-prev'),
    lbNext: $('lb-next'),
    lbDelete: $('lb-delete'),
    fileInput: $('file-input'),
    toastStack: $('toast-stack')
  };

  var state = { items: [], filter: 'all', selectedId: null };
  var loaded = false;
  var saveBroken = false;
  var saveChain = Promise.resolve();
  var savePending = false;
  var saveTimer = null;
  var savedAt = null;
  var editingId = null;
  var draft = null;          // 输入框里正在填写、尚未添加的新待办（虚拟项）
  var draftPreview = false;  // 列表选中态与详情面板是否正在展示这条草稿
  var richTimer = null;
  var richDirty = false;
  var lastValidHtml = '';
  var savedRange = null;
  var pendingLinkRange = null;
  var pendingLinkAnchor = null;
  var lightbox = { open: false, imageId: null };
  var processing = 0;
  var animNewId = null;
  var animToggleId = null;
  var suppressClick = false;

  function findItem(id) {
    for (var i = 0; i < state.items.length; i++) if (state.items[i].id === id) return state.items[i];
    return null;
  }
  function isDraftItem(item) { return !!item && item.id === '__draft__'; }
  function isDraftActive() { return !!(draftPreview && draft); }
  function findSelected() { return isDraftActive() ? draft : findItem(state.selectedId); }
  function visibleItems() { return state.items.filter(matchesFilter); }

  function setStatus(text, mode) {
    el.status.textContent = text;
    if (mode) el.status.setAttribute('data-mode', mode);
    else el.status.removeAttribute('data-mode');
  }
  function restoreIdleStatus() {
    if (savedAt) setStatus('已保存 ' + hhmm(savedAt), 'saved');
    else setStatus('已就绪');
  }

  /* ------------------------------------------------------------------------
     富文本：清洗 / 转换 / 回填
     ------------------------------------------------------------------------ */
  var ALLOWED_TAGS = { P: 1, BR: 1, B: 1, STRONG: 1, I: 1, EM: 1, U: 1, S: 1, STRIKE: 1, DEL: 1, H3: 1, UL: 1, OL: 1, LI: 1, BLOCKQUOTE: 1, CODE: 1, PRE: 1, A: 1, IMG: 1 };
  var DROP_TAGS = { SCRIPT: 1, STYLE: 1, IFRAME: 1, OBJECT: 1, EMBED: 1, LINK: 1, META: 1, SVG: 1, MATH: 1, FORM: 1, INPUT: 1, BUTTON: 1, TEXTAREA: 1, SELECT: 1, VIDEO: 1, AUDIO: 1, CANVAS: 1 };

  function safeHref(raw) {
    var s = String(raw || '').trim();
    if (!s) return '';
    if (/^(https?:|mailto:)/i.test(s)) return s;
    return '';
  }

  function sanitizeNode(node, imagesById, out) {
    if (node.nodeType === 3) {
      out.appendChild(document.createTextNode(node.nodeValue));
      return;
    }
    if (node.nodeType !== 1) return;
    var tag = node.tagName;
    if (DROP_TAGS[tag]) return;
    if (tag === 'DIV' || tag === 'SECTION' || tag === 'ARTICLE' || tag === 'HEADER' || tag === 'FOOTER') {
      var hasBlock = node.querySelector && node.querySelector('p,div,h3,ul,ol,blockquote,pre,img');
      if (hasBlock) {
        for (var c = node.firstChild; c; c = c.nextSibling) sanitizeNode(c, imagesById, out);
      } else {
        var p = document.createElement('p');
        for (var c2 = node.firstChild; c2; c2 = c2.nextSibling) sanitizeNode(c2, imagesById, p);
        out.appendChild(p);
      }
      return;
    }
    if (!ALLOWED_TAGS[tag]) {
      for (var ch = node.firstChild; ch; ch = ch.nextSibling) sanitizeNode(ch, imagesById, out);
      return;
    }
    if (tag === 'IMG') {
      var iid = node.getAttribute('data-img');
      if (!iid || !imagesById || !imagesById[iid]) return;
      var img = document.createElement('img');
      img.className = 'rt-img';
      img.setAttribute('data-img', iid);
      img.setAttribute('contenteditable', 'false');
      img.setAttribute('alt', String(node.getAttribute('alt') || '图片').slice(0, 60));
      out.appendChild(img);
      return;
    }
    if (tag === 'A') {
      var href = safeHref(node.getAttribute('href'));
      if (!href) { for (var ca = node.firstChild; ca; ca = ca.nextSibling) sanitizeNode(ca, imagesById, out); return; }
      var a = document.createElement('a');
      a.setAttribute('href', href);
      for (var c3 = node.firstChild; c3; c3 = c3.nextSibling) sanitizeNode(c3, imagesById, a);
      out.appendChild(a);
      return;
    }
    if (tag === 'PRE') {
      var pre = document.createElement('pre');
      pre.textContent = node.textContent || '';
      out.appendChild(pre);
      return;
    }
    var clean = document.createElement(tag);
    for (var cf = node.firstChild; cf; cf = cf.nextSibling) sanitizeNode(cf, imagesById, clean);
    out.appendChild(clean);
  }

  function sanitizeRichHTML(htmlOrNode, item) {
    var imagesById = {};
    ((item && item.images) || []).forEach(function (im) { imagesById[im.id] = im; });
    var root;
    if (typeof htmlOrNode === 'string') root = new DOMParser().parseFromString(htmlOrNode, 'text/html').body;
    else {
      root = document.createElement('div');
      for (var c = htmlOrNode.firstChild; c; c = c.nextSibling) root.appendChild(c.cloneNode(true));
    }
    var out = document.createElement('div');
    for (var ch = root.firstChild; ch; ch = ch.nextSibling) sanitizeNode(ch, imagesById, out);
    var kids = Array.prototype.slice.call(out.childNodes);
    kids.forEach(function (n) {
      if (n.nodeType !== 1 || n.tagName !== 'P' || n.querySelector('img')) return;
      var prev = n.previousElementSibling;
      var isCaretTail = n.lastChild && n.lastChild.tagName === 'BR' && prev && prev.tagName === 'IMG';
      if (!n.textContent.trim() && !n.querySelector('br')) out.removeChild(n);
      else if (n.childNodes.length === 1 && n.firstChild.tagName === 'BR' && kids.length > 1 && !isCaretTail) out.removeChild(n);
    });
    if (!out.textContent.trim() && !out.querySelector('img')) return '';
    return out.innerHTML;
  }

  function plainToRichHTML(text) {
    var lines = String(text == null ? '' : text).replace(/\r\n/g, '\n').split('\n');
    if (!lines.join('').trim()) return '';
    var h = '';
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!line.trim()) { h += '<p><br></p>'; continue; }
      h += '<p>' + esc(line) + '</p>';
    }
    return h;
  }

  function richPlainLines(html) {
    var root = document.createElement('div');
    root.innerHTML = html || '';
    root.querySelectorAll('img[data-img]').forEach(function (img) { img.replaceWith(document.createTextNode(' [图片] ')); });
    root.querySelectorAll('br').forEach(function (br) { br.replaceWith(document.createTextNode('\n')); });
    var blocks = root.querySelectorAll('p,h3,li,blockquote,pre');
    blocks.forEach(function (b) { b.appendChild(document.createTextNode('\n')); });
    var text = (root.textContent || '').replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return text ? text.split('\n').filter(function (l) { return l.trim(); }) : [];
  }
  function richPlainText(html) { return richPlainLines(html).join('\n'); }
  function richImageIds(html) {
    var ids = {};
    var root = document.createElement('div');
    root.innerHTML = html || '';
    root.querySelectorAll('img[data-img]').forEach(function (img) { ids[img.getAttribute('data-img')] = true; });
    return ids;
  }

  function hydrateRich(container, item) {
    var byId = {};
    ((item && item.images) || []).forEach(function (im) { byId[im.id] = im; });
    container.querySelectorAll('img[data-img]').forEach(function (img) {
      var im = byId[img.getAttribute('data-img')];
      if (im) {
        img.src = im.dataUrl;
        img.setAttribute('contenteditable', 'false');
        img.className = 'rt-img';
      } else img.remove();
    });
    container.querySelectorAll('img').forEach(function (img) { img.draggable = false; });
    container.querySelectorAll('a[href]').forEach(function (a) {
      a.setAttribute('rel', 'noopener noreferrer');
      a.title = a.getAttribute('href');
    });
  }

  /* ------------------------------------------------------------------------
     持久化与存储占用
     ------------------------------------------------------------------------ */
  function payload() {
    return {
      version: 2,
      items: state.items.map(function (it) {
        return {
          id: it.id, text: it.text, done: !!it.done,
          createdAt: it.createdAt, updatedAt: it.updatedAt || it.createdAt,
          descHtml: it.descHtml || '',
          images: (it.images || []).map(function (im) {
            return { id: im.id, name: im.name, mime: im.mime, w: im.w, h: im.h, bytes: im.bytes, dataUrl: im.dataUrl, createdAt: im.createdAt };
          })
        };
      }),
      activeId: state.selectedId || null,
      filter: state.filter
    };
  }
  function payloadBytes(json) {
    try { return new TextEncoder().encode(json).length; }
    catch (e) { return unescape(encodeURIComponent(json)).length; }
  }
  function storageBytes() { return payloadBytes(JSON.stringify(payload())); }
  function imageBytes() {
    var n = 0;
    for (var i = 0; i < state.items.length; i++) {
      var imgs = state.items[i].images || [];
      for (var j = 0; j < imgs.length; j++) {
        var u = imgs[j].dataUrl || '';
        var comma = u.indexOf(',');
        if (comma >= 0) n += Math.floor((u.length - comma - 1) * 0.75);
      }
    }
    return n;
  }

  function renderStorage() {
    var total = storageBytes();
    var img = imageBytes();
    var pct = Math.min(100, (total / STORAGE_LIMIT) * 100);
    var warn = pct >= 80;
    var danger = pct >= 96;
    el.budgetNum.textContent = fmtKB(total) + ' / 1 MB';
    el.budgetFill.style.width = (total > 0 ? Math.max(2.5, pct) : 0) + '%';
    if (el.storageBar) el.storageBar.classList.toggle('is-warn', warn && !danger);
    if (el.storageBar) el.storageBar.classList.toggle('is-danger', danger);
    el.storagePop.classList.toggle('is-warn', warn && !danger);
    el.storagePop.classList.toggle('is-danger', danger);
    var note = '全部待办（含图片）共占 <b>' + fmtKB(total) + '</b>；图片占用 <b>' + fmtKB(img) + '</b>，自动压缩为 WebP 并内嵌在描述里。';
    if (danger) note += ' 存储即将写满，请删除部分图片或精简描述。';
    else if (warn) note += ' 剩余空间不多，插入新图前建议先清理。';
    el.budgetNote.innerHTML = note;
  }

  function setSaveFailure(e) {
    var msg = (e && e.message) || '未知错误';
    if (/1MB|上限|过大|413|PAYLOAD_TOO_LARGE/i.test(msg)) {
      saveBroken = true;
      setStatus('数据超过插件存储上限（1MB），已停止保存', 'error');
      toast('保存失败：数据超过 1MB 上限，请删除部分图片或精简内容');
    } else {
      setStatus('保存失败：' + msg, 'error');
    }
  }

  function save() {
    if (!cn || !loaded || saveBroken) return Promise.resolve();
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    savePending = true;
    saveChain = saveChain.then(function () {
      if (!savePending) return undefined;
      savePending = false;
      setStatus('正在保存…', 'saving');
      return cn.storage.set(payload()).then(function () {
        savedAt = new Date();
        setStatus('已保存 ' + hhmm(savedAt), 'saved');
        return true;
      }).catch(function (e) {
        setSaveFailure(e);
      });
    });
    return saveChain;
  }

  function scheduleSave() {
    if (!loaded) return;
    setStatus('正在保存…', 'saving');
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(function () { saveTimer = null; save(); }, 420);
  }

  function flushSave() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (loaded && !saveBroken && cn) save();
  }

  // 筛选 / 选中变化：静默保存，不打断「已保存 / 已就绪」状态
  function saveQuiet() {
    if (!cn || !loaded || saveBroken) return Promise.resolve();
    var data = payload();
    saveChain = saveChain.then(function () {
      if (!cn || saveBroken) return undefined;
      return cn.storage.set(data).then(function () {
        savedAt = new Date();
      }).catch(function (e) { setSaveFailure(e); });
    });
    return saveChain;
  }

  /* ------------------------------------------------------------------------
     Toast（支持撤销）
     ------------------------------------------------------------------------ */
  function toast(message, opts) {
    opts = opts || {};
    var box = document.createElement('div');
    box.className = 'toast';
    box.setAttribute('role', 'status');
    var msg = document.createElement('span');
    msg.className = 'toast-msg';
    msg.textContent = message;
    box.appendChild(msg);
    var timer = null;
    function dismiss() {
      if (!box.parentNode) return;
      if (timer) clearTimeout(timer);
      box.classList.add('is-leaving');
      setTimeout(function () { if (box.parentNode) box.parentNode.removeChild(box); }, 230);
    }
    if (opts.actionLabel && typeof opts.onAction === 'function') {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'toast-action';
      btn.textContent = opts.actionLabel;
      btn.addEventListener('click', function () { dismiss(); opts.onAction(); });
      box.appendChild(btn);
    }
    el.toastStack.appendChild(box);
    while (el.toastStack.children.length > 3) el.toastStack.removeChild(el.toastStack.firstElementChild);
    timer = setTimeout(dismiss, opts.duration || (opts.actionLabel ? 6500 : 3200));
    return box;
  }

  /* ------------------------------------------------------------------------
     列表渲染
     ------------------------------------------------------------------------ */
  var ICON_DRAG = '<svg viewBox="0 0 12 16" fill="currentColor" aria-hidden="true"><circle cx="3.4" cy="3.2" r="1.25"/><circle cx="8.6" cy="3.2" r="1.25"/><circle cx="3.4" cy="8" r="1.25"/><circle cx="8.6" cy="8" r="1.25"/><circle cx="3.4" cy="12.8" r="1.25"/><circle cx="8.6" cy="12.8" r="1.25"/></svg>';
  var ICON_CHECK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.4l3.1 3.1 6.5-7"/></svg>';
  var ICON_NOTE = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="2.2" width="10" height="11.6" rx="2.2"/><path d="M5.6 6h4.8M5.6 8.6h4.8M5.6 11.2h2.8"/></svg>';
  var ICON_EDIT = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.9 2.6l2.5 2.5-7.6 7.6-3.1.6.6-3.1z"/><path d="M9.4 4.1l2.5 2.5"/></svg>';
  var ICON_TRASH = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.8 4.4h10.4"/><path d="M6.2 4.4V3.1c0-.5.4-.9.9-.9h1.8c.5 0 .9.4.9.9v1.3"/><path d="M4.2 4.4l.6 8.1c.1.7.7 1.2 1.4 1.2h3.6c.7 0 1.3-.5 1.4-1.2l.6-8.1"/><path d="M6.7 7.1v4M9.3 7.1v4"/></svg>';

  function getRow(id) {
    var rows = el.list.children;
    for (var i = 0; i < rows.length; i++) if (rows[i].getAttribute('data-id') === id) return rows[i];
    return null;
  }

  function renderList() {
    var vis = visibleItems();
    var activeId = isDraftActive() ? null : state.selectedId;
    var html = '';
    for (var i = 0; i < vis.length; i++) {
      var t = vis[i];
      var cls = 'todo-item';
      if (t.id === activeId) cls += ' is-active';
      if (t.done) cls += ' is-done';
      if (t.id === animToggleId) cls += ' just-toggled';
      if (t.id === animNewId) cls += ' is-new';
      var hasDesc = descHasContent(t.descHtml || '');
      html += '<li class="' + cls + '" data-id="' + esc(t.id) + '" data-done="' + (t.done ? '1' : '0') + '" data-selected="' + (t.id === activeId ? '1' : '0') + '">'
        + '<button class="drag-handle" type="button" aria-label="拖动排序，或使用上下方向键移动：' + esc(t.text) + '" title="拖动排序 · 方向键也可移动">' + ICON_DRAG + '</button>'
        + '<button class="check todo-check" type="button" role="checkbox" aria-checked="' + (t.done ? 'true' : 'false') + '" aria-label="' + (t.done ? '标记为未完成：' : '标记为已完成：') + esc(t.text) + '">' + ICON_CHECK + '</button>'
        + '<div class="todo-body">'
        + '<span class="todo-title todo-text" title="' + esc(t.text) + '">' + esc(t.text) + '</span>'
        + '<span class="todo-note" title="含描述"' + (hasDesc ? '' : ' hidden') + '>' + ICON_NOTE + '</span>'
        + '</div>'
        + '<div class="todo-actions">'
        + '<button class="icon-btn edit-btn" type="button" data-act="edit" aria-label="编辑标题" title="编辑标题（或双击标题）">' + ICON_EDIT + '</button>'
        + '<button class="icon-btn danger delete-btn" type="button" data-act="delete" aria-label="删除待办" title="删除">' + ICON_TRASH + '</button>'
        + '</div>'
        + '</li>';
    }
    el.list.innerHTML = html;
    animNewId = null;
    animToggleId = null;

    if (vis.length === 0) {
      el.empty.hidden = false;
      el.list.hidden = true;
      if (state.filter === 'open') {
        el.emptyTitle.textContent = '没有未完成的事项';
        el.emptyHint.textContent = '所有待办都已完成，享受片刻清闲。';
      } else if (state.filter === 'done') {
        el.emptyTitle.textContent = '还没有完成的事项';
        el.emptyHint.textContent = '完成一项待办后，它会归档到这里。';
      } else {
        el.emptyTitle.textContent = '清单空空如也';
        el.emptyHint.textContent = '在上方输入框写下第一件待办，回车即可添加。';
      }
    } else {
      el.empty.hidden = true;
      el.list.hidden = false;
    }
  }

  function positionSegThumb() {
    var active = el.filterTabs.querySelector('.seg-btn.is-active');
    if (!active) return;
    var wrap = el.filterTabs.getBoundingClientRect();
    var r = active.getBoundingClientRect();
    if (!r.width) return;
    el.segThumb.style.width = r.width + 'px';
    el.segThumb.style.transform = 'translateX(' + (r.left - wrap.left) + 'px)';
  }

  function renderChrome() {
    var total = state.items.length;
    var done = countDone();
    var open = total - done;
    for (var j = 0; j < el.filters.length; j++) {
      var b = el.filters[j];
      var on = normalizeFilter(b.getAttribute('data-filter')) === state.filter;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
    var cAll = document.querySelector('.seg-count[data-count="all"]');
    var cOpen = document.querySelector('.seg-count[data-count="open"]');
    var cDone = document.querySelector('.seg-count[data-count="done"]');
    if (cAll) cAll.textContent = String(total);
    if (cOpen) cOpen.textContent = String(open);
    if (cDone) cDone.textContent = String(done);
    positionSegThumb();

    el.remaining.textContent = '剩余 ' + open + ' 项未完成';
    var ratio = total ? done / total : 0;
    el.ringPct.textContent = Math.round(ratio * 100) + '%';
    el.progressFrac.textContent = done + ' / ' + total;
    el.ringValue.style.strokeDasharray = String(RING_C);
    el.ringValue.style.strokeDashoffset = String(RING_C * (1 - ratio));
    el.footerMeter.style.width = (ratio * 100) + '%';
    el.clearDone.disabled = done === 0;
    el.clearDone.title = done === 0 ? '没有已完成的事项' : '清除全部 ' + done + ' 项已完成';
  }

  function renderToday() {
    var now = new Date();
    var weeks = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
    el.todayLabel.textContent = (now.getMonth() + 1) + '月' + now.getDate() + '日 · ' + weeks[now.getDay()];
  }

  /* ------------------------------------------------------------------------
     详情渲染
     ------------------------------------------------------------------------ */
  function refreshCounter() {
    var text = (el.dRich.innerText || el.dRich.textContent || '').replace(/\u200b/g, '');
    var len = text.replace(/\n+$/, '').length;
    el.dDescCount.textContent = len + ' / ' + MAX_DESC;
    el.dDescCount.classList.toggle('is-warn', len >= 4500 && len <= MAX_DESC);
    el.dDescCount.classList.toggle('is-over', len > MAX_DESC);
    return len;
  }
  function flashCounter() {
    el.dDescCount.classList.remove('is-flash');
    void el.dDescCount.offsetWidth;
    el.dDescCount.classList.add('is-flash');
  }

  function syncDetail(opts) {
    opts = opts || {};
    var item = findSelected();
    var draftOn = isDraftItem(item);
    if (!item) {
      el.detailBody.hidden = true;
      el.detailEmpty.hidden = false;
      el.dTitle.value = '';
      el.detail.classList.remove('open', 'is-draft');
      el.statusPill.classList.remove('is-draft');
      if (!el.linkPop.hidden) closeLinkBar(false);
      if (lightbox.open) closeLightbox();
      return;
    }
    el.detailEmpty.hidden = true;
    el.detailBody.hidden = false;
    el.detail.classList.toggle('is-draft', draftOn);
    if (document.activeElement !== el.dTitle) el.dTitle.value = item.text;
    el.dCreated.textContent = draftOn ? '尚未添加' : '创建于 ' + formatDate(item.createdAt);
    el.statusPill.textContent = draftOn ? '草稿' : (item.done ? '已完成' : '进行中');
    el.statusPill.classList.toggle('is-done', !draftOn && !!item.done);
    el.statusPill.classList.toggle('is-draft', draftOn);
    el.detailToggleDone.classList.toggle('is-done', !draftOn && !!item.done);
    el.detailToggleDone.setAttribute('aria-pressed', (!draftOn && item.done) ? 'true' : 'false');
    el.detailToggleLabel.textContent = draftOn ? '标记为已完成' : (item.done ? '已完成 · 点击恢复' : '标记为已完成');

    if (opts.reloadEditor !== false) {
      if (!el.linkPop.hidden) closeLinkBar(false);
      el.dRich.innerHTML = item.descHtml || '';
      hydrateRich(el.dRich, item);
      if (!el.dRich.innerHTML || /^(?:<br\s*\/?>|<p><br\s*\/?><\/p>|<div><br\s*\/?><\/div>)$/i.test(el.dRich.innerHTML.trim())) el.dRich.innerHTML = '';
      lastValidHtml = el.dRich.innerHTML;
      el.dRich.scrollTop = 0;
      refreshCounter();
      refreshToolbarState();
    }
    renderStorage();
  }

  function renderAll() {
    renderList();
    renderChrome();
    syncDetail({ reloadEditor: true });
    renderStorage();
  }

  function snapshotState() {
    return {
      items: JSON.parse(JSON.stringify(state.items)),
      selectedId: state.selectedId,
      filter: state.filter
    };
  }
  function restoreState(snap) {
    flushRichSave();
    endInlineEdit(false);
    closeLinkBar(false);
    if (lightbox.open) closeLightbox();
    draftPreview = false;
    draft = null;
    state.items = JSON.parse(JSON.stringify(snap.items || []));
    state.selectedId = snap.selectedId || null;
    state.filter = normalizeFilter(snap.filter);
    if (state.selectedId && !findItem(state.selectedId)) state.selectedId = null;
    if (!state.selectedId) ensureActiveVisible();
    renderAll();
    save();
    if (isMobile() && !state.selectedId) closeDetail();
  }

  /* ------------------------------------------------------------------------
     待办操作
     ------------------------------------------------------------------------ */
  function ensureDraft() {
    if (!draft) {
      var now = Date.now();
      draft = { id: '__draft__', text: '', done: false, createdAt: now, updatedAt: now, descHtml: '', images: [] };
    }
    return draft;
  }

  function enterDraftPreview() {
    var raw = el.input.value;
    if (!String(raw || '').trim()) return;
    flushRichSave();
    closeLinkBar(false);
    endInlineEdit(false);
    if (lightbox.open) closeLightbox();
    var d = ensureDraft();
    d.text = raw.slice(0, MAX_TEXT);
    d.updatedAt = Date.now();
    draftPreview = true;
    renderList();
    syncDetail({ reloadEditor: true });
    renderStorage();
  }

  function exitDraftPreview() {
    if (!draftPreview && !draft) return;
    draftPreview = false;
    draft = null;
    renderList();
    syncDetail({ reloadEditor: true });
    renderStorage();
  }

  function syncDraftText(raw) {
    var text = String(raw || '');
    if (!text.trim()) { exitDraftPreview(); return; }
    if (!isDraftActive()) { enterDraftPreview(); return; }
    draft.text = text.slice(0, MAX_TEXT);
    draft.updatedAt = Date.now();
    if (document.activeElement !== el.dTitle) el.dTitle.value = draft.text;
  }

  function ensureActiveVisible() {
    var vis = visibleItems();
    var found = false;
    for (var i = 0; i < vis.length; i++) if (vis[i].id === state.selectedId) { found = true; break; }
    if (found) return false;
    state.selectedId = vis.length ? vis[0].id : null;
    return true;
  }

  function addTodo(raw) {
    var title = String(raw || '').trim();
    if (!title) {
      el.form.classList.remove('is-shake');
      void el.form.offsetWidth;
      el.form.classList.add('is-shake');
      return false;
    }
    if (state.items.length >= MAX_ITEMS) {
      setStatus('最多 ' + MAX_ITEMS + ' 条，请先清理已完成的', 'error');
      toast('最多保存 ' + MAX_ITEMS + ' 条待办');
      return false;
    }
    flushRichSave();
    endInlineEdit(false);
    var draftItem = (draft && draft.text.trim() === title) ? draft : null;
    var now = Date.now();
    var item = {
      id: nextId('t'), text: title.slice(0, MAX_INPUT), done: false,
      createdAt: now, updatedAt: now,
      descHtml: draftItem ? (draftItem.descHtml || '') : '',
      images: draftItem ? (draftItem.images || []).slice() : []
    };
    draft = null;
    draftPreview = false;
    state.items.unshift(item);
    if (state.filter === 'done') state.filter = 'all';
    state.selectedId = item.id;
    animNewId = item.id;
    renderList();
    renderChrome();
    syncDetail({ reloadEditor: true });
    save();
    if (el.listScroll.scrollTop > 0) {
      try { el.listScroll.scrollTo({ top: 0, behavior: 'smooth' }); } catch (e) { el.listScroll.scrollTop = 0; }
    }
    return true;
  }

  function toggleTodo(id) {
    var item = findItem(id);
    if (!item) return;
    flushRichSave();
    var draftWasActive = draftPreview;
    if (draftWasActive) draftPreview = false;
    var visBefore = visibleItems().map(function (t) { return t.id; });
    var idxBefore = visBefore.indexOf(id);
    item.done = !item.done;
    item.updatedAt = Date.now();
    animToggleId = id;

    var activeStill = visibleItems().some(function (t) { return t.id === state.selectedId; });
    var activeChanged = false;
    if (!activeStill) {
      var visAfter = visibleItems();
      if (visAfter.length) state.selectedId = visAfter[Math.min(Math.max(idxBefore, 0), visAfter.length - 1)].id;
      else state.selectedId = null;
      activeChanged = true;
    }
    renderList();
    renderChrome();
    syncDetail({ reloadEditor: activeChanged || draftWasActive || state.selectedId === id });
    save();
    if (isMobile() && activeChanged && !state.selectedId) closeDetail();
  }

  function deleteTodo(id) {
    var item = findItem(id);
    if (!item) return;
    flushRichSave();
    endInlineEdit(false);
    if (lightbox.open) closeLightbox();
    draftPreview = false;
    var snapshot = snapshotState();
    var vis = visibleItems().map(function (t) { return t.id; });
    var idx = vis.indexOf(id);
    state.items = state.items.filter(function (t) { return t.id !== id; });
    if (editingId === id) editingId = null;
    if (state.selectedId === id) {
      var visAfter = visibleItems();
      state.selectedId = visAfter.length ? visAfter[Math.min(Math.max(idx, 0), visAfter.length - 1)].id : null;
    }
    renderList();
    renderChrome();
    syncDetail({ reloadEditor: true });
    save();
    toast('已删除「' + truncate(item.text, 18) + '」', {
      actionLabel: '撤销',
      duration: 6500,
      onAction: function () { restoreState(snapshot); }
    });
    if (isMobile() && !state.selectedId) closeDetail();
  }

  function clearDone() {
    var doneItems = state.items.filter(function (t) { return t.done; });
    if (!doneItems.length) return;
    flushRichSave();
    endInlineEdit(false);
    if (lightbox.open) closeLightbox();
    draftPreview = false;
    var snapshot = snapshotState();
    state.items = state.items.filter(function (t) { return !t.done; });
    if (!visibleItems().some(function (t) { return t.id === state.selectedId; })) {
      var vis = visibleItems();
      state.selectedId = vis.length ? vis[0].id : null;
    }
    if (editingId && !findItem(editingId)) editingId = null;
    renderList();
    renderChrome();
    syncDetail({ reloadEditor: true });
    save();
    toast('已清除 ' + doneItems.length + ' 项已完成', {
      actionLabel: '撤销',
      duration: 6500,
      onAction: function () { restoreState(snapshot); }
    });
    if (isMobile() && !state.selectedId) closeDetail();
  }

  function setFilter(f) {
    f = normalizeFilter(f);
    if (state.filter === f) return;
    flushRichSave();
    endInlineEdit(false);
    draftPreview = false;
    state.filter = f;
    ensureActiveVisible();
    renderList();
    renderChrome();
    syncDetail({ reloadEditor: true });
    saveQuiet();
    if (el.listScroll.scrollTop > 0) el.listScroll.scrollTop = 0;
  }

  function setActive(id, fromUser) {
    if (!findItem(id)) return;
    if (!draftPreview && state.selectedId === id) {
      if (fromUser && isMobile()) openDetail();
      return;
    }
    flushRichSave();
    closeLinkBar(false);
    endInlineEdit(false);
    if (lightbox.open) closeLightbox();
    draftPreview = false;
    state.selectedId = id;
    renderList();
    syncDetail({ reloadEditor: true });
    renderStorage();
    saveQuiet();
    if (isMobile()) openDetail();
    else {
      var row = getRow(id);
      if (row && row.scrollIntoView) {
        try { row.scrollIntoView({ block: 'nearest' }); } catch (e) {}
      }
    }
  }

  /* ------------------------------------------------------------------------
     行内编辑标题
     ------------------------------------------------------------------------ */
  function startInlineEdit(id) {
    if (editingId && editingId !== id) endInlineEdit(true);
    if (editingId === id) return;
    var item = findItem(id);
    if (!item) return;
    if (draftPreview) {
      flushRichSave();
      draftPreview = false;
      renderList();
      syncDetail({ reloadEditor: true });
    }
    var row = getRow(id);
    if (!row) return;
    var titleEl = row.querySelector('.todo-title');
    if (!titleEl) return;

    editingId = id;
    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'todo-edit todo-edit-input';
    input.maxLength = MAX_INPUT;
    input.value = item.text;
    input.setAttribute('aria-label', '编辑待办标题');
    titleEl.replaceWith(input);
    input.focus();
    input.select();

    var finished = false;
    function finish(commit) {
      if (finished) return;
      finished = true;
      editingId = null;
      var changed = false;
      if (commit) {
        var v = input.value.trim();
        if (!v) {
          toast('标题不能为空，已保留原标题');
        } else if (v !== item.text) {
          item.text = v.slice(0, MAX_TEXT);
          item.updatedAt = Date.now();
          changed = true;
          if (state.selectedId === id) el.dTitle.value = item.text;
        }
      }
      if (input.parentNode) {
        var span = document.createElement('span');
        span.className = 'todo-title todo-text';
        span.textContent = item.text;
        span.title = item.text;
        input.replaceWith(span);
      }
      var rowNow = getRow(id);
      if (rowNow) {
        var chk = rowNow.querySelector('.check');
        if (chk) {
          chk.setAttribute('aria-label', (item.done ? '标记为未完成：' : '标记为已完成：') + item.text);
          chk.setAttribute('aria-checked', item.done ? 'true' : 'false');
        }
        var hd = rowNow.querySelector('.drag-handle');
        if (hd) hd.setAttribute('aria-label', '拖动排序，或使用上下方向键移动：' + item.text);
        var titleSpan = rowNow.querySelector('.todo-title');
        if (titleSpan) titleSpan.title = item.text;
      }
      if (changed) save();
    }
    input.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); finish(true); }
      else if (e.key === 'Escape') { e.preventDefault(); finish(false); }
    });
    input.addEventListener('blur', function () { finish(true); });
    input.addEventListener('click', function (e) { e.stopPropagation(); });
    input.addEventListener('dblclick', function (e) { e.stopPropagation(); });
  }

  function endInlineEdit(commit) {
    if (!editingId) return;
    var input = el.list.querySelector('.todo-edit-input');
    if (input) {
      if (commit) input.dispatchEvent(new Event('blur'));
      else input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    } else editingId = null;
  }

  /* ------------------------------------------------------------------------
     拖拽排序（指针事件 + FLIP，与设计稿一致：握把拖动 / 方向键移动）
     ------------------------------------------------------------------------ */
  var drag = null;

  function itemLayoutMid(node) {
    var listRect = el.list.getBoundingClientRect();
    var top = listRect.top + (node.offsetTop - el.list.offsetTop);
    return top + node.offsetHeight / 2;
  }

  function reorderByNeighbors(id, prevId, nextId) {
    var arr = state.items;
    var before = arr.map(function (t) { return t.id; }).join('|');
    var from = -1;
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { from = i; break; }
    if (from < 0) return false;
    var item = arr.splice(from, 1)[0];
    var insertAt = -1;
    if (nextId) {
      for (var j = 0; j < arr.length; j++) if (arr[j].id === nextId) { insertAt = j; break; }
    }
    if (insertAt < 0 && prevId) {
      for (var k = 0; k < arr.length; k++) if (arr[k].id === prevId) { insertAt = k + 1; break; }
    }
    if (insertAt < 0) insertAt = arr.length;
    arr.splice(insertAt, 0, item);
    return arr.map(function (t) { return t.id; }).join('|') !== before;
  }

  function activateDrag() {
    var d = drag;
    var rect = d.li.getBoundingClientRect();
    d.active = true;
    d.grabOffset = d.startY - rect.top;
    var ghost = d.li.cloneNode(true);
    ghost.classList.remove('is-active', 'is-new', 'just-toggled');
    ghost.classList.add('drag-ghost');
    ghost.removeAttribute('data-id');
    ghost.style.left = rect.left + 'px';
    ghost.style.top = '0px';
    ghost.style.width = rect.width + 'px';
    ghost.style.height = rect.height + 'px';
    ghost.style.margin = '0';
    ghost.style.transform = 'translate3d(0,' + rect.top + 'px,0) rotate(0.6deg) scale(1.015)';
    ghost.setAttribute('aria-hidden', 'true');
    var ghostBtns = ghost.querySelectorAll('button');
    for (var i = 0; i < ghostBtns.length; i++) ghostBtns[i].setAttribute('tabindex', '-1');
    document.body.appendChild(ghost);
    d.ghost = ghost;
    d.li.classList.add('is-drag-source');
    document.body.style.cursor = 'grabbing';
  }

  function onDragMove(e) {
    var d = drag;
    if (!d || e.pointerId !== d.pointerId) return;
    var dy = e.clientY - d.startY;
    if (!d.active) {
      if (Math.abs(dy) < 5 && Math.abs(e.clientX - d.startX) < 5) return;
      activateDrag();
      document.body.classList.add('dragging-todo');
      try {
        var blankSel = window.getSelection();
        if (blankSel) blankSel.removeAllRanges();
      } catch (errSel) {}
    }
    if (e.cancelable) e.preventDefault();
    d.ghost.style.transform = 'translate3d(0,' + (e.clientY - d.grabOffset) + 'px,0) rotate(0.6deg) scale(1.015)';

    var y = e.clientY;
    var li = d.li;
    var kids = el.list.children;
    var before = [];
    for (var i = 0; i < kids.length; i++) before.push({ el: kids[i], top: kids[i].offsetTop });
    var moved = false;

    var prev = li.previousElementSibling;
    while (prev) {
      if (y < itemLayoutMid(prev)) {
        el.list.insertBefore(li, prev);
        moved = true;
        prev = li.previousElementSibling;
      } else break;
    }
    var next = li.nextElementSibling;
    while (next) {
      if (y > itemLayoutMid(next)) {
        el.list.insertBefore(li, next.nextElementSibling);
        moved = true;
        next = li.nextElementSibling;
      } else break;
    }

    if (moved) {
      for (var k = 0; k < before.length; k++) {
        var node = before[k].el;
        if (node === li || !node.parentNode) continue;
        var delta = before[k].top - node.offsetTop;
        if (Math.abs(delta) > 0.5 && node.animate) {
          try {
            node.animate(
              [{ transform: 'translateY(' + delta + 'px)' }, { transform: 'translateY(0)' }],
              { duration: 170, easing: 'cubic-bezier(0.22,0.75,0.25,1)' }
            );
          } catch (err) {}
        }
      }
    }
  }

  function onDragEnd(e) {
    var d = drag;
    if (!d) return;
    if (e && e.pointerId !== undefined && e.pointerId !== d.pointerId) return;
    window.removeEventListener('pointermove', onDragMove);
    window.removeEventListener('pointerup', onDragEnd);
    window.removeEventListener('pointercancel', onDragEnd);
    drag = null;
    document.body.style.cursor = '';
    document.body.classList.remove('dragging-todo');
    if (!d.active) return;
    if (d.ghost && d.ghost.parentNode) d.ghost.parentNode.removeChild(d.ghost);
    d.li.classList.remove('is-drag-source');

    var prevEl = d.li.previousElementSibling;
    var nextEl = d.li.nextElementSibling;
    var prevId = prevEl ? prevEl.getAttribute('data-id') : null;
    var nextId = nextEl ? nextEl.getAttribute('data-id') : null;
    var changed = reorderByNeighbors(d.id, prevId, nextId);
    renderList();
    if (changed) {
      save();
    }
    suppressClick = true;
    setTimeout(function () { suppressClick = false; }, 0);
  }

  function moveByKeyboard(id, dir) {
    var row = getRow(id);
    if (!row) return;
    var sib = dir < 0 ? row.previousElementSibling : row.nextElementSibling;
    if (!sib) return;
    var prevId, nextId;
    if (dir < 0) {
      prevId = sib.previousElementSibling ? sib.previousElementSibling.getAttribute('data-id') : null;
      nextId = sib.getAttribute('data-id');
    } else {
      prevId = sib.getAttribute('data-id');
      nextId = sib.nextElementSibling ? sib.nextElementSibling.getAttribute('data-id') : null;
    }
    if (reorderByNeighbors(id, prevId, nextId)) {
      renderList();
      renderChrome();
      save();
    }
    var newRow = getRow(id);
    if (newRow) {
      var nh = newRow.querySelector('.drag-handle');
      if (nh) nh.focus();
    }
  }

  /* ------------------------------------------------------------------------
     详情标题与状态
     ------------------------------------------------------------------------ */
  el.dTitle.addEventListener('input', function () {
    var item = findSelected();
    if (!item) return;
    if (isDraftItem(item)) {
      var dv = el.dTitle.value.slice(0, MAX_INPUT);
      draft.text = dv;
      draft.updatedAt = Date.now();
      if (el.input.value !== dv) el.input.value = dv;
      return;
    }
    item.text = el.dTitle.value.slice(0, MAX_TEXT);
    item.updatedAt = Date.now();
    var row = getRow(item.id);
    if (row) {
      var tt = row.querySelector('.todo-title');
      if (tt) tt.textContent = el.dTitle.value.trim() ? el.dTitle.value : '未命名待办';
    }
    scheduleSave();
  });
  el.dTitle.addEventListener('blur', function () {
    var item = findSelected();
    if (!item) return;
    if (isDraftItem(item)) {
      var dvt = el.dTitle.value.trim();
      if (!dvt) dvt = el.input.value.trim();
      if (!dvt) {
        el.input.value = '';
        exitDraftPreview();
        return;
      }
      if (el.dTitle.value !== dvt) el.dTitle.value = dvt;
      if (el.input.value !== dvt) el.input.value = dvt;
      draft.text = dvt;
      draft.updatedAt = Date.now();
      return;
    }
    var v = el.dTitle.value.trim();
    if (!v) v = '未命名待办';
    if (el.dTitle.value !== v) el.dTitle.value = v;
    if (item.text !== v) {
      item.text = v.slice(0, MAX_TEXT);
      item.updatedAt = Date.now();
      var row = getRow(item.id);
      if (row) {
        var tt = row.querySelector('.todo-title');
        if (tt) { tt.textContent = item.text; tt.title = item.text; }
      }
      save();
    }
  });
  el.dTitle.addEventListener('keydown', function (e) {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); el.dTitle.blur(); }
    else if (e.key === 'Escape') {
      e.preventDefault();
      var item = findSelected();
      if (item) {
        el.dTitle.value = item.text;
        if (isDraftItem(item)) el.input.value = item.text;
      }
      el.dTitle.blur();
    }
  });

  /* ------------------------------------------------------------------------
     富文本编辑器
     ------------------------------------------------------------------------ */
  var stateCmds = ['bold', 'italic', 'underline', 'strikeThrough', 'insertUnorderedList', 'insertOrderedList'];

  function selectionInEditor() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return false;
    var node = sel.getRangeAt(0).commonAncestorContainer;
    return el.dRich.contains(node) || node === el.dRich;
  }

  function closestTag(node, tag, boundary) {
    var n = node;
    while (n && n !== boundary) {
      if (n.nodeType === 1 && n.tagName === tag) return n;
      n = n.parentNode;
    }
    return null;
  }

  function currentBlockTag() {
    var sel = window.getSelection();
    if (!sel || !sel.rangeCount) return '';
    var n = sel.getRangeAt(0).startContainer;
    while (n && n !== el.dRich) {
      if (n.nodeType === 1 && /^(P|H3|LI|BLOCKQUOTE|PRE|UL|OL)$/.test(n.tagName)) return n.tagName;
      n = n.parentNode;
    }
    return '';
  }

  function exec(cmd, val) {
    try { document.execCommand(cmd, false, val); } catch (e) {}
  }
  function queryState(cmd) {
    try { return document.queryCommandState(cmd); } catch (e) { return false; }
  }

  function refreshToolbarState() {
    var inEditor = selectionInEditor() || document.activeElement === el.dRich;
    var block = '';
    if (inEditor) {
      try { block = String(document.queryCommandValue('formatBlock') || '').toUpperCase(); } catch (e) { block = ''; }
      if (!block) block = currentBlockTag();
    }
    var sel = window.getSelection();
    var inQuote = false, inCode = false;
    if (sel && sel.rangeCount && el.dRich.contains(sel.getRangeAt(0).startContainer)) {
      inQuote = !!closestTag(sel.getRangeAt(0).startContainer, 'BLOCKQUOTE', el.dRich);
      inCode = !!closestTag(sel.getRangeAt(0).startContainer, 'CODE', el.dRich);
    }
    for (var i = 0; i < el.rtBtns.length; i++) {
      var btn = el.rtBtns[i];
      var key = btn.getAttribute('data-rt');
      var on = false;
      if (inEditor) {
        if (key === 'bold') on = queryState('bold');
        else if (key === 'italic') on = queryState('italic');
        else if (key === 'underline') on = queryState('underline');
        else if (key === 'strike') on = queryState('strikeThrough');
        else if (key === 'h3') on = /^H[1-6]$/.test(block);
        else if (key === 'ul') on = queryState('insertUnorderedList') || block === 'UL';
        else if (key === 'ol') on = queryState('insertOrderedList') || block === 'OL';
        else if (key === 'pre') on = block === 'PRE';
        else if (key === 'quote') on = inQuote;
        else if (key === 'code') on = inCode;
      }
      btn.classList.toggle('is-on', !!on);
      btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    }
  }

  function placeCaretAtEnd() {
    try {
      var range = document.createRange();
      range.selectNodeContents(el.dRich);
      range.collapse(false);
      var sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch (e) {}
  }

  function normalizeEditorEmpty() {
    if ((el.dRich.textContent || '').trim() === '' && !el.dRich.querySelector('img')) {
      if (el.dRich.innerHTML !== '' && /^(?:<br\s*\/?>|<div><br\s*\/?><\/div>|<p><br\s*\/?><\/p>|\s)+$/i.test(el.dRich.innerHTML)) {
        el.dRich.innerHTML = '';
      }
    }
  }

  function updateRowNote(item) {
    var row = getRow(item.id);
    if (!row) return;
    var note = row.querySelector('.todo-note');
    if (note) note.hidden = !descHasContent(item.descHtml || '');
  }

  function commitRich(force) {
    var item = findSelected();
    if (!item) return;
    if (!richDirty && !force) return;
    if (richTimer) { clearTimeout(richTimer); richTimer = null; }
    richDirty = false;
    normalizeEditorEmpty();
    if (!item.images) item.images = [];
    var html = sanitizeRichHTML(el.dRich, item);
    var used = richImageIds(html);
    item.images = item.images.filter(function (im) { return !!used[im.id]; });
    item.descHtml = html;
    item.updatedAt = Date.now();
    lastValidHtml = html;
    updateRowNote(item);
    refreshCounter();
    renderStorage();
    if (isDraftItem(item)) restoreIdleStatus();
    else save();
  }
  function flushRichSave() {
    if (richTimer) { clearTimeout(richTimer); richTimer = null; }
    if (richDirty) commitRich(true);
  }
  function onRichInput() {
    var item = findSelected();
    if (!item) return;
    normalizeEditorEmpty();
    var len = refreshCounter();
    if (len > MAX_DESC) {
      el.dRich.innerHTML = lastValidHtml;
      hydrateRich(el.dRich, item);
      placeCaretAtEnd();
      refreshCounter();
      flashCounter();
      toast('描述最多 ' + MAX_DESC + ' 字，超出部分未写入');
      refreshToolbarState();
      return;
    }
    lastValidHtml = el.dRich.innerHTML;
    var html = sanitizeRichHTML(el.dRich, item);
    item.descHtml = html;
    item.updatedAt = Date.now();
    updateRowNote(item);
    richDirty = true;
    refreshToolbarState();
    if (!isDraftItem(item)) setStatus('正在保存…', 'saving');
    if (richTimer) clearTimeout(richTimer);
    richTimer = setTimeout(function () {
      richTimer = null;
      commitRich();
    }, 520);
  }
  function onRichBlur() {
    if (richTimer) { clearTimeout(richTimer); richTimer = null; }
    if (richDirty) commitRich(true);
  }

  function runToolCommand(cmd, value, rtKey) {
    if (!findSelected()) return;
    if (rtKey === 'link' || cmd === 'createLink') { openLinkBar(); return; }
    if (rtKey === 'image' || cmd === 'insertImage') { pickImage(); return; }
    el.dRich.focus();
    try { document.execCommand('styleWithCSS', false, false); } catch (e) {}
    if (cmd === 'formatBlock') {
      var cur = currentBlockTag();
      if (!cur) { try { cur = String(document.queryCommandValue('formatBlock') || '').toUpperCase(); } catch (e2) {} }
      var next = cur === String(value).toUpperCase() ? 'p' : value;
      exec('formatBlock', next);
    } else {
      if (cmd === 'insertUnorderedList' || cmd === 'insertOrderedList') {
        var curBlock = currentBlockTag();
        if (/^(H[1-6]|PRE)$/.test(curBlock)) exec('formatBlock', 'p');
      }
      exec(cmd, value || null);
    }
    onRichInput();
    refreshToolbarState();
  }

  el.rtToolbar.addEventListener('mousedown', function (e) {
    if (e.target.closest && e.target.closest('.tool-btn')) e.preventDefault();
  });
  el.rtToolbar.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('.tool-btn') : null;
    if (!btn) return;
    runToolCommand(btn.getAttribute('data-cmd'), btn.getAttribute('data-value'), btn.getAttribute('data-rt'));
  });

  el.dRich.addEventListener('input', function () {
    normalizeEditorEmpty();
    onRichInput();
  });
  el.dRich.addEventListener('keyup', refreshToolbarState);
  el.dRich.addEventListener('mouseup', refreshToolbarState);
  el.dRich.addEventListener('focus', refreshToolbarState);
  el.dRich.addEventListener('blur', onRichBlur);

  el.dRich.addEventListener('keydown', function (e) {
    if (e.key === 'Tab') {
      e.preventDefault();
      exec(e.shiftKey ? 'outdent' : 'indent', null);
      onRichInput();
      refreshToolbarState();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openLinkBar();
    }
  });

  // 粘贴：图片走压缩管线；HTML 走白名单清洗；纯文本走 insertText
  el.dRich.addEventListener('paste', function (e) {
    if (!findSelected()) return;
    var cd = e.clipboardData;
    if (!cd) return;
    var imgs = [];
    if (cd.items && cd.items.length) {
      for (var i = 0; i < cd.items.length; i++) {
        var it = cd.items[i];
        if (it.kind === 'file' && /^image\//i.test(it.type)) { var f = it.getAsFile(); if (f) imgs.push(f); }
      }
    }
    if (!imgs.length && cd.files && cd.files.length) {
      for (var j = 0; j < cd.files.length; j++) if (/^image\//i.test(cd.files[j].type)) imgs.push(cd.files[j]);
    }
    if (imgs.length) {
      e.preventDefault();
      var sel = window.getSelection();
      if (sel && sel.rangeCount && el.dRich.contains(sel.getRangeAt(0).startContainer)) savedRange = sel.getRangeAt(0).cloneRange();
      addImageFiles(imgs);
      return;
    }
    e.preventDefault();
    var html = cd.getData ? cd.getData('text/html') : '';
    var text = cd.getData ? cd.getData('text/plain') : '';
    var item = findSelected();
    if (html) {
      var clean = sanitizeRichHTML(html, item);
      if (clean) exec('insertHTML', clean);
      else if (text) exec('insertText', text);
    } else if (text) {
      exec('insertText', text);
    }
    onRichInput();
  });

  var selRaf = null;
  document.addEventListener('selectionchange', function () {
    if (selRaf) return;
    selRaf = requestAnimationFrame(function () {
      selRaf = null;
      var sel = window.getSelection();
      if (sel && sel.rangeCount) {
        var r = sel.getRangeAt(0);
        if (el.dRich.contains(r.startContainer) || r.startContainer === el.dRich) savedRange = r.cloneRange();
      }
      if (!el.detailBody.hidden) refreshToolbarState();
    });
  });

  /* 链接插入 */
  function openLinkBar() {
    if (!findSelected()) return;
    var sel = window.getSelection();
    pendingLinkRange = null;
    pendingLinkAnchor = null;
    if (sel && sel.rangeCount && el.dRich.contains(sel.getRangeAt(0).startContainer)) {
      pendingLinkRange = sel.getRangeAt(0).cloneRange();
      pendingLinkAnchor = closestTag(pendingLinkRange.startContainer, 'A', el.dRich);
    }
    el.linkPop.hidden = false;
    el.linkUrl.value = pendingLinkAnchor ? (pendingLinkAnchor.getAttribute('href') || '') : '';
    el.linkUrl.focus();
    el.linkUrl.select();
  }
  function closeLinkBar(refocus) {
    el.linkPop.hidden = true;
    pendingLinkRange = null;
    pendingLinkAnchor = null;
    if (refocus !== false) el.dRich.focus();
  }
  function confirmLink() {
    var item = findSelected();
    if (!item) return;
    var raw = el.linkUrl.value.trim();
    var range = pendingLinkRange;
    var anchor = pendingLinkAnchor;
    if (!raw) {
      closeLinkBar(false);
      el.dRich.focus();
      if (range) {
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        var a = anchor || closestTag(range.startContainer, 'A', el.dRich);
        if (a) exec('unlink');
      }
      onRichInput();
      return;
    }
    var url = raw;
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(url)) url = 'https://' + url;
    if (!safeHref(url)) {
      toast('只支持 http / https / mailto 链接');
      el.linkUrl.focus();
      return;
    }
    closeLinkBar(false);
    el.dRich.focus();
    if (range) {
      try {
        var s = window.getSelection();
        s.removeAllRanges();
        s.addRange(range);
      } catch (e) {}
    }
    if (anchor) {
      anchor.setAttribute('href', url);
      anchor.setAttribute('rel', 'noopener noreferrer');
      anchor.title = url;
    } else if (range && range.collapsed) {
      var link = document.createElement('a');
      link.setAttribute('href', url);
      link.setAttribute('rel', 'noopener noreferrer');
      link.textContent = url;
      range.insertNode(link);
      var r2 = document.createRange();
      r2.setStartAfter(link);
      r2.collapse(true);
      var s2 = window.getSelection();
      s2.removeAllRanges();
      s2.addRange(r2);
    } else {
      exec('createLink', url);
      el.dRich.querySelectorAll('a[href]').forEach(function (a) {
        var h = safeHref(a.getAttribute('href'));
        if (h) { a.setAttribute('href', h); a.setAttribute('rel', 'noopener noreferrer'); a.title = h; }
      });
    }
    onRichInput();
  }

  el.linkApply.addEventListener('click', confirmLink);
  el.linkCancel.addEventListener('click', function () { closeLinkBar(true); });
  el.linkUrl.addEventListener('keydown', function (e) {
    e.stopPropagation();
    if (e.key === 'Enter') { e.preventDefault(); confirmLink(); }
    else if (e.key === 'Escape') { e.preventDefault(); closeLinkBar(true); }
  });

  /* 图片：压缩管线 + 预算校验 + 插入正文 */
  var WEBP_OK = (function () {
    try { return document.createElement('canvas').toDataURL('image/webp').indexOf('data:image/webp') === 0; }
    catch (e) { return false; }
  })();

  function loadImageElement(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { URL.revokeObjectURL(url); resolve(img); };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('图片解码失败')); };
      img.src = url;
    });
  }
  function canvasToBlob(canvas, mime, q) {
    return new Promise(function (resolve, reject) {
      canvas.toBlob(function (b) { b ? resolve(b) : reject(new Error('图片编码失败')); }, mime, q);
    });
  }
  function blobToDataUrl(blob) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(fr.result); };
      fr.onerror = function () { reject(new Error('读取图片失败')); };
      fr.readAsDataURL(blob);
    });
  }

  async function compressImage(file) {
    var src = await loadImageElement(file);
    var mime = WEBP_OK ? 'image/webp' : 'image/jpeg';
    var plan = [
      [MAX_IMG_EDGE, 0.82], [MAX_IMG_EDGE, 0.70], [1280, 0.70], [1280, 0.60],
      [1024, 0.62], [960, 0.55], [800, 0.5]
    ];
    var last = null;
    for (var i = 0; i < plan.length; i++) {
      var maxEdge = plan[i][0], q = plan[i][1];
      var scale = Math.min(1, maxEdge / Math.max(src.naturalWidth || src.width, src.naturalHeight || src.height));
      var w = Math.max(1, Math.round((src.naturalWidth || src.width) * scale));
      var h = Math.max(1, Math.round((src.naturalHeight || src.height) * scale));
      var c = document.createElement('canvas'); c.width = w; c.height = h;
      var x = c.getContext('2d');
      if (mime === 'image/jpeg') { x.fillStyle = '#fff'; x.fillRect(0, 0, w, h); }
      x.imageSmoothingEnabled = true;
      x.imageSmoothingQuality = 'high';
      x.drawImage(src, 0, 0, w, h);
      var blob = await canvasToBlob(c, mime, q);
      last = { blob: blob, w: w, h: h };
      if (blob.size <= MAX_IMG_BYTES) break;
    }
    var dataUrl = await blobToDataUrl(last.blob);
    return {
      id: nextId('i'), name: (file.name || '粘贴的图片').slice(0, 80), mime: mime,
      w: last.w, h: last.h, bytes: last.blob.size, dataUrl: dataUrl, createdAt: Date.now()
    };
  }

  // 把 <img data-img> 插到最近保存的光标位置（没有光标就插到末尾）。
  // 图片是块级元素：从光标处把所在块一分为二，保证块级结构合法，后面永远有可继续输入的块。
  function insertImageIntoRich(im) {
    el.dRich.focus();
    var r = null;
    if (savedRange && el.dRich.contains(savedRange.startContainer)) r = savedRange.cloneRange();
    if (!r) { r = document.createRange(); r.selectNodeContents(el.dRich); r.collapse(false); }
    if (!r.collapsed) r.deleteContents();

    var img = document.createElement('img');
    img.className = 'rt-img';
    img.setAttribute('data-img', im.id);
    img.setAttribute('contenteditable', 'false');
    img.setAttribute('alt', im.name || '图片');
    img.setAttribute('draggable', 'false');
    img.src = im.dataUrl;

    var BLOCKS = { P: 1, H3: 1, BLOCKQUOTE: 1, LI: 1, PRE: 1 };
    var startEl = r.startContainer.nodeType === 1 ? r.startContainer : r.startContainer.parentNode;
    var block = null, n = startEl;
    while (n && n !== el.dRich) { if (n.nodeType === 1 && BLOCKS[n.tagName]) { block = n; break; } n = n.parentNode; }

    var tail = null;
    function makeTail() { var p = document.createElement('p'); p.innerHTML = '<br>'; return p; }
    function placeAfter(ref) { ref.parentNode.insertBefore(img, ref.nextSibling); }

    if (!block) {
      var rootRef = (r.startContainer === el.dRich) ? (el.dRich.childNodes[r.startOffset] || null) : null;
      el.dRich.insertBefore(img, rootRef);
      var nextBlock = img.nextSibling;
      tail = (nextBlock && nextBlock.nodeType === 1 && /^(P|H3|UL|OL|BLOCKQUOTE|PRE|IMG)$/.test(nextBlock.tagName)) ? null : makeTail();
      if (tail) el.dRich.insertBefore(tail, img.nextSibling);
    } else if (block.tagName === 'LI') {
      var listNode = closestTag(block, 'UL', el.dRich) || closestTag(block, 'OL', el.dRich);
      var tailRange = document.createRange();
      tailRange.setStart(r.startContainer, r.startOffset);
      tailRange.setEnd(block, block.childNodes.length);
      var tailFrag = tailRange.extractContents();
      var probe = document.createElement('div'); probe.appendChild(tailFrag.cloneNode(true));
      var tailHasContent = !!(probe.textContent.trim() || probe.querySelector('img'));
      var afterList = null;
      if (tailHasContent || block.nextSibling) {
        afterList = document.createElement(listNode.tagName);
        if (tailHasContent) {
          var afterLi = document.createElement('li');
          afterLi.appendChild(tailFrag);
          afterList.appendChild(afterLi);
        }
        while (block.nextSibling) afterList.appendChild(block.nextSibling);
      }
      if (!block.textContent.trim() && !block.querySelector('img')) block.innerHTML = '<br>';
      listNode.parentNode.insertBefore(img, listNode.nextSibling);
      if (afterList) { listNode.parentNode.insertBefore(afterList, img.nextSibling); tail = afterList.firstChild || null; }
      if (!tail) { tail = makeTail(); img.parentNode.insertBefore(tail, img.nextSibling); }
    } else if (!block.textContent.trim() && !block.querySelector('img')) {
      placeAfter(block);
      block.remove();
      tail = makeTail();
      img.parentNode.insertBefore(tail, img.nextSibling);
    } else {
      var tr = document.createRange();
      tr.setStart(r.startContainer, r.startOffset);
      tr.setEnd(block, block.childNodes.length);
      var frag = tr.extractContents();
      var after = document.createElement(block.tagName);
      after.appendChild(frag);
      var hasTail = !!(after.textContent.trim() || after.querySelector('img'));
      tail = hasTail ? after : makeTail();
      placeAfter(block);
      img.parentNode.insertBefore(tail, img.nextSibling);
    }

    var caretRange = document.createRange();
    if (tail && tail.nodeType === 1) { caretRange.setStart(tail, 0); caretRange.collapse(true); }
    else {
      var nextEl = img.nextSibling;
      if (nextEl && nextEl.nodeType === 1) { caretRange.setStart(nextEl, 0); caretRange.collapse(true); }
      else {
        var t2 = makeTail(); img.parentNode.insertBefore(t2, img.nextSibling);
        caretRange.setStart(t2, 0); caretRange.collapse(true);
      }
    }
    var sel = window.getSelection();
    sel.removeAllRanges(); sel.addRange(caretRange);
    savedRange = caretRange.cloneRange();
  }

  async function addImageFiles(fileList) {
    var item = findSelected();
    if (!item) { setStatus('请先在左侧选择一条待办', 'error'); return; }
    var files = Array.prototype.slice.call(fileList || []);
    files = files.filter(function (f) { return f && /^image\//i.test(f.type || ''); });
    if (!files.length) { setStatus('没有找到可用的图片文件', 'error'); return; }
    if (!item.images) item.images = [];
    processing += 1;
    setStatus('正在处理图片…', 'saving');
    var added = 0, rejected = [];
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (!/^image\/(png|jpeg|webp|gif|bmp|avif)$/i.test(f.type)) { rejected.push((f.name || '图片') + '：不支持的格式'); continue; }
      if (f.size > MAX_ACCEPT_BYTES) { rejected.push((f.name || '图片') + '：原图超过 25MB'); continue; }
      if (item.images.length >= MAX_IMAGES) { rejected.push('单条最多 ' + MAX_IMAGES + ' 张图片'); break; }
      try {
        var im = await compressImage(f);
        var projected = storageBytes() + im.dataUrl.length + 160;
        if (projected > STORAGE_LIMIT - 4096) {
          rejected.push('存储空间不足（还需要 ' + fmtKB(im.dataUrl.length) + '）');
          continue;
        }
        item.images.push(im);
        insertImageIntoRich(im);
        added += 1;
        richDirty = true;
        commitRich(true);
      } catch (e) {
        rejected.push((f.name || '图片') + '：' + ((e && e.message) || '处理失败'));
      }
    }
    processing -= 1;
    renderStorage();
    refreshCounter();
    var row = getRow(item.id);
    if (row) updateRowNote(item);
    if (added) {
      setStatus('已插入 ' + added + ' 张图片');
      setTimeout(function () { if (saveTimer === null) restoreIdleStatus(); }, 1200);
    }
    if (rejected.length) {
      setStatus((added ? '部分图片未添加：' : '添加失败：') + rejected[0], 'error');
      toast(rejected[0]);
    }
  }

  function pickImage() {
    if (!findSelected()) return;
    var sel = window.getSelection();
    savedRange = null;
    if (sel && sel.rangeCount && el.dRich.contains(sel.getRangeAt(0).startContainer)) {
      savedRange = sel.getRangeAt(0).cloneRange();
    }
    el.fileInput.value = '';
    el.fileInput.click();
  }

  el.fileInput.addEventListener('change', function () {
    if (el.fileInput.files && el.fileInput.files.length) addImageFiles(el.fileInput.files);
    el.fileInput.value = '';
  });

  el.detail.addEventListener('dragenter', function (e) {
    if (!findSelected()) return;
    if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) e.preventDefault();
  });
  el.detail.addEventListener('dragover', function (e) {
    if (!findSelected()) return;
    if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) {
      e.preventDefault(); e.dataTransfer.dropEffect = 'copy';
    }
  });
  el.detail.addEventListener('drop', function (e) {
    if (!findSelected()) return;
    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
      e.preventDefault();
      // 拖入的图默认追加到正文末尾；若拖在编辑区内则尊重当前光标
      var inEditor = el.dRich.contains(e.target);
      if (!inEditor) savedRange = null;
      var sel = window.getSelection();
      if (inEditor && sel && sel.rangeCount && el.dRich.contains(sel.getRangeAt(0).startContainer)) savedRange = sel.getRangeAt(0).cloneRange();
      addImageFiles(e.dataTransfer.files);
    }
  });

  // 编辑器内点击：链接交给宿主 openExternal；图片打开灯箱
  el.dRich.addEventListener('click', function (e) {
    var t = e.target;
    if (t && t.tagName === 'A') {
      e.preventDefault();
      var href = safeHref(t.getAttribute('href'));
      if (!href) return;
      if (cn && cn.ui && cn.ui.openExternal) {
        setStatus('正在打开链接…', 'saving');
        cn.ui.openExternal(href).then(function () { setStatus('已在浏览器打开链接'); })
          .catch(function (err) { setStatus('无法打开链接：' + ((err && err.message) || err), 'error'); });
      } else setStatus('链接：' + href);
      return;
    }
    if (t && t.tagName === 'IMG' && t.getAttribute('data-img')) {
      var sel = window.getSelection();
      if (sel) sel.removeAllRanges();
      openLightbox(t.getAttribute('data-img'));
    }
  });

  /* ------------------------------------------------------------------------
     灯箱
     ------------------------------------------------------------------------ */
  function openLightbox(imageId) {
    var item = findSelected();
    if (!item) return;
    var imgs = item.images || [];
    var idx = -1;
    for (var i = 0; i < imgs.length; i++) if (imgs[i].id === imageId) idx = i;
    if (idx < 0) return;
    lightbox.open = true;
    lightbox.imageId = imageId;
    el.lightbox.hidden = false;
    updateLightbox();
    el.lbClose.focus();
  }
  function updateLightbox() {
    var item = findSelected();
    if (!item) { closeLightbox(); return; }
    var imgs = item.images || [];
    var idx = -1;
    for (var i = 0; i < imgs.length; i++) if (imgs[i].id === lightbox.imageId) idx = i;
    if (idx < 0) { closeLightbox(); return; }
    var im = imgs[idx];
    el.lbImg.src = im.dataUrl;
    el.lbImg.alt = im.name || '图片预览';
    el.lbName.textContent = (im.name || '图片') + '  (' + (idx + 1) + ' / ' + imgs.length + ')';
    el.lbSize.textContent = im.w + ' × ' + im.h + ' · ' + fmtKB(im.bytes);
    el.lbPrev.hidden = imgs.length <= 1;
    el.lbNext.hidden = imgs.length <= 1;
  }
  function closeLightbox() {
    lightbox.open = false;
    lightbox.imageId = null;
    el.lightbox.hidden = true;
    el.lbImg.removeAttribute('src');
  }
  function stepLightbox(dir) {
    var item = findSelected();
    if (!item) return;
    var imgs = item.images || [];
    var idx = -1;
    for (var i = 0; i < imgs.length; i++) if (imgs[i].id === lightbox.imageId) idx = i;
    if (idx < 0 || imgs.length < 2) return;
    lightbox.imageId = imgs[(idx + dir + imgs.length) % imgs.length].id;
    updateLightbox();
  }
  function deleteImage(imageId) {
    var item = findSelected();
    if (!item) return;
    item.images = (item.images || []).filter(function (im) { return im.id !== imageId; });
    el.dRich.querySelectorAll('img[data-img]').forEach(function (img) {
      if (img.getAttribute('data-img') === imageId) {
        var p = img.parentNode;
        if (p && p !== el.dRich && p.children.length === 1 && !p.textContent.trim()) p.remove();
        else img.remove();
      }
    });
    item.updatedAt = Date.now();
    richDirty = true;
    commitRich(true);
    lastValidHtml = el.dRich.innerHTML;
    if (lightbox.open) {
      if ((item.images || []).length === 0) closeLightbox();
      else {
        var idx = -1;
        for (var i = 0; i < item.images.length; i++) if (item.images[i].id === lightbox.imageId) idx = i;
        if (idx < 0) lightbox.imageId = item.images[0].id;
        updateLightbox();
      }
    }
  }

  el.lbClose.addEventListener('click', closeLightbox);
  el.lbPrev.addEventListener('click', function () { stepLightbox(-1); });
  el.lbNext.addEventListener('click', function () { stepLightbox(1); });
  el.lbDelete.addEventListener('click', function () { if (lightbox.imageId) deleteImage(lightbox.imageId); });
  el.lightbox.addEventListener('click', function (e) {
    if (e.target === el.lightbox || (e.target.classList && e.target.classList.contains('lb-stage'))) closeLightbox();
  });

  /* ------------------------------------------------------------------------
     存储占用浮层（悬停预览 + 点击固定）
     ------------------------------------------------------------------------ */
  var popPinned = false;
  var popHoverTimer = null;
  var popCloseTimer = null;

  function openStoragePop(pin) {
    if (popHoverTimer) { clearTimeout(popHoverTimer); popHoverTimer = null; }
    if (popCloseTimer) { clearTimeout(popCloseTimer); popCloseTimer = null; }
    if (pin) popPinned = true;
    renderStorage();
    el.storagePop.hidden = false;
    el.storageBtn.setAttribute('aria-expanded', 'true');
  }
  function closeStoragePop(force) {
    if (!force && popPinned) return;
    if (popHoverTimer) { clearTimeout(popHoverTimer); popHoverTimer = null; }
    if (popCloseTimer) { clearTimeout(popCloseTimer); popCloseTimer = null; }
    el.storagePop.hidden = true;
    el.storageBtn.setAttribute('aria-expanded', 'false');
    if (force) popPinned = false;
  }
  el.storageBtn.addEventListener('click', function (e) {
    e.stopPropagation();
    if (el.storagePop.hidden) openStoragePop(true);
    else if (!popPinned) popPinned = true;
    else closeStoragePop(true);
  });
  el.storageWrap.addEventListener('pointerenter', function (e) {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    if (popHoverTimer) clearTimeout(popHoverTimer);
    if (popCloseTimer) clearTimeout(popCloseTimer);
    popHoverTimer = setTimeout(function () {
      popHoverTimer = null;
      if (!popPinned && el.storagePop.hidden) openStoragePop(false);
    }, 140);
  });
  el.storageWrap.addEventListener('pointerleave', function (e) {
    if (e.pointerType && e.pointerType !== 'mouse') return;
    if (popHoverTimer) { clearTimeout(popHoverTimer); popHoverTimer = null; }
    if (popCloseTimer) clearTimeout(popCloseTimer);
    popCloseTimer = setTimeout(function () {
      popCloseTimer = null;
      if (!popPinned) closeStoragePop(true);
    }, 190);
  });
  el.storagePop.addEventListener('click', function (e) { e.stopPropagation(); });
  document.addEventListener('pointerdown', function (e) {
    if (!el.storageWrap.contains(e.target)) closeStoragePop(true);
  });
  document.addEventListener('click', function (e) {
    if (!el.storageWrap.contains(e.target)) closeStoragePop(true);
  });

  /* ------------------------------------------------------------------------
     窄屏详情抽屉
     ------------------------------------------------------------------------ */
  var mqMobile = window.matchMedia('(max-width: 900px)');
  function isMobile() { return mqMobile.matches; }

  function openDetail() {
    document.body.classList.add('detail-open');
    el.detail.classList.add('open');
    el.detail.inert = false;
  }
  function closeDetail() {
    var wasOpen = document.body.classList.contains('detail-open');
    document.body.classList.remove('detail-open');
    el.detail.classList.remove('open');
    if (isMobile()) {
      el.detail.inert = true;
      if (wasOpen && state.selectedId) {
        var row = getRow(state.selectedId);
        var chk = row ? row.querySelector('.check') : null;
        if (chk) chk.focus({ preventScroll: true });
      }
    }
  }
  function syncMobileInert() {
    if (isMobile()) {
      el.detail.inert = !document.body.classList.contains('detail-open');
    } else {
      document.body.classList.remove('detail-open');
      el.detail.classList.remove('open');
      el.detail.inert = false;
    }
  }

  function applyWidth() {
    var narrow = isMobile();
    el.app.classList.toggle('narrow', narrow);
    syncMobileInert();
    if (!narrow && !state.selectedId && state.items.length) {
      state.selectedId = state.items[0].id;
      renderList();
      syncDetail({ reloadEditor: true });
    }
    positionSegThumb();
  }
  window.addEventListener('resize', applyWidth);
  if (cn && cn.on) cn.on('resize', applyWidth);
  if (mqMobile.addEventListener) mqMobile.addEventListener('change', applyWidth);
  else if (mqMobile.addListener) mqMobile.addListener(applyWidth);

  /* ------------------------------------------------------------------------
     事件绑定
     ------------------------------------------------------------------------ */
  el.form.addEventListener('submit', function (e) {
    e.preventDefault();
    el.form.classList.remove('is-shake');
    if (addTodo(el.input.value)) el.input.value = '';
    else if (!el.input.value.trim()) {
      void el.form.offsetWidth;
      el.form.classList.add('is-shake');
    }
    el.input.focus();
  });
  el.input.addEventListener('input', function () {
    syncDraftText(el.input.value);
  });
  el.input.addEventListener('focus', function () {
    if (el.input.value.trim() && !draftPreview) enterDraftPreview();
  });
  el.input.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      if (el.input.value) {
        el.input.value = '';
        exitDraftPreview();
      } else el.input.blur();
    }
  });

  el.filterTabs.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('.seg-btn') : null;
    if (!btn) return;
    setFilter(btn.getAttribute('data-filter'));
  });
  el.filterTabs.addEventListener('keydown', function (e) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    var idx = el.filters.indexOf(document.activeElement);
    if (idx < 0) return;
    e.preventDefault();
    var next = el.filters[(idx + (e.key === 'ArrowRight' ? 1 : -1) + el.filters.length) % el.filters.length];
    next.focus();
    setFilter(next.getAttribute('data-filter'));
  });

  el.clearDone.addEventListener('click', clearDone);

  el.list.addEventListener('click', function (e) {
    if (suppressClick) return;
    var target = e.target;
    if (!target.closest) return;
    var li = target.closest('.todo-item');
    if (!li) return;
    var id = li.getAttribute('data-id');
    if (target.closest('.drag-handle')) return;
    if (target.closest('.todo-edit')) return;
    if (target.closest('.check')) { toggleTodo(id); return; }
    if (target.closest('.edit-btn')) { startInlineEdit(id); return; }
    if (target.closest('.delete-btn')) { deleteTodo(id); return; }
    setActive(id, true);
  });
  el.list.addEventListener('dblclick', function (e) {
    var target = e.target;
    if (!target.closest) return;
    if (target.closest('.todo-edit') || target.closest('.drag-handle') || target.closest('.check') || target.closest('.icon-btn')) return;
    var li = target.closest('.todo-item');
    if (li) startInlineEdit(li.getAttribute('data-id'));
  });
  el.list.addEventListener('pointerdown', function (e) {
    var target = e.target;
    if (!target || !target.closest) return;
    var li = target.closest('.todo-item');
    if (!li) return;
    var handle = target.closest('.drag-handle');
    if (!handle) {
      // 触屏保留「只从握把拖」以免和列表滚动冲突；鼠标 / 触控笔整行可拖
      if (e.pointerType === 'touch') return;
      if (target.closest('.check, .todo-actions, .icon-btn, .todo-edit, button, input, a, select, textarea')) return;
    }
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.isPrimary === false) return;
    if (handle) e.preventDefault();
    if (drag) return;
    drag = {
      li: li, id: li.getAttribute('data-id'), pointerId: e.pointerId,
      startX: e.clientX, startY: e.clientY, active: false, ghost: null, grabOffset: 0
    };
    window.addEventListener('pointermove', onDragMove, { passive: false });
    window.addEventListener('pointerup', onDragEnd);
    window.addEventListener('pointercancel', onDragEnd);
  });
  el.list.addEventListener('keydown', function (e) {
    var handle = e.target.closest ? e.target.closest('.drag-handle') : null;
    if (!handle) return;
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    var li = handle.closest('.todo-item');
    if (li) moveByKeyboard(li.getAttribute('data-id'), e.key === 'ArrowUp' ? -1 : 1);
  });

  el.detailBackdrop.addEventListener('click', closeDetail);
  el.dClose.addEventListener('click', closeDetail);
  el.detailToggleDone.addEventListener('click', function () {
    if (isDraftActive()) return;
    if (state.selectedId) toggleTodo(state.selectedId);
  });
  el.dDelete.addEventListener('click', function () {
    if (isDraftActive()) return;
    if (state.selectedId) deleteTodo(state.selectedId);
  });
  el.emptyNewBtn.addEventListener('click', function () {
    if (isMobile()) closeDetail();
    el.input.focus();
  });

  /* 键盘 */
  document.addEventListener('keydown', function (e) {
    if (lightbox.open) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeLightbox(); }
      else if (e.key === 'ArrowLeft') { e.preventDefault(); stepLightbox(-1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); stepLightbox(1); }
      return;
    }
    if (e.key === 'Escape') {
      if (!el.storagePop.hidden) { e.preventDefault(); closeStoragePop(true); el.storageBtn.focus(); return; }
      if (!el.linkPop.hidden) { e.preventDefault(); closeLinkBar(true); return; }
      if (isMobile() && document.body.classList.contains('detail-open')) { e.preventDefault(); closeDetail(); return; }
    }
    if (e.defaultPrevented) return;
    var t = e.target;
    var tag = t && t.tagName ? t.tagName : '';
    var typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || !!(t && t.isContentEditable) || !!editingId;
    if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && (e.key === 'n' || e.key === 'N' || e.key === '/')) {
      e.preventDefault();
      if (isMobile() && document.body.classList.contains('detail-open')) closeDetail();
      el.input.focus();
      return;
    }
    if (!typing && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && !(t && t.classList && t.classList.contains('drag-handle'))) {
      var vis = visibleItems();
      if (!vis.length) return;
      e.preventDefault();
      var idx = -1;
      for (var i = 0; i < vis.length; i++) if (vis[i].id === state.selectedId) idx = i;
      idx = e.key === 'ArrowDown' ? Math.min(vis.length - 1, idx + 1) : Math.max(0, idx - 1);
      setActive(vis[idx].id, true);
      var row = getRow(vis[idx].id);
      if (row && row.scrollIntoView && !isMobile()) {
        try { row.scrollIntoView({ block: 'nearest' }); } catch (err) {}
      }
    }
  });

  window.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') {
      if (richDirty) flushRichSave();
      else if (saveTimer) flushSave();
    }
  });

  /* ------------------------------------------------------------------------
     主题：沙箱 iframe 不继承宿主的 color-scheme，按 --bg 亮度自己设一份
     ------------------------------------------------------------------------ */
  function parseColor(v) {
    if (!v) return null;
    var s = v.trim();
    var m = /^#([0-9a-f]{3,8})$/i.exec(s);
    if (m) {
      var h = m[1];
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      if (h.length < 6) return null;
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    m = /^rgba?\(([^)]+)\)$/i.exec(s);
    if (m) {
      var parts = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      if (parts.length >= 3 && parts.slice(0, 3).every(function (n) { return isFinite(n); })) return [parts[0], parts[1], parts[2]];
    }
    return null;
  }
  function applyColorScheme() {
    var root = document.documentElement;
    var rgb = parseColor(getComputedStyle(root).getPropertyValue('--bg'));
    var scheme;
    if (rgb) {
      var lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
      scheme = lum < 0.45 ? 'dark' : 'light';
    } else {
      scheme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    if (root.style.colorScheme !== scheme) root.style.colorScheme = scheme;
    if (root.getAttribute('data-theme') !== scheme) root.setAttribute('data-theme', scheme);
  }
  if (window.MutationObserver) {
    new MutationObserver(function () {
      applyColorScheme();
      positionSegThumb();
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
  }

  /* ------------------------------------------------------------------------
     启动
     ------------------------------------------------------------------------ */
  function normalizeItem(it) {
    var text = typeof it.text === 'string' ? it.text.slice(0, MAX_TEXT) : '';
    if (!text.trim()) return null;
    var images = Array.isArray(it.images) ? it.images.filter(function (im) {
      return im && typeof im.id === 'string' && typeof im.dataUrl === 'string' && /^data:image\//.test(im.dataUrl);
    }).slice(0, MAX_IMAGES).map(function (im) {
      return {
        id: im.id, name: String(im.name || '图片').slice(0, 80), mime: String(im.mime || 'image/webp'),
        w: Number(im.w) || 0, h: Number(im.h) || 0, bytes: Number(im.bytes) || 0,
        dataUrl: im.dataUrl, createdAt: Number(im.createdAt) || Date.now()
      };
    }) : [];
    var item = {
      id: typeof it.id === 'string' && it.id ? it.id : nextId('t'),
      text: text, done: !!it.done,
      createdAt: Number(it.createdAt) || Date.now(),
      updatedAt: Number(it.updatedAt) || Number(it.createdAt) || Date.now(),
      images: images
    };
    var rawHtml = typeof it.descHtml === 'string' ? it.descHtml : (typeof it.desc === 'string' ? plainToRichHTML(it.desc) : '');
    item.descHtml = rawHtml ? sanitizeRichHTML(rawHtml, item) : '';
    return item;
  }

  function finishLoad(items, filter, activeId, shouldUpgrade) {
    state.items = items;
    state.filter = normalizeFilter(filter);
    state.selectedId = activeId && findItem(activeId) ? activeId : (state.items.length ? state.items[0].id : null);
    ensureActiveVisible();
    loaded = true;
    el.input.disabled = false;
    el.addBtn.disabled = false;
    renderToday();
    renderAll();
    syncMobileInert();
    setStatus('已就绪');
    requestAnimationFrame(positionSegThumb);
    setTimeout(positionSegThumb, 150);
    setTimeout(positionSegThumb, 600);
    if (shouldUpgrade) save();
    try { el.input.focus({ preventScroll: true }); } catch (e) { el.input.focus(); }
    requestAnimationFrame(function () {
      if (document.activeElement !== el.input) {
        try { el.input.focus({ preventScroll: true }); } catch (e) { el.input.focus(); }
      }
    });
  }

  function boot() {
    applyWidth();
    applyColorScheme();
    renderToday();
    if (!cn) {
      el.input.disabled = true;
      el.addBtn.disabled = true;
      setStatus('没有加载到插件 SDK，界面只能离线查看', 'error');
      return;
    }
    setStatus('正在读取…', 'saving');
    cn.ready().then(function () {
      document.documentElement.dataset.cnHost = '1';
      applyColorScheme();
      return cn.storage.get();
    }).then(function (data) {
      var items = [];
      var wasV1 = false;
      if (data && Array.isArray(data.items)) {
        if (data.version !== 2) wasV1 = true;
        data.items.forEach(function (it) {
          var n = normalizeItem(it);
          if (n) items.push(n);
        });
      }
      finishLoad(items.slice(0, MAX_ITEMS), data && data.filter, data && data.activeId, wasV1);
    }).catch(function (e) {
      el.input.disabled = true;
      el.addBtn.disabled = true;
      setStatus('读取失败：' + ((e && e.message) || e) + '（为避免覆盖已有数据，暂时不能编辑）', 'error');
    });
  }

  if (window.ResizeObserver) {
    try { new ResizeObserver(function () { positionSegThumb(); }).observe(el.filterTabs); } catch (e) {}
  }
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () { positionSegThumb(); }).catch(function () {});
  }

  boot();
})();
