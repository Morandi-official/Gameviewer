(() => {
  'use strict';
  const $ = sel => document.querySelector(sel);
  const android = !!window.Android;
  const liveCapable = android && typeof window.Android.startLive === 'function';
  const ranks = '3456789TJQKA2XY';
  const store = 'gameviewer.session.1';
  const iconPaths = {
    plus: 'M12 5v14M5 12h14', minus:'M5 12h14', cross:'M6 6l12 12M6 18L18 6',
    undo:'M9 5 3 11l6 6M4 11h10q7 0 7 8',
    back:'M10 5h11v14H10l-8-7zM12 9l6 6m0-6-6 6',
    edit:'M4 15 15 4q2-2 4 0l1 1q2 2 0 4L9 20l-6 1zm9-9 5 5',
    help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4.5 2.6Q12 12.4 12 14M12 17h.01',
    history:'M3 4v5h5M3 9a9.4 9.4 0 1 1 0 6m9-8v5l4 2',
    crown:'M3 6l5 5 4-8 4 8 5-5-2 11H5zM6 21h12',
    shine:'M10 3Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 3ZM19 2v6M16 5h6',
    next:'M4 12h16m-6-6 6 6-6 6', check:'M4 12l6 6L21 6',
    scan:'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M3 12h18',
    hand:'M6 19H4L1 6l7-2m2 16h11V4H10zM14 8h3',
    lock:'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4m-4 4v2',
    down:'M6 9l6 6 6-6'
  };
  const icon = id => '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="' + iconPaths[id] + '"/></svg>';
  const esc = s => String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const b = (action, label, cls = '', disabled = false, title = '') =>
    '<button type="button" class="' + cls + '" data-do="' + action + '"' + (disabled ? ' disabled' : '') +
    (title ? ' title="' + title + '" aria-label="' + title + '"' : '') + '>' + label + '</button>';
  const fmt = c => c === 'T' ? '10' : c === 'X' ? '小王' : c === 'Y' ? '大王' : c;
  const compact = s => Array.from(s, fmt).join(' ');
  const { name } = Game;
  let state, edits = [], mode, draft, leader, suggestions, index, errorTimer;
  let details = false;
  try {
    const data = JSON.parse(localStorage.getItem(store));
    state = Game.validate(data.state);
    edits = data.edits.slice(-60).map(Game.validate);
  } catch (_) { state = Game.demo(); }
  document.body.classList.toggle('overlay', android);
  function toast(message) {
    const box = $('#toast');
    box.textContent = message;
    box.hidden = false;
    clearTimeout(errorTimer);
    errorTimer = setTimeout(() => { box.hidden = true; }, 3200);
  }
  function save() {
    try { localStorage.setItem(store, JSON.stringify({ state, edits })); }
    catch (_) { toast('本机存储不可用，关闭后进度将丢失'); }
  }
  function resetEditor() {
    mode = !state.hand ? 'hand' : state.turn !== 'me' ? 'record' : 'play';
    draft = '';
    leader = state.leader === 'next' ? 'next' : 'prev';
    index = 0;
    details = false;
  }
  function refresh() {
    suggestions = [];
    let issue;
    if (state.hand && !state.winner && state.turn === 'me') {
      try { suggestions = DDZ.suggest(state); } catch (e) { issue = e.message; }
    }
    render();
    if (issue) toast(issue);
  }
  function commit(next, keepDraft = false) {
    edits.push(state);
    if (edits.length > 60) edits.shift();
    state = next;
    if (!keepDraft) resetEditor();
    else index = 0;
    save();
    refresh();
  }
  function parsed() {
    try { return DDZ.parse(draft); } catch (_) { return ''; }
  }
  function switchTo(tab) {
    if (tab === mode) return;
    mode = tab;
    draft = tab === 'hand' ? state.hand : tab === 'target' && state.leader !== 'me' ? state.target : '';
    leader = state.leader === 'next' ? 'next' : 'prev';
    render();
  }
  function renderBar() {
    $('#bar').innerHTML =
      '<div class="brand"><img src="icon.svg" alt="">Gameviewer<span>斗地主助手</span></div>' +
      '<div class="tools">' + (state.demo ? '<span class="demo">示例牌局</span>' :
        '<span class="local">' + icon('lock') + '本地分析</span>') +
      b('undo', icon('undo') + '<span>撤销</span>', 'tool', !edits.length, '撤销') +
      b('history', icon('history') + '<span>记录</span>', 'tool', false, '出牌记录') +
      b('help', icon('help'), 'tool', false, '使用帮助') +
      (liveCapable ? b('liveStart', icon('scan') + '实时', 'new') : '') +
      b('new', icon('plus') + '新牌局', 'new') + '</div>';
  }
  function opponent(seat) {
    const lord = state.landlord === seat;
    const label = name[seat];
    return '<div class="opponent ' + seat + (state.turn === seat && !state.winner ? ' active' : '') + '">' +
      '<img alt="" src="' + (lord ? 'landlord' : 'farmer') + '.svg"><div><div class="player">' +
      label + '<span class="role' + (lord ? ' lord' : '') + '">' + (lord ? '地主' : '农民') + '</span></div>' +
      '<div class="counter">' + b('less:' + seat, icon('minus'), '', !!state.winner || state[seat] <= 1, label + '余牌减一') +
      '<strong>' + state[seat] + '</strong>' + b('more:' + seat, icon('plus'), '', !!state.winner ||
        state[seat] >= Game.remainingLimit(state, seat), label + '余牌加一') + '</div></div></div>';
  }
  // A placeholder suit is decorative. A repeated rank gets a different suit.
  function cards(text, kind, selected = '') {
    const list = [...text].reverse();
    const dense = kind !== 'mine' && text.length > (kind === 'trick' ? 5 : 3);
    const extra = (dense ? ' dense' : '') + (text.length >= 8 ? ' many' : '');
    const used = {};
    return '<div class="cards ' + kind + extra + '" style="--n:' + Math.max(1, list.length - 1) + '">' +
      list.map((c, i) => {
        const count = used[c] || 0;
        used[c] = count + 1;
        const suit = c === 'X' || c === 'Y' ? '★' : '♠♥♣♦'[(ranks.indexOf(c) + count) % 4];
        const red = c === 'Y' || '♥♦'.includes(suit);
        const sel = selected.includes(c);
        if (sel) selected = selected.replace(c, '');
        const cls = 'card' + (red ? ' red' : '') + (sel ? ' raised' : '') + (suit === '★' ? ' joker' : '');
        const face = '<strong>' + fmt(c) + '</strong><i>' + suit + '</i><em>' + suit + '</em>';
        return kind === 'mine' ? b('pick:' + c + ':' + i, face, cls, !!state.winner, '选牌 ' + fmt(c)) :
          '<div class="' + cls + '">' + face + '</div>';
      }).join('') + '</div>';
  }
  function renderTable() {
    const s = state, suggested = suggestions[index];
    const options = ['prev','me','next'].map(x =>
      b('lord:' + x, name[x], x === s.landlord ? 'chosen' : '', !!s.winner)).join('');
    let middle;
    if (s.winner) middle = '<strong>' + name[s.winner] + '已出完</strong>';
    else if (s.target) middle = '<div>' + name[s.leader] + '出牌 · ' + DDZ.classify(s.target).name +
      (s.passes ? ' · 已过一家' : '') + '</div>' + cards(s.target, 'trick');
    else middle = '<div class="free">' + (s.hand ? name[s.turn] + '先出牌' : '等待录入') + '</div>';
    const preview = mode !== 'play' ? '' : draft ? parsed() : suggested ? suggested.cards : '';
    $('#table').innerHTML =
      '<div class="seats">' + opponent('prev') + '<div class="position"><div>' +
      icon('crown') + '地主位置</div><div class="choice">' + options + '</div></div>' + opponent('next') + '</div>' +
      '<div class="board" ' + (!s.winner && s.turn === 'me' ? 'data-do="tab:target"' : '') + '>' + middle + '</div>' +
      '<div class="handlabel"><strong>我的手牌</strong><span>' + s.hand.length + ' 张</span>' +
      (s.hand && !s.winner ? '<small>' + (s.turn === 'me' ? '点选手牌自选出牌' : '等待' + name[s.turn] + '出牌') + '</small>' : '') +
      b('tab:hand', icon('edit') + '编辑', '', !!s.winner) + '</div>' +
      (s.hand ? cards(s.hand, 'mine', preview) : b('tab:hand', icon('plus') + '录入我的手牌', 'emptyHand'));
  }
  function renderAdvice() {
    const s = state, a = suggestions[index];
    const title = '<h2>' + icon('shine') + '出牌建议</h2>';
    const editing = mode === 'hand' || mode === 'target';
    let body;
    if (s.winner) {
      const won = (s.winner === s.landlord) === (s.landlord === 'me');
      body = '<h2>本局结束</h2><div class="notice"><strong>' + (won ? '我方获胜' : '对方获胜') +
        '</strong><p>' + name[s.winner] + '出完了最后一手牌</p>' + b('new', '开始新牌局', 'primary') + '</div>';
    } else if (editing || !s.hand) {
      const label = mode === 'hand' ? '手牌' : '桌面牌';
      body = title + '<div class="notice">' + icon('hand') + '<strong>正在录入' + label + '</strong><p>' +
        (mode === 'hand' ? '选择地主位置，填入手牌后点击应用。跟牌时，再录入桌面牌。' :
          '选择最后出牌的一家。填入要压过的牌，轮到自己先出时请留空。') +
        '</p>' + (s.log.length ? '<p>应用将从当前牌面重新计牌，可撤销。</p>' : '') + '</div>';
    } else if (s.turn !== 'me') {
      body = '<h2>' + icon('history') + '跟踪牌局</h2><div class="notice"><strong>轮到' + name[s.turn] +
        '出牌</strong><p>录入实际出的牌' + (s.target ? '，或点击过牌' : '') + '。轮到你时自动分析。</p></div>';
    } else if (a) {
      const side = suggestions.map((r, i) => b('option:' + i,
        '<span>' + (i ? '备选 ' + i : '推荐') + '</span><strong>' + (compact(r.cards) || '过牌') +
          '</strong>' + (i === index ? icon('check') : ''), i === index ? 'chosen' : '')).join('');
      body = '<div class="advtitle">' + title + '<span>' + (a.cards ? a.name : '过牌') + '</span>' +
        b('details', icon('down'), details ? 'rotated' : '', false, '切换建议详情') + '</div>' +
        '<div class="result' + (a.cards.length > 3 ? ' multi' : '') + '">' + (a.cards ? cards(a.cards, 'best') : '<strong class="pass">过牌</strong>') + '</div>' +
        '<div class="reason">' + a.reason + '</div>' +
        '<div class="options">' + side + '</div>' +
        '<div class="estimate"><span>剩余手牌</span><strong>' + (s.hand.length - a.cards.length) + ' 张</strong>' +
        '<span>预计还需</span><strong>' + a.turns + ' 手</strong></div>' +
        '<div class="actions">' + (a.cards && s.target ? b('pass', '过牌', 'secondary') : '') +
        b('confirm', (a.cards ? '确认出牌' : '确认过牌') + icon('next'), 'primary') + '</div>';
    } else body = title + '<p>请核对牌面信息</p>';
    const log = s.log.slice(-3).reverse().map(e => '<div><span>' + name[e.seat] + '</span>' +
      '<b>' + (compact(e.cards) || '过牌') + '</b></div>').join('');
    $('#advice').className = (details ? 'expanded ' : '') + (a && !editing ? 'suggesting' : 'info') + (s.winner ? ' ended' : '');
    $('#advice').innerHTML = body + (log ? '<section class="recent">' + b('history', '最近出牌' + icon('next')) + log + '</section>' : '');
  }
  function renderEntry() {
    const s = state;
    if (s.winner) {
      $('#entry').innerHTML = '<h2>本局共记录 ' + s.log.length + ' 步</h2>' + b('history', '查看记录', 'secondary');
      return;
    }
    const editing = mode === 'hand' || mode === 'target';
    const activeTab = s.turn === 'me' ? 'play' : 'record';
    const tabs = [['hand','我的手牌'],['target','桌面牌'],[activeTab, activeTab === 'play' ? '自选出牌' : '记' + name[s.turn] + '出牌']];
    let top = '<div class="tabs">' + tabs.map(([tab,label]) =>
      b('tab:' + tab, label, tab === mode ? 'selected' : '', !s.hand && tab !== 'hand')).join('') + '</div>';
    if (mode === 'target') {
      top += '<div class="from">' + ['prev','next'].map(x => b('from:' + x, name[x], leader === x ? 'chosen' : '')).join('') + '</div>';
    } else if (!android) top += '<small>10 可用 T，小王 X，大王 Y</small>';
    if (android && mode !== 'play') top += b('scan', icon('scan') + '识牌', 'scan');
    const placeholder = { hand:'点选或输入手牌', target:'先出时留空', play:'点击手牌或输入实际出牌', record:'输入' + name[s.turn] + '出的牌' }[mode];
    let row = '<div class="inputBox"><input id="draft" autocomplete="off" spellcheck="false" maxlength="100" ' +
      (android ? 'readonly ' : '') + 'placeholder="' + placeholder + '" aria-label="' + placeholder +
      '" value="' + esc(android ? compact(draft) : draft) + '">' +
      '<span id="amount">' + parsed().length + ' 张</span>' + b('clear', icon('cross'), '', false, '清空输入') + '</div>';
    if (mode === 'record' && s.target) row += b('pass', '过牌', 'secondary');
    if (mode === 'hand' && s.landlord !== 'me' && !s.log.length && !s.target)
      row += b('start', '地主先出', 'secondary', false, '从地主第一手开始记录');
    row += b('apply', editing ? '应用' : mode === 'play' ? '打出' : '记录', 'primary');
    const keys = [...ranks].map(c => b('key:' + c, fmt(c), (c === 'Y' ? 'red ' : '') +
      (c === 'Y' || c === 'X' ? 'wild' : ''))).join('') + b('delete', icon('back'), '', false, '退格');
    $('#entry').innerHTML = '<div class="entrytop">' + top + '</div><div class="inputRow">' + row +
      '</div><div class="keys">' + keys + '</div>';
    updateKeys();
  }
  function updateKeys() {
    const current = parsed();
    $('#entry').classList.toggle('drafted', Boolean(draft));
    $('#amount').textContent = current.length + ' 张';
    document.querySelectorAll('.keys [data-do^="key:"]').forEach(btn => {
      const c = btn.dataset.do.split(':')[1];
      const count = text => text.split(c).length - 1;
      const max = 'XY'.includes(c) ? 1 : 4;
      const available = mode === 'play' ? count(state.hand) : max -
        (mode === 'hand' ? 0 : count(state.hand)) - (mode === 'record' ? count(state.played) : 0);
      const n = count(current);
      btn.disabled = n >= available;
      btn.dataset.qty = n || '';
    });
    if (mode === 'play') renderTable();
  }
  function render() {
    document.body.dataset.mode = mode;
    $('#toast').hidden = true;
    renderBar();
    renderTable();
    renderEntry();
    renderAdvice();
  }
  function apply(start) {
    if (mode === 'hand' || mode === 'target') {
      const changes = mode === 'hand' ? {hand:draft, start} : {target:draft, leader};
      if (mode === 'hand' && !DDZ.parse(draft)) throw Error('请先录入手牌');
      if (mode === 'hand' && state.turn !== 'me') changes.target = '';
      commit(Game.snapshot(state, changes));
    } else {
      if (!DDZ.parse(draft)) throw Error('请选择要出的牌');
      commit(Game.play(state, draft));
    }
  }
  function input(raw) {
    const next = DDZ.parse(raw);
    const limit = mode === 'hand' ? Game.limit('me',state.landlord) : mode === 'record' ? state[state.turn] : 20;
    if (next.length > limit) throw Error('最多可录入 ' + limit + ' 张牌');
    draft = raw;
    const el = $('#draft');
    el.value = android ? compact(raw) : raw;
    el.scrollLeft = el.scrollWidth;
    updateKeys();
  }
  function showDialog(title, html) {
    const modal = $('#modal');
    modal.innerHTML = '<div class="dialogTop"><h2 id="modalTitle">' + title + '</h2>' +
      b('dismiss', icon('cross'), '', false, '关闭') + '</div>' + html;
    modal.showModal();
  }
  function handle(action) {
    const [key, arg] = action.split(':');
    const s = state;
    if (key === 'liveStart') return window.beginLive();
    if (key === 'tab') {
      if (s.winner || (!s.hand && arg !== 'hand')) return;
      switchTo(arg);
      if (!android) { $('#draft').focus(); $('#draft').select(); }
    } else if (key === 'pick') {
      if (s.turn !== 'me') return;
      switchTo('play');
      const selected = parsed().split(arg).length - 1;
      const have = s.hand.split(arg).length - 1;
      const pos = [...s.hand].reverse().slice(0, Number(action.split(':')[2])).filter(c => c === arg).length;
      const text = parsed();
      input(pos < selected || selected >= have ? text.replace(arg,'') : text + arg);
    } else if (key === 'lord' && s.landlord !== arg) {
      if (s.log.length) return showDialog('更换地主', '<p>更换后，以当前手牌重新分析，清空此前的出牌记录。</p>' +
        b('replace:' + arg, '确定更换', 'primary'));
      commit(Game.snapshot(s, {landlord:arg}), true);
    } else if (key === 'replace') {
      const next = Game.snapshot(s, {landlord:arg, target:''});
      $('#modal').close();
      commit(next);
    } else if (key === 'more' || key === 'less') {
      commit(Game.count(s,arg,s[arg] + (key === 'less' ? -1 : 1)),true);
    } else if (key === 'key') input(draft + arg);
    else if (key === 'clear') input('');
    else if (key === 'delete') {
      draft = draft.trimEnd().replace(/(小王|大王|10|.)$/u,'');
      renderEntry();
    } else if (key === 'from') { leader = arg; renderEntry(); }
    else if (key === 'apply' || key === 'start') apply(key === 'start');
    else if (key === 'confirm') commit(Game.play(s, suggestions[index].cards));
    else if (key === 'pass') commit(Game.play(s, ''));
    else if (key === 'details') { details = !details; renderAdvice(); }
    else if (key === 'option') { index = Number(arg); draft = ''; render(); }
    else if (key === 'undo' && edits.length) {
      state = edits.pop(); resetEditor(); save(); refresh();
    } else if (key === 'new') {
      if (s.demo || !s.hand || s.winner) return commit(Game.blank());
      showDialog('开始新牌局', '<p>当前手牌和记录将清空。误操作可点撤销恢复。</p><div class="actions">' +
        b('dismiss','取消','secondary') + b('reset','新牌局','primary') + '</div>');
    } else if (key === 'dismiss') $('#modal').close();
    else if (key === 'reset' || key === 'demo') {
      $('#modal').close(); commit(key === 'demo' ? Game.demo() : Game.blank());
    } else if (key === 'history') {
      const initialCount = s.played.length - s.log.reduce((n,e) => n + e.cards.length,0);
      const rows = s.log.map((e,i) => '<li><span>' + (i+1) + '</span><strong>' + name[e.seat] +
        '</strong><div>' + (compact(e.cards) || '过牌') + '</div></li>');
      let initial = s.played;
      for (const e of s.log) for (const rank of e.cards) initial = initial.replace(rank, '');
      showDialog('出牌记录', (initialCount ? '<p>开始时的桌面牌　' + name[s.initialLeader || s.leader] + '　' +
        compact(initial) + '</p>' : '') + (rows.length ? '<ol>' + rows.reverse().join('') + '</ol>' :
        '<p>确认实际出牌后，记录会显示在这里。</p>'));
    } else if (key === 'help') {
      showDialog('使用帮助', '<h3>从当前局面开始</h3><p>点新牌局，选择地主位置，用加减键设置两家现在的余牌。录入手牌并应用。跟牌时，点桌面牌，选择最后出牌的一家并录入需要压过的牌。留空代表你先出。</p>' +
        '<h3>逐手跟踪</h3><p>从第一手开始时，如你是农民，可在录完手牌后点地主先出。点击确认出牌采用建议，也可以点手牌自选后打出。依次记录每一家的牌或过牌。连续两家过牌后，牌权自动回到最后出牌方。</p>' +
        '<p>重新应用手牌或桌面牌会从该局面重新计牌。点撤销可以恢复。花色只用于区分同点数的牌。</p>' +
        (android ? '<h3>本地识牌</h3><p>点「实时」可持续分析，点「停止」结束授权。点「识牌」只截取一帧。框选同一行牌的点数，校正后再应用。不同游戏字体、遮挡和截屏限制会影响识别。</p>' :
        '<h3>快捷键</h3><p>输入 3 至 9、10 或 T、J Q K A 2、X 小王、Y 大王，可连续输入。回车提交，Ctrl + Z 撤销上一步（输入框外）。</p>') +
        '<p>标准三人无癞子玩法。建议取决于已知牌面，不保证最优。请遵守所用平台规则。</p>' +
        b('demo','载入示例牌局','secondary') + '<small>Gameviewer ' + (liveCapable ? '1.1.0' : '1.0.0') + '</small>');
    } else if (key === 'scan') window.Scanner.start(mode === 'hand' ? 'hand' : 'target',
      mode === 'hand' ? Game.limit('me', s.landlord) : mode === 'record' ? s[s.turn] : Game.limit(leader, s.landlord) - 1);
  }
  function safely(fn) {
    try { $('#toast').hidden = true; fn(); }
    catch (e) {
      if ($('#modal').open) $('#modal').close();
      toast(e.message);
    }
  }
  document.addEventListener('click', e => {
    const button = e.target.closest('[data-do]');
    if (button && !button.disabled) safely(() => handle(button.dataset.do));
  });
  document.addEventListener('input', e => {
    if (e.target.id !== 'draft') return;
    draft = e.target.value; updateKeys();
  });
  document.addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]')) return;
    if (e.target.id === 'draft') {
      if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); safely(() => apply(false)); }
    } else if (e.ctrlKey && e.key.toLowerCase() === 'z') {
      e.preventDefault(); safely(() => handle('undo'));
    } else if (!android && !e.ctrlKey && !e.altKey && /^[0-9tjqkaxy]$/i.test(e.key) && $('#draft')) {
      $('#draft').focus();
    }
  });
  window.applyScan = (field, cards) => safely(() => {
    if (mode !== 'record') switchTo(field);
    input(cards);
  });
  if (liveCapable) {
    // Live results are transient. Only an explicit handoff imports a new snapshot.
    window.manualGame = {
      snapshot: () => state,
      recommendation: () => suggestions[index],
      edit: (incoming, partial) => {
        if (incoming) return commit(Game.validate(incoming));
        if (partial) {
          // A legible hand is still useful when the table row is uncertain.
          // Leave it as an editable draft until the user verifies it.
          if (state.demo || state.winner) commit(Game.blank(partial.landlord));
          mode = 'hand';
          draft = partial.hand;
          render();
          toast('请核对手牌和地主位置，再点应用');
        } else if (state.demo) commit(Game.blank());
      }
    };
  }
  resetEditor();
  refresh();
  window.gameviewerReady = true;
})();
