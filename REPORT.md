# IMQ V2 report

The quotation app is rebuilt around a machine hour rate. The previous electricity-plus-wage-plus-volume formula is still in `legacyCalcPartCost` and `legacyCalcInquiry` so the old tests and the 157.06 note can be recomputed. New screens call `quotePart`.

## What was read

`RESEARCH.md` lists each source, what was actually on the page or in the repository, the license, the cost structure, and what must not be copied into a Chinese molding plant. No foreign machine rate, wage, power tariff or overhead percentage is a default here.

## What changed

- Cost hour from purchase, salvage, life, measured kW, load, tariff and maintenance, divided by that press's normal hours. A typed market processing hour is the other path, and a burdened processing hour does not get electricity, labor, depreciation or plant admin added again.
- Good parts per hour use cycle, cavities, yield and run efficiency. Runner and regrind sit on the shot. Setup, trial and purge sit on the batch. Plant fixed cost sits on the plant's normal hours, so one order cannot absorb the month and a quiet month cannot raise the quote.
- Three strategies: standard margin on price (the margin is an input), a typed market unit price, and an idle-capacity price from variable cost. Idle is refused when utilisation is 100% or more, and the opportunity cost of the hour is shown. A target price is reversed into profit, contribution, fixed-cost coverage and a feasible / not feasible flag. A price under full cost stays on the screen as a loss.
- Factory page: monthly fixed cost, normal hours, utilisation per press, revenue, contribution, coverage, break-even turnover, idle-hour loss, operating profit. It does not rewrite a part's fixed-cost rate.
- The customer download and the internal download are UTF-8 CSV files (`.csv`) that Excel can open. They are not `.xlsx` workbooks. The customer file lists the commercial lines only. The internal file and the on-screen cost block keep the floor and the loss. Tooling is a separate amount. Customer-supplied resin and customer-supplied mold are modes. Quantity breaks, MOQ, lead time, validity, pre-tax and tax-included prices, and a product image are on the quote.
- Standard margin is an empty field until someone types it. A blank margin does not become 20%. Settings for electricity, daily capacity, and profit open empty.
- Currency remains `QUOTE_CURRENCY = 'CNY'`. Older HKD or USD history rows are relabeled CNY and are not multiplied. The DCE PP/PE/PVC feed is still a delayed futures reference. A typed resin price wins. The on-screen and PDF wording says the futures figure is not an ex-works price.
- Catalog resin prices shipped with the app are `example: true`. `EXAMPLE_RATES` is a single 120 t row at a round 100 元/h, also `example: true`, loaded only from 載入示例費率. A quote that uses either one has `official: false` and an 示例 flag. Empty rates do not become a number.

## The 157.06 anomaly

See `FORMULAS.md`. Commit `508214d` stored 良品率 97 and then computed `1 - 97/100 = 0.03`, so the direct cost was divided by 3% instead of by 97%. `legacyInvertedYieldUnit(3.9265, 97, 20)` is 157.06. The same bug on the 10 g fixture in the old tests prints 83.08 rather than 2.57. A saved 次品率 of 3 is migrated to a 97% good-part rate when the settings were not marked `yieldMeansGoodRate`.

## How to run

```text
npm test
```

which is `node --test tests/*.js`. No install. Node 22 was used here. `tests/quote.test.js` keeps the previous material-feed, history, currency and page-wiring checks, and calls the legacy formula where it is asserting that formula. `tests/mhr.test.js` covers the new engine.

Open the app with `quote-core.js` beside `index.html`, or:

```text
python3 -m http.server 8765
```

Then use `http://127.0.0.1:8765/`.

## Example rates

`EXAMPLE_RATES.example` is true. The load button copies that row into the machine list with the checkbox set. The customer sheet then carries `exampleNotice: 示例測算，非正式報價`. Clearing the checkbox and typing the factory's own hour, and typing the resin price, is what makes `official` true. Nameplate kW in `HAITIAN_POWER` is motor size, not a tariff, and the cost hour uses it only when someone types that kW into the press.

## Limitations

- Cycle time, yield and run efficiency are typed. The app does not estimate cooling from wall thickness.
- A burdened market hour cannot be split back into electricity and depreciation. Contribution math treats that whole hour as variable, because it is a processing charge incurred by running. Use the cost-hour path when the fixed/variable split has to be the factory's own accounts.
- VAT is whatever is typed. A blank VAT leaves the tax-included price empty.
- The English customer PDF lists the commercial lines. It is not a full bilingual contract with every legal clause translated line by line.
- Cloud sync still uses the anon key that was already on the public page. It was not re-tested against the live Supabase project.
- Camera recognition still needs `window.IMQ_ANTHROPIC_API_KEY`. No key was added.
- Default resin numbers in the catalog are examples until someone types or saves their own. Futures remain a reference.


## V2.1 review release
Corrected changeover cost classification and labor invariance, prevented incomplete part omission, restricted formal release, preserved stored currency labels, sanitized formula prefixes in CSV, and folded advanced pricing and fee fields. Real plant data and live Supabase permissions remain unverified. No existing local storage is deleted. Historical part quotes must be recalculated for formal release.
