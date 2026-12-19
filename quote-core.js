/**
 * IMQ V2 — injection-molding quotation core (CNY only).
 *
 * Cost model is a Machine Hour Rate (MHR), not the previous stack of
 * nameplate kW × a tariff + a wage + a volume-spread fixed cost.
 *
 * Two hourly rates are kept apart:
 *   cost    — built from this press's own depreciation, power, maintenance
 *             and (only if asked) shared labor, divided by its normal
 *             effective hours
 *   market  — a typed processing charge (工繳). A burdened charge already
 *             contains power, labor, depreciation and plant admin, so those
 *             lines are not added again. A machine-only charge excludes
 *             shared labor and plant admin.
 *
 * Plant-wide fixed cost is spread over the plant's normal effective hours.
 * One order never absorbs the month, and a quiet month does not raise the
 * rate. Changeover, trial and purge are spread over the batch actually quoted.
 *
 * Unverified numbers live only on EXAMPLE_RATES and are flagged example:true.
 * They are not defaults. A blank rate does not become a formal quote.
 *
 * The DCE futures feed is a reference price. A typed material price wins.
 * Futures are never described as an ex-works resin price.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.QuoteCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  /** Nameplate motor kW for common clamp sizes. Equipment data, not a price. */
  const HAITIAN_POWER = {60:11, 80:15, 120:22, 160:30, 250:45, 350:55, 500:75, 800:110};

  /**
   * Mold price grid kept from the previous app. It is an illustration of
   * steel × complexity, not a quotation. Callers must set example:true
   * when a figure came from this grid rather than a typed factory price.
   */
  const MOLD_PRICE = {
    simple: {p20:25000, '718h':35000, h13:40000, s136:45000},
    medium: {p20:45000, '718h':60000, h13:70000, s136:80000},
    complex: {p20:80000, '718h':100000, h13:120000, s136:140000},
    precision: {p20:120000, '718h':150000, h13:180000, s136:220000}
  };

  const DEFAULT_MATS = [
    {name:'PP 聚丙烯', price:12, manual:true, example:true},
    {name:'ABS', price:14, manual:true, example:true},
    {name:'PE 聚乙烯', price:11, manual:true, example:true},
    {name:'PC 聚碳酸酯', price:32, manual:true, example:true},
    {name:'POM 聚甲醛', price:28, manual:true, example:true},
    {name:'Nylon PA66', price:27, manual:true, example:true},
    {name:'TPE', price:22, manual:true, example:true},
    {name:'PS 聚苯乙烯', price:14, manual:true, example:true},
    {name:'HIPS', price:13, manual:true, example:true}
  ];

  /**
   * Round figures for the "load example" button only.
   * They are not a Chinese factory's rates and they are not copied from
   * any other country's published machine, labor, power or overhead rates.
   */
  const EXAMPLE_RATES = {
    example: true,
    label: '示例（非本廠數據，不能作為正式報價依據）',
    machines: [
      {id:'ex-120', name:'示例 120T', tonnage:120, example:true, rateKind:'market', marketRate:100, scope:'burdened'}
    ]
  };

  const FEEDS = [
    {code:'ppm', secid:'114.ppm', label:'大商所聚丙烯主連'},
    {code:'lm', secid:'114.lm', label:'大商所聚乙烯主連'},
    {code:'vm', secid:'114.vm', label:'大商所PVC主連'}
  ];

  const QUOTE_CURRENCY = 'CNY';

  const DEFAULT_REFERENCE_URL =
    'https://push2delay.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=114.ppm,114.lm,114.vm&fields=f2,f12,f13,f14,f124';

  const CUSTOMER_FORBIDDEN = [
    'fullCost','variableCost','minPrice','floor','floorPrice','margin','marginPct',
    'labor','laborPerPart','electricity','elec','depreciation','overhead','plantFixed',
    'opportunity','opportunityCost','contribution','costRate','marketRate','hourly',
    'machineRate','wastageCost','regrind','belowCost','loss','lossPerPart'
  ];

  function num(value) {
    if (value === null || value === undefined || value === '') return NaN;
    const n = typeof value === 'number' ? value : parseFloat(value);
    return Number.isFinite(n) ? n : NaN;
  }

  function numOr(value, fallback) {
    const n = num(value);
    return Number.isFinite(n) ? n : fallback;
  }

  function posOr(value, fallback) {
    const n = num(value);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  }

  function isBlank(value) {
    return value === null || value === undefined || value === '';
  }

  function pct(value) {
    const n = num(value);
    if (!Number.isFinite(n)) return NaN;
    return n > 1 ? n / 100 : n;
  }

  function moldUnitPrice(type, steel) {
    if (!type || type === 'custom') return 0;
    const row = MOLD_PRICE[type];
    return row && row[steel] ? row[steel] : 0;
  }

  function nameplateKw(tonnage) {
    const ton = parseInt(tonnage, 10);
    return Object.prototype.hasOwnProperty.call(HAITIAN_POWER, ton) ? HAITIAN_POWER[ton] : null;
  }

  /**
   * A saved "3" used to mean 3% scrap (次品率). The field is now 良品率.
   * Without an explicit flag, a value of 30 or below is read as the old scrap
   * percent so it cannot be divided as a 3% good-part rate.
   * Pass meansGoodRate:true when the user typed the number into the 良品率 box.
   */
  function interpretGoodRate(value, meta) {
    meta = meta || {};
    const n = num(value);
    if (!Number.isFinite(n)) return {goodPct: NaN, migrated: false};
    if (meta.meansGoodRate === true) return {goodPct: n, migrated: false};
    if (n >= 0 && n <= 30) return {goodPct: Math.round((100 - n) * 1000) / 1000, migrated: true, fromScrapPct: n};
    return {goodPct: n, migrated: false};
  }

  function plantNormalHours(plant) {
    plant = plant || {};
    const missing = [];
    const entered = num(plant.normalHours);
    if (entered > 0) return {hours: entered, missing, source: 'entered'};
    const days = num(plant.workDays);
    const perDay = num(plant.hoursPerDay);
    const availability = num(plant.availabilityPct);
    if (!(days > 0)) missing.push('workDays');
    if (!(perDay > 0)) missing.push('hoursPerDay');
    if (!(availability > 0)) missing.push('availabilityPct');
    const perMachine = (days > 0 && perDay > 0 && availability > 0)
      ? days * perDay * (availability / 100)
      : NaN;
    const machines = Array.isArray(plant.machines) ? plant.machines : [];
    if (machines.length) {
      let sum = 0;
      let ok = true;
      machines.forEach(m => {
        const own = num(m && m.normalHours);
        if (own > 0) sum += own;
        else if (perMachine > 0) sum += perMachine;
        else ok = false;
      });
      if (ok && sum > 0) return {hours: sum, missing: [], source: 'machines'};
    }
    if (perMachine > 0) return {hours: perMachine, missing: [], source: 'calendar'};
    return {hours: null, missing, source: 'none'};
  }

  function machineNormalHours(machine, plant) {
    const own = num(machine && machine.normalHours);
    if (own > 0) return own;
    if(machine?.requireOwnHours) return null;
    const calendar = plantNormalHours(Object.assign({}, plant, {machines: []}));
    return calendar.hours;
  }

  /**
   * Cost hourly rate = monthly standing and running cost of this press
   * ÷ its normal effective hours. Plant admin is not an input here.
   */
  function machineCostRate(machine, plant) {
    machine = machine || {};
    const missing = [];
    const hours = machineNormalHours(machine, plant);
    if (!(hours > 0)) missing.push('normalHours');

    let depreciation = null;
    if (!isBlank(machine.monthlyDepreciation)) {
      depreciation = num(machine.monthlyDepreciation);
      if (!Number.isFinite(depreciation) || depreciation < 0) missing.push('depreciation');
    } else if (!isBlank(machine.purchase) || !isBlank(machine.lifeYears)) {
      const purchase = num(machine.purchase);
      const life = num(machine.lifeYears);
      const salvage = isBlank(machine.salvage) ? 0 : num(machine.salvage);
      if (!(purchase >= 0) || !(life > 0) || !(salvage >= 0) || salvage > purchase) missing.push('depreciation');
      else depreciation = (purchase - salvage) / (life * 12);
    } else missing.push('depreciation');

    let electricity = null;
    if (!isBlank(machine.monthlyElectricity)) {
      electricity = num(machine.monthlyElectricity);
      if (!Number.isFinite(electricity) || electricity < 0) missing.push('electricity');
    } else if (!isBlank(machine.powerKw) || !isBlank(machine.loadPct) || !isBlank(machine.electricityPrice)) {
      const kw = num(machine.powerKw);
      const load = num(machine.loadPct);
      const tariff = num(machine.electricityPrice);
      if (!(kw >= 0) || !(load > 0) || load > 100 || !(tariff >= 0) || !(hours > 0)) missing.push('electricity');
      else electricity = kw * (load / 100) * tariff * hours;
    } else missing.push('electricity');

    let maintenance = null;
    if (isBlank(machine.maintenancePerMonth)) missing.push('maintenance');
    else {
      maintenance = num(machine.maintenancePerMonth);
      if (!Number.isFinite(maintenance) || maintenance < 0) missing.push('maintenance');
    }

    let labor = 0;
    const includeLabor = machine.includeLabor === true;
    if (includeLabor) {
      const wage = num(machine.laborPerHour);
      const share = num(machine.machinesPerWorker);
      if (!(wage >= 0) || !(share > 0) || !(hours > 0)) missing.push('labor');
      else labor = (wage / share) * hours;
    }

    const space = isBlank(machine.spacePerMonth) ? 0 : num(machine.spacePerMonth);
    if (!Number.isFinite(space) || space < 0) missing.push('space');

    const uniqueMissing = missing.filter((k, i) => missing.indexOf(k) === i);
    if (uniqueMissing.length || !(hours > 0)) {
      return {
        complete: false, missing: uniqueMissing, costRate: null, hours: hours > 0 ? hours : null,
        components: {}, includesLabor: includeLabor, example: !!machine.example
      };
    }
    const monthly = depreciation + electricity + maintenance + labor + space;
    return {
      complete: true,
      missing: [],
      hours,
      monthly,
      costRate: monthly / hours,
      components: {depreciation, electricity, maintenance, labor, space},
      includesLabor: includeLabor,
      example: !!machine.example
    };
  }

  function resolveHourly(spec, plant) {
    spec = spec || {};
    const example = !!spec.example;
    if (spec.rateKind === 'market') {
      const rate = num(spec.marketRate);
      if (!(rate > 0)) return {ok: false, missing: ['marketRate'], example};
      const scope = spec.scope === 'machine' ? 'machine' : 'burdened';
      return {
        ok: true, kind: 'market', scope, hourly: rate, example, missing: [],
        includesLabor: scope === 'burdened',
        includesPlant: scope === 'burdened',
        includesElectricity: true,
        includesDepreciation: true,
        variableHourly: rate,
        fixedHourly: 0
      };
    }
    const built = machineCostRate(spec, plant);
    if (!built.complete) return {ok: false, missing: built.missing, example: example || built.example, kind: 'cost'};
    const variableMonthly = built.components.electricity + built.components.maintenance + built.components.labor;
    const fixedMonthly = built.components.depreciation + built.components.space;
    return {
      ok: true,
      kind: 'cost',
      scope: 'cost',
      hourly: built.costRate,
      hours: built.hours,
      example: example || built.example,
      missing: [],
      includesLabor: built.includesLabor,
      includesPlant: false,
      includesElectricity: true,
      includesDepreciation: true,
      components: built.components,
      variableHourly: variableMonthly / built.hours,
      fixedHourly: fixedMonthly / built.hours
    };
  }

  function goodOutput(input) {
    input = input || {};
    const missing = [];
    const cycle = num(input.cycleSec != null ? input.cycleSec : input.cycle);
    const cavities = Number(input.cavities != null ? input.cavities : input.cavity);
    const goodPct = num(input.yieldPct);
    const effPct = num(input.runEfficiencyPct);
    if (!(cycle > 0)) missing.push('cycleSec');
    if (!(Number.isInteger(cavities) && cavities > 0)) missing.push('cavities');
    if (!(goodPct > 0) || goodPct > 100) missing.push('yieldPct');
    if (!(effPct > 0) || effPct > 100) missing.push('runEfficiencyPct');
    if (missing.length) return {ok: false, missing};
    const shotsPerHour = 3600 / cycle;
    const theoreticalPartsPerHour = shotsPerHour * cavities;
    const goodPartsPerHour = theoreticalPartsPerHour * (goodPct / 100) * (effPct / 100);
    return {ok: true, missing: [], shotsPerHour, theoreticalPartsPerHour, goodPartsPerHour, cavities, yieldPct: goodPct, runEfficiencyPct: effPct, cycleSec: cycle};
  }

  function materialBreakdown(input) {
    input = input || {};
    const missing = [];
    const partG = num(input.weightG != null ? input.weightG : input.weight);
    const cavities = parseInt(input.cavities != null ? input.cavities : input.cavity, 10);
    const goodPct = num(input.yieldPct);
    if (!(partG > 0)) missing.push('weightG');
    if (!(cavities > 0)) missing.push('cavities');
    if (!(goodPct > 0) || goodPct > 100) missing.push('yieldPct');
    let runnerPerShot = NaN;
    if (!isBlank(input.runnerGramsPerShot)) runnerPerShot = num(input.runnerGramsPerShot);
    else if (!isBlank(input.runnerPct) || !isBlank(input.runner)) {
      const rp = num(!isBlank(input.runnerPct) ? input.runnerPct : input.runner);
      if (!(rp >= 0) || !(partG > 0) || !(cavities > 0)) missing.push('runner');
      else runnerPerShot = partG * (rp / 100) * cavities;
    } else missing.push('runner');
    let regrind = NaN;
    if (isBlank(input.regrindPct)) missing.push('regrindPct');
    else {
      regrind = num(input.regrindPct) / 100;
      if (!(regrind >= 0) || regrind > 1) missing.push('regrindPct');
    }
    if (!Number.isFinite(runnerPerShot) || runnerPerShot < 0) missing.push('runner');
    const customer = input.materialSupply === 'customer' || input.customerSupplied === true;
    const price = num(input.pricePerKg != null ? input.pricePerKg : input.matPrice);
    if (!customer && !(price > 0)) missing.push('pricePerKg');
    if (missing.length) return {ok: false, missing};
    const shotG = partG * cavities + runnerPerShot;
    const chargedShotG = partG * cavities + runnerPerShot * (1 - regrind);
    const goodPerShot = cavities * (goodPct / 100);
    const gramsPerGood = chargedShotG / goodPerShot;
    const kgPerGood = gramsPerGood / 1000;
    const wastageG = gramsPerGood - partG;
    const cost = customer ? 0 : kgPerGood * price;
    return {
      ok: true, missing: [], customerSupplied: customer, shotG, runnerPerShot, chargedShotG,
      gramsPerGood, kgPerGood, wastageG, cost, pricePerKg: customer ? 0 : price,
      example: !!input.priceExample
    };
  }

  function moneyLines(amount, code) {
    return {code, amount};
  }

  function priceFromMargin(fullCost, marginPct) {
    const m = num(marginPct);
    if (!Number.isFinite(m) || m < 0 || m >= 100) return {ok: false, missing: ['marginPct']};
    return {ok: true, price: fullCost / (1 - m / 100), marginPct: m};
  }

  function taxPair(preTax, vatPct) {
    if (isBlank(vatPct)) return {preTax, taxIncluded: null, vatPct: null};
    const v = num(vatPct);
    if (!Number.isFinite(v) || v < 0) return {preTax, taxIncluded: null, vatPct: null, badVat: true};
    return {preTax, taxIncluded: preTax * (1 + v / 100), vatPct: v};
  }

  /**
   * One part, one press, one batch.
   * input.rate — hourly spec (rateKind market|cost)
   * input.plant — { monthlyFixed, workDays, hoursPerDay, availabilityPct, machines, normalHours }
   * Utilization and opportunity are decision inputs, not cost-rate inputs.
   */
  function quotePart(input, ctx) {
    input = input || {};
    ctx = ctx || {};
    const plant = ctx.plant || input.plant || {};
    const spec = input.rate || ctx.rate || {};
    const missing = [];
    const exampleFlags = [];

    const output = goodOutput(input);
    if (!output.ok) missing.push.apply(missing, output.missing);

    const material = materialBreakdown(input);
    if (!material.ok) missing.push.apply(missing, material.missing);
    if (material.example) exampleFlags.push('material');

    const hourly = resolveHourly(spec, plant);
    if (!hourly.ok) missing.push.apply(missing, hourly.missing.map(k => 'rate.' + k));
    if (hourly.example) exampleFlags.push('rate');
    if (spec.useNameplateKw) exampleFlags.push('nameplateKw');

    const plantHours = plantNormalHours(plant);
    const monthlyFixed = isBlank(plant.monthlyFixed) ? NaN : num(plant.monthlyFixed);
    let plantPerHour = 0;
    if (hourly.ok && !hourly.includesPlant) {
      if (!Number.isFinite(monthlyFixed) || monthlyFixed < 0) missing.push('plant.monthlyFixed');
      else if (!(plantHours.hours > 0)) missing.push.apply(missing, plantHours.missing.map(k => 'plant.' + k));
      else plantPerHour = monthlyFixed / plantHours.hours;
    }

    const resolvedQty = resolveQuotedQty(input.qty, input.batchQty);
    const batch = resolvedQty.qty;
    const changeoverHours = isBlank(input.changeoverHours) ? 0 : num(input.changeoverHours);
    const purgeCost = isBlank(input.purgeCost) ? 0 : num(input.purgeCost);
    const trialCost = isBlank(input.trialCost) ? 0 : num(input.trialCost);
    const startupCost = isBlank(input.startupCost) ? 0 : num(input.startupCost);
    if ([changeoverHours, purgeCost, trialCost, startupCost].some(n => !Number.isFinite(n) || n < 0)) missing.push('setup');
    if ([changeoverHours, purgeCost, trialCost, startupCost].some(n => n > 0) && !(batch > 0)) missing.push('batchQty');

    let laborPerHour = 0;
    if (hourly.ok && !hourly.includesLabor) {
      if (isBlank(input.laborPerHour) && isBlank(ctx.laborPerHour)) missing.push('laborPerHour');
      else {
        const wage = num(!isBlank(input.laborPerHour) ? input.laborPerHour : ctx.laborPerHour);
        const share = num(!isBlank(input.machinesPerWorker) ? input.machinesPerWorker : ctx.machinesPerWorker);
        if (!(wage >= 0) || !(share > 0)) missing.push('laborPerHour');
        else laborPerHour = wage / share;
      }
    }

    const surface = isBlank(input.surface) ? 0 : num(input.surface);
    const pack = isBlank(input.pack) ? 0 : num(input.pack);
    if (!Number.isFinite(surface) || surface < 0 || !Number.isFinite(pack) || pack < 0) missing.push('secondary');

    const moldSupply = input.moldSupply || 'separate';
    let toolingQuote = 0;
    let toolingPerPart = 0;
    let toolingExample = !!input.toolingExample;
    if (moldSupply === 'customer') {
      toolingQuote = 0;
      toolingPerPart = 0;
    } else {
      toolingQuote = isBlank(input.toolingQuote) && isBlank(input.moldCost) ? 0 : num(!isBlank(input.toolingQuote) ? input.toolingQuote : input.moldCost);
      if (!Number.isFinite(toolingQuote) || toolingQuote < 0) missing.push('toolingQuote');
      if (input.includeToolingInUnit) {
        const amortQty = num(input.amortQty);
        if (!(amortQty > 0)) missing.push('amortQty');
        else toolingPerPart = toolingQuote / amortQty;
      }
    }
    if (toolingExample) exampleFlags.push('tooling');

    const uniqueMissing = missing.filter((k, i) => missing.indexOf(k) === i);
    if (uniqueMissing.length || !output.ok || !material.ok || !hourly.ok) {
      return {
        ok: false,
        currency: QUOTE_CURRENCY,
        missing: uniqueMissing,
        exampleBasis: exampleFlags.length > 0,
        official: false
      };
    }

    // Apply the same full and marginal hourly cost to changeover, regardless of where labor is stored.
    const setupVariableTotal = changeoverHours * (hourly.variableHourly + laborPerHour) + purgeCost + trialCost + startupCost;
    const setupFixedTotal = changeoverHours * (hourly.fixedHourly + plantPerHour);
    const setupTotal = setupVariableTotal + setupFixedTotal;
    const gph = output.goodPartsPerHour;
    const machinePerPart = hourly.hourly / gph;
    const variableMachinePerPart = hourly.variableHourly / gph;
    const fixedMachinePerPart = hourly.fixedHourly / gph;
    const laborPerPart = laborPerHour / gph;
    const plantPerPart = plantPerHour / gph;
    const setupPerPart = batch > 0 ? setupTotal / batch : 0;
    const materialPerPart = material.cost;

    const variablePerPart = materialPerPart + variableMachinePerPart + laborPerPart + (batch > 0 ? setupVariableTotal / batch : 0) + surface + pack + toolingPerPart;
    const runningFixedPerPart = fixedMachinePerPart + plantPerPart;
    const fixedPerPart = runningFixedPerPart + (batch > 0 ? setupFixedTotal / batch : 0);
    const fullCost = variablePerPart + fixedPerPart;

    const separateElectricity = 0;
    const separateDepreciation = 0;

    const utilization = num(ctx.utilizationPct != null ? ctx.utilizationPct : input.utilizationPct);
    const capacityKnown = Number.isFinite(utilization);
    const capacityFull = capacityKnown && utilization >= 100;
    const opportunityPerHour = num(ctx.opportunityPerHour != null ? ctx.opportunityPerHour : input.opportunityPerHour);
    const hoursForBatch = batch > 0 ? batch / gph : null;
    const opportunityPerPart = (capacityFull && opportunityPerHour > 0 && gph > 0)
      ? opportunityPerHour / gph
      : (capacityFull ? null : 0);

    function strategyPrice(kind) {
      if (kind === 'standard') {
        const priced = priceFromMargin(fullCost, ctx.marginPct != null ? ctx.marginPct : input.marginPct);
        if (!priced.ok) return {ok: false, missing: priced.missing, price: null};
        return {ok: true, price: priced.price, marginPct: priced.marginPct, blocked: false};
      }
      if (kind === 'market') {
        const marketPrice = num(ctx.marketPrice != null ? ctx.marketPrice : input.marketPrice);
        if (!(marketPrice >= 0)) return {ok: false, missing: ['marketPrice'], price: null};
        return {ok: true, price: marketPrice, blocked: false};
      }
      if (kind === 'idle') {
        if (!capacityKnown) return {ok: false, blocked: true, reason: 'utilization_unknown', price: null, missing: ['utilizationPct']};
        if (capacityFull) {
          return {
            ok: false, blocked: true, reason: 'capacity_full', price: null,
            opportunityPerPart, opportunityPerHour: opportunityPerHour > 0 ? opportunityPerHour : null,
            opportunityUnknown: !(opportunityPerHour > 0)
          };
        }
        const idleMargin = !isBlank(ctx.idleMarginPct) ? ctx.idleMarginPct : input.idleMarginPct;
        const priced = priceFromMargin(variablePerPart, isBlank(idleMargin) ? 0 : idleMargin);
        if (!priced.ok) return {ok: false, missing: priced.missing, price: null};
        return {ok: true, price: priced.price, marginPct: priced.marginPct, blocked: false, belowFullCost: priced.price + 1e-9 < fullCost};
      }
      return {ok: false, missing: ['strategy'], price: null};
    }

    const strategy = ctx.strategy || input.strategy || 'standard';
    const chosen = strategyPrice(strategy);
    const standard = strategyPrice('standard');
    const market = strategyPrice('market');
    const idle = strategyPrice('idle');

    const activePrice = chosen.ok ? chosen.price : null;
    const belowFullCost = activePrice != null && activePrice + 1e-9 < fullCost;
    const lossPerPart = belowFullCost ? fullCost - activePrice : 0;

    const targetRaw = ctx.targetPrice != null ? ctx.targetPrice : input.targetPrice;
    const reverse = !isBlank(targetRaw) ? reverseTarget({
      targetPrice: num(targetRaw),
      fullCost, variablePerPart, fixedPerPart,
      capacityFull, opportunityPerPart
    }) : null;

    const vatPct = ctx.vatPct != null ? ctx.vatPct : input.vatPct;
    const tax = activePrice == null ? {preTax: null, taxIncluded: null, vatPct: null} : taxPair(activePrice, vatPct);

    const tierList = parseTiers(ctx.tiers != null ? ctx.tiers : input.tiers);
    const tiers = tierList.map(qty => {
      const setup = setupTotal > 0 ? setupTotal / qty : 0;
      const variable = materialPerPart + variableMachinePerPart + laborPerPart + setupVariableTotal / qty + surface + pack + toolingPerPart;
      const full = variable + runningFixedPerPart + setupFixedTotal / qty;
      let price = null;
      if (strategy === 'standard' && chosen.ok) {
        const priced = priceFromMargin(full, chosen.marginPct);
        price = priced.ok ? priced.price : null;
      } else if (strategy === 'market' && chosen.ok) price = chosen.price;
      else if (strategy === 'idle' && chosen.ok) {
        const priced = priceFromMargin(variable, chosen.marginPct || 0);
        price = priced.ok ? priced.price : null;
      }
      const t = price == null ? {preTax: null, taxIncluded: null} : taxPair(price, vatPct);
      return {
        qty,
        fullCost: full,
        variableCost: variable,
        setupPerPart: setup,
        unitPreTax: t.preTax,
        unitTaxIncluded: t.taxIncluded,
        belowFullCost: price != null && price + 1e-9 < full,
        lossPerPart: price != null && price < full ? full - price : 0
      };
    });

    const exampleBasis = exampleFlags.length > 0 || input.referencePriceUsed === true;
    const referencePriceUsed = input.referencePriceUsed === true || input.priceOrigin === 'reference';

    const quote = {
      ok: chosen.ok,
      blocked: !!chosen.blocked,
      blockReason: chosen.reason || null,
      missing: chosen.missing || [],
      currency: QUOTE_CURRENCY,
      strategy,
      official: chosen.ok && !exampleBasis && !referencePriceUsed && !chosen.blocked && !belowFullCost && !tiers.some(t => t.belowFullCost) && Number.isInteger(batch) && batch > 0 && !(num(input.moq) > 0 && (batch < num(input.moq) || tiers.some(t => t.qty < num(input.moq)))) && !tax.badVat,
      exampleBasis,
      exampleFlags,
      referencePriceUsed,
      output,
      material,
      hourly: {
        kind: hourly.kind,
        scope: hourly.scope,
        rate: hourly.hourly,
        variableHourly: hourly.variableHourly,
        fixedHourly: hourly.fixedHourly,
        includesLabor: hourly.includesLabor,
        includesPlant: hourly.includesPlant,
        example: !!hourly.example
      },
      lines: [
        moneyLines(materialPerPart, 'material'),
        moneyLines(machinePerPart, 'machine'),
        moneyLines(separateElectricity, 'electricity'),
        moneyLines(separateDepreciation, 'depreciation'),
        moneyLines(laborPerPart, 'labor'),
        moneyLines(plantPerPart, 'plantFixed'),
        moneyLines(setupPerPart, 'setup'),
        moneyLines(surface, 'surface'),
        moneyLines(pack, 'pack'),
        moneyLines(toolingPerPart, 'toolingInUnit')
      ],
      materialPerPart,
      machinePerPart,
      laborPerPart,
      plantPerPart,
      setupPerPart,
      setupTotal,
      setupVariableTotal,
      setupFixedTotal,
      surface,
      pack,
      toolingPerPart,
      toolingQuote: Number.isFinite(toolingQuote) ? toolingQuote : 0,
      toolingSeparate: moldSupply !== 'customer' && !input.includeToolingInUnit,
      moldSupply,
      materialSupply: material.customerSupplied ? 'customer' : 'factory',
      variablePerPart,
      fixedPerPart,
      fullCost,
      floorPrice: fullCost,
      price: activePrice,
      unitPreTax: tax.preTax,
      unitTaxIncluded: tax.taxIncluded,
      vatPct: tax.vatPct,
      belowFullCost,
      lossPerPart,
      strategies: {standard, market, idle},
      capacityFull,
      utilizationPct: capacityKnown ? utilization : null,
      opportunityPerPart,
      opportunityPerHour: opportunityPerHour > 0 ? opportunityPerHour : null,
      reverse,
      tiers,
      batchQty: batch > 0 ? batch : null,
      quantityConflict: resolvedQty.conflict,
      plantFixedPerHour: plantPerHour,
      normalHours: plantHours.hours,
      product: input.product || input.name || '',
      image: input.image || null,
      moq: num(input.moq) > 0 ? num(input.moq) : null,
      belowMoq: num(input.moq) > 0 && batch > 0 && batch < num(input.moq),
      leadTimeDays: !isBlank(input.leadTimeDays) ? num(input.leadTimeDays) : null,
      validDays: !isBlank(input.validDays) ? num(input.validDays) : null
    };
    quote.customer = customerDocument(quote, input);
    quote.internal = internalDocument(quote, input);
    return quote;
  }

  /**
   * One commercial quantity for setup, the customer line, and the saved total.
   * The part line wins when both are filled, so a batch of 1000 and a line of
   * 100 cannot quote 1000 pieces while totalling 100.
   */
  function resolveQuotedQty(lineQty, batchQty) {
    const line = num(lineQty);
    const batch = num(batchQty);
    const lineOk = Number.isInteger(line) && line > 0;
    const batchOk = Number.isInteger(batch) && batch > 0;
    if (lineOk && batchOk) return {qty: line, conflict: Math.abs(line - batch) > 1e-9};
    if (lineOk) return {qty: line, conflict: false};
    if (batchOk) return {qty: batch, conflict: false};
    return {qty: NaN, conflict: false};
  }

  function parseTiers(value) {
    if (Array.isArray(value)) return value.map(num).filter(n => n > 0);
    if (isBlank(value)) return [];
    return String(value).split(/[,，\s]+/).map(num).filter(n => n > 0);
  }

  function reverseTarget(cost) {
    const target = num(cost.targetPrice);
    if (!(target >= 0)) return {ok: false, missing: ['targetPrice']};
    const full = cost.fullCost;
    const variable = cost.variablePerPart;
    const fixed = cost.fixedPerPart;
    const profit = target - full;
    const contribution = target - variable;
    const opportunity = cost.opportunityPerPart;
    const hurdle = cost.capacityFull && opportunity != null ? full + opportunity : full;
    return {
      ok: true,
      currency: QUOTE_CURRENCY,
      targetPrice: target,
      fullCost: full,
      profit,
      marginOnPrice: target > 0 ? profit / target : null,
      contribution,
      contributionMargin: target > 0 ? contribution / target : null,
      fixedPerPart: fixed,
      fixedCoverageRatio: fixed > 0 ? contribution / fixed : (contribution >= 0 ? null : 0),
      belowFullCost: target + 1e-9 < full,
      lossPerPart: target < full ? full - target : 0,
      coversFullCost: target + 1e-9 >= full,
      coversVariable: target + 1e-9 >= variable,
      capacityFull: !!cost.capacityFull,
      opportunityPerPart: opportunity,
      feasible: cost.capacityFull
        ? (opportunity == null ? false : target + 1e-9 >= hurdle)
        : target + 1e-9 >= full,
      feasibleReason: cost.capacityFull
        ? (opportunity == null ? 'capacity_full_opportunity_unknown' : (target + 1e-9 >= hurdle ? 'covers_full_cost_and_opportunity' : 'below_full_cost_plus_opportunity'))
        : (target + 1e-9 >= full ? 'covers_full_cost' : 'below_full_cost')
    };
  }

  function customerDocument(quote, input) {
    input = input || {};
    const line = {
      name: input.name || quote.product || '',
      material: input.material || input.mat || '',
      weightG: num(input.weightG != null ? input.weightG : input.weight),
      materialSupply: quote.materialSupply,
      moldSupply: quote.moldSupply,
      qty: quote.batchQty,
      unitPreTax: quote.unitPreTax,
      unitTaxIncluded: quote.unitTaxIncluded,
      currency: QUOTE_CURRENCY
    };
    return {
      audience: 'customer',
      currency: QUOTE_CURRENCY,
      official: quote.official,
      exampleNotice: !quote.official ? '內部試算，非正式報價' : null,
      referenceNotice: quote.referencePriceUsed ? '原料欄若採用期貨，僅為參考，不是出廠價' : null,
      product: quote.product || line.name,
      image: quote.image || null,
      lines: [line],
      tiers: (quote.tiers || []).map(t => ({
        qty: t.qty,
        unitPreTax: t.unitPreTax,
        unitTaxIncluded: t.unitTaxIncluded,
        currency: QUOTE_CURRENCY
      })),
      toolingQuotedSeparately: quote.toolingSeparate ? quote.toolingQuote : null,
      toolingNote: quote.moldSupply === 'customer' ? '客供模具' : (quote.toolingSeparate ? '模具另計' : null),
      moq: quote.moq,
      leadTimeDays: quote.leadTimeDays,
      validDays: quote.validDays,
      belowMoq: quote.belowMoq
    };
  }

  function internalDocument(quote) {
    return {
      audience: 'internal',
      currency: QUOTE_CURRENCY,
      official: quote.official,
      exampleBasis: quote.exampleBasis,
      strategy: quote.strategy,
      fullCost: quote.fullCost,
      floorPrice: quote.floorPrice,
      variableCost: quote.variablePerPart,
      fixedCost: quote.fixedPerPart,
      price: quote.price,
      belowFullCost: quote.belowFullCost,
      lossPerPart: quote.lossPerPart,
      lines: quote.lines,
      hourly: quote.hourly,
      reverse: quote.reverse,
      capacityFull: quote.capacityFull,
      opportunityPerPart: quote.opportunityPerPart,
      blocked: quote.blocked,
      blockReason: quote.blockReason,
      material: quote.material,
      output: quote.output
    };
  }

  function customerDocumentLeaks(doc) {
    const blob = JSON.stringify(doc);
    return CUSTOMER_FORBIDDEN.filter(key => {
      const re = new RegExp('"' + key + '"\\s*:');
      return re.test(blob);
    });
  }

  function quoteAssembly(parts, ctx) {
    const list = Array.isArray(parts) ? parts : [];
    const quoted = list.map(part => quotePart(part, ctx));
    if (!quoted.length) return {ok: false, official: false, currency: QUOTE_CURRENCY, parts: [], missing: ['parts']};
    const failed = quoted.filter(q => !q.ok && !q.blocked);
    if (failed.length) {
      return {ok: false, currency: QUOTE_CURRENCY, parts: quoted, missing: failed.map(q => q.missing)};
    }
    const priced = quoted.filter(q => q.price != null);
    const unitPreTax = priced.reduce((s, q) => s + q.price * (num(q.perSet) > 0 ? num(q.perSet) : 1), 0);
    const fullCost = quoted.reduce((s, q) => s + (q.fullCost || 0), 0);
    const tooling = quoted.reduce((s, q) => s + (q.toolingSeparate ? (q.toolingQuote || 0) : 0), 0);
    const exampleBasis = quoted.some(q => q.exampleBasis);
    const below = priced.some(q => q.belowFullCost) || (priced.length && unitPreTax + 1e-9 < fullCost);
    const customerLines = quoted.map(q => Object.assign({}, q.customer && q.customer.lines && q.customer.lines[0], {
      tiers: (q.customer && q.customer.tiers) || []
    }));
    const customerTiers = combineCustomerTiers(quoted);
    return {
      ok: priced.length === quoted.length && quoted.every(q => q.ok),
      currency: QUOTE_CURRENCY,
      parts: quoted,
      unitPreTax,
      fullCost,
      toolingQuotedSeparately: tooling,
      exampleBasis,
      official: quoted.every(q => q.official) && !exampleBasis,
      belowFullCost: below,
      lossPerPart: below ? Math.max(0, fullCost - unitPreTax) : 0,
      customer: {
        audience: 'customer',
        currency: QUOTE_CURRENCY,
        lines: customerLines,
        tiers: customerTiers,
        toolingQuotedSeparately: tooling,
        official: quoted.every(q => q.official) && !exampleBasis,
        exampleNotice: !quoted.every(q => q.official) ? '內部試算，非正式報價' : null
      },
      internal: {
        audience: 'internal',
        currency: QUOTE_CURRENCY,
        fullCost,
        floorPrice: fullCost,
        parts: quoted.map(q => q.internal),
        belowFullCost: below,
        lossPerPart: below ? Math.max(0, fullCost - unitPreTax) : 0
      }
    };
  }

  function combineCustomerTiers(quoted) {
    const lists = quoted.map(q => (q.customer && q.customer.tiers) || []);
    if (!lists.length || lists.some(list => !list.length)) return [];
    return lists[0].map(tier => {
      const rows = lists.map(list => list.find(row => row.qty === tier.qty));
      if (rows.some(row => !row || row.unitPreTax == null)) return null;
      const taxMissing = rows.some(row => row.unitTaxIncluded == null);
      return {
        qty: tier.qty,
        unitPreTax: rows.reduce((sum, row) => sum + row.unitPreTax, 0),
        unitTaxIncluded: taxMissing ? null : rows.reduce((sum, row) => sum + row.unitTaxIncluded, 0),
        currency: QUOTE_CURRENCY
      };
    }).filter(Boolean);
  }

  function materialFromEditor(row) {
    row = row || {};
    const name = String(row.name == null ? '' : row.name).trim();
    if (!name) return null;
    const price = num(row.price);
    const manual = !(row.manual === false || row.manual === '0' || row.manual === 0);
    const flagged = row.example === true || row.example === '1';
    const mat = {
      name,
      price: Number.isFinite(price) ? price : 0,
      manual,
      example: flagged && row.priceEdited !== true
    };
    if (row.referencePrice != null && row.referencePrice !== '') {
      const referencePrice = num(row.referencePrice);
      if (Number.isFinite(referencePrice)) {
        mat.referencePrice = referencePrice;
        mat.referenceSource = row.referenceSource || '';
        mat.referenceAt = row.referenceAt || '';
        mat.referenceCurrency = row.referenceCurrency || 'CNY';
        mat.referenceCode = row.referenceCode || '';
      }
    }
    return mat;
  }

  function toExcelCsv(doc) {
    const rows = [];
    const audience = doc && doc.audience;
    if (audience === 'customer') {
      rows.push(['幣別', doc.currency || QUOTE_CURRENCY]);
      rows.push(['產品', doc.product || '']);
      if (doc.exampleNotice) rows.push(['說明', doc.exampleNotice]);
      if (doc.referenceNotice) rows.push(['原料說明', doc.referenceNotice]);
      rows.push(['件號', '原料', '件重g', '數量', '未稅單價', '含稅單價']);
      (doc.lines || []).forEach(l => {
        rows.push([l.name || '', l.material || '', l.weightG, l.qty, l.unitPreTax, l.unitTaxIncluded]);
      });
      (doc.tiers || []).forEach(t => rows.push(['數量階梯', '', '', t.qty, t.unitPreTax, t.unitTaxIncluded]));
      if (doc.toolingQuotedSeparately != null) rows.push(['模具（另計）', doc.toolingQuotedSeparately]);
      if (doc.toolingNote) rows.push(['模具說明', doc.toolingNote]);
      rows.push(['MOQ', doc.moq]);
      rows.push(['交期天', doc.leadTimeDays]);
      rows.push(['有效天', doc.validDays]);
    } else {
      rows.push(['內部成本單', doc.currency || QUOTE_CURRENCY]);
      rows.push(['策略', doc.strategy]);
      rows.push(['完全成本', doc.fullCost]);
      rows.push(['變動成本', doc.variableCost]);
      rows.push(['固定成本', doc.fixedCost]);
      rows.push(['底價（完全成本）', doc.floorPrice]);
      rows.push(['報價', doc.price]);
      rows.push(['低於完全成本', doc.belowFullCost ? '是' : '否']);
      rows.push(['每件虧損', doc.lossPerPart]);
      (doc.lines || []).forEach(l => rows.push([l.code, l.amount]));
      if (doc.opportunityPerPart != null) rows.push(['機會成本每件', doc.opportunityPerPart]);
    }
    return rows.map(row => row.map(cell => {
      let s = cell == null ? '' : String(cell);
      // Treat spreadsheet formula prefixes in untrusted text as literal text.
      if (typeof cell === 'string' && /^[\s\uFEFF]*[=+@\-＝＋＠－]|^[\t\r\n]/.test(s)) s = "'" + s;
      return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    }).join(',')).join('\n');
  }

  /**
   * Plant view. Reads the month as a whole. It does not return a replacement
   * fixed-cost rate for any one order.
   */
  function analyzePlant(input) {
    input = input || {};
    const monthlyFixed = num(input.monthlyFixed);
    const normalHours = num(input.normalHours);
    const machines = (Array.isArray(input.machines) ? input.machines : []).map(m => {
      const normal = num(m.normalHours);
      const actual = num(m.actualHours);
      return {
        id: m.id || '',
        tonnage: m.tonnage || null,
        normalHours: normal > 0 ? normal : null,
        actualHours: Number.isFinite(actual) ? actual : null,
        utilization: normal > 0 && Number.isFinite(actual) ? actual / normal : null
      };
    });
    const orders = Array.isArray(input.orders) ? input.orders : [];
    const complete = orders.length > 0 && orders.every(o => num(o.revenue) >= 0 && num(o.variableCost) >= 0);
    const revenue = complete ? orders.reduce((s, o) => s + num(o.revenue), 0) : null;
    const variable = complete ? orders.reduce((s, o) => s + num(o.variableCost), 0) : null;
    const contribution = complete ? revenue - variable : null;
    const contributionRatio = revenue > 0 ? contribution / revenue : null;
    const actualHours = machines.reduce((s, m) => s + (m.actualHours || 0), 0);
    const idleHours = normalHours > 0 ? Math.max(0, normalHours - actualHours) : null;
    const fixedPerNormalHour = normalHours > 0 && Number.isFinite(monthlyFixed) ? monthlyFixed / normalHours : null;
    return {
      currency: QUOTE_CURRENCY,
      monthlyFixed: Number.isFinite(monthlyFixed) ? monthlyFixed : null,
      normalHours: normalHours > 0 ? normalHours : null,
      machines,
      revenue,
      contribution,
      fixedCoverageRatio: complete && Number.isFinite(monthlyFixed) && monthlyFixed > 0 ? contribution / monthlyFixed : null,
      breakEvenTurnover: contributionRatio > 0 && Number.isFinite(monthlyFixed) ? monthlyFixed / contributionRatio : null,
      idleHours,
      idleLoss: idleHours != null && fixedPerNormalHour != null ? idleHours * fixedPerNormalHour : null,
      operatingProfit: complete && monthlyFixed >= 0 ? contribution - monthlyFixed : null,
      fixedPerNormalHour
    };
  }

  /**
   * Historical part formula still on main before V2 (electricity + labor +
   * volume-spread fixed cost, yield applied once to the sum, markup on cost).
   * Kept so the anomaly and the before/after sheet can be recomputed.
   * New quotes must not call this.
   */
  function legacyCalcPartCost(part, ctx) {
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
    const monthFixed = numOr(ctx.rent, 0) + numOr(ctx.depr, 0) + numOr(ctx.mgmt, 0) + numOr(ctx.insurance, 0);
    const monthVol = posOr(ctx.dayVol, 200000) * posOr(ctx.workDays, 22);
    let fixedPerPc = monthVol > 0 ? monthFixed / monthVol : 0;
    const orderQty = numOr(ctx.orderQty, 0);
    if (orderQty > 0 && pcsPerHour > 0 && monthFixed > 0) {
      const monthMachineHours = posOr(ctx.workDays, 22) * 8;
      const usageRatio = Math.min((orderQty / pcsPerHour) / monthMachineHours, 1);
      fixedPerPc = (monthFixed * usageRatio) / orderQty;
    }
    let amortPerPc = 0;
    if (ctx.mode === 'public') {
      const moldCost = numOr(ctx.moldCost, 0);
      const amortQty = numOr(ctx.amortQty, 0);
      amortPerPc = amortQty > 0 ? moldCost / amortQty : 0;
    }
    const matCost = (w / 1000) * matPr * (1 + runner);
    const elecPerPc = (power * elecRate) / pcsPerHour;
    const laborPerPc = (laborH * laborCoef / mpw) / pcsPerHour;
    const directCostRaw = matCost + elecPerPc + laborPerPc + fixedPerPc + surface + pack + amortPerPc;
    const directCost = yieldRate > 0 ? directCostRaw / yieldRate : directCostRaw;
    return {
      matCost, elecPerPc, laborPerPc, fixedPerPc, amortPerPc,
      surface, pack, directCost, directCostRaw, pcsPerHour,
      unitPrice: directCost * (1 + profit),
      minPrice: directCost * (1 + minProfit),
      yieldRate
    };
  }

  /**
   * Commit 508214d labeled the field 良品率 and stored 97, then computed
   * yield as 1 - 97/100 = 0.03 and divided the whole direct cost by that.
   * A 97% good-part rate was priced as a 3% good-part rate.
   */
  function legacyInvertedYieldUnit(rawDirect, yieldFieldPct, profitPct) {
    const yieldRate = 1 - num(yieldFieldPct) / 100;
    const direct = rawDirect / yieldRate;
    const profit = num(profitPct) / 100;
    return {yieldRate, direct, unitPrice: direct * (1 + profit)};
  }

  function legacyAnomalyExample() {
    const part = {weight:10, matPrice:12, runner:8, tonnage:120, cycle:30, cavity:1, surface:0, pack:1.5};
    const ctx = {
      profitPct:20, minProfitPct:8, yieldPct:97, laborCoef:0.7, orderQty:'',
      rent:0, depr:0, mgmt:0, insurance:0, workDays:22, dayVol:200000,
      elecRate:0.85, laborH:50, machinesPerWorker:1, mode:'private'
    };
    const legacy = legacyCalcPartCost(part, ctx);
    const inverted = legacyInvertedYieldUnit(legacy.directCostRaw, 97, 20);
    const targetRaw = 3.9265;
    const anomaly = legacyInvertedYieldUnit(targetRaw, 97, 20);
    return {
      part, ctx,
      correctLegacyUnit: legacy.unitPrice,
      rawAtDefaults: legacy.directCostRaw,
      invertedUnitAtDefaults: inverted.unitPrice,
      invertedYield: inverted.yieldRate,
      anomalyRaw: targetRaw,
      anomalyUnit: anomaly.unitPrice,
      cause: 'yieldRate = 1 - goodRate/100, with the field holding 97, so the divisor is 0.03'
    };
  }

  function legacyCalcInquiry(input) {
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
    const monthFixed = numOr(input.rent, 0) + numOr(input.depr, 0) + numOr(input.mgmt, 0) + numOr(input.insurance, 0);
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

  function calcInquiry(input) {
    input = input || {};
    const parts = Array.isArray(input.parts) ? input.parts : [];
    const shared = {
      cycleSec: input.cycle,
      cavities: input.cavity,
      yieldPct: input.yieldPct,
      runEfficiencyPct: input.runEfficiencyPct,
      runnerPct: input.runnerPct,
      regrindPct: input.regrindPct,
      pricePerKg: input.matPrice,
      priceExample: input.priceExample,
      referencePriceUsed: input.priceOrigin === 'reference',
      priceOrigin: input.priceOrigin,
      materialSupply: input.materialSupply,
      batchQty: input.qty,
      changeoverHours: input.changeoverHours,
      startupCost: input.startupCost,
      trialCost: input.trialCost,
      purgeCost: input.purgeCost,
      surface: input.surface,
      pack: input.pack,
      rate: input.rate,
      laborPerHour: input.laborPerHour,
      machinesPerWorker: input.machinesPerWorker
    };
    const ctx = {
      plant: input.plant,
      marginPct: input.marginPct != null ? input.marginPct : input.profitPct,
      strategy: input.strategy || 'standard',
      vatPct: input.vatPct,
      utilizationPct: input.utilizationPct,
      opportunityPerHour: input.opportunityPerHour,
      marketPrice: input.marketPrice,
      idleMarginPct: input.idleMarginPct,
      targetPrice: input.targetPrice,
      tiers: input.tiers
    };
    const partResults = parts.map(p => {
      const q = quotePart(Object.assign({}, shared, {
        weightG: p.weight,
        name: p.partNo || p.name,
        material: p.mat || input.material
      }), ctx);
      return Object.assign({partNo: p.partNo, weight: num(p.weight) || 0, ok: q.ok, missing: q.missing || []}, q, {
        matCost: q.materialPerPart || 0,
        directCost: q.fullCost || 0,
        unitPrice: q.price == null ? null : q.price,
        minPrice: q.floorPrice || 0
      });
    });
    const weighted = partResults.filter(p => p.weight > 0);
    const incomplete = partResults.filter(p => !(p.weight > 0) || !p.ok || p.price == null);
    const good = weighted.filter(p => p.ok && p.price != null);
    const ok = weighted.length > 0 && incomplete.length === 0;
    const totalUnitPrice = ok ? good.reduce((s, p) => s + p.price, 0) : null;
    const totalMinPrice = ok ? good.reduce((s, p) => s + (p.floorPrice || 0), 0) : null;
    return {
      ok,
      missing: incomplete.map(p => ({partNo: p.partNo, missing: p.missing})),
      partResults,
      totalUnitPrice,
      totalMinPrice,
      official: ok && good.every(p => p.official),
      currency: QUOTE_CURRENCY
    };
  }

  function buildInquiryHistory(result, meta) {
    meta = meta || {};
    if (!result || result.ok === false) return null;
    if (result.ok !== true && !(num(result.totalUnitPrice) > 0)) return null;
    const qty = numOr(meta.qty, 0);
    const unitPrice = numOr(result && result.totalUnitPrice, 0);
    const parts = ((result && result.partResults) || []).filter(p => p.weight > 0);
    return {
      qid: meta.qid,
      date: meta.date,
      mode: 'inquiry',
      official: false,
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
    const unit = cost.price != null ? cost.price : cost.unitPrice;
    const floor = cost.floorPrice != null ? cost.floorPrice : cost.minPrice;
    return {
      name: part.name,
      mat: part.mat,
      weight: numOr(part.weight, 0),
      tonnage: parseInt(part.tonnage, 10) || 0,
      qty: safeQty,
      unitPrice: unit,
      minPrice: floor,
      total: unit * safeQty,
      matPrice: numOr(part.matPrice, 0),
      priceOrigin: part.priceOrigin || (part.priceManual ? 'manual' : 'catalog'),
      priceSource: part.priceSource || '',
      priceAt: part.priceAt || '',
      priceCurrency: QUOTE_CURRENCY,
      referencePrice: part.referencePrice == null || part.referencePrice === '' ? null : numOr(part.referencePrice, null),
      belowFullCost: !!cost.belowFullCost,
      lossPerPart: cost.lossPerPart || 0,
      exampleBasis: !!cost.exampleBasis,
      official: !!cost.official,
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
        source: '東方財富行情 · ' + feed.label + '（期貨主力，非現貨牌號，非出廠價）',
        timestamp,
        official: false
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
        source: q.source || '自訂行情來源（參考，非出廠價）',
        timestamp: q.timestamp || null,
        official: false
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
      next.referenceOfficial = false;
      if (m.manual === false) {
        next.price = q.pricePerKg;
        next.example = false;
      }
      return next;
    });
  }

  function effectiveMaterialPrice(input) {
    input = input || {};
    if (input.priceManual) {
      const manualPrice = numOr(input.manualPrice, NaN);
      if (Number.isFinite(manualPrice)) return {price: manualPrice, origin: 'manual', official: true};
    }
    const referencePrice = numOr(input.referencePrice, NaN);
    if (input.catalogManual === false && Number.isFinite(referencePrice)) {
      return {price: referencePrice, origin: 'reference', official: false};
    }
    const catalogPrice = numOr(input.catalogPrice, NaN);
    if (Number.isFinite(catalogPrice)) {
      return {price: catalogPrice, origin: 'catalog', official: input.catalogExample ? false : true, example: !!input.catalogExample};
    }
    if (Number.isFinite(referencePrice)) return {price: referencePrice, origin: 'reference', official: false};
    const manualPrice = numOr(input.manualPrice, NaN);
    if (Number.isFinite(manualPrice)) return {price: manualPrice, origin: 'manual', official: true};
    return {price: 0, origin: 'none', official: false};
  }

  function nextReferenceFieldValue(state) {
    state = state || {};
    const displayed = state.displayed == null ? '' : String(state.displayed);
    if (state.priceManual || state.priceOrigin !== 'reference' || !Number.isFinite(Number(state.referencePrice))) {
      return {price: displayed, changed: false};
    }
    const price = String(state.referencePrice);
    return {price, changed: price !== displayed};
  }

  function shouldApplyFetchedReference(request, current) {
    if (!request || !current) return false;
    if (!current.material || current.material === '其他') return false;
    if (current.material !== request.material) return false;
    if (current.rev !== request.rev) return false;
    return true;
  }

  // Parallel presses make complementary components. Rejects are counted
  // once at final inspection, before dispatch packaging and overhead.
  function quoteKit(x = {}) {
    const bad = {ok:false, official:false};
    const valid = n => Number.isFinite(n) && n >= 0;
    const count = n => Number.isSafeInteger(n) && n > 0;
    if (!Array.isArray(x.molds) || !x.molds.length || !count(x.qty) ||
        ![x.weightG,x.pricePerKg,x.yieldPct,x.offer].every(n => valid(n) && n > 0) ||
        x.yieldPct > 100 || ![x.runnerPct,x.wage,x.hardwarePrice,x.hardwareQty,
          x.filmPrice,x.filmQty,x.assembly,x.filmLabor,x.checkPack,x.pack,x.admin,
          x.marginPct].every(valid) || x.marginPct >= 100 ||
        (x.hardwarePrice > 0 && !x.hardwareQty) ||
        (x.filmPrice > 0 && !x.filmQty) ||
        (x.filmQty > 0 && (!count(x.coverage) || !count(x.filmQty)))) return bad;

    let capacity = Infinity, machine = 0, labor = 0;
    const rates = [];
    for (const m of x.molds) {
      if (!m || !count(m.units) || !count(m.cavities) || !valid(m.workers) ||
          !valid(m.rate) || !m.rate || !valid(m.cycleSec) || !valid(m.runEfficiencyPct)) return bad;
      const output = goodOutput({...m, yieldPct:100});
      if (!output.ok) return bad;
      const sets = output.goodPartsPerHour / m.units;
      rates.push(sets);
      capacity = Math.min(capacity, sets);
      machine += m.rate / sets;
      labor += x.wage * m.workers / sets;
    }
    const resin = x.weightG * x.pricePerKg / 1000;
    const lines = {
      '淨料':resin, '水口及耗料':resin*x.runnerPct/100, '機費':machine,
      '看機人工':labor, '五金':x.hardwarePrice*x.hardwareQty,
      '保護膜':x.filmQty ? x.filmPrice*x.filmQty/x.coverage : 0,
      '裝配人工':x.assembly, '貼膜人工':x.filmLabor, '檢驗人工':x.checkPack
    };
    const direct = Object.values(lines).reduce((a,b)=>a+b,0);
    const yieldRatio = x.yieldPct / 100;
    lines['報廢分攤'] = direct / yieldRatio - direct;
    lines['包裝材料及人工'] = x.pack;
    lines['間接費'] = x.admin;
    const fullCost = direct / yieldRatio + x.pack + x.admin;
    const profit = x.offer - fullCost;
    const result = {capacity, goodCapacity:capacity*yieldRatio, fullCost, profit,
      orderProfit:profit*x.qty, margin:profit/x.offer*100,
      target:priceFromMargin(fullCost,x.marginPct).price,
      costLimit:x.offer*(1-x.marginPct/100)};
    if (![...rates,...Object.values(result)].every(Number.isFinite)) return bad;
    return {ok:true, official:false, lines, rates, ...result};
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
    EXAMPLE_RATES,
    QUOTE_CURRENCY,
    FEEDS,
    DEFAULT_REFERENCE_URL,
    CUSTOMER_FORBIDDEN,
    num, numOr, posOr,
    moldUnitPrice,
    nameplateKw,
    interpretGoodRate,
    plantNormalHours,
    machineCostRate,
    resolveHourly,
    goodOutput,
    materialBreakdown,
    quotePart,
    quoteAssembly,
    quoteKit,
    resolveQuotedQty,
    materialFromEditor,
    reverseTarget,
    customerDocument,
    customerDocumentLeaks,
    toExcelCsv,
    analyzePlant,
    legacyCalcPartCost,
    legacyCalcInquiry,
    legacyInvertedYieldUnit,
    legacyAnomalyExample,
    calcPartCost: legacyCalcPartCost,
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
