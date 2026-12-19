# Formulas — old engine and MHR engine

Currency is CNY throughout. A typed material price wins over the catalog and over the Dalian futures reference. The futures price is never an ex-works resin price.

## Old engine (still callable as `legacyCalcPartCost`)

This is the formula that was on `main` after PR #1. It is not used for new quotes.

```
pieces per hour = (3600 / cycle seconds) × cavities
material        = (grams / 1000) × price per kg × (1 + runner%)
electricity     = (nameplate kW × 0.85 元/kWh) / pieces per hour
labor           = (50 元/h × labor coefficient / machines per worker) / pieces per hour
fixed           = monthly fixed / (daily pieces × work days)          if no order quantity
                = monthly fixed × min(order hours / (work days × 8), 1) / order quantity
direct          = (material + electricity + labor + fixed + surface + pack + amort) / yield
price           = direct × (1 + profit%)          markup on cost
floor           = direct × (1 + minimum profit%)
```

Blank profit became 20%. Blank runner became 8%. Blank yield became 97%. Nameplate kW for 120 t was 22. Those fallbacks are inside `legacyCalcPartCost` only.

### Worked old example (the test fixture)

10 g, 12 元/kg, runner 8%, 120 t, 30 s, 1 cavity, pack 1.5, yield 97%, labor coefficient 0.7, wage 50, tariff 0.85, no monthly fixed, no order quantity.

```
pieces per hour = 3600/30 = 120
material        = 0.010 × 12 × 1.08 = 0.1296
electricity     = 22 × 0.85 / 120 = 0.1558333
labor           = 50 × 0.7 / 120 = 0.2916667
raw             = 0.1296 + 0.1558333 + 0.2916667 + 1.5 = 2.0771
direct          = 2.0771 / 0.97 = 2.141340
price           = 2.141340 × 1.20 = 2.569608
```

`legacyCalcPartCost` returns that price. Recompute it from the lines above.

## Why a quote could print 157.06

Commit `508214d` (7 Mar 2026) renamed 次品率 to 良品率 and stored 97, but the divisor stayed:

```
yieldRate = 1 - (field / 100)     // comment in that commit: "e.g. 97%"
direct    = raw / yieldRate
price     = direct × (1 + profit%)
```

With the field at 97:

```
yieldRate = 1 - 0.97 = 0.03
```

A 97% good-part rate was priced as a 3% good-part rate. Against dividing by 0.97, every yuan of direct cost is multiplied by 0.97/0.03 = 32.333.

The same raw as the fixture above:

```
price = 2.0771 / 0.03 × 1.20 = 83.084
```

which is `legacyAnomalyExample().invertedUnitAtDefaults`.

The 157.06 figure is the same identity at a higher raw:

```
3.9265 / 0.03 × 1.20 = 157.06
```

`legacyInvertedYieldUnit(3.9265, 97, 20)` rounds to 157.06. The original on-screen part weight was not in the repository. 3.9265 is a reconstructed raw direct cost chosen because it produces 157.06 under this divisor. The same bug on the 10 g fixture above prints 83.08 instead of 2.57. The mechanism is the divisor, not a stored product. A saved settings value of `3` from the old 次品率 field, read later as a 良品率 and divided by 100, is the same 0.03. `interpretGoodRate(3)` now migrates that saved scrap percent to a 97% good-part rate unless the caller sets `meansGoodRate: true`.

Two other old blow-ups, already partly fixed before V2, are the same family of "one customer's piece carries the factory":

- v4 `monthVol = gv(..., 1) || 1` put the whole monthly fixed cost on every piece when 本月總產量 was blank. With the placeholder 5000+3000+8000+1000 and a 50 g / 22 元 part, that price is about 20,406, not 157.06.
- An empty public-mold batch used `amortQty || 1`, so the mold was charged on every piece. V2 leaves the unit price unchanged and reports `amortQty` missing instead.

## New engine (MHR)

Nothing below is a default. Every rate is an argument. If a required argument is blank, `quotePart` returns `ok: false` and no price.

### Normal hours

```
normal hours = work days × hours per day × availability%
```

