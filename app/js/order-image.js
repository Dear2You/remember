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
    let engine;
    function bytes(encoded) {
      const raw = atob(encoded), buffer = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) buffer[i] = raw.charCodeAt(i);
      return buffer;
    }
    self.onmessage = async ({data}) => {
      try {
        if (data.model) {
          engine = await createOCREngine({wasmBinary:bytes(data.wasm)});
          engine.loadModel(bytes(data.model));
          engine.setVariable('tessedit_pageseg_mode','6');
          self.postMessage({ready:true});
        } else {
          engine.loadImage(data);
          const boxes = engine.getTextBoxes('line').map(({rect,text})=>({rect,text}));
          engine.clearImage();
          self.postMessage({boxes});
        }
      } catch (_) { self.postMessage({error:'图片文字识别失败，可裁剪后再试或粘贴订单文字'}); }
    };
  }

  function linesFrom(boxes) {
    const groups = [];
    const middle = r => (r.top+r.bottom)/2;
    for (const box of boxes.sort((a,b)=>middle(a.rect)-middle(b.rect))) {
      const last = groups[groups.length-1];
      if (last && Math.abs(middle(last[0].rect)-middle(box.rect)) <
          Math.min(box.rect.bottom-box.rect.top,last[0].rect.bottom-last[0].rect.top)*0.55) last.push(box);
      else groups.push([box]);
    }
    return groups.map(row=>row.sort((a,b)=>a.rect.left-b.rect.left)
      .map(b=>b.text.trim()).join(' ').replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g,'$1')
      // Some Chinese fonts make ¥ look like 半 or 关 to OCR. Only accept it after a payment label.
      .replace(/(实际支付|实付款?|实收)\s*[半关]\s*(?=\d+[.．]\d{2}(?:\D|$))/g,'$1 ¥')).join('\n');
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

  async function read(file,{signal,onProgress=()=>{}}={}) {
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
      await request({wasm:pack.wasm,model:pack.model});
      const scale=Math.min(2,1200/picture.naturalWidth);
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
        const result=await request({data:block.data,width,height:count},[block.data.buffer]);
        text.push(linesFrom(result.boxes));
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
