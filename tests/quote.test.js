const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Q = require('../quote-core.js');

const baseCtx = {
  profitPct: 20,
  minProfitPct: 8,
  yieldPct: 97,
  laborCoef: 0.7,
  orderQty: '',
  rent: 22000,
  depr: 0,
  mgmt: 0,
  insurance: 0,
  workDays: 22,
  dayVol: 200000,
  elecRate: 0.85,
  laborH: 50,
  machinesPerWorker: 1,
  mode: 'private',
  moldCost: '',
  amortQty: ''
};

const basePart = {
  weight: 10,
  matPrice: 12,
  runner: 8,
  tonnage: 120,
  cycle: 30,
  cavity: 1,
  surface: 0,
  pack: 1.5
};

test('part cost matches the preserved formula when order quantity is blank', () => {
  const cost = Q.calcPartCost(basePart, baseCtx);
  assert.ok(cost);
  assert.ok(Math.abs(cost.pcsPerHour - 120) < 1e-9);
  assert.ok(Math.abs(cost.matCost - 0.1296) < 1e-9);
  assert.ok(Math.abs(cost.fixedPerPc - (22000 / (200000 * 22))) < 1e-12);
  assert.ok(Math.abs(cost.elecPerPc - (22 * 0.85) / 120) < 1e-12);
  assert.ok(Math.abs(cost.laborPerPc - (50 * 0.7) / 120) < 1e-12);
  const raw = cost.matCost + cost.elecPerPc + cost.laborPerPc + cost.fixedPerPc + 1.5;
  assert.ok(Math.abs(cost.directCost - raw / 0.97) < 1e-9);
  assert.ok(Math.abs(cost.unitPrice - cost.directCost * 1.2) < 1e-9);
  assert.ok(Math.abs(cost.minPrice - cost.directCost * 1.08) < 1e-9);
});

test('order-quantity fixed cost is yield-adjusted only once', () => {
  const cost = Q.calcPartCost(basePart, Object.assign({}, baseCtx, {orderQty: 10000}));
  const expectedFixed = 22000 / (120 * 22 * 8);
  assert.ok(Math.abs(cost.fixedPerPc - expectedFixed) < 1e-9);
  const doubled = expectedFixed / 0.97;
  assert.ok(Math.abs(cost.fixedPerPc - doubled) > 0.01);
  const raw = cost.matCost + cost.elecPerPc + cost.laborPerPc + cost.fixedPerPc + 1.5;
  assert.ok(Math.abs(cost.directCost - raw / 0.97) < 1e-9);
});

test('zero profit and zero runner are real inputs, not defaults', () => {
  const cost = Q.calcPartCost(
    Object.assign({}, basePart, {runner: 0}),
    Object.assign({}, baseCtx, {profitPct: 0, minProfitPct: 0})
  );
  assert.ok(Math.abs(cost.matCost - 0.12) < 1e-12);
  assert.ok(Math.abs(cost.unitPrice - cost.directCost) < 1e-12);
  assert.ok(Math.abs(cost.minPrice - cost.directCost) < 1e-12);
});

test('blank profit and runner still use the historical defaults', () => {
  const cost = Q.calcPartCost(
    Object.assign({}, basePart, {runner: ''}),
    Object.assign({}, baseCtx, {profitPct: '', minProfitPct: ''})
  );
  assert.ok(Math.abs(cost.matCost - 0.1296) < 1e-9);
  assert.ok(Math.abs(cost.unitPrice - cost.directCost * 1.2) < 1e-9);
  assert.ok(Math.abs(cost.minPrice - cost.directCost * 1.08) < 1e-9);
});

test('empty public-mold batch does not charge the whole mold on every piece', () => {
  const empty = Q.calcPartCost(basePart, Object.assign({}, baseCtx, {
    mode: 'public', moldCost: 50000, amortQty: ''
  }));
  assert.equal(empty.amortPerPc, 0);
  const set = Q.calcPartCost(basePart, Object.assign({}, baseCtx, {
    mode: 'public', moldCost: 50000, amortQty: 50000
  }));
  assert.ok(Math.abs(set.amortPerPc - 1) < 1e-12);
  assert.ok(set.unitPrice > empty.unitPrice);
});

