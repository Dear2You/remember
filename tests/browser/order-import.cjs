'use strict';

const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');

async function openLedger(t, setup) {
  const browser = await chromium.launch({channel:process.env.BROWSER_CHANNEL || undefined});
  t.after(()=>browser.close());
  const context=await browser.newContext({viewport:{width:320,height:700},reducedMotion:'reduce'});
  const page=await context.newPage();
  page.setDefaultTimeout(10000);
  const errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  t.after(()=>assert.deepEqual(errors,[]));
  const html=process.env.APP_HTML || path.join(__dirname,'../../app/index.html');
  await page.goto(pathToFileURL(path.resolve(html)).href);
  const fixture=setup ? await page.evaluate(setup) : undefined;
  await page.locator('#tabbar [data-route="bills"]').click();
  await page.getByRole('button',{name:'导入订单'}).click();
  return {page,sheet:page.locator('.order-import-panel'),fixture};
}

test('账单导入可选账户、改一笔、补日期、跳过重复，并在确认后统一入账', async t=>{
  const {page,sheet,fixture:book}=await openLedger(t,()=>Store.addBook({name:'样例订单账本'}).id);
  const text='日期,类型,金额,备注,状态,订单号\n'+[
    '2026-12-01,支出,29.50,办公文具,已完成,ORDER-101',
    '2026-12-01,收入,180,家教收入,已完成,ORDER-102',
    ',支出,12.90,奶茶,已支付,ORDER-103',
    '2026-12-02,支出,77,已取消的购物,已取消,ORDER-104',
    '2026-12-01,支出,29.50,办公文具,已完成,ORDER-101'
  ].join('\n');
  const file={name:'样例账单.csv',mimeType:'text/csv',buffer:Buffer.from(text,'utf8')};
  const tally=()=>page.evaluate(()=>Store.data.transactions);
  await sheet.locator('.oi-file').setInputFiles(file);
  await sheet.getByText('识别到 4 笔').waitFor();
  assert.equal(await sheet.locator('[data-index]:checked').count(),2);
  assert.equal(await sheet.locator('[data-index="3"]').isDisabled(),true);
  await sheet.getByText('已跳过 1 项').click();
  await sheet.locator('.oi-skipped dt').waitFor();
  assert.match(await sheet.locator('.oi-skipped').innerText(),/取消/);
  await sheet.locator('.oi-book').selectOption(book);
  await sheet.locator('.oi-account').selectOption('acc-wx');
  await sheet.locator('.oi-fill-date').fill('2026-11-29');
  await sheet.locator('.oi-fill').click();
  assert.equal(await sheet.locator('[data-index]:checked').count(),3);
  await sheet.getByRole('button',{name:'修改第 1 笔'}).click();
  await sheet.getByLabel('金额（元）').fill('0');
  await sheet.getByRole('button',{name:'应用修改'}).click();
  assert.match(await sheet.getByRole('status').innerText(),/大于零/);
  await sheet.getByLabel('金额（元）').fill('27.85');
  await sheet.getByLabel('入账账户').selectOption('acc-bank');
  await sheet.getByLabel('摘要').fill('文具和纸张');
  await sheet.getByRole('button',{name:'应用修改'}).click();
  await sheet.getByRole('button',{name:/查看原文/}).click();
  assert.equal(await sheet.getByLabel('订单原文').inputValue(),text);
  await sheet.getByRole('button',{name:'核对订单'}).click();
  assert.match(await sheet.locator('[data-edit="0"]').innerText(),/27.85/);
  await sheet.getByRole('button',{name:'记入 3 笔'}).click();
  await page.getByRole('button',{name:'继续核对'}).click();
  assert.deepEqual(await tally(),[]);
  await sheet.getByRole('button',{name:'记入 3 笔'}).click();
  await page.getByRole('button',{name:'确认记账'}).click();
  await sheet.waitFor({state:'detached'});
  const records=await tally();
  assert.equal(records.length,3);
  assert.ok(records.every(r=>r.bookId===book));
  const first=records.find(r=>r.note==='文具和纸张'), second=records.find(r=>r.type==='in'), third=records.find(r=>r.note==='奶茶');
  assert.equal(first.amountMinor,2785); assert.equal(first.accountId,'acc-bank');
  assert.equal(second.amountMinor,18000); assert.equal(second.accountId,'acc-wx');
  assert.equal(third.date,'2026-11-29');
  await page.getByRole('button',{name:'导入订单'}).click();
  await sheet.locator('.oi-file').setInputFiles(file);
  await sheet.getByText('识别到 4 笔').waitFor();
  assert.equal(await sheet.locator('.oi-commit').isDisabled(),true);
  assert.equal(await sheet.locator('.oi-duplicate').count(),4);
  await sheet.getByRole('button',{name:'关闭'}).click();
  await page.getByRole('button',{name:'退出导入'}).click();
  await sheet.waitFor({state:'detached'});
  assert.deepEqual(await tally(),records);
});

