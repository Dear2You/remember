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

test('截图按商户拆分右侧与独占一行的带符号金额，时间在下方，月汇总不入账',()=>{
  const {importer}=fixture();
  const input=['全部账单','2026年11月','支出 ¥880.00 收入 ¥340.00','菜市场 −18.60','11-27 12:36',
    '家教课时费','+120.00','11月26日 19:20','地铁-4.00','2026-11-25 09:17'].join('\n');
  const rows=importer.parseImage(input,today).rows;
  assert.deepEqual(plain(rows.map(r=>[r.note,r.date,r.type,r.amountMinor,r.selected])),[
    ['菜市场','2026-11-27','out',1860,true],['家教课时费','2026-11-26','in',12000,true],['地铁','2026-11-25','out',400,true]]);
  const [partial]=importer.parseImage('便利店 −12.50\n11/27 20:05',today).rows;
  assert.equal(partial.date,'2026-11-27');
  assert.match(partial.warning,/缺少年份/);
  assert.equal(partial.selected,false);
});

test('截图优先实付款，详情日期与订单号可分行，商品总额、运费及优惠独立处理',()=>{
  const {importer}=fixture();
  const image=['支付成功','桥头书店','商品原价 59.00','运费 5.00','店铺优惠 -10.00','实付款','54.00',
    '交易时间','2026-11-25 19:36','订单号','4200000000000000001234','付款方式：零钱'].join('\n');
  const [row]=importer.parseImage(image,today).rows;
  assert.deepEqual([row.note,row.date,row.amountMinor,row.accountId,row.sourceKey,row.selected],
    ['桥头书店','2026-11-25',5400,'acc-wx','order:4200000000000000001234',true]);
  const [total]=importer.parseImage('2026-11-25\n样例水果店\n商品总额 ¥128.00\n运费 ¥8.00\n红包抵扣 -¥30.00\n合计 ¥106.00',today).rows;
  assert.equal(total.amountMinor,10600);
  assert.equal(total.selected,false);
  const paid=importer.parseImage('2026-11-25\n新鲜果园\n原价 ¥65.00 优惠 -¥3.50 实付 ¥61.50\n书店 实付 ¥36.00',today).rows;
  assert.deepEqual(plain(paid.map(r=>[r.note,r.amountMinor,r.selected])),[['新鲜果园',6150,true],['书店',3600,true]]);
  const [bottom]=importer.parseImage('支付成功\n-28.00\n商户名称：文具店\n交易时间：2026-11-26 13:40',today).rows;
  assert.deepEqual([bottom.note,bottom.amountMinor,bottom.date],['文具店',2800,'2026-11-26']);
  const tabs=importer.parseImage('我的订单\n全部 待付款 待发货 待收货 退款/售后\n2026-11-25\n余额 ¥245.00\n晚餐 实付 16.80',today);
  assert.deepEqual(plain(tabs.rows.map(r=>[r.note,r.amountMinor,r.selected])),[['晚餐',1680,true]]);
});

test('截图中的退款、取消、转账、月统计及订单编号不会成为一笔消费',()=>{
  const {importer}=fixture();
  const result=importer.parseImage(['2026-11-25','早餐铺-8.50','生鲜店 +32.00','12:38','商品退款 +25.00',
    '17:50','待付款茶杯 ¥15.00','校外超市 −66.00','交易已取消','转账 −60.00'].join('\n'),today);
  assert.deepEqual(plain(result.rows.map(r=>[r.note,r.amountMinor,r.type])),[['早餐铺',850,'out'],['生鲜店',3200,'in']]);
  assert.equal(result.skipped.length,4);
  const noPay=importer.parseImage('2026年11月28日\n订单编号\n1234567890123456\n尾号 1899\n原价 ¥45.00\n优惠券 -5.00\n共 3 件\n待付款',today);
  assert.equal(noPay.rows.length,0);
  assert.equal(noPay.skipped.length,1);
  assert.equal(importer.parseImage('2026年11月 支出¥22.30 收入¥0.00\n订单号 1922344888\n型号 C-1234\n数量 1',today).rows.filter(r=>r.amountMinor).length,0);
});

