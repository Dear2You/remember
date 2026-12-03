// Order screenshots stay on the device. Only the recognized text goes to the import form.
window.OrderImage = (() => {
  let loading;
  function loadPack() {
    if (window.OrderOCRPack) return Promise.resolve(window.OrderOCRPack);
    if (!loading) loading = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'js/vendor/order-ocr-pack.js';
      script.onload = () => window.OrderOCRPack ? resolve(window.OrderOCRPack) : reject(new Error('识别组件未能加载'));
      script.onerror = () => reject(new Error('识别组件未能加载，可改用粘贴或 CSV'));
      document.head.append(script);
    }).catch(error => { loading = null; throw error; });
    return loading;
  }

  // This function runs in a dedicated worker alongside the bundled OCR library.
  function recognizeInWorker() {
    let engine, latinEngine, wasm, amountModel, band;
    function bytes(encoded) {
      const raw = atob(encoded), buffer = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) buffer[i] = raw.charCodeAt(i);
      return buffer;
    }
    self.onmessage = async ({data}) => {
      try {
        if (data.model) {
          wasm=bytes(data.wasm); amountModel=data.amountModel;
          engine = await createOCREngine({wasmBinary:wasm});
          engine.loadModel(bytes(data.model));
          self.postMessage({ready:true});
        } else if(data.regions) {
          if(!latinEngine) {
            latinEngine=await createOCREngine({wasmBinary:wasm});
            latinEngine.loadModel(bytes(amountModel)); amountModel=null;
          }
          const readings=data.regions.map(({rect,numeric})=>{
            const left=Math.max(0,rect.left-2),right=Math.min(band.width,rect.right+3);
            const top=Math.max(0,rect.top-2),bottom=Math.min(band.height,rect.bottom+3);
            const pad=10, width=right-left+2*pad, height=bottom-top+2*pad;
            const part=new Uint8ClampedArray(width*height*4).fill(255);
            for(let y=top;y<bottom;y++) {
              const start=(y*band.width+left)*4;
              part.set(band.data.subarray(start,start+(right-left)*4),((y-top+pad)*width+pad)*4);
            }
            latinEngine.loadImage({data:part,width,height});
            latinEngine.setVariable('tessedit_pageseg_mode','7');
            latinEngine.setVariable('tessedit_char_whitelist',numeric?'0123456789.,+−-¥$€£':'');
            const boxes=latinEngine.getTextBoxes('line');
            latinEngine.clearImage();
            return {text:boxes.map(b=>b.text.trim()).join(' '),confidence:boxes[0]?.confidence || 0};
          });
          self.postMessage({readings});
        } else {
          if(data.data)band=data;
          engine.loadImage(band);
          // tesseract-wasm resets PSM to AUTO inside loadImage. Apply the layout *after* loading.
          engine.setVariable('tessedit_pageseg_mode',data.mode || '11');
          const boxes = engine.getTextBoxes('line').map(({rect,text,confidence})=>({rect,text,confidence}));
          engine.clearImage();
          self.postMessage({boxes});
        }
      } catch (_) { self.postMessage({error:'图片文字识别失败，可裁剪后再试或粘贴订单文字'}); }
    };
  }

  function rowsFrom(boxes) {
    const groups = [];
    const middle = r => (r.top+r.bottom)/2;
    for (const box of boxes.sort((a,b)=>middle(a.rect)-middle(b.rect))) {
      const last = groups[groups.length-1];
      if (last && Math.abs(middle(last[0].rect)-middle(box.rect)) <
          Math.min(box.rect.bottom-box.rect.top,last[0].rect.bottom-last[0].rect.top)*0.55) last.push(box);
      else groups.push([box]);
    }
    return groups.map(row=>row.sort((a,b)=>a.rect.left-b.rect.left));
  }

  const paidLabel=/(?:实际支付|支付金额|实付款?|实收)/;
  function rowText(row) {
    return row.map(b=>b.text.trim().replace(/[ \t]+/g,' ')
      .replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g,'$1')).join(' ').trim();
  }
  function supplement(primary,extra) {
    const credible=b=>b.confidence>.50 && /[\p{L}\d]{2}/u.test(b.text.replace(/\s/g,''));
    const center=b=>(b.rect.top+b.rect.bottom)/2;
    for(const boxes of extra){
      const first=boxes[0], h=first.rect.bottom-first.rect.top;
      const row=primary.find(r=>Math.abs(center(r[0])-center(first))<Math.min(h,r[0].rect.bottom-r[0].rect.top)*.55);
      if(!row){ if(boxes.some(credible))primary.push(boxes); continue; }
      for(const b of boxes.filter(credible)){
        if(row.every(a=>a.rect.right+4<b.rect.left || b.rect.right+4<a.rect.left))row.push(b);
      }
      row.sort((a,b)=>a.rect.left-b.rect.left);
    }
    return primary.sort((a,b)=>center(a[0])-center(b[0]));
  }

  // The Chinese model has no yen sign in its output alphabet. Read the separate
  // printed price against locally rasterized digits and currency glyphs as a second opinion.
  const shapeWidth=15, shapeHeight=22;
  function glyphShape(data,width,left,right,top,bottom,channel) {
    while(top<=bottom && blank(top)) top++;
    while(bottom>=top && blank(bottom)) bottom--;
    function blank(y) {
      for(let x=left;x<=right;x++) if(data[(y*width+x)*4+channel]<158) return false;
      return true;
    }
    if(bottom<top) return null;
    const w=right-left+1,h=bottom-top+1, bits=new Uint8Array(shapeWidth*shapeHeight);
    for(let y=0;y<shapeHeight;y++) for(let x=0;x<shapeWidth;x++) {
      const sx=left+Math.floor((x+.5)*w/shapeWidth), sy=top+Math.floor((y+.5)*h/shapeHeight);
      bits[y*shapeWidth+x]=data[(sy*width+sx)*4+channel]<158 ? 1 : 0;
    }
    return {bits,w,h,top,bottom,left,right};
  }
  let templates;
  function getTemplates() {
    if(templates) return templates;
    const canvas=document.createElement('canvas'); canvas.width=80; canvas.height=72;
    const ctx=canvas.getContext('2d',{willReadFrequently:true}), result=[];
    for(const family of ['Arial','Roboto','system-ui','Arial Narrow','sans-serif']) {
      for(const weight of [400,600]) {
        ctx.font=weight+' 44px '+family;
        for(const glyph of '0123456789+-−$¥￥€£') {
          ctx.fillStyle='white';ctx.fillRect(0,0,80,72);
          ctx.fillStyle='black';ctx.fillText(glyph,6,54);
          const {data}=ctx.getImageData(0,0,80,72);
          let left=80,right=-1;
          for(let y=0;y<72;y++) for(let x=0;x<80;x++) if(data[(y*80+x)*4]<158){
            left=Math.min(left,x);right=Math.max(right,x);
          }
          const shape=glyphShape(data,80,left,right,0,71,0);
          if(shape)result.push({...shape,symbol:glyph==='−'?'-':glyph==='￥'?'¥':glyph});
        }
      }
    }
    templates=result;
    return templates;
  }
  function matchGlyph(shape) {
    let best=Infinity, symbol='';
    for(const sample of getTemplates()) {
      const aspect=Math.abs(Math.log((shape.w/shape.h)/(sample.w/sample.h)));
      if(aspect>0.72)continue;
      let diff=0;
      for(let i=0;i<shape.bits.length;i++)diff+=shape.bits[i]^sample.bits[i];
      const score=diff/shape.bits.length+aspect*0.12;
      if(score<best){best=score;symbol=sample.symbol;}
    }
    return best<0.28 ? symbol : '';
  }
  function readPrintedPrice(block,box) {
    const {data,width,height}=block, {left,right,top,bottom}=box.rect;
    const h=bottom-top;
    if(h<10 || h>100 || !/\d/.test(box.text)) return null;
    const y1=Math.max(0,top-3), y2=Math.min(height-1,bottom+3);
    // Begin just beyond the bounding box and follow tightly spaced glyphs leftwards.
    // This keeps an adjacent merchant name or "实付" outside the price scan.
    const pieces=[];
    let end=-1, lastLeft=Infinity, leftGap=false;
    const minimumX=Math.max(0,left-h*3);
    for(let x=Math.min(width-1,right+Math.ceil(h/2));x>=minimumX;x--) {
      let ink=false;
      for(let y=y1;y<=y2;y++)if(data[(y*width+x)*4+1]<158){ink=true;break;}
      if(ink && end<0)end=x;
      if(!ink && end>=0){
        const shape=glyphShape(data,width,x+1,end,y1,y2,1);
        if(shape)pieces.unshift(shape);
        lastLeft=x+1;end=-1;
      }
      if(!ink && pieces.length && lastLeft-x>Math.max(8,h*.50)){leftGap=true;break;}
    }
    if(!leftGap && (minimumX>0 || end>=0))return null;
    if(pieces.length<4 || pieces.length>18)return null;
    const maxH=Math.max(...pieces.map(g=>g.h));
    const baseline=Math.max(...pieces.filter(g=>g.h>maxH*.65).map(g=>g.bottom));
    const symbols=pieces.map(g=>{
      if(g.h<maxH*.34 && g.w<maxH*.31 && g.bottom>baseline-maxH*.20) {
        return g.bottom>baseline+Math.max(2,maxH*.055) || g.h>g.w*1.48 ? ',' : '.';
      }
      return matchGlyph(g) || '?';
    }).join('');
    // No inferred separator, missing digit, implicit sign or currency.
    const value=/^[+\-]?[¥$€£]?(?:\d+|\d{1,3}(?:,\d{3})+)\.\d{2}$/.test(symbols)?symbols:'';
    const rect={left:pieces[0].left,right:pieces[pieces.length-1].right,
      top:Math.min(...pieces.map(g=>g.top)),bottom:Math.max(...pieces.map(g=>g.bottom))};
    return {value,rect};
  }
  async function withPrices(row,block,readLatin,enhanced) {
    const text=rowText(row), last=row[row.length-1];
    if(!/\d/.test(last.text) || !/\d[.．]\s*\d/.test(last.text))return text;
    const signed=/[+-]/.test(last.text.replace(/\d{4}[-/]\d{1,2}[-/]\d{1,2}/g,''));
    const rightColumn=last.rect.right>block.width*.62;
    if(!signed && !paidLabel.test(text) && !/[¥￥$€£]/.test(last.text) && !rightColumn)return text;
    const measured=readPrintedPrice(block,last);
    let exact=measured?.value, disagreement=false;
    const tail=text.match(/([+−-]?)\s*([¥￥$€£]?)[\s“"'‘’。]*(?:([\u3400-\u9fff])\s*)?([\d,]+\.\d{2})\s*(元)?\s*$/);
    if(!tail)return text;
    if(/\d[.,]$/.test(text.slice(0,tail.index)))return text+' 识别待核对';
    if(readLatin && measured && (enhanced || !exact || exact.replace(/^[^\d]*/,'')!==tail[4].replace(/,/g,''))) {
      const regions=[{rect:measured.rect,numeric:true}];
      const latinBox=row.find(b=>b!==last && /[a-z]{2}/i.test(b.text) && !/[\u3400-\u9fff]/.test(b.text));
      if(latinBox)regions.push({rect:latinBox.rect,numeric:false});
      const [price,merchant]=await readLatin(regions);
      const numeric=price.text.replace(/\s/g,'').replace(/−/g,'-');
      if(/^[+\-]?[¥$€£]?(?:\d+|\d{1,3}(?:,\d{3})+)\.\d{2}$/.test(numeric)) {
        const digits=value=>value.replace(/^[^\d]*/,'').replace(/,/g,'');
        if(price.confidence>.75) {
          const glyphCurrency=exact?.match(/[¥$€£]/)?.[0], latinCurrency=numeric.match(/[¥$€£]/)?.[0];
          const signConflict=exact && /^[+-]/.test(exact) && /^[+-]/.test(numeric) && exact[0]!==numeric[0];
          if(exact && (digits(exact)!==digits(numeric) || signConflict || glyphCurrency && latinCurrency && glyphCurrency!==latinCurrency)) {
            disagreement=true;
            if(digits(numeric)===digits(tail[4]) && /^[+-][¥$€£]/.test(numeric))exact=numeric;
          }
          if(!exact && (digits(numeric)===digits(tail[4]) || /^[+-][¥$€£]/.test(numeric)))exact=numeric;
        }
      }
      if(merchant?.confidence>.78 && /^[A-Za-z][A-Za-z0-9 ,.&'()-]{2,79}$/.test(merchant.text)) {
        latinBox.text=merchant.text;
      }
    }
    if(exact) {
      const current=rowText(row);
      let start=current.slice(0,current.length-tail[0].length).trimEnd();
      const signedPrice=/(?:^|[^\d])([+-])/.test(exact), currency=/[¥$€£]/.test(exact);
      if((signed && !signedPrice) || (!currency && !paidLabel.test(text) && !signedPrice))return current;
      if(!paidLabel.test(text) && !signed && !/[¥￥$€£]/.test(last.text) && !(signedPrice&&currency))return current;
      if(signedPrice && rightColumn && /[一−-]$/.test(start))start=start.slice(0,-1).trimEnd();
      if(/[€£$]/.test(tail[2]) && !exact.includes(tail[2]))return text+' 识别待核对';
      const checked=!disagreement && exact.replace(/^[^\d]*/,'').replace(/,/g,'')===tail[4].replace(/,/g,'') &&
        (!tail[1] || tail[1].replace('−','-')===exact[0]);
      const keptLabel=tail[3] && /[付收额]/.test(tail[3]) ? tail[3] : '';
      return start+keptLabel+' '+exact+(checked?'':' 识别待核对');
    }
    // A currency-like glyph between a clearly printed payment label/sign and
    // decimal digits is unresolved. Keep the visible amount as an unchecked draft.
    if((signed || paidLabel.test(text)) && tail[3] && !/[付收额]/.test(tail[3]) && !tail[2]){
      return text.slice(0,tail.index)+' '+tail[1]+tail[4]+' 识别待核对';
    }
    return text;
  }

  function bandHeight(image, last) {
    if (last) return image.height;
    // Look for a horizontal strip of background near the bottom to avoid splitting a price or date.
    const {data,width,height} = image;
    let best = height-1, lowest = Infinity;
    for (let y=height-1; y>=height-160; y--) {
      const start = y*width*4;
      let score=0;
      for (let x=3;x<width;x+=3) {
        const i=start+x*4;
        score+=Math.abs(data[i]-data[i-12])+Math.abs(data[i+1]-data[i-11])+Math.abs(data[i+2]-data[i-10]);
      }
      if (score < lowest) { lowest=score; best=y; }
      if (!score) break;
    }
    return best+1;
  }

  function preparePixels(block) {
    // A phone screen often mixes dark headers, light cards and grey secondary labels.
    // Estimate the page colour per scanline so each retains its own foreground polarity.
    const {data,width,height}=block;
    const histogram=new Uint32Array(64);
    const luma=i=>(data[i]*77+data[i+1]*150+data[i+2]*29)>>8;
    for(let y=0; y<height; y++) {
      const start=y*width*4;
      histogram.fill(0);
      let samples=0;
      for(let x=0;x<width;x+=8){histogram[luma(start+x*4)>>2]++;samples++;}
      let bin=0, at=0;
      while(bin<63 && (at+=histogram[bin])<samples/2) bin++;
      const background=bin*4+2, dark=background<128;
      for(let x=0;x<width;x++){
        const i=start+x*4;
        const difference=(luma(i)-background)*(dark?1:-1);
        const gray=255-Math.min(255,Math.max(0,difference-4)*1.9);
        // The wrapper passes this little-endian buffer directly to Leptonica (0xRRGGBBAA).
        data[i]=255; data[i+1]=data[i+2]=data[i+3]=gray;
      }
    }
  }

  async function read(file,{signal,onProgress=()=>{},enhanced=false}={}) {
    const aborted = () => new DOMException('已取消识别','AbortError');
    if (signal?.aborted) throw aborted();
    if (!file || !file.size || file.size>25*1024*1024) throw new Error('请选择 25 MB 以内的截图');
    const picture = new Image(), url = URL.createObjectURL(file);
    const canvas = document.createElement('canvas');
    let worker, workerURL, cancel;
    const onAbort = () => { if (cancel) cancel(aborted()); };
    signal?.addEventListener('abort',onAbort);
    try {
      picture.src=url;
      try { await picture.decode(); } catch (_) { throw new Error('这张图片无法打开，请选 PNG、JPEG 或 WebP 截图'); }
      if (picture.naturalWidth*picture.naturalHeight>64000000) throw new Error('长图过大，请裁成几张后一起选择');
      const pack=await loadPack();
      if (signal?.aborted) throw aborted();
      const localBase=JSON.stringify(new URL('js/vendor/order-ocr-pack.js',document.baseURI).href);
      workerURL=URL.createObjectURL(new Blob(['const ORDER_OCR_URL=',localBase,';\n',pack.library,'\n(',recognizeInWorker.toString(),')();'],{type:'text/javascript'}));
      worker=new Worker(workerURL);
      function request(message,transfer=[]) {
        return new Promise((resolve,reject)=>{
          if (signal?.aborted) { reject(aborted()); return; }
          const finish=(fn,value)=>{ clearTimeout(timer); cancel=null; fn(value); };
          const timer=setTimeout(()=>finish(reject,new Error('图片识别超时，请裁小截图后再试')),90000);
          cancel=error=>finish(reject,error);
          worker.onerror=()=>cancel?.(new Error('无法启动本机识别，请更新 Android 系统 WebView 或使用粘贴、CSV'));
          worker.onmessage=({data})=> data.error ? finish(reject,new Error(data.error)) : finish(resolve,data);
          worker.postMessage(message,transfer);
        });
      }
      onProgress('正在加载本机识别');
      await request({wasm:pack.wasm,model:pack.model,amountModel:pack.amountModel});
      const readLatin=pack.amountModel ? async regions=>(await request({regions})).readings : null;
      const scale=Math.min(3,1600/picture.naturalWidth);
      const width=Math.max(1,Math.round(picture.naturalWidth*scale));
      const height=Math.max(1,Math.round(picture.naturalHeight*scale));
      canvas.width=width;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      const text=[];
      for(let y=0;y<height;) {
        canvas.height=Math.min(1550,height-y);
        ctx.fillStyle='#fff'; ctx.fillRect(0,0,width,canvas.height);
        ctx.drawImage(picture,0,-y,width,height);
        const pixels=ctx.getImageData(0,0,width,canvas.height);
        const count=bandHeight(pixels,y+canvas.height===height);
        const block=count===pixels.height?pixels:ctx.getImageData(0,0,width,count);
        preparePixels(block);
        const result=await request({data:block.data,width,height:count});
        let rows=rowsFrom(result.boxes);
        if(enhanced || !rows.some(row=>/\d[.．]\s*\d|实付/.test(rowText(row)))){
          const second=await request({mode:'6'});
          rows=supplement(rows,rowsFrom(second.boxes));
        }
        for(const row of rows)text.push(await withPrices(row,block,readLatin,enhanced));
        y+=count; onProgress(y/height);
      }
      return text.join('\n').trim();
    } finally {
      signal?.removeEventListener('abort',onAbort);
      worker?.terminate();
      if(workerURL) URL.revokeObjectURL(workerURL);
      URL.revokeObjectURL(url);
      picture.removeAttribute('src'); canvas.width=canvas.height=0;
    }
  }
  return {read};
})();
