// Exercise the same JPEG -> OCR -> stable snapshot -> advice path as the Android bridge.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');

async function main() {
  const browser = await chromium.launch({ executablePath:process.env.CHROMIUM });
  try {
    const small = {width:236,height:144}, full = {width:388,height:615};
    const page = await browser.newPage({ viewport:small, hasTouch:true });
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('https://gameviewer.invalid/**', route => route.fulfill({
      path:path.join(__dirname, '../web', path.basename(new URL(route.request().url()).pathname))
    }));
    await page.addInitScript(() => {
      let expanded = false;
      window.trace = [];
      window.Android = {
        resize:full => { expanded = full; window.panelChanged(full); },
        isExpanded:() => expanded,
        startLive() { trace.push('start'); liveStatus('requesting',''); liveStatus('active',''); },
        stopLive() { trace.push('stop'); liveStatus('stopped',''); },
        capture() { window.screenError('已取消截屏'); }
      };
    });
    await page.goto('https://gameviewer.invalid/index.html');
    await page.evaluate(() => {
      const read = Scanner.readFrame;
      window.frames = 0;
      Scanner.readFrame = (...args) => {
        frames++;
        window.lastRead = read(...args);
        return lastRead;
      };
      window.send = ([hand, target, mask]) => {
        const canvas = document.createElement('canvas');
        canvas.width = 1380;
        canvas.height = 760;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#246353';
        ctx.fillRect(0,0,1380,760);
        ctx.textAlign = 'center';
        ctx.font = 'bold 44px sans-serif';
        for (const [cards,y] of [[target,248],[hand,546]]) {
          [...cards].forEach((rank,i) => {
            const x = (1380 - 64 * (cards.length + 1)) / 2 + i * 64;
            ctx.fillStyle = '#fffef8';
            ctx.fillRect(x,y-46,136,190);
            ctx.strokeStyle = '#aaa';
            ctx.strokeRect(x,y-46,136,190);
            ctx.fillStyle = i%2 ? '#d33431' : '#162535';
            ctx.fillText(rank === 'T' ? '10' : rank,x+32,y);
            ctx.fillText('♠♥♣♦'[i%4],x+32,y+48);
          });
        }
        liveFrame(canvas.toDataURL('image/jpeg',.9),mask);
        return frames;
      };
    });
    const tap = id => page.locator('#' + id).tap();
    const label = id => page.locator('#' + id).textContent();
    const send = async (hand,target = '',mask = [0,.01,.22,.35]) => {
      const n = await page.evaluate(args => send(args), [hand,target,mask]);
      await page.waitForFunction(n => frames > n,n);
    };
    const read = async (...args) => { await send(...args); await send(...args); };
    const fits = async () => {
      const problems = await page.evaluate(() => {
        const bad = [];
        for (const e of document.querySelectorAll('#quick button,#quickHand,#quickPlay')) {
          const r = e.getBoundingClientRect();
          if (r.left < 0 || r.top < 0 || r.bottom > innerHeight || r.right > innerWidth ||
            e.scrollHeight > e.clientHeight + 3 || e.scrollWidth > e.clientWidth + 1) bad.push([e.id,e.scrollWidth,e.clientWidth,e.scrollHeight,e.clientHeight]);
        }
        if (quickHand.getBoundingClientRect().bottom > quickLord.getBoundingClientRect().top) bad.push('overlap');
        return bad;
      });
      assert.deepEqual(problems,[]);
    };
    await fits();
    await tap('quickToggle');
    const ranks = '22AAKKQQJT9876543';
    await send(ranks,'88');
    assert.match(await label('quickPlay'),/复核 17/);
    await send(ranks,'88');
    assert.equal(await label('quickLabel'),'建议');
    assert.match(await label('quickTarget'),/上家 8 8/);
    await fits();
    await page.setViewportSize({width:190,height:112});
    await fits();
    await tap('quickLord');
    assert.match(await label('quickLord'),/地主 · 上家/);
    await send('AA');
    assert.equal(await label('quickLabel'),'');
    await send('AA');
    assert.equal(await label('quickPlay'),'A A');
    await send('AA','',[.25,.52,.85,1]);
    assert.match(await label('quickPlay'),/挡牌/);
    await send('');
    assert.match(await label('quickPlay'),/未找到手牌/);
    await read('KK','AA');
    assert.equal(await label('quickPlay'),'过牌');
    await tap('quickTarget');
    await tap('quickTarget');
    await read('KK','AA');
    assert.equal(await label('quickPlay'),'K K');
    assert.deepEqual(await page.evaluate(() => trace),['start']);
    assert.ok(await page.evaluate(() => manualGame.snapshot().demo));

    await tap('quickCrop');
    await page.setViewportSize(full);
    const area = await page.locator('#regionCanvas').boundingBox();
    await page.mouse.move(area.x + area.width * .22, area.y + area.height * .63);
    await page.mouse.down();
    await page.mouse.move(area.x + area.width * .8, area.y + area.height * .87);
    await page.mouse.up();
    assert.match(await label('cropRead'),/2 张/);
    await tap('targetTab');
    assert.match(await label('cropRead'),/A A/);
    await tap('cropApply');
    await page.setViewportSize(small);
    assert.ok(await page.evaluate(() => {
      const saved = JSON.parse(localStorage['gv.live.wide']);
      return saved.hand[0] > .2 && !localStorage['gv.live.tall'] && !JSON.stringify(localStorage).includes('data:image');
    }));
    await read('QQ');
    await tap('quickToggle');
    assert.equal(await label('quickLabel'),'已停');
    assert.ok(await page.locator('#quickCrop').isDisabled());
    assert.ok(await page.evaluate(() => regionCanvas.width === 0));
    await page.evaluate(() => send(['999','']));
    assert.equal(await label('quickPlay'),'Q Q');
    await tap('quickEdit');
    await page.setViewportSize(full);
    assert.equal(await page.evaluate(() => manualGame.snapshot().hand),'QQ');
    assert.ok(await page.locator('#table').isVisible());
    await page.locator('[data-do=liveStart]').tap();
    await page.setViewportSize(small);
    await read('AA');
    assert.equal(await label('quickLabel'),'建议');
    await page.evaluate(() => liveStatus('error','系统已停止截屏'));
    assert.equal(await label('quickPlay'),'系统已停止截屏');
    assert.equal(await label('quickLabel'),'');
    assert.deepEqual(await page.evaluate(() => trace),['start','stop','start']);
    await tap('quickToggle');
    await send('99','AK');
    assert.match(await label('quickPlay'),/桌面不清/);
    await tap('quickEdit');
    await page.setViewportSize(full);
    assert.equal(await page.inputValue('#draft'),'9 9');
    assert.equal(await page.evaluate(() => manualGame.snapshot().hand),'QQ');
    await page.locator('[data-do=scan]').tap();
    await page.evaluate(() => Android.resize(false));
    assert.equal(await page.locator('dialog[open]').count(),0);
    assert.ok(await page.locator('#quick').isVisible());
    assert.deepEqual(errors,[]);
    console.log('Live overlay, calibration, privacy and manual handoff passed');
  } finally { await browser.close(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