test('截图缺少可信实付时保留待核对，疑似数字粘连、错位或 OCR 标记均不会自动勾选',()=>{
  const {importer}=fixture();
  for(const text of ['原价 ¥36.00\n优惠 ¥3.00','实付 1 8.60','实付 ¥12.OO','实付 ¥3,0.22','实付 ¥33.00\n实付 ¥36.00']) {
    const [row]=importer.parseImage('2026-11-28\n点心铺\n'+text,today).rows;
    assert.equal(row.amountMinor,null,text);
    assert.equal(row.selected,false,text);
  }
  const [row]=importer.parseImage('2026-11-28\n便当 实付 ¥23.50 【识别待核对】',today).rows;
  assert.deepEqual([row.note,row.amountMinor,row.selected],['便当',2350,false]);
  assert.match(row.warning,/图片文字/);
  const [bare]=importer.parseImage('2026-11-28\n茶室 18.50',today).rows;
  assert.equal(bare.amountMinor,1850);
  assert.equal(bare.selected,false);
});

test('银行流水截图只取带方向的发生额，逐行余额、余额变体和页末月统计都不生成消费',()=>{
  const {importer}=fixture();
  const lines=['收支明细','银行卡选择','2025-06-12','玩具图书馆 -闻24.60',
    '借记卡(0001) 09:10 余额:兰8,076.45','电影优惠补贴 +半6.25',
    '借记卡(0001) 10:12 余额:¥8,082.70','转账 -¥80.00','借记卡(0001) 11:30 余额 ¥8,002.70',
    'City Market -41.20','储蓄卡(0001) 12:30 余额 ¥7,961.50','5月','¥168.99','¥268.99','¥100.00','结余 收入 支出'];
  const result=importer.parseImage(lines.join('\n'),today);
  assert.deepEqual(plain(result.rows.map(r=>[r.note,r.amountMinor,r.type,r.date,r.selected])),[
    ['玩具图书馆',2460,'out','2025-06-12',false],['电影优惠补贴',625,'in','2025-06-12',false],
    ['City Market',4120,'out','2025-06-12',false]]);
  assert.equal(result.skipped.length,1);
  assert.match(result.skipped[0].reason,/资金往来/);
});

test('截图分组的今日和昨日按截屏日期换算，商户名称内的昨日保留',()=>{
  const {importer}=fixture();
  const {rows}=importer.parseImage('今日\n昨日书店 -¥24.00\n昨日\n花店 -¥13.00','2025-03-01');
  assert.deepEqual(plain(rows.map(r=>[r.note,r.date])),[['昨日书店','2025-03-01'],['花店','2025-02-28']]);
});

test('银行流水截图的独立结余和上月统计不是交易，跨月汇总后的明细继续识别',()=>{
  const {importer}=fixture();
  const entry=['2026-11-25','音乐书店 -¥24.00','借记卡(0001) 09:10 余额 ¥200.00'];
  const totals=['上月结余','-¥350.25','上月支出 +¥120.60'];
  const result=parts=>plain(importer.parseImage(parts.join('\n'),today).rows.map(r=>[r.date,r.note,r.amountMinor]));
  assert.deepEqual(result([...entry,...totals]),[['2026-11-25','音乐书店',2400]]);
  const previous=['2026-10-24','社区果园','-¥31.00','借记卡(0001) 17:20 余额 ¥145.00'];
  assert.deepEqual(result([...entry,'-¥188.00','结余 收入 支出','+¥460.00',...previous]),[
    ['2026-11-25','音乐书店',2400],['2026-10-24','社区果园',3100]]);
  assert.deepEqual(result([...entry,...totals,...previous.slice(1)]),[
    ['2026-11-25','音乐书店',2400],['','社区果园',3100]]);
});

test('银行截图同一行有多个带符号金额，保留待核对草稿且发生额留空',()=>{
  const {importer}=fixture();
  for (const ambiguous of ['店铺 -¥18.00 +¥18.00','店铺 -12.00 -¥19.00']) {
    const text=['2026-11-25',ambiguous,'借记卡(0001) 09:10 余额 ¥200.00','花店 -¥14.25',
      '借记卡(0001) 09:05 余额 ¥218.00'].join('\n');
    const [first,second]=importer.parseImage(text,today).rows;
    assert.deepEqual([first.note,first.amountMinor,first.selected],['店铺',null,false]);
    assert.match(first.warning,/多个发生额/);
    assert.deepEqual([second.note,second.amountMinor,second.selected],['花店',1425,true]);
  }
});

