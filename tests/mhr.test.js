const test = require('node:test');
const assert = require('node:assert/strict');
const Q = require('../quote-core.js');

const plant = {
  monthlyFixed: 16000,
  workDays: 25,
  hoursPerDay: 8,
  availabilityPct: 80
};

const costRate = {
  rateKind: 'cost',
  purchase: 192000,
  salvage: 0,
  lifeYears: 10,
  powerKw: 20,
  loadPct: 50,
  electricityPrice: 0.8,
  maintenancePerMonth: 320,
  includeLabor: false
};

function part(over) {
  return Object.assign({
    weightG: 10,
    pricePerKg: 10,
    runnerGramsPerShot: 0,
    regrindPct: 0,
    cycleSec: 36,
    cavities: 1,
    yieldPct: 100,
    runEfficiencyPct: 100,
    batchQty: 200,
    changeoverHours: 2,
    purgeCost: 0,
    trialCost: 0,
    startupCost: 0,
    surface: 0,
    pack: 0.05,
    laborPerHour: 30,
    machinesPerWorker: 2,
    materialSupply: 'factory',
    moldSupply: 'separate',
    toolingQuote: 0
  }, over);
}

function ctx(over) {
  return Object.assign({
    plant,
    rate: costRate,
    marginPct: 20,
    strategy: 'standard',
    vatPct: 13,
    utilizationPct: 60
  }, over);
}

test('cost hourly rate is monthly press cost divided by normal hours', () => {
  const hours = Q.plantNormalHours(plant);
  assert.equal(hours.hours, 160);
  const built = Q.machineCostRate(costRate, plant);
  assert.equal(built.complete, true);
  assert.equal(built.components.depreciation, 192000 / 120);
  assert.equal(built.components.electricity, 20 * 0.5 * 0.8 * 160);
  assert.equal(built.components.maintenance, 320);
  assert.equal(built.costRate, (1600 + 1280 + 320) / 160);
  assert.equal(built.costRate, 20);
});

test('good-part output uses cycle, cavities, yield and run efficiency once', () => {
  const out = Q.goodOutput({cycleSec: 30, cavities: 4, yieldPct: 97, runEfficiencyPct: 85});
  const expected = (3600 / 30) * 4 * 0.97 * 0.85;
  assert.ok(Math.abs(out.goodPartsPerHour - expected) < 1e-9);
  assert.ok(Math.abs(out.shotsPerHour - 120) < 1e-9);
});

test('material keeps unrecovered runner and divides by yield, regrind removes recovered runner', () => {
  const virgin = Q.materialBreakdown({
    weightG: 10, cavities: 1, yieldPct: 50, runnerGramsPerShot: 10, regrindPct: 0, pricePerKg: 10
  });
  assert.ok(Math.abs(virgin.gramsPerGood - 40) < 1e-9);
  assert.ok(Math.abs(virgin.cost - 0.4) < 1e-9);
  assert.ok(virgin.wastageG > 10);

  const recovered = Q.materialBreakdown({
    weightG: 10, cavities: 2, yieldPct: 100, runnerGramsPerShot: 8, regrindPct: 50, pricePerKg: 12
  });
  const charged = (10 * 2 + 8 * 0.5) / 2 / 1000 * 12;
  assert.ok(Math.abs(recovered.cost - charged) < 1e-9);

  const percent = Q.materialBreakdown({
    weightG: 10, cavities: 1, yieldPct: 97, runnerPct: 8, regrindPct: 0, pricePerKg: 12
  });
  const old = (10 / 1000) * 12 * 1.08 / 0.97;
  assert.ok(Math.abs(percent.cost - old) < 1e-9);
});

test('customer-supplied material is not charged and wastage is still reported', () => {
  const row = Q.materialBreakdown({
    weightG: 10, cavities: 1, yieldPct: 97, runnerGramsPerShot: 2, regrindPct: 0,
    materialSupply: 'customer'
  });
  assert.equal(row.cost, 0);
  assert.ok(row.wastageG > 0);
  assert.equal(row.customerSupplied, true);
});

