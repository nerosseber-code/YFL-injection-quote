# IMQ V2 source research

Read on 28 Nov 2026. Rates, wages, electricity prices and overhead percentages from other countries or other industries are recorded here as evidence of a *structure*. They are not copied into the app as defaults for a Chinese injection-molding factory. The app's only built-in numeric "rates" are `EXAMPLE_RATES`, flagged `example: true`, and they are round placeholders invented for the load-example button, not taken from these pages.

## Named repositories

### mailentam/Manufacturing-Cost-Estimation-Quotation-System

- URL: https://github.com/mailentam/Manufacturing-Cost-Estimation-Quotation-System
- Readable: README only. The repository contains no workbook, no formulas, and no sample calculation. GitHub API file list on `main` is a single `README.md` (about 3 KB).
- License: none declared (`license: null`).
- Extracted structure: raw-material price → consumption → manufacturing parameters → cost engine → selling price → quotation. Features named in the README: material database, supplier prices, several production scenarios, cost breakdown, quotation generator. Industry stated by the author: polyethylene film and bags, Buenos Aires. Public numbers are fictional.
- Scope: film and bag converting, not injection molding. No machine-hour formula was obtainable.
- Not transferable: nothing numeric. Do not treat the missing workbook as a Chinese molding cost model.

### OnkarPKher/cad-quoting-engine

- URL: https://github.com/OnkarPKher/cad-quoting-engine
- Readable: README (full) and the file list of `src/` (`main.py` is about 39 KB). The README states the pricing method; the Python file was not executed.
- License: MIT, stated in the README. No `LICENSE` file was in the root listing returned by the API, but the README points at one.
- Extracted structure: material (volume × density × price) + machine time (coarse / medium / fine removal rates) + labor (programming, setup, inspection, finishing) + quantity tiers + a minimum price that covers setup. Documented shop figures in the README include aluminum at $8.50/kg, Haas machining at $100/hour, programming at $110/hour, and a $200 minimum.
- Scope: CNC milling of 6061 aluminum from STEP files.
- Not transferable: every dollar rate, the $200 minimum, the removal rates ($/mm³), and the labor menu. Setup-amortized-over-quantity is the idea that transfers, not the prices.

### Nate-DUDV2/PrintPricingCalculator

- URL: https://github.com/Nate-DUDV2/PrintPricingCalculator
- Readable: README and `calculator.html` (the browser calculator, full script). The C# project was not built.
- License: MIT, stated in the README.
- Extracted formulas from `calculate()` in `calculator.html`:
  - material = ($/kg / 1000) × grams × efficiency factor
  - labor = (hourly / 60) × minutes
  - active hours per year = 365 × 24 × uptime
  - depreciation per hour = printer cost / (life years × active hours)
  - maintenance per hour = annual maintenance / active hours
  - electricity per hour = (watts / 1000) × $/kWh
  - machine cost = (those three) × buffer × print hours
  - selling price at a margin = landed cost / (1 − margin), with the page's 40/50/60/70 buttons implemented as divisors 0.60/0.50/0.40/0.30
  - customer printout hides the landed-cost build and shows a service fee; the internal printout shows cost lines
- Scope: desktop FDM 3D printing, USD.
- Not transferable: electricity price, labor rate, printer price, uptime, and the margin buttons. What transferred is the split between a machine hour built from depreciation + power + maintenance, margin as a share of price, and a customer sheet that does not repeat the internal cost lines.

### daughertyb/Injection-Mold-Machine-Sizing-Calculator

- URL: https://github.com/daughertyb/Injection-Mold-Machine-Sizing-Calculator
- Readable: root README (one sentence: minimum press for a given mold) and the `vue/` tree listing. The sizing source itself was not extracted formula-by-formula; the README does not contain equations. `vue/.env` exists in the tree and was not opened or copied.
- License: none found in the README.
- Extracted structure: clamp force and shot capacity choose the press. No part-price formula.
- Scope: machine selection, not quotation.
- Not transferable: no rates were published here. Press *selection* (tonnage must be able to run the mold) is in scope; this app still asks the user which press, and does not invent a tonnage price.

## Other repositories found by the keyword search