test('银行已扣款的微信转账进入支出，独立的转入、本人互转、退款等仍单独处理',()=>{
  const {importer,store}=fixture();
  const titles=['加微信转账 −¥23.40','↔️微信转账 -¥10.80','微信转账 +¥31.40','本人账户转账 −¥34.20',
    '微信转账充值 −¥12.00','微信转账已退还 −¥8.10','待付款微信转账 −¥9.10','微信转账报销 −¥45.00',
    '联名微信转账体验店 −¥27.30','微信转账 USD −¥15.00','舞蹈课补贴 +¥4.50'];
  const text=[today,...titles.flatMap((name,i)=>[name,'储蓄卡(0001) 9:'+String(10+i)+' 余额 ¥350.20'])].join('\n');
  const {rows,skipped}=importer.parseImage(text,today);
  const bank={...defaults,accountId:'acc-bank'};
  assert.equal(skipped.length,8);
  const prepared=importer.prepare(rows,bank);
  assert.deepEqual(plain(prepared.map(r=>[r.note,r.type,r.amountMinor,r.paymentChannel,r.wechatTransferExpense===true,r.statementTime || '',r.selected])),[
    ['微信转账','out',2340,'微信',true,'09:10',true],['微信转账','out',1080,'微信',true,'09:11',true],['舞蹈课补贴','in',450,'',false,'',true]]);
  assert.equal(importer.commit(prepared,bank).added,3);
  assert.equal(store.accountBalance('acc-bank'),-2970);
  assert.equal(store.moneySummary(today.slice(0,7)).spent,3420);
  assert.equal(store.data.transactions.filter(t=>t.paymentChannel==='微信' && t.accountId==='acc-bank').length,2);
  assert.equal(importer.commit(rows,bank).duplicates,3);
  assert.equal(importer.parseImage([today,'加微信转账 -¥10.80'].join('\n'),today).rows.length,0);
  for (const status of ['待对方收款','对方已退还','转账退还']) {
    assert.equal(importer.parseImage([today,'微信转账 −¥11.30',status,'储蓄卡(0001) 09:10 余额 ¥73.50'].join('\n'),today).rows.length,0);
    assert.equal(importer.parse('今天 微信转账 -¥11.30\n'+status,today).rows.length,0);
  }
});

test('微信付款只有银行同日同额、不同可证实时刻才分两笔，共享下方时间或时刻可疑时保守去重',()=>{
  const {importer,store}=fixture();
  function payment(time) {
    return importer.parseImage([today,'微信转账 -¥24.80','借记卡(0001) '+time+' 余额 ¥80.00'].join('\n'),today).rows[0];
  }
  const a=payment('8:15:23'),b=payment('15:02');
  const [withId]=importer.parseImage([today,'微信转账 -¥24.80','订单号 AB123456','借记卡(0001) 08:29 余额 ¥80.00'].join('\n'),today).rows;
  assert.equal(withId.sourceKey,'order:AB123456');
  const untimed=payment('');
  assert.equal(untimed.statementTime,undefined);
  assert.equal(payment('8:15 9:10').statementTime,undefined);
  assert.equal(payment('24:12').statementTime,undefined);
  assert.equal(payment('10:85').statementTime,undefined);
  const pasted=importer.parse('今天 微信转账 支出 24.80',today).rows[0];
  const rows=[a,b,payment('08:15:59'),untimed,pasted,withId];
  assert.deepEqual(plain(importer.prepare(rows,defaults).map(r=>r.duplicate)),[false,false,true,true,true,true]);
  assert.equal(importer.commit(rows,defaults).added,2);
  const restored=fixture();
  assert.equal(restored.store.importData(store.exportData()).ok,true);
  assert.equal(restored.importer.commit(rows,defaults).duplicates,6);
  const old=fixture();
  old.store.addTransaction({...defaults,date:today,type:'out',amountMinor:2480,categoryId:a.categoryId,note:'微信转账'});
  assert.deepEqual(plain(old.importer.prepare([b,a],defaults).map(r=>r.duplicate)),[true,true]);
});

