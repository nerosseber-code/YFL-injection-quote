# 注塑報價系統檢修報告

Reviewed the existing single-page app (`index.html`): mold quotes (customer-owned and shared), private and public part quotes, inquiry estimates, the material library, history, orders, and cloud sync. Quotation math now lives in `quote-core.js` so the same functions run in the page and in Node tests. The formulas are unchanged except for the two calculation bugs called out below.

## Bugs found and fixed

1. **Material price could not be overridden.** Choosing a listed resin hid the price field. On an inquiry, the calculation also preferred the catalog `data-price` over whatever was typed. The price field is now always visible. The typed number is what the quote uses.
2. **Inquiry history stored a blank unit price.** `calcInquiry` read `totalUnitCost`, which the calculator never returned, so history saved `undefined` / `NaN` and no part lines. It now saves the real unit price, the total, and each part.
3. **Part-quote result table was misaligned.** The header had six columns (including 底價 and 小計) but each row had five cells, so the line total sat under 底價 and the minimum price was missing. Rows now show suggested price, minimum price, and line total.
4. **Fixed cost was divided by the yield rate twice** whenever an order quantity was entered. The per-piece fixed cost was already divided by yield, and then the whole direct cost was divided by yield again. Yield is now applied once, on the total direct cost, which is what the no-order-quantity path already did. See the formula note below.
5. **A profit rate of 0% became 20%, and a runner loss of 0% became 8%.** Empty fields still use those defaults. A typed `0` is now a real zero.
6. **An empty public-mold amortization batch charged the entire mold on every piece.** A blank or zero batch now adds no amortization. A filled batch still divides mold cost by that quantity.
7. **Changing mold steel did not refresh the estimated mold cost.** Changing the mold type did. Steel now uses the same price table.
8. **The mold result showed two identical “生成合同” buttons.** One remains.
9. **“進行中訂單” counted collected orders.** The home stat treated every status other than `paid` as active, but the finished status is `collected`. Collected orders are no longer counted as in progress. Shipped orders still count as awaiting payment.
10. **WhatsApp links dropped only the first non-digit.** `+852 9123-4567` became `852 9123-4567`. Every digit is kept.
11. **Cloud sync reported success when the request failed**, and uploading the same quote again was a conflicting POST. Failed responses now surface as a failure. Uploads use Supabase upsert (`resolution=merge-duplicates`) so a second sync updates the same id.

## Formula note

Part and inquiry direct cost is still:

`material + electricity + labor + fixed + surface + pack + mold amortization`, then divided by the yield rate, then multiplied by `1 + profit` (and by `1 + minimum profit` for the floor price).

Material is still `(grams / 1000) × price per kg × (1 + runner%)`.

Electricity is still `(kW × electricity rate) / pieces per hour`. Part labor is still `(hourly wage × labor coefficient / machines per worker) / pieces per hour`. Inquiry labor is still `(hourly wage / machines per worker) / pieces per hour` — the 0.5 / 0.7 / 1.0 labor type exists only on the part form, and that difference was left as-is.

What changed inside fixed cost, only when an order quantity is entered:

- Before: `(monthly fixed × machine-hour share) / (order quantity × yield)`, and the sum was divided by yield again.
- Now: `(monthly fixed × machine-hour share) / order quantity`, and the sum is divided by yield once.

Machine-hour share is still `min(order hours / (work days × 8), 1)`, with order hours = `order quantity / pieces per hour`. If the order quantity is left blank, fixed cost is still monthly fixed ÷ (daily capacity × work days).

A yield, cycle, cavity, or labor coefficient of `0` still falls back to the old default, because those values cannot be used as divisors. Profit and runner loss do not.

## Tests

```text
npm test
```

which runs:

```text
node --test tests/quote.test.js
```

Result: **22 passed, 0 failed** after the RMB-only change (`npm test`).

Covered: part cost against the preserved formula, single yield adjustment, zero profit and zero runner, blank defaults, public-mold amortization, manual price over catalog and reference, reference updates only for unlocked materials, resin-to-futures matching (PP / PE / PVC, not PET, TPE, ABS, PS), Eastmoney payload parsing (CNY per kg, source, timestamp), optional API key sent only when set, inquiry history, order counts, WhatsApp digits, and the page wiring.

