// Shared by the app page and the service worker.
// Storage (IndexedDB), price download (Twelve Data), returns and alert logic.
(function (g) {
  'use strict';

  // ---------- Small key/value store on IndexedDB ----------
  const DB_NAME = 'stock-watchlist';
  const STORE = 'kv';
  let dbPromise = null;

  function openDb() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }

  function run(mode, fn) {
    return openDb().then(db => new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req ? req.result : undefined);
      tx.onerror = () => reject(tx.error);
    }));
  }

  const kv = {
    get: key => run('readonly', s => s.get(key)),
    set: (key, value) => run('readwrite', s => s.put(value, key)),
  };

  // ---------- Prices ----------
  // Returns daily bars, newest first: [{d: 'YYYY-MM-DD', o, h, l, c}, ...]
  async function fetchSeries(symbol, apiKey, size) {
    const url = 'https://api.twelvedata.com/time_series'
      + '?symbol=' + encodeURIComponent(symbol)
      + '&interval=1day&outputsize=' + (size || 300)
      + '&apikey=' + encodeURIComponent(apiKey);
    const res = await fetch(url, { cache: 'no-store' });
    const json = await res.json();
    if (json.status === 'error' || !Array.isArray(json.values) || !json.values.length) {
      const err = new Error(json.message || 'No data for ' + symbol);
      err.code = json.code || res.status;
      throw err;
    }
    return json.values
      .map(v => ({
        d: String(v.datetime).slice(0, 10),
        o: Number(v.open), h: Number(v.high), l: Number(v.low), c: Number(v.close),
      }))
      .filter(v => isFinite(v.c))
      .map(v => (isFinite(v.o) && isFinite(v.h) && isFinite(v.l)) ? v : { d: v.d, c: v.c });
  }

  // ---------- Returns ----------
  // Date string `months` months before dstr (clamped to the end of the month).
  function monthsBack(dstr, months) {
    const [y, m, d] = dstr.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1 - months, 1));
    const daysInMonth = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).getUTCDate();
    t.setUTCDate(Math.min(d, daysInMonth));
    return t.toISOString().slice(0, 10);
  }

  // Close on the given date, or the most recent trading day before it.
  function closeOnOrBefore(vals, dstr) {
    for (const v of vals) if (v.d <= dstr) return v.c;
    return null;
  }

  function pct(now, then) {
    return (then && now != null) ? (now / then - 1) * 100 : null;
  }

  function computeReturns(vals) {
    if (!vals || !vals.length) return null;
    const last = vals[0];
    const year = Number(last.d.slice(0, 4));
    // Only use a past close if the history actually reaches back that far.
    const oldest = vals[vals.length - 1].d;
    const back = target => (target >= oldest ? closeOnOrBefore(vals, target) : null);
    return {
      price: last.c,
      date: last.d,
      r1d: pct(last.c, vals[1] && vals[1].c),
      r5d: pct(last.c, vals[5] && vals[5].c),
      r1m: pct(last.c, back(monthsBack(last.d, 1))),
      r6m: pct(last.c, back(monthsBack(last.d, 6))),
      rytd: pct(last.c, back((year - 1) + '-12-31')),
      r1y: pct(last.c, back(monthsBack(last.d, 12))),
    };
  }

  // ---------- Trend ----------
  // Settings agreed for the trend label.
  const TREND = {
    days: 42,            // about 2 months of trading days
    volDays: 250,        // past year of daily moves for the stock's normal volatility
    slopeFactor: 1.1,    // a best-fit line's change varies ~10% more than an endpoint change
    minScore: 0.9,       // the move must be at least this many "random ranges"
    minR2: 0.5,          // and the path at least this steady
    strongScore: 2.0,    // "Strong" tier: about twice the normal random range
    strongR2: 0.7,       // and a clearly steady path
    avgDays: 50,         // 50-day average
    avgLookback: 10,     // compared with the 50-day average 10 trading days ago
  };

  // vals: daily bars, newest first. Returns null if there isn't enough history.
  function computeTrend(vals) {
    const T = TREND;
    if (!vals || vals.length < Math.max(T.days + 1, T.avgDays + T.avgLookback)) return null;

    // 1. Daily volatility: standard deviation of daily log changes over the past year.
    const nVol = Math.min(T.volDays, vals.length - 1);
    const rets = [];
    for (let i = 0; i < nVol; i++) rets.push(Math.log(vals[i].c / vals[i + 1].c));
    const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
    const vol = Math.sqrt(rets.reduce((a, r) => a + (r - mean) * (r - mean), 0) / (rets.length - 1));

    // 2. Best-fit line through the log of the last days+1 closes (days daily steps), oldest first.
    const ys = vals.slice(0, T.days + 1).reverse().map(v => Math.log(v.c));
    const n = ys.length;
    const xm = (n - 1) / 2, ym = ys.reduce((a, b) => a + b, 0) / n;
    let sxy = 0, sxx = 0, syy = 0;
    ys.forEach((y, x) => { sxy += (x - xm) * (y - ym); sxx += (x - xm) * (x - xm); syy += (y - ym) * (y - ym); });
    const slope = sxy / sxx;                                  // log change per day
    const r2 = syy > 0 ? (sxy * sxy) / (sxx * syy) : 0;

    // 3. Trend move along the line, the random range, and the score.
    const lineChange = slope * T.days;                        // in log terms
    const move = lineChange * 100;                            // ln change of the line, in % (the number the score uses)
    const randomRange = vol * Math.sqrt(T.days) * T.slopeFactor;
    const score = randomRange > 0 ? lineChange / randomRange : 0;

    // 4. 50-day check: price vs. today's 50-day average, and today's average vs. 10 trading days ago.
    const avg = (from) => vals.slice(from, from + T.avgDays).reduce((a, v) => a + v.c, 0) / T.avgDays;
    const avgNow = avg(0), avgThen = avg(T.avgLookback);
    const aboveAvg = vals[0].c > avgNow;
    const avgRising = avgNow > avgThen;

    // 5. Label.
    const strong = Math.abs(score) >= T.minScore && r2 >= T.minR2;
    let label = 'Sideways', kind = 'side';
    if (strong && score > 0) {
      if (aboveAvg && avgRising) {
        if (score >= T.strongScore && r2 >= T.strongR2) { label = 'Strong uptrend'; kind = 'sup'; }
        else { label = 'Uptrend'; kind = 'up'; }
      }
      else { label = 'Uptrend, weakening'; kind = 'warn'; }
    } else if (strong && score < 0) {
      if (!aboveAvg && !avgRising) {
        if (score <= -T.strongScore && r2 >= T.strongR2) { label = 'Strong downtrend'; kind = 'sdown'; }
        else { label = 'Downtrend'; kind = 'down'; }
      }
      else { label = 'Downtrend, easing'; kind = 'warn'; }
    }
    return { label, kind, move, score, r2, vol: vol * 100, randomRange: randomRange * 100,
      avgNow, avgThen, aboveAvg, avgRising };
  }

  // ---------- Previous trend ----------
  // Works out the label for each past trading day, then finds the trend before the current one.
  // The hold counts by direction: up (Strong uptrend, Uptrend, "Uptrend, weakening"),
  // down (Strong downtrend, Downtrend, "Downtrend, easing") or sideways.
  // A new direction counts only once it has held for `hold` trading days in a row.
  const directionOf = kind => (kind === 'sup' || kind === 'up') ? 'up'
    : (kind === 'sdown' || kind === 'down') ? 'down'
    : kind === 'warn' ? null : 'side';
  // The label for every past trading day that has enough history, oldest → newest.
  function computeHistory(vals) {
    const days = [];
    for (let k = vals.length - 1; k >= 0; k--) {
      const t = computeTrend(vals.slice(k));
      if (!t) continue;
      const dir = directionOf(t.kind) || (t.label.startsWith('Uptrend') ? 'up' : 'down');
      days.push({ d: vals[k].d, label: t.label, kind: t.kind, dir });
    }
    return days;
  }
  function computePrevious(vals, hold, history) {
    hold = hold || 3;
    const days = history || computeHistory(vals);
    if (!days.length) return null;
    // Confirmed direction segments; each remembers the label on its last day.
    const segs = [{ dir: days[0].dir, start: days[0].d, last: days[0], startIdx: 0 }];
    let run = null;                                    // { dir, start, len, last }
    for (let i = 1; i < days.length; i++) {
      const cur = segs[segs.length - 1], day = days[i];
      if (day.dir === cur.dir) { cur.last = day; run = null; continue; }
      if (run && run.dir === day.dir) { run.len++; run.last = day; }
      else run = { dir: day.dir, start: day.d, len: 1, last: day, startIdx: i };
      if (run.len >= hold) { segs.push({ dir: run.dir, start: run.start, last: run.last, startIdx: run.startIdx, confIdx: i }); run = null; }
    }
    const today = days[days.length - 1], lastSeg = segs[segs.length - 1];
    const pick = seg => ({ label: seg.last.label, kind: seg.last.kind });
    if (today.dir === lastSeg.dir) {
      if (segs.length < 2) return { prev: null, days: days.length };
      // confirmedAgo: trading days since the change was confirmed (0 = confirmed today).
      return { prev: pick(segs[segs.length - 2]), until: lastSeg.start, days: days.length,
        dir: lastSeg.dir, confirmedOn: days[lastSeg.confIdx].d, confirmedAgo: days.length - 1 - lastSeg.confIdx };
    }
    // Today's direction is new (not yet held 3 days): the previous one is the last confirmed direction.
    let i = days.length - 1;
    while (i > 0 && days[i - 1].dir === today.dir) i--;
    // pending: the new direction has appeared but hasn't held 3 days yet (pendingDays = 1 or 2).
    return { prev: pick(lastSeg), until: days[i].d, days: days.length, pending: true, pendingDays: days.length - i };
  }

  // ---------- Alerts ----------
  // alerts: { SYM: { above: number|null, below: number|null, firedAbove: bool, firedBelow: bool } }
  // Fires once when the price crosses a level; re-arms when it moves back.
  // Mutates `alerts` and returns the messages for newly crossed levels.
  function evaluateAlert(alerts, symbol, price) {
    const a = alerts[symbol];
    const msgs = [];
    if (!a || price == null) return msgs;
    const money = n => '$' + Number(n).toFixed(2);
    if (a.above != null) {
      if (price >= a.above && !a.firedAbove) {
        a.firedAbove = true;
        msgs.push(symbol + ' is at ' + money(price) + ', above your ' + money(a.above) + ' alert');
      } else if (price < a.above) {
        a.firedAbove = false;
      }
    }
    if (a.below != null) {
      if (price <= a.below && !a.firedBelow) {
        a.firedBelow = true;
        msgs.push(symbol + ' is at ' + money(price) + ', below your ' + money(a.below) + ' alert');
      } else if (price > a.below) {
        a.firedBelow = false;
      }
    }
    return msgs;
  }

  function isTriggered(alerts, symbol, price) {
    const a = alerts[symbol];
    if (!a || price == null) return false;
    return (a.above != null && price >= a.above) || (a.below != null && price <= a.below);
  }

  g.SW = { kv, fetchSeries, computeReturns, computeTrend, computePrevious, computeHistory, TREND, monthsBack, evaluateAlert, isTriggered };
})(typeof self !== 'undefined' ? self : globalThis);
