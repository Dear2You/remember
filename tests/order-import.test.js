'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const defaults = {bookId:'book-life',accountId:'acc-wx'};
const today = '2026-11-28';
const plain = value => JSON.parse(JSON.stringify(value));
function fixture() {
  const values = new Map();
  const localStorage = {getItem:key=>values.get(key) ?? null,setItem:(key,value)=>values.set(key,value)};
  const ctx = vm.createContext({window:{},localStorage,console});
  for (const file of ['utils','store','payroll','money','order-import']) {
    vm.runInContext(fs.readFileSync('app/js/'+file+'.js','utf8'),ctx);
  }
  const store = ctx.window.Store, importer = vm.runInContext('OrderImport',ctx);
  ctx.window.UI.toast=()=>{};
  store.init();
  const preview = text => importer.prepare(importer.parse(text,today).rows,defaults);
  return {store,importer,preview};
}

test('清单按天识别实付分值、明确收入和白条账户，截图行重组且不把单号计价',()=>{
  const {store,importer,preview}=fixture();
  const credit=store.addAccount({name:'京东白条',type:'liability',opening:0});
  const sample=['昨天 午饭 28元','2026-11-28 京东收纳盒 实付 ¥39.90','今天 家教收入 +250','',
    '2026/11/25','京东白条 桌面灯','原价 ¥85.00','实付 ¥62.10','订单号 168025367988','交易成功','',
    '总支出 ¥526','订单号 12345678'].join('\n');
  const rows=preview(sample);
  assert.deepEqual(plain(rows.map(r=>[r.date,r.amountMinor,r.type,r.selected])),[
    ['2026-11-27',2800,'out',true],['2026-11-28',3990,'out',true],
    ['2026-11-28',25000,'in',true],['2026-11-25',6210,'out',true]]);
  assert.equal(store.category(rows[0].categoryId).name,'午餐');
  assert.equal(rows[3].accountId,credit.id);
  assert.equal(rows[3].sourceKey,'order:168025367988');
  assert.equal(importer.commit(rows,defaults).added,4);
  assert.equal(store.accountBalance(credit.id),6210);
  assert.equal(store.moneySummary('2026-11').spent,13000);
});

test('跳过未支付、退回、资金往来和外币；按顺序逐条说明',()=>{
  const {importer,preview}=fixture();
  const sample=['昨天 商品A 待付款 ¥99','昨天 商品B 退款 ¥12','昨天 转账到银行卡 ¥168',
    '昨天 交通报销到账 25元','昨天 信用卡还款 500元','昨天 咖啡 SGD 5元','昨天 书 39元'].join('\n');
  const result=importer.parse(sample,today);
  assert.equal(result.skipped.length,6);
  assert.equal(result.rows.length,1);
  assert.equal(preview(sample)[0].note,'书');
});

test('小票多行商品金额只记一次实付价，只有实付金额的截图留给用户确认',()=>{
  const {preview}=fixture();
  const rows=preview('2026-11-20\n实付 ¥28.50\n2026-11-20\n水果店\n实付 ¥36.80');
  assert.deepEqual(plain(rows.map(r=>[r.note,r.amountMinor,r.selected])),[['订单',2850,false],['水果店',3680,true]]);
  const items=preview('2026年11月25日\n文具店\n笔 ¥10\n笔记本 ¥15\n快递 ¥5\n实付 ¥27.80\n订单号 99988001');
  assert.equal(items.length,1);
  assert.equal(items[0].amountMinor,2780);
  assert.equal(items[0].sourceKey,'order:99988001');
  assert.equal(items[0].selected,true);
  assert.equal(preview('昨天 购物 实付 ¥15.6.7')[0].amountMinor,null);
  assert.equal(preview('昨天 购物 实付 ¥1,2.33')[0].amountMinor,null);
  const tail=preview('小吃店\n实付 ¥15\n付款方式：支付宝余额\n交易时间：2026-11-28 12:23');
  assert.equal(tail.length,1);
  assert.equal(tail[0].accountId,'acc-zfb');
  assert.equal(tail[0].date,'2026-11-28');
  assert.equal(tail[0].note,'小吃店');
  assert.equal(preview('昨天 购物 实付 ¥20\n支付处理中')[0].selected,false);
  assert.equal(preview('昨天 购物 实付 ¥20\n付款方式：未建立的银行卡')[0].selected,false);
});