Availability is planned uptime after planned maintenance. If several presses are listed, the plant total is the sum of their normal hours. A typed `normalHours` overrides the calendar.

### Cost hour of one press

```
depreciation per month = (purchase − salvage) / (life years × 12)
electricity per month  = kW × load% × tariff × normal hours of this press
labor in the rate      = (wage / machines per worker) × normal hours     only if includeLabor
monthly                = depreciation + electricity + maintenance + labor in the rate + space
cost hour              = monthly / normal hours of this press
```

### Market hour

A typed processing charge. `scope: 'burdened'` already contains power, labor, depreciation and plant admin, so those lines are zero. `scope: 'machine'` is the press only: shared labor and plant admin are added beside it, and power is not added a second time.

### Good parts per hour

```
shots per hour = 3600 / cycle seconds
good parts per hour = shots per hour × cavities × yield% × run efficiency%
```

Run efficiency is short stops during the scheduled hour. Changeover is not inside it.

### Material

```
runner per shot = grams per shot, or part grams × runner% × cavities
charged shot    = part grams × cavities + runner per shot × (1 − regrind%)
grams per good  = charged shot / (cavities × yield%)
material        = grams per good / 1000 × price          (0 if the customer supplies resin)
wastage grams   = grams per good − part grams
```

Yield is applied here and in the hour rate. It is not applied again to the sum. With regrind 0, one cavity and runner as a percent of the part, this matches the old material line `(grams/1000) × price × (1+runner%) / yield`.

### The piece

```
machine per part = hourly / good parts per hour
labor per part   = 0 if the hour already includes labor, else (wage / machines per worker) / good parts per hour
plant per part   = 0 if the hour is a burdened processing charge,
                   else (plant fixed per month / plant normal hours) / good parts per hour
setup per part   = (changeover hours × hourly + purge + trial + other startup) / batch quantity
full cost        = material + machine + labor + plant + setup + surface + pack + tooling in the unit
variable cost    = material + variable part of the hour + labor + setup + surface + pack + tooling in the unit
fixed cost       = fixed part of the hour (depreciation and space) + plant per part
```

Plant fixed per part does not change when the batch changes. Only setup does. Tooling stays off the unit price unless `includeToolingInUnit` and a positive `amortQty` are both set. A blank amortisation quantity does not charge the mold. Customer-owned mold and customer-owned resin contribute 0.

### Three prices

Margin is a share of the selling price, not a markup on cost, and it is an argument:

```
standard price = full cost / (1 − margin%)
market price   = the typed competitor or target unit price
idle price     = variable cost / (1 − idle margin%)     only when utilisation < 100%
```

Idle margin may be 0, so the price equals variable cost. That price is below full cost on purpose, and `belowFullCost` plus `lossPerPart` stay on the internal sheet. If utilisation is 100% or more, idle `price` is null, `blocked` is true, `reason` is `capacity_full`, and

```
opportunity per part = opportunity per hour / good parts per hour
```

### Target price

```
profit                 = target − full cost
margin on price        = profit / target
contribution           = target − variable cost
contribution margin    = contribution / target
fixed coverage         = contribution / fixed cost per part
feasible               = target ≥ full cost                         when the press is not full
                       = target ≥ full cost + opportunity per part  when the press is full
```

A target under full cost sets `belowFullCost` and a positive `lossPerPart`. The loss is not replaced with the full-cost price.

### Tax and tiers

```
tax-included = pre-tax × (1 + VAT%)     omitted when VAT is blank
```

Each quantity break recomputes setup over that quantity. The hour, the resin and the plant rate stay put.

### Worked new example

One press, normal hours 25 × 8 × 80% = 160. Purchase 192,000, salvage 0, life 10 years, 20 kW at 50% load, tariff 0.8 元/kWh, maintenance 320 per month, labor not inside the rate.

```
depreciation = 192000 / 120 = 1600 per month
electricity  = 20 × 0.5 × 0.8 × 160 = 1280 per month
cost hour    = (1600 + 1280 + 320) / 160 = 20
```