test('shared labor is the wage divided by machines per worker, and is not also inside the cost rate', () => {
  const one = Q.quotePart(part({machinesPerWorker: 1}), ctx());
  const two = Q.quotePart(part({machinesPerWorker: 2}), ctx());
  assert.equal(one.ok, true);
  assert.ok(Math.abs(one.laborPerPart - 30 / 100) < 1e-9);
  assert.ok(Math.abs(two.laborPerPart - 15 / 100) < 1e-9);
  assert.ok(Math.abs(one.laborPerPart - two.laborPerPart * 2) < 1e-9);
  const inside = Q.quotePart(part(), ctx({
    rate: Object.assign({}, costRate, {includeLabor: true, laborPerHour: 30, machinesPerWorker: 2})
  }));
  assert.equal(inside.laborPerPart, 0);
  assert.ok(Math.abs(inside.machinePerPart - two.machinePerPart - two.laborPerPart) < 1e-9);
  assert.ok(Math.abs((inside.machinePerPart + inside.laborPerPart) - (two.machinePerPart + two.laborPerPart)) < 1e-9);
});

test('electricity, labor, depreciation and plant admin are not billed twice', () => {
  const q = Q.quotePart(part(), ctx());
  const byCode = {};
  q.lines.forEach(l => { byCode[l.code] = l.amount; });
  assert.equal(byCode.electricity, 0);
  assert.equal(byCode.depreciation, 0);
  assert.ok(byCode.machine > 0);
  assert.ok(byCode.labor > 0);
  assert.ok(byCode.plantFixed > 0);
  assert.ok(Math.abs(q.fullCost - (q.variablePerPart + q.fixedPerPart)) < 1e-9);
  const burdened = Q.quotePart(part(), ctx({
    rate: {rateKind: 'market', marketRate: 50, scope: 'burdened'}
  }));
  assert.equal(burdened.laborPerPart, 0);
  assert.equal(burdened.plantPerPart, 0);
  assert.ok(Math.abs(burdened.machinePerPart - 0.5) < 1e-9);
});

test('setup is spread over the batch and plant fixed per part ignores that batch', () => {
  const small = Q.quotePart(part({batchQty: 200}), ctx());
  const large = Q.quotePart(part({batchQty: 400}), ctx());
  assert.ok(Math.abs(small.setupPerPart - (2 * 135) / 200) < 1e-9);
  assert.ok(Math.abs(large.setupPerPart - small.setupPerPart / 2) < 1e-9);
  assert.ok(Math.abs(small.plantPerPart - large.plantPerPart) < 1e-12);
  assert.ok(Math.abs(small.plantPerPart - 1) < 1e-12);
  assert.ok(small.fullCost > large.fullCost);
});

test('a single order does not absorb the whole plant fixed cost', () => {
  const q = Q.quotePart(part({batchQty: 1, changeoverHours: 0}), ctx());
  assert.ok(q.plantPerPart * 1 < plant.monthlyFixed / 10);
  assert.ok(Math.abs(q.plantFixedPerHour - 100) < 1e-9);
});

test('standard, market and idle prices, with idle refused when the press is full', () => {
  const standard = Q.quotePart(part(), ctx({strategy: 'standard', marginPct: 20}));
  assert.ok(Math.abs(standard.price - standard.fullCost / 0.8) < 1e-9);
  assert.equal(standard.belowFullCost, false);

  const market = Q.quotePart(part(), ctx({strategy: 'market', marketPrice: 1}));
  assert.equal(market.price, 1);
  assert.equal(market.belowFullCost, true);
  assert.ok(market.lossPerPart > 0.5);

  const idle = Q.quotePart(part(), ctx({strategy: 'idle', utilizationPct: 40, idleMarginPct: 0}));
  assert.equal(idle.blocked, false);
  assert.ok(Math.abs(idle.price - idle.variablePerPart) < 1e-9);
  assert.equal(idle.belowFullCost, true);
  assert.ok(idle.lossPerPart > 0);

  const full = Q.quotePart(part(), ctx({
    strategy: 'idle', utilizationPct: 100, opportunityPerHour: 30, idleMarginPct: 0
  }));
  assert.equal(full.blocked, true);
  assert.equal(full.blockReason, 'capacity_full');
  assert.equal(full.price, null);
  assert.ok(Math.abs(full.opportunityPerPart - 0.3) < 1e-9);
});

