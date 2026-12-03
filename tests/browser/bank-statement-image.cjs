'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');

test('手机银行截图分清交易金额、转账、逐笔余额与月汇总',async t=>{
  const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({viewport:{width:360,height:740},reducedMotion:'reduce'});
  const remote=[];
  await page.route(/^https?:/,r=>{remote.push(r.request().url());return r.abort();});
  await page.goto(pathToFileURL(path.resolve(process.env.APP_HTML || path.join(__dirname,'../../app/index.html'))).href);
  const result=await page.evaluate(async()=>{
    const canvas=document.createElement('canvas');canvas.width=1080;canvas.height=2140;
    const ctx=canvas.getContext('2d');
    function text(value,x,y,size,options={}) {
      ctx.textAlign=options.right?'right':'left';
      ctx.fillStyle=options.color || '#202624';
      ctx.font=(options.bold?'600 ':'')+size+'px "Microsoft YaHei",sans-serif';
      ctx.fillText(value,x,y);
    }
    ctx.fillStyle='#f7f8f6';ctx.fillRect(0,0,1080,2140);
    text('12:08',60,72,34);
    text('收支',495,167,48);
    text('2025.08     银行卡     按金额',55,310,35);
    ctx.fillStyle='#fff';ctx.fillRect(35,400,1010,1280);
    text('昨天',90,505,32);
    const entries=[
      ['海棠花铺','−¥43.60','20:10','2,102.40'],
      ['晚风便利店','−¥75.28','18:16','2,146.00'],
      ['微信转账','−¥230.00','15:25','2,221.28'],
      ['平台补贴','+¥8.50','14:52','2,451.28'],
      ['PaperInk Studio','−¥19.90','11:16','2,442.78']
    ];
    for(let i=0;i<entries.length;i++){
      const [merchant,amount,clock,balance]=entries[i],y=642+i*205;
      ctx.fillStyle='#edf3ef';ctx.fillRect(70,y-38,38,38);
      text(merchant,143,y,40);text(amount,992,y,42,{right:true,bold:true});
      text('储蓄卡1234 '+clock,143,y+69,31,{color:'#898e8b'});
      text('余额:¥'+balance,992,y+69,31,{color:'#898e8b',right:true});
    }
    ctx.fillStyle='#fff';ctx.fillRect(35,1750,1010,320);
    text('7月',95,1850,70);
    text('¥3,058.38   =   5,616.70   −   2,558.32',96,1975,43);
    text('结余                    收入                   支出',96,2034,33);
    const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',0.86));
    const recognized=await OrderImage.read(new File([blob],'人工银行列表.jpg',{type:'image/jpeg'}));
    const {rows,skipped}=OrderImport.parseImage(recognized,'2025-08-08');
    return {rows:rows.map(r=>({date:r.date,minor:r.amountMinor,type:r.type})),skipped,recognized,
      writes:Store.data.transactions.length};
  });
  assert.deepEqual(result.rows.map(r=>[r.minor,r.type]),[[4360,'out'],[7528,'out'],[850,'in'],[1990,'out']],result.recognized);
  assert.ok(result.rows.every(r=>r.date==='2025-08-07'));
  assert.ok(result.skipped.some(r=>/转账/.test(r.reason)));
  assert.equal(result.writes,0);
  assert.deepEqual(remote,[]);
});
