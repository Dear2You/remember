'use strict';

Views.orderImport = (() => {
  const esc = U.escapeHtml;
  const pageSize = 30;
  const option = (id, label, selected) => `<option value="${esc(id)}"${id === selected ? ' selected' : ''}>${esc(label)}</option>`;
  const money = minor => Store.settings.hideAmount ? '••••' : '¥' + UI.amount(minor,true);
  const categoryName = id => {
    const c = Store.category(id);
    const parent = c?.parentId && Store.catRoot(c.id);
    return parent ? parent.name + ' · ' + c.name : c?.name || '';
  };

  async function readText(file) {
    const data = new Uint8Array(await file.arrayBuffer());
    let encoding = 'utf-8';
    if (data[0] === 255 && data[1] === 254) encoding = 'utf-16le';
    if (data[0] === 254 && data[1] === 255) encoding = 'utf-16be';
    if (encoding === 'utf-8') {
      try {return new TextDecoder('utf-8',{fatal:true}).decode(data);}
      catch { encoding = 'gb18030'; }
    }
    return new TextDecoder(encoding,{fatal:true}).decode(data);
  }

  function open() {
    const books = Store.books(), accounts = Store.accounts(true);
    const saving = Store.savingAccountIds();
    const spending = accounts.filter(a => a.type !== 'liability' && !saving.has(a.id));
    const defaults = {
      bookId:(Store.currentBook()?.archived ? '' : Store.currentBook()?.id) || books[0]?.id || '',
      accountId:(spending.find(a => a.id === Store.settings.lastAccountId) || spending[0] || accounts[0])?.id || ''
    };
    const sources = [{name:'粘贴的文字',text:''}];
    let source = 0, dirtySource = true, busy = false, committed = false;
    let rows = [], skipped = [], preview = [], picked = new Map(), limit = pageSize, returnScroll = 0;
    let controller, previewUrl;
    function releasePreview() {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl=null;
    }
    UI.sheet({
      title:'批量记账',
      beforeDismiss:() => !(busy || sources.some(s=>s.file || s.text.trim() || s.manual?.length)) || UI.confirm({
        title:'退出这次导入？', msg:'还未记账。退出会清除本次原文和核对结果。', okText:'退出导入', cancelText:'继续核对'
      }),
      onClose() {controller?.abort();releasePreview();sources.length=0;},
      content(body, close) {
        const panel=body.closest('.sheet-panel');
        panel.classList.add('order-import-panel');
        body.classList.add('order-import');
        const find = selector => body.querySelector(selector);
        const footer = content => `<footer class="oi-footer entry-submit">${content}</footer>`;
        const isReady = r => !r.error && !r.duplicate && !r.skipOwnTransfer;
        // An explicit check acknowledges only the warning and account the user just saw.
        const warningKey = r => r.warning ? JSON.stringify([r.warning,r.accountId,r.date,r.amountMinor]) : true;
        function selection(r,i) {
          const choice=picked.get(rows[i]);
          return isReady(r) && (choice===undefined ? r.selected : !!choice && (!r.warning || choice===warningKey(r)));
        }
        function status(message) {
          const node=find('.oi-status');
          if (node) node.textContent=message;
        }
        function title(label) {
          panel.querySelector('.sheet-title').textContent=label;
        }
        function prepare() {
          preview=OrderImport.prepare(rows,defaults);
        }
        function sourcePage(message='') {
          releasePreview();
          const current=sources[source];
          const shield=Store.settings.hideAmount && sources.some(s=>s.text.trim());
          title('批量记账');
          body.innerHTML=`<div class="oi-source-choices">
            <button type="button" class="oi-source-card" data-pick="image">${UI.art('shopping')}<span><b>订单截图</b><small>可选择多张</small></span></button>
            <button type="button" class="oi-source-card" data-pick="text">${UI.art('book')}<span><b>账单文件</b><small>CSV / TXT</small></span></button></div>
            <input class="oi-image" type="file" accept="image/*" multiple hidden>
            <input class="oi-file" type="file" accept=".csv,.txt,.tsv,text/csv,text/plain,text/tab-separated-values" hidden>
            <p class="oi-privacy">截图在本机识别，核对后可一次记入多笔。</p>
            <div class="oi-source-label"><label for="order-source-text">订单原文</label>
            ${sources.length>1?`<select aria-label="选择原文">${sources.map((s,i)=>option(String(i),s.name,String(source))).join('')}</select><button class="text-action oi-remove" type="button">移除</button>`:`<small>${sources[source].name==='粘贴的文字'?'':esc(sources[source].name)}</small>`}</div>
            ${current.file?`<div class="oi-recover-tools"><button type="button" class="chip oi-see-img">查看原图与重识别</button><button type="button" class="text-action oi-manual">手工补一笔</button></div>
              ${/今天|昨天|昨日|前天|今日/.test(current.text)?`<label class="oi-shot-date">截图日期<input type="date" value="${esc(current.baseDate)}"><small>用于换算图中的「今天」「昨天」</small></label>`:''}`:''}
            <div class="oi-original"${shield?' hidden':''}><textarea id="order-source-text" aria-label="订单原文" rows="5" placeholder="粘贴订单、支付记录或账单文字&#10;例如：昨天 午饭 28 元">${shield?'':esc(sources[source].text)}</textarea></div>
            ${shield?'<button type="button" class="oi-reveal">显示并编辑原文</button>':''}
            <p class="oi-status" role="status"></p>
            ${footer('<button class="btn btn-primary btn-block oi-preview">核对订单</button>')}`;
          body.scrollTop=0;
          status(message || current.error || '');
          if(current.file) {
            find('.oi-see-img').onclick=()=>imagePage(current);
            find('.oi-manual').onclick=()=>editRow(null,current);
            const date=find('.oi-shot-date input');
            if(date)date.onchange=()=>{if(date.value){current.baseDate=date.value;dirtySource=true;}};
          }
          const input=find('textarea');
          input.oninput=()=>{sources[source].text=input.value;dirtySource=true;};
          const reveal=find('.oi-reveal');
          if(reveal)reveal.onclick=()=>{reveal.hidden=true;find('.oi-original').hidden=false;input.value=sources[source].text;input.focus();};
          const selector=find('.oi-source-label select');
          if(selector) selector.onchange=()=>{source=Number(selector.value);sourcePage();};
          const remove=find('.oi-remove');
          if(remove)remove.onclick=async()=>{
            if(!await UI.confirm({title:'移除这份原文？',msg:sources[source].name,okText:'移除',cancelText:'保留'}))return;
            sources.splice(source,1);
            source=Math.min(source,sources.length-1);
            if(!sources[source].text && sources.some(s=>s.text))source=sources.findIndex(s=>s.text);
            dirtySource=true;sourcePage();
          };
          body.querySelectorAll('[data-pick]').forEach(b=>b.onclick=()=>find(b.dataset.pick==='image'?'.oi-image':'.oi-file').click());
          find('.oi-image').onchange=e=>loadFiles([...e.target.files],true);
          find('.oi-file').onchange=e=>loadFiles([...e.target.files],false);
          find('.oi-preview').onclick=()=>reviewSource();
        }
        async function loadFiles(files, images) {
          if (busy || !files.length) return;
          busy=true;
          controller = new AbortController();
          const signal=controller.signal, failures=[];
          const action = images?'识别':'读取';
          for(const control of body.querySelectorAll('input,button,select,textarea'))control.disabled=true;
          let added=0;
          try {
            for (let i=0;i<files.length && !signal.aborted;i++) {
              const file=files[i];
              const lead=`正在${action} ${i+1}/${files.length} · ${file.name}`;
              status(lead);
              try {
                if (!images && file.size>5*1024*1024) throw new Error('请选择小于 5 MB 的文本文件');
                const text = images ? await OrderImage.read(file,{signal,onProgress:value=>{
                  if(signal.aborted)return;
                  const part=typeof value==='number'?Math.round(Math.min(1,Math.max(0,value))*100)+'%':String(value||'');
                  status(part?lead+' · '+part:lead);
                }}) : await readText(file);
                if (signal.aborted || !body.isConnected) return;
                if (!text?.trim()) throw new Error('未读到文字，可粘贴订单原文');
                if(text.includes('\0')) throw new Error('文件不是可读的账单文字');
                addSource({name:file.name,text,...(images?{file,baseDate:U.todayStr()}:{})});
                added++;
              } catch(e) {
                if(!signal.aborted) {
                  const message=file.name+' · '+(e.message||action+'失败');
                  failures.push(message);
                  if(images)addSource({name:file.name,file,text:'',baseDate:U.todayStr(),error:message});
                }
              }
            }
          } finally {busy=false;}
          if(signal.aborted || !body.isConnected)return;
          const failed=sources.findIndex(s=>s.error && failures.includes(s.error));
          if(failed>=0)source=failed;
          sourcePage(failures.join('\n'));
          if(added && !failures.length)await reviewSource();
        }
        function addSource(item) {
          if(sources.length===1&&!sources[0].file&&!sources[0].text.trim())sources.length=0;
          sources.push(item);source=sources.length-1;dirtySource=true;
        }
        async function imagePage(current) {
          releasePreview();
          title('核对截图');
          body.innerHTML=`<div class="oi-image-head"><button class="text-action oi-back">‹ 返回原文</button><small>${esc(current.name)}</small></div>
            <div class="oi-image-scroll"><div class="oi-image-stage"><img alt="订单截图原图"><div class="oi-box" hidden></div></div></div>
            <div class="oi-recover-tools"><button class="chip oi-select-box" aria-pressed="false" disabled>框选区域</button><button class="text-action oi-manual">手工补一笔</button></div>
            <p class="oi-status" role="status"></p>
            <div class="oi-output" hidden><label>本次识别文字<textarea rows="3"></textarea></label><small></small></div>
            ${footer('<button class="btn btn-primary oi-retry" disabled>重新识别整图</button>')}`;
          body.scrollTop=0;
          const img=find('.oi-image-stage img'),stage=find('.oi-image-stage'),box=find('.oi-box');
          const toggle=find('.oi-select-box'),retry=find('.oi-retry'),back=find('.oi-back'),out=find('.oi-output');
          let anchor,region,cropping=false,proposed,localController;
          function leave() {
            localController?.abort();
            busy=false;
            sourcePage();
          }
          back.onclick=leave;
          find('.oi-manual').onclick=()=>{releasePreview();editRow(null,current);};
          function resetResult() {
            proposed=null;out.hidden=true;out.querySelector('textarea').value='';
            retry.textContent=cropping?'识别选中区域':'重新识别整图';
            retry.disabled=!img.naturalWidth || (cropping&&!region);
          }
          toggle.onclick=()=>{
            cropping=!cropping;region=null;anchor=null;box.hidden=true;
            stage.classList.toggle('oi-drawing',cropping);
            toggle.setAttribute('aria-pressed',String(cropping));
            toggle.textContent=cropping?'取消框选':'框选区域';
            status(cropping?'在图片上拖出范围，尽量包含日期、商户和实付金额。':'');
            resetResult();
          };
          const point=e=>{
            const rect=stage.getBoundingClientRect();
            return {x:Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width)),
              y:Math.max(0,Math.min(1,(e.clientY-rect.top)/rect.height))};
          };
          function draw(e) {
            const p=point(e);
            region={x:Math.min(anchor.x,p.x),y:Math.min(anchor.y,p.y),
              w:Math.abs(anchor.x-p.x),h:Math.abs(anchor.y-p.y)};
            Object.assign(box.style,{left:region.x*100+'%',top:region.y*100+'%',width:region.w*100+'%',height:region.h*100+'%'});
            box.hidden=false;
          }
          stage.onpointerdown=e=>{
            if(!cropping || busy || !e.isPrimary || e.button!==0)return;
            resetResult();anchor=point(e);stage.setPointerCapture(e.pointerId);draw(e);
          };
          stage.onpointermove=e=>{if(anchor&&e.isPrimary)draw(e);};
          stage.onpointerup=e=>{
            if(!anchor || !e.isPrimary)return;
            draw(e);anchor=null;
            if(region.w*stage.clientWidth<8 || region.h*stage.clientHeight<8){
              region=null;box.hidden=true;status('请拖出包含文字的范围。');
            } else status('可以重新拖动调整范围。');
            resetResult();
          };
          stage.onpointercancel=()=>{if(anchor){region=null;anchor=null;box.hidden=true;resetResult();}};
          retry.onclick=async()=>{
            if(busy)return;
            if(proposed) {
              const text=out.querySelector('textarea').value.trim();
              if(!text){status('请保留要核对的文字，或返回手工补录。');return;}
              if(proposed.region)addSource({file:proposed.file,name:'局部 · '+current.name,text,baseDate:current.baseDate,cropped:true});
              else {current.text=text;current.error='';dirtySource=true;}
              sourcePage();
              await reviewSource();
              return;
            }
            busy=true;retry.disabled=toggle.disabled=find('.oi-manual').disabled=true;
            localController=new AbortController();controller=localController;
            const signal=localController.signal;
            const selected=cropping && region;
            try {
              let file=current.file;
              if(selected) {
                const sw=Math.max(1,Math.round(selected.w*img.naturalWidth)),sh=Math.max(1,Math.round(selected.h*img.naturalHeight));
                const scale=Math.min(1,Math.sqrt(8000000/(sw*sh)),12000/Math.max(sw,sh));
                const canvas=document.createElement('canvas');
                canvas.width=Math.max(1,Math.round(sw*scale));canvas.height=Math.max(1,Math.round(sh*scale));
                try {
                  canvas.getContext('2d').drawImage(img,selected.x*img.naturalWidth,selected.y*img.naturalHeight,sw,sh,0,0,canvas.width,canvas.height);
                  file=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
                } finally { canvas.width=canvas.height=0; }
                if(!file)throw new Error('这块区域暂时无法截取，请缩小范围再试。');
              }
              if(signal.aborted)return;
              status('正在重新识别…');
              const text=await OrderImage.read(file,{signal,enhanced:true,onProgress:v=>{
                if(!signal.aborted)status(typeof v==='number'?'正在重新识别 '+Math.round(v*100)+'%':String(v));
              }});
              if(signal.aborted || !stage.isConnected)return;
              if(!text?.trim())throw new Error('这个范围没有读到文字。可以重新框选或手工补一笔。');
              out.hidden=false;out.querySelector('textarea').value=text;
              out.querySelector('small').textContent=selected?'局部订单会单独列出，默认不勾选。原图中已有这笔时，只保留正确的一笔。':'采用后会更新这张截图的原文。';
              proposed={region:selected,file};
              status('');retry.textContent=selected?'加入局部结果':'采用识别结果';
              out.scrollIntoView({block:'nearest'});
            } catch(e) {if(!signal.aborted)status(e.message || '重试失败，可手工补录。');}
            finally {
              if(!signal.aborted && stage.isConnected) {
                busy=false;retry.disabled=toggle.disabled=find('.oi-manual').disabled=false;
              }
            }
          };
          img.onload=()=>{toggle.disabled=retry.disabled=false;};
          img.onerror=()=>status('这张图无法预览，可返回修改原文，或手工补一笔。');
          previewUrl=URL.createObjectURL(current.file);img.src=previewUrl;
        }
        async function reviewSource() {
          if(busy)return;
          if(dirtySource) {
            const changed=s=>s.parsedText!==s.text || s.parsedDate!==s.baseDate;
            if(sources.some(s=>changed(s)&&s.result?.rows.some(r=>r.amended)) &&
              !await UI.confirm({title:'用新原文重新识别？',msg:'改过原文或截图日期的文件将重新生成订单。其他文件保留之前的修改。',okText:'重新核对',cancelText:'继续改原文'}))return;
            try {
              for(const s of sources) {
                if(!s.result || changed(s)) {
                  s.result=s.file?OrderImport.parseImage(s.text,s.baseDate):OrderImport.parse(s.text,U.todayStr());
                  if(s.cropped)for(const row of s.result.rows) {
                    row.selected=false;
                    row.warning=[row.warning,'局部结果，请与原图核对后择一勾选'].filter(Boolean).join(' · ');
                  }
                  s.parsedText=s.text;s.parsedDate=s.baseDate;
                }
              }
              const candidates=sources.flatMap(s=>[...s.result.rows,...(s.manual||[])]);
              const omissions=sources.flatMap(s=>s.result.skipped);
              if(!candidates.length && sources[source].file) {
                status(omissions[0]?.reason || '没有找到可核对的订单。可以查看原图、框选实付金额附近的文字，或手工补一笔。');
                return;
              }
              if(!candidates.length && !omissions.length){status('请先选择文件或粘贴含日期、金额的订单文字。');return;}
              // Validate the combined batch before replacing an earlier review, including the row limit.
              OrderImport.prepare(candidates,defaults);
              rows=candidates;skipped=omissions;limit=pageSize;
              picked=new Map(rows.filter(r=>picked.has(r)).map(r=>[r,picked.get(r)]));
              dirtySource=false;returnScroll=0;
            } catch(e){status(e.message||'原文无法识别');return;}
          }
          reviewPage();
        }
        function rowHtml(r,i) {
          const state=r.duplicate?'疑似重复':r.error||r.warning||'';
          const note = Store.settings.hideAmount ? r.note.replace(/[¥￥$€£]\s*[\d.,]+|[\d.,]+\s*(?:元|块|人民币)/g,'••••') : r.note;
          const label=note || Store.category(r.categoryId)?.name || '未填写摘要';
          const date=[r.date||'日期待补',r.statementTime].filter(Boolean).join(' ');
          const meta=[date, Store.account(r.accountId)?.name, Store.category(r.categoryId)?.name].filter(Boolean).join(' · ');
          const use=r.skipOwnTransfer?'own':'expense';
          const purpose=r.wechatTransferExpense && r.type==='out' ? `<label class="oi-purpose"><span>转账用途</span>
            <select data-purpose="${i}" aria-label="第 ${i+1} 笔微信转账用途">
              ${option('expense','按消费记',use)}${option('own','本人账户互转，本次跳过',use)}
            </select></label>${r.skipOwnTransfer?'<small class="oi-own-help">要登记这笔互转，可到「记一笔 → 转账/还款」选择转出和转入账户。</small>':''}` : '';
          return `<div class="oi-row${r.duplicate?' oi-duplicate':''}${r.skipOwnTransfer?' oi-own':''}">
            <label class="oi-check"><input type="checkbox" data-index="${i}" aria-label="选择第 ${i+1} 笔"${selection(r,i)?' checked':''}${isReady(r)?'':' disabled'}></label>
            <button class="oi-detail" data-edit="${i}" aria-label="修改第 ${i+1} 笔">
              <span class="oi-item-text"><b>${esc(label)}</b><small>${esc(meta)}</small>${state?`<small class="oi-reason">${esc(state)}</small>`:''}</span>
              <span class="oi-item-amount ${r.skipOwnTransfer?'':r.type==='in'?'money-in':'money-out'}">${r.amountMinor>0?(r.type==='in'?'+':'−')+money(r.amountMinor):'待补金额'}</span><i aria-hidden="true">›</i></button>${purpose}</div>`;
        }
        function summary() {
          const chosen=preview.filter(selection);
          const total=t=>chosen.filter(r=>r.type===t).reduce((sum,r)=>sum+r.amountMinor,0);
          const out=total('out'),inc=total('in');
          const totals=[out?'支出 '+money(out):'',inc?'收入 '+money(inc):''].filter(Boolean);
          find('.oi-totals').textContent=totals.join(' · ') || '尚未选择';
          const submit=find('.oi-commit');
          submit.textContent='记入 '+chosen.length+' 笔';
          submit.disabled=!chosen.length || committed;
          const selectable=preview.map((r,i)=>({r,i})).filter(({r})=>isReady(r)&&!r.warning);
          const toggle=find('.oi-select');
          toggle.disabled=!selectable.length;
          toggle.textContent=chosen.length?'清空选择':'选择可直接入账项';
          if(chosen.length)toggle.disabled=false;
        }
        function reviewPage(focusIndex) {
          prepare();
          title('核对订单');
          const images=sources.filter(s=>s.file);
          const missingImage=images.find(s=>!s.result?.rows.length && !s.manual?.length);
          body.innerHTML=`<header class="oi-review-head"><div>${UI.art('book')}<b>识别到 ${preview.length} 笔</b></div><button class="text-action oi-origin">查看原文 ›</button></header>
            ${missingImage?'<button class="oi-missing-image text-action">部分截图没有生成账单，查看原图 ›</button>':''}
            ${rows.length?`<div class="oi-defaults"><label>默认账本<select class="oi-book">${books.map(b=>option(b.id,b.name,defaults.bookId)).join('')}</select></label>
            <label>默认账户<select class="oi-account">${accounts.map(a=>option(a.id,a.name,defaults.accountId)).join('')}</select></label></div>`:''}
            ${images.some(s=>/余\s*额/.test(s.text))?'<p class="oi-privacy">请确认这份流水对应的银行卡或支付账户。</p>':''}
            ${images.some(s=>/昨天|昨日|今天|今日|前天/.test(s.text))?'<button class="text-action oi-review-date">核对截图日期 ›</button>':''}
            ${Store.trip(Store.settings.activeTripId) && rows.length?'<p class="oi-privacy">本次导入计入个人收支。出差垫付请在「记一笔」登记。</p>':''}
            ${rows.some(r=>!r.date)?`<div class="oi-missing"><label>补齐缺失日期<input class="oi-fill-date" type="date" value="${U.todayStr()}"></label><button class="chip oi-fill">应用到 ${rows.filter(r=>!r.date).length} 笔</button></div>`:''}
            ${rows.length?'<div class="oi-list-label"><span>订单明细</span><button class="text-action oi-select"></button></div>':''}
            <div class="oi-list">${preview.slice(0,limit).map(rowHtml).join('')}</div>
            ${limit<rows.length?`<button class="oi-more text-action">再看 ${Math.min(pageSize,rows.length-limit)} 笔</button>`:''}
            ${skipped.length?`<details class="oi-skipped"><summary>已跳过 ${skipped.length} 项</summary><div></div></details>`:''}
            <p class="oi-status" role="status"></p>
            ${rows.length?footer('<span class="oi-totals" aria-live="polite"></span><button class="btn btn-primary oi-commit"></button>'):''}`;
          body.scrollTop=returnScroll;
          find('.oi-origin').onclick=()=>{returnScroll=body.scrollTop;sourcePage();};
          if(missingImage)find('.oi-missing-image').onclick=()=>{source=sources.indexOf(missingImage);sourcePage();};
          const checkDate=find('.oi-review-date');
          if(checkDate)checkDate.onclick=()=>{
            source=sources.findIndex(s=>s.file && /昨天|昨日|今天|今日|前天/.test(s.text));sourcePage();
            find('.oi-shot-date input')?.focus();
          };
          const omitted=find('.oi-skipped');
          if(omitted)omitted.ontoggle=()=>{
            if(omitted.open && !omitted.querySelector('dl')){
              const dl=document.createElement('dl');
              for(const s of skipped){ const reason=document.createElement('dt'), original=document.createElement('dd');
                reason.textContent=s.reason;original.textContent=Store.settings.hideAmount?'原文已隐藏':s.text;
                dl.append(reason,original); }
              omitted.querySelector('div').append(dl);
            }
          };
          if(!rows.length){status('当前原文没有可记入的普通收支。');return;}
          for(const [cls,key] of [['.oi-book','bookId'],['.oi-account','accountId']]){
            find(cls).onchange=e=>{defaults[key]=e.target.value;returnScroll=body.scrollTop;reviewPage();};
          }
          const fill=find('.oi-fill');
          if(fill)fill.onclick=()=>{
            const date=find('.oi-fill-date').value;
            if(!/^\d{4}-\d{2}-\d{2}$/.test(date)){status('请先选择日期。');return;}
            rows.forEach(r=>{if(!r.date){r.date=date;r.amended=true;if(!r.warning)picked.set(r,true);}});
            returnScroll=body.scrollTop;reviewPage();
          };
          find('.oi-select').onclick=()=>{
            const clear=preview.some(selection);
            preview.forEach((r,i)=>picked.set(rows[i],!clear&&isReady(r)&&!r.warning));
            body.querySelectorAll('[data-index]').forEach(el=>el.checked=selection(preview[el.dataset.index],Number(el.dataset.index)));
            summary();
          };
          find('.oi-list').onchange=e=>{
            if(e.target.matches('[data-purpose]')){
              const i=Number(e.target.dataset.purpose),raw=rows[i];
              raw.skipOwnTransfer=e.target.value==='own';
              raw.amended=true;
              picked.delete(raw);
              returnScroll=body.scrollTop;
              reviewPage();
              find('[data-purpose="'+i+'"]')?.focus({preventScroll:true});
              return;
            }
            if(e.target.matches('[data-index]')){
              const i=Number(e.target.dataset.index);
              picked.set(rows[i],e.target.checked && warningKey(preview[i]));summary();
            }
          };
          find('.oi-list').onclick=e=>{
            const b=e.target.closest('[data-edit]');if(b){returnScroll=body.scrollTop;editRow(Number(b.dataset.edit));}
          };
          const more=find('.oi-more');
          if(more)more.onclick=()=>{const previous=limit;limit+=pageSize;returnScroll=body.scrollTop;reviewPage(previous);};
          find('.oi-commit').onclick=save;
          summary();
          if(focusIndex!=null)find('[data-edit="'+focusIndex+'"]')?.focus({preventScroll:true});
        }
        function editRow(i,manualSource) {
          const raw=manualSource?{type:'out',note:'',date:'',amountMinor:0,accountId:'',bookId:'',selected:true}:rows[i];
          const r=manualSource?raw:preview[i];
          title(manualSource?'手工补一笔':'修改第 '+(i+1)+' 笔');
          body.innerHTML=`<form class="oi-editor">
            <div class="oi-editor-pair"><label>收支类型<select name="type">${option('out','支出',r.type)}${option('in','收入',r.type)}</select></label>
            <label>金额（元）<input name="amount" type="${Store.settings.hideAmount?'password':'text'}" inputmode="decimal" required value="${r.amountMinor>0?esc(Store.fmtMinor(r.amountMinor)):''}"></label></div>
            <label>摘要<input name="note" value="${esc(r.note)}"></label>
            <div class="oi-editor-pair"><label>日期<input name="date" type="date" required value="${esc(r.date)}"></label>
            <label>分类<select name="category"></select></label></div>
            <div class="oi-editor-pair"><label>入账账本<select name="book">${option('','跟随默认账本',raw.bookId||'')}${books.map(b=>option(b.id,b.name,raw.bookId)).join('')}</select></label>
            <label>入账账户<select name="account"></select></label></div>
            <p class="oi-status" role="status"></p>${footer('<button type="button" class="btn btn-ghost oi-cancel-edit">取消</button><button class="btn btn-primary">'+(manualSource?'加入核对清单':'应用修改')+'</button>')}</form>`;
          const f=find('form'),fields=f.elements;
          const resetOptions=(category,account)=>{
            const type=fields.type.value;
            const categories=Store.categories(type).filter(c=>!Store.catRoot(c.id)?.archived);
            fields.category.innerHTML=option('','选择分类',category||'')+categories.map(c=>option(c.id,categoryName(c.id),category)).join('');
            fields.account.innerHTML=option('','跟随默认账户',account||'')+accounts.filter(a=>type==='out'||a.type!=='liability').map(a=>option(a.id,a.name,account)).join('');
          };
          resetOptions(r.categoryId,raw.accountId);
          fields.type.onchange=()=>resetOptions('',fields.account.value);
          find('.oi-cancel-edit').onclick=()=>manualSource?sourcePage():reviewPage(i);
          if(r.warning || r.error || r.duplicate)status(r.error || r.warning || '与已有流水或其他订单重复。');
          body.scrollTop=0;
          f.onsubmit=async e=>{
            e.preventDefault();
            const minor=Store.parseAmount(fields.amount.value);
            if(!minor){status('请输入大于零且最多两位小数的金额。');fields.amount.focus();return;}
            if(!fields.category.value){status('请选择分类。');fields.category.focus();return;}
            const next={...raw,type:fields.type.value,date:fields.date.value,note:fields.note.value.trim(),amountMinor:minor,
              categoryId:fields.category.value,accountId:fields.account.value,bookId:fields.book.value};
            const check=OrderImport.prepare([next],defaults)[0];
            if(check.error){status(check.error);return;}
            if(manualSource){
              (manualSource.manual ||= []).push(next);
              dirtySource=true;sourcePage();await reviewSource();
            } else {
              Object.assign(raw,next,{amended:true});
              if(raw.type!=='out')delete raw.skipOwnTransfer;
              picked.set(raw,!check.duplicate && warningKey(r));
              reviewPage(i);
            }
          };
        }
        async function save() {
          if(busy || committed)return;
          const chosen=preview.filter(selection);
          if(!chosen.length)return;
          busy=true;
          try {
            const warnings=OrderImport.budgetWarnings(chosen);
            const msg=[find('.oi-totals').textContent, ...warnings].join('\n');
            if(!await UI.confirm({title:'确认记入 '+chosen.length+' 笔？',msg,okText:'确认记账',cancelText:'继续核对'}))return;
            const result=OrderImport.commit(chosen,defaults);
            if(!result.added){prepare();reviewPage();status('这些订单已记过，请核对重复项。');return;}
            committed=true;
            close();
            UI.toast('已记入 '+result.added+' 笔'+(result.duplicates?'，跳过 '+result.duplicates+' 笔重复订单':''));
          }catch(e){status(e.message||'保存失败，请重试');}
          finally{busy=false;}
        }
        sourcePage();
      }
    });
  }
  return {open};
})();