test('缺失日期须补齐，原价和矛盾金额须核对，坏日期和超精度不入选',()=>{
  const {importer,preview}=fixture();
  const [undated,discount,bad,precision]=preview('咖啡 16元\n昨天 小家电 原价 ¥99 优惠 ¥10\n2026-02-30 青菜 12元\n今天 水果 实付 ¥9.999');
  assert.equal(undated.date,'');
  assert.match(undated.error,/日期/);
  assert.equal(importer.prepare([{...undated,date:today,selected:true}],defaults)[0].selected,true);
  assert.equal(discount.selected,false);
  assert.match(discount.warning,/核对/);
  assert.equal(bad.selected,false);
  assert.match(bad.error,/日期/);
  assert.equal(precision.amountMinor,null);
  assert.match(precision.error,/金额/);
  assert.throws(()=>importer.commit([undated,precision],defaults),/日期/);
});

test('微信 CSV、支付宝带制表符的流水号、完整交易状态和币种进入统一核对',()=>{
  const {importer}=fixture();
  const wx='\uFEFF微信支付账单明细\r\n账单明细列表\r\n交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注\r\n'+
    '2026-11-27 12:31:08,商户消费,样例小店,"点心,面包",支出,¥12.30,零钱,支付成功,123456789012\t,776655,/\r\n'+
    '2026-11-28 09:00:00,退款,样例小店,咖啡,收入,¥12.30,零钱,已到账,98765432112,887766,/';
  const {rows,skipped}=importer.parse(wx,today);
  assert.equal(skipped.length,1);
  assert.equal(rows.length,1);
  assert.equal(rows[0].amountMinor,1230);
  assert.equal(rows[0].sourceKey,'order:123456789012');
  assert.equal(rows[0].accountId,'acc-wx');
  assert.equal(rows[0].note,'样例小店 · 点心,面包');
  assert.equal(importer.prepare(rows,defaults)[0].selected,true);
  const ali='交易时间,交易分类,交易对方,商品说明,收/支,金额,收/付款方式,交易状态,交易订单号\n'+
    '2026-11-28 20:00:00,餐饮,小吃店,晚餐,支出,8.25,支付宝余额,交易成功,88223344\n'+
    '2026-11-28 21:00:00,其他,某商户,购物,不计收支,55,,交易成功,77442233';
  const result=importer.parse(ali,today);
  assert.equal(result.skipped.length,1);
  assert.equal(result.rows[0].accountId,'acc-zfb');
  assert.equal(result.rows[0].sourceKey,'order:88223344');
  const other=importer.parse('日期\t实付金额\t类型\t币种\n2026-11-28\t10.00\t支出\tUSD',today);
  assert.equal(other.rows.length,0);
  assert.equal(other.skipped.length,1);
  const pending=importer.fromOrders([{date:today,type:'out',amount:'RMB 12.99',note:'茶',status:'支付处理中'}],today);
  assert.equal(pending.rows[0].amountMinor,1299);
  assert.equal(importer.prepare(pending.rows,defaults)[0].selected,false);
});

test('本应用 CSV 正常收支能回导，带引号和换行的备注、子分类、渠道及账本完整',()=>{
  const source=fixture(), restored=fixture();
  const cat=source.store.categories('out').find(c=>c.name==='午餐');
  source.store.addTransaction({...defaults,date:today,type:'out',amountMinor:3210,categoryId:cat.id,note:'-样例,"餐"\n午间',paymentChannel:'微信支付'});
  source.store.addTransaction({...defaults,date:today,type:'transfer',fromId:'acc-wx',toId:'acc-bank',amountMinor:1500,feeMinor:1});
  source.store.addTransaction({...defaults,date:today,type:'in',amountMinor:100,wageProject:'样例工作',wageMonth:'2026-11'});
  const result=restored.importer.parse(source.store.exportCSV(),today);
  assert.equal(result.skipped.length,3);
  assert.equal(result.rows.length,1);
  assert.equal(result.rows[0].categoryId,cat.id);
  assert.equal(result.rows[0].bookId,defaults.bookId);
  assert.equal(result.rows[0].note,'-样例,"餐"\n午间');
  assert.equal(result.rows[0].paymentChannel,'微信支付');
  assert.equal(restored.importer.commit(result.rows,defaults).added,1);
  assert.equal(restored.store.accountBalance('acc-wx'),-3210);
  assert.equal(restored.importer.commit(result.rows,defaults).duplicates,1);
  assert.equal(source.importer.prepare(result.rows,defaults)[0].duplicate,true);
});