test('target price reverses cost, profit, contribution, coverage and feasibility', () => {
  const base = Q.quotePart(part(), ctx());
  const low = Q.reverseTarget({
    targetPrice: 1,
    fullCost: base.fullCost,
    variablePerPart: base.variablePerPart,
    fixedPerPart: base.fixedPerPart,
    capacityFull: false,
    opportunityPerPart: 0
  });
  assert.equal(low.belowFullCost, true);
  assert.ok(low.lossPerPart > 0);
  assert.equal(low.feasible, false);
  assert.ok(Math.abs(low.profit - (1 - base.fullCost)) < 1e-9);
  assert.ok(Math.abs(low.contribution - (1 - base.variablePerPart)) < 1e-9);
  assert.ok(Math.abs(low.fixedCoverageRatio - low.contribution / base.fixedPerPart) < 1e-9);

  const full = Q.reverseTarget({
    targetPrice: base.fullCost + 0.3,
    fullCost: base.fullCost,
    variablePerPart: base.variablePerPart,
    fixedPerPart: base.fixedPerPart,
    capacityFull: true,
    opportunityPerPart: 0.3
  });
  assert.equal(full.feasible, true);
  const short = Q.reverseTarget(Object.assign({}, full, {targetPrice: base.fullCost + 0.1, opportunityPerPart: 0.3, capacityFull: true, fullCost: base.fullCost, variablePerPart: base.variablePerPart, fixedPerPart: base.fixedPerPart}));
  assert.equal(short.feasible, false);
  assert.equal(short.feasibleReason, 'below_full_cost_plus_opportunity');
});

test('quantity breaks only change setup, and tax is applied to the pre-tax price', () => {
  const q = Q.quotePart(part(), ctx({tiers: '100,1000'}));
  assert.equal(q.tiers.length, 2);
  assert.ok(q.tiers[1].unitPreTax < q.tiers[0].unitPreTax);
  assert.ok(Math.abs(q.tiers[0].setupPerPart - (270 / 100)) < 1e-9);
  assert.ok(Math.abs(q.unitTaxIncluded - q.price * 1.13) < 1e-9);
  assert.equal(q.currency, 'CNY');
});

test('customer sheet has no factory cost or floor, internal sheet shows a loss', () => {
  const q = Q.quotePart(part(), ctx({strategy: 'market', marketPrice: 1, vatPct: 13}));
  const leaks = Q.customerDocumentLeaks(q.customer);
  assert.deepEqual(leaks, []);
  assert.equal(q.customer.currency, 'CNY');
  assert.equal(q.customer.lines[0].unitPreTax, 1);
  assert.ok(q.customer.lines[0].unitTaxIncluded > 1);
  assert.equal(q.internal.belowFullCost, true);
  assert.ok(q.internal.lossPerPart > 0);
  assert.equal(q.internal.floorPrice, q.fullCost);
  const csv = Q.toExcelCsv(q.customer);
  assert.match(csv, /未稅單價/);
  assert.doesNotMatch(csv, /完全成本|底價|虧損|機會成本/);
  const internalCsv = Q.toExcelCsv(q.internal);
  assert.match(internalCsv, /低於完全成本/);
});

