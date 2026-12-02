'use strict';

const OrderImport = (() => {
  const maxRows = 1000;
  const clean = value => String(value ?? '').trim().normalize('NFKC');
  const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value) && U.dateStr(U.parseDate(value)) === value;
  const datePattern = /(?:\d{4}[-./年]\d{1,2}[-./月]\d{1,2}(?:日|号)?|\d{1,2}月\d{1,2}[日号]|今天|昨天|前天)/;
  const foreign = /[$€£₩]|(?:美|新加坡|港|澳|加|日|欧|韩)元|美金|新币|港币|新台币|泰铢|林吉特|外币|\b(?:USD|SGD|EUR|GBP|JPY|HKD|AUD|CAD|KRW|TWD|THB|MYR)\b/i;
  const cancelled = /未付款|未支付|待(?:付款|支付)|等待付款|等待支付|交易关闭|订单关闭|已关闭|撤销|已取消|交易取消|订单取消|支付失败|交易失败|退款|已全额退|已退回|支付已退|待买家付款/;
  const special = /转账|转入|转出|提现|充值|还款|还信用卡|还白条|垫付|报销|代垫|借款|换汇|还贷|\b(?:transfer|advance|reimbursement)\b/i;
  const paid = /(?:实(?:付(?:款|金额)?|际(?:支付|付款|扣款))|支付金额|付款金额|实际收款|实收(?:金额)?)/;
  const amountPattern = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
  const moneyToken = new RegExp('(?:[¥￥]\\s*(' + amountPattern + ')(?!\\d|[.,]\\d)|(?<![\\d.,])(' + amountPattern + ')\\s*元)','g');
  const paidToken = new RegExp(paid.source + '\\s*[:：]?\\s*[¥￥]?\\s*(' + amountPattern + ')(?!\\d|[.,]\\d)','g');
  const finalPriceLine = new RegExp('^(?:'+paid.source+'|合计|总计)');
  const receiptId = /(?:订单(?:编号|号码|号)|交易(?:单号|订单号|流水号)|商户单号)\s*[:：#]?\s*([a-zA-Z0-9][a-zA-Z0-9_-]{4,100})/;
  const genericStatus = /^(?:(?:交易|订单|支付|付款|收款)?(?:已?完成|成功)|已(?:到账|入账|付款|支付|收款|发货|收货)|买家已付款|商家已收款|待收货|待发货|待评价)$/;
  const pendingStatus = /待结算|支付中|处理中|待确认/;
  const accountField = /(?:支付|付款|收款|收\/付款)(?:方式|账户)\s*[:：]?\s*(.{1,80}?)(?=\s+(?:订单|交易|实付|合计|已完成|支付成功)|$)/;
  const metadataLine = /^(?:(?:付款|支付|收款|收\/付款)(?:方式|账户|时间|日期)|(?:订单|交易)(?:时间|日期|编号|单号|流水号|状态))/;

  function getDate(text, today) {
    const token = clean(text).match(datePattern)?.[0];
    if (!token) return {date:''};
    const shift = {今天:0,昨天:-1,前天:-2}[token];
    if (shift != null) return {date:U.addDays(today,shift)};
    const nums = token.match(/\d+/g);
    const withYear = nums.length === 3;
    if (!withYear) nums.unshift(today.slice(0,4));
    const date = nums[0] + '-' + U.pad(+nums[1]) + '-' + U.pad(+nums[2]);
    if (!validDate(date)) return {date:'',warning:'原日期无效，请核对'};
    return {date,warning:withYear?'':'日期缺少年份，请核对'};
  }

  function ignoredReason(text) {
    if (cancelled.test(text) || /(?:^|\s)取消(?:\s|$)/.test(text)) return '未支付、已取消或退款';
    if (special.test(text)) return '资金往来需在转账或出差入口登记';
    if (foreign.test(text)) return '请先核对外币的人民币实付额';
    return '';
  }

  function categoryFor(note, type, supplied, parent) {
    const list = Store.categories(type).filter(c => !Store.catRoot(c.id)?.archived);
    if (supplied) {
      const c = list.find(c => c.name === supplied && (!parent || c.name === parent || Store.catRoot(c.id)?.name === parent));
      if (c) return c.id;
    }
    const match = list.filter(c => note.includes(c.name)).sort((a,b)=>b.name.length-a.name.length)[0];
    if (match) return match.id;
    const aliases = type === 'in' ? [['家教','兼职'],['薪水','工资']] :
      [['午饭','午餐'],['晚饭','晚餐'],['早饭','早餐'],['奶茶|咖啡|买菜|菜场|食堂','餐饮'],['收纳|日用','日用品'],['京东|淘宝|拼多多','购物'],['地铁|公交','公交地铁']];
    const name = aliases.find(([words])=>words.split('|').some(word=>note.includes(word)))?.[1];
    return (list.find(c=>c.name===name) || list.find(c=>c.name===(type==='in'?'其他收入':'其他支出')))?.id || '';
  }

  function normalize(order, today) {
    const date = getDate(order.date,today);
    const note = String(order.note ?? '').trim().slice(0,256);
    const type = {out:'out',in:'in',支出:'out',收入:'in',消费:'out',付款:'out',收款:'in'}[order.type];
    const amountText = clean(order.amount).replace(/^(?:人民币|CNY\b|RMB\b|[¥￥])\s*/i,'');
    const amountMinor = Store.parseAmount(amountText.replace(/^[+-]/,'').replace(/\s*元$/,''));
    const account = clean(order.account);
    const accountAlias = {'零钱':'微信零钱','支付宝余额':'支付宝','京东白条':'白条'}[account];
    const accounts = Store.accounts(true);
    const accountId = account && (accounts.find(a => a.name === account) || accounts.find(a => a.name === accountAlias))?.id;
    const book = clean(order.book);
    const bookId = book && Store.books().find(b=>b.name===book)?.id;
    const status=clean(order.status);
    const warnings = [date.warning, order.uncertain && '请核对原文', status && !genericStatus.test(status) && '请核对支付状态', !type && '请核对收支类型',
      account && !accountId && '原支付账户未匹配', book && !bookId && '原账本未匹配'].filter(Boolean);
    const id = clean(order.orderId).replace(/^['’]/,'');
    const categoryId = categoryFor(note,type || 'out',clean(order.category),clean(order.parent));
    // Keep the source identity stable if the user corrects an extracted amount, note or date.
    const sourceKey = /^[\w-]{5,100}$/.test(id) ? 'order:'+id :
      date.date && amountMinor ? 'line:'+JSON.stringify([date.date,type||'out',amountMinor,note,account,book,order.category || '']) : '';
    return {date:date.date,note,type:type || 'out',amountMinor,categoryId,accountId:accountId || '',bookId:bookId || '',
      paymentChannel:clean(order.paymentChannel).slice(0,20), sourceKey,warning:warnings.join(' · '),selected:!warnings.length};
  }

  function fromOrders(orders, defaultDate = U.todayStr()) {
    if (!Array.isArray(orders) || orders.length>maxRows) throw new Error('一次最多核对 '+maxRows+' 笔，请分批导入');
    const rows=[], skipped=[];
    for (const raw of orders) {
      if (!raw || typeof raw !== 'object') continue;
      const note = clean(raw.note), status=clean(raw.status);
      const reason = raw.skipReason || ignoredReason([note,status,raw.type,raw.currency,raw.amount].filter(Boolean).join(' ')) ||
        (['不计收支','不计入收支','/','中性'].includes(raw.type) ? '该条不计个人收支' : '');
      if (reason) skipped.push({text:(note || status || clean(raw.type)).slice(0,180),reason});
      else rows.push(normalize(raw,defaultDate));
    }
    return {rows,skipped};
  }

  // RFC-style quoting also covers exported notes with commas, quotes or embedded newlines.
  function table(text, delimiter) {
    const rows=[], row=[];
    let field='',quoted=false;
    for (let i=0;i<text.length;i++) {
      const char=text[i];
      if (char==='"' && (quoted || !field)) {
        if (quoted && text[i+1]==='"') {field+='"';i++;}
        else quoted=!quoted;
      } else if (!quoted && (char===delimiter || char==='\n')) {
        row.push(field);field='';
        if (char==='\n') {rows.push(row.splice(0));}
      } else field+=char;
    }
    if (quoted) throw new Error('CSV 引号不完整，请检查文件');
    row.push(field);rows.push(row);
    return rows;
  }

  const columns = {
    amount:['实付金额','实付金额(元)','实付款','实付','实付(元)','实际支付','实收金额','金额','金额(元)','交易金额','交易金额(元)','收支金额'],
    date:['日期','交易时间','支付时间','付款时间','交易日期','下单时间','订单时间','创建时间','时间'],
    direction:['收/支','收支类型','收支方向','收支','类型'], kind:['交易类型','交易分类'],
    note:['备注'], product:['商品说明','商品','商品名称','商品描述','订单描述','项目','名称'],
    merchant:['交易对方','商户名称','商家名称','店铺','商家'], status:['当前状态','交易状态','订单状态','状态'],
    account:['账户','支付方式','收/付款方式','付款方式','收付款方式'], book:['账本'], parent:['一级分类'], category:['二级分类','分类'],
    orderId:['交易单号','交易订单号','交易流水号','订单号','订单编号','商户单号'], paymentChannel:['支付渠道'],
    trip:['出差行程'], wageMonth:['工资归属月份'], wageProject:['工资项目'], currency:['币种','货币']
  };
  function parseTable(text) {
    const lines=text.split('\n');
    const index=lines.findIndex(line=>/[,\t，]/.test(line) && /日期|时间/.test(line) && /金额|实付|原价/.test(line));
    if (index===-1) return null;
    const delim=lines[index].includes('\t') ? '\t' : lines[index].includes(',') ? ',' : '，';
    const [header,...records]=table(lines.slice(index).join('\n'),delim);
    const names=header.map(s=>clean(s).replace(/\s/g,''));
    const idx=Object.fromEntries(Object.entries(columns).map(([key,labels])=>[key,labels.map(s=>names.indexOf(s)).find(n=>n>=0) ?? -1]));
    if (idx.amount<0 || idx.date<0) throw new Error('请使用包含日期和实付金额的订单明细表');
    const own = idx.book>=0 && idx.parent>=0 && names.includes('工资归属月份');
    const orders=[];
    for (const values of records) {
      if (!values.some(s=>s.trim())) continue;
      const get=k=>{
        const value=String(values[idx[k]] || '').trim();
        return own ? value.replace(/^'(?=\s*[=+@-]|[\t\r\n])/,'') : value;
      };
      if (!get('date') && !get('amount')) continue;
      const kind=get('kind'), direction=get('direction'), product=get('product'), merchant=get('merchant');
      const note=get('note');
      const label=own ? note : [merchant,product].filter((v,i,a)=>v && v!=='/' && a.indexOf(v)===i).join(' · ') || (note==='/' ? '' : note);
      const status=get('status'), amount=get('amount');
      const skipReason=ignoredReason([kind,status,direction,amount,get('currency')].join(' ')) ||
        (get('trip') || get('wageMonth') || get('wageProject') || (own && (get('category')==='手续费' && /^转账手续费/.test(note))) ? '请通过原功能登记关联流水' : '');
      orders.push({date:get('date'),type:direction || (amount.startsWith('-')?'out':amount.startsWith('+')?'in':undefined),
        amount,note:label,account:get('account'),book:get('book'),category:get('category') || get('parent'),parent:get('parent'),
        status,orderId:get('orderId'),paymentChannel:get('paymentChannel'),currency:get('currency'),skipReason});
    }
    return orders;
  }

  function amounts(text) {
    const actual=[...text.matchAll(paidToken)].map(m=>m[1]);
    if (actual.length) return {amount:actual[0],uncertain:new Set(actual).size>1};
    const values=[...text.matchAll(moneyToken)].map(m=>m[1] || m[2]);
    const trailing=text.replace(receiptId,'').replace(datePattern,'').replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g,'')
      .match(/(?:^|[\s:])([+-]?\d+(?:\.\d{1,2})?)\s*$/);
    const amount=values[0] || trailing?.[1] || '';
    return {amount,uncertain:new Set(values).size>1 || /原价|划线价|优惠|预计|应付|待确认|下单成功/.test(text)};
  }

  function freeText(text,today) {
    const orders=[];
    const lines=text.split('\n').map(clean);
    // A receipt may print several item prices before a separate final payment line.
    // Keep them together, while allowing an ordinary pasted list to contain one entry per line.
    const finalPriceAhead=new Array(lines.length);
    let ahead=false;
    for (let i=lines.length-1;i>=0;i--) {
      const line=lines[i];
      if (!line || datePattern.test(line)) ahead=false;
      finalPriceAhead[i]=ahead;
      if (finalPriceLine.test(line)) ahead=true;
    }
    let sharedDate='',block=[],haveMoney=false,haveFinalPrice=false;
    function flush() {
      const content=block.join(' ').trim();
      block=[];haveMoney=false;haveFinalPrice=false;
      if (!content) return;
      const measured=amounts(content), token=content.match(datePattern)?.[0];
      const reason=ignoredReason(content);
      if (!measured.amount && !reason && !paid.test(content)) {
        if (content.replace(datePattern,'').trim()) orders.push({note:content,skipReason:'没有找到订单实付金额'});
        return;
      }
      const note=content.replace(accountField,'').replace(receiptId,'').replace(/(?:支付|付款|交易)(?:时间|日期)\s*[:：]?/g,'').replace(datePattern,'').replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g,'')
        .replace(paidToken,' ').replace(moneyToken,' ').replace(/交易成功|已支付|支付成功|订单已完成|已完成|待发货|待收货|待评价/g,' ')
        .replace(/(?:原价|优惠价|(?:共|合计)\s*\d+\s*件|实付(?:款)?|合计)\s*(?:[:：])?/g,' ')
        .replace(/(?:^|\s)[+-]?\d+(?:\.\d{1,2})?\s*$/,'').replace(/[\t ]+/g,' ').trim();
      const income=/收入|收款|实收|到账|薪资|工资|兼职收入|\+\s*[¥￥]?\s*\d/.test(content) &&
        !/实付|实际支付|实际付款|付款金额|支付金额/.test(content);
      const ambiguous=pendingStatus.test(content) || /已下单|(?:预计|应付)(?:金额)?/.test(content) && !paid.test(content);
      const named=Store.accounts(true).filter(a=>content.includes(a.name));
      const account=content.match(accountField)?.[1] || (named.length===1 ? named[0].name : /京东白条|白条支付/.test(content)?'京东白条':'');
      orders.push({date:token || sharedDate,type:income?'in':'out',amount:measured.amount,note:note || '订单',
        account,orderId:content.match(receiptId)?.[1],uncertain:measured.uncertain || ambiguous || named.length>1 || (!note && !reason),skipReason:reason});
    }
    for (const [index,line] of lines.entries()) {
      if (!line) {flush();continue;}
      if (/^(?:总支出|总收入|支出总额|收入总额|本[页月年](?:合计|收入|支出)|合计(?:收入|支出)|共\s*\d+\s*笔)/.test(line)) continue;
      if (/^(?:(?:全部订单|我的订单|待付款|待发货|待收货|待评价|退款\/售后|搜索订单|申请售后|删除订单|再次购买|查看物流|联系商家|申请退款|更多|评价|确认收货)\s*){2,}$/.test(line) ||
          /^(?:全部订单|我的订单|申请售后|删除订单|再次购买|查看物流|联系商家|申请退款|更多|确认收货)$/.test(line)) continue;
      const date=line.match(datePattern)?.[0], bareDate=date && !line.replace(date,'').replace(/\d{1,2}:\d{2}(?::\d{2})?/,'').trim();
      if (bareDate) {if (haveMoney) flush();sharedDate=date;continue;}
      const hasMoney=!!amounts(line).amount;
      const standalone=hasMoney && !/^(?:[¥￥+\-\d]|实付|实际支付|合计|总计|优惠|原价|共\s*\d+件)/.test(line);
      const nextItem=standalone || !hasMoney && !receiptId.test(line) && !cancelled.test(line) && !genericStatus.test(line) && !pendingStatus.test(line) && !paid.test(line);
      if (haveMoney && !metadataLine.test(line) && (date || nextItem && (haveFinalPrice || !finalPriceAhead[index]))) flush();
      block.push(line);haveMoney=haveMoney || hasMoney;haveFinalPrice=haveFinalPrice || paid.test(line);
    }
    flush();
    return fromOrders(orders,today);
  }

  function parse(input,defaultDate=U.todayStr()) {
    const text=String(input ?? '').replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n').trim();
    if (text.length>2_000_000) throw new Error('订单文本过长，请分批导入');
    const tabular=parseTable(text);
    return tabular ? fromOrders(tabular,defaultDate) : freeText(text,defaultDate);
  }

  function signature(t) {
    const note=clean(t.note).replace(/\s+/g,' ').toLowerCase();
    return JSON.stringify([t.bookId,t.accountId,t.date,t.type,t.amountMinor,note,note?'':t.categoryId]);
  }

  function prepare(rows,defaults={}) {
    if (!Array.isArray(rows) || rows.length>maxRows) throw new Error('一次最多核对 '+maxRows+' 笔，请分批导入');
    const seenKeys=new Set(), seenAny=new Set(), seenWithoutOrder=new Set();
    function remember(t,key) {
      if (key) seenKeys.add(key);
      const shape=signature(t);
      seenAny.add(shape);
      if (typeof key!=='string' || !key.startsWith('order:')) seenWithoutOrder.add(shape);
    }
    for (const t of Store.data.transactions) if (t.type==='out' || t.type==='in') remember(t,t.importSourceKey);
    return rows.map(input=>{
      const row={...input};
      row.bookId=row.bookId || defaults.bookId || '';
      row.accountId=row.accountId || defaults.accountId || '';
      const account=Store.account(row.accountId), book=Store.book(row.bookId), cat=Store.category(row.categoryId);
      if (!row.categoryId) row.categoryId=categoryFor(row.note || '',row.type);
      const chosen=cat || Store.category(row.categoryId);
      row.error=!validDate(row.date)?'请填写有效日期':
        !Number.isSafeInteger(row.amountMinor) || row.amountMinor<=0?'请填写有效金额':
        !['in','out'].includes(row.type)?'请选择普通收入或支出':
        !book || book.archived?'请选择可用账本':
        !account || account.archived?'请选择可用账户':
        row.type==='in' && account.type==='liability'?'收入需选择资产账户':
        !chosen || chosen.archived || chosen.kind!==row.type || Store.catRoot(chosen.id)?.archived?'请选择可用分类':'';
      const key=String(row.sourceKey || '');
      row.duplicate=!!key && seenKeys.has(key) || (key.startsWith('order:')?seenWithoutOrder:seenAny).has(signature(row));
      row.selected=input.selected!==false && !row.error && !row.warning && !row.duplicate;
      if (!row.error && !row.duplicate) remember(row,key);
      return row;
    });
  }

  function budgetWarnings(rows) {
    const groups=new Map();
    for (const t of rows) {
      if (t.type!=='out' || t.error || t.duplicate) continue;
      const month=t.date.slice(0,7);
      for (const rule of Store.budgetRules(t)) {
        const key=JSON.stringify([month,rule.key]);
        if (!groups.has(key)) {
          const used=Store.monthTransactions('',month).filter(rule.match).reduce((n,t)=>n+t.amountMinor,0);
          groups.set(key,{month,rule,total:used});
        }
        groups.get(key).total+=t.amountMinor;
      }
    }
    const warnings=[];
    for (const {month,rule,total} of groups.values()) {
      if (total<=rule.limit) continue;
      const label=(rule.bookId?Store.book(rule.bookId).name+' · ':'')+rule.label;
      warnings.push(month+' '+label+'将超出'+(Store.settings.hideAmount?'':' ¥'+Store.fmtMinorThousand(total-rule.limit)));
    }
    return warnings;
  }

  function commit(rows,defaults={}) {
    const checked=prepare(rows,defaults);
    const pending=checked.filter(r=>!r.duplicate);
    const invalid=pending.find(r=>r.error);
    if (invalid) throw new Error(invalid.error);
    if (pending.length) Store.mutate(d=>{
      for (const row of pending) {
        const item=Store.newTransaction({type:row.type,amountMinor:row.amountMinor,date:row.date,note:row.note,
          categoryId:row.categoryId,accountId:row.accountId,bookId:row.bookId,paymentChannel:row.paymentChannel});
        if (row.sourceKey) item.importSourceKey=row.sourceKey;
        Store.appendTransaction(d,item);
      }
    });
    return {added:pending.length,duplicates:checked.length-pending.length};
  }
  return {parse,fromOrders,prepare,commit,budgetWarnings};
})();