test('旧版同账户同日转出同额只提示核对这笔微信消费，允许确认确有两笔后勾选',()=>{
  const {importer,store}=fixture();
  store.addTransaction({...defaults,type:'transfer',date:today,fromId:'acc-bank',toId:'acc-wx',amountMinor:1260});
  const bank={...defaults,accountId:'acc-bank'};
  const {rows}=importer.parse('今天 微信转账 支出 12.60\n今天 点心 12.60元\n昨天 微信转账 支出 12.60\n今天 微信转账 支出 36.60',today);
  assert.equal(importer.prepare(rows,defaults)[0].selected,true);
  const prepared=importer.prepare(rows,bank);
  assert.deepEqual(plain(prepared.map(r=>r.selected)),[false,true,true,true]);
  assert.match(prepared[0].warning,/已有同额转出/);
  assert.equal(prepared[0].duplicate,false);
  assert.equal(importer.commit([prepared[0]],bank).added,1);
  assert.equal(store.data.transactions.filter(t=>t.type==='transfer').length,1);
});

test('微信导出的已转账状态、银行 CSV 及粘贴的明确付款可入账，正号、内部转账和未完成记录跳过',()=>{
  const {importer,store}=fixture();
  const csv=['微信支付账单明细','交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,备注',
    [today,'转账','样例同学','转账备注:午餐','支出','¥21.30','零钱','已转账','EXAMPLE01','/'].join(','),
    [today,'转账','样例同学','转账说明:甜点','支出','¥13.30','零钱','对方已收款','EXAMPLE02','/'].join(','),
    ...['待对方收款','已退还','对方已退还','退款成功'].map(status=>[today,'转账','样例同学','零食','支出','¥14.30','零钱',status,'','/'].join(',')),
    [today,'转账','样例同学','转账备注:提现','支出','¥14.30','零钱','已转账','','/'].join(',')].join('\n');
  const parsed=importer.parse(csv,today);
  assert.equal(parsed.skipped.length,5);
  assert.deepEqual(plain(importer.prepare(parsed.rows,defaults).map(r=>[r.sourceKey,r.type,r.selected,r.wechatTransferExpense,r.paymentChannel])),
    [['order:EXAMPLE01','out',true,true,'微信'],['order:EXAMPLE02','out',true,true,'微信']]);
  const bank=['日期,交易类型,交易对方,收/支,金额,币种,备注',
    [today,'消费','微信转账','支出','-￥17.80','人民币',''].join(','),
    [today,'消费','微信转账','支出','¥+52.00','人民币',''].join(','),
    [today,'消费','微信转账','收入','¥56.00','人民币',''].join(','),
    [today,'消费','微信转账','支出','¥19.80','VND',''].join(','),
    [today,'转账','样例','支出','¥21.10','人民币','微信转账'].join(',')].join('\n');
  const bankResult=importer.parse(bank,today);
  assert.equal(bankResult.skipped.length,4);
  assert.deepEqual(plain(bankResult.rows.map(r=>[r.amountMinor,r.wechatTransferExpense])),[[1780,true]]);
  store.addTransaction({...defaults,date:today,type:'transfer',fromId:'acc-bank',toId:'acc-wx',amountMinor:2300,note:'微信转账',feeMinor:5});
  assert.equal(importer.parse(store.exportCSV(),today).rows.length,0);
  const pasted=importer.parse(['昨天 微信转账 −¥16.60','今天 微信转账 实付 28.20元','今天 微信转账 14.30元',
    '今天 微信转账 +¥18.80','今天 微信转账给本人 -¥38.00','今天 微信转账 -¥20.30 待对方收款'].join('\n'),today);
  assert.equal(pasted.skipped.length,4);
  assert.deepEqual(plain(importer.prepare(pasted.rows,defaults).map(r=>[r.amountMinor,r.paymentChannel,r.selected])),[[1660,'微信',true],[2820,'微信',true]]);
});
