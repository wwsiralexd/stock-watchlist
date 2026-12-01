(function () {
  'use strict';
  const { kv, fetchSeries, computeReturns, evaluateAlert, isTriggered } = self.SW;

  const DEFAULT_SYMBOLS = [
    'ARM', 'GOOG', 'META', 'MSFT', 'MU', 'NVDA', 'RIVN', 'TSLA',
    'IBIT', 'SPMO', 'VDE', 'VGT', 'VOO',
    'FBCGX', 'FXAIX', 'PREIX', 'VFIAX',
  ];
  const DEFAULT_NAMES = {
    ARM: 'Arm Holdings', GOOG: 'Alphabet (Google)', META: 'Meta Platforms', MSFT: 'Microsoft',
    MU: 'Micron Technology', NVDA: 'NVIDIA', RIVN: 'Rivian Automotive', TSLA: 'Tesla',
    IBIT: 'iShares Bitcoin Trust', SPMO: 'Invesco S&P 500 Momentum', VDE: 'Vanguard Energy ETF',
    VGT: 'Vanguard Info Tech ETF', VOO: 'Vanguard S&P 500 ETF', FBCGX: 'Fidelity Blue Chip Growth K6',
    FXAIX: 'Fidelity 500 Index', PREIX: 'T. Rowe Price Equity Index 500', VFIAX: 'Vanguard 500 Index Admiral',
    AAPL: 'Apple', AMZN: 'Amazon', GOOGL: 'Alphabet (Google)', NFLX: 'Netflix', AMD: 'AMD',
    AVGO: 'Broadcom', QQQ: 'Invesco QQQ', SPY: 'SPDR S&P 500 ETF', VTI: 'Vanguard Total Stock Market',
  };
  const PER_MINUTE = 8;              // Twelve Data free plan: 8 requests per minute
  const RET_KEYS = ['r1d', 'r5d', 'r1m', 'r6m', 'rytd', 'r1y'];
  const RET_LABEL = { r1d: '1D', r5d: '5D', r1m: '1M', r6m: '6M', rytd: 'YTD', r1y: '1Y' };
  const HEAT_SCALE = { r1d: 3, r5d: 6, r1m: 10, r6m: 25, rytd: 30, r1y: 40 };  // % for full shading

  const state = {
    apiKey: '', symbols: [], alerts: {}, names: {}, cache: {}, errors: {},
    sort: { key: null, dir: 1 }, loading: false, interval: 15, nextAt: null,
  };

  const $ = id => document.getElementById(id);
  const statusEl = $('status');

  // ---------- Formatting ----------
  const fmtPrice = n => n == null ? '—'
    : n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  function pctText(n) {
    if (n == null) return '—';
    const digits = Math.abs(n) >= 100 ? 0 : 1;
    return (n > 0 ? '+' : n < 0 ? '−' : '') + Math.abs(n).toFixed(digits) + '%';
  }
  const dirClass = n => n == null ? 'na' : n > 0 ? 'up' : n < 0 ? 'down' : 'na';
  function esc(s) {
    return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const nameOf = sym => state.names[sym] != null ? state.names[sym] : (DEFAULT_NAMES[sym] || '');
  function heat(key, n) {
    if (n == null || n === 0) return '';
    const a = (Math.min(Math.abs(n) / HEAT_SCALE[key], 1) * 0.28 + 0.06).toFixed(3);
    return 'background: rgba(var(--' + (n > 0 ? 'up' : 'down') + '-rgb), ' + a + ')';
  }

  // ---------- Charts (SVG) ----------
  function sparkline(vals, days) {
    if (!vals || vals.length < 2) return '<svg class="spark"></svg>';
    const pts = vals.slice(0, days + 1).reverse().map(v => v.c);
    const min = Math.min(...pts), max = Math.max(...pts), span = max - min || 1;
    const W = 100, H = 34, P = 2;
    const xy = pts.map((c, i) => [(i / (pts.length - 1)) * W, P + (1 - (c - min) / span) * (H - 2 * P)]);
    const line = xy.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    const color = pts[pts.length - 1] >= pts[0] ? 'var(--up)' : 'var(--down)';
    return '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-hidden="true">'
      + '<polygon points="0,' + H + ' ' + line + ' ' + W + ',' + H + '" fill="' + color + '" opacity=".12"/>'
      + '<polyline points="' + line + '" fill="none" stroke="' + color + '" stroke-width="1.8" '
      + 'stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/></svg>';
  }

  function bigChart(vals) {
    if (!vals || vals.length < 2) return '<div class="muted" style="margin:16px 0">No chart data yet.</div>';
    const yearAgo = self.SW.monthsBack(vals[0].d, 12);
    const series = vals.filter(v => v.d >= yearAgo).reverse();
    const cs = series.map(v => v.c);
    const min = Math.min(...cs), max = Math.max(...cs), span = max - min || 1;
    const W = 500, H = 170, P = 8;
    const xy = cs.map((c, i) => [(i / (cs.length - 1)) * W, P + (1 - (c - min) / span) * (H - 2 * P)]);
    const line = xy.map(p => p[0].toFixed(1) + ',' + p[1].toFixed(1)).join(' ');
    const up = cs[cs.length - 1] >= cs[0];
    const color = up ? 'var(--up)' : 'var(--down)';
    const gid = 'g' + Math.random().toString(36).slice(2, 8);
    const fmtD = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' });
    return '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-label="1-year price chart">'
      + '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">'
      + '<stop offset="0" stop-color="' + color + '" stop-opacity=".28"/>'
      + '<stop offset="1" stop-color="' + color + '" stop-opacity="0"/></linearGradient></defs>'
      + '<polygon points="0,' + H + ' ' + line + ' ' + W + ',' + H + '" fill="url(#' + gid + ')"/>'
      + '<polyline points="' + line + '" fill="none" stroke="' + color + '" stroke-width="2" '
      + 'stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>'
      + '<div class="chart-axis num"><span>' + fmtD(series[0].d) + '</span>'
      + '<span>Low ' + fmtPrice(min) + ' · High ' + fmtPrice(max) + '</span>'
      + '<span>' + fmtD(series[series.length - 1].d) + '</span></div>';
  }

  // ---------- Rendering ----------
  function sortedRows() {
    let rows = state.symbols.map(sym => {
      const c = state.cache[sym];
      return Object.assign({ sym, vals: c ? c.vals : null }, (c && computeReturns(c.vals)) || {});
    });
    const { key, dir } = state.sort;
    if (key) {
      rows = rows.slice().sort((a, b) => {
        if (key === 'sym') return a.sym.localeCompare(b.sym) * dir;
        const x = a[key], y = b[key];
        if (x == null) return 1;
        if (y == null) return -1;
        return (x - y) * dir;
      });
    }
    return rows;
  }

  function render() {
    const rows = sortedRows();
    const cardsEl = $('cards'), rowsEl = $('rows');
    document.querySelectorAll('th').forEach(th => th.classList.toggle('sorted', th.dataset.key === state.sort.key));
    $('sortSel').value = state.sort.key || '';

    if (!rows.length) {
      cardsEl.innerHTML = '<li class="empty">Your watchlist is empty. Add a ticker below.</li>';
      rowsEl.innerHTML = '<tr><td colspan="9" class="empty">Your watchlist is empty. Add a ticker below.</td></tr>';
      $('alertBanner').style.display = 'none';
      return;
    }

    const triggered = [];
    const cards = [], trs = [];
    for (const r of rows) {
      const a = state.alerts[r.sym];
      const bell = a && (a.above != null || a.below != null) ? '<span class="bell">🔔</span>' : '';
      const hit = isTriggered(state.alerts, r.sym, r.price);
      if (hit) triggered.push(r.sym);
      const err = state.errors[r.sym];
      const name = esc(nameOf(r.sym));
      const badgeCls = r.r1d == null ? 'flat' : r.r1d > 0 ? 'up' : r.r1d < 0 ? 'down' : 'flat';

      // Card (phone)
      cards.push('<li class="card' + (hit ? ' triggered' : '') + '" data-sym="' + esc(r.sym) + '">'
        + '<div class="top">'
        + '<div class="who"><div class="sym">' + esc(r.sym) + bell + '</div><div class="name">' + (name || '&nbsp;') + '</div></div>'
        + sparkline(r.vals, 22)
        + '<div class="px"><div class="price num">' + fmtPrice(r.price) + '</div>'
        + '<span class="badge num ' + badgeCls + '">' + pctText(r.r1d) + '</span></div>'
        + '</div>'
        + (err && r.price == null
          ? '<div class="err">' + esc(err) + '</div>'
          : '<div class="chips">' + ['r5d', 'r1m', 'r6m', 'rytd', 'r1y'].map(k =>
            '<div class="chip"><b>' + RET_LABEL[k] + '</b><span class="num ' + dirClass(r[k]) + '">' + pctText(r[k]) + '</span></div>').join('') + '</div>')
        + '</li>');

      // Table row (PC)
      trs.push('<tr data-sym="' + esc(r.sym) + '"' + (hit ? ' class="triggered"' : '') + '>'
        + '<td><div class="sym">' + esc(r.sym) + bell + '</div><div class="name">' + name + '</div></td>'
        + (err && r.price == null
          ? '<td colspan="8" class="err" style="text-align:left">' + esc(err) + '</td>'
          : '<td class="price">' + fmtPrice(r.price) + '</td>'
            + '<td class="sparkcell">' + sparkline(r.vals, 22) + '</td>'
            + RET_KEYS.map(k => '<td class="ret"><span class="' + dirClass(r[k]) + '" style="' + heat(k, r[k]) + '">'
              + pctText(r[k]) + '</span></td>').join(''))
        + '</tr>');
    }
    cardsEl.innerHTML = cards.join('');
    rowsEl.innerHTML = trs.join('');

    const banner = $('alertBanner');
    banner.style.display = triggered.length ? 'block' : 'none';
    banner.textContent = triggered.length ? '🔔 Alert level reached: ' + triggered.join(', ') : '';
  }

  function setStatus(text) { statusEl.textContent = text; }

  function oldestFetch() {
    const times = state.symbols.map(s => state.cache[s] && state.cache[s].at).filter(Boolean);
    return times.length ? Math.min(...times) : null;
  }

  function lastUpdatedText() {
    const t = oldestFetch();
    if (!t) return state.apiKey ? '' : 'Add your Twelve Data API key in Settings ⚙';
    let s = 'Updated ' + fmtWhen(t);
    if (state.nextAt) s += ' · Next ' + fmtWhen(state.nextAt);
    else if (!state.interval) s += ' · Auto-refresh off';
    return s;
  }

  // "3:45 PM", "tomorrow 8:30 AM", "Mon 8:30 AM" or "Nov 28 3:45 PM"
  function fmtWhen(ms) {
    const d = new Date(ms), now = new Date();
    const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
    const days = Math.round((new Date(d.toDateString()) - new Date(now.toDateString())) / 864e5);
    if (days === 0) return time;
    if (days === 1) return 'tomorrow ' + time;
    if (days === -1) return 'yesterday ' + time;
    return d.toLocaleDateString(undefined, days > 0 && days < 7 ? { weekday: 'short' } : { month: 'short', day: 'numeric' }) + ' ' + time;
  }

  // ---------- Automatic refresh ----------
  // Runs only while the app is open, on weekdays from 9:30 AM to 4:30 PM Eastern
  // (market hours plus 30 minutes to pick up closing prices). Holidays aren't skipped.
  const ET = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  });
  function inMarketWindow(ms) {
    const p = {};
    ET.formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; });
    if (p.weekday === 'Sat' || p.weekday === 'Sun') return false;
    const m = (Number(p.hour) % 24) * 60 + Number(p.minute);
    return m >= 570 && m < 990;
  }
  function nextWindowStart(ms) {
    let t = Math.ceil(ms / 60000) * 60000;
    const start = t;
    for (let i = 0; i < 7 * 96 && !inMarketWindow(t); i++) t += 15 * 60000;
    while (t - 60000 >= start && inMarketWindow(t - 60000)) t -= 60000;   // back up to the opening minute
    return t;
  }
  function scheduleNext() {
    if (!state.interval || !state.apiKey) { state.nextAt = null; return; }
    const base = oldestFetch() || Date.now();
    const t = Math.max(base + state.interval * 60000, Date.now() + 60000);
    state.nextAt = inMarketWindow(t) ? t : nextWindowStart(t);
  }
  // Re-download a ticker if its data is older than this.
  const staleMs = () => (state.interval ? state.interval - 1 : 15) * 60000;

  setInterval(() => {
    if (state.nextAt && !state.loading && document.visibilityState === 'visible' && Date.now() >= state.nextAt) {
      refresh(false);
    }
  }, 20000);

  // ---------- Downloading ----------
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const recent = [];

  async function throttle() {
    for (;;) {
      const now = Date.now();
      while (recent.length && now - recent[0] > 61000) recent.shift();
      if (recent.length < PER_MINUTE) { recent.push(now); return; }
      await sleep(Math.max(61000 - (now - recent[0]), 500));
    }
  }

  async function loadOne(sym) {
    for (let attempt = 0; attempt < 2; attempt++) {
      await throttle();
      try {
        state.cache[sym] = { at: Date.now(), vals: await fetchSeries(sym, state.apiKey, 300) };
        delete state.errors[sym];
        return;
      } catch (e) {
        if (e.code === 429 && attempt === 0) {
          setStatus('Waiting for the free plan\'s per-minute limit…');
          await sleep(61000);
          continue;
        }
        state.errors[sym] = e.code === 401 ? 'API key not accepted — check Settings ⚙'
          : (e.message || 'Could not load').replace(/\*\*/g, '').slice(0, 120);
        return;
      }
    }
  }

  async function refresh(force) {
    if (state.loading) return;
    const finish = extra => { scheduleNext(); setStatus(lastUpdatedText() + (extra || '')); };
    if (!state.apiKey) { finish(); return; }
    const todo = state.symbols.filter(s => force || !state.cache[s] || Date.now() - state.cache[s].at > staleMs());
    if (!todo.length) { finish(); return; }

    state.loading = true;
    $('refreshBtn').disabled = true;
    $('refreshIcon').classList.add('spin');
    let done = 0;
    for (const sym of todo) {
      const left = todo.length - done;
      const eta = left > PER_MINUTE ? ' · about ' + Math.ceil(left / PER_MINUTE) + ' min' : '';
      setStatus('Loading ' + (done + 1) + ' of ' + todo.length + eta);
      await loadOne(sym);
      done++;
      render();
    }
    await kv.set('cache', state.cache);
    await checkAlerts();
    state.loading = false;
    $('refreshBtn').disabled = false;
    $('refreshIcon').classList.remove('spin');
    const errs = todo.filter(s => state.errors[s]);
    finish(errs.length ? ' · No data for ' + errs.join(', ') : '');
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

  // ---------- Detail dialog ----------
  let currentSym = null;
  function openSymbol(sym) {
    currentSym = sym;
    const c = state.cache[sym];
    const r = c ? computeReturns(c.vals) : null;
    $('symTitle').textContent = sym;
    $('symName').textContent = nameOf(sym);
    $('symPrice').textContent = r ? '$' + fmtPrice(r.price) : '';
    $('symBadge').innerHTML = r ? '<span class="badge num ' + (r.r1d > 0 ? 'up' : r.r1d < 0 ? 'down' : 'flat') + '">'
      + pctText(r.r1d) + ' today</span>' : '';
    $('symChart').innerHTML = bigChart(c && c.vals);
    $('symRanges').innerHTML = r ? RET_KEYS.map(k => '<div class="chip"><b>' + RET_LABEL[k] + '</b><span class="num '
      + dirClass(r[k]) + '">' + pctText(r[k]) + '</span></div>').join('') : '';
    $('symInfo').textContent = r
      ? 'Closing price for ' + new Date(r.date + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
      : (state.errors[sym] || 'No price loaded yet');
    $('symNameInput').value = nameOf(sym);
    const a = state.alerts[sym] || {};
    $('alertAbove').value = a.above != null ? a.above : '';
    $('alertBelow').value = a.below != null ? a.below : '';
    $('symDialog').showModal();
    $('symDialog').scrollTop = 0;
  }

  $('symDialog').addEventListener('close', async () => {
    if ($('symDialog').returnValue !== 'save' || !currentSym) return;
    const newName = $('symNameInput').value.trim();
    if (newName !== nameOf(currentSym)) {
      state.names[currentSym] = newName;
      await kv.set('names', state.names);
    }
    const num = v => (v === '' || isNaN(Number(v)) ? null : Number(v));
    const above = num($('alertAbove').value), below = num($('alertBelow').value);
    const old = state.alerts[currentSym] || {};
    if (above == null && below == null) {
      delete state.alerts[currentSym];
    } else if (above !== old.above || below !== old.below) {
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
    scheduleNext();
    setStatus(lastUpdatedText());
  });

  const openFromEvent = e => {
    const el = e.target.closest('[data-sym]');
    if (el) openSymbol(el.dataset.sym);
  };
  $('cards').addEventListener('click', openFromEvent);
  $('rows').addEventListener('click', openFromEvent);

  // ---------- Sorting ----------
  document.querySelectorAll('th:not(.nosort)').forEach(th => th.addEventListener('click', () => {
    const key = th.dataset.key;
    if (state.sort.key !== key) state.sort = { key, dir: key === 'sym' ? 1 : -1 };
    else if ((key === 'sym' && state.sort.dir === 1) || (key !== 'sym' && state.sort.dir === -1)) state.sort.dir *= -1;
    else state.sort = { key: null, dir: 1 };
    render();
  }));
  $('sortSel').addEventListener('change', e => {
    const key = e.target.value || null;
    state.sort = { key, dir: key === 'sym' ? 1 : -1 };   // returns: best first
    render();
  });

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
    $('autoSel').value = String(state.interval);
    updateNotifyUi();
    $('settingsDialog').showModal();
  });

  $('settingsDialog').addEventListener('close', async () => {
    if ($('settingsDialog').returnValue !== 'save') return;
    const interval = Number($('autoSel').value);
    if (interval !== state.interval) {
      state.interval = interval;
      await kv.set('interval', interval);
      scheduleNext();
      if (!state.loading) setStatus(lastUpdatedText());
    }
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
      // When a new version of the app finishes downloading, reload once to show it.
      if (navigator.serviceWorker.controller) {
        let reloading = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
          if (!reloading) { reloading = true; location.reload(); }
        });
      }
    }
    const savedInterval = await kv.get('interval');
    state.interval = savedInterval == null ? 15 : savedInterval;
    state.apiKey = (await kv.get('apikey')) || '';
    const saved = await kv.get('symbols');
    state.symbols = saved || DEFAULT_SYMBOLS.slice();
    state.alerts = (await kv.get('alerts')) || {};
    state.names = (await kv.get('names')) || {};
    state.cache = (await kv.get('cache')) || {};
    if (!saved) await kv.set('symbols', state.symbols);
    render();
    scheduleNext();
    setStatus(lastUpdatedText());
    if (!state.apiKey) { $('settingsBtn').click(); return; }
    refresh(false);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState !== 'visible') return;
    if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistration().then(r => r && r.update()).catch(() => {});
    if (state.apiKey) refresh(false);
  });

  init();
})();
