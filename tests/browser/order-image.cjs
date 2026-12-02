'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const test = require('node:test');
const {chromium} = require('playwright');

test('离线识别长截图中跨区块的两笔中文订单，核对前不写账',async t=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:360,height:780}});
  const network=[];
  await page.route(/^https?:/,route=>{network.push(route.request().url());return route.abort();});
  await page.goto(pathToFileURL(path.resolve(process.env.APP_HTML || path.join(__dirname,'../../app/index.html'))).href);
  const result=await page.evaluate(async()=>{
    const lazy=!window.OrderOCRPack;
    const canvas=document.createElement('canvas'); canvas.width=980; canvas.height=2500;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#f6f8f5';ctx.fillRect(0,0,980,2500);
    for (const [top,merchant,price] of [[120,'午餐','28.50'],[1740,'水果店','36.80']]) {
      ctx.fillStyle='white';ctx.fillRect(30,top,920,410);
      ctx.fillStyle='#242d2c';ctx.font='36px "Microsoft YaHei",sans-serif';
      ctx.fillText('2026-11-20',70,top+70);
      ctx.fillText(merchant,70,top+175);
      ctx.fillText('实付',70,top+295);ctx.fillText('¥'+price,730,top+295);
    }
    const blob=await new Promise(resolve=>canvas.toBlob(resolve));
    const progress=[];
    const text=await OrderImage.read(new File([blob],'样例订单.png',{type:'image/png'}),{onProgress:p=>progress.push(p)});
    const {rows}=OrderImport.parse(text);
    return {lazy,text,progress,rows:rows.map(r=>[r.date,r.amountMinor]),saved:Store.data.transactions.length};
  });
  assert.equal(result.lazy,true);
  assert.deepEqual(result.rows,[['2026-11-20',2850],['2026-11-20',3680]],result.text);
  assert.equal(result.progress.at(-1),1);
  assert.equal(result.saved,0);
  assert.deepEqual(network,[]);
});

test('深色订单截图从正常导入入口识别、入账，再导入同图时挡住重复',async t=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:320,height:680},reducedMotion:'reduce'});
  await page.goto(pathToFileURL(path.resolve(process.env.APP_HTML || path.join(__dirname,'../../app/index.html'))).href);
  const b64=await page.evaluate(()=>{
    const c=document.createElement('canvas'); c.width=900;c.height=560;
    const ctx=c.getContext('2d');ctx.fillStyle='#19201e';ctx.fillRect(0,0,900,560);
    ctx.fillStyle='#fafcfb';ctx.font='36px "Microsoft YaHei",sans-serif';
    ['2026-11-23','水果店','实付 36.80 元'].forEach((s,i)=>ctx.fillText(s,80,100+i*100));
    return c.toDataURL().split(',')[1];
  });
  const file={name:'暗色水果订单.png',mimeType:'image/png',buffer:Buffer.from(b64,'base64')};
  async function pick() {
    await page.locator('.tab[data-route="bills"]').click();
    await page.locator('.j-import-orders').click();
    await page.locator('.oi-image').setInputFiles(file);
    await page.locator('.oi-row').first().waitFor({timeout:40000});
  }
  await pick();
  assert.equal(await page.evaluate(()=>Store.data.transactions.length),0);
  assert.match(await page.locator('.oi-row').innerText(),/36\.8/);
  await page.locator('.oi-row input[type=checkbox]').first().check();
  await page.locator('.oi-commit').click();
  await page.getByRole('button',{name:'确认记账',exact:true}).click();
  await page.waitForFunction(()=>Store.data.transactions.length===1);
  assert.equal(await page.evaluate(()=>Store.data.transactions[0].amountMinor),3680);
  await pick();
  assert.ok(await page.locator('.oi-row input[type=checkbox]').first().isDisabled());
  assert.ok(await page.locator('.oi-commit').isDisabled());
});