test('原订单号可识别修订和重试，确有不同单号的两笔同额相同备注均可入账',()=>{
  const {importer,store}=fixture();
  const sample={type:'out',date:today,amount:'9.90',note:'牛奶'};
  const result=importer.fromOrders([{...sample,orderId:'X10001'},{...sample,orderId:'X10002'},{...sample,orderId:'X10001'}],today);
  assert.deepEqual(plain(importer.prepare(result.rows,defaults).map(r=>r.duplicate)),[false,false,true]);
  let changes=0; store.on('change',()=>changes++);
  assert.deepEqual(plain(importer.commit(result.rows,defaults)),{added:2,duplicates:1});
  assert.equal(changes,1);
  assert.equal(store.data.transactions.length,2);
  assert.equal(importer.commit(result.rows.map(r=>({...r,note:'修订名称',amountMinor:9900})),defaults).duplicates,3);
  assert.equal(changes,1);
  const restored=fixture();
  assert.equal(restored.store.importData(store.exportData()).ok,true);
  assert.equal(restored.importer.commit(result.rows,defaults).duplicates,3);
});

test('已归档账户、非法收款账户或写盘失败不会部分入账，之后可以重试',()=>{
  const {store,importer,preview}=fixture();
  const rows=preview('昨天 午餐 30元\n今天 饮料 3.50元');
  const bad={...rows[1],type:'in',accountId:'acc-credit'};
  assert.throws(()=>importer.commit([rows[0],bad],defaults),/资产账户/);
  assert.equal(store.data.transactions.length,0);
  store.account('acc-wx').archived=true;
  assert.match(importer.prepare(rows,defaults)[0].error,/账户/);
  store.account('acc-wx').archived=false;
  const originalSave=store.save;
  let changes=0; store.on('change',()=>changes++);
  store.save=()=>false;
  assert.throws(()=>importer.commit(rows,defaults),/未保存/);
  assert.equal(changes,0);
  assert.equal(store.data.transactions.length,0);
  store.save=originalSave;
  assert.equal(importer.commit(rows,defaults).added,2);
  assert.equal(changes,1);
});

test('批量确认计算跨账本月限额、专项与独立账本预算，金额隐藏不展示超额数字',()=>{
  const {store,importer,preview}=fixture();
  const month=today.slice(0,7);
  const other=store.addBook({name:'样例采购'}), root=store.categories('out').find(c=>c.name==='购物');
  store.saveMoneyPlan({month,limitMinor:2000,saveMinor:0,repeat:false,focusLimits:{shopping:1800}});
  store.setBudget(defaults.bookId,month,root.id,800);
  store.addTransaction({...defaults,type:'out',date:today,amountMinor:500,categoryId:root.id});
  const rows=preview('昨天 购物A 5元\n今天 购物B 15元');
  rows[1].bookId=other.id;
  const warnings=importer.budgetWarnings(rows);
  assert.equal(warnings.length,3);
  assert.match(warnings.join('\n'),/每月消费上限将超出 ¥5\b/);
  assert.match(warnings.join('\n'),/购物专项额度将超出 ¥7\b/);
  assert.match(warnings.join('\n'),/日常生活 · 购物预算将超出 ¥2\b/);
  store.settings.hideAmount=true;
  assert.doesNotMatch(importer.budgetWarnings(rows).join('\n'),/¥/);
});
