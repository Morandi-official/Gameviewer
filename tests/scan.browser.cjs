// Run with Node, Playwright and Chromium (set CHROMIUM for a system build).
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  try {
    const page = await browser.newPage({ viewport: { width: 740, height: 295 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e));
    await page.route('http://scan.invalid/', route => route.fulfill({
      contentType: 'text/html', body: '<!doctype html><meta charset="utf-8"><title>Scan</title>'
    }));
    await page.goto('http://scan.invalid/');
    const web = file => ({ path: path.join(__dirname, '..', 'web', file) });
    await page.addStyleTag(web('scan.css'));
    await page.addScriptTag(web('engine.js'));
    await page.addScriptTag(web('scan.js'));
    await page.evaluate(() => {
      window.calls = [];
      window.Android = {
        capture() { calls.push('capture'); },
        resize(expand) { calls.push(expand); }
      };
      window.applyScan = (field, cards) => calls.push([field, cards]);

      // Synthetic overlapping cards. Alternate black/red glyphs, render the
      // suits below, compress the type horizontally and add JPEG artifacts.
      function drawRow(ctx, { text, y, font = 'bold 44px sans-serif', vertical, lifted = -1 }) {
        const step = 64;
        const x0 = (1380 - step * (text.length + 1)) / 2;
        [...text].forEach((r, i) => {
          const x = x0 + step * i;
          ctx.save();
          if (lifted === i) ctx.translate(0, -42);
          ctx.fillStyle = '#fffef8';
          ctx.strokeStyle = '#afafaf';
          ctx.beginPath();
          ctx.roundRect(x, y - 46, 136, 190, 10);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = r === 'Y' || r !== 'X' && i % 2 ? '#dd3435' : '#15233b';
          ctx.font = font;
          ctx.textAlign = 'center';
          ctx.translate(x + step / 2, y);
          ctx.scale(.93, 1);
          if (r === 'X' || r === 'Y') {
            if (vertical) {
              ctx.font = 'bold 19px sans-serif';
              [...'JOKER'].forEach((c, j) => ctx.fillText(c, 0, -23 + j * 19));
            } else {
              ctx.fillText(r === 'X' ? '小' : '大', 0, 0);
              ctx.fillText('王', 0, 48);
            }
          } else {
            ctx.fillText(r === 'T' ? '10' : r, 0, 0);
            ctx.fillText('♠♥♣♦'[i % 4], 0, 48);
          }
          ctx.restore();
        });
      }
      function screenshot(scale, rows) {
        const canvas = document.createElement('canvas');
        canvas.width = 1380 * scale;
        canvas.height = 760 * scale;
        const ctx = canvas.getContext('2d');
        ctx.scale(scale, scale);
        ctx.fillStyle = '#306055';
        ctx.fillRect(0, 0, 1380, 760);
        for (const row of rows) drawRow(ctx, row);
        return canvas.toDataURL('image/jpeg', .81);
      }
      window.sample = params => {
        Scanner.start(params.field, params.maxCards);
        receiveScreen(screenshot(params.scale, [params]));
      };
      window.readLive = async ({ hand = '', target = '', vertical, lifted, mask, regions, scale = 1 }) => {
        const image = new Image();
        image.src = screenshot(scale, [
          { text: target, y: 248, vertical },
          { text: hand, y: 546, vertical, lifted }
        ]);
        await image.decode();
        return Scanner.readFrame(image, regions || {
          hand: [.01, .57, .99, 1], target: [.03, .18, .97, .57]
        }, mask);
      };
    });
    const open = async (text, options) => {
      await page.evaluate(params => sample(params), {
        text, field: 'hand', font: 'bold 44px sans-serif', scale: 1, y: 546, ...options
      });
      await page.waitForSelector('#gvscan .gs-result');
    };
    const result = () => page.locator('#gvscan [data-rank]').evaluateAll(
      buttons => buttons.map(b => b.dataset.rank).join(''));
    const click = name => page.locator('#gvscan [data-action="' + name + '"]').click();

    for (const [text, options] of [
      ['3456789TJQKA2'],
      ['XY2AAKQJT998763', { font: 'bold 40px serif', scale: .89 }],
      ['XY2AAKQJT998763', { font: '44px sans-serif', scale: .5 }],
      ['XY2AAKQJT998763', { vertical: true }],
      ['8', { field: 'target', y: 288 }],
      ['QQ', { field: 'target', y: 288 }]
    ]) {
      await open(text, options);
      assert.equal(await result(), text);
      await click('cancel');
    }
    await page.setViewportSize({ width: 364, height: 498 });
    await open('AKQJT');
    const area = await page.locator('#gvscan canvas').boundingBox();
    await page.mouse.move(area.x + area.width * .32, area.y + area.height * .65);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width * .5, area.y + area.height * .75);
    await page.mouse.up();
    assert.equal(await result(), 'AKQ');
    await click('apply');
    assert.deepEqual(await page.evaluate(() => calls.slice(-4)), [
      'capture', true, false, ['hand', 'QKA']
    ]);
    await open('AKQJT');
    assert.equal(await result(), 'AKQ');
    await click('reset');
    assert.equal(await result(), 'AKQJT');
    await page.locator('.gs-keys button').first().click();
    await page.locator('#gvscan input').check();
    await click('apply');
    assert.deepEqual(await page.evaluate(() => calls.at(-1)), ['hand', '3TJQK']);
    await open('AKQJT');
    assert.equal(await result(), '3KQJT');
    await click('forget');
    await click('reset');
    assert.equal(await result(), 'AKQJT');
    await click('cancel');

    await page.evaluate(() => { Android.isExpanded = () => true; calls.length = 0; });
    await open('QQ', { field: 'target', y: 288, maxCards: 1 });
    await click('apply');
    assert.match(await page.locator('.gs-note').innerText(), /最多录入 1 张/);
    await page.locator('.gs-keys button').last().click();
    await click('apply');
    assert.deepEqual(await page.evaluate(() => calls), ['capture', ['target', 'Q']]);

    await open('34', { field: 'target', y: 270 });
    await click('apply');
    assert.match(await page.locator('.gs-note').innerText(), /牌型/);
    await click('cancel');
    await page.evaluate(() => { Scanner.start('target'); screenError('取消授权'); });
    assert.equal(await page.locator('.gs-wait span').innerText(), '取消授权');
    await page.locator('.gs-wait button').click();
    assert.equal(await page.locator('#gvscan').count(), 0);

    // Consecutive JPEG frames on a single page must never reuse a previous
    // hand or trick. The two rows are independent and can be masked separately.
    const live = options => page.evaluate(opts => readLive(opts), options);
    const hand = 'YX22AAKQQJTT99876543', short = 'YX2AAKQQJTT998763';
    const target = '77788', corner = [0, 0, .24, .36];
    assert.equal(hand.length, 20);
    assert.equal(short.length, 17);
    for (const options of [
      { hand, target, mask: corner },
      { hand: short, target: 'KQJT9', vertical: true },
      { hand: '22AAKQQJTT9987654', target: '33' },
      { hand, target: 'QQ', scale: .75 },
      { hand: short, target: 'T', scale: .89 },
      { hand: '32', target: 'YX', vertical: true }
    ]) {
      const result = await live(options);
      for (const field of ['hand', 'target']) {
        const row = result[field];
        assert.equal(row.raw, options[field]);
        assert.equal(row.cards, await page.evaluate(t => DDZ.parse(t), options[field]));
        assert.equal(row.uncertain, false, JSON.stringify(row));
        assert.equal(row.reason, '');
      }
    }
    const blank = await live({ mask: corner });
    assert.deepEqual(blank.hand, { raw: '', cards: '', reason: 'empty', confidence: 0, uncertain: false });
    assert.deepEqual(blank.target, blank.hand);
    const obscured = await live({ hand, target, mask: [.4, .5, .6, .8] });
    assert.equal(obscured.hand.reason, 'covered');
    assert.equal(obscured.hand.uncertain, true);
    assert.equal(obscured.target.raw, target);
    const hidden = await live({ hand, target, mask: [0, .1, 1, .57] });
    assert.equal(hidden.target.reason, 'covered');
    assert.equal(hidden.target.raw, '');
    assert.equal(hidden.hand.raw, hand);
    const cropped = await live({ hand, regions: { hand: [.13, .57, .99, 1] } });
    assert.equal(cropped.hand.reason, 'cropped');
    assert.ok(!('target' in cropped));
    const cutJokers = await live({ hand, vertical: true, regions: { hand: [.01, .61, .99, .75] } });
    assert.equal(cutJokers.hand.reason, 'cropped');
    assert.equal(cutJokers.hand.uncertain, true);
    for (const lifted of [0, 6]) {
      const moving = await live({ hand, lifted });
      assert.equal(moving.hand.uncertain, true);
      assert.equal(moving.hand.reason, 'motion');
    }
    const impossible = await live({ target: '33333', regions: { target: [.03, .18, .97, .57] } });
    assert.equal(impossible.target.reason, 'invalid');
    assert.equal(impossible.target.cards, '');
    assert.equal(await page.locator('#gvscan').count(), 0);
    assert.deepEqual(errors, []);
    console.log('One-shot and live JPEG rows, crops, masks, movement and corrections passed.');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
