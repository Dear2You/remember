'use strict';
/* ============ AI 助手模块 ============ */
Views.ai = (() => {
  let sending = false;
  let aborter = null;
  const guideSections = new Map(AI_GUIDE.split(/^## /m).slice(1).map(section => {
    const end = section.indexOf('\n');
    return [section.slice(0,end),section.slice(end).trim()];
  }));

  function guideAnswer(text, offline) {
    if (/^(?:(?:这个|这款)?(?:app|应用)|你)?(?:都)?(?:有(?:哪些|什么)功能|能(?:做|帮我做)什么)[呢吗？?。]*$/i.test(text) || /^(?:打开|查看)?功能手册[？?。]*$/.test(text)) {
      const titles = [...guideSections.keys()].filter(t => t !== '版本记录');
      return 'v'+window.__APP_VERSION+' 功能手册\n'+titles.map(t=>'· '+t).join('\n')+'\n\n发送其中一个标题可查看步骤，例如“删除报销到账”。';
    }
    if (guideSections.has(text)) return guideSections.get(text);
    if (/微信.*转账|转账.*微信/.test(text) && /怎么|如何|能否|能不能|为什么|怎样|是消费[呀啊吗？?。！!]*$|算消费[吗？?。]*$|漏记|漏掉|跳过|导入/.test(text)) return guideSections.get('微信转账按消费记');
    if (/(?:截图|图片|截屏|识别)/.test(text) && /识别不|没(?:有)?识别|不准|失败|识别.*(?:差|错)|不出来|漏|框选|重识别|截图日期/.test(text)) return guideSections.get('截图没识别出来怎么办');
    if (/(截图|截屏|订单|流水文件|CSV)/i.test(text) && /导入|识别|记账|记帐|批量|多笔/.test(text)) return guideSections.get('批量导入订单');
    if (/余额|资产金额|实际欠款/.test(text) && /调整|改|填实际/.test(text)) return guideSections.get('直接调整账户余额');
    if (/怎么|如何|在哪|哪里|找不到|能不能|可以.*吗/.test(text)) {
      if (/快捷入口|常用操作|首页位置|首页.*(?:快捷|工具)|周历/.test(text)) return guideSections.get('首页周历与快捷入口');
      if (/消费节奏|预算曲线|均摊|花钱速度/.test(text)) return guideSections.get('逐日查看消费节奏');
      if (/工资明细|工资构成|已计工资/.test(text)) return guideSections.get('逐日核对工资');
      if (/自定日期|导出.*(?:筛选|流水)|(?:按工资期|按计薪周期).*查.*(?:账|流水)/.test(text)) return guideSections.get('按日期区间查账和导出');
      if ((/余额|欠款|白条|信用卡|银行/.test(text) && /核对|对账|截止|截至|差额/.test(text)) || /核对账户/.test(text)) return guideSections.get('按账单日期核对账户');
      if (/按金额|金额范围|每笔金额|筛选.*金额|金额.*筛选/.test(text)) return guideSections.get('跨月查流水');
      if (/批量补记|选到昨天|实际工时|本期到账/.test(text)) return guideSections.get('工时与薪资');
      if (/白条|信用.*还款|全部欠款|记还款/.test(text)) return guideSections.get('白条与信用消费');
      if (/订阅|免扣|本期未扣|续费/.test(text)) return guideSections.get('订阅扣款与提醒');
      if (/逾期.*待办|待办.*逾期|移到明天/.test(text)) return guideSections.get('时光、备忘与习惯');
      if (/再记一笔|复制.*(?:账单|旧账)|复用.*(?:支出|收入|账单)/.test(text)) return guideSections.get('从旧账再记一笔');
      if (/跨月|全部日期|历史流水|查旧账/.test(text) && /账|流水|明细/.test(text)) return guideSections.get('跨月查流水');
      if (/清单|勾选.*备忘/.test(text) && /备忘|购物清单|待勾|勾选|买菜清单/.test(text)) return guideSections.get('备忘录清单');
    }
    if(/自动续期|工资.*自动生成|自动生成.*工资/.test(text))return guideSections.get('工资自动续期') || '';
    if(/星空|主题|外观|水墨|碧海|海洋|海岸|未来回响|未来科技|科技风|松间晨雾|落日余温|森林风|配色|色系/.test(text)&&/怎么|如何|在哪|哪里|设置|切换|换|打开|选择/.test(text))return guideSections.get('主题与外观') || '';
    if(/预算|存钱|攒钱|存入|取出/.test(text)&&/怎么|如何|在哪|哪里|设置|修改|删除|操作/.test(text))return guideSections.get('预算与存钱') || '';
    if(/月薪|工资|出勤|计薪/.test(text)&&/怎么|如何|在哪|哪里|设置|改|选|操作/.test(text))return guideSections.get('工时与薪资') || '';
    const tripTopics = [
      [/(?:删除|删掉|撤销|删).*(?:到账|报销)|(?:到账|报销).*(?:删除|删掉|撤销|删)/,'删除报销到账'],
      [/收款账户|到账账户|(?:到账|报销).*(?:账户|银行卡|零钱)|(?:换|改).*(?:收款|到账)/,'选择或更改收款账户'],
      [/(?:结束|退出|关闭|取消).*(?:行程|出差)|出差.*(?:结束|退出|关闭)/,'结束出差模式']
    ];
    const tripMatch = tripTopics.find(([words]) => words.test(text));
    if (tripMatch) return guideSections.get(tripMatch[1]) || '';
    if (!offline || !/在哪|哪里|哪儿|怎么|如何|点哪|找不到|为啥|为什么|能不能|可不可以|可以.*吗|能.*吗|不会用/.test(text)) return '';
    const topics = [
      [/出差|报销|垫付/,'出差垫付与报销'], [/闹钟|通知|提醒/,'手机提醒、闹钟与日历'],
      [/工时|时薪|日薪|月薪|工资/,'工时与薪资'], [/汇率|订阅|会员|预算|净资产|账户管理/,'资产、预算与会员订阅'],
      [/备份|坚果云|恢复|更新|主题|隐藏金额|CSV/i,'数据、显示与更新'],
      [/日程|备忘|习惯|待办|专注|倒数|纪念日/,'时光、备忘与习惯'], [/记账|查账|账单|转账|还款/,'记账与查账'],
      [/助手|api key|模型|对话/i,'AI 助手与操作范围']
    ];
    const match = topics.find(([words]) => words.test(text));
    return match ? guideSections.get(match[1]) || '' : '';
  }

  /* ---------- Markdown 极简渲染 ---------- */
  function mdToHtml(text) {
    let s = U.escapeHtml(text);
    // 代码块（非 action）
    s = s.replace(/```(\w*)\n([\s\S]*?)```/g, (m, l, code) =>
      '<code style="display:block;padding:8px 10px;margin:6px 0;white-space:pre-wrap">' + code + '</code>');
    s = s.replace(/`([^`\n]+)`/g, '<code>$1</code>');
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/^###\s?(.+)$/gm, '<h3>$1</h3>');
    s = s.replace(/^##\s?(.+)$/gm, '<h3>$1</h3>');
    // 列表
    s = s.replace(/(^|\n)((?:[-*·]\s.+(?:\n|$))+)/g, (m, pre, block) =>
      pre + '<ul>' + block.trim().split('\n').map(li => '<li>' + li.replace(/^[-*·]\s/, '') + '</li>').join('') + '</ul>');
    s = s.replace(/(^|\n)((?:\d+[.、]\s.+(?:\n|$))+)/g, (m, pre, block) =>
      pre + '<ol>' + block.trim().split('\n').map(li => '<li>' + li.replace(/^\d+[.、]\s/, '') + '</li>').join('') + '</ol>');
    // 段落
    s = s.split(/\n{2,}/).map(p => /^<(ul|ol|h3|code)/.test(p.trim()) ? p : '<p>' + p.replace(/\n/g, '<br>') + '</p>').join('');
    return s;
  }

  /* ---------- 系统提示词（注入实时数据上下文） ---------- */
  function buildSystem() {
    const today = U.todayStr();
    const ym = today.slice(0, 7);
    const bookId = Store.settings.currentBookId;
    const book = Store.book(bookId);
    const stat = Store.monthStats(bookId, ym);
    const breakdown = Store.categoryBreakdown(bookId, ym, 'out').slice(0, 6);
    const catStr = breakdown.map(c => c.name + '¥' + (c.minor / 100).toFixed(0) + (c.subs.length ? '(' + c.subs.slice(0, 3).map(s => s.name + '¥' + (s.minor / 100).toFixed(0)).join('/') + ')' : '')).join('、') || '无';
    const accs = Store.accounts(true);
    const accStr = accs.map(a => a.name + (a.type === 'liability' ? '(负债¥' + (Store.accountBalance(a.id) / 100).toFixed(0) + ')' : '(¥' + (Store.accountBalance(a.id) / 100).toFixed(0) + ')')).join('、') || '无';
    const books = Store.books();
    const catTree = kind => Store.rootCategories(kind).map(r => r.name + (Store.subCategories(r.id).length ? '[' + Store.subCategories(r.id).map(s => s.name).join('/') + ']' : '')).join('、');
    const ws = Store.monthWorkSummary(ym);
    const workPayStr = ws.days ? '已填工时 ' + U.fmtHours(ws.total) + '，已计工资 ¥' + Store.fmtMinor(ws.pay) : '无';
    const habits = Store.activeHabits().map(h =>
      h.name + (Store.habitDone(h.id, today) ? '(已打卡)' : '(未打卡)')).join('、') || '无';
    const memos = Store.memosSorted().slice(0, 5).map(m => '「' + m.title + '」').join('、') || '无';
    const dg = Store.todayDigest();
    const taskStr = Store.tasksBy('today').slice(0, 6).map(t =>
      t.title + (t.important ? '(重要' + (t.urgent ? '+紧急)' : ')') : (t.urgent ? '(紧急)' : ''))).join('、') || '无';
    const overdueStr = Store.tasksBy('overdue').slice(0, 4).map(t => t.title).join('、') || '无';
    const focusStr = Math.floor(dg.focusSec / 60) + '分钟/' + dg.focusCount + '次';
    const nextEv = dg.nextEvent ? (dg.nextEvent.date + ' ' + Store.eventTimeLabel(dg.nextEvent.ev,dg.nextEvent.date) + ' ' + dg.nextEvent.ev.title) : '无';
    const cdStr = Store.countdownsSorted().slice(0, 3).map(c => c.title + (Store.countdownDays(c) >= 0 ? '(还有' + Store.countdownDays(c) + '天)' : '(已过' + (-Store.countdownDays(c)) + '天)')).join('、') || '无';
    let budgetStr = '无';
    if (book) {
      const tb = Store.getBudget(book.id, ym, '');
      budgetStr = tb ? '总¥' + (tb.amountMinor / 100).toFixed(0) + '，已用¥' + (Store.budgetUsed(book.id, ym, '') / 100).toFixed(0) : '无';
    }
    const todayOut = Store.todayOut();
    const todayWork = Store.workDaySummary(Store.dayWorktimes(today));
    const spending=Store.moneySummary(ym);

    return '你是「那年夏天」App 内置的 AI 助手，帮用户管理记账、工时、备忘录和打卡习惯。用中文回答，简洁友好，适当用 emoji。\n' +
      AI_GUIDE + '\n\n用户询问功能或操作步骤时，只解释，不输出 action。只有用户明确要执行下面列出的动作时才使用对应的 action。手册中由用户在界面操作的功能，给出路径，不能用普通收支动作代记报销。\n' +
      '【当前时间】' + U.fmtFull(today) + ' ' + new Date().toTimeString().slice(0, 5) + '\n' +
      '【用户数据】（当前视角：' + (book ? '账本「' + book.name + '」' : '全部账本') + '）\n' +
      '- 账本：' + books.map(b => b.name).join('、') + '\n' +
      '- 本月(' + U.ymLabel(ym) + ')支出：¥' + (stat.out / 100).toFixed(2) + '（一级分类：' + catStr + '）；收入：¥' + (stat.inc / 100).toFixed(2) + '；预算：' + budgetStr + '\n' +
      '- 账户：' + accStr + '；总资产 ¥' + (Store.totalAssets() / 100).toFixed(2) + '；总负债 ¥' + (Store.totalLiabilities() / 100).toFixed(2) + '；净资产 ¥' + (Store.netWorth() / 100).toFixed(2) + '\n' +
      '- 今日支出：¥' + (todayOut / 100).toFixed(2) + '；自然月已计工资（非实收）：' + workPayStr + '（' + ws.days + ' 天出勤）；今日已填工时：' + U.fmtHours(todayWork.hours) + (todayWork.missingHours ? '，另有日薪记录未填工时' : '') + '\n' +
      '- 当前计薪方案（发薪日每月 '+Store.nextPayday().day+' 日，不代表计薪起止）：'+Store.salaryPlansOn(today).map(p=>{const s=Store.salarySummary(p);return p.project+' ['+Store.salaryRangeLabel(p)+(p.cycleConfirmed?'':'，区间待确认')+'] 入职起算 '+(p.employmentStart || '未设置')+'，完整一期 '+Store.fmtMinor(p.baseMinor)+' 元，应出勤 '+s.days+' 天，已确认 '+s.paidDays+' 天，缺勤 '+s.absentDays+' 天，待确认 '+s.unconfirmed+' 天，预计 '+Store.fmtMinor(s.expected)+' 元';}).join('；')+'。已计工资不代表实际到账。月薪项目的出勤由用户在工时日历确认，不能再用普通时薪或日薪动作重复计入。\n'+
      '- 待报销：'+Store.fmtMinor(Store.tripTotals().pending)+' 元。\n'+
      '- 全账本自然月消费上限：'+Store.fmtMinor(spending.limit)+' 元（0 表示未设），已用 '+Store.fmtMinor(spending.spent)+'，剩余 '+Store.fmtMinor(spending.remaining)+'；本月计划存下 '+Store.fmtMinor(spending.savingTarget)+'，存钱账户本月净增加 '+Store.fmtMinor(spending.saved)+'。主要存钱账户：'+(Store.preferredSavingAccount()?.name || '未指定')+'。存钱目标：'+Store.data.savingGoals.map(g=>g.name+' '+Store.fmtMinor(Store.accountBalance(g.accountId))+'/'+Store.fmtMinor(g.targetMinor)).join('；')+'。计划与目标由用户在「预算与存钱」操作，不可伪称已经修改或完成银行转账。\n'+
      '- 专项消费：'+Store.focusSummary(ym).map(s=>s.label+'已用 '+Store.fmtMinor(s.spent)+' / 额度 '+Store.fmtMinor(s.limit)+'（0 为不限）').join('；')+'。信用账户本月消费 '+Store.fmtMinor(Store.creditSummary(ym).spent)+'，当前全部待还 '+Store.fmtMinor(Store.creditSummary(ym).debt)+'。白条下单就计消费，还款不再重复算支出。\n'+
      '- 打卡习惯：' + habits + '\n' +
      '- 今日待办(' + dg.tasksOpen + '项)：' + taskStr + '；逾期：' + overdueStr + '\n' +
      '- 下一场日程：' + nextEv + '；今日专注：' + focusStr + '\n' +
      '- 临近倒数日：' + cdStr + '\n' +
      '- 近期备忘：' + memos + '\n' +
      '【执行操作】当用户要求记录/添加时，在回复中输出 action 代码块（app 会自动执行并允许撤销）：\n' +
      '```action\n{"type":"add_expense","kind":"out","amount":25.5,"category":"午餐","account":"微信零钱","note":"午饭","date":"' + today + '"}\n```\n' +
      '支持的操作：\n' +
      'add_expense 的 kind 取 out 或 in，amount 是以人民币元为单位的数字；book、account、category、note、date 按用户提供的信息填写。\n' +
      '{"type":"add_transfer","from":"转出账户","to":"转入账户(负债账户=还款)","amount":数字(元),"fee":手续费元数(选填),"feeMode":"extra额外扣除或deduct金额内扣除","date":"YYYY-MM-DD","note":"备注"}\n' +
      '转账手续费未提及则为0；提及手续费但不清楚扣费方式时先询问，不猜费率。白条等明确账户不存在时，请用户先在预算与存钱添加信用账户，不能改记到零钱。\n' +
      '{"type":"add_task","title":"事项名","date":"YYYY-MM-DD或空","important":bool,"urgent":bool}\n' +
      '{"type":"add_memo","title":"标题","content":"内容"}\n' +
      '{"type":"add_habit","name":"习惯名","icon":"一个emoji"}\n' +
      '{"type":"check_habit","name":"习惯名"}\n' +
      '{"type":"add_worktime","date":"YYYY-MM-DD","project":"项目名","hours":数字,"note":"干了什么"}\n' +
      '按日薪用 {"type":"add_worktime","payMode":"day","dailyRate":每天的元数,"paidDays":计薪天数,"project":"项目名","date":"YYYY-MM-DD"}。半天为0.5，只在用户提供实际工时时填 hours。缺少日薪先询问。\n' +
      '规则：金额必须是数字（单位元）；日期不确定时用今天；category 优先用二级分类名（如早餐/午餐/打车），找不到就匹配一级：支出[' + catTree('out') + ']，收入[' + catTree('in') + ']；account 从[' + accs.map(a => a.name).join('/') + ']里选，用户没说就省略；book 从[' + books.map(b => b.name).join('/') + ']里选；不要臆造用户没说的金额；action 块可伴随正常文字说明。';
  }

  /* ---------- 执行 action ---------- */
  function findCategory(kind, name) {
    if (!name) return null;
    const all = Store.categories(kind).filter(c => !c.parentId || (Store.catRoot(c.id) && !Store.catRoot(c.id).archived));
    // 优先精确（含二级），再模糊，再一级包含
    return all.find(c => c.name === name) ||
      all.find(c => name.length > 1 && (c.name.includes(name) || name.includes(c.name))) ||
      all.find(c => c.parentId === '' && (c.name.includes(name) || name.includes(c.name))) || null;
  }
  function findAccount(name) {
    const accs = Store.accounts(true);
    return accs.find(a => a.name === name) || accs.find(a => name && a.name.includes(name)) || null;
  }
  function findBook(name) {
    const books = Store.books();
    return books.find(b => b.name === name) || books.find(b => name && b.name.includes(name)) || null;
  }
  function runAction(a) {
    try {
      if (!a || typeof a.type !== 'string') return null;
      switch (a.type) {
        case 'add_expense': {
          const minor = Store.parseAmount(a.amount);
          if (!minor) return null;
          const kind = a.kind === 'in' ? 'in' : 'out';
          let cat = findCategory(kind, a.category);
          if (!cat && a.category) cat = Store.addCategory({ name: a.category, kind, icon: '🏷️' });
          if (!cat) cat = findCategory(kind, kind === 'in' ? '其他收入' : '其他支出') || Store.categories(kind)[0];
          const choices = Store.accounts(true).filter(acc => kind !== 'in' || acc.type !== 'liability');
          const everyday=kind==='out'?choices.filter(x=>!Store.savingAccountIds().has(x.id)):choices;
          const acc = a.account ? findAccount(a.account) : (everyday.find(x => x.id === Store.settings.lastAccountId) || everyday[0] || choices[0]);
          if (!acc) throw new Error('未找到可用账户');
          let bookId = a.book ? (findBook(a.book) || {}).id : '';
          if (!bookId) bookId = Store.settings.currentBookId || (Store.books()[0] || {}).id;
          const item = Store.addTransaction({
            bookId, type: kind, amountMinor: minor, categoryId: cat ? cat.id : '',
            accountId: acc.id,
            note: a.note || '', date: /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? a.date : U.todayStr()
          });
          const rootCat = cat ? Store.catRoot(cat.id) : null;
          const catLabel = rootCat && rootCat.id !== cat.id ? rootCat.name + '·' + cat.name : (cat ? cat.name : '');
          const budgetNote=Store.budgetImpact(item,item.id).filter(r=>r.over>0).map(r=>r.label+'已超出 ¥'+UI.amount(r.over)).join('；');
          const label = (kind === 'in' ? '已记收入 ' : '已记支出 ') + catLabel + ' ¥' + Store.fmtMinor(minor) +
            (acc ? ' · ' + acc.name : '') + (item.note ? ' · ' + item.note : '') + '（' + U.fmtDay(item.date) + '·' + ((Store.book(item.bookId) || {}).name || '') + '）';
          return { label:label+(budgetNote?'\n'+budgetNote:''), itemId: item.id };
        }
        case 'add_transfer': {
          const minor = Store.parseAmount(a.amount);
          const from = findAccount(a.from), to = findAccount(a.to);
          if (!minor || !from || !to || from.id === to.id) return { label: '转账失败：请提供不同的转出/转入账户名' };
          let bookId = a.book ? (findBook(a.book) || {}).id : '';
          if (!bookId) bookId = Store.settings.currentBookId || (Store.books()[0] || {}).id;
          const fee=a.fee==null||a.fee===0?0:Store.parseAmount(a.fee);
          if(fee===null || (fee>0&&!['extra','deduct'].includes(a.feeMode)))return {label:'未记账：请确认手续费金额及额外扣除 / 金额内扣除'};
          const terms=Store.transferAmounts(minor,fee,a.feeMode || 'extra');
          const item = Store.addTransaction({ bookId, type: 'transfer', ...terms, fromId: from.id, toId: to.id, note: a.note || '', date: a.date || U.todayStr() });
          const repay = Store.isRepay(item);
          const warning=Store.budgetImpact(item,item.id).filter(r=>r.over>0).map(r=>r.label+'已超出 ¥'+UI.amount(r.over)).join('；');
          return { label: (repay ? '已还款 ' : '已转账到账 ') + '¥' + Store.fmtMinor(item.amountMinor) + '：' + from.name + ' → ' + to.name+(fee?'，手续费 ¥'+Store.fmtMinor(fee)+' 已计支出':'')+(warning?'\n'+warning:''), itemId: item.id };
        }
        case 'add_task': {
          const item = Store.addTask({
            title: a.title || '新事项', dueDate: /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? a.date : '',
            important: !!a.important, urgent: !!a.urgent
          });
          return { label: '已添加待办「' + item.title + '」' + (item.dueDate ? '（' + U.fmtDay(item.dueDate) + '）' : '') + (item.important ? ' ⭐' : '') + (item.urgent ? ' 🔥' : ''), itemId: item.id };
        }
        case 'add_memo': {
          const item = Store.addMemo({ title: a.title || 'AI 备忘', content: a.content || '' });
          return { label: '已创建备忘「' + item.title + '」', itemId: item.id };
        }
        case 'add_habit': {
          const item = Store.addHabit({ name: a.name || '新习惯', icon: a.icon || '🎯' });
          return { label: '已创建打卡「' + item.icon + ' ' + item.name + '」', itemId: item.id };
        }
        case 'check_habit': {
          const h = Store.activeHabits().find(x => x.name === a.name) ||
            Store.activeHabits().find(x => a.name && x.name.includes(a.name));
          if (!h) return { label: '未找到打卡「' + (a.name || '') + '」' };
          const today = U.todayStr();
          if (Store.habitDone(h.id, today)) return { label: '今天已打卡「' + h.name + '」' };
          Store.toggleHabit(h.id, today);
          return { label: '已打卡「' + h.icon + ' ' + h.name + '」', uncheck: h.id, uncheckDate: today };
        }
        case 'add_worktime': {
          const daily = a.payMode === 'day';
          const item = Store.addWork({
            date: /^\d{4}-\d{2}-\d{2}$/.test(a.date) ? a.date : U.todayStr(),
            project: a.project || '未分类', hours:a.hours, note:a.note || '', payMode:daily ? 'day' : 'hour',
            dailyRateMinor:a.dailyRate === 0 ? 0 : Store.parseAmount(a.dailyRate), paidDays:a.paidDays == null ? 1 : Number(a.paidDays)
          });
          const units = daily ? '已记日薪 ' + item.paidDays + ' 天 · ¥' + UI.amount(Store.workPayMinor(item)) : '已记工时 ' + U.fmtHours(item.hours);
          return { label: units + ' · ' + item.project + (item.note ? ' · ' + item.note : '') + '（' + U.fmtDay(item.date) + '）', itemId: item.id };
        }
      }
    } catch (e) { return { label: '操作未保存：' + e.message }; }
    return null;
  }

  /* ---------- 提取 action 块 ---------- */
  function extractActions(raw) {
    const actions = [];
    const text = raw.replace(/```action\s*\n?([\s\S]*?)```/g, (m, json) => {
      try {
        const obj = JSON.parse(json.trim());
        actions.push(obj);
      } catch (e) { /* 忽略非法 json */ }
      return '';
    }).trim();
    return { text, actions };
  }

  /* ---------- 会话列表（切换 / 删除） ---------- */
  function openSessionsSheet() {
    UI.sheet({
      title: '对话列表',
      content(body, close) {
        function render() {
          const list = Store.aiSessions();
          const activeId = Store.settings.aiActiveSessionId;
          body.innerHTML =
            '<button class="btn btn-grad btn-block j-new2" style="margin-bottom:12px">＋ 新建对话</button>' +
            (list.length
              ? '<div class="cell-list">' + list.map(ss =>
                '<div class="cell" style="' + (ss.id === activeId ? 'background:var(--accent-weak)' : '') + '">' +
                '  <div class="c-main j-pick" data-id="' + ss.id + '" style="cursor:pointer">' +
                '    <div class="c-title" style="' + (ss.id === activeId ? 'color:var(--accent);font-weight:700' : '') + '">' + (ss.id === activeId ? '● ' : '') + U.escapeHtml(ss.title || '新对话') + '</div>' +
                '    <div class="c-sub">' + ss.messages.length + ' 条 · ' + U.fmtRel(ss.updatedAt || ss.createdAt) + '</div>' +
                '  </div>' +
                '  <button class="j-del-s" data-id="' + ss.id + '" style="color:var(--danger);font-size:15px;padding:6px 10px">🗑</button>' +
                '</div>').join('') + '</div>'
              : '<div class="empty"><span class="emoji">💬</span><div>还没有对话</div></div>');
          body.querySelector('.j-new2').onclick = () => {
            Store.aiNewSession();
            UI.toast('已开始新对话');
            close();
            App.refresh(true);
          };
          body.querySelectorAll('.j-pick').forEach(el => el.onclick = () => {
            Store.aiSwitch(el.dataset.id);
            close();
            App.refresh(true);
          });
          body.querySelectorAll('.j-del-s').forEach(el => el.onclick = async e => {
            e.stopPropagation();
            const ss = Store.data.aiSessions.find(x => x.id === el.dataset.id);
            if (!ss) return;
            if (await UI.confirm({ title: '删除对话', msg: '删除「' + (ss.title || '新对话') + '」？聊天记录不可恢复。', danger: true, okText: '删除' })) {
              Store.aiDeleteSession(el.dataset.id);
              UI.toast('已删除');
              close();
              App.refresh(true);
            }
          });
        }
        render();
      }
    });
  }

  /* ---------- 渲染聊天 ---------- */
  function renderMsgs(box) {
    const chats = Store.aiEnsure().messages;
    box.innerHTML = '';
    if (!chats.length) {
      box.innerHTML =
        '<div class="assistant-intro">' + UI.art('chat') + '<div><h2>随手记，随时查</h2><p>记账、查账与日常安排</p></div></div><div class="quick-chips">' +
      ['昨天微信午饭 28 元', '这个月花了多少钱？', '本月哪类花得最多？', '功能手册', ...(Store.settings.aiKey ? ['本月工时总结'] : [])].map((q,i) =>
          '<button class="chip j-quick" data-prompt="' + U.escapeHtml(q) + '">' + UI.art(['edit','wallet','chart','book','worktime'][i]) + '<span>' + U.escapeHtml(q) + '</span><i aria-hidden="true">›</i></button>').join('') +
        '</div>';
      box.querySelectorAll('.j-quick').forEach(b => b.onclick = () => doSend(b.dataset.prompt));
      return;
    }
    chats.forEach((msg, idx) => {
      if (msg.role === 'user') {
        const d = document.createElement('div');
        d.className = 'bubble user';
        d.textContent = msg.localEntry && Store.settings.hideAmount ? '记一笔（金额已隐藏）' : msg.content;
        box.appendChild(d);
      } else {
        const d = document.createElement('div');
        d.className = 'bubble ai';
        d.innerHTML = '<div class="md">' + mdToHtml(msg.localReport && Store.settings.hideAmount ? '收支查询结果已隐藏' : msg.content || '…') + '</div>';
        if (!(msg.actions || []).some(ac => ac.kind === 'quick-entry')) box.appendChild(d);
        if (msg.tripGuide) {
          const open = document.createElement('button');
          open.className = 'chip'; open.textContent = '打开出差报销';
          open.onclick = Views.trips.list;
          d.appendChild(open);
        }
        (msg.actions || []).forEach((ac, ai2) => {
          const card = document.createElement('div');
          card.className = 'action-card' + (ac.revoked ? ' revoked' : '');
          if (ac.kind === 'quick-entry') {
            const item = Store.data.transactions.find(t=>t.id===ac.itemId);
            const summary = item && Views.expense.tSummary(item);
            card.classList.add('ledger-receipt');
            card.innerHTML = item && !ac.revoked
              ? '<div class="receipt-head"><b>' + U.escapeHtml(summary.title) + '</b>' + Views.expense.tAmountHtml(item) + '</div>' +
                '<p>' + U.escapeHtml(item.date+' · '+Store.accountName(item.accountId)+' · '+(Store.book(item.bookId)?.name || '已删除账本')) + '</p>' +
                '<div class="receipt-tools"><button class="ac-edit">编辑账单</button><button class="ac-undo">撤销</button></div>'
              : '<span>' + (ac.revoked ? '这笔账已撤销' : '这笔账已删除') + '</span>';
            if (item && !ac.revoked) {
              card.querySelector('.ac-edit').onclick = () => Views.expense.openEntrySheet(item);
              card.querySelector('.ac-undo').onclick = () => undoAction(idx,ai2);
            }
            box.appendChild(card);
            return;
          }
          card.innerHTML = '<span>' + (ac.revoked ? '↩️' : '✅') + '</span>' +
            '<span class="ac-txt">' + U.escapeHtml(ac.revoked ? ac.label + '（已撤销）' : ac.label) + '</span>' +
            (ac.revoked || (!ac.itemId && !ac.uncheck) ? '' : '<button class="ac-undo">撤销</button>');
          const undoBtn = card.querySelector('.ac-undo');
          if (undoBtn) undoBtn.onclick = () => {
            if (!undoAction(idx, ai2)) return;
            card.classList.add('revoked');
            card.querySelector('.ac-txt').textContent = ac.label + '（已撤销）';
            undoBtn.remove();
          };
          box.appendChild(card);
        });
      }
    });
  }

  // 撤销（含持久化：按消息索引+动作索引）
  function undoAction(msgIdx, actIdx) {
    const msg = Store.aiEnsure().messages[msgIdx];
    const ac = msg && msg.actions && msg.actions[actIdx];
    if (!ac || ac.revoked) return;
    if (ac.kind === 'quick-entry' || Store.data.transactions.some(t => t.id === ac.itemId)) {
      ac.revoked = true;
      try { Store.removeTransaction(ac.itemId); }
      catch (err) { ac.revoked = false; UI.toast(err.message,'err'); return false; }
      UI.toast('已撤销');
      return true;
    }
    if (ac.itemId) {
      Store.data.worktimes = Store.data.worktimes.filter(x => x.id !== ac.itemId);
      Store.data.memos = Store.data.memos.filter(x => x.id !== ac.itemId);
      delete Store.data.habitLogs[ac.itemId];
      Store.data.habits = Store.data.habits.filter(x => x.id !== ac.itemId);
      Store.data.tasks = Store.data.tasks.filter(x => x.id !== ac.itemId);
    }
    if (ac.uncheck) {
      const h = Store.data.habits.find(x => x.id === ac.uncheck);
      if (h) { const arr = Store.data.habitLogs[h.id] || []; const i = arr.indexOf(ac.uncheckDate); if (i >= 0) arr.splice(i, 1); }
    }
    ac.revoked = true;
    Store.save();
    Store.emit('change');
    UI.toast('已撤销');
    return true;
  }

  /* ---------- 发送 ---------- */
  async function doSend(text) {
    text = (text || '').trim();
    if (!text || sending) return;
    const cfg = Store.settings;
    const report = Store.moneyAnswer(text) || Store.practicalAnswer(text) || QuickEntry.monthAnswer(text);
    const guide = report ? '' : guideAnswer(text,!cfg.aiKey);
    const answer = report || guide;
    const result = answer ? {} : QuickEntry.parse(text);
    const localError = (result.tripHelp || !cfg.aiKey) && result.error;
    if (!answer && !result.draft && !localError && !cfg.aiKey) {
      UI.toast('请先在设置中填写 API Key', 'err');
      return;
    }
    const box = document.getElementById('chatBox');
    const input = document.getElementById('aiInput');
    if (input && !result.draft) input.value = '';

    const sess = Store.aiEnsure();
    if (result.draft || answer || localError) {
      const record = item => {
        if (!Store.data.aiSessions.includes(sess)) return;
        sess.messages.push({role:'user',content:text,localEntry:!!item,ts:Date.now()},{
          role:'assistant',content:item ? '已记入账本。' : answer || localError,
          localReport:!!report, tripGuide:!!(result.tripHelp || (guide && /资产 → 出差报销/.test(guide))),
          actions:item ? [{kind:'quick-entry',itemId:item.id}] : [],ts:Date.now()
        });
        if (sess.messages.length>80) sess.messages.splice(0,sess.messages.length-80);
        if (sess.title==='新对话') sess.title=item ? '一句话记账' : text.slice(0,14);
        Store.aiTouch(sess);
        if (item && input && input.value.trim() === text) input.value='';
        if (App.route==='ai') {
          const current=document.getElementById('chatBox');
          if (current) { renderMsgs(current); current.lastElementChild?.scrollIntoView({block:'nearest'}); }
        }
      };
      if (result.draft) Views.expense.openEntrySheet(null,null,null,result.draft,record);
      else record();
      return;
    }
    sess.messages.push({ role: 'user', content: text, ts: Date.now() });
    if (sess.messages.length > 80) sess.messages.splice(0, sess.messages.length - 80);
    if (sess.title === '新对话') sess.title = text.slice(0, 14);
    Store.aiTouch(sess);
    renderMsgs(box);
    box.scrollTop = box.scrollHeight;

    // 助手气泡
    sending = true;
    setSendBtn(true);
    const bubble = document.createElement('div');
    bubble.className = 'bubble ai';
    bubble.innerHTML = '<span class="typing"><i></i><i></i><i></i></span>';
    box.appendChild(bubble);
    box.scrollTop = box.scrollHeight;

    aborter = new AbortController();
    let raw = '';
    let paintPending = false;
    const paint = () => {
      if (paintPending) return;
      paintPending = true;
      requestAnimationFrame(() => {
        paintPending = false;
        const shown = extractActions(raw).text;
        bubble.innerHTML = '<div class="md">' + mdToHtml(shown || '…') + '</div>';
        box.scrollTop = box.scrollHeight;
      });
    };

    try {
      const base = (cfg.aiBase || '').replace(/\/+$/, '');
      const res = await fetch(base + '/chat/completions', {
        method: 'POST',
        signal: aborter.signal,
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cfg.aiKey },
        body: JSON.stringify({
          model: cfg.aiModel || 'glm-5.3',
          stream: true,
          messages: [
            { role: 'system', content: buildSystem() },
            ...sess.messages.slice(-13).map(m => ({ role: m.role, content: m.content }))
          ],
          temperature: 0.6,
          max_tokens: 1024
        })
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        throw new Error('HTTP ' + res.status + (errText ? '：' + errText.slice(0, 160) : ''));
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        buf += done ? decoder.decode() + '\n' : decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';
        for (const line of lines) {
          const t = line.trim();
          if (!t.startsWith('data:')) continue;
          const payload = t.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const j = JSON.parse(payload);
            const delta = j.choices && j.choices[0] && j.choices[0].delta;
            if (delta && delta.content) { raw += delta.content; paint(); }
          } catch (e) { /* 半包忽略 */ }
        }
        if (done) break;
      }
      if (!raw.trim()) throw new Error('服务没有返回消息，请重试');
      if (!Store.data.aiSessions.includes(sess)) return;

      // 完成：解析并执行 action
      const { text: cleanText, actions } = extractActions(raw);
      const acts = [];
      actions.forEach(a => {
        const r = runAction(a);
        if (r) {
          acts.push(r);
        }
      });
      sess.messages.push({ role: 'assistant', content: cleanText || '(已完成)', actions: acts, ts: Date.now() });
      Store.aiTouch(sess);
      // runAction 可能已触发全局重渲染，重新获取容器再完整渲染
      const b2 = document.getElementById('chatBox');
      if (b2) { renderMsgs(b2); b2.scrollTop = b2.scrollHeight; }
    } catch (e) {
      const aborted = e.name === 'AbortError';
      if (aborted && raw) {
        sess.messages.push({ role: 'assistant', content: extractActions(raw).text + '\n\n（已中断）', actions: [], ts: Date.now() });
        Store.aiTouch(sess); renderMsgs(box);
      } else {
        bubble.remove();
        const err = document.createElement('div');
        err.className = 'bubble ai error';
        err.textContent = aborted ? '已停止' : ('请求失败：' + (e.message || '网络错误') + '\n请检查网络与 API 设置');
        box.appendChild(err);
        box.scrollTop = box.scrollHeight;
      }
    } finally {
      sending = false;
      aborter = null;
      setSendBtn(false);
      box.scrollTop = box.scrollHeight;
    }
  }

  function setSendBtn(stopped) {
    const btn = document.getElementById('aiSend');
    if (!btn) return;
    btn.classList.toggle('stop', stopped);
    btn.setAttribute('aria-label',stopped ? '停止回答' : '发送');
    btn.innerHTML = stopped
      ? '<svg viewBox="0 0 24 24"><rect x="7" y="7" width="10" height="10" rx="2"/></svg>'
      : '<svg viewBox="0 0 24 24"><path d="M3 11.5 21 3l-8.5 18-2.5-7.5z"/></svg>';
    btn.onclick = () => { if (sending && aborter) aborter.abort(); else doSend(document.getElementById('aiInput').value); };
  }

  /* ---------- 页面 ---------- */
  function mount(root) {
    const cfgOk = !!Store.settings.aiKey;
    root.innerHTML =
      '<div class="page assistant-page">' +
      '  <div class="page-head">' +
      '    <div><div class="page-title">AI 助手</div><div class="page-sub">' + (cfgOk ? U.escapeHtml(Store.settings.aiModel || 'glm-5.3') : '本机记账与查账') + '</div></div>' +
      '    <div style="display:flex;gap:8px">' +
      '    <button class="chip j-sessions" style="padding:7px 13px">历史对话</button>' +
      '    <button class="chip j-new" style="padding:7px 13px;background:var(--accent-weak);color:var(--accent);font-weight:700">＋ 新建</button>' +
      '    </div>' +
      '  </div>' +
      (!cfgOk
        ? '<div class="assistant-connect"><span>连接 AI 后可分析消费、整理待办</span><button class="j-goset">去设置 ›</button></div>'
        : '') +
      '  <div id="chatBox" class="chat-wrap"></div>' +
      '  <div class="ai-input-bar">' +
      '    <textarea id="aiInput" aria-label="输入消息" rows="1" placeholder="记一笔，或问问这个月的收支"></textarea>' +
      '    <button id="aiSend" class="ai-send"><svg viewBox="0 0 24 24"><path d="M3 11.5 21 3l-8.5 18-2.5-7.5z"/></svg></button>' +
      '  </div>' +
      '</div>';

    const box = document.getElementById('chatBox');
    renderMsgs(box);
    box.scrollTop = box.scrollHeight;

    const input = document.getElementById('aiInput');
    input.addEventListener('input', () => {
      input.style.height = 'auto';
      input.style.height = Math.min(input.scrollHeight, 110) + 'px';
    });
    input.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode!==229) { e.preventDefault(); doSend(input.value); }
    });
    setSendBtn(sending);

    const settingsButton = root.querySelector('.j-goset');
    if (settingsButton) settingsButton.onclick = () => Views.settings.openAI();
    root.querySelector('.j-sessions').onclick = openSessionsSheet;
    root.querySelector('.j-new').onclick = () => {
      Store.aiNewSession();
      UI.toast('已开始新对话');
      App.refresh(true);
    };
  }

  return { mount, doSend };
})();