test('example rates cannot be an official quote, and a typed rate can', () => {
  const example = Q.quotePart(part({priceExample: true}), ctx({
    rate: {rateKind: 'market', marketRate: Q.EXAMPLE_RATES.machines[0].marketRate, scope: 'burdened', example: true}
  }));
  assert.equal(example.exampleBasis, true);
  assert.equal(example.official, false);
  assert.equal(Q.EXAMPLE_RATES.example, true);
  const typed = Q.quotePart(part(), ctx());
  assert.equal(typed.exampleBasis, false);
  assert.equal(typed.official, true);
  const reference = Q.quotePart(part({referencePriceUsed: true, priceOrigin: 'reference'}), ctx());
  assert.equal(reference.official, false);
  assert.equal(reference.referencePriceUsed, true);
});

test('a missing rate does not invent a price, and blank regrind is not silently zero', () => {
  const missing = Q.quotePart(part(), ctx({rate: {rateKind: 'market'}}));
  assert.equal(missing.ok, false);
  assert.equal(missing.price, undefined);
  assert.ok(missing.missing.indexOf('rate.marketRate') >= 0);
  const regrind = Q.quotePart(part({regrindPct: ''}), ctx());
  assert.equal(regrind.ok, false);
  assert.ok(regrind.missing.indexOf('regrindPct') >= 0);
});

test('tooling stays off the unit price unless the batch amortises it, and a blank batch does not charge the mold', () => {
  const separate = Q.quotePart(part({toolingQuote: 8000, moldSupply: 'factory'}), ctx());
  assert.equal(separate.toolingPerPart, 0);
  assert.equal(separate.toolingQuote, 8000);
  assert.equal(separate.customer.toolingQuotedSeparately, 8000);
  const folded = Q.quotePart(part({
    toolingQuote: 8000, includeToolingInUnit: true, amortQty: 4000, moldSupply: 'factory', changeoverHours: 0
  }), ctx());
  assert.ok(Math.abs(folded.toolingPerPart - 2) < 1e-9);
  const blank = Q.quotePart(part({toolingQuote: 8000, includeToolingInUnit: true, amortQty: ''}), ctx());
  assert.equal(blank.ok, false);
  assert.ok(blank.missing.indexOf('amortQty') >= 0);
});

test('multi-part assembly sums the piece prices and keeps tooling separate', () => {
  const set = Q.quoteAssembly([
    part({name: '蓋', weightG: 10}),
    part({name: '底', weightG: 20})
  ], ctx());
  assert.equal(set.ok, true);
  assert.equal(set.currency, 'CNY');
  assert.ok(set.unitPreTax > set.parts[0].price);
  assert.deepEqual(Q.customerDocumentLeaks(set.customer), []);
});

test('plant analysis does not rewrite the order fixed-cost rate', () => {
  const before = Q.quotePart(part(), ctx());
  const analysis = Q.analyzePlant({
    monthlyFixed: 16000,
    normalHours: 160,
    machines: [
      {id: 'p1', tonnage: 120, normalHours: 160, actualHours: 40}
    ],
    orders: [{revenue: 100000, variableCost: 60000}]
  });
  const after = Q.quotePart(part(), ctx());
  assert.ok(Math.abs(before.plantPerPart - after.plantPerPart) < 1e-12);
  assert.ok(Math.abs(analysis.contribution - 40000) < 1e-9);
  assert.ok(Math.abs(analysis.fixedCoverageRatio - 40000 / 16000) < 1e-9);
  assert.ok(Math.abs(analysis.breakEvenTurnover - 40000) < 1e-6);
  assert.ok(Math.abs(analysis.idleHours - 120) < 1e-9);
  assert.ok(Math.abs(analysis.idleLoss - 120 * 100) < 1e-6);
  assert.ok(Math.abs(analysis.operatingProfit - 24000) < 1e-6);
  assert.ok(Math.abs(analysis.machines[0].utilization - 0.25) < 1e-9);
  assert.equal(analysis.currency, 'CNY');
});

