'use strict';
const byId = id => document.getElementById(id);
const molds = byId('molds');
const results = byId('results');

function fields(parent, defs) {
  for (const [name, title, value='', min=0, max='', step='any'] of defs) {
    const label = document.createElement('label');
    label.textContent = title;
    const input = document.createElement('input');
    Object.assign(input, {type:'number', name, value, min, max, step, required:true,
      inputMode:step === 1 ? 'numeric' : 'decimal'});
    label.append(input);
    parent.append(label);
  }
}
fields(byId('order'), [
  ['qty','訂單套數','',1,'',1], ['offer','客價／套','',0.000001],
  ['marginPct','目標毛利率 %',15,0,99.9999], ['yieldPct','終檢良品率 %','',0.0001,100],
  ['weightG','整套淨重 g','',0.000001], ['pricePerKg','料價／kg','',0.000001],
  ['runnerPct','額外耗料 %',0], ['wage','時薪／人','']
]);
fields(byId('materials'), [
  ['hardwarePrice','五金單價／對',0], ['hardwareQty','每套對數',0],
  ['filmPrice','膜價／卷',0], ['coverage','實貼件數／卷',0,0,'',1],
  ['filmQty','每套貼件數',0,0,'',1]
]);
fields(byId('finish'), [
  ['assembly','裝配人工',0], ['filmLabor','貼膜人工',0], ['checkPack','檢驗人工',0],
  ['pack','合格品包材及打包人工',0], ['admin','合格品間接費',0]
]);

function renumber() {
  [...molds.children].forEach((el,i) => {
    el.querySelector('b').textContent = '模具 ' + (i+1);
    el.querySelector('button').hidden = molds.children.length === 1;
  });
  update();
}
function addMold() {
  const el = document.createElement('div');
  el.className = 'mold';
  el.innerHTML = '<div class="row"><b></b><button>移除</button></div><div class="fields"></div>';
  fields(el.querySelector('.fields'), [
    ['cavities','每啤件數','',1,'',1], ['units','每套需件數',1,1,'',1],
    ['cycleSec','週期（秒）','',0.0001], ['runEfficiencyPct','運轉效率 %',100,0.0001,100],
    ['rate','機費／時','',0.000001], ['workers','看機人數','']
  ]);
  el.querySelector('button').onclick = () => { el.remove(); renumber(); };
  molds.append(el);
  renumber();
}
function read(el) {
  return Object.fromEntries([...el.querySelectorAll('input')].map(i=>[i.name,i.valueAsNumber]));
}
function row(label, value, style='') {
  return '<div class="row"><span>'+label+'</span><b class="'+style+'">'+value+'</b></div>';
}
function update() {
  const x = {...read(byId('order')), ...read(byId('materials')), ...read(byId('finish')),
    molds:[...molds.children].map(read)};
  const coverage = document.querySelector('[name=coverage]');
  document.querySelector('[name=hardwareQty]').min = x.hardwarePrice > 0 ? 0.000001 : 0;
  document.querySelector('[name=filmQty]').min = x.filmPrice > 0 ? 1 : 0;
  coverage.min = x.filmQty > 0 ? 1 : 0;
  results.innerHTML = '<h2>成套試算</h2>';
  const invalid = document.querySelector('#inputs input:invalid');
  if (invalid) {
    const mold = invalid.closest('.mold');
    results.append('請填妥 '+(mold ? mold.querySelector('b').textContent+' · ' : '')+invalid.parentNode.textContent);
    return;
  }
  const q = QuoteCore.quoteKit(x);
  if (!q.ok) { results.append('請檢查數值範圍'); return; }
  const money = n => '¥'+n.toFixed(4);
  const color = q.profit < 0 ? 'loss' : 'gain';
  results.innerHTML += '<strong>保本 '+money(q.fullCost)+'／套</strong>'+
    row('目標毛利 '+x.marginPct+'% 報價', money(q.target))+
    row('客價下目標成本上限',money(q.costLimit))+
    row('客價單套盈虧',money(q.profit),color)+row('毛利率',q.margin.toFixed(2)+'%',color)+
    row('整單盈虧','¥'+q.orderProfit.toFixed(2),color)+
    row('配套產能／時',q.capacity.toFixed(2))+
    row('預計良品／時',q.goodCapacity.toFixed(2))+
    '<p>按最慢模具估算，未計後加工產能限制。終檢報廢只分攤一次，合格後再計包裝與間接費。</p>'+
    '<details open><summary>單套成本明細</summary>'+
    Object.entries(q.lines).map(([k,v])=>row(k,money(v))).join('')+
    q.rates.map((rate,i)=>row('模具 '+(i+1)+' 折合套／時',rate.toFixed(2))).join('')+'</details>';
}
byId('inputs').oninput = update;
byId('add').onclick = addMold;
byId('calculate').onclick = () => {
  update();
  const invalid = document.querySelector('#inputs input:invalid');
  if (invalid) invalid.reportValidity();
  else results.focus();
};
addMold();
addMold();
