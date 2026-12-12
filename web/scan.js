// On-device rank reader for single captures and live horizontal card rows.
(() => {
  'use strict';

  const ranks = '3456789TJQKA2XY';
  const display = r => ({ T: '10', X: '小王', Y: '大王' }[r] || r);
  const width = 16, height = 24;
  const memoryKey = 'gv.rank-masks.1';
  let templates;

  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem(key)) || fallback; }
    catch (_) { return fallback; }
  }

  function save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); }
    catch (_) { /* Some WebViews disable storage for local files. */ }
  }

  function canvas(w, h) {
    const el = document.createElement('canvas');
    el.width = w;
    el.height = h;
    return el.getContext('2d', { willReadFrequently: true });
  }

  // Compare silhouettes after independently scaling the two axes. Corner
  // labels are often narrower than their regular typeface on a phone.
  function silhouette(bits, stride, box) {
    const values = new Uint8Array(width * height);
    for (let y = 0; y < height * 2; y++) {
      const row = (box.y + Math.floor((y + .5) * box.h / (height * 2))) * stride;
      for (let x = 0; x < width * 2; x++) {
        if (bits[row + box.x + Math.floor((x + .5) * box.w / (width * 2))]) {
          values[(y >> 1) * width + (x >> 1)]++;
        }
      }
    }
    return values;
  }

  function similarity(a, b) {
    let diff = 0, sum = 0;
    for (let j = 0; j < a.length; j++) {
      diff += Math.abs(a[j] - b[j]);
      sum += a[j] + b[j];
    }
    return sum ? 1 - diff / sum : 0;
  }

  function buildTemplates() {
    const ctx = canvas(112, 88), bank = [], seen = new Set();
    for (const font of ['sans-serif', 'serif', 'monospace', 'sans-serif-condensed']) {
      for (const weight of [400, 700]) {
        ctx.font = weight + ' 60px ' + font;
        for (const rank of '3456789TJQKA210小大王ER♠♥♣♦') {
          ctx.clearRect(0, 0, 112, 88);
          ctx.fillText(display(rank), 5, 67);
          const pixels = ctx.getImageData(0, 0, 112, 88).data;
          const bits = new Uint8Array(112 * 88);
          let x = 112, y = 88, r = 0, b = 0;
          for (let i = 0; i < bits.length; i++) {
            if (pixels[i * 4 + 3] < 120) continue;
            bits[i] = 1;
            x = Math.min(x, i % 112);
            y = Math.min(y, Math.floor(i / 112));
            r = Math.max(r, i % 112);
            b = Math.max(b, Math.floor(i / 112));
          }
          const box = { x, y, w: r - x + 1, h: b - y + 1 };
          if (box.w <= 0) continue;
          const mask = silhouette(bits, 112, box);
          const key = rank + mask.join('');
          if (!seen.has(key)) bank.push({ rank, mask });
          seen.add(key);
        }
      }
    }
    for (const [rank, masks] of Object.entries(read(memoryKey, {}))) {
      if (!ranks.includes(rank) || !Array.isArray(masks)) continue;
      for (const str of masks) {
        if (/^[0-4]{384}$/.test(str)) bank.push({ rank, mask: Uint8Array.from(str), learned: true });
      }
    }
    return bank;
  }

  function predict(box, bits, w) {
    if (!templates) templates = buildTemplates();
    box.mask = silhouette(bits, w, box);
    const scores = {};
    for (const t of templates) {
      if (t.rank === 'T' && box.w / box.h < .81 && !t.learned) continue;
      const s = similarity(box.mask, t.mask) + (t.learned ? .025 : 0);
      scores[t.rank] = Math.max(scores[t.rank] || 0, s);
    }
    const sorted = Object.keys(scores).sort((a, b) => scores[b] - scores[a]);
    box.rank = sorted[0];
    box.score = scores[box.rank];
    box.margin = box.score - scores[sorted[1]];
    box.certain = box.score > .79 && box.margin > .035;
    return box;
  }

  // Connect horizontal ink runs to the previous line, including diagonals.
  // Most of a frame is dark table. Walking these long runs is much cheaper
  // than queueing each pixel and visiting all eight neighbours twice a second.
  function inkBlobs(bits, w, h) {
    const blobs = [];
    let prev = [];
    for (let y = 0; y < h; y++) {
      const runs = [], base = y * w;
      let k = 0, x = 0;
      while (x < w) {
        if (!bits[base + x]) { x++; continue; }
        const l = x;
        let red = 0;
        while (x < w && bits[base + x]) {
          if (bits[base + x] === 2) red++;
          x++;
        }
        const r = x - 1;
        while (k < prev.length && prev[k].r < l - 1) k++;
        let blob;
        for (let i = k; i < prev.length && prev[i].l <= r + 1; i++) {
          let other = prev[i].blob;
          while (other.parent) other = other.parent;
          if (!blob) blob = other;
          if (blob === other) continue;
          other.parent = blob;
          blob.x = Math.min(blob.x, other.x);
          blob.y = Math.min(blob.y, other.y);
          blob.r = Math.max(blob.r, other.r);
          blob.count += other.count;
          blob.red += other.red;
        }
        if (!blob) {
          blob = { x: l, y, r, b: y, red: 0, count: 0, parent: null };
          blobs.push(blob);
        }
        blob.x = Math.min(blob.x, l);
        blob.r = Math.max(blob.r, r);
        blob.b = y;
        blob.count += r - l + 1;
        blob.red += red;
        runs.push({ l, r, blob });
      }
      prev = runs;
    }
    return blobs;
  }

  // Find connected dark or red glyphs surrounded by light card faces.
  // Filtering the perimeter rejects most table decorations and button text.
  function components({ data, width: w, height: h }) {
    const bits = new Uint8Array(w * h);
    const white = new Uint8Array(w * h);
    let paperPixels = 0;
    for (let i = 0; i < bits.length; i++) {
      if (data[4 * i + 3] === 0) continue; // transparent overlay exclusion
      const r = data[4 * i], g = data[4 * i + 1], b = data[4 * i + 2];
      if (r > 172 && g > 168 && b > 150 && Math.abs(r - g) < 55) {
        white[i] = 1;
        paperPixels++;
      }
      else if (r > g + 45 && r > b + 25 && g < 154) bits[i] = 2;
      else if (r * 3 + g * 6 + b < 1480) bits[i] = 1;
    }
    if (paperPixels < 12) return { boxes: [], bits, w };
    const found = [];
    for (const { x, y, r, b, count, red, parent } of inkBlobs(bits, w, h)) {
      if (parent) continue;
      const bw = r - x + 1, bh = b - y + 1;
      if (bh < 6 || bh > 158 || bw < 2 || bw < .12 * bh || bw > 1.8 * bh ||
          count < .1 * bh * bw || count > .94 * bh * bw) continue;
      let paper = 0, perimeter = 0;
      for (let j = Math.max(0, x - 1); j <= Math.min(w - 1, r + 1); j++) {
        if (y) { paper += white[(y - 1) * w + j]; perimeter++; }
        if (b < h - 1) { paper += white[(b + 1) * w + j]; perimeter++; }
      }
      for (let j = y; j <= b; j++) {
        if (x) { paper += white[j * w + x - 1]; perimeter++; }
        if (r < w - 1) { paper += white[j * w + r + 1]; perimeter++; }
      }
      // The narrow central stroke in 小 can be flanked by its other strokes.
      if (paper < perimeter * (bw < .48 * bh ? .44 : .58)) continue;
      found.push({ x, y, w: bw, h: bh, red: red > count / 2 });
    }
    // Avoid unbounded work on a capture full of small print.
    const boxes = found.sort((a, b) => b.h - a.h).slice(0, 180);
    for (const box of boxes) predict(box, bits, w);
    return { boxes: joinJokers(boxes, bits, w, h), bits, w };
  }

  function joinJokers(boxes, bits, w, h) {
    const used = new Set(), extra = [];
    const center = a => a.x + a.w / 2;
    for (const a of boxes) {
      if (used.has(a)) continue;
      // 小 has three disconnected strokes. Join only if the combined
      // silhouette matches the character, to avoid joining adjacent cards.
      if (a.w < .52 * a.h) {
        const sides = boxes.filter(b => b.red === a.red && b.h < a.h * .76 &&
          b.y > a.y && b.y + b.h < a.y + a.h && Math.abs(center(a) - center(b)) < a.h * .7);
        if (sides.length === 2) {
          const x = Math.min(a.x, ...sides.map(b => b.x));
          const r = Math.max(a.x + a.w, ...sides.map(b => b.x + b.w));
          const joint = predict({ x, y: a.y, w: r - x, h: a.h }, bits, w);
          if (joint.rank === '小') {
            [a, ...sides].forEach(b => used.add(b));
            extra.push(joint);
            continue;
          }
        }
      }
      if (a.rank !== 'J') continue;
      // A vertical JOKER legend is usually printed in black or red.
      const column = boxes.filter(b => b.y >= a.y && b.y < a.y + 8 * a.h &&
        Math.abs(center(b) - center(a)) < .5 * a.h && b.red === a.red)
        .sort((b, c) => b.y - c.y).slice(0, 5);
      const matches = (b, i) => b.rank === 'J0KER'[i] || i === 1 && b.rank === 'Q';
      const match = column.filter(matches).length;
      // Narrow manual crops sometimes end halfway down a JOKER legend.
      // Surface the partial column instead of silently dropping a high card.
      const partial = column.length >= 2 && column.length < 5 &&
        a.y + a.h * 7 >= h && column.slice(0, 3).every(matches);
      if (partial || column.length === 5 && match >= 4) {
        column.forEach(b => used.add(b));
        const score = column.reduce((n, b) => n + b.score, 0) / column.length;
        extra.push({ x: a.x, y: a.y, w: a.w, h: a.h * 2, rank: a.red ? 'Y' : 'X',
          score, partial, margin: match === 5 ? .10 : .025, certain: false });
      }
    }
    return extra.concat(boxes.filter(b => !used.has(b) && !'♠♥♣♦王'.includes(b.rank)));
  }

  function rowOf(seed, { boxes, bits, w }) {
    const row = boxes.filter(b => {
      const vertical = !b.mask || !seed.mask;
      const h = Math.max(seed.h, b.h);
      return Math.abs(b.y - seed.y) < (vertical ? .5 : .27) * h &&
        Math.abs(b.h - seed.h) < (vertical ? .55 : .35) * h;
    }).sort((a, b) => a.x - b.x);
    const result = [];
    for (let i = 0; i < row.length; i++) {
      const a = row[i], b = row[i + 1];
      // 10 is normally split into two connected components.
      if (b && b.x - a.x - a.w < a.h * .34 && a.red === b.red &&
          (a.rank === '1' || b.rank === '0') && b.x > a.x + a.w * .65) {
        const x = a.x, y = Math.min(a.y, b.y);
        const joint = predict({ x, y, w: b.x + b.w - x, h: Math.max(a.y + a.h, b.y + b.h) - y }, bits, w);
        if (joint.rank === 'T' || (a.rank === '1' && b.rank === '0')) {
          if (a.rank === '1' && b.rank === '0') {
            joint.score = Math.max(joint.score, Math.min(a.score, b.score));
            joint.margin = Math.max(joint.margin, Math.min(a.margin, b.margin));
          }
          result.push({ ...joint, rank: 'T' });
          i++;
          continue;
        }
      }
      result.push(a);
    }
    return result;
  }

  function readRow(imageData) {
    const data = components(imageData);
    const inspected = new Set();
    let best = [], score = 0;
    for (const box of data.boxes) {
      // Different anchors can yield overlapping rows. A tall Q or a small
      // joker must not suppress the normal-height anchor of the whole hand.
      const key = box.y + '/' + box.h + '/' + Boolean(box.mask);
      if (inspected.has(key)) continue;
      inspected.add(key);
      const row = rowOf(box, data);
      const weight = row.reduce((s, b) => s + Math.pow(Math.max(0, b.score - .50), 2), 0);
      // Prefer large, well aligned ranks over the row of suits below them.
      const meanHeight = row.reduce((s, b) => s + b.h, 0) / row.length;
      const quality = weight * Math.sqrt(meanHeight) * (1 - .25 * box.y / imageData.height);
      if (quality > score) {
        score = quality;
        best = row;
      }
    }
    return { row: best, boxes: data.boxes };
  }

  function rankOf(b) {
    const rank = b.rank === '大' ? 'Y' : b.rank === '小' ? 'X' : b.rank;
    return ranks.includes(rank) && b.score >= .61 ? rank : '?';
  }

  function recognize(imageData) {
    const { row } = readRow(imageData);
    if (row.length > 20) return [];
    return row.map(b => {
      const rank = rankOf(b);
      return { rank, mask: b.mask, uncertain: rank === '?' || !b.certain };
    });
  }

  // A live result is a reading of *one* frame. The caller confirms stability
  // over time; this layer detects clipping, split rows and unreadable glyphs.
  function pixelRect(rect, w, h) {
    if (!Array.isArray(rect) || rect.length !== 4 || !rect.every(Number.isFinite)) return null;
    const [l, t, r, b] = rect.map(v => Math.min(1, Math.max(0, v)));
    if (r <= l || b <= t) return null;
    return [Math.floor(l * w), Math.floor(t * h), Math.ceil(r * w), Math.ceil(b * h)];
  }

  function median(numbers) {
    return numbers.sort((a, b) => a - b)[Math.floor((numbers.length - 1) / 2)];
  }

  function rowIssue(row, boxes, pixels, cover) {
    const { data, width: w, height: h } = pixels;
    if (cover && (cover[2] - cover[0]) * (cover[3] - cover[1]) > w * h * .6) return 'covered';
    if (!row.length) return 'empty';
    const center = b => b.x + b.w / 2;
    const height = median(row.map(b => b.h));
    const top = median(row.map(b => b.y));
    const gaps = row.slice(1).map((b, i) => center(b) - center(row[i]));
    const step = gaps.length ? median(gaps) : height * 1.5;
    // A floating panel over a distant corner of the table is harmless. Only
    // distrust a panel across the row or directly beside its outermost card.
    if (cover && cover[1] < top + height && cover[3] > top &&
        cover[0] < center(row[row.length - 1]) + step &&
        cover[2] > center(row[0]) - step) return 'covered';
    // A cut digit can be split into several fragments too small to classify.
    // Look for alternating paper and ink at either end of the same baseline.
    function clipped(x) {
      let dark = 0, light = 0;
      for (let y = top; y < Math.min(h, top + height); y++) {
        const p = (y * w + x) * 4;
        if (data[p + 1] < 140) dark++;
        if (data[p] > 175 && data[p + 1] > 172 && data[p + 2] > 154) light++;
      }
      return dark >= height * .12 && light >= height * .12;
    }
    if (row.some(b => b.partial || b.x <= 0 || b.y <= 0 || b.x + b.w >= w || b.y + b.h >= h) ||
        center(row[0]) < 1.4 * step && clipped(0) ||
        w - center(row[row.length - 1]) < 1.4 * step && clipped(w - 1)) return 'cropped';
    if (row.length > 20) return 'invalid';
    // Cards in transit can leave an interior gap or a second baseline.
    // This geometric check also catches dropped ranks in an otherwise clear row.
    if (gaps.some(d => d < .56 * step || d > 1.58 * step)) return 'motion';
    if (boxes.some(b => b.h >= height * .68 && b.h < height * 1.52 &&
        Math.abs(b.y - top) > height * .34 && b.score > .78 && rankOf(b) !== '?' &&
        row.every(a => Math.abs(center(a) - center(b)) > step * .49))) return 'motion';
    if (row.some(b => b.score < .74 || b.margin < .018 || rankOf(b) === '?')) return 'ambiguous';
    return '';
  }

  function liveRow(image, rect, panel) {
    const empty = reason => ({ cards: '', raw: '', uncertain: reason !== 'empty', reason, confidence: 0 });
    if (!rect) return empty('invalid');
    const [x, y, right, bottom] = rect, w = right - x, h = bottom - y;
    if (w < 4 || h < 6) return empty('invalid');
    const ctx = canvas(w, h);
    ctx.drawImage(image, x, y, w, h, 0, 0, w, h);
    let cover = null;
    if (panel) {
      const l = Math.max(0, panel[0] - x), t = Math.max(0, panel[1] - y);
      const r = Math.min(w, panel[2] - x), b = Math.min(h, panel[3] - y);
      if (r > l && b > t) {
        cover = [l, t, r, b];
        ctx.clearRect(l, t, r - l, b - t);
      }
    }
    const pixels = ctx.getImageData(0, 0, w, h);
    ctx.canvas.width = 0; // discard the backing store before inspecting the next crop
    const { row, boxes } = readRow(pixels);
    let reason = rowIssue(row, boxes, pixels, cover);
    if (!row.length) return empty(reason);
    const raw = row.map(rankOf).join('');
    const confidence = Math.min(1, ...row.map(b => b.score));
    let cards = '';
    if (raw.length <= 20 && !raw.includes('?')) {
      try { cards = window.DDZ.parse(raw); }
      catch (_) { if (!reason) reason = 'invalid'; }
    }
    return { cards, raw, uncertain: Boolean(reason), reason, confidence };
  }

  // Coordinates are fractions of the original decoded screenshot. Do not
  // retain the image, canvas, or readings across calls or between sessions.
  function readFrame(image, regions, mask) {
    const w = image.naturalWidth, h = image.naturalHeight;
    const panel = pixelRect(mask, w, h), readings = {};
    for (const key of ['hand', 'target']) {
      if (regions[key]) readings[key] = liveRow(image, pixelRect(regions[key], w, h), panel);
    }
    return readings;
  }

  // Keep the screenshot in the dialog only. Stored calibration consists of
  // normalized crop coordinates and, on opt-in, corrected binary glyph masks.
  let active = null;

  function start(field, maxCards = 20) {
    if (active || !['hand', 'target'].includes(field)) return;
    const modal = document.createElement('dialog');
    modal.id = 'gvscan';
    modal.lang = 'zh-CN';
    modal.setAttribute('aria-label', '识别牌面');
    modal.innerHTML = '<div class="gs-wait"><span>正在请求截屏…</span><button type="button">取消</button></div>';
    document.body.appendChild(modal);
    const state = active = { field, modal, maxCards };
    modal.addEventListener('cancel', event => {
      event.preventDefault();
      close(state);
    });
    modal.querySelector('button').onclick = () => close(state);
    modal.showModal();
    try { window.Android.capture(); }
    catch (_) { window.screenError('无法截屏，请在安卓悬浮窗中使用此功能。'); }
  }

  function close(state) {
    if (active !== state) return;
    active = null;
    state.modal.close();
    state.modal.remove();
    if (state.expanded && window.Android && window.Android.resize) window.Android.resize(false);
  }

  window.screenError = message => {
    if (!active) return;
    const notice = active.modal.querySelector('.gs-wait span');
    if (notice) notice.textContent = String(message || '未获取到画面，请重新授权并重试。');
  };

  window.receiveScreen = dataUrl => {
    const state = active;
    if (!state || state.loading) return;
    if (typeof dataUrl !== 'string' || !/^data:image\/(jpeg|jpg|png|webp);base64,/.test(dataUrl)) {
      window.screenError('截屏格式错误，请重试。');
      return;
    }
    state.loading = true;
    const image = new Image();
    image.onerror = () => {
      if (active === state) window.screenError('无法读取截屏，请重试。');
    };
    image.onload = () => {
      if (active !== state) return;
      if (window.Android && window.Android.resize &&
          !(window.Android.isExpanded && window.Android.isExpanded())) {
        window.Android.resize(true);
        state.expanded = true;
      }
      review(state, image);
    };
    image.src = dataUrl;
  };

  function review(state, image) {
    const { modal, field, maxCards } = state;
    const isHand = field === 'hand';
    modal.innerHTML = `
      <div class="gs-top"><button data-action="cancel">取消</button>
        <strong>识别${isHand ? '手牌' : '桌面牌'}</strong>
        <button data-action="apply">确认录入</button>
      </div>
      <div class="gs-main">
        <div class="gs-preview">
          <div class="gs-picture"></div>
          <div class="gs-bar">
            <span>拖框选一行点数，避开花色</span>
            <button data-action="reset">默认框</button>
          </div>
        </div>
        <div class="gs-edit">
          <div class="gs-result" aria-label="识别结果"></div>
          <div class="gs-note" role="status"></div>
          <div class="gs-keys"></div>
          <div class="gs-bar">
            <label><input type="checkbox">记住校正的字形</label>
            <button data-action="forget">清除字形</button>
          </div>
        </div>
      </div>`;
    const find = sel => modal.querySelector(sel);
    const action = name => find('[data-action="' + name + '"]');
    const note = find('.gs-note'), strip = find('.gs-result');
    const w = image.naturalWidth, h = image.naturalHeight;
    const ctx = canvas(w, h), stage = ctx.canvas;
    find('.gs-picture').appendChild(stage);
    const cropKey = 'gv.crop.1.' + field + (w > h ? '.wide' : '.tall');
    const initial = isHand ? [.01, .57, .99, 1] : [.03, .2, .97, .62];
    let crop = read(cropKey, initial);
    let items = [], selected = 0;
    let drag = null;
    const button = (parent, content, fn) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = content;
      btn.onclick = fn;
      parent.appendChild(btn);
      return btn;
    };
    function render() {
      strip.textContent = '';
      strip.classList.toggle('gs-many', items.length >= 8);
      items.forEach((item, i) => {
        const btn = button(strip, display(item.rank), () => { selected = i; render(); });
        btn.dataset.rank = item.rank;
        if (item.uncertain) btn.classList.add('gs-check');
        btn.setAttribute('aria-pressed', String(i === selected));
      });
      if (items.length < maxCards) {
        const plus = button(strip, '+', () => { selected = items.length; render(); });
        plus.setAttribute('aria-label', '补牌');
        plus.setAttribute('aria-pressed', String(selected === items.length));
      }
      const current = strip.children[selected];
      if (current) {
        if (current.offsetLeft < strip.scrollLeft) strip.scrollLeft = current.offsetLeft;
        if (current.offsetLeft + current.offsetWidth > strip.scrollLeft + strip.clientWidth) {
          strip.scrollLeft = current.offsetLeft + current.offsetWidth - strip.clientWidth;
        }
      }
      if (!items.length) note.textContent = '未找到点数，请重框或点下方牌键补录';
      else note.textContent = items.length + ' 张 · ' + (items.some(i => i.uncertain) ?
        '橙色待核对，点选后可改牌' : items.length < maxCards ?
          '点选改牌，点 ＋ 补牌，留意双王' : '点选改牌，请核对点数和双王');
    }
    for (const rank of ranks) {
      button(find('.gs-keys'), display(rank), () => {
        if (selected === items.length && selected >= maxCards) {
          note.textContent = '最多录入 ' + maxCards + ' 张牌';
          return;
        }
        items[selected] = { ...items[selected], rank, corrected: true, uncertain: false };
        selected++;
        render();
      });
    }
    button(find('.gs-keys'), '删除', () => {
      if (selected === items.length && selected) selected--;
      items.splice(selected, 1);
      render();
    });

    function draw(rect, scan) {
      const x = Math.floor(w * rect[0]), y = Math.floor(h * rect[1]);
      const cw = Math.max(1, Math.ceil(w * rect[2]) - x);
      const ch = Math.max(1, Math.ceil(h * rect[3]) - y);
      ctx.drawImage(image, 0, 0);
      if (scan) {
        items = recognize(ctx.getImageData(x, y, cw, ch));
        selected = 0;
        render();
      }
      ctx.fillStyle = 'rgba(9,24,20,.55)';
      ctx.fillRect(0, 0, w, y);
      ctx.fillRect(0, y + ch, w, h - y - ch);
      ctx.fillRect(0, y, x, ch);
      ctx.fillRect(x + cw, y, w - x - cw, ch);
      ctx.strokeStyle = '#ffbb58';
      ctx.lineWidth = Math.max(2, w / 290);
      ctx.strokeRect(x, y, cw, ch);
    }
    function point(event) {
      const r = stage.getBoundingClientRect();
      const clamp = v => Math.max(0, Math.min(v, 1));
      return [clamp((event.clientX - r.left) / r.width),
        clamp((event.clientY - r.top) / r.height)];
    }
    function rectangle(event) {
      const [x, y] = point(event);
      return [Math.min(drag[0], x), Math.min(drag[1], y),
        Math.max(drag[0], x), Math.max(drag[1], y)];
    }
    stage.onpointerdown = event => {
      if (!event.isPrimary) return;
      stage.setPointerCapture(event.pointerId);
      drag = point(event);
    };
    stage.onpointermove = event => {
      if (drag && event.isPrimary) draw(rectangle(event), false);
    };
    stage.onpointerup = event => {
      if (!drag || !event.isPrimary) return;
      const box = rectangle(event);
      drag = null;
      if ((box[2] - box[0]) * w < 9 || (box[3] - box[1]) * h < 10) {
        draw(crop, false);
        note.textContent = '请从左上拖到右下框选一行点数';
        return;
      }
      crop = box;
      draw(crop, true);
    };
    stage.onpointercancel = () => { drag = null; draw(crop, false); };

    action('cancel').onclick = () => close(state);
    action('reset').onclick = () => { crop = initial; draw(crop, true); };
    action('forget').onclick = () => {
      save(memoryKey, {});
      templates = null;
      note.textContent = '已清除记住的字形';
    };
    action('apply').onclick = () => {
      if (items.length > maxCards) {
        note.textContent = '最多录入 ' + maxCards + ' 张牌，请重框或删除多余点数';
        return;
      }
      if (!items.length || items.some(i => i.rank === '?')) {
        note.textContent = '请补全牌面并修正问号后再录入';
        return;
      }
      let cards;
      try {
        cards = window.DDZ.parse(items.map(i => i.rank).join(''));
        if (!isHand && !window.DDZ.classify(cards)) throw Error('桌面牌不成牌型，请校正');
      } catch (error) {
        note.textContent = error.message;
        return;
      }
      if (find('input').checked) {
        const memory = read(memoryKey, {});
        for (const item of items) {
          if (!item.mask || !item.corrected) continue;
          const masks = memory[item.rank] || [];
          memory[item.rank] = [...new Set([item.mask.join(''), ...masks])].slice(0, 4);
        }
        save(memoryKey, memory);
        templates = null;
      }
      save(cropKey, crop);
      close(state);
      window.applyScan(field, cards);
    };
    draw(crop, true);
  }

  window.Scanner = { start, readFrame };
})();
