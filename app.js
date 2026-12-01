(function () {
  'use strict';
  const { kv, fetchSeries, computeReturns, evaluateAlert, isTriggered } = self.SW;

  const DEFAULT_SYMBOLS = [
    'ARM', 'GOOG', 'META', 'MSFT', 'MU', 'NVDA', 'RIVN', 'TSLA',
    'IBIT', 'SPMO', 'VDE', 'VGT', 'VOO',
    'FBCGX', 'FXAIX', 'PREIX', 'VFIAX',
  ];
  const STALE_MS = 15 * 60 * 1000;   // re-download a ticker if its data is older than this
  const PER_MINUTE = 8;              // Twelve Data free plan: 8 requests per minute

  const state = {
    apiKey: '',
    symbols: [],
    alerts: {},
    cache: {},      // SYM -> { at: ms, vals: [...] }
    errors: {},     // SYM -> message
    sort: { key: null, dir: 1 },
    loading: false,
  };

  const $ = id => document.getElementById(id);
  const rowsEl = $('rows');
  const statusEl = $('status');

  // ---------- Formatting ----------
  function fmtPrice(n) {
    if (n == null) return '—';
    return n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtPct(n) {
    if (n == null) return '<span class="na">—</span>';
    const cls = n > 0 ? 'up' : n < 0 ? 'down' : '';
    const sign = '';
    const digits = Math.abs(n) >= 100 ? 0 : 1;
    return '<span class="' + cls + '">' + sign + n.toFixed(digits) + '%</span>';
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  // ---------- Rendering ----------
  function rowData() {
    return state.symbols.map(sym => {
      const c = state.cache[sym];
      const r = c ? computeReturns(c.vals) : null;
      return Object.assign({ sym }, r || {});
    });
  }

  function render() {
    let rows = rowData();
    const { key, dir } = state.sort;
    if (key) {
      rows = rows.slice().sort((a, b) => {
        const x = a[key], y = b[key];
        if (key === 'sym') return x.localeCompare(y) * dir;
        if (x == null) return 1;
        if (y == null) return -1;
        return (x - y) * dir;
      });
    }
    document.querySelectorAll('th').forEach(th => {
      th.classList.toggle('sorted', th.dataset.key === key);
    });

    if (!rows.length) {
      rowsEl.innerHTML = '<tr><td colspan="8" class="empty">Your watchlist is empty. Add a ticker below.</td></tr>';
      return;
    }

    const triggered = [];
    rowsEl.innerHTML = rows.map(r => {
      const a = state.alerts[r.sym];
      const hasAlert = a && (a.above != null || a.below != null);
      const hit = isTriggered(state.alerts, r.sym, r.price);
      if (hit) triggered.push(r.sym);
      const err = state.errors[r.sym];
      const cells = err && r.price == null
        ? '<td colspan="7" class="err">' + esc(err) + '</td>'
        : '<td class="pcol">' + fmtPrice(r.price) + '</td>'
          + ['r1d', 'r5d', 'r1m', 'r6m', 'rytd', 'r1y'].map(k => '<td>' + fmtPct(r[k]) + '</td>').join('');
      return '<tr data-sym="' + esc(r.sym) + '"' + (hit ? ' class="triggered"' : '') + '>'
        + '<td><span class="sym">' + esc(r.sym) + '</span>' + (hasAlert ? '<span class="bell">🔔</span>' : '')
        + (r.price != null ? '<span class="sub">' + fmtPrice(r.price) + '</span>' : '') + '</td>'
        + cells + '</tr>';
    }).join('');

    const banner = $('alertBanner');
    if (triggered.length) {
      banner.style.display = 'block';
      banner.textContent = '🔔 Alert level reached: ' + triggered.join(', ');
    } else {
      banner.style.display = 'none';
    }
  }

  function setStatus(text) { statusEl.textContent = text; }

  function lastUpdatedText() {
    const times = state.symbols.map(s => state.cache[s] && state.cache[s].at).filter(Boolean);
    if (!times.length) return state.apiKey ? '' : 'Add your Twelve Data API key in Settings ⚙ to load prices.';
    const t = new Date(Math.min(...times));
    return 'Updated ' + t.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  // ---------- Downloading ----------
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const recent = []; // timestamps of recent requests, for the per-minute limit

  async function throttle() {
    for (;;) {
      const now = Date.now();
      while (recent.length && now - recent[0] > 61000) recent.shift();
      if (recent.length < PER_MINUTE) { recent.push(now); return; }
      const wait = 61000 - (now - recent[0]);
      await sleep(Math.max(wait, 500));
    }
  }

  async function loadOne(sym) {
    for (let attempt = 0; attempt < 2; attempt++) {
      await throttle();
      try {
        const vals = await fetchSeries(sym, state.apiKey, 300);
        state.cache[sym] = { at: Date.now(), vals };
        delete state.errors[sym];
        return;
      } catch (e) {
        if (e.code === 429 && attempt === 0) {        // over the limit: wait a minute and retry once
          setStatus('Waiting for the free plan\'s per-minute limit…');
          await sleep(61000);
          continue;
        }
        state.errors[sym] = e.code === 401 ? 'API key not accepted — check Settings'
          : (e.message || 'Could not load').slice(0, 120);
        return;
      }
    }
  }

  async function refresh(force) {
    if (state.loading) return;
    if (!state.apiKey) { setStatus(lastUpdatedText()); return; }
    const todo = state.symbols.filter(s => force || !state.cache[s] || Date.now() - state.cache[s].at > STALE_MS);
    if (!todo.length) { setStatus(lastUpdatedText()); return; }

    state.loading = true;
    $('refreshBtn').disabled = true;
    let done = 0;
    for (const sym of todo) {
      const eta = todo.length - done > PER_MINUTE ? ' (about ' + Math.ceil((todo.length - done) / PER_MINUTE) + ' min)' : '';
      setStatus('Loading ' + (done + 1) + ' of ' + todo.length + '…' + eta);
      await loadOne(sym);
      done++;
      render();
    }
    await kv.set('cache', state.cache);
    await checkAlerts();
    state.loading = false;
    $('refreshBtn').disabled = false;
    const errs = todo.filter(s => state.errors[s]);
    setStatus(lastUpdatedText() + (errs.length ? ' · No data for ' + errs.join(', ') : ''));
  }

  // ---------- Alerts ----------
  async function notify(msg) {
    if (!('Notification' in self) || Notification.permission !== 'granted') return;
    try {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification('Stock alert', { body: msg, icon: 'icon-192.png', badge: 'icon-192.png', tag: msg });
    } catch (e) { /* notifications unavailable */ }
  }

  async function checkAlerts() {
    let changed = false;
    for (const sym of Object.keys(state.alerts)) {
      const c = state.cache[sym];
      if (!c || !c.vals.length) continue;
      const before = JSON.stringify(state.alerts[sym]);
      const msgs = evaluateAlert(state.alerts, sym, c.vals[0].c);
      if (JSON.stringify(state.alerts[sym]) !== before) changed = true;
      for (const m of msgs) await notify(m);
    }
    if (changed) await kv.set('alerts', state.alerts);
    render();
  }

  // ---------- Stock dialog ----------
  let currentSym = null;
  function openSymbol(sym) {
    currentSym = sym;
    const c = state.cache[sym];
    const r = c ? computeReturns(c.vals) : null;
    $('symTitle').textContent = sym;
    $('symInfo').textContent = r
      ? '$' + fmtPrice(r.price) + ' · closing price for ' + new Date(r.date + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
      : (state.errors[sym] || 'No price loaded yet');
    const a = state.alerts[sym] || {};
    $('alertAbove').value = a.above != null ? a.above : '';
    $('alertBelow').value = a.below != null ? a.below : '';
    $('symDialog').showModal();
  }

  $('symDialog').addEventListener('close', async () => {
    if ($('symDialog').returnValue !== 'save' || !currentSym) return;
    const num = v => (v === '' || isNaN(Number(v)) ? null : Number(v));
    const above = num($('alertAbove').value);
    const below = num($('alertBelow').value);
    if (above == null && below == null) {
      delete state.alerts[currentSym];
    } else {
      state.alerts[currentSym] = { above, below, firedAbove: false, firedBelow: false };
      if ('Notification' in self && Notification.permission === 'default') setStatus('Tip: turn on notifications in Settings ⚙');
    }
    await kv.set('alerts', state.alerts);
    await checkAlerts();
  });

  $('removeBtn').addEventListener('click', async () => {
    if (!currentSym || !confirm('Remove ' + currentSym + ' from your watchlist?')) return;
    state.symbols = state.symbols.filter(s => s !== currentSym);
    delete state.alerts[currentSym];
    delete state.cache[currentSym];
    await Promise.all([kv.set('symbols', state.symbols), kv.set('alerts', state.alerts), kv.set('cache', state.cache)]);
    $('symDialog').close('cancel');
    render();
    setStatus(lastUpdatedText());
  });

  rowsEl.addEventListener('click', e => {
    const tr = e.target.closest('tr[data-sym]');
    if (tr) openSymbol(tr.dataset.sym);
  });

  // ---------- Sorting ----------
  document.querySelectorAll('th').forEach(th => th.addEventListener('click', () => {
    const key = th.dataset.key;
    if (state.sort.key !== key) state.sort = { key, dir: key === 'sym' ? 1 : -1 };
    else if ((key === 'sym' && state.sort.dir === 1) || (key !== 'sym' && state.sort.dir === -1)) state.sort.dir *= -1;
    else state.sort = { key: null, dir: 1 };   // third tap: back to your own order
    render();
  }));

  // ---------- Adding ----------
  $('addForm').addEventListener('submit', async e => {
    e.preventDefault();
    const sym = $('addInput').value.trim().toUpperCase().replace(/[^A-Z0-9.\-:]/g, '');
    if (!sym) return;
    $('addInput').value = '';
    if (state.symbols.includes(sym)) { setStatus(sym + ' is already on your watchlist'); return; }
    state.symbols.push(sym);
    await kv.set('symbols', state.symbols);
    render();
    refresh(false);
  });

  // ---------- Settings ----------
  function updateNotifyUi() {
    const btn = $('notifyBtn'), info = $('notifyInfo');
    if (!('Notification' in self)) {
      btn.disabled = true; info.textContent = 'This browser does not support notifications.'; return;
    }
    if (Notification.permission === 'granted') {
      btn.textContent = 'Notifications are on'; btn.disabled = true;
      info.textContent = 'You\'ll get a notification when a refresh finds a price past one of your alert levels. '
        + 'Chrome may also check in the background now and then while the app is closed.';
    } else if (Notification.permission === 'denied') {
      btn.disabled = true;
      info.textContent = 'Notifications are blocked. Allow them in Android Settings → Apps → Chrome (or this app) → Notifications.';
    } else {
      btn.disabled = false; info.textContent = '';
    }
  }

  async function registerBackgroundCheck() {
    try {
      const reg = await navigator.serviceWorker.ready;
      if (!('periodicSync' in reg)) return;
      const perm = await navigator.permissions.query({ name: 'periodic-background-sync' });
      if (perm.state !== 'granted') return;
      await reg.periodicSync.register('check-alerts', { minInterval: 4 * 60 * 60 * 1000 });
    } catch (e) { /* not supported — alerts still work when the app is opened */ }
  }

  $('notifyBtn').addEventListener('click', async () => {
    const p = await Notification.requestPermission();
    if (p === 'granted') await registerBackgroundCheck();
    updateNotifyUi();
  });

  $('settingsBtn').addEventListener('click', () => {
    $('apiKey').value = state.apiKey;
    updateNotifyUi();
    $('settingsDialog').showModal();
  });

  $('settingsDialog').addEventListener('close', async () => {
    if ($('settingsDialog').returnValue !== 'save') return;
    const key = $('apiKey').value.trim();
    if (key === state.apiKey) return;
    state.apiKey = key;
    state.errors = {};
    await kv.set('apikey', key);
    refresh(true);
  });

  $('refreshBtn').addEventListener('click', () => refresh(true));

  // ---------- Start ----------
  async function init() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').then(registerBackgroundCheck).catch(() => {});
    }
    state.apiKey = (await kv.get('apikey')) || '';
    state.symbols = (await kv.get('symbols')) || DEFAULT_SYMBOLS.slice();
    state.alerts = (await kv.get('alerts')) || {};
    state.cache = (await kv.get('cache')) || {};
    if (!(await kv.get('symbols'))) await kv.set('symbols', state.symbols);
    render();
    setStatus(lastUpdatedText());
    if (!state.apiKey) { $('settingsBtn').click(); return; }
    refresh(false);
  }

  // Refresh stale prices when you come back to the app.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && state.apiKey) refresh(false);
  });

  init();
})();
