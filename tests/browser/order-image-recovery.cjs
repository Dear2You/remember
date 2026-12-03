'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('playwright');

async function open(t) {
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:320,height:700},reducedMotion:'reduce'});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  t.after(()=>assert.deepEqual(errors,[]));
  await page.goto(pathToFileURL(path.resolve(process.env.APP_HTML || path.join(__dirname,'../../app/index.html'))).href);
  await page.locator('[data-route="bills"]').first().click();
  await page.locator('.j-import-orders').click();
  const data=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');canvas.width=680;canvas.height=620;
    const c=canvas.getContext('2d');c.fillStyle='#f5f6f4';c.fillRect(0,0,680,620);
    c.fillStyle='#282f3c';c.font='34px "Microsoft YaHei",sans-serif';
    ['昨天','茶馆　　　　　-24.80','储蓄卡　余额 400.00　12:42','水果店　　　　-19.20'].forEach((s,i)=>c.fillText(s,14,75+i*95));
    return canvas.toDataURL().split(',')[1];
  });
  return {page,sheet:page.locator('.order-import-panel'),photo:name=>({name,mimeType:'image/png',buffer:Buffer.from(data,'base64')})};
}

test('空识别仍可保留原图，在窄屏框出局部并与其他截图的修改一起保存',async t=>{
  const {page,sheet,photo}=await open(t);
  await page.evaluate(()=>{
    OrderImage.read=async(file,opt)=>{
      if(opt.enhanced) {
        const bitmap=await createImageBitmap(file);
        window.testCropSize=[bitmap.width,bitmap.height]; bitmap.close();
        return '昨天 茶馆 实付 24.80元';
      }
      return file.name==='清晰.png'?'2026-11-09 晚饭 实付 12.50元':'';
    };
  });
  await sheet.locator('.oi-image').setInputFiles([photo('清晰.png'),photo('模糊.png')]);
  await sheet.getByLabel('选择原文').selectOption({label:'清晰.png'});
  await sheet.locator('.oi-preview').click();
  await sheet.locator('[data-edit="0"]').click();
  await sheet.getByLabel('摘要').fill('已经核对的晚饭');
  await sheet.getByRole('button',{name:'应用修改'}).click();
  await sheet.locator('.oi-missing-image').click();
  await sheet.locator('.oi-see-img').click();
  await sheet.getByRole('button',{name:'框选区域'}).click();
  const stage=await sheet.locator('.oi-image-stage').boundingBox();
  await page.mouse.move(stage.x+4,stage.y+8);await page.mouse.down();
  await page.mouse.move(stage.x+stage.width-12,stage.y+105,{steps:5});await page.mouse.up();
  assert.equal(await sheet.locator('.oi-retry').innerText(),'识别选中区域');
  assert.equal(await sheet.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
  await sheet.locator('.oi-retry').click();
  await sheet.getByRole('button',{name:'加入局部结果'}).click();
  assert.deepEqual(await sheet.locator('.oi-row').count(),2);
  assert.ok(await sheet.getByText('已经核对的晚饭',{exact:true}).isVisible());
  const crop=await page.evaluate(()=>window.testCropSize);
  assert.ok(crop[0]>0 && crop[0]<680 && crop[1]>0 && crop[1]<620);
  await sheet.locator('.oi-review-date').click();
  await sheet.locator('.oi-shot-date input').fill('2026-10-21');
  await sheet.locator('.oi-preview').click();
  assert.equal(await sheet.locator('[data-index="1"]').isChecked(),false);
  await sheet.locator('.oi-select').click();
  await sheet.locator('.oi-select').click();
  assert.equal(await sheet.locator('[data-index="1"]').isChecked(),false);
  await sheet.locator('[data-index="1"]').check();
  await sheet.getByRole('button',{name:'记入 2 笔'}).click();
  await page.getByRole('button',{name:'确认记账'}).click();
  assert.deepEqual(await page.evaluate(()=>Store.data.transactions.map(r=>[r.note,r.date,r.amountMinor])),[
    ['已经核对的晚饭','2026-11-09',1250],['茶馆','2026-10-20',2480]]);
});

test('重试可取消，隐私模式从失败原图补记，退出后会释放预览',async t=>{
  const {page,sheet,photo}=await open(t);
  await page.evaluate(()=>{
    Store.mutate(d=>{d.settings.hideAmount=true;});
    OrderImage.read=async(file,{enhanced,signal})=>{
      if(!enhanced)throw new Error('读取失败');
      return new Promise((_,reject)=>signal.addEventListener('abort',()=>{
        window.cancelledRetry=true;reject(new Error('用户已返回'));
      },{once:true}));
    };
    const revoke=URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL=url=>{window.urlReleased=true;revoke(url);};
  });
  await sheet.locator('.oi-image').setInputFiles(photo('订单.png'));
  await sheet.getByText('订单.png · 读取失败').waitFor();
  assert.equal(await sheet.locator('.oi-image-stage img').count(),0);
  await sheet.locator('.oi-see-img').click();
  await sheet.getByRole('button',{name:'重新识别整图'}).click();
  await sheet.locator('.oi-back').click();
  assert.equal(await page.evaluate(()=>window.cancelledRetry&&window.urlReleased),true);
  await sheet.locator('.oi-manual').click();
  const form=sheet.locator('.oi-editor');
  assert.equal(await form.getByLabel('金额（元）').getAttribute('type'),'password');
  await form.getByLabel('金额（元）').fill('19.20');await form.getByLabel('日期').fill('2026-10-20');
  await form.getByLabel('摘要').fill('水果店');await form.getByLabel('分类').selectOption({index:1});
  await form.getByRole('button',{name:'加入核对清单'}).click();
  assert.equal(await sheet.locator('[data-index="0"]').isChecked(),true);
  assert.ok(!(await sheet.innerText()).includes('19.2'));
  await sheet.locator('.oi-origin').click();
  await sheet.getByRole('button',{name:'关闭'}).click();
  await page.getByRole('button',{name:'退出导入'}).click();
  assert.equal(await page.evaluate(()=>Store.data.transactions.length),0);
});

test('整图与局部商户或金额稍有不同，只有明确保留的正确一笔会入账',async t=>{
  const {page,sheet,photo}=await open(t);
  await page.evaluate(()=>{
    OrderImage.read=async(file,opt)=>opt.enhanced?'2026-11-09 水果店 实付 16.60元':'2026-11-09 水果 实付 18.60元';
  });
  await sheet.locator('.oi-image').setInputFiles(photo('水果.png'));
  await sheet.locator('.oi-origin').click();
  await sheet.locator('.oi-see-img').click();
  await sheet.locator('.oi-select-box').click();
  const stage=await sheet.locator('.oi-image-stage').boundingBox();
  await page.mouse.move(stage.x+3,stage.y+10);await page.mouse.down();
  await page.mouse.move(stage.x+stage.width-5,stage.y+100);await page.mouse.up();
  await sheet.locator('.oi-retry').click();
  await sheet.getByRole('button',{name:'加入局部结果'}).click();
  const first=sheet.locator('[data-index="0"]'),crop=sheet.locator('[data-index="1"]');
  assert.equal(await first.isChecked(),true);assert.equal(await crop.isChecked(),false);
  assert.match(await sheet.locator('[data-edit="1"]').innerText(),/原图核对/);
  await first.uncheck();await crop.check();
  await sheet.getByRole('button',{name:'记入 1 笔'}).click();
  await page.getByRole('button',{name:'确认记账'}).click();
  assert.deepEqual(await page.evaluate(()=>Store.data.transactions.map(r=>r.amountMinor)),[1660]);
});