test('长订单分段展示，隐藏金额、改原文及中途退出均保留核对边界',async t=>{
  const {page,sheet}=await openLedger(t);
  await page.evaluate(()=>Store.mutate(d=>{d.settings.hideAmount=true;}));
  const orders=Array.from({length:36},(_,i)=>'2026-12-01 样例用品'+(i+1)+' 31.27元').join('\n');
  await sheet.getByLabel('订单原文').fill(orders);
  await sheet.getByRole('button',{name:'核对订单'}).click();
  await sheet.getByText('识别到 36 笔').waitFor();
  assert.equal(await sheet.locator('.oi-row').count(),30);
  assert.doesNotMatch(await sheet.innerText(),/31\.27|1,125\.72/);
  assert.match(await sheet.locator('.oi-totals').innerText(),/••••/);
  await sheet.getByRole('button',{name:'再看 6 笔'}).click();
  await sheet.getByRole('button',{name:'修改第 36 笔'}).click();
  assert.equal(await sheet.getByLabel('金额（元）').getAttribute('type'),'password');
  await sheet.getByLabel('摘要').fill('修改后');
  await sheet.getByRole('button',{name:'应用修改'}).click();
  await sheet.locator('.oi-origin').click();
  assert.equal(await sheet.getByLabel('订单原文').isVisible(),false);
  await sheet.getByRole('button',{name:'显示并编辑原文'}).click();
  await sheet.getByLabel('订单原文').fill('昨天 买菜 31.27元');
  await sheet.getByRole('button',{name:'核对订单'}).click();
  await page.getByRole('button',{name:'继续改原文'}).click();
  await sheet.getByRole('button',{name:'核对订单'}).click();
  await page.getByRole('button',{name:'重新核对'}).click();
  await sheet.getByText('识别到 1 笔').waitFor();
  await sheet.getByRole('button',{name:'关闭'}).click();
  await page.getByRole('button',{name:'继续核对'}).click();
  assert.equal(await sheet.isVisible(),true);
  await sheet.getByRole('button',{name:'关闭'}).click();
  await page.getByRole('button',{name:'退出导入'}).click();
  await sheet.waitFor({state:'detached'});
  assert.equal(await page.evaluate(()=>Store.data.transactions.length),0);
});

