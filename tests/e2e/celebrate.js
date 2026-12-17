// Icons + celebration animations reused from the Learning Platform (owner 2026-12-17):
// submit-done ✓ draws itself + 8-dot burst, payment-confirmed burst in the busy pop-up, track ticks drawn one after
// another, verify ✓/✗ drawn, PC dashboard icon tiles, gold token in both themes, reduced motion = no animation.
const { chromium } = require('../lib/browser');
const port = process.env.TEST_PORT || 8765;
const fs = require('fs'); const path = require('path');
const out = path.join(__dirname, '..', 'out', 'e2e-celebrate'); fs.mkdirSync(out, { recursive: true });
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };

(async () => {
  const b = await chromium.launch();
  for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: 1366, height: 900 }, colorScheme: scheme });
    await ctx.route('https://script.google.com/**', r => r.abort());
    const p = await ctx.newPage();
    const errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(`http://localhost:${port}/#submit`);
    await p.waitForFunction(() => window.App && App.busy);

    const gold = await p.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--gold').trim());
    ok(gold === (scheme === 'light' ? '#c98a00' : '#f0bb3c'), scheme + ' --gold token = ' + gold);

    // submit-done: burst with 8 dots, drawn tick
    const sd = await p.evaluate(() => {
      const d = document.getElementById('submit-done');
      return { dots: d.querySelectorAll('.burst i').length, cel: d.classList.contains('is-celebrating'),
        len: d.querySelector('.draw-mark path').getAttribute('pathLength') };
    });
    ok(sd.dots === 8 && sd.cel && sd.len === '1', scheme + ' submit-done: 8-dot burst + self-drawing tick');
    await p.evaluate(() => { document.getElementById('job-form').hidden = true; document.getElementById('submit-done').hidden = false; });
    const anim = await p.evaluate(() => {
      const i = document.querySelector('#submit-done .burst i:nth-child(2)');
      const s = getComputedStyle(i);
      return { name: s.animationName, bg: s.backgroundColor, path: getComputedStyle(document.querySelector('#submit-done .draw-mark path')).animationName };
    });
    ok(anim.name === 'burst-fly' && anim.path === 'ic-draw', scheme + ' submit-done animations run (' + anim.name + ', ' + anim.path + ')');
    ok(/rgb\((201, 138, 0|240, 187, 60)\)/.test(anim.bg), scheme + ' even dots are gold ' + anim.bg);
    await p.locator('#submit-done').scrollIntoViewIfNeeded();
    await p.waitForTimeout(800);
    await p.locator('#submit-done').screenshot({ path: `${out}/submit-done-burst-${scheme}.png` });
    await p.waitForTimeout(1000);
    await p.locator('#submit-done').screenshot({ path: `${out}/submit-done-end-${scheme}.png` });

    // busy pop-up: burst only when celebrate is asked for
    const busy = await p.evaluate(async () => {
      const dlg = document.getElementById('busy-dialog');
      App.busy.open({ title: 'x', guard: false });
      App.busy.done({ title: 'a' });
      const plain = dlg.classList.contains('is-celebrating');
      App.busy.close();
      App.busy.open({ title: 'x', guard: false });
      App.busy.done({ title: 'b', celebrate: true });
      const cel = dlg.classList.contains('is-celebrating');
      const dots = dlg.querySelectorAll('.busy-icon .burst i').length;
      App.busy.close();
      App.busy.open({ title: 'x', guard: false });
      const reset = dlg.classList.contains('is-celebrating');
      App.busy.close();
      return { plain, cel, dots, reset };
    });
    ok(!busy.plain && busy.cel && busy.dots === 8 && !busy.reset, scheme + ' busy: burst only on celebrate, cleared on reopen ' + JSON.stringify(busy));

    // PC dashboard tile styles (markup like portal.js drawMenu)
    const tile = await p.evaluate(() => {
      const wrap = document.createElement('div');
      wrap.innerHTML = '<nav class="dash-nav"><div class="dash-group dash-solo"><button class="dash-top" aria-current="page"><span class="dash-ico"></span>A</button></div>' +
        '<div class="dash-group"><button class="dash-group-btn"><span class="dash-ico"></span>B</button></div></nav>';
      document.querySelector('main').appendChild(wrap);
      const [cur, other] = wrap.querySelectorAll('.dash-ico');
      const r = { w: cur.getBoundingClientRect().width, curBg: getComputedStyle(cur).backgroundColor,
        accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(), otherBg: getComputedStyle(other).backgroundColor };
      wrap.remove();
      return r;
    });
    const hex = h => 'rgb(' + [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)).join(', ') + ')';
    ok(tile.w === 34 && tile.curBg === hex(tile.accent) && tile.otherBg !== tile.curBg, scheme + ' dashboard: 34px tile, current one filled ' + JSON.stringify(tile));
    ok(!errors.length, scheme + ' no page errors ' + errors.join(' | '));
    await ctx.close();
  }

  // Reduced motion: no burst, no drawing
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  await ctx.route('https://script.google.com/**', r => r.abort());
  const p = await ctx.newPage();
  await p.goto(`http://localhost:${port}/#submit`);
  await p.waitForFunction(() => window.App && App.busy);
  const rm = await p.evaluate(() => {
    document.getElementById('submit-done').hidden = false;
    return { burst: getComputedStyle(document.querySelector('#submit-done .burst')).display,
      path: getComputedStyle(document.querySelector('#submit-done .draw-mark path')).animationName };
  });
  ok(rm.burst === 'none' && rm.path === 'none', 'reduced motion: burst hidden, tick not animated ' + JSON.stringify(rm));
  await b.close();
})().catch(e => { console.log('FAIL crashed ' + e.stack); process.exitCode = 1; });
