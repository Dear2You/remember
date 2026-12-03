'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

test('微信转账可按消费扣银行卡，或在本批按本人互转跳过',async t=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:320,height:700},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.goto(pathToFileURL(path.resolve(process.env.APP_HTML || path.join(__dirname,'../../app/index.html'))).href);
  await page.context().setOffline(true);
  // Supply artificial OCR text so each pass uses precisely the same source identity.
  await page.evaluate(()=>{
    OrderImage.read=async()=>['2025-07-07','微信转账 -¥42.80','借记卡(0001) 10:06 余额 ¥129.50',
      '小店 -¥15.50','借记卡(0001) 09:00 余额 ¥172.30','活动奖励 +¥3.25','借记卡(0001) 08:00 余额 ¥187.80'].join('\n');
    Store.saveMoneyPlan({month:'2025-07',limitMinor:2000,saveMinor:0,repeat:false,focusLimits:{}});
  });
  await page.locator('.tab[data-route="bills"]').click();
  const sheet=page.locator('.order-import-panel');
  async function review() {
    await page.getByRole('button',{name:'导入订单'}).click();
    await sheet.locator('.oi-image').setInputFiles({name:'样例流水.png',mimeType:'image/png',buffer:Buffer.from('sample')});
    await sheet.getByText('识别到 3 笔').waitFor();
    await sheet.locator('.oi-account').selectOption('acc-bank');
  }
  await review();
  const purpose=sheet.getByRole('combobox',{name:'第 1 笔微信转账用途'});
  const check=sheet.locator('[data-index="0"]');
  assert.equal(await purpose.inputValue(),'expense');
  assert.ok(await check.isChecked());
  assert.match(await sheet.locator('.oi-row').first().innerText(),/2025-07-07 10:06/);
  assert.match(await sheet.locator('.oi-totals').innerText(),/58\.3/);
  assert.equal(await sheet.locator('.oi-list').evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  if(process.env.WECHAT_PREVIEW_DIR)await page.screenshot({path:path.join(process.env.WECHAT_PREVIEW_DIR,'wechat-expense.png')});

  await purpose.selectOption('own');
  assert.ok(await check.isDisabled());
  assert.equal(await check.isChecked(),false);
  await sheet.getByRole('button',{name:'清空选择'}).click();
  await sheet.getByRole('button',{name:'选择可直接入账项'}).click();
  await sheet.locator('.oi-account').selectOption('acc-wx');
  await sheet.locator('.oi-account').selectOption('acc-bank');
  await sheet.locator('.oi-origin').click();
  await sheet.locator('.oi-preview').click();
  assert.equal(await purpose.inputValue(),'own');
  assert.equal(await check.isChecked(),false);
  assert.match(await sheet.locator('.oi-own-help').innerText(),/转账\/还款/);
  if(process.env.WECHAT_PREVIEW_DIR)await page.screenshot({path:path.join(process.env.WECHAT_PREVIEW_DIR,'wechat-own.png')});
  await purpose.selectOption('expense');
  assert.ok(await check.isChecked());
  await sheet.getByRole('button',{name:'记入 3 笔'}).click();
  const dialog=page.getByRole('alertdialog');
  assert.match(await dialog.innerText(),/每月消费上限将超出 ¥38\.3/);
  await dialog.getByRole('button',{name:'继续核对'}).click();
  await purpose.selectOption('own');
  assert.match(await sheet.locator('.oi-totals').innerText(),/15\.5/);
  await sheet.getByRole('button',{name:'记入 2 笔'}).click();
  assert.doesNotMatch(await dialog.innerText(),/将超出/);
  await dialog.getByRole('button',{name:'确认记账'}).click();
  await sheet.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>[Store.data.transactions.length,Store.accountBalance('acc-bank'),Store.accountBalance('acc-wx')]),[2,-1225,0]);

  await review();
  assert.equal(await sheet.locator('.oi-duplicate').count(),2);
  assert.ok(await check.isChecked());
  await sheet.getByRole('button',{name:'记入 1 笔'}).click();
  assert.match(await dialog.innerText(),/每月消费上限将超出 ¥38\.3/);
  await dialog.getByRole('button',{name:'确认记账'}).click();
  await sheet.waitFor({state:'detached'});
  assert.deepEqual(await page.evaluate(()=>{
    const expense=Store.data.transactions.find(r=>r.note==='微信转账');
    return [Store.data.transactions.length,expense.type,expense.amountMinor,expense.paymentChannel,expense.accountId,Store.accountBalance('acc-bank'),Store.accountBalance('acc-wx')];
  }),[3,'out',4280,'微信','acc-bank',-5505,0]);
  await review();
  assert.equal(await sheet.locator('.oi-duplicate').count(),3);
  await purpose.selectOption('own');
  await purpose.selectOption('expense');
  assert.ok(await sheet.locator('.oi-commit').isDisabled());
  assert.deepEqual(errors,[]);
});

test('换扣款账户触发同额转出提示后须重新勾选，金额隐藏继续生效',async t=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:360,height:740},reducedMotion:'reduce'});
  await page.goto(pathToFileURL(path.resolve(process.env.APP_HTML || path.join(__dirname,'../../app/index.html'))).href);
  await page.context().setOffline(true);
  await page.evaluate(()=>{
    Store.mutate(d=>{d.settings.hideAmount=true;});
    Store.addTransaction({type:'transfer',fromId:'acc-bank',toId:'acc-wx',date:'2025-07-07',amountMinor:4280});
    OrderImage.read=async()=>['2025-07-07','微信转账 -¥42.80','借记卡(0001) 10:06 余额 ¥129.50'].join('\n');
  });
  await page.locator('.tab[data-route="bills"]').click();
  await page.getByRole('button',{name:'导入订单'}).click();
  const sheet=page.locator('.order-import-panel');
  await sheet.locator('.oi-image').setInputFiles({name:'人工样例.png',mimeType:'image/png',buffer:Buffer.from('sample')});
  await sheet.getByText('识别到 1 笔').waitFor();
  const account=sheet.locator('.oi-account'),check=sheet.locator('[data-index="0"]');
  await account.selectOption('acc-wx');
  await check.uncheck();
  await check.check();
  await account.selectOption('acc-bank');
  assert.match(await sheet.locator('.oi-row').innerText(),/同额转出/);
  assert.equal(await check.isChecked(),false);
  assert.ok(await sheet.locator('.oi-commit').isDisabled());
  assert.ok(await sheet.getByRole('button',{name:'选择可直接入账项'}).isDisabled());
  assert.equal(await check.isChecked(),false);
  await check.check();
  assert.doesNotMatch(await sheet.locator('.oi-row').innerText(),/42\.8/);
  assert.doesNotMatch(await sheet.locator('.oi-totals').innerText(),/42\.8/);
  assert.ok(await sheet.locator('.oi-commit').isEnabled());
});