test('the 157.06 quote is the inverted good-part rate, not a real press price', () => {
  const shown = Q.legacyInvertedYieldUnit(3.9265, 97, 20);
  assert.ok(Math.abs(shown.yieldRate - 0.03) < 1e-12);
  assert.equal(Math.round(shown.unitPrice * 100) / 100, 157.06);
  const sample = Q.legacyAnomalyExample();
  assert.ok(sample.invertedUnitAtDefaults > sample.correctLegacyUnit * 30);
  assert.ok(Math.abs(sample.invertedUnitAtDefaults - sample.rawAtDefaults / 0.03 * 1.2) < 1e-9);
  assert.equal(Q.interpretGoodRate(3, {}).goodPct, 97);
  assert.equal(Q.interpretGoodRate(3, {}).migrated, true);
  assert.equal(Q.interpretGoodRate(97, {}).goodPct, 97);
  assert.equal(Q.interpretGoodRate(3, {meansGoodRate: true}).goodPct, 3);
});

test('a line quantity and a different batch quantity stay one number', () => {
  const resolved = Q.resolveQuotedQty(100, 1000);
  assert.equal(resolved.qty, 100);
  assert.equal(resolved.conflict, true);
  const q = Q.quotePart(part({qty: 100, batchQty: 1000, changeoverHours: 2}), ctx());
  assert.equal(q.batchQty, 100);
  assert.equal(q.customer.lines[0].qty, 100);
  assert.ok(Math.abs(q.setupPerPart - (2 * 135) / 100) < 1e-9);
  const set = Q.quoteAssembly([part({qty: 100, batchQty: 1000, name: '蓋'})], ctx());
  assert.equal(set.customer.lines[0].qty, 100);
  assert.equal(set.parts[0].batchQty, 100);
});

test('assembled customer documents keep quantity breaks', () => {
  const one = Q.quoteAssembly([part({name: '蓋'})], ctx({tiers: [100, 1000]}));
  assert.equal(one.customer.tiers.length, 2);
  assert.ok(one.customer.tiers[1].unitPreTax < one.customer.tiers[0].unitPreTax);
  assert.match(Q.toExcelCsv(one.customer), /數量階梯/);
  const two = Q.quoteAssembly([
    part({name: '蓋', weightG: 10}),
    part({name: '底', weightG: 20})
  ], ctx({tiers: [100, 1000]}));
  assert.equal(two.customer.tiers.length, 2);
  assert.ok(Math.abs(two.customer.tiers[0].unitPreTax - (two.parts[0].tiers[0].unitPreTax + two.parts[1].tiers[0].unitPreTax)) < 1e-9);
  assert.deepEqual(Q.customerDocumentLeaks(two.customer), []);
});

test('an incomplete inquiry is a failure, not a zero-price quote', () => {
  const result = Q.calcInquiry({
    parts: [{partNo: '件1', weight: 10}],
    matPrice: 12,
    cycle: 30,
    cavity: 1,
    qty: 1000,
    marginPct: 20,
    yieldPct: 97,
    runEfficiencyPct: 90,
    runnerPct: 8,
    regrindPct: 0
  });
  assert.equal(result.ok, false);
  assert.equal(result.totalUnitPrice, null);
  assert.equal(Q.buildInquiryHistory(result, {qid: 'INQ-x', qty: 1000}), null);
});

test('saving the material editor keeps an example flag until the price is replaced', () => {
  const kept = Q.materialFromEditor({
    name: 'PP 聚丙烯', price: '12', manual: '1', example: '1',
    referencePrice: '8.781', referenceSource: '期貨參考', referenceCurrency: 'CNY'
  });
  assert.equal(kept.example, true);
  assert.equal(kept.manual, true);
  assert.equal(kept.referencePrice, 8.781);
  const replaced = Q.materialFromEditor({
    name: 'PP 聚丙烯', price: '9.5', manual: '1', example: '1', priceEdited: true
  });
  assert.equal(replaced.example, false);
  assert.equal(replaced.price, 9.5);
});

