const {test} = require('node:test');
const assert = require('node:assert/strict');
const {quoteKit} = require('../quote-core');
const mold = {units:1, cavities:4, cycleSec:36, runEfficiencyPct:100, rate:40, workers:0.5};
const data = {
  molds:[mold, {...mold}], qty:500, offer:2, weightG:50, pricePerKg:10,
  runnerPct:10, yieldPct:80, wage:20, hardwarePrice:0.1, hardwareQty:2,
  filmPrice:12, coverage:400, filmQty:2, assembly:0.02, filmLabor:0.03,
  checkPack:0.01, pack:0.04, admin:0.1, marginPct:20
};
const close = (x,y) => assert.ok(Math.abs(x-y)<1e-9, x+' vs '+y);
test('parallel molds add costs but not output',()=>{
  const q=quoteKit(data);
  assert.equal(q.capacity,400);
  assert.equal(q.goodCapacity,320);
  close(q.lines['機費'],0.2);
  close(q.lines['看機人工'],0.05);
  close(q.lines['保護膜'],0.06);
  close(q.lines['五金'],0.2);
});
test('only the slowest adjusted component limits sets',()=>{
  const q=quoteKit({...data,molds:[mold,{...mold,units:2,runEfficiencyPct:60}]});
  assert.equal(q.capacity,120);
  close(q.lines['機費'],40/400+40/120);
});
test('final yield once, packaging and admin after inspection',()=>{
  const q=quoteKit(data);
  const cost=(0.55+0.25+0.2+0.06+0.06)/0.8+0.14;
  close(q.fullCost,cost);
  close(Object.values(q.lines).reduce((a,b)=>a+b),cost);
  close(q.target,cost/0.8);
  close(q.costLimit,1.6);
  close(q.margin,(2-cost)*50);
  close(q.orderProfit,(2-cost)*500);
  assert.equal(q.official,false);
});
test('no film and labor already in rate',()=>{
  const q=quoteKit({...data,offer:0.1,filmPrice:0,filmQty:0,coverage:0,filmLabor:0,molds:[{...mold,workers:0}]});
  assert.equal(q.lines['保護膜'],0);
  assert.equal(q.lines['看機人工'],0);
  assert.ok(q.orderProfit<0);
});
test('reject incomplete inputs and impossible percentages',()=>{
  for(const change of [{molds:[]},{molds:[{...mold,cycleSec:0}]},{yieldPct:0},{yieldPct:101},
    {offer:0},{coverage:0},{hardwareQty:0},{marginPct:100},{qty:1.2},{admin:-1},{wage:NaN}])
    assert.equal(quoteKit({...data,...change}).ok,false);
});