test('missing weight or material price does not invent a quote', () => {
  assert.equal(Q.calcPartCost(Object.assign({}, basePart, {weight: ''}), baseCtx), null);
  assert.equal(Q.calcPartCost(Object.assign({}, basePart, {matPrice: 0}), baseCtx), null);
});

test('quoted part keeps the minimum price beside the selling price', () => {
  const cost = Q.calcPartCost(basePart, baseCtx);
  const row = Q.summarizeQuotedPart({
    name: '蓋', mat: 'PP 聚丙烯', weight: 10, tonnage: 120, qty: 1000,
    matPrice: 12, priceOrigin: 'manual', priceManual: true
  }, cost);
  assert.equal(row.qty, 1000);
  assert.ok(Math.abs(row.unitPrice - cost.unitPrice) < 1e-12);
  assert.ok(Math.abs(row.minPrice - cost.minPrice) < 1e-12);
  assert.ok(Math.abs(row.total - cost.unitPrice * 1000) < 1e-6);
  assert.equal(row.priceOrigin, 'manual');
});

test('mold steel and type pick the catalog price, custom stays manual', () => {
  assert.equal(Q.moldUnitPrice('simple', 'p20'), 25000);
  assert.equal(Q.moldUnitPrice('precision', 's136'), 220000);
  assert.equal(Q.moldUnitPrice('custom', 'p20'), 0);
  assert.equal(Q.moldUnitPrice('simple', 'unknown'), 0);
});

test('inquiry history stores the summed unit price and the part lines', () => {
  const result = Q.legacyCalcInquiry({
    parts: [{partNo: '件1', weight: 10}, {partNo: '件2', weight: 20}],
    matPrice: 12,
    power: 22,
    cycle: 30,
    cavity: 1,
    qty: 1000,
    profitPct: 20,
    minProfitPct: 8,
    elecRate: 0.85,
    laborH: 50,
    machinesPerWorker: 1,
    runnerPct: 8,
    yieldPct: 97,
    rent: 0, depr: 0, mgmt: 0, insurance: 0,
    workDays: 22
  });
  assert.equal(result.partResults.length, 2);
  assert.ok(result.totalUnitPrice > result.partResults[0].unitPrice);
  assert.ok(Math.abs(result.partResults[0].matCost - 0.1296) < 1e-9);
  assert.ok(Math.abs(result.partResults[1].matCost - 0.2592) < 1e-9);
  const saved = Q.buildInquiryHistory(result, {
    qid: 'INQ-1', date: '2026/11/28', qty: 1000, currency: 'CNY',
    customer: '甲', product: '殼', contact: ''
  });
  assert.equal(saved.mode, 'inquiry');
  assert.ok(Number.isFinite(saved.unitPrice));
  assert.ok(saved.unitPrice > 0);
  assert.ok(Math.abs(saved.totalPrice - saved.unitPrice * 1000) < 1e-6);
  assert.equal(saved.grandTotal, saved.totalPrice);
  assert.equal(saved.parts.length, 2);
  assert.equal(saved.parts[0].partNo, '件1');
});

test('inquiry fixed cost is not divided by yield twice', () => {
  const result = Q.legacyCalcInquiry({
    parts: [{partNo: '件1', weight: 10}],
    matPrice: 12, power: 22, cycle: 30, cavity: 1, qty: 10000,
    profitPct: 20, minProfitPct: 8, yieldPct: 97, runnerPct: 8,
    elecRate: 0.85, laborH: 50, machinesPerWorker: 1,
    rent: 22000, depr: 0, mgmt: 0, insurance: 0, workDays: 22
  });
  const expectedFixed = 22000 / (120 * 22 * 8);
  assert.ok(Math.abs(result.fixedPerPc - expectedFixed) < 1e-9);
});

test('manual material price wins over catalog and reference', () => {
  const manual = Q.effectiveMaterialPrice({
    priceManual: true,
    manualPrice: 9.5,
    catalogPrice: 12,
    catalogManual: true,
    referencePrice: 8.781
  });
  assert.equal(manual.price, 9.5);
  assert.equal(manual.origin, 'manual');

  const catalog = Q.effectiveMaterialPrice({
    priceManual: false,
    manualPrice: 9.5,
    catalogPrice: 12,
    catalogManual: true,
    referencePrice: 8.781
  });
  assert.equal(catalog.price, 12);
  assert.equal(catalog.origin, 'catalog');

  const live = Q.effectiveMaterialPrice({
    priceManual: false,
    catalogPrice: 12,
    catalogManual: false,
    referencePrice: 8.781
  });
  assert.equal(live.price, 8.781);
  assert.equal(live.origin, 'reference');
  assert.equal(live.official, false);
});

