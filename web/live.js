// The floating live reader is independent of the manual turn log. It never
// invents passes or persists a screenshot when an opponent moves.
(() => {
  'use strict';
  if (!window.Android || !window.manualGame) return;
  const native = window.Android;
  const manual = window.manualGame;
  const names = Game.name;
  const $ = id => document.getElementById(id);
  const format = cards => [...cards].map(rank => ({ T:'10', X:'小王', Y:'大王' }[rank] || rank)).join(' ');
  const display = cards => format([...cards].reverse().join(''));
  const handLine = cards => cards.length + ' 张　' +
    (cards.length > 13 ? display(cards).replace(/ /g, '') : display(cards));
  const defaults = { hand:[.01,.57,.99,.995], target:[.03,.18,.97,.57] };
  const panel = document.createElement('section');
  panel.id = 'quick';
  panel.innerHTML = `
    <div class="quickResult" aria-live="polite">
      <div class="quickLine"><span id="quickLabel"></span><strong id="quickPlay"></strong></div>
      <div id="quickHand"></div>
    </div>
    <div class="quickSeats">
      <button id="quickLord" title="切换地主位置"></button>
      <button id="quickTarget" title="切换上家、下家或自己先出"></button>
    </div>
    <div class="quickTools">
      <button id="quickToggle"></button>
      <button id="quickCrop">框选</button>
      <button id="quickEdit">手动</button>
    </div>`;
  document.body.appendChild(panel);
  const picker = document.createElement('section');
  picker.id = 'regionEditor';
  picker.innerHTML = `
    <div class="cropToolbar">
      <button id="cropCancel">返回</button>
      <div><button id="handTab">手牌</button><button id="targetTab">桌面牌</button></div>
      <button id="cropApply">保存</button>
    </div>
    <div class="cropStage"><canvas id="regionCanvas"></canvas></div>
    <div class="cropFooter">
      <div><span id="cropHint"></span><strong id="cropRead"></strong></div>
      <button id="cropReset">重置</button>
      <button id="cropStop">停止</button>
    </div>`;
  document.body.appendChild(picker);
  let status = 'stopped', generation = 0, busy = false;
  let expanded = native.isExpanded(), editing = false, image = null, mask = null;
  let regions = null, orientation = '', pending = '', hits = 0;
  let snapshot = null, suggestion = null, issue = '', readHand = '', readTarget = '';
  let landlord = 'me', leader = 'prev', seatChosen = false, base;
  let selected = 'hand', proposed, drag = null, lastKey = '';
  const live = () => status === 'active' || status === 'requesting';
  const set = (id, text) => {
    const el = $(id);
    if (el.textContent !== text) el.textContent = text;
  };
  function roles() {
    const s = manual.snapshot();
    base = s.demo || s.winner ? Game.blank() : s;
    landlord = base.landlord;
    leader = base.leader === 'next' ? 'next' : 'prev';
  }
  function compactMode() {
    document.body.classList.toggle('smallPanel', !expanded);
    document.body.classList.toggle('choosingRegion', expanded && live());
    if (expanded && live() && image && !editing) openCrop();
    if (!expanded && editing) clearCrop();
    if (!expanded) window.scrollTo(0, 0);
    paint();
  }
  function paint() {
    const running = live();
    const s = manual.snapshot();
    const manualReady = !running && !snapshot && !s.demo && !s.winner && s.hand && !issue;
    const result = manualReady ? manual.recommendation() : suggestion;
    const cur = manualReady ? s : snapshot;
    const hand = cur ? cur.hand : readHand;
    const target = cur ? cur.target : readTarget;
    let label, play, detail;
    if (issue || !cur) {
      label = '';
      play = issue || '打开牌桌后开始识牌';
      detail = hand ? handLine(hand) : running ?
        '请让小窗避开牌面' : '手牌变化时自动更新建议';
    } else if (!result) {
      label = '记录';
      play = s.winner ? '本局结束' : '等待' + names[s.turn] + '出牌';
      detail = '点「手动」继续记录';
    } else {
      label = running ? '建议' : snapshot ? '已停' : '建议';
      play = result.cards ? display(result.cards) : '过牌';
      detail = handLine(hand);
    }
    set('quickLabel', label);
    set('quickPlay', play);
    set('quickHand', detail);
    $('quickPlay').className = !label ? 'hint' : play.length > 21 ? 'long' : play.length > 11 ? 'medium' : '';
    $('quickHand').className = hand && hand.length > 13 ? 'crowded' : '';
    set('quickLord', '地主 · ' + names[landlord] + ' ▾');
    const targetLabel = leader === 'me' ? '我先出' : target ? names[leader] + ' ' + display(target) :
      cur && !issue ? names[leader] + ' · 空桌' : '跟' + names[leader];
    set('quickTarget', targetLabel + ' ▾');
    set('quickToggle', status === 'requesting' ? '取消授权' : running ? '停止识牌' : '实时识牌');
    $('quickToggle').className = running ? 'reading' : '';
    $('quickCrop').disabled = status !== 'active' || !image;
    $('quickEdit').disabled = status === 'requesting';
    $('quickEdit').title = running ? '停止识牌并转到手动校正' : '展开手动牌桌';
    $('quickLord').disabled = $('quickTarget').disabled = !running && !!(manualReady || snapshot);
  }
  function forgetReading() {
    pending = lastKey = readHand = readTarget = '';
    hits = 0;
    snapshot = suggestion = null;
  }
  function start() {
    if (live()) return;
    if (expanded) native.resize(false);
    const setup = manual.snapshot();
    base = setup.demo || setup.winner ? Game.blank(landlord) : setup;
    forgetReading();
    orientation = '';
    issue = '请允许本次屏幕共享';
    status = 'requesting';
    generation++;
    paint();
    try { native.startLive(); }
    catch (_) { window.liveStatus('error', '未能开启，请重新尝试'); }
  }
  function stop() {
    if (!live()) return;
    window.liveStatus('stopped', '');
    native.stopLive();
  }
  function chooseManual() {
    const next = snapshot;
    const draft = !next && live() && readHand ? { hand:readHand, landlord } : null;
    stop();
    forgetReading();
    issue = '';
    manual.edit(next, draft);
    roles();
    native.resize(true);
  }
  window.beginLive = () => { roles(); seatChosen = false; start(); };
  window.panelChanged = full => {
    expanded = !!full;
    if (!expanded) {
      for (const dialog of document.querySelectorAll('dialog[open]')) {
        if (dialog.dispatchEvent(new Event('cancel', { cancelable:true }))) dialog.close();
      }
    }
    if (!expanded && !live()) { roles(); forgetReading(); issue = ''; seatChosen = false; }
    if (!expanded && live()) {
      pending = lastKey = '';
      hits = 0;
      issue = '正在复核牌面';
    }
    if (expanded && !live() && snapshot) {
      // Use the same explicit transition as the 手动 control.
      manual.edit(snapshot);
      forgetReading();
    }
    if (expanded && live() && !image) {
      // The native sampler pauses while expanded. Request a compact frame first.
      native.resize(false);
    }
    compactMode();
  };
  window.liveStatus = (state, message) => {
    if (state === 'stopped' && !live()) return;
    if (state === 'requesting' && status !== 'requesting') return;
    if (state === 'active' && status !== 'requesting' && status !== 'active') return;
    status = state;
    if (!live()) {
      generation++;
      busy = false;
      image = mask = null;
      clearCrop();
      if (expanded && document.body.classList.contains('choosingRegion')) native.resize(false);
      if (issue || state === 'error') forgetReading();
      issue = message || (snapshot ? '' : '已停止识牌');
    } else if (state === 'requesting') {
      issue = '请允许本次屏幕共享';
    } else {
      issue = '正在查找手牌…';
    }
    compactMode();
  };
  $('quickToggle').onclick = () => live() ? stop() : start();
  $('quickEdit').onclick = chooseManual;
  $('quickCrop').onclick = () => { if (image) native.resize(true); };
  $('quickLord').onclick = () => {
    landlord = {me:'prev',prev:'next',next:'me'}[landlord];
    seatChosen = true;
    if (live()) recompute();
    paint();
  };
  $('quickTarget').onclick = () => {
    leader = {prev:'next',next:'me',me:'prev'}[leader];
    if (live()) { forgetReading(); issue = '正在复核牌面'; }
    paint();
  };
  function recompute() {
    if (!snapshot && hits < 2) return;
    try {
      const game = Game.snapshot(base, {
        hand:readHand, target:leader === 'me' ? '' : readTarget,
        landlord, leader
      });
      const best = DDZ.suggest(game)[0];
      snapshot = game;
      suggestion = best;
      issue = '';
      lastKey = pending;
    } catch (e) {
      snapshot = suggestion = null;
      issue = readHand.length > Game.limit('me', landlord) ? '请核对地主位置' : '牌面冲突，请重新框选';
    }
  }
  const hints = {
    covered:'小窗挡牌，请移开', cropped:'边缘缺牌，请框选', motion:'等待牌面稳定…',
    ambiguous:'点数不清，请框选', invalid:'牌型冲突，请框选', empty:'未找到手牌，请框选'
  };
  function reject(message, hand = '') {
    forgetReading();
    readHand = hand;
    issue = message;
    paint();
  }
  function accept(reading) {
    const hand = reading.hand;
    const target = leader === 'me' ? null : reading.target;
    if (!hand || !hand.cards || hand.uncertain) {
      return reject(hints[hand && hand.reason] || '等待手牌稳定…', hand && hand.cards);
    }
    if (target && (target.uncertain || (target.cards && !DDZ.classify(target.cards)))) {
      return reject(target.reason === 'covered' ? '小窗挡住桌面牌' : '桌面不清，请框选或选先出', hand.cards);
    }
    readHand = hand.cards;
    readTarget = (target && target.cards) || '';
    const key = readHand + ':' + readTarget;
    if (pending !== key) {
      pending = key;
      hits = 1;
      snapshot = suggestion = null;
      issue = '正在复核 ' + readHand.length + ' 张手牌';
      paint();
      return;
    }
    hits++;
    if (key === lastKey && snapshot) return;
    if (!seatChosen && readHand.length > 17) landlord = 'me';
    recompute();
    paint();
  }
  function loadRegions(which) {
    try {
      const saved = JSON.parse(localStorage.getItem('gv.live.' + which));
      if (['hand','target'].every(k => {
        const a = saved[k];
        return Array.isArray(a) && a.length === 4 && a.every(n => Number.isFinite(n) && n >= 0 && n <= 1)
          && a[2] > a[0] && a[3] > a[1];
      })) return saved;
    } catch (_) { /* No usable persisted regions. */ }
    return { ...defaults };
  }
  window.liveFrame = (url, bounds) => {
    if (status !== 'active' || expanded || busy || !/^data:image\/jpeg;base64,/.test(url)) return;
    const token = generation;
    busy = true;
    const img = new Image();
    img.onerror = () => {
      if (token !== generation) return;
      busy = false;
      reject('画面不可用，请重试');
    };
    img.onload = () => {
      if (token !== generation) return;
      busy = false;
      if (expanded || status !== 'active') return;
      const which = img.naturalWidth > img.naturalHeight ? 'wide' : 'tall';
      if (which !== orientation) {
        orientation = which;
        regions = loadRegions(which);
        forgetReading();
      }
      image = img;
      mask = bounds;
      try {
        accept(Scanner.readFrame(image, leader === 'me' ? {hand:regions.hand} : regions, mask));
      } catch (_) {
        reject('暂时无法识别，请框选');
      }
    };
    img.src = url;
  };

  // Work on a frozen frame. Only normalized coordinates are persisted.
  const canvas = $('regionCanvas');
  function openCrop() {
    if (!image) return;
    editing = true;
    proposed = { ...regions };
    selected = 'hand';
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    drawCrop();
  }
  function clearCrop() {
    editing = false;
    proposed = drag = null;
    canvas.width = canvas.height = 0;
    set('cropRead','');
  }
  function drawCrop(box = proposed[selected], preview = true) {
    if (!image || !editing) return;
    const ctx = canvas.getContext('2d'), w = canvas.width, h = canvas.height;
    ctx.drawImage(image, 0, 0);
    const [x,y,r,b] = box;
    ctx.fillStyle = 'rgba(0,20,16,.56)';
    ctx.beginPath();
    ctx.rect(0,0,w,h);
    ctx.rect(x*w,y*h,(r-x)*w,(b-y)*h);
    ctx.fill('evenodd');
    ctx.lineWidth = Math.max(3,w/320);
    ctx.strokeStyle = '#ffb04e';
    ctx.strokeRect(x*w,y*h,(r-x)*w,(b-y)*h);
    if (mask) {
      ctx.fillStyle = 'rgba(20,35,30,.68)';
      ctx.fillRect(mask[0]*w,mask[1]*h,(mask[2]-mask[0])*w,(mask[3]-mask[1])*h);
    }
    $('handTab').className = selected === 'hand' ? 'current' : '';
    $('targetTab').className = selected === 'target' ? 'current' : '';
    set('cropHint','拖框选一行' + (selected === 'hand' ? '手牌' : '桌面牌') + '点数，避开花色');
    if (preview) {
      const row = Scanner.readFrame(image, {[selected]:box}, mask)[selected];
      set('cropRead', row.uncertain || !row.cards ? (hints[row.reason] || '请重新框选') :
        row.cards.length + ' 张　' + display(row.cards));
    }
  }
  function point(e) {
    const r = canvas.getBoundingClientRect();
    const unit = v => Math.min(1, Math.max(0,v));
    return [unit((e.clientX-r.left)/r.width), unit((e.clientY-r.top)/r.height)];
  }
  function cropBox(e) {
    const [x,y] = point(e);
    return [Math.min(x,drag[0]),Math.min(y,drag[1]),Math.max(x,drag[0]),Math.max(y,drag[1])];
  }
  canvas.onpointerdown = e => { canvas.setPointerCapture(e.pointerId); drag = point(e); };
  canvas.onpointermove = e => { if (drag) drawCrop(cropBox(e), false); };
  canvas.onpointercancel = () => { drag = null; if (editing) drawCrop(); };
  canvas.onpointerup = e => {
    if (!drag) return;
    const box = cropBox(e);
    drag = null;
    if (box[2] - box[0] > .025 && box[3] - box[1] > .012) proposed[selected] = box;
    drawCrop();
  };
  $('handTab').onclick = () => { selected = 'hand'; drawCrop(); };
  $('targetTab').onclick = () => { selected = 'target'; drawCrop(); };
  $('cropReset').onclick = () => { proposed[selected] = defaults[selected]; drawCrop(); };
  $('cropApply').onclick = () => {
    regions = proposed;
    try { localStorage.setItem('gv.live.' + orientation, JSON.stringify(regions)); }
    catch (_) { /* Session-only calibration. */ }
    forgetReading();
    native.resize(false);
  };
  $('cropCancel').onclick = () => native.resize(false);
  $('cropStop').onclick = stop;
  roles();
  compactMode();
})();
