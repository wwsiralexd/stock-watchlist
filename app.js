(function () {
  'use strict';
  const { kv, fetchSeries, computeReturns, computeTrend, computePrevious, computeHistory, evaluateAlert, isTriggered } = self.SW;
  const BENCH = 'VOO';   // market benchmark for "vs. VOO"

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
    sort: { key: null, dir: 1 }, loading: false, interval: 15, nextAt: null, chartMode: 'candle', range: '1m',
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
  // Mini chart: the trend window (2 months) as a line with its best-fit line (dashed), then today's candle in its own slot.
  // The candle is scaled to today's range and the previous close, so its shape is always readable;
  // the O/H/L/C row and the badge show how big the move was.
  function sparkline(vals, days, withCandle) {
    if (withCandle === undefined) withCandle = true;
    if (!vals || vals.length < 2) return '<div class="spark"></div>';
    const today = vals[0];
    const past = vals.slice(0, days + 1).reverse();   // oldest → newest, through today
    const W = 100, H = 34, P = 2;
    // Best-fit line through the log of the closes: the same line the 2-Mo Move and R² come from.
    const n = past.length, ys = past.map(v => Math.log(v.c)), xm = (n - 1) / 2, ym = ys.reduce((a, b) => a + b, 0) / n;
    let sxy = 0, sxx = 0;
    ys.forEach((yv, x) => { sxy += (x - xm) * (yv - ym); sxx += (x - xm) * (x - xm); });
    const b = sxx ? sxy / sxx : 0, fit = past.map((v, x) => Math.exp(ym + b * (x - xm)));
    const all = past.map(v => v.c).concat(fit);
    const lo = Math.min(...all), hi = Math.max(...all), span = hi - lo || 1;
    const y = v => P + (1 - (v - lo) / span) * (H - 2 * P);
    const xs = i => ((i / (n - 1)) * W).toFixed(1);
    const line = past.map((v, i) => xs(i) + ',' + y(v.c).toFixed(1)).join(' ');
    const fitLine = fit.map((f, i) => xs(i) + ',' + y(f).toFixed(1)).join(' ');
    // Colored by the slope of the best-fit line, so it always matches the sign of the 2-Mo Move.
    const color = b >= 0 ? 'var(--up)' : 'var(--down)';
    const closes = past.map(v => v.c);
    const md = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const lineHint = '2-Mo: ' + md(past[0].d) + ' close ' + fmtPrice(past[0].c) + ' → ' + md(today.d) + ' close ' + fmtPrice(today.c)
      + ' · 2-Mo Move ' + pctText(b * (n - 1) * 100) + ' · Low ' + fmtPrice(Math.min(...closes)) + ' · High ' + fmtPrice(Math.max(...closes));
    let html = '<div class="spark"><svg class="sl" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none">'
      + '<title>' + esc(lineHint) + '</title>'
      + '<polygon points="0,' + H + ' ' + line + ' ' + W + ',' + H + '" fill="' + color + '" opacity=".12"/>'
      + '<polyline points="' + line + '" fill="none" stroke="' + color + '" stroke-width="1.8" '
      + 'stroke-linejoin="round" stroke-linecap="round" vector-effect="non-scaling-stroke"/>'
      + '<polyline points="' + fitLine + '" fill="none" stroke="var(--text)" stroke-opacity=".55" stroke-width="1.2" '
      + 'stroke-dasharray="3 3" vector-effect="non-scaling-stroke"/></svg>';
    if (withCandle) html += candleSvg(vals);
    return html + '</div>';
  }

  // Today's candle, scaled to today's range and the previous close (dashed line).
  function candleSvg(vals) {
    const today = vals && vals[0];
    if (!today || today.o == null) return '';
    const H = 34, P = 2;
    const md = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    {
      const pc = vals[1] ? vals[1].c : today.o;
      const clo = Math.min(today.l, pc), chi = Math.max(today.h, pc), cspan = chi - clo || 1;
      const cy = v => P + (1 - (v - clo) / cspan) * (H - 2 * P);
      const cc = today.c >= today.o ? 'var(--up)' : 'var(--down)';
      const top = Math.min(cy(today.o), cy(today.c)), bot = Math.max(cy(today.o), cy(today.c));
      const candleHint = 'Today (' + md(today.d) + '): open ' + fmtPrice(today.o) + ' · high ' + fmtPrice(today.h)
        + ' · low ' + fmtPrice(today.l) + ' · close ' + fmtPrice(today.c) + (vals[1] ? ' · yesterday\'s close ' + fmtPrice(vals[1].c) : '');
      return '<svg class="sc" viewBox="0 0 18 ' + H + '"><title>' + esc(candleHint) + '</title>'
        + '<rect x="0" y="0" width="18" height="' + H + '" fill="transparent"/>'
        + '<line x1="0" x2="18" y1="' + cy(pc).toFixed(1) + '" y2="' + cy(pc).toFixed(1)
        + '" stroke="var(--muted)" stroke-dasharray="2 2" opacity=".6"/>'
        + '<line x1="9" x2="9" y1="' + cy(today.h).toFixed(1) + '" y2="' + cy(today.l).toFixed(1) + '" stroke="' + cc + '" stroke-width="1.5"/>'
        + '<rect x="5" y="' + top.toFixed(1) + '" width="8" height="' + Math.max(bot - top, 1.5).toFixed(1) + '" rx="1" fill="' + cc + '"/></svg>';
    }
  }

  function ohlcRow(v) {
    if (!v || v.o == null) return '';
    return '<div class="ohlc num">' + [['O', v.o], ['H', v.h], ['L', v.l], ['C', v.c]]
      .map(p => '<span><b>' + p[0] + '</b> ' + fmtPrice(p[1]) + '</span>').join('') + '</div>';
  }
  const ohlcTitle = v => (v && v.o != null)
    ? 'Today: open ' + fmtPrice(v.o) + ', high ' + fmtPrice(v.h) + ', low ' + fmtPrice(v.l) + ', close ' + fmtPrice(v.c) : '';

  // ---------- Detail chart ----------
  const RANGE_OF = { r1d: '1d', r5d: '5d', r1m: '1m', r6m: '6m', rytd: 'ytd', r1y: '1y' };

  // Combine daily bars (oldest → newest) into weekly bars, Monday to Friday.
  function toWeekly(bars) {
    const out = [];
    let key = null, cur = null;
    for (const b of bars) {
      const dt = new Date(b.d + 'T12:00:00Z');
      const monday = new Date(dt.getTime() - ((dt.getUTCDay() + 6) % 7) * 864e5).toISOString().slice(0, 10);
      if (monday !== key) {
        key = monday;
        cur = { d: b.d, o: b.o, h: b.h, l: b.l, c: b.c, week: true };
        out.push(cur);
      } else {
        cur.h = Math.max(cur.h, b.h); cur.l = Math.min(cur.l, b.l); cur.c = b.c;
      }
    }
    return out;
  }

  function dailyForRange(vals, range) {
    if (range === '5d') return vals.slice(0, 5).reverse();
    const last = vals[0].d;
    const from = range === '1m' ? self.SW.monthsBack(last, 1)
      : range === '6m' ? self.SW.monthsBack(last, 6)
      : range === 'ytd' ? last.slice(0, 4) + '-01-01'
      : self.SW.monthsBack(last, 12);
    return vals.filter(v => v.d >= from).reverse();
  }

  const fmtDay = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

  function showReadout(b) {
    if (!b) { $('symReadout').innerHTML = ''; return; }
    const md = new Date(b.d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    const label = b.week ? 'Week of ' + md : fmtDay(b.d);
    const parts = b.o != null ? [['O', b.o], ['H', b.h], ['L', b.l], ['C', b.c]] : [['Close', b.c]];
    $('symReadout').innerHTML = '<div class="rd-date">' + label + '</div><div class="rd-vals">'
      + parts.map(p => '<span><b>' + p[0] + '</b> ' + fmtPrice(p[1]) + '</span>').join('') + '</div>';
  }

  function drawChart(vals) {
    const el = $('symChart');
    document.querySelectorAll('#modeSeg button').forEach(b => b.classList.toggle('on', b.dataset.mode === state.chartMode));
    $('modeSeg').classList.toggle('dim', state.range === '1d');
    if (!vals || vals.length < 2) {
      el.innerHTML = '<div class="muted chart-empty">No chart data yet.</div>';
      showReadout(null);
      return;
    }
    const hasOhlc = vals[0].o != null;
    if (state.range === '1d') return drawDay(vals, el, hasOhlc);

    const daily = dailyForRange(vals, state.range);
    const candles = state.chartMode === 'candle' && hasOhlc && daily.every(b => b.o != null);
    const bars = candles && daily.length > 70 ? toWeekly(daily) : daily;
    const n = bars.length;
    const W = 500, H = 180, P = 10;
    const lo = candles ? Math.min(...bars.map(b => b.l)) : Math.min(...bars.map(b => b.c));
    const hi = candles ? Math.max(...bars.map(b => b.h)) : Math.max(...bars.map(b => b.c));
    const span = hi - lo || 1;
    const y = v => P + (1 - (v - lo) / span) * (H - 2 * P);
    const slot = W / n;
    const xOf = i => candles ? slot * (i + 0.5) : (n > 1 ? (i / (n - 1)) * W : W / 2);

    let body = '';
    if (candles) {
      const bw = Math.max(Math.min(slot * 0.62, 22), 1.5);
      body = bars.map((b, i) => {
        const c = b.c >= b.o ? 'var(--up)' : 'var(--down)';
        const x = xOf(i), top = Math.min(y(b.o), y(b.c)), h = Math.max(Math.abs(y(b.o) - y(b.c)), 1);
        return '<line x1="' + x.toFixed(1) + '" x2="' + x.toFixed(1) + '" y1="' + y(b.h).toFixed(1) + '" y2="' + y(b.l).toFixed(1)
          + '" stroke="' + c + '" stroke-width="1.2" vector-effect="non-scaling-stroke"/>'
          + '<rect x="' + (x - bw / 2).toFixed(1) + '" y="' + top.toFixed(1) + '" width="' + bw.toFixed(1) + '" height="' + h.toFixed(1)
          + '" fill="' + c + '"/>';
      }).join('');
    } else {
      const line = bars.map((b, i) => xOf(i).toFixed(1) + ',' + y(b.c).toFixed(1)).join(' ');
      const color = bars[n - 1].c >= bars[0].c ? 'var(--up)' : 'var(--down)';
      const gid = 'g' + Math.random().toString(36).slice(2, 8);
      body = '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">'
        + '<stop offset="0" stop-color="' + color + '" stop-opacity=".28"/>'
        + '<stop offset="1" stop-color="' + color + '" stop-opacity="0"/></linearGradient></defs>'
        + '<polygon points="0,' + H + ' ' + line + ' ' + W + ',' + H + '" fill="url(#' + gid + ')"/>'
        + '<polyline points="' + line + '" fill="none" stroke="' + color + '" stroke-width="2" '
        + 'stroke-linejoin="round" vector-effect="non-scaling-stroke"/>';
    }
    const note = state.chartMode === 'candle' && !candles ? ' · candles after next refresh' : '';
    const longRange = state.range === '6m' || state.range === '1y' || state.range === 'ytd';
    const fmtAxis = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined,
      longRange ? { month: 'short', year: 'numeric' } : { month: 'short', day: 'numeric' });
    el.innerHTML = '<svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" aria-label="Price chart">'
      + body + '<line id="hl" x1="0" x2="0" y1="0" y2="' + H + '" stroke="var(--muted)" stroke-dasharray="3 3" '
      + 'vector-effect="non-scaling-stroke" visibility="hidden"/></svg>'
      + '<div class="chart-axis num"><span>' + fmtAxis(bars[0].d) + '</span>'
      + '<span>Low ' + fmtPrice(lo) + ' · High ' + fmtPrice(hi) + note + '</span>'
      + '<span>' + fmtAxis(bars[n - 1].d) + '</span></div>';
    showReadout(bars[n - 1]);

    // Tap or drag on the chart to see that day's (or week's) numbers.
    const svg = el.querySelector('svg'), hl = svg.querySelector('#hl');
    const pick = e => {
      const r = svg.getBoundingClientRect();
      const fx = Math.min(Math.max((e.clientX - r.left) / r.width, 0), 0.9999);
      const i = candles ? Math.floor(fx * n) : Math.round(fx * (n - 1));
      hl.setAttribute('x1', xOf(i)); hl.setAttribute('x2', xOf(i)); hl.setAttribute('visibility', 'visible');
      showReadout(bars[i]);
    };
    svg.addEventListener('pointerdown', e => { pick(e); });
    svg.addEventListener('pointermove', e => { if (e.buttons || e.pointerType === 'mouse') pick(e); });
  }

  // 1D: today's candle, large, with its open, high, low and close labeled.
  function drawDay(vals, el, hasOhlc) {
    const t = vals[0], prev = vals[1];
    showReadout(t);
    if (!hasOhlc) {
      el.innerHTML = '<div class="muted chart-empty">Today\'s candle appears after the next refresh.</div>';
      return;
    }
    const W = 340, H = 190, P = 16;
    const pc = prev ? prev.c : null;
    let lo = Math.min(t.l, pc != null ? pc : t.l), hi = Math.max(t.h, pc != null ? pc : t.h);
    const pad = (hi - lo || t.c * 0.01) * 0.08;
    lo -= pad; hi += pad;
    const y = v => P + (1 - (v - lo) / (hi - lo)) * (H - 2 * P);
    const up = t.c >= t.o, color = up ? 'var(--up)' : 'var(--down)';
    const cx = 90, bw = 40;
    const top = Math.min(y(t.o), y(t.c)), bh = Math.max(Math.abs(y(t.o) - y(t.c)), 2);

    // Labels to the right, nudged apart so they never overlap.
    const labels = [['High', t.h], ['Open', t.o], ['Close', t.c], ['Low', t.l]]
      .map(([k, v]) => ({ k, v, at: y(v), ly: y(v) }))
      .sort((a, b) => a.at - b.at);
    const GAP = 17;
    for (let i = 1; i < labels.length; i++) labels[i].ly = Math.max(labels[i].ly, labels[i - 1].ly + GAP);
    const overflow = labels[labels.length - 1].ly - (H - 6);
    if (overflow > 0) labels.forEach(l => { l.ly -= overflow; });
    for (let i = labels.length - 2; i >= 0; i--) labels[i].ly = Math.min(labels[i].ly, labels[i + 1].ly - GAP);

    let svg = '<svg class="chart day" viewBox="0 0 ' + W + ' ' + H + '" aria-label="Today\'s candle">';
    if (pc != null) {
      svg += '<line x1="20" x2="' + (W - 4) + '" y1="' + y(pc).toFixed(1) + '" y2="' + y(pc).toFixed(1)
        + '" stroke="var(--muted)" stroke-dasharray="4 4" opacity=".7"/>'
        + '<text x="20" y="' + (y(pc) - 5).toFixed(1) + '" class="lbl muted-lbl">Prev close ' + fmtPrice(pc) + '</text>';
    }
    svg += '<line x1="' + cx + '" x2="' + cx + '" y1="' + y(t.h).toFixed(1) + '" y2="' + y(t.l).toFixed(1)
      + '" stroke="' + color + '" stroke-width="2.5"/>'
      + '<rect x="' + (cx - bw / 2) + '" y="' + top.toFixed(1) + '" width="' + bw + '" height="' + bh.toFixed(1)
      + '" rx="3" fill="' + color + '"/>';
    for (const l of labels) {
      svg += '<polyline points="' + (cx + bw / 2 + 6) + ',' + l.at.toFixed(1) + ' ' + (cx + bw / 2 + 26) + ',' + l.at.toFixed(1)
        + ' ' + (cx + bw / 2 + 38) + ',' + l.ly.toFixed(1) + '" fill="none" stroke="var(--line)" stroke-width="1.2"/>'
        + '<text x="' + (cx + bw / 2 + 44) + '" y="' + (l.ly + 4.5).toFixed(1) + '" class="lbl"><tspan class="muted-lbl">'
        + l.k + '</tspan> ' + fmtPrice(l.v) + '</text>';
    }
    svg += '</svg>';
    const chg = pc ? ' · ' + pctText((t.c / pc - 1) * 100) + ' vs previous close' : '';
    el.innerHTML = svg + '<div class="chart-axis num"><span>' + fmtDay(t.d) + chg
      + (up ? '' : '') + '</span><span>Range ' + fmtPrice(t.h - t.l) + '</span></div>';
  }

  // ---------- Trend display ----------
  const HINT = {
    voo: 'vs. VOO: the 2-Mo Move minus VOO\'s 2-Mo Move over the same 42 trading days (both ln). Positive means it beat the market; negative means it lagged.',
    chart: "2-Mo Chart: closing prices over the last 2 months (42 trading days), with the best-fit line dashed.",
    today: "Today: today's candle, on its own scale with the dashed line at yesterday's close, and today's % change vs. yesterday's close.",
    prev: 'Previous: the trend before the current one, and the day the current direction began. A new direction (up, down or sideways) counts only once it has held for 3 trading days in a row; Strong, plain and weakening/easing labels of the same direction count together.',
    trend: 'Trend: Strong uptrend/downtrend if Score is at least 2.0 (or at most −2.0) and R² is at least 0.7; Uptrend/Downtrend if Score is at least 0.9 (or at most −0.9) and R² is at least 0.5; "weakening"/"easing" if the 50-day check disagrees; otherwise Sideways',
    move: "2-Mo Move: ln(line's end value ÷ its start value) for the best-fit line over the last 42 trading days (about 2 months), shown as %. It's the slope × 63, the same number the Score uses",
    score: 'Score: 2-Mo Move ÷ random range (daily volatility over the past year × √42 × 1.1). Trend if at least 0.9 (up) or at most −0.9 (down); Strong if at least 2.0 or at most −2.0',
    r2: 'R²: how steadily the daily closes followed the best-fit line, from 0 to 1. Trend if at least 0.5; Strong if at least 0.7',
    avg: '50-Day Average: today\'s price vs. today\'s 50-D Avg (the average of the last 50 trading days\' closes)',
  };
  const fmtNum = (n, d) => n == null ? '—' : (n < 0 ? '−' : '') + Math.abs(n).toFixed(d);
  function avgText(t) {
    return '<span title="' + esc(HINT.avg) + '">Price ' + (t.aboveAvg ? 'Above' : 'Below') + ' <span class="nowrap">50-D Avg'
      + '<span class="avgarrow ' + (t.avgRising ? 'up' : 'down') + '" title="50-D Avg ' + (t.avgRising ? 'rising' : 'falling') + ' vs. 50-D Avg 10 trading days ago">'
      + (t.avgRising ? '↑' : '↓') + '</span></span></span>';
  }
  const prevMemo = new WeakMap(), histMemo = new WeakMap();
  function historyOf(vals) {
    if (!vals) return [];
    if (!histMemo.has(vals)) histMemo.set(vals, computeHistory(vals));
    return histMemo.get(vals);
  }
  function previousOf(vals) {
    if (!vals) return null;
    if (!prevMemo.has(vals)) prevMemo.set(vals, computePrevious(vals, 3, historyOf(vals)));
    return prevMemo.get(vals);
  }

  // ---------- Trend history strip ----------
  const STRIP_DAYS = 250;   // about one year of trading days
  const stripClass = k => (k === 'sup' || k === 'up') ? 'up' : (k === 'sdown' || k === 'down') ? 'down' : k === 'warn' ? 'warn' : 'side';
  function historyStrip(vals) {
    const all = historyOf(vals);
    if (all.length < 2) return '';
    const days = all.slice(-STRIP_DAYS), n = days.length;
    const md = d => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    let segs = '', i = 0;
    while (i < n) {
      let j = i;
      while (j + 1 < n && days[j + 1].label === days[i].label) j++;
      const hint = md(days[i].d) + (j > i ? ' – ' + md(days[j].d) : '') + ': ' + days[i].label + ' (' + (j - i + 1) + ' day' + (j > i ? 's' : '') + ')';
      segs += '<i class="hs-' + stripClass(days[i].kind) + '" style="flex:' + (j - i + 1) + '" title="' + esc(hint) + '"></i>';
      i = j + 1;
    }
    let ticks = '';
    for (let k = 1; k < n; k++) {
      if (days[k].d.slice(0, 7) !== days[k - 1].d.slice(0, 7)) {
        const x = (k / n * 100).toFixed(2), m = new Date(days[k].d + 'T12:00:00').toLocaleDateString(undefined, { month: 'narrow' });
        ticks += '<b style="left:' + x + '%"></b><em style="left:' + x + '%">' + m + '</em>';
      }
    }
    return '<div class="hstrip" title="Trend label for each trading day over the past year">'
      + '<div class="hbar">' + segs + '</div><div class="hticks">' + ticks + '</div></div>';
  }

  // ---------- vs. VOO ----------
  // The stock's 2-Mo Move minus VOO's 2-Mo Move over the same 42 trading days (both ln).
  function vsBench(sym, vals, t) {
    if (!t || sym === BENCH) return null;
    const bc = state.cache[BENCH];
    if (!bc || !bc.vals) return null;
    const i = bc.vals.findIndex(v => v.d === vals[0].d);
    if (i < 0) return null;
    const bt = computeTrend(bc.vals.slice(i));
    return bt ? t.move - bt.move : null;
  }
  function fmtShortDate(d) {
    const dt = new Date(d + 'T12:00:00'), sameYear = dt.getFullYear() === new Date().getFullYear();
    return dt.toLocaleDateString(undefined, sameYear ? { month: 'short', day: 'numeric' } : { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function noChangeText(p) {
    return p && p.days >= 250 ? 'No change in the past year' : 'No change in the available history';
  }
  function prevLine(p) {
    if (!p) return '';
    if (!p.prev) return '<div class="tprev">' + noChangeText(p) + '</div>';
    return '<div class="tprev">Was <b class="tk-' + p.prev.kind + '">' + p.prev.label + '</b> until ' + fmtShortDate(p.until) + '</div>';
  }
  function prevCell(p) {
    if (!p) return '<td></td>';
    if (!p.prev) return '<td class="prevcell" title="' + esc(HINT.prev) + '">' + noChangeText(p) + '</td>';
    return '<td class="prevcell" title="' + esc(p.prev.label + ' until ' + fmtShortDate(p.until) + ', when the current direction began. ' + HINT.prev) + '">'
      + '<b class="tk-' + p.prev.kind + '">' + p.prev.label + '</b><span class="until">until ' + fmtShortDate(p.until) + '</span></td>';
  }
  const NEW_DAYS = 5;   // show "New" for 5 trading days after a direction change is confirmed
  const isNew = p => !!(p && p.prev && p.confirmedAgo != null && p.confirmedAgo < NEW_DAYS);
  function newBadge(p) {
    if (p && p.pending) {
      return '<span class="newbadge pending" title="Possible trend change since ' + fmtShortDate(p.until)
        + ' (day ' + p.pendingDays + ' of 3). It\'s confirmed once the new direction holds for 3 trading days in a row.">New?</span>';
    }
    if (!isNew(p)) return '';
    return '<span class="newbadge" title="Trend direction changed on ' + fmtShortDate(p.until) + ' (confirmed '
      + fmtShortDate(p.confirmedOn) + ' after 3 trading days)">New</span>';
  }
  function trendBlock(t, p, vals, rel, sym) {
    if (!t) return '<div class="trend"><span class="tpill side">Not enough history</span></div>';
    return '<div class="trend">'
      + '<div class="trow"><span><span class="tpill ' + t.kind + '">' + t.label + '</span>' + newBadge(p) + '</span>'
      + '<span class="tmove num"><span>2 mo: <b class="' + dirClass(t.move) + '">' + pctText(t.move) + '</b></span>'
      + '<span class="tvoo" title="' + esc(HINT.voo) + '">vs. ' + BENCH + ': ' + (sym === BENCH ? '—' : '<b class="' + dirClass(rel) + '">' + pctText(rel) + '</b>') + '</span></span></div>'
      + historyStrip(vals)
      + prevLine(p)
      + '<div class="tdetail num">Score ' + fmtNum(t.score, 1) + ' · R² ' + t.r2.toFixed(2) + ' · ' + avgText(t) + '</div>'
      + '</div>';
  }
  const LABEL_HINT = {
    'Strong uptrend': 'Strong uptrend: Score at least 2.0, R² at least 0.7, price above a rising 50-D Avg',
    'Uptrend': 'Uptrend: Score at least 0.9, R² at least 0.5, price above a rising 50-D Avg',
    'Uptrend, weakening': 'Uptrend, weakening: Score at least 0.9 and R² at least 0.5, but the price is below its 50-D Avg or the 50-D Avg isn\'t rising',
    'Strong downtrend': 'Strong downtrend: Score at most −2.0, R² at least 0.7, price below a falling 50-D Avg',
    'Downtrend': 'Downtrend: Score at most −0.9, R² at least 0.5, price below a falling 50-D Avg',
    'Downtrend, easing': 'Downtrend, easing: Score at most −0.9 and R² at least 0.5, but the price is above its 50-D Avg or the 50-D Avg isn\'t falling',
    'Sideways': 'Sideways: Score between −0.9 and 0.9, or R² below 0.5, so no clear trend',
  };
  function trendCells(t, p, vals, rel, sym) {
    if (!t) return '<td style="text-align:left" title="Fewer than about 64 trading days of prices"><span class="tpill side">Not enough history</span></td><td></td><td></td><td></td><td></td><td></td><td></td>';
    return '<td class="trendcell" style="text-align:left"><span title="' + esc(LABEL_HINT[t.label] || '') + '"><span class="tpill ' + t.kind + '">' + t.label + '</span>' + newBadge(p) + '</span>' + historyStrip(vals) + '</td>'
      + prevCell(p)
      + '<td class="num ' + dirClass(t.move) + '" title="' + esc(HINT.move) + '">' + pctText(t.move) + '</td>'
      + '<td class="num ' + (sym === BENCH ? 'na' : dirClass(rel)) + '" title="' + esc(HINT.voo) + '">' + (sym === BENCH ? '—' : pctText(rel)) + '</td>'
      + '<td class="num" title="' + esc(HINT.score) + '">' + fmtNum(t.score, 1) + '</td>'
      + '<td class="num" title="' + esc(HINT.r2) + '">' + t.r2.toFixed(2) + '</td>'
      + '<td style="text-align:left">' + avgText(t) + '</td>';
  }

  // ---------- Rendering ----------
  function sortedRows() {
    let rows = state.symbols.map(sym => {
      const c = state.cache[sym];
      const t = c ? computeTrend(c.vals) : null;
      return Object.assign({ sym, vals: c ? c.vals : null, trend: t,
        tscore: t ? t.score : null, tmove: t ? t.move : null, tr2: t ? t.r2 : null,
        tvoo: t ? vsBench(sym, c.vals, t) : null },
      (c && computeReturns(c.vals)) || {});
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

  let drag = null, press = null, suppressClick = false, renderPending = false;
  function render() {
    if (drag) { renderPending = true; return; }
    const rows = sortedRows();
    const cardsEl = $('cards'), rowsEl = $('rows');
    document.querySelectorAll('th').forEach(th => th.classList.toggle('sorted', th.dataset.key === state.sort.key));
    $('sortSel').value = state.sort.key || '';

    if (!rows.length) {
      cardsEl.innerHTML = '<li class="empty">Your watchlist is empty. Add a ticker below.</li>';
      rowsEl.innerHTML = '<tr><td colspan="12" class="empty">Your watchlist is empty. Add a ticker below.</td></tr>';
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
        + sparkline(r.vals, self.SW.TREND.days)
        + '<div class="px"><div class="price num">' + fmtPrice(r.price) + '</div>'
        + '<span class="badge num ' + badgeCls + '">' + pctText(r.r1d) + '</span></div>'
        + '</div>'
        + (err && r.price == null
          ? '<div class="err">' + esc(err) + '</div>'
          : trendBlock(r.trend, r.trend ? previousOf(r.vals) : null, r.vals, r.tvoo, r.sym))
        + '</li>');

      // Table row (PC)
      trs.push('<tr data-sym="' + esc(r.sym) + '"' + (hit ? ' class="triggered"' : '') + '>'
        + '<td class="symcell"><div class="symwrap">' + (state.sort.key ? '' : '<span class="grip" title="Drag to reorder">⋮⋮</span>')
        + '<div class="symtext"><div class="sym">' + esc(r.sym) + bell + '</div><div class="name">' + name + '</div></div></div></td>'
        + (err && r.price == null
          ? '<td colspan="11" class="err" style="text-align:left">' + esc(err) + '</td>'
          : '<td class="price">' + fmtPrice(r.price) + '</td>'
            + '<td class="sparkcell">' + sparkline(r.vals, self.SW.TREND.days, false) + '</td>'
            + '<td class="ret todaycell"><div class="todaywrap">' + candleSvg(r.vals)
            + '<span class="' + dirClass(r.r1d) + '" style="' + heat('r1d', r.r1d) + '">' + pctText(r.r1d) + '</span></div></td>'
            + trendCells(r.trend, r.trend ? previousOf(r.vals) : null, r.vals, r.tvoo, r.sym))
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
        state.cache[sym] = { at: Date.now(), vals: await fetchSeries(sym, state.apiKey, 400) };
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
    const needsOhlc = s => { const v = state.cache[s].vals; return !v || !v.length || v[0].o == null; };   // saved before candles existed
    const want = state.symbols.includes(BENCH) ? state.symbols : state.symbols.concat(BENCH);   // VOO for "vs. VOO"
    const todo = want.filter(s => force || !state.cache[s] || needsOhlc(s) || Date.now() - state.cache[s].at > staleMs());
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
  async function notify(msg, title) {
    if (!('Notification' in self) || Notification.permission !== 'granted') return;
    try {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification(title || 'Stock alert', { body: msg, icon: 'icon-192.png', badge: 'icon-192.png', tag: msg });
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
    await checkTrendChanges();
    render();
  }

  // Notify once when a stock's confirmed trend direction changes.
  async function checkTrendChanges() {
    const seen = (await kv.get('trendSeen')) || {};
    let changed = false;
    for (const sym of state.symbols) {
      const c = state.cache[sym];
      if (!c) continue;
      const t = computeTrend(c.vals), p = t ? previousOf(c.vals) : null;
      if (!p || !p.prev || p.pending) continue;     // notify only once a change is confirmed
      const key = p.dir + '@' + p.until;
      if (seen[sym] && seen[sym] !== key) {
        await notify(sym + ': ' + p.prev.label + ' → ' + t.label + ' (since ' + fmtShortDate(p.until) + ')', 'Trend change');
      }
      if (seen[sym] !== key) { seen[sym] = key; changed = true; }
    }
    if (changed) await kv.set('trendSeen', seen);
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
    $('symRanges').innerHTML = RET_KEYS.map(k => '<button type="button" class="chip' + (RANGE_OF[k] === state.range ? ' sel' : '')
      + '" data-range="' + RANGE_OF[k] + '"><b>' + RET_LABEL[k] + '</b><span class="num ' + dirClass(r && r[k]) + '">'
      + pctText(r && r[k]) + '</span></button>').join('');
    drawChart(c && c.vals);
    $('symInfo').textContent = r
      ? 'Closing price for ' + new Date(r.date + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' })
      : (state.errors[sym] || 'No price loaded yet');
    $('symNameInput').value = nameOf(sym);
    const a = state.alerts[sym] || {};
    $('alertAbove').value = a.above != null ? a.above : '';
    $('alertBelow').value = a.below != null ? a.below : '';
    $('symDialog').showModal();
    if (document.activeElement) document.activeElement.blur();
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

  // Range boxes and Line / Candles switch on the detail screen
  $('symRanges').addEventListener('click', e => {
    const btn = e.target.closest('[data-range]');
    if (!btn || !currentSym) return;
    state.range = btn.dataset.range;
    kv.set('chartRange', state.range);
    document.querySelectorAll('#symRanges .chip').forEach(b => b.classList.toggle('sel', b === btn));
    drawChart(state.cache[currentSym] && state.cache[currentSym].vals);
  });
  $('modeSeg').addEventListener('click', e => {
    const btn = e.target.closest('[data-mode]');
    if (!btn || !currentSym) return;
    state.chartMode = btn.dataset.mode;
    kv.set('chartMode', state.chartMode);
    if (state.range === '1d') { state.range = '1m'; kv.set('chartRange', '1m');
      document.querySelectorAll('#symRanges .chip').forEach(b => b.classList.toggle('sel', b.dataset.range === '1m')); }
    drawChart(state.cache[currentSym] && state.cache[currentSym].vals);
  });

  const openFromEvent = e => {
    if (suppressClick || e.target.closest('.grip')) return;
    const el = e.target.closest('[data-sym]');
    if (el) openSymbol(el.dataset.sym);
  };
  $('cards').addEventListener('click', openFromEvent);
  $('rows').addEventListener('click', openFromEvent);

  // ---------- Drag to reorder (My order) ----------
  // Phone cards: press and hold, then drag. Computer table: drag the ⋮⋮ grip.
  function showNote(msg) {
    setStatus(msg);
    clearTimeout(showNote.t);
    showNote.t = setTimeout(() => { if (!state.loading) setStatus(lastUpdatedText()); }, 2500);
  }
  function startDrag(el, clientY) {
    if (state.sort.key) { showNote('Switch to My order to rearrange'); return; }
    drag = { el, container: el.parentElement, startPageY: clientY + window.scrollY, lastY: clientY, raf: 0,
      before: [...el.parentElement.children].map(n => n.dataset.sym).join(',') };
    el.classList.add('dragging');
    document.body.classList.add('is-dragging');
    try { if (navigator.vibrate) navigator.vibrate(20); } catch (e) { /* no vibration */ }
    const tick = () => {
      if (!drag) return;
      const y = drag.lastY, edge = 70;
      if (y < edge) window.scrollBy(0, -Math.ceil((edge - y) / 5));
      else if (y > window.innerHeight - edge) window.scrollBy(0, Math.ceil((y - window.innerHeight + edge) / 5));
      moveDrag(y);
      drag.raf = requestAnimationFrame(tick);
    };
    drag.raf = requestAnimationFrame(tick);
  }
  // Slide a neighbor smoothly into its new place after it moves in the page.
  function slide(node, change) {
    const a = node.getBoundingClientRect().top;
    change();
    const b = node.getBoundingClientRect().top;
    node.style.transition = 'none';
    node.style.transform = 'translateY(' + (a - b) + 'px)';
    requestAnimationFrame(() => { node.style.transition = 'transform .15s ease'; node.style.transform = ''; });
  }
  function moveDrag(clientY) {
    const el = drag.el, c = drag.container;
    drag.lastY = clientY;
    let dy = clientY + window.scrollY - drag.startPageY;
    el.style.transform = 'translateY(' + dy + 'px)' + (el.tagName === 'LI' ? ' scale(1.02)' : '');
    for (let guard = 0; guard < 50; guard++) {
      const r = el.getBoundingClientRect(), mid = r.top + r.height / 2;
      const prev = el.previousElementSibling, next = el.nextElementSibling;
      const top0 = el.offsetTop;
      if (next && next.dataset.sym && mid > next.getBoundingClientRect().top + next.offsetHeight / 2) {
        slide(next, () => c.insertBefore(next, el));
      } else if (prev && prev.dataset.sym && mid < prev.getBoundingClientRect().top + prev.offsetHeight / 2) {
        slide(prev, () => c.insertBefore(el, prev));
      } else break;
      const shift = el.offsetTop - top0;            // keep the item under the finger after it moves
      drag.startPageY += shift; dy -= shift;
      el.style.transform = 'translateY(' + dy + 'px)' + (el.tagName === 'LI' ? ' scale(1.02)' : '');
    }
  }
  async function endDrag() {
    const d = drag; drag = null;
    cancelAnimationFrame(d.raf);
    d.el.classList.remove('dragging');
    d.el.style.transform = '';
    document.body.classList.remove('is-dragging');
    suppressClick = true; setTimeout(() => { suppressClick = false; }, 350);
    const order = [...d.container.children].map(n => n.dataset.sym).filter(Boolean);
    if (order.join(',') !== d.before && order.length === state.symbols.length) {
      state.symbols = order;
      await kv.set('symbols', state.symbols);
    }
    renderPending = false;
    render();
  }
  function bindReorder(container, itemSel, handleSel) {
    container.addEventListener('pointerdown', e => {
      if (e.button > 0 || drag) return;
      const item = e.target.closest(itemSel);
      if (!item) return;
      const onHandle = handleSel ? e.target.closest(handleSel) : null;
      if (handleSel && !onHandle) return;                       // table rows: grip only
      press = { item, x: e.clientX, y: e.clientY, id: e.pointerId, started: false,
        immediate: !!onHandle && e.pointerType === 'mouse' };
      if (press.immediate) e.preventDefault();
      else press.timer = setTimeout(() => {
        if (press && !press.started) { press.started = true; startDrag(press.item, press.y); }
      }, 450);
    });
    container.addEventListener('contextmenu', e => { if (e.target.closest(itemSel)) e.preventDefault(); });
  }
  document.addEventListener('pointermove', e => {
    if (!press || e.pointerId !== press.id) return;
    if (drag) { moveDrag(e.clientY); return; }
    if (press.started) return;
    const moved = Math.hypot(e.clientX - press.x, e.clientY - press.y);
    if (press.immediate && moved > 3) { press.started = true; startDrag(press.item, press.y); if (drag) moveDrag(e.clientY); }
    else if (!press.immediate && moved > 8) { clearTimeout(press.timer); press = null; }   // a scroll, not a drag
  });
  const endPress = () => {
    if (!press) return;
    clearTimeout(press.timer);
    press = null;
    if (drag) endDrag();
  };
  document.addEventListener('pointerup', endPress);
  document.addEventListener('pointercancel', endPress);
  document.addEventListener('touchmove', e => { if (drag) e.preventDefault(); }, { passive: false });
  bindReorder($('cards'), 'li.card[data-sym]', null);
  bindReorder($('rows'), 'tr[data-sym]', '.grip');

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

  // Hover hints on the trend column headings (PC table).
  // Trend heading: a styled pop-up table instead of a plain text hint.
  document.querySelectorAll('th[data-key="tscore"]').forEach(th => {
    if (th.textContent.trim() !== 'Trend') return;
    const tip = $('trendTip');
    th.addEventListener('mouseenter', () => {
      tip.classList.add('show');
      const r = th.getBoundingClientRect(), w = tip.offsetWidth;
      tip.style.top = (r.bottom + 6) + 'px';
      tip.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + 'px';
    });
    th.addEventListener('mouseleave', () => tip.classList.remove('show'));
    window.addEventListener('scroll', () => tip.classList.remove('show'), { passive: true });
  });
  const chartTh = document.querySelector('th[data-key="spark"]'); if (chartTh) chartTh.title = HINT.chart;
  const prevTh = document.querySelector('th.prevhead'); if (prevTh) prevTh.title = HINT.prev;
  const todayTh = document.querySelector('th[data-key="r1d"]'); if (todayTh) todayTh.title = HINT.today;
  [['tmove', HINT.move], ['tr2', HINT.r2], ['tvoo', HINT.voo]].forEach(([k, h]) => {
    const th = document.querySelector('th[data-key="' + k + '"]'); if (th) th.title = h;
  });
  document.querySelectorAll('th[data-key="tscore"]').forEach(th => { if (th.textContent.trim() === 'Score') th.title = HINT.score; });
  const avgTh = document.querySelector('th.nosort:last-child'); if (avgTh) avgTh.title = HINT.avg;

  // Keep the table's column headings pinned just under the page header.
  function setHeaderHeight() {
    document.documentElement.style.setProperty('--hdr-h', document.querySelector('header').offsetHeight + 'px');
  }
  window.addEventListener('resize', setHeaderHeight);
  setHeaderHeight();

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
    state.chartMode = (await kv.get('chartMode')) || 'candle';
    state.range = (await kv.get('chartRange')) || '1m';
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