A separate browser pass against `http://127.0.0.1:8765` (system Chrome) selected PP, showed the live reference, kept a typed `9.5` after a refresh, adopted `8.781`, generated a six-column result, updated an S136 mold to `45000`, and saved an inquiry whose material line used the typed `20` CNY/kg (`0.216` per piece) instead of the catalog.

## Live / reference material prices

Source: Eastmoney’s public delayed quotes for Dalian Commodity Exchange main continuous futures. No API key. Checked from this environment on 28 Nov 2026:

| Resin | Contract | Last price | Per kg | Quote time (Asia/Shanghai) |
| --- | --- | --- | --- | --- |
| PP 聚丙烯 | `114.ppm` 聚丙烯主連 | 8781 CNY/ton | 8.781 CNY/kg | 2026/11/27 22:59 |
| PE 聚乙烯 | `114.lm` 聚乙烯主連 (LLDPE futures) | 8345 CNY/ton | 8.345 CNY/kg | 2026/11/27 23:00 |
| PVC | `114.vm` PVC主連 | 5073 CNY/ton | 5.073 CNY/kg | 2026/11/27 23:00 |

The app loads this when it opens and from **設置 → 讀取原料行情**. On a quote line the caption shows the source (`東方財富行情 · 大商所…主連（期貨主力，非現貨牌號）`), the Shanghai timestamp, and `CNY`. These are exchange futures, not spot grades and not a supplier’s invoice price.

ABS, PC, POM, PA66, TPE, PS, and HIPS have no equally reliable free spot feed, so they stay on the manual catalog and the UI says there is no live quote. The app does not invent a price for them.

## Quotation currency

Every quote, contract, PDF, history row, and order is in RMB. The code stored on a quote is `CNY`, and the forms show **人民幣（CNY）**. There is no HKD or USD selector and no exchange-rate or `未換匯` path.

Labor, power, mold, and material amounts were already entered as 元. The old currency control only changed the label, so switching the label to CNY matches the numbers. Older records saved as HKD or USD are relabeled `CNY` when the app opens. Their figures are not multiplied by a rate.

A later source plugs into `fetchMaterialReferences` in `quote-core.js`. Set `MATERIAL_PRICE_URL` (Node) or `window.IMQ_PRICE_URL` (browser) to either the Eastmoney JSON shape or `{ quotes: [{ code, pricePerKg, currency, source, timestamp }] }` with codes `ppm`, `lm`, and `vm`. If that source needs a key, set `MATERIAL_PRICE_API_KEY` or `window.IMQ_PRICE_API_KEY`. It is sent only as a Bearer token. `.env.example` has empty placeholders. This static page cannot read a `.env` file by itself.

## Manual override

A manual number always wins.

- The part and inquiry price boxes are always editable. Typing sets that line to **手動單價（優先於行情）**. A later refresh does not replace it.
- **採用參考價** copies the futures price onto that line only. If the resin or the typed price changes while that quote is still loading, the late result is discarded. A reference refresh writes the stored price and the visible field together, so a focused field cannot show one number while the quote uses another.
- In the material library every row stays editable. Existing and new prices are **手動鎖定** unless you press **改用參考價**, which is the only way a refresh replaces that library price. Save settings afterward so the next quote form picks it up.
- Choosing another resin loads that resin’s library price (or its reference, if that row is unlocked). That is a new selection, not a silent overwrite of a number you already typed for the previous resin.

## How to run

Open `index.html` with `quote-core.js` in the same folder, or:

```text
python3 -m http.server 8765
```

Then visit `http://127.0.0.1:8765/`.

Tests:

```text
npm test
```

No install is required. Node 22 was used here.

## Limitations

- Futures are not spot resin prices, and they are not official shipping prices. Night-session and holiday quotes stay at the last trade; the timestamp is the one to trust.
- No free live feed for ABS, PC, POM, PA66, TPE, PS, or HIPS.
- Quotation is RMB only. There is no conversion into or out of HKD or USD.
- Inquiry labor still ignores the part-form labor coefficient.
- Camera recognition needs `window.IMQ_ANTHROPIC_API_KEY`. Without it the button says to enter the data by hand. No key is stored in the repo.
- Cloud sync still uses the anon key that was already in the public page. Failed syncs are no longer reported as success. This change was not verified against the live Supabase project, so a schema mismatch would show as a sync error rather than a silent success.
- The English PDF contract is still the older summary and does not list every part line.