test('多图原文相互独立，部分图片失败可手动修正后继续',async t=>{
  const {page,sheet}=await openLedger(t);
  // Exercise partial file-picker results deterministically; the actual local OCR is tested separately.
  await page.evaluate(()=>{OrderImage.read=async file=>{
    if(file.name==='模糊图.png')throw new Error('图片文字过于模糊');
    return file.name==='午餐.png'?'午饭 18元':'晚饭 27元';
  };});
  const images=['午餐.png','模糊图.png','晚餐.png'].map(name=>({name,mimeType:'image/png',buffer:Buffer.from('fixture')}));
  await sheet.locator('.oi-image').setInputFiles(images);
  await sheet.getByText('模糊图.png · 图片文字过于模糊').waitFor();
  await sheet.getByLabel('选择原文').selectOption({label:'午餐.png'});
  await sheet.getByLabel('订单原文').fill('昨天 午饭 18元');
  await sheet.getByRole('button',{name:'核对订单'}).click();
  await sheet.getByText('识别到 2 笔').waitFor();
  assert.equal(await sheet.locator('[data-index]:checked').count(),1);
  assert.equal(await sheet.locator('[data-index="1"]').isDisabled(),true);
  assert.match(await sheet.locator('[data-edit="1"]').innerText(),/日期/);
  await sheet.locator('.oi-fill').click();
  assert.equal(await sheet.locator('[data-index]:checked').count(),2);
  await sheet.locator('.oi-origin').click();
  await sheet.locator('.oi-remove').click();
  await page.getByRole('alertdialog').getByRole('button',{name:'移除'}).click();
  assert.match(await sheet.getByLabel('订单原文').inputValue(),/晚饭/);
  assert.equal(await page.evaluate(()=>Store.data.transactions.length),0);
});

test('真实 PNG 截图在离线浏览器里识别并记入订单',async t=>{
  const {page,sheet}=await openLedger(t);
  const source=await page.context().newPage();
  await source.setViewportSize({width:560,height:220});
  await source.setContent('<meta charset="utf-8"><style>body{margin:20px 30px;color:#171717;background:white;font:30px/1.9 "Microsoft YaHei",sans-serif;}</style>'+
    '<div>2026-12-01</div><div>午餐 实付金额 28.50</div><div>奶茶 实付金额 12.00</div>');
  const png=await source.screenshot();
  await source.close();
  const network=[];
  page.on('request',req=>{if(/^https?:/.test(req.url())) network.push(req.url());});
  await page.context().setOffline(true);
  await sheet.locator('.oi-image').setInputFiles({name:'订单截图.png',mimeType:'image/png',buffer:png});
  await sheet.getByText('识别到 2 笔').waitFor({timeout:60000});
  assert.equal(await sheet.locator('[data-index]:checked').count(),2);
  await sheet.getByRole('button',{name:'记入 2 笔'}).click();
  await page.getByRole('button',{name:'确认记账'}).click();
  await sheet.waitFor({state:'detached'});
  const records=await page.evaluate(()=>Store.data.transactions.map(r=>[r.date,r.amountMinor]));
  assert.deepEqual(records,[['2026-12-01',2850],['2026-12-01',1200]]);
  assert.deepEqual(network,[]);
});

test('记一笔能转到导入，确认前保留单笔草稿，完成后流水原位刷新',async t=>{
  const {page,sheet}=await openLedger(t);
  await sheet.getByRole('button',{name:'关闭'}).click();
  await sheet.waitFor({state:'detached'});
  await page.locator('#tabbar .tab-plus').click();
  const entry=page.locator('.ledger-entry-panel');
  await entry.locator('.j-note').fill('尚未提交');
  await entry.getByRole('button',{name:'导入订单'}).click();
  await page.getByRole('button',{name:'继续填写'}).click();
  assert.equal(await entry.locator('.j-note').inputValue(),'尚未提交');
  await entry.getByRole('button',{name:'导入订单'}).click();
  await page.getByRole('button',{name:'转到导入'}).click();
  await sheet.getByLabel('订单原文').fill('今天 钢笔 12.34元');
  await sheet.locator('.oi-preview').click();
  await sheet.getByRole('button',{name:'记入 1 笔'}).click();
  await page.getByRole('button',{name:'确认记账'}).click();
  await sheet.waitFor({state:'detached'});
  await page.locator('.j-results .j-item').filter({hasText:'钢笔'}).waitFor();
  assert.equal(await page.evaluate(()=>Store.data.transactions.length),1);
});