Search terms used: injection molding quotation calculator, injection molding cost estimation Excel, plastic injection molding RFQ, machine hour rate calculator, injection molding manufacturing ERP, 注塑加工報價系統, 注塑成本核算 Excel.

- Helios-One-Oy/machining-quote-calculator (README): `cost = material + setup minutes × rate / 60 / qty + run minutes × rate / 60 + outside services`, then `price = cost × (1 + markup)`. CNC job shop. USD rates in the example are not used.
- grantdozier/dtg_fabrication_automations (README): setup amortized as `setup/qty + cycle`, scrap on the blank, margin on cost. Machining, not molding.
- just-shane/great_value_pless_parts (README): `(machine + material + tooling + setup) × overhead / (1 − margin)`, with committed numbers labeled illustrative and real rates kept out of git. That separation (example file vs shop file) is the pattern used for `EXAMPLE_RATES`.
- anthropics/claude-plugins-official `quote-build` skill: if a rate is missing, stop and name it. Do not substitute a plausible one. That rule is why a blank machine rate does not become a formal quote.
- inmis/Imepms: a Chinese molding MES (orders, a cost-budget register, purchasing). The README describes screens, not formulas. It is an ERP shell, not a cost engine. No rates were copied.
- SheetFor and MFG Calcs templates were read as product pages, not as downloaded workbooks. MFG Calcs states the resin identity used below under industry models.

## Industry models (pages actually read)

### Boothroyd Dewhurst — injection molding cost

- https://www.dfma.com/resources/injection-molding-cost-estimator.asp
- https://www.dfma.com/resources/injection-molding-cost.asp
- Readable: both articles, in full.
- License: copyrighted marketing and teaching pages. Not open source.
- Structure: machine cost per part = (hourly rate / 3600) × cycle seconds / cavities. Cooling dominates the cycle and scales with the square of wall thickness. Clamp force picks the press, and the hour rate rises with tonnage. Runner is a share of the shot; only the runner above the allowed regrind is scrap. Material per part = resin price × (part + runner not reground) / (1 − scrap). Tooling is amortized over a stated quantity. Their worked numbers are US dollars per hour.
- Not transferable: the $80/hour and $200/hour illustrations, US ton examples, and resin $/kg. The cycle / cavities / regrind / separate tooling structure is what V2 implements, with the factory's own hour.

### Xometry

- https://www.xometry.com/resources/injection-molding/injection-molding-cost/
- Readable: the full article (updated July 2026 on the page).
- License: copyrighted.
- Structure: resin (including runner, sprue, gate and purge), cycle time as a large share of piece price, cavitation, scrap often discussed as a few percent, setup as its own charge, secondary operations and packaging extra. A resin table in $/lb (ABS 1.30, PE 1.20, PP 0.90, PC 2.30, dated 2020, Rex Plastics) is a US spot illustration.
- Not transferable: every $/lb figure and the tooling ranges in dollars.

### Workjigs

- https://workjigs.com/en/plastics/injection-molding-cost/
- https://workjigs.com/zh-CN/plastics/injection-molding-cost/ (same tool, Chinese page)
- Readable: both language versions of the tool description, including the worked sample and the stated equations.
- License: the page says the formulas may be embedded if the Workjigs link is kept. This app does not embed their widget and does not copy their sample prices.
- Structure they state: material with rejects, runner regrind and purge; machine hours at *your* rate and utilisation; labor; setup per order; mold spread over a chosen quantity or charged separately; overhead and margin. They also state that the sample prices are invented, and that a family mold runs at the slowest cycle. Their published check case (machine cost about 0.19 at 85 per hour, 32 s, 4 cavities) is an arithmetic check, not a rate to adopt. The Chinese page's "150 t, 320 CNY/h" sample is explicitly fictional.
- Not transferable: 45 USD/h, 320 CNY/h, resin 1.60, labor 25, and the overhead/margin percentages in the sample.

### Applied Common Sense

