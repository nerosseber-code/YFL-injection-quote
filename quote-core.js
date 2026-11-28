/**
 * Pure quotation math and material-price resolution for the injection quote app.
 *
 * Live reference feed
 * -------------------
 * Default source is the public Eastmoney delayed quote for Dalian Commodity
 * Exchange main continuous futures (no API key):
 *   PP  聚丙烯  secid 114.ppm
 *   PE  聚乙烯  secid 114.lm   (LLDPE futures)
 *   PVC 聚氯乙烯 secid 114.vm
 * Prices arrive as CNY per ton and are converted to CNY per kg (÷ 1000).
 * They are futures references, not spot resin grades.
 *
 * Plug in another source by setting MATERIAL_PRICE_URL (Node) or
 * window.IMQ_PRICE_URL (browser) to an endpoint that returns either the
 * Eastmoney `ulist.np` JSON, or:
 *   { quotes: [{ code, pricePerKg, currency, source, timestamp }] }
 * codes: ppm | lm | vm
 * If that source needs a key, set MATERIAL_PRICE_API_KEY or
 * window.IMQ_PRICE_API_KEY. The key is sent only as a Bearer token and is
 * never written into the repository.
 *
 * A manual price always wins over the catalog and over the reference feed.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.QuoteCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const HAITIAN_POWER = {60:11, 80:15, 120:22, 160:30, 250:45, 350:55, 500:75, 800:110};

  const MOLD_PRICE = {
    simple: {p20:25000, '718h':35000, h13:40000, s136:45000},
    medium: {p20:45000, '718h':60000, h13:70000, s136:80000},
    complex: {p20:80000, '718h':100000, h13:120000, s136:140000},
    precision: {p20:120000, '718h':150000, h13:180000, s136:220000}
  };

  const DEFAULT_MATS = [
    {name:'PP 聚丙烯', price:12, manual:true},
    {name:'ABS', price:14, manual:true},
    {name:'PE 聚乙烯', price:11, manual:true},
    {name:'PC 聚碳酸酯', price:32, manual:true},
    {name:'POM 聚甲醛', price:28, manual:true},
    {name:'Nylon PA66', price:27, manual:true},
    {name:'TPE', price:22, manual:true},
    {name:'PS 聚苯乙烯', price:14, manual:true},
    {name:'HIPS', price:13, manual:true}
  ];

  const FEEDS = [
    {code:'ppm', secid:'114.ppm', label:'大商所聚丙烯主連'},
    {code:'lm', secid:'114.lm', label:'大商所聚乙烯主連'},
    {code:'vm', secid:'114.vm', label:'大商所PVC主連'}
  ];

  /** Every quotation amount is RMB. Material, labor, and power costs are already 元. */
  const QUOTE_CURRENCY = 'CNY';

  const DEFAULT_REFERENCE_URL =
    'https://push2delay.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=114.ppm,114.lm,114.vm&fields=f2,f12,f13,f14,f124';

  function numOr(value, fallback) {
    if (value === null || value === undefined || value === '') return fallback;
    const n = typeof value === 'number' ? value : parseFloat(value);
    return Number.isFinite(n) ? n : fallback;
  }

  function posOr(value, fallback) {
    const n = numOr(value, NaN);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  }

  function moldUnitPrice(type, steel) {
    if (!type || type === 'custom') return 0;
    const row = MOLD_PRICE[type];
    return row && row[steel] ? row[steel] : 0;
  }

  function monthFixedOf(ctx) {
    return numOr(ctx.rent, 0) + numOr(ctx.depr, 0) + numOr(ctx.mgmt, 0) + numOr(ctx.insurance, 0);
  }

  function fixedPerPcByVolume(ctx) {
    const monthFixed = monthFixedOf(ctx);
    const monthVol = posOr(ctx.dayVol, 200000) * posOr(ctx.workDays, 22);
    return monthVol > 0 ? monthFixed / monthVol : 0;
  }

  /**
   * Order-hours share of monthly fixed cost, per ordered piece.
   * Yield is NOT applied here. The caller divides the whole direct cost by
   * the yield rate once. (An earlier version also divided this term by yield,
   * so fixed cost was grossed up twice whenever an order quantity was set.)
   */
  function fixedPerPcByOrder(ctx, pcsPerHour) {
    const monthFixed = monthFixedOf(ctx);
    const orderQty = numOr(ctx.orderQty, 0);
    if (!(orderQty > 0) || !(pcsPerHour > 0)) return fixedPerPcByVolume(ctx);
    if (!(monthFixed > 0)) return fixedPerPcByVolume(ctx);
    const monthMachineHours = posOr(ctx.workDays, 22) * 8;
    const usageRatio = Math.min((orderQty / pcsPerHour) / monthMachineHours, 1);
    return (monthFixed * usageRatio) / orderQty;
  }

  function calcPartCost(part, ctx) {
    ctx = ctx || {};
    const w = numOr(part.weight, 0);
    const matPr = numOr(part.matPrice, 0);
    if (!(w > 0) || !(matPr > 0)) return null;

    const runner = numOr(part.runner, 8) / 100;
    const ton = parseInt(part.tonnage, 10);
    const power = HAITIAN_POWER[ton] || 22;
    const cycle = posOr(part.cycle, 30);
    const cavityRaw = parseInt(part.cavity, 10);
    const cavity = cavityRaw > 0 ? cavityRaw : 1;
    const surface = numOr(part.surface, 0);
    const pack = numOr(part.pack, 0);
    const profit = numOr(ctx.profitPct, 20) / 100;
    const minProfit = numOr(ctx.minProfitPct, 8) / 100;
    const yieldRate = posOr(ctx.yieldPct, 97) / 100;
    const laborCoef = posOr(ctx.laborCoef, 0.7);
    const elecRate = numOr(ctx.elecRate, 0.85);
    const laborH = numOr(ctx.laborH, 50);
    const mpw = posOr(ctx.machinesPerWorker, 1);

    const pcsPerHour = (3600 / cycle) * cavity;
    const useOrder = numOr(ctx.orderQty, 0) > 0;
    const fixedPerPc = useOrder ? fixedPerPcByOrder(ctx, pcsPerHour) : fixedPerPcByVolume(ctx);

    const matCost = (w / 1000) * matPr * (1 + runner);
    const elecPerPc = (power * elecRate) / pcsPerHour;
    const laborPerPc = (laborH * laborCoef / mpw) / pcsPerHour;

    let amortPerPc = 0;
    if (ctx.mode === 'public') {
      const moldCost = numOr(ctx.moldCost, 0);
      const amortQty = numOr(ctx.amortQty, 0);
      amortPerPc = amortQty > 0 ? moldCost / amortQty : 0;
    }

    const directCostRaw = matCost + elecPerPc + laborPerPc + fixedPerPc + surface + pack + amortPerPc;
    const directCost = yieldRate > 0 ? directCostRaw / yieldRate : directCostRaw;
    const unitPrice = directCost * (1 + profit);
    const minPrice = directCost * (1 + minProfit);

    return {
      matCost, elecPerPc, laborPerPc, fixedPerPc, amortPerPc,
      surface, pack, directCost, unitPrice, minPrice,
      yieldRate, laborCoef, pcsPerHour, orderQty: numOr(ctx.orderQty, 0)
    };
  }

  /**
   * Inquiry estimate. Labor does not apply the parts-quote labor coefficient
   * (0.5 / 0.7 / 1.0); that selector exists only on the parts form.
   * Fixed cost uses the same single yield correction as calcPartCost.
   */
  function calcInquiry(input) {
    input = input || {};
    const parts = Array.isArray(input.parts) ? input.parts : [];
    const matPr = numOr(input.matPrice, 0);
    const power = numOr(input.power, 22);
    const cycle = posOr(input.cycle, 30);
    const cavityRaw = parseInt(input.cavity, 10);
    const cavity = cavityRaw > 0 ? cavityRaw : 1;
    const qty = numOr(input.qty, 0);
    const profit = numOr(input.profitPct, 20) / 100;
    const minProfit = numOr(input.minProfitPct, 8) / 100;
    const elecRate = numOr(input.elecRate, 0.85);
    const laborH = numOr(input.laborH, 50);
    const mpw = posOr(input.machinesPerWorker, 1);
    const runner = numOr(input.runnerPct, 8) / 100;
    const yieldRate = posOr(input.yieldPct, 97) / 100;

    const pcsPerHour = (3600 / cycle) * cavity;
    const elecPerPc = (power * elecRate) / pcsPerHour;
    const laborPerPc = (laborH / mpw) / pcsPerHour;
    const monthFixed = monthFixedOf(input);
    let fixedPerPc = 0;
    if (qty > 0 && pcsPerHour > 0 && monthFixed > 0) {
      const monthMachineHours = posOr(input.workDays, 22) * 8;
      const usageRatio = Math.min((qty / pcsPerHour) / monthMachineHours, 1);
      fixedPerPc = (monthFixed * usageRatio) / qty;
    }

    const partResults = parts.map(p => {
      const w = numOr(p.weight, 0);
      if (!(w > 0)) {
        return {partNo: p.partNo, weight: 0, matCost: 0, directCost: 0, unitPrice: 0, minPrice: 0};
      }
      const matCost = (w / 1000) * matPr * (1 + runner);
      const directCostRaw = matCost + elecPerPc + laborPerPc + fixedPerPc;
      const directCost = yieldRate > 0 ? directCostRaw / yieldRate : directCostRaw;
      return {
        partNo: p.partNo,
        weight: w,
        matCost,
        directCost,
        unitPrice: directCost * (1 + profit),
        minPrice: directCost * (1 + minProfit)
      };
    });

    const totalUnitPrice = partResults.reduce((sum, p) => sum + p.unitPrice, 0);
    const totalMinPrice = partResults.reduce((sum, p) => sum + p.minPrice, 0);
    return {partResults, elecPerPc, laborPerPc, fixedPerPc, totalUnitPrice, totalMinPrice, matPrice: matPr};
  }

  function buildInquiryHistory(result, meta) {
    meta = meta || {};
    const qty = numOr(meta.qty, 0);
    const unitPrice = numOr(result && result.totalUnitPrice, 0);
    const parts = ((result && result.partResults) || []).filter(p => p.weight > 0);
    return {
      qid: meta.qid,
      date: meta.date,
      mode: 'inquiry',
      customer: meta.customer || '',
      contact: meta.contact || '',
      product: meta.product || '',
      qty,
      unitPrice,
      totalPrice: unitPrice * qty,
      grandTotal: unitPrice * qty,
      currency: QUOTE_CURRENCY,
      parts
    };
  }

  function summarizeQuotedPart(part, cost) {
    const qty = parseInt(part.qty, 10);
    const safeQty = qty > 0 ? qty : 0;
    return {
      name: part.name,
      mat: part.mat,
      weight: numOr(part.weight, 0),
      tonnage: parseInt(part.tonnage, 10) || 0,
      qty: safeQty,
      unitPrice: cost.unitPrice,
      minPrice: cost.minPrice,
      total: cost.unitPrice * safeQty,
      matPrice: numOr(part.matPrice, 0),
      priceOrigin: part.priceOrigin || (part.priceManual ? 'manual' : 'catalog'),
      priceSource: part.priceSource || '',
      priceAt: part.priceAt || '',
      priceCurrency: part.priceCurrency || '',
      referencePrice: part.referencePrice == null || part.referencePrice === '' ? null : numOr(part.referencePrice, null),
      cost
    };
  }

  function countOrderStats(orders) {
    const list = Array.isArray(orders) ? orders : [];
    return {
      active: list.filter(o => o && o.status !== 'collected').length,
      uncollected: list.filter(o => o && o.status === 'shipped').length
    };
  }

  function whatsappDigits(raw) {
    return String(raw == null ? '' : raw).replace(/[^0-9]/g, '');
  }

  function supabasePrefer(method) {
    if (method === 'POST') return 'resolution=merge-duplicates,return=minimal';
    if (method === 'PATCH' || method === 'DELETE') return 'return=minimal';
    return 'return=representation';
  }

  function feedForMaterial(name) {
    const n = String(name || '').trim();
    if (!n) return null;
    if (/聚丙烯|(^|[^A-Za-z])PP([^A-Za-z]|$)/i.test(n)) return FEEDS[0];
    if (/聚氯乙烯|(^|[^A-Za-z])PVC([^A-Za-z]|$)/i.test(n)) return FEEDS[2];
    if (/聚乙烯|LLDPE|LDPE|HDPE|(^|[^A-Za-z])PE([^A-Za-z]|$)/i.test(n)) return FEEDS[1];
    return null;
  }

  function quotesFromEastmoney(payload) {
    const rows = payload && payload.data && Array.isArray(payload.data.diff) ? payload.data.diff : [];
    const out = [];
    rows.forEach(row => {
      const code = String(row.f12 || '').toLowerCase();
      const feed = FEEDS.find(f => f.code === code);
      if (!feed) return;
      const ton = Number(row.f2);
      if (!Number.isFinite(ton) || ton < 100 || ton > 100000) return;
      const ts = Number(row.f124);
      const timestamp = Number.isFinite(ts) && ts > 1000000000 ? new Date(ts * 1000).toISOString() : null;
      out.push({
        code,
        name: row.f14 || feed.label,
        pricePerTon: ton,
        pricePerKg: ton / 1000,
        currency: 'CNY',
        source: '東方財富行情 · ' + feed.label + '（期貨主力，非現貨牌號）',
        timestamp
      });
    });
    return out;
  }

  function normalizeReferenceQuotes(payload) {
    if (payload && Array.isArray(payload.quotes)) {
      return payload.quotes.map(q => ({
        code: String(q.code || '').toLowerCase(),
        name: q.name || q.code || '',
        pricePerTon: Number(q.pricePerTon),
        pricePerKg: Number(q.pricePerKg),
        currency: q.currency || 'CNY',
        source: q.source || '自訂行情來源',
        timestamp: q.timestamp || null
      })).filter(q => q.code && Number.isFinite(q.pricePerKg) && q.pricePerKg > 0);
    }
    return quotesFromEastmoney(payload);
  }

  function readPriceEnv(options) {
    const env = (options && options.env) ||
      (typeof process !== 'undefined' && process.env) || {};
    const g = typeof globalThis !== 'undefined' ? globalThis : {};
    return {
      url: (options && options.url) || env.MATERIAL_PRICE_URL || g.IMQ_PRICE_URL || DEFAULT_REFERENCE_URL,
      apiKey: (options && options.apiKey) || env.MATERIAL_PRICE_API_KEY || g.IMQ_PRICE_API_KEY || ''
    };
  }

  async function fetchMaterialReferences(options) {
    options = options || {};
    const fetchImpl = options.fetchImpl || (typeof globalThis !== 'undefined' ? globalThis.fetch : null);
    if (typeof fetchImpl !== 'function') throw new Error('無 fetch');
    const cfg = readPriceEnv(options);
    const headers = {Accept: 'application/json'};
    if (cfg.apiKey) headers.Authorization = 'Bearer ' + cfg.apiKey;
    const res = await fetchImpl(cfg.url, {headers});
    if (!res || !res.ok) {
      const status = res && res.status ? res.status : 'network';
      throw new Error('行情請求失敗 ' + status);
    }
    const payload = await res.json();
    const quotes = normalizeReferenceQuotes(payload);
    if (!quotes.length) throw new Error('行情回應沒有可用的塑料報價');
    return quotes;
  }

  function applyReferenceToMaterials(materials, quotes) {
    const byCode = {};
    (quotes || []).forEach(q => { if (q && q.code) byCode[String(q.code).toLowerCase()] = q; });
    return (materials || []).map(m => {
      const manual = m.manual !== false;
      const next = Object.assign({}, m, {manual});
      const feed = feedForMaterial(m.name);
      const q = feed ? byCode[feed.code] : null;
      if (!q) {
        delete next.referencePrice;
        delete next.referenceSource;
        delete next.referenceAt;
        delete next.referenceCurrency;
        delete next.referenceCode;
        return next;
      }
      next.referencePrice = q.pricePerKg;
      next.referenceSource = q.source;
      next.referenceAt = q.timestamp;
      next.referenceCurrency = q.currency || 'CNY';
      next.referenceCode = q.code;
      if (m.manual === false) next.price = q.pricePerKg;
      return next;
    });
  }

  /**
   * priceManual (this quote line) wins over everything.
   * Otherwise a library row with manual === false follows the reference.
   * Otherwise the catalog price is used. The reference is never written
   * over a manual number.
   */
  function effectiveMaterialPrice(input) {
    input = input || {};
    if (input.priceManual) {
      const manualPrice = numOr(input.manualPrice, NaN);
      if (Number.isFinite(manualPrice)) return {price: manualPrice, origin: 'manual'};
    }
    const referencePrice = numOr(input.referencePrice, NaN);
    if (input.catalogManual === false && Number.isFinite(referencePrice)) {
      return {price: referencePrice, origin: 'reference'};
    }
    const catalogPrice = numOr(input.catalogPrice, NaN);
    if (Number.isFinite(catalogPrice)) return {price: catalogPrice, origin: 'catalog'};
    if (Number.isFinite(referencePrice)) return {price: referencePrice, origin: 'reference'};
    const manualPrice = numOr(input.manualPrice, NaN);
    if (Number.isFinite(manualPrice)) return {price: manualPrice, origin: 'manual'};
    return {price: 0, origin: 'none'};
  }

  /**
   * A reference-following line updates the stored price and the visible field
   * together. A manual line is left untouched, including while the field is focused.
   */
  function nextReferenceFieldValue(state) {
    state = state || {};
    const displayed = state.displayed == null ? '' : String(state.displayed);
    if (state.priceManual || state.priceOrigin !== 'reference' || !Number.isFinite(Number(state.referencePrice))) {
      return { price: displayed, changed: false };
    }
    const price = String(state.referencePrice);
    return { price, changed: price !== displayed };
  }

  /**
   * After an awaited reference fetch, apply the quote only if the user has not
   * switched material or edited the price since the click.
   */
  function shouldApplyFetchedReference(request, current) {
    if (!request || !current) return false;
    if (!current.material || current.material === '其他') return false;
    if (current.material !== request.material) return false;
    if (current.rev !== request.rev) return false;
    return true;
  }

  function formatQuoteTime(iso) {
    if (!iso) return '無行情時間';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '無行情時間';
    try {
      return new Intl.DateTimeFormat('zh-TW', {
        timeZone: 'Asia/Shanghai',
        year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).format(d).replace(/[\u00a0\u202f\u2000-\u200a]/g, ' ');
    } catch (e) {
      return d.toISOString();
    }
  }

  return {
    HAITIAN_POWER,
    MOLD_PRICE,
    DEFAULT_MATS,
    QUOTE_CURRENCY,
    FEEDS,
    DEFAULT_REFERENCE_URL,
    numOr,
    posOr,
    moldUnitPrice,
    fixedPerPcByVolume,
    fixedPerPcByOrder,
    calcPartCost,
    calcInquiry,
    buildInquiryHistory,
    summarizeQuotedPart,
    countOrderStats,
    whatsappDigits,
    supabasePrefer,
    feedForMaterial,
    quotesFromEastmoney,
    normalizeReferenceQuotes,
    fetchMaterialReferences,
    applyReferenceToMaterials,
    effectiveMaterialPrice,
    nextReferenceFieldValue,
    shouldApplyFetchedReference,
    formatQuoteTime
  };
});
