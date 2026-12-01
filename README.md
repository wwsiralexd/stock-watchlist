# Stock Watchlist

A small installable web app (PWA). It shows a watchlist with the price and 1D, 5D, 1M, 6M, YTD and 1Y returns, plus price alerts. Prices are end-of-day or delayed, from Twelve Data.

## 1. Get a free Twelve Data API key
Sign up at https://twelvedata.com/pricing and choose the free plan. Copy your API key from the dashboard.

## 2. Put the app on GitHub Pages
1. Sign in to https://github.com and click **New repository**.
2. Name it `stock-watchlist`, make it **Public**, and click **Create repository**.
3. Click **uploading an existing file**, drag in every file from this folder, and click **Commit changes**.
4. Go to **Settings → Pages**. Under "Branch," choose `main` and `/ (root)`, then click **Save**.
5. Wait a minute or two. The app will be at `https://wwsiralexd.github.io/stock-watchlist/`

## 3. Install it on your phone
1. Open that address in Chrome on your phone.
2. Tap **⋮ → Add to home screen → Install**.
3. Open the app, paste your API key in Settings ⚙, and tap **Save**.
4. In Settings, tap **Turn on notifications** if you want alerts.

## Using it
- **Add a ticker:** type it in the box below the list.
- **Today's candle:** each card shows today's candle next to the 1-month line (the dashed line is the previous close), with the day's open, high, low and close (O/H/L/C) underneath.
- **Charts:** tap a stock, then tap a period box (1D, 5D, 1M, 6M, YTD, 1Y) to chart that period. Switch between **Line** and **Candles** at the top right. 1D shows today's candle with its prices labeled. Long periods use weekly candles. Tap or drag on a chart to see that day's or week's open, high, low and close.
- **Alerts, name or remove:** tap the stock.
- **Sort:** on your phone, use the menu at the top right (My order, A–Z, Today, 5 days and so on). On a computer, tap a column heading. Tap it again to reverse the order, and a third time to go back to your own order.
- **Refresh:** tap ↻ any time. The free plan allows 8 requests a minute, so loading all 17 tickers takes about 2 minutes.
- **Automatic refresh:** while the app is open, it refreshes every 15 minutes on weekdays during US market hours (8:30 AM–4:00 PM Central, including 30 minutes after the close for closing prices). The top of the screen shows when prices were last updated and when the next refresh is due. You can change it to 30 minutes, every hour or off in Settings ⚙. Market holidays aren't skipped.

## How alerts work
- Each time the app loads prices, it checks your alert levels. A row whose level has been reached gets a yellow bar, and you get a notification if notifications are on.
- An alert notifies you once when the price crosses the level. It re-arms after the price moves back.
- While the app is closed, Chrome may check your alerts in the background now and then (up to 8 tickers). Chrome decides how often, so treat this as a bonus and don't count on it for timing.

## Privacy
Your API key, watchlist and alerts are saved only on your phone. The GitHub page contains only the app.

## Updating the app later
Upload the changed files to the repository. Also change `VERSION` at the top of `sw.js` (for example, from `v3` to `v4`) so phones pick up the new version. The app reloads itself once the new version has downloaded.
