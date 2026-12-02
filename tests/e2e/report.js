// Owner 2026-11-30: pop-ups fade out instead of vanishing; the loading pop-up only on the account page; error pop-ups
// show a reference code + "report this problem"; a problem report form (footer + error pop-up); admin reads reports;
// DBD trustmark falls back to a text link when its picture cannot load
const { chromium } = require('../lib/browser');
const { load } = require('../lib/mock');
const OUT = require('../lib/paths').out(__filename), out = f => require('path').join(OUT, f);
const g = load(require('../lib/paths').CODE_GS);
const { dashNav } = require('../lib/dash');
g.ctx.setup();
const URL = 'https://script.google.com/macros/s/TEST/exec';
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const P = g.post;
const signIn = email => { P({ action: 'requestCode', email }); return P({ action: 'verifyCode', email, code: g.lastCode() }).token; };
const admin = signIn('owner@example.com');
P({ action: 'updateProfile', token: admin, profile: { name: 'เจ้าของร้าน' } });
let slow = {}, fail = {};

(async () => {
  const b = await chromium.launch();
  async function open(w, h, token, hash, opts) {
    const ctx = await b.newContext({ viewport: { width: w, height: h } });
    await ctx.addInitScript(tk => { try { if (tk) localStorage.setItem('tr_session', tk); localStorage.setItem('tr_lang', 'th'); } catch (e) {} }, token || '');
    await ctx.route('**/js/config.js*', async r => { const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()).replace(/appsScriptUrl: "[^"]*"/, `appsScriptUrl: "${URL}"`) }); });
    await ctx.route(URL, async r => {
      const body = JSON.parse(r.request().postData());
      if (slow[body.action]) await new Promise(res => setTimeout(res, slow[body.action]));
      const ans = fail[body.action] || P(body);
      r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(ans) });
    });
    if (opts && opts.dbdDown) await ctx.route(/dbdregistered\.dbd\.go\.th\/api\/public\/banner/, r => r.fulfill({ status: 404, body: '' }));
    const p = await ctx.newPage(); p.errs = [];
    p.on('pageerror', e => p.errs.push(e.message));
    await p.goto('http://localhost:8765/' + (hash || ''));
    return { ctx, p };
  }
  const overflow = p => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  // ---- 1. DBD picture fails on this device → text link to the same DBD page; DBD's own code untouched
  let { ctx, p } = await open(390, 844, '', '#home', { dbdDown: true });
  await p.waitForSelector('.dbd-badge.is-broken .dbd-fallback', { timeout: 8000 }).catch(() => {});
  const fb = await p.$('.dbd-fallback');
  ok(fb && await fb.isVisible() && /DBD/.test(await fb.textContent()) && (await fb.getAttribute('href')).includes('dbdregistered.dbd.go.th/api/public/shopinfo'), 'DBD picture down → visible text link to the DBD check page');
  ok(await p.evaluate(() => getComputedStyle(document.querySelector('.dbd-badge > a:not(.dbd-fallback)')).display === 'none'), 'the broken picture plate is hidden');
  await p.locator('.site-footer').screenshot({ path: out('dbd-fallback-390.png') });
  await ctx.close();
  ({ ctx, p } = await open(390, 844, '', '#home'));
  await p.waitForTimeout(800);
  ok(!(await p.$('.dbd-fallback')) && await p.isVisible('.dbd-badge img'), 'DBD picture loads → no fallback, picture shown');

  // ---- 2. pop-ups fade out
  await p.evaluate(() => { App.busy.open({ title: 'x', text: 'y', guard: false }); });
  await p.waitForTimeout(300);
  await p.evaluate(() => App.busy.close());
  const mid = await p.evaluate(() => { const d = document.getElementById('busy-dialog'); return { open: d.open, closing: d.classList.contains('is-closing') }; });
  await p.waitForTimeout(350);
  const after = await p.evaluate(() => { const d = document.getElementById('busy-dialog'); return { open: d.open, closing: d.classList.contains('is-closing'), lock: document.documentElement.classList.contains('modal-open') }; });
  ok(mid.open && mid.closing && !after.open && !after.closing && !after.lock, 'closing plays a short fade, then the pop-up is gone and the page scrolls again');
  await p.evaluate(() => { App.busy.open({ title: 'a', text: '', guard: false }); App.busy.close(); App.busy.open({ title: 'b', text: '', guard: false }); });
  await p.waitForTimeout(350);
  ok(await p.evaluate(() => document.getElementById('busy-dialog').open), 'opening again during the fade keeps it open');
  await p.evaluate(() => App.busy.close());
  await ctx.close();

  // ---- 3. signed in on the home page: the dashboard loads in the background without a pop-up
  slow.adminOverview = 1500;
  ({ ctx, p } = await open(1366, 900, admin, '#home'));
  await p.waitForTimeout(1300);
  ok(!(await p.evaluate(() => document.getElementById('busy-dialog').open)), 'no loading pop-up over the home page');
  await ctx.close();

  // ---- 4. error pop-up with a reference code → report form with the code filled in
  fail.adminOverview = { ok: false, error: 'server', ref: 'E-261130-TEST' };
  ({ ctx, p } = await open(1366, 900, admin, '#account'));
  await p.waitForSelector('#busy-dialog.is-failed', { timeout: 8000 });
  ok(/E-261130-TEST/.test(await p.textContent('#busy-ref')) && await p.isVisible('#busy-report'), 'error pop-up shows the reference code and "report this problem"');
  ok(!/E-261130-TEST/.test(await p.textContent('#busy-text')), 'the code is not repeated in the message');
  await p.screenshot({ path: out('error-ref-1366.png') });
  await p.click('#busy-report');
  await p.waitForSelector('#report-dialog[open]');
  ok((await p.inputValue('#report-dialog input.mono')) === 'E-261130-TEST' && !(await p.isVisible('#report-dialog input[type=email]')), 'report form: code filled in; signed in → no e-mail field');
  ok(/page: #account/.test(await p.textContent('.report-tech-pre')) && /E-261130-TEST/.test(await p.textContent('.report-tech-pre')), 'technical details include the page and the recent code');
  await p.click('#report-dialog button[type=submit]');
  ok(/10/.test(await p.textContent('#report-dialog .field-error')), 'description required');
  await p.fill('#report-dialog textarea', 'เปิดหน้าภาพรวมแล้วขึ้นข้อผิดพลาด');
  await p.setInputFiles('#report-dialog input[type=file]', { name: 'shot.png', mimeType: 'image/png', buffer: require('fs').readFileSync(require('path').join(require('../lib/paths').ROOT, 'img', 'favicon-32.png')) });
  await p.screenshot({ path: out('report-form-1366.png') });
  await p.click('#report-dialog button[type=submit]');
  await p.waitForSelector('.report-done');
  ok(/R-\d{6}-/.test(await p.textContent('.report-done')), 'sent: report number shown');
  const rows = g.sheets.Reports.data;
  ok(rows.length === 2 && rows[1].includes('E-261130-TEST') && rows[1].includes('owner@example.com') && rows[1].some(c => typeof c === 'string' && /browser: /.test(c)), 'report stored with the code, account e-mail and browser details');
  ok(g.drive.files.some(f => f.name === 'shot.png'), 'screenshot uploaded');
  await p.click('.report-done button');
  await p.waitForTimeout(300);
  ok(!(await p.evaluate(() => document.getElementById('report-dialog').open)), 'form closes');
  delete fail.adminOverview; delete slow.adminOverview;
  ok(!p.errs.length, 'no page errors ' + p.errs.join(' | '));
  await ctx.close();

  // ---- 5. guest: footer link; payment links' query never sent
  ({ ctx, p } = await open(390, 844, '', '?pay=TR-2569-ABCDEF&t=' + 'a'.repeat(32) + '#home'));
  await p.click('.footer-legal [data-report]');
  await p.waitForSelector('#report-dialog[open]');
  ok(await p.isVisible('#report-dialog input[type=email]') && !(await p.isVisible('#report-dialog input.mono')), 'guest: e-mail field, no code field');
  ok(!/aaaaaaaa/.test(await p.textContent('.report-tech-pre')), 'the page address is sent without its query (no tokens)');
  ok(await overflow(p) <= 0, '390px: report form fits');
  await p.screenshot({ path: out('report-form-390.png') });
  await p.fill('#report-dialog textarea', 'ปุ่มเมนูกดไม่ได้บนมือถือ');
  await p.fill('#report-dialog input[type=email]', 'guest@example.com');
  await p.click('#report-dialog button[type=submit]');
  await p.waitForSelector('.report-done');
  ok(g.sheets.Reports.data.length === 3 && g.sheets.Reports.data[2].includes('guest@example.com'), 'guest report stored with the e-mail');
  await ctx.close();
  ({ ctx, p } = await open(320, 640, '', '#home'));
  await p.click('.footer-legal [data-report]');
  await p.waitForSelector('#report-dialog[open]');
  ok(await overflow(p) <= 0, '320px: report form fits');
  await ctx.close();

  // ---- 6. admin reads reports + system errors
  g.ctx.ACTIONS.boom = () => { null.x = 1; };
  const boomRef = P({ action: 'boom' }).ref;
  ({ ctx, p } = await open(1366, 900, admin, '#account'));
  await p.waitForSelector('#dash-nav .dash-link');
  await dashNav(p, 'รายงานปัญหา');
  await p.waitForSelector('#dash-view .pay-list');
  const txt = await p.textContent('#dash-view');
  ok(/ปุ่มเมนูกดไม่ได้บนมือถือ/.test(txt) && /เปิดหน้าภาพรวมแล้วขึ้นข้อผิดพลาด/.test(txt) && /ดาวน์โหลดภาพหน้าจอ/.test(txt), 'admin sees both reports and the screenshot button');
  await p.locator('#dash-view .pay-item').first().locator('select').selectOption('done');
  await p.locator('#dash-view .pay-item').first().locator('button:has-text("บันทึกข้อมูล")').click();
  await p.waitForSelector('#dash-view .dash-saved:not(:empty)');
  ok(g.sheets.Reports.data.some(r => r.includes('แก้แล้ว')), 'status saved');
  // fix round: export everything open as one zip, then close the round
  p.on('dialog', d => d.accept());
  await p.click('#dash-view .dash-card .btn-primary:has-text("ส่งออกให้ผู้พัฒนา")');
  const dl = await p.waitForEvent('download');
  ok(/^transcom-bugs-B-\d{4}-\d{2}-\d{2}\.zip$/.test(dl.suggestedFilename()), 'export downloads one zip: ' + dl.suggestedFilename());
  await p.waitForSelector('#dash-view .form-status.success:has-text("ส่งออกรอบ B-")');
  ok(/แนบไฟล์ transcom-bugs-B-/.test(await p.textContent('#dash-view .form-status.success')) && await p.isVisible('#dash-view button:has-text("แก้แล้วทั้งรอบ")'), 'round shown, waiting for the fix');
  ok(g.sheets.Reports.data.some(r => r.includes('ส่งผู้พัฒนาแล้ว')), 'open reports marked "sent to developer"');
  await p.screenshot({ path: out('admin-rounds-1366.png'), fullPage: true });
  await p.click('#dash-view button:has-text("แก้แล้วทั้งรอบ")');
  await p.waitForFunction(() => !document.querySelector('#dash-view button.btn-sm') || !Array.from(document.querySelectorAll('#dash-view button')).some(b => /แก้แล้วทั้งรอบ/.test(b.textContent)));
  ok(!g.sheets.Reports.data.slice(1).some(r => r.includes('ส่งผู้พัฒนาแล้ว')), 'round marked fixed');
  await p.screenshot({ path: out('admin-reports-1366.png'), fullPage: true });
  await p.click('#dash-view .dash-tab:nth-child(2)');
  await p.waitForSelector('#dash-view .pay-list');
  ok((await p.textContent('#dash-view')).includes(boomRef) && /boom/.test(await p.textContent('#dash-view')), 'system errors tab lists ' + boomRef + ' with its action');
  ok(!p.errs.length, 'no page errors (admin) ' + p.errs.join(' | '));
  await ctx.close();
  await b.close();
})().catch(e => { console.log('FAIL crashed: ' + e.message); process.exitCode = 1; process.exit(1); });