- https://appliedcommonsense.eu/guides/plastics-moulding-forming-toolmaking/injection-moulding-part-cost-calculation/
- Readable: the full guide, including the 38 g polypropylene cover walkthrough.
- License: copyrighted. The spreadsheet is theirs; it was not downloaded.
- Structure: material = (part + runner per part) × price / (1 − scrap), runner omitted only when it is all reused; planning rate = (3600 / cycle) × cavities × shop factor, with changeovers kept out of the shop factor and charged in setup; press cost = press rate / planning rate; setup = (changeover hours × (press + setter) + purge) / batch; price = cost / (1 − margin), which is not the same as cost × 1.15. The mould is a separate quote. The guide says the euro figures are examples.
- Not transferable: €1.60/kg, €50/hour, €30 setter, the 0.78 shop factor, and the box price. The shop factor (run efficiency) and the margin-on-price identity are used, with the factory's own inputs.

### DJ Molding

- https://www.djmolding.com/injection-molding-cost-guide-tooling-part-price-quote/
- Readable: the full guide, including the worked ABS housing.
- License: copyrighted.
- Structure: piece price = (part + runner share) × resin × (1 + scrap) + (press rate × cycle / 3600 / cavities) + labor + secondary + pack, then overhead and margin. Tooling is quoted on its own and divided by the agreed volume, not by the first small order. The worked example is labeled illustrative (USD 2.50/kg, USD 40/hour, 3% scrap).
- Not transferable: those USD inputs. RFQ fields that do transfer: material and weight, cavitation, cycle, annual or batch quantity, tooling separate from the piece, lead time, and a stated validity.

### Machine hour rate (cost accounting, not molding-specific)

- https://carbon.ms/learn/machine-hour-rate-calculator
- https://mysmartcopilot.com/tools/machine-hour-rate-calculator/
- https://www.fabrico.io/blog/machine-hour-rate/
- https://viewpoint.pwc.com/dt/uk/en/iasb/training_modules_for/training_modules_for_INT/training_modules_for_INT/module_13_inventorie_INT/requirements_and_exa__6_INT/allocation_of_produc__1_INT.html (IAS 2 teaching extract)
- Readable: the three MHR explainers and the IAS 2 allocation extract.
- License: copyrighted pages; IAS 2 text is the Board's.
- Structure: cost hour = (depreciation + space + power + maintenance + labor if it belongs in the rate + allocated overhead) / normal productive hours. Standing charges use normal capacity, not a quiet month and not one customer's hours. IAS 2 paragraph 13: fixed production overhead is allocated on normal capacity; unallocated overhead is an expense of the period; variable overhead follows actual use. Power is kW × load × hours × tariff. One operator across several machines is split by the machines they attend.
- Not transferable: every worked hour in those articles (they are machining or generic). The denominator rule is what stops V2 from dumping the month's rent onto one order.

### Chinese molding quotations (structure only)

- https://www.23etool.com/product_q — piece price from weight, runner, cycle, tonnage and an hourly rate the user types; pre-tax and tax-inclusive; the page says the hour rate's contents differ by factory and must not be double-counted.
- https://cnj.tw/Article/InjectionMoldingQuotingGuide/ — Taiwan quotation practice: tooling separate from processing, cavity count, minimum machine time, runner weight, MOQ. The NT$ bands are not used.
- https://www.pineymountain.com/tw/article/218/plastic-injection-molding-cost-analysis — material (net + runner), machine hour × cycle / cavities, secondary and pack, yield. No rates copied.
- https://www.ylf-co.com/faq.php?lang=tw&tb=1 — six blocks: mold, resin, molding, secondary, pack, freight.
- https://www.djmolding.com guide already listed. 俭俭 AI-ERP pages describe tonnage hour libraries and runner by gate type; they publish no open formula and no rate table that was copied.

## What V2 took, and what it refused

Taken as structure: machine hour as the conversion cost; good parts per hour from cycle, cavities, yield and run efficiency; runner and regrind on the shot; setup on the batch; plant fixed cost on normal hours; three commercial readings of the same cost (full-cost margin, a typed market price, a contribution price only when the press is not full); customer sheet without the cost lines; CNY only.

Refused as numbers: every USD, EUR, NT$ and sample-CNY hour, wage, tariff and overhead on the pages above, the old app's silent 0.85 元/kWh and 50 元/h fallbacks, and the old 200,000 pieces/day capacity that made fixed cost vanish.
