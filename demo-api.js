/* صيدلية عطا — نسخة تجريبية ثابتة.
   تشغيل النظام من غير سيرفر: كل نداءات /api بتتنفذ هنا في المتصفح
   على بيانات تجريبية محفوظة، والتغييرات بتتحفظ في localStorage. */
(function () {
  'use strict';
  var FIX = window.__DEMO_FIXTURES__ || {};
  var LOGINS = window.__DEMO_LOGINS__ || {};
  var KEY = 'atta_demo_v1';
  var origFetch = window.fetch.bind(window);

  var state = { session: null, added: {}, updated: {}, removed: {}, extra: {} };
  try {
    var saved = localStorage.getItem(KEY);
    if (saved) state = Object.assign(state, JSON.parse(saved));
  } catch (e) { /* التخزين مقفول */ }

  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ممتلئ أو مقفول */ }
  }
  function clone(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
  function now() {
    var d = new Date();
    var p = function (n) { return String(n).padStart(2, '0'); };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }
  function today() { return now().slice(0, 10); }

  var debugMisses = [];

  function fixture(method, path) {
    return FIX[method + ' ' + path];
  }

  function body(key) {
    if (!key) return null;
    var f = fixture(key.split(' ')[0], key.split(' ').slice(1).join(' '));
    return f ? f.body : null;
  }

  /* ---------- طبقة البيانات: نسخة أساسية + إضافات/تعديلات/حذف ---------- */
  function listIds(path) {
    return state.added[path] || [];
  }

  function applyOverlay(path, value) {
    var added = state.added[path] || [];
    var updated = state.updated[path] || {};
    var removed = state.removed[path] || [];
    function walk(node) {
      if (!node || typeof node !== 'object') return node;
      if (Array.isArray(node)) {
        var out = [];
        node.forEach(function (item) {
          if (item && typeof item === 'object' && item.id !== undefined) {
            if (removed.indexOf(item.id) >= 0) return;
            out.push(updated[item.id] ? Object.assign({}, item, updated[item.id]) : item);
          } else out.push(item);
        });
        added.forEach(function (item) { out.push(updated[item.id] ? Object.assign({}, item, updated[item.id]) : item); });
        return out;
      }
      var copy = {};
      Object.keys(node).forEach(function (k) { copy[k] = walk(node[k]); });
      return copy;
    }
    return walk(clone(value));
  }

  function addItem(path, item) {
    (state.added[path] = state.added[path] || []).unshift(item);
    save();
  }
  function updateItem(path, id, patch) {
    state.updated[path] = state.updated[path] || {};
    state.updated[path][id] = Object.assign({}, state.updated[path][id] || {}, patch);
    save();
  }
  function removeItem(path, id) {
    var added = state.added[path] || [];
    var idx = added.findIndex(function (x) { return String(x.id) === String(id); });
    if (idx >= 0) added.splice(idx, 1);
    else (state.removed[path] = state.removed[path] || []).push(id);
    save();
  }

  function all(path) {
    var base = body(path);
    if (!base) return [];
    var data = applyOverlay(path, base);
    if (Array.isArray(data)) return data;
    if (Array.isArray(data.items)) return data.items;
    return [];
  }

  function nextId(path) {
    var items = all(path);
    var max = 0;
    items.forEach(function (x) { if (Number(x.id) > max) max = Number(x.id); });
    return max + 1;
  }

  /* ---------- بحث وتقسيم صفحات ---------- */
  function filterList(data, params) {
    if (!data || typeof data !== 'object') return data;
    var arr = Array.isArray(data) ? data : data.items;
    if (!Array.isArray(arr)) return data;
    var q = (params.get('search') || params.get('q') || '').trim();
    var out = arr;
    if (q) {
      var low = q.toLowerCase();
      out = out.filter(function (item) {
        return Object.keys(item).some(function (k) {
          var v = item[k];
          return (typeof v === 'string' || typeof v === 'number') && String(v).toLowerCase().indexOf(low) >= 0;
        });
      });
    }
    if (Array.isArray(data)) return out;
    var copy = Object.assign({}, data, { items: out });
    if (copy.total !== undefined) copy.total = out.length;
    if (copy.count !== undefined) copy.count = out.length;
    return copy;
  }

  /* ---------- المستخدمون ---------- */
  function userPayload(username) {
    if (LOGINS[username]) return LOGINS[username].user;
    var me = body('GET /api/auth/me');
    return me ? me.user : null;
  }

  function requireUser() {
    if (!state.session) {
      return { status: 401, body: { error: 'غير مسجل الدخول' } };
    }
    return null;
  }

  /* ---------- نقطة البيع ---------- */
  function createSale(payload) {
    var products = all('GET /api/products');
    var cust = payload.customer_id ? all('GET /api/customers').filter(function (c) { return String(c.id) === String(payload.customer_id); })[0] : null;
    var items = [];
    var subtotal = 0;
    (payload.items || []).forEach(function (line) {
      var p = products.filter(function (x) { return String(x.id) === String(line.product_id); })[0];
      if (!p) return;
      var qty = Number(line.quantity) || 0;
      var lineTotal = Number((p.price * qty).toFixed(2));
      subtotal += lineTotal;
      items.push({
        id: 900000 + items.length,
        sale_id: 0,
        product_id: p.id,
        product_name: p.name,
        quantity: qty,
        unit_price: p.price,
        line_total: lineTotal,
        unit: p.unit,
      });
      updateItem('GET /api/products', p.id, { stock: Math.max(0, Number(p.stock || 0) - qty) });
    });
    var discount = Number(payload.discount || 0);
    var tax = 0;
    var total = Number((subtotal - discount + tax).toFixed(2));
    var paid = payload.paid === undefined || payload.paid === null ? total : Number(payload.paid);
    var id = nextId('GET /api/sales');
    var lastNo = 0;
    all('GET /api/sales').forEach(function (s) {
      var n = parseInt(String(s.invoice_no || '').replace(/\D+/g, ''), 10);
      if (n > lastNo) lastNo = n;
    });
    var sale = {
      id: id,
      invoice_no: 'ATT-' + String(lastNo + 1).padStart(6, '0'),
      customer_id: cust ? cust.id : null,
      user_id: state.session ? state.session.id : 1,
      user_name: state.session ? state.session.name : 'مدير',
      shift_id: null,
      subtotal: subtotal,
      discount: discount,
      tax: tax,
      total: total,
      paid: paid,
      change_due: Math.max(0, Number((paid - total).toFixed(2))),
      payment_method: payload.payment_method || 'cash',
      status: 'completed',
      note: null,
      created_at: now(),
      customer_name: cust ? cust.name : null,
      customer_phone: cust ? cust.phone : null,
      items_count: items.length,
      returns_count: 0,
    };
    items.forEach(function (it) { it.sale_id = id; });
    addItem('GET /api/sales', sale);
    return { sale: sale, items: items, warnings: [] };
  }

  /* ---------- راوتر ---------- */
  function handle(method, url, payload) {
    var path = url.pathname.replace(/\/+$/, '') || '/';
    var params = url.searchParams;
    var key = method + ' ' + path;

    /* --- الجلسة --- */
    if (method === 'POST' && path === '/api/auth/login') {
      var u = String((payload || {}).username || '').trim();
      var p = String((payload || {}).password || '');
      var accounts = { admin: 'admin123', mona: 'mona1234', karim: 'karim123', hassan: 'hassan123' };
      if (accounts[u] && accounts[u] === p) {
        state.session = userPayload(u);
        save();
        return { status: 200, body: { user: state.session } };
      }
      return { status: 401, body: { error: 'اسم المستخدم أو كلمة المرور غير صحيحة' } };
    }
    if (method === 'POST' && path === '/api/auth/logout') {
      state.session = null;
      save();
      return { status: 200, body: { ok: true } };
    }
    if (path === '/api/auth/me') {
      if (!state.session) return { status: 401, body: { error: 'غير مسجل الدخول' } };
      return { status: 200, body: { user: state.session } };
    }
    if (method === 'POST' && path === '/api/auth/change-password') {
      return { status: 200, body: { ok: true } };
    }

    /* --- نقطة البيع --- */
    if (method === 'POST' && path === '/api/sales') {
      return { status: 201, body: createSale(payload || {}) };
    }

    /* --- إعادة ضبط النسخة التجريبية --- */
    if (method === 'POST' && path === '/api/admin/reset-demo') {
      state.added = {}; state.updated = {}; state.removed = {};
      save();
      return { status: 200, body: { ok: true } };
    }

    /* --- تنبيهات وإشعارات --- */
    if (method === 'POST' && path === '/api/alerts/dismiss') {
      return { status: 200, body: { ok: true } };
    }
    if (method === 'POST' && path === '/api/notifications/read-all') {
      var nf = fixture('GET', '/api/notifications');
      if (nf && nf.body) nf.body = { unread: 0, items: [] };
      return { status: 200, body: { ok: true } };
    }
    if (method === 'POST' && path === '/api/shifts/open') {
      var shift = { id: 1, user_id: state.session ? state.session.id : 1, user_name: state.session ? state.session.name : 'مدير', opened_at: now(), closed_at: null, opening: Number((payload || {}).opening || 0), sales_total: 0, status: 'open' };
      state.extra.shift = shift;
      save();
      return { status: 200, body: { shift: shift } };
    }
    if (method === 'POST' && path === '/api/shifts/close') {
      state.extra.shift = null;
      save();
      return { status: 200, body: { ok: true } };
    }
    if (path === '/api/shifts/current') {
      return { status: 200, body: { shift: state.extra.shift || null } };
    }

    /* --- إنشاء/تعديل/حذف عام على المجموعات --- */
    var collections = {
      '/api/products': 'GET /api/products',
      '/api/customers': 'GET /api/customers',
      '/api/suppliers': 'GET /api/suppliers',
      '/api/categories': 'GET /api/categories',
      '/api/expenses': 'GET /api/expenses',
      '/api/offers': 'GET /api/offers',
      '/api/users': 'GET /api/users',
      '/api/batches': 'GET /api/batches',
      '/api/purchases': 'GET /api/purchases',
      '/api/returns': 'GET /api/returns',
      '/api/held-carts': 'GET /api/held-carts',
      '/api/cash-movements': 'GET /api/cash-movements',
      '/api/closings': 'GET /api/closings',
    };
    var segs = path.split('/').filter(Boolean);       // ['api','products', '12']
    var collKey = '/' + segs.slice(0, 2).join('/');
    var idPart = segs[2];
    var collFixture = collections[collKey];

    if (collFixture) {
      if (method === 'POST' && !idPart) {
        var item = Object.assign({}, payload || {});
        item.id = nextId(collFixture);
        if (!item.created_at) item.created_at = now();
        if (collKey === '/api/products') {
          item.stock = item.stock || 0;
          item.active = item.active === undefined ? 1 : item.active;
        }
        if (collKey === '/api/batches' && item.product_id) {
          var prod = all('GET /api/products').filter(function (x) { return String(x.id) === String(item.product_id); })[0];
          if (prod) { item.product_name = prod.name; item.price = prod.price; }
        }
        addItem(collFixture, item);
        return { status: 201, body: collKey === '/api/held-carts' ? item : Object.assign({}, item) };
      }
      if ((method === 'PUT' || method === 'PATCH') && idPart) {
        var patch = payload || {};
        updateItem(collFixture, idPart, patch);
        var merged = all(collFixture).filter(function (x) { return String(x.id) === String(idPart); })[0] || patch;
        return { status: 200, body: merged };
      }
      if (method === 'DELETE' && idPart) {
        removeItem(collFixture, idPart);
        return { status: 200, body: { ok: true } };
      }
      if (method === 'POST' && idPart) {
        /* إجراء فرعي مثل /api/batches/12/destroy */
        return { status: 200, body: { ok: true } };
      }
    }

    /* --- إجراءات المخزون والمشتريات --- */
    if (method === 'POST' && (path === '/api/inventory/adjust' || path === '/api/inventory/movements')) {
      var adj = payload || {};
      if (adj.product_id && adj.quantity) {
        var pr = all('GET /api/products').filter(function (x) { return String(x.id) === String(adj.product_id); })[0];
        if (pr) updateItem('GET /api/products', pr.id, { stock: Math.max(0, Number(pr.stock || 0) + Number(adj.quantity)) });
      }
      return { status: 200, body: { ok: true } };
    }
    if (method === 'POST' && path === '/api/purchases/from-low-stock') {
      return { status: 200, body: { items: [] } };
    }
    if (method === 'POST' && path === '/api/products/bulk-price') {
      return { status: 200, body: { updated: 0 } };
    }
    if (method === 'POST' && path === '/api/products/bulk-price/preview') {
      return { status: 200, body: { items: [] } };
    }

    /* --- قراءة --- */
    if (method === 'GET') {
      var exact = fixture('GET', path);
      if (exact) {
        var b = applyOverlay('GET ' + path, exact.body);
        return { status: exact.status, body: filterList(b, params) };
      }
      /* نمط: /api/products/24 يطابق أي معرّف */
      var keys = Object.keys(FIX);
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        if (k.indexOf('GET ') !== 0) continue;
        var kp = k.slice(4);
        if (kp.indexOf('/:') >= 0) continue;
        var re = new RegExp('^' + kp.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\/\d+/g, '/\\d+') + '$');
        if (re.test(path)) {
          var fb = applyOverlay(k, FIX[k].body);
          /* لو العنصر المطلوب مش موجود في النسخة التجريبية نرجّع أول عنصر */
          if (fb && typeof fb === 'object' && !Array.isArray(fb)) {
            var wantId = Number(path.split('/').pop());
            var listKey = 'GET ' + path.split('/').slice(0, -1).join('/');
            if (!isNaN(wantId) && body(listKey)) {
              var found = all(listKey).filter(function (x) { return String(x.id) === String(wantId); })[0];
              if (found) {
                var out = Object.assign({}, fb);
                Object.keys(found).forEach(function (kk) { if (out[kk] === undefined || typeof found[kk] !== 'object') out[kk] = found[kk]; });
                return { status: 200, body: out };
              }
            }
          }
          return { status: FIX[k].status, body: filterList(fb, params) };
        }
      }
      debugMisses.push('GET ' + path);
      return { status: 200, body: { items: [] } };
    }

    debugMisses.push(method + ' ' + path);
    return { status: 200, body: { ok: true } };
  }

  /* ---------- اعتراض fetch ---------- */
  window.fetch = function (input, init) {
    var rawUrl = typeof input === 'string' ? input : (input && input.url) || '';
    var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var url;
    try { url = new URL(rawUrl, location.href); } catch (e) { return origFetch(input, init); }
    if (url.origin !== location.origin) return origFetch(input, init);
    if (!/^\/api(\/|$)/.test(url.pathname)) return origFetch(input, init);
    var payload = null;
    if (init && init.body && typeof init.body === 'string') {
      try { payload = JSON.parse(init.body); } catch (e) { payload = null; }
    }
    var result;
    try {
      result = handle(method, url, payload);
    } catch (err) {
      if (window.console) console.error('[demo]', method, url.pathname, err);
      result = { status: 500, body: { error: 'خطأ في النسخة التجريبية' } };
    }
    return Promise.resolve(new Response(JSON.stringify(result.body === undefined ? {} : result.body), {
      status: result.status,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    }));
  };

  /* لوحة تشخيص: افتح ?debug=1 */
  if (/[?&]debug=1/.test(location.search)) {
    window.__demoDebug = function () {
      return { misses: debugMisses, session: state.session, added: Object.keys(state.added) };
    };
    setTimeout(function () {
      var box = document.createElement('div');
      box.style.cssText = 'position:fixed;bottom:8px;left:8px;z-index:99999;background:#111;color:#0f0;font:11px monospace;padding:6px;max-height:40vh;overflow:auto;direction:ltr';
      box.textContent = 'demo api · misses: ' + debugMisses.length;
      document.body.appendChild(box);
    }, 1500);
  }

  window.__demoReset = function () {
    state = { session: null, added: {}, updated: {}, removed: {}, extra: {} };
    save();
    location.reload();
  };
})();
