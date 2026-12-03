'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const test = require('node:test');
const {chromium} = require('playwright');

// Synthetic payment history and marketplace screens, rendered to pixels before OCR.
// They intentionally include separate price columns, product thumbnails, secondary text,
// status/navigation chrome, small glyphs and JPEG compression.
async function readOrders(dark) {
  const c=document.createElement('canvas');
  c.width=432; c.height=dark ? 432 : 666;
  const ctx=c.getContext('2d');
  const bg=dark?'#17191c':'#f2f3f4', paper=dark?'#23252a':'white';
  const fg=dark?'#f0f0ef':'#242324', sub=dark?'#aeb2b5':'#8c8e92';
  function rect(x,y,w,h,color) {ctx.fillStyle=color;ctx.fillRect(x,y,w,h);}
  function text(s,x,y,size,color=fg,align='left') {
    ctx.fillStyle=color;ctx.font=size+'px "Microsoft YaHei",sans-serif';
    ctx.textAlign=align;ctx.fillText(s,x,y);
  }
  rect(0,0,c.width,c.height,bg);
  text(dark?'支付账单':'我的订单',18,42,22);
  const shops=['桥边书店','山下茶铺','春风文具'];
  const prices=['38.60','17.80','56.20'];
  const products=['旅行手帐本','茉莉花茶','办公收纳盒'];
  shops.forEach((shop,i)=>{
    const y=65+i*(dark?116:193);
    rect(8,y,416,dark?107:182,paper);
    if(dark){
      rect(20,y+21,37,37,['#74574b','#4d6670','#5e6550'][i]);
      text(shop,68,y+37,17);
      text('-'+prices[i],405,y+37,19,fg,'right');
      text('2026-12-0'+(i+1)+' 12:36',68,y+71,13,sub);
    } else {
      text(shop,20,y+27,16);
      text('已完成',406,y+27,13,sub,'right');
      rect(20,y+42,58,59,['#7394a3','#ba9655','#9ab789'][i]);
      // Thumbnail details on the left can join adjacent text into a single OCR block.
      for(let j=0;j<5;j++)rect(23+j*6,y+49+j*4,32-j*3,17,['#8bbbae','#e4cda2','#adc4b3'][i]);
      text(products[i],89,y+68,15);
      text('数量 1',89,y+92,12,sub);
      text('2026-12-02',20,y+128,13,sub);
      text('实付',298,y+126,14);
      text('¥'+prices[i],407,y+126,18,'#bb4939','right');
      rect(16,y+143,398,1,'#eee');
      text('查看物流',337,y+165,12,sub);
    }
  });
  const blob=await new Promise(resolve=>c.toBlob(resolve,'image/jpeg',0.78));
  const file=new File([blob],'人工订单.jpg',{type:'image/jpeg'});
  return await OrderImage.read(file);
}

for (const dark of [false,true]) {
  test(dark?'离线识别深色支付明细列表中的带符号金额':'离线识别带缩略图的压缩购物订单列表中的实付金额',async t=>{
    const browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL || undefined});
    t.after(()=>browser.close());
    const page=await browser.newPage();
    await page.route(/^https?:/,route=>route.abort());
    await page.goto(pathToFileURL(path.resolve(process.env.APP_HTML || path.join(__dirname,'../../app/index.html'))).href);
    const text=await page.evaluate(readOrders,dark);
    const rows=await page.evaluate(t=>OrderImport.parseImage(t,'2026-12-03').rows.map(r=>[r.date,r.amountMinor,r.type]),text);
    const dates=dark?['2026-12-01','2026-12-02','2026-12-03']:Array(3).fill('2026-12-02');
    assert.deepEqual(rows,[3860,1780,5620].map((n,i)=>[dates[i],n,'out']),text);
  });
}
