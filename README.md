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
- **2-Mo Chart:** each card shows the last 2 months of closing prices (42 trading days) with the best-fit line dashed (the line the 2-Mo Move and R² come from). The chart is green when that line slopes up and red when it slopes down, so its color always matches the 2-Mo Move, plus today's candle on the right (the dashed line by the candle is yesterday's close). Tap a stock and choose 1D for the day's open, high, low and close. The candle is drawn on its own scale (today's range and yesterday's close), so its size isn't comparable to the line. On a computer, hover over the line for the 2-month start and end closes, the 2-Mo Move, low and high, or over the candle for today's prices.
- **Charts:** tap a stock, then tap a period box (1D, 5D, 1M, 6M, YTD, 1Y) to chart that period. Switch between **Line** and **Candles** at the top right. 1D shows today's candle with its prices labeled. Long periods use weekly candles. Tap or drag on a chart to see that day's or week's open, high, low and close.
- **Alerts, name or remove:** tap the stock.
- **Trend label (start page):** each stock shows Strong uptrend, Uptrend, Strong downtrend, Downtrend, Sideways, "Uptrend, weakening" or "Downtrend, easing," based on the last 2 months (42 trading days):
  - **2 mo:** the change along the best-fit line through the daily closes, as ln(line's end value ÷ its start value), shown as %. It equals the line's slope × 42 and is exactly the number the score uses.
  - **Score:** that move divided by the stock's normal random range (daily volatility over the past year × √42 × 1.1).
  - **R²:** how steadily the price followed the line (0 to 1).
  - **50-day avg:** whether today's price is above or below its 50-day average, and whether today's 50-day average is higher (↑) or lower (↓) than the 50-day average 10 trading days ago.
  - It's an Uptrend or Downtrend when the score is at least 0.9 (or at most −0.9) *and* R² is at least 0.5, otherwise Sideways. If the 50-day check doesn't agree with the direction, it's "weakening" or "easing."
  - **Strong uptrend / Strong downtrend:** the score is at least 2.0 (or at most −2.0) *and* R² is at least 0.7, and the 50-day check agrees. Shown in a deeper color.
  - **Previous trend:** the label before the current one and the day the current one began, for example "Was Strong uptrend until Nov 20." The app works out the label for each past trading day from about 16 months of prices; a new direction (up, down or sideways) counts only once it has held for 3 trading days in a row, with Strong, plain and weakening/easing labels of the same direction counted together. If it hasn't changed, it says "No change in the past year." On a computer it's the **Previous** column.
  - **New badge and notification:** when a stock's trend direction changes (confirmed after 3 trading days), an outlined **New?** badge appears on days 1–2 of the new direction (not confirmed yet), then a solid blue **New** badge from day 3, when it's confirmed, through day 7, and, if notifications are on, you get a notification such as "VHT: Sideways → Uptrend (since Nov 18)", sent once, on the day the change is confirmed. The notification comes when the app refreshes its prices.
  - **Trend history strip:** under each label, a thin bar shows the label for every trading day over the past year (green up, red down, amber weakening/easing, gray sideways), with a tick and letter at the start of each month. On a computer, hover over a segment for its dates and label.
  - **vs. VOO:** the 2-Mo Move minus VOO's 2-Mo Move over the same 42 trading days (both ln). Positive means it beat the market. VOO is downloaded for this even if it isn't on your watchlist.
  - Sort by **Trend score** in the menu at the top right. The historical returns are still on the detail screen's period boxes.
- **Rearrange (My order):** on the phone, press and hold a card for about half a second until it lifts, then drag it up or down; drag near the top or bottom edge to scroll. On a computer, drag the ⋮⋮ grip at the left of a row. Rearranging works only while the sort menu is on My order; your order is saved on that device.
- **Sort:** use the menu at the top right (My order, A–Z, Today, Trend score, Price, 2-Mo Move, R²), on the phone and the computer. On a computer you can also click a column heading: once to sort, again to reverse, a third time to go back to My order. The menu and the headings stay in sync.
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
