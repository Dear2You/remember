'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function fixture() {
  const values = new Map(), storage = {getItem:k=>values.get(k) || null,setItem:(k,v)=>values.set(k,v)};
  const ctx = vm.createContext({window:{},console,localStorage:storage});
  for (const file of ['utils','store','payroll','money']) vm.runInContext(fs.readFileSync('app/js/'+file+'.js','utf8'),ctx);
  const store = ctx.window.Store;
  ctx.window.UI.toast=()=>{};
  store.init();
  return store;
}
const date='2025-04-02', id='acc-bank', credit='acc-credit';

test('对账从当天起生效，保留期初、每笔流水、预算与当月净存入',()=>{
  const s=fixture();
  s.settings.savingAccountId=id;
  s.updateAccount(id,{opening:10000});
  s.addTransaction({type:'out',accountId:id,date:'2025-04-01',amountMinor:1200});
  s.addTransaction({type:'in',accountId:id,date:'2025-04-03',amountMinor:1500});
  const stats=JSON.stringify(s.moneySummary('2025-04')), tx=JSON.stringify(s.data.transactions);
  const oldNet=s.netWorth();
  s.saveBalanceAdjustment(s.balanceReview(id,date),7900,'银行结单');
  assert.equal(s.accountBalance(id,null,'2025-04-01'),8800);
  assert.equal(s.accountBalance(id,null,date),7900);
  assert.equal(s.accountBalance(id),9400);
  assert.equal(s.netWorth(),oldNet-900);
  assert.equal(s.account(id).opening,10000);
  assert.equal(JSON.stringify(s.moneySummary('2025-04')),stats);
  assert.equal(JSON.stringify(s.data.transactions),tx);
});

test('修改、撤销、重新应用、删除和账户管理共用同一条记录并拦截过期操作',()=>{
  const s=fixture(), start=s.balanceReview(id,date);
  const key=s.saveBalanceAdjustment(start,-125,'退款待处理'), review=()=>s.balanceReview(id,date,key);
  assert.throws(()=>s.saveBalanceAdjustment(start,-125),/变化/);
  assert.equal(s.removeAccount(id),false);
  assert.throws(()=>s.updateAccount(id,{type:'liability'}),/账户不能/);
  const old=review();
  s.saveBalanceAdjustment(old,-125,'核对备注');
  assert.throws(()=>s.toggleBalanceAdjustment(old),/变化/);
  s.saveBalanceAdjustment(review(),320);
  assert.throws(()=>s.deleteBalanceAdjustment(review()),/先撤销/);
  s.toggleBalanceAdjustment(review());
  assert.equal(s.accountBalance(id),0);
  assert.equal(s.removeAccount(id),false);
  s.toggleBalanceAdjustment(review());
  assert.equal(s.accountBalance(id),320);
  s.toggleBalanceAdjustment(review());
  s.deleteBalanceAdjustment(review());
  assert.equal(s.data.balanceAdjustments.length,0);
  assert.equal(s.removeAccount(id),true);
});

test('同日多次对账按差额生效，修改时保留其他调整，保存失败回滚',()=>{
  const s=fixture();
  const first=s.saveBalanceAdjustment(s.balanceReview(id,date),1234);
  s.saveBalanceAdjustment(s.balanceReview(id,date),1300);
  s.saveBalanceAdjustment(s.balanceReview(id,date,first),1284);
  assert.equal(s.data.balanceAdjustments[0].beforeMinor,0);
  assert.equal(s.data.balanceAdjustments[0].deltaMinor,1284);
  assert.equal(s.data.balanceAdjustments[1].deltaMinor,66);
  const before=s.exportData(), beforeRows=JSON.parse(before).data.balanceAdjustments;
  s.save=()=>false;
  assert.throws(()=>s.toggleBalanceAdjustment(s.balanceReview(id,date,first)),/未保存/);
  assert.equal(JSON.stringify(s.data.balanceAdjustments),JSON.stringify(beforeRows));
  assert.equal(s.accountBalance(id),1350);
});

test('信用账户实际欠款及后续还款检查，资产负值、未来日期、溢出均有对应处理',()=>{
  const s=fixture();
  assert.throws(()=>s.balanceReview(id,'2999-01-01'),/日期/);
  assert.throws(()=>s.balanceReview(id,'2025-02-30'),/日期/);
  assert.throws(()=>s.saveBalanceAdjustment(s.balanceReview(credit,date),-1),/欠款/);
  assert.throws(()=>s.saveBalanceAdjustment(s.balanceReview(id,date),1.1),/有效/);
  const key=s.saveBalanceAdjustment(s.balanceReview(credit,date),5000);
  assert.throws(()=>s.addTransaction({type:'transfer',date:'2025-04-01',fromId:id,toId:credit,amountMinor:100}),/所选日期/);
  s.addTransaction({type:'transfer',date:'2025-04-03',fromId:id,toId:credit,amountMinor:4000});
  assert.equal(s.accountBalance(credit),1000);
  assert.throws(()=>s.toggleBalanceAdjustment(s.balanceReview(credit,date,key)),/2025-04-03/);
  assert.throws(()=>s.saveBalanceAdjustment(s.balanceReview(credit,date,key),3900),/2025-04-03/);
  assert.equal(s.totalLiabilities(),1000);
  assert.equal(s.creditSummary('2025-04').spent,0);
  s.addTransaction({type:'out',accountId:credit,date:'2025-04-04',amountMinor:7000});
  assert.equal(s.repaymentRoom(credit,date).available,1000);
  assert.throws(()=>s.addTransaction({type:'transfer',date,fromId:id,toId:credit,amountMinor:1100}),/所选日期/);
  s.addTransaction({type:'in',accountId:id,date:'2025-04-04',amountMinor:4010});
  assert.throws(()=>s.saveBalanceAdjustment(s.balanceReview(id,date),Number.MAX_SAFE_INTEGER),/范围/);
});

test('备份可恢复已生效及已撤销的调整，旧备份仍可恢复，损坏的记录不覆盖本机',()=>{
  const s=fixture(), key=s.saveBalanceAdjustment(s.balanceReview(id,date),1234,'银行');
  s.saveBalanceAdjustment(s.balanceReview(id,'2025-04-05'),2000);
  s.toggleBalanceAdjustment(s.balanceReview(id,date,key));
  const file=s.exportData(), copy=fixture();
  assert.match(copy.inspectBackup(file).summary,/2 次余额调整/);
  assert.equal(copy.importData(file).ok,true);
  assert.equal(copy.accountBalance(id),766);
  for (const patch of [{deltaMinor:0},{accountId:'missing'},{date:'2025-02-30'},{voided:1},{beforeMinor:1.5},{note:123}]) {
    const parsed=JSON.parse(file);
    Object.assign(parsed.data.balanceAdjustments[0],patch);
    assert.equal(copy.importData(JSON.stringify(parsed)).ok,false);
    assert.equal(copy.accountBalance(id),766);
  }
  const bad=JSON.parse(file);
  bad.data.balanceAdjustments.push(bad.data.balanceAdjustments[0]);
  assert.equal(copy.inspectBackup(JSON.stringify(bad)).ok,false);
  delete bad.data.balanceAdjustments;
  assert.equal(copy.importData(JSON.stringify(bad)).ok,true);
  assert.equal(copy.data.balanceAdjustments.length,0);
  assert.equal(copy.accountBalance(id),0);
});
