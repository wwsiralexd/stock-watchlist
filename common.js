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

  g.SW = { kv, fetchSeries, computeReturns, monthsBack, evaluateAlert, isTriggered };
})(typeof self !== 'undefined' ? self : globalThis);
