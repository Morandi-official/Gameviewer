'use strict';
const { chromium } = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');

async function test() {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM });
  const errors = [];
  try {
    for (const mobile of [false, true]) {
      const page = await browser.newPage({
        viewport: mobile ? {width:364,height:506} : {width:1100,height:780}, hasTouch:mobile
      });
      const select = key => page.locator('[data-do="' + key + '"]').first();
      const click = key => mobile ? select(key).tap() : select(key).click();
      const enter = async text => {
        if (mobile) {
          for (const rank of text) await click('key:' + rank);
          await click('apply');
        } else {
          await page.fill('#draft', text);
          await page.press('#draft', 'Enter');
        }
      };
      const state = () => page.evaluate(() => JSON.parse(localStorage.getItem('gameviewer.session.1')).state);
      page.setDefaultTimeout(5000);
      page.on('pageerror', e => errors.push(e.message));
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.origin !== 'https://gameviewer.invalid') {
          errors.push('Unexpected request ' + url.href);
          return route.abort();
        }
        return route.fulfill({ path:path.join(__dirname, '../web', path.basename(url.pathname)) });
      });
      if (mobile) await page.addInitScript(() => {
        window.Android = { capture() { window.screenError('已取消截屏'); }, resize() {} };
      });
      await page.goto('https://gameviewer.invalid/index.html');
      assert.ok(await page.evaluate(() => window.gameviewerReady));
      assert.equal(await page.locator('.options .chosen strong').innerText(), '9 9');
      if (mobile) await click('details');
      await click('option:1');
      assert.equal(await page.locator('.raised').count(), 2);
      await click('confirm');
      assert.equal((await state()).hand.length, 15);
      await click('pass');
      await click('pass');
      assert.equal((await state()).target, '');
      assert.equal((await state()).turn, 'me');
      await page.reload();
      assert.equal((await state()).log.length, 3);
      if (mobile) await click('undo');
      else await page.keyboard.press('Control+z');
      assert.equal((await state()).turn, 'prev');
      await click('history');
      assert.equal(await page.locator('#modal li').count(), 2);
      await click('dismiss');
      await click('new');
      await click('reset');
      if (mobile) {
        await click('scan');
        assert.match(await page.locator('#gvscan').innerText(), /已取消/);
        await page.locator('#gvscan button').tap();
      }
      await click('lord:prev');
      await enter('33QQXY');
      await click('tab:target');
      await enter('45');
      assert.match(await page.locator('#toast').innerText(), /牌型/);
      await click('clear');
      await enter('88');
      assert.equal((await state()).prev, 18);
      assert.equal((await state()).target, '88');
      await click('pick:Q:2');
      await click('pick:Q:3');
      await click('apply');
      assert.equal((await state()).hand, '33XY');
      assert.equal((await state()).turn, 'next');
      await enter('KK');
      assert.equal((await state()).next, 15);
      await click('pass');
      assert.equal((await state()).leader, 'next');
      assert.equal((await state()).passes, 1);
      await click('new');
      await click('reset');
      if (mobile) await page.setViewportSize({width:364,height:282});
      await enter('3456789TJQKA');
      assert.equal(await page.locator('.best .card').count(), 12);
      for (const [width, height] of mobile ? [[320,260],[364,282],[364,506],[740,294]] :
          [[341,380],[780,595],[1032,690],[1100,780]]) {
        await page.setViewportSize({width,height});
        const metrics = await page.evaluate(() => {
          const labels = Array.from(document.querySelectorAll('.best strong'), el => el.getBoundingClientRect());
          return {
            width:document.documentElement.scrollWidth,
            covered:labels.some((a,i) => labels.slice(i+1).some(b =>
              a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom))
          };
        });
        assert.equal(metrics.width, width);
        assert.ok(!metrics.covered, 'overlapping suggested ranks at ' + width);
      }
      await click('confirm');
      assert.equal((await state()).winner, 'me');
      assert.match(await page.locator('#advice').textContent(), /我方获胜/);
      await page.close();
    }
    assert.deepEqual(errors, []);
    console.log('Desktop + touch entry, tracking, snapshots, undo, endgame and responsive layout passed.');
  } finally {
    await browser.close();
  }
}
test().catch(error => { console.error(error); process.exitCode = 1; });