test('reference feed fills only unlocked materials and keeps the manual price', () => {
  const quotes = [
    {code:'ppm', pricePerKg:8.781, source:'東方財富行情 · 大商所聚丙烯主連（期貨主力，非現貨牌號）', timestamp:'2026-11-27T14:59:59.000Z', currency:'CNY'},
    {code:'lm', pricePerKg:8.345, source:'東方財富行情 · 大商所聚乙烯主連（期貨主力，非現貨牌號）', timestamp:'2026-11-27T15:00:00.000Z', currency:'CNY'}
  ];
  const next = Q.applyReferenceToMaterials([
    {name:'PP 聚丙烯', price:12, manual:true},
    {name:'PE 聚乙烯', price:11, manual:false},
    {name:'ABS', price:14}
  ], quotes);
  assert.equal(next[0].price, 12);
  assert.equal(next[0].manual, true);
  assert.equal(next[0].referencePrice, 8.781);
  assert.equal(next[0].referenceCurrency, 'CNY');
  assert.match(next[0].referenceSource, /聚丙烯/);
  assert.equal(next[1].price, 8.345);
  assert.equal(next[1].manual, false);
  assert.equal(next[2].price, 14);
  assert.equal(next[2].referencePrice, undefined);
});

test('material names map only onto the matching resin future', () => {
  assert.equal(Q.feedForMaterial('PP 聚丙烯').code, 'ppm');
  assert.equal(Q.feedForMaterial('PE 聚乙烯').code, 'lm');
  assert.equal(Q.feedForMaterial('HDPE').code, 'lm');
  assert.equal(Q.feedForMaterial('PVC 聚氯乙烯').code, 'vm');
  assert.equal(Q.feedForMaterial('PET'), null);
  assert.equal(Q.feedForMaterial('TPE'), null);
  assert.equal(Q.feedForMaterial('ABS'), null);
  assert.equal(Q.feedForMaterial('PS 聚苯乙烯'), null);
  assert.equal(Q.feedForMaterial('HIPS'), null);
  assert.equal(Q.feedForMaterial('Nylon PA66'), null);
});

test('eastmoney payload becomes CNY per kg with source and timestamp', () => {
  const quotes = Q.quotesFromEastmoney({
    data: {diff: [
      {f2:8781, f12:'ppm', f13:114, f14:'聚丙烯主连', f124:1795791599},
      {f2:8345, f12:'lm', f13:114, f14:'聚乙烯主连', f124:1795791600},
      {f2:8.7, f12:'vm', f13:114, f14:'PVC主连', f124:1795791600}
    ]}
  });
  assert.equal(quotes.length, 2);
  assert.equal(quotes[0].currency, 'CNY');
  assert.ok(Math.abs(quotes[0].pricePerKg - 8.781) < 1e-12);
  assert.equal(quotes[0].timestamp, '2026-11-27T14:59:59.000Z');
  assert.match(quotes[0].source, /聚丙烯/);
  assert.match(quotes[0].source, /期貨/);
  assert.equal(Q.formatQuoteTime(quotes[0].timestamp), '2026/11/27 22:59');
});

test('custom quote payload is accepted and a keyed request sends the env key only', async () => {
  let seen;
  const fetchImpl = async (url, init) => {
    seen = {url, init};
    return {
      ok: true,
      async json() {
        return {quotes: [{
          code: 'ppm', pricePerKg: 8.5, currency: 'CNY',
          source: '測試來源', timestamp: '2026-11-27T15:00:00.000Z'
        }]};
      }
    };
  };
  const quotes = await Q.fetchMaterialReferences({
    fetchImpl,
    url: 'https://example.test/prices',
    env: {MATERIAL_PRICE_API_KEY: 'test-key'}
  });
  assert.equal(quotes[0].pricePerKg, 8.5);
  assert.equal(quotes[0].source, '測試來源');
  assert.equal(seen.url, 'https://example.test/prices');
  assert.equal(seen.init.headers.Authorization, 'Bearer test-key');

  let openHeaders;
  await Q.fetchMaterialReferences({
    fetchImpl: async (_url, init) => {
      openHeaders = init.headers;
      return {ok: true, async json() { return {quotes: [{code:'lm', pricePerKg:1, currency:'CNY', source:'s', timestamp:'2026-11-27T00:00:00.000Z'}]}; }};
    },
    url: 'https://example.test/open',
    env: {}
  });
  assert.equal(openHeaders.Authorization, undefined);
});