Part: 10 g, 10 元/kg, no runner, regrind 0, 36 s, 1 cavity, yield 100%, run efficiency 100%, batch 200, changeover 2 h, pack 0.05. Wage 30 元/h, one operator for two presses. Plant fixed 16,000 per month. Margin 20% of price. VAT 13%.

```
good parts per hour = 3600/36 = 100
material            = 0.010 × 10 = 0.10
machine             = 20 / 100 = 0.20
  of which variable hour (electricity + maintenance) = 10, so 0.10
  and fixed hour (depreciation) = 10, so 0.10
labor               = (30 / 2) / 100 = 0.15
plant               = (16000 / 160) / 100 = 1.00
setup               = (2 × 20) / 200 = 0.20
variable cost       = 0.10 + 0.10 + 0.15 + 0.20 + 0.05 = 0.60
fixed cost          = 0.10 + 1.00 = 1.10
full cost           = 1.70
standard price      = 1.70 / 0.80 = 2.125
tax-included        = 2.125 × 1.13 = 2.40125
```

Same part, batch 400: setup falls to 0.10 and the plant line stays 1.00.

Putting the wage inside the cost hour does not leave the full cost unchanged. On the running hour the labor line becomes 0 and the machine line rises by 0.15, so machine + labor stays 0.35. Setup is also priced at that hour, so the 2 h changeover picks up the folded-in labor: 2 × 15 / 200 = 0.15. Full cost rises from 1.70 to 1.85. The automated check of this path asserts only machine + labor, not the setup line.

A burdened market hour of 50 元 replaces machine, labor and plant with a single 0.50. Electricity is not added beside it.

### Plant month

```
contribution        = revenue − variable cost of the month's orders
coverage            = contribution / monthly fixed
break-even turnover = monthly fixed / (contribution / revenue)
idle loss           = max(0, normal hours − actual hours) × (monthly fixed / normal hours)
operating profit    = contribution − monthly fixed
```

`analyzePlant` does not return a new per-part rate. The quote's plant line stays `monthly fixed / normal hours / good parts per hour`.

## Customer sheet and internal sheet

The customer object has product, image, material name, weight, quantity breaks, pre-tax and tax-included unit prices, tooling as its own amount, customer-supplied material or mold as a label, MOQ, lead time and validity. It does not have full cost, floor price, margin, hour rate, labor, electricity or opportunity cost. `customerDocumentLeaks` checks the JSON keys. The internal object has the cost lines, the floor (the full cost), the loss if the price is below it, and the reverse calculation.


## V2.1 correction (2026-11-28)
Changeover uses the same full hourly rate as production: machine + separate labor + shared plant overhead. Variable setup = hours × (variable machine hour + separate labor) + purge + trial + startup; fixed setup = hours × (fixed machine hour + shared plant rate). Both are spread by each tier quantity. In the worked example setup is 270/200 = 1.35, variable cost 0.65, fixed cost 2.20, full cost 2.85, standard price 3.5625; folding labor into the machine rate gives the same result. The V2 worked values above are historical, not the V2.1 output. The plant page requires the actual reconciled total fixed cost including depreciation. Loss-making, below-MOQ, sample, reference and invalid-quantity quotes are internal only.

## 多模具成套報價（內部試算）

適用於同料、多台並行、各模按需開機的訂單。每套淨重已合計所有零件。
模具折合套數／時 = 3600 ÷ 秒數 × 穴數 × 運轉效率 ÷ 每套需求件數。
取各模最低值為配套產能，機費及看機工資分別按各自套數分攤後加總。
若機費已含人工，該模看機人數填零。後加工按每套實付工資填寫。
每卷有效貼件數已扣裁切損耗，另計終檢淘汰的整套成本。
保本價 = （淨料及水口 + 機費及看機人工 + 五金 + 膜 + 裝配、貼膜及檢驗工資）÷ 終檢良率 + 合格品包裝及間接費。
目標價 = 保本價 ÷（1 − 目標毛利率）。以未稅價計，不含運費、模具及換模費。
試算獨立於正式報價及客戶歷史，資料僅留在當前頁面。