test('the page keeps example flags, one quantity, inquiry failure, and quantity breaks', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /data-example=/);
  assert.match(html, /materialFromEditor/);
  assert.match(html, /result\.ok === false/);
  assert.match(html, /qty: cost\.batchQty/);
  assert.match(html, /下載客戶 CSV/);
  assert.match(html, /下載內部 CSV/);
  assert.doesNotMatch(html, /客戶 Excel|內部 Excel/);
  assert.doesNotMatch(html, /id="iq-profit"/);
  assert.doesNotMatch(html, /marginPct: gs\('iq-margin'\)\|\|gs\('iq-profit'\)/);
  assert.doesNotMatch(html, /s\.profit\|\|'20'/);
  assert.doesNotMatch(html, /value="0\.85"|value="200000"|value="20"|value="8"/);
  assert.doesNotMatch(html, /getProductionCosts|getFixedPerPc|applySettingsToForm|partCostContext/);
  assert.doesNotMatch(html, /固定成本按訂單工時/);
});

test('currency stays CNY and the new engine is not the old markup formula', () => {
  const q = Q.quotePart(part(), ctx());
  const old = Q.legacyCalcPartCost({
    weight: 10, matPrice: 10, runner: 0, tonnage: 120, cycle: 36, cavity: 1, surface: 0, pack: 0.05
  }, {profitPct: 20, yieldPct: 100, laborCoef: 1, elecRate: 0.8, laborH: 30, machinesPerWorker: 2, rent: 16000, dayVol: 1000, workDays: 25});
  assert.equal(q.currency, 'CNY');
  assert.ok(Math.abs(q.price - old.unitPrice) > 0.2);
  const saved = Q.buildInquiryHistory({totalUnitPrice: 2, partResults: [{partNo: '件', weight: 10}]}, {qty: 4, currency: 'HKD'});
  assert.equal(saved.currency, 'CNY');
  assert.equal(saved.totalPrice, 8);
});


test('V2.1 setup is invariant to labor location and fixed setup is not marginal cost', () => {
  const a=Q.quotePart(part(),ctx());
  const b=Q.quotePart(part(),ctx({rate:{...costRate,includeLabor:true,laborPerHour:30,machinesPerWorker:2}}));
  assert.ok(Math.abs(a.fullCost-b.fullCost)<1e-9);
  assert.ok(Math.abs(a.variablePerPart-b.variablePerPart)<1e-9);
  assert.equal(a.setupTotal,270);
  assert.equal(a.setupFixedTotal,220);
  assert.equal(a.setupVariableTotal,50);
  assert.ok(Math.abs(a.fullCost-2.85)<1e-9);
});
test('V2.1 unprofitable or below-MOQ quotes cannot become formal', () => {
  assert.equal(Q.quotePart(part(),ctx({strategy:'market',marketPrice:1})).official,false);
  assert.equal(Q.quotePart(part({moq:300}),ctx()).official,false);
  assert.equal(Q.quotePart(part(),ctx({strategy:'market',marketPrice:3,tiers:[1]})).official,false);
  assert.equal(Q.quoteAssembly([],ctx()).ok,false);
});
test('V2.1 negative runner and noninteger cavities are invalid', () => {
  assert.equal(Q.quotePart(part({runnerGramsPerShot:-1}),ctx()).ok,false);
  assert.equal(Q.quotePart(part({cavities:1.5}),ctx()).ok,false);
});
test('V2.1 CSV exports user text literally and missing financial inputs are not zero', () => {
  const q=Q.quotePart(part({name:'=1+1'}),ctx());
  assert.match(Q.toExcelCsv(q.customer), /'=1\+1/);
  assert.equal(Q.analyzePlant({monthlyFixed:100,orders:[{revenue:500,variableCost:''}]}).operatingProfit,null);
});
test('V2.1 incomplete assembly fails and formal status propagates', () => {
  assert.equal(Q.quoteAssembly([part(),part({weightG:''})],ctx()).ok,false);
  assert.equal(Q.quoteAssembly([part()],ctx()).customer.official,true);
});