test('active orders ignore collected jobs, not a nonexistent paid status', () => {
  const stats = Q.countOrderStats([
    {status:'pending'},
    {status:'shipped'},
    {status:'collected'},
    {status:'paid'}
  ]);
  assert.equal(stats.active, 3);
  assert.equal(stats.uncollected, 1);
});

test('a reference refresh moves the stored price and the visible field together', () => {
  const following = Q.nextReferenceFieldValue({
    priceManual: false, priceOrigin: 'reference', displayed: '8', referencePrice: 9
  });
  assert.deepEqual(following, { price: '9', changed: true });

  const focusedManual = Q.nextReferenceFieldValue({
    priceManual: true, priceOrigin: 'manual', displayed: '8', referencePrice: 9
  });
  assert.deepEqual(focusedManual, { price: '8', changed: false });

  const catalog = Q.nextReferenceFieldValue({
    priceManual: false, priceOrigin: 'catalog', displayed: '12', referencePrice: 8.781
  });
  assert.deepEqual(catalog, { price: '12', changed: false });
});

test('a fetched reference is dropped when the material or the typed price changed', () => {
  const request = { material: 'PP 聚丙烯', rev: 1 };
  assert.equal(Q.shouldApplyFetchedReference(request, { material: 'PP 聚丙烯', rev: 1 }), true);
  assert.equal(Q.shouldApplyFetchedReference(request, { material: 'ABS', rev: 1 }), false);
  assert.equal(Q.shouldApplyFetchedReference(request, { material: 'PP 聚丙烯', rev: 2 }), false);
  assert.equal(Q.shouldApplyFetchedReference(request, null), false);
  assert.equal(Q.shouldApplyFetchedReference(request, { material: '其他', rev: 1 }), false);
});

test('whatsapp numbers keep every digit', () => {
  assert.equal(Q.whatsappDigits('+852 9123-4567'), '85291234567');
});

test('cloud sync uses upsert and does not embed a secret', () => {
  assert.equal(Q.supabasePrefer('POST'), 'resolution=merge-duplicates,return=minimal');
  assert.equal(Q.supabasePrefer('GET'), 'return=representation');
  const src = fs.readFileSync(path.join(__dirname, '..', 'quote-core.js'), 'utf8');
  assert.doesNotMatch(src, /eyJ/);
  assert.doesNotMatch(src, /supabase\.co/);
});

test('quotation amounts are stored in RMB even if a caller asks for another code', () => {
  assert.equal(Q.QUOTE_CURRENCY, 'CNY');
  const saved = Q.buildInquiryHistory(
    {totalUnitPrice: 1.5, partResults: [{partNo: '件1', weight: 10, unitPrice: 1.5}]},
    {qid: 'INQ-1', qty: 2, currency: 'HKD'}
  );
  assert.equal(saved.currency, 'CNY');
  assert.equal(saved.totalPrice, 3);
});

test('the page loads the core and no longer hides or double-counts the bugs', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.match(html, /quote-core\.js/);
  assert.equal((html.match(/生成合同 \/ Contract/g) || []).length, 0);
  assert.match(html, /id="iq-matprice-row"/);
  assert.doesNotMatch(html, /id="iq-matprice-row" style="display:none"/);
  assert.match(html, /採用參考價/);
  assert.match(html, /countOrderStats/);
  assert.doesNotMatch(html, /status!=='paid'/);
  assert.doesNotMatch(html, /totalUnitCost/);
  assert.match(html, /人民幣（CNY）/);
  assert.doesNotMatch(html, /HKD/);
  assert.doesNotMatch(html, /USD/);
  assert.doesNotMatch(html, /未換匯/);
  assert.doesNotMatch(html, /港幣/);
  assert.doesNotMatch(html, /美元/);
});
