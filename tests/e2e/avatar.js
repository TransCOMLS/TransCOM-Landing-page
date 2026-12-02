// Profile pictures (owner 2026-12-02): everyone may set one, only they see it; organisation customers' logos are shown to the team
const { chromium } = require('../lib/browser'); const { load } = require('../lib/mock');
const out = require('../lib/paths').out(__filename); const g = load(require('../lib/paths').CODE_GS); g.ctx.setup();
const { dashNav } = require('../lib/dash');
const path = require('path'), ROOT = path.join(__dirname, '..', '..');
const URL = 'https://script.google.com/macros/s/TEST/exec';
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const signIn = e => { g.post({ action: 'requestCode', email: e }); return g.post({ action: 'verifyCode', email: e, code: g.lastCode() }).token; };
const admin = signIn('owner@example.com'), nida = signIn('nida@example.com'), corp = signIn('buyer@acme.example.com');
g.post({ action: 'updateProfile', token: nida, profile: { name: 'นิดา ใจดี' } });
g.post({ action: 'updateProfile', token: corp, profile: { name: 'บริษัท แอคมี' } });
g.post({ action: 'adminSetUser', token: admin, email: 'buyer@acme.example.com', customerType: 'corporate' });

(async () => {
  const b = await chromium.launch(); const errors = [];
  async function open(token, opts) {
    const ctx = await b.newContext(Object.assign({ viewport: { width: 1366, height: 900 } }, opts || {}));
    await ctx.route('**/js/config.js*', async r => { const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()) + `\nwindow.APP_CONFIG.appsScriptUrl = "${URL}";` }); });
    await ctx.route(URL, async r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(g.post(JSON.parse(r.request().postData()))) }));
    await ctx.addInitScript(([tok, theme]) => { try { localStorage.setItem('tr_session', tok); if (theme) localStorage.setItem('tr_theme', theme); } catch (e) {} }, [token, (opts || {}).theme || '']);
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto('http://localhost:8765/#account'); await p.waitForSelector('#dash-nav .dash-link');
    return { ctx, p };
  }

  // ---- a person: set, see it in three places, reload, wrong file, remove
  let { ctx, p } = await open(nida);
  await dashNav(p, 'แก้ไขโปรไฟล์'); await p.waitForSelector('#p-avatar-pick', { state: 'visible' });
  ok((await p.textContent('#p-avatar-preview')).trim() === 'น' && /เห็นเฉพาะคุณ/.test(await p.textContent('#p-avatar-hint')), 'no picture yet: initial shown; hint says only you see it');
  ok(await p.isHidden('#p-avatar-remove'), 'no remove button without a picture');
  // crop step: cancel first — nothing changes
  await p.setInputFiles('#p-avatar-file', path.join(ROOT, 'img', 'og-image.jpg'));
  await p.waitForSelector('#crop-dialog[open]');
  ok(/เลือกส่วนของรูป/.test(await p.textContent('#crop-title')) && !(await p.$eval('#crop-stage', e => e.classList.contains('is-logo'))), 'choosing a photo opens the crop pop-up (circle guide)');
  ok(Number(await p.inputValue('#crop-zoom')) > 0, 'a photo starts filling the square');
  await p.waitForTimeout(350);
  ok(await p.$eval('#crop-stage img', i => i.complete && i.naturalWidth > 0), 'the picture shows inside the crop area');
  await p.screenshot({ path: out + '/crop-1366light.png' });
  await p.click('#crop-cancel'); await p.waitForSelector('#crop-dialog', { state: 'hidden' });
  ok(!g.sheets._avatars || !g.sheets._avatars.data.some(r => r[0] === 'nida@example.com'), 'cancel: nothing saved');
  // pick again: drag + zoom, then use
  await p.setInputFiles('#p-avatar-file', path.join(ROOT, 'img', 'og-image.jpg'));
  await p.waitForSelector('#crop-dialog[open]'); await p.waitForTimeout(250);
  const before = await p.$eval('#crop-stage img', i => i.style.transform);
  const box = await p.locator('#crop-stage').boundingBox();
  await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await p.mouse.down();
  await p.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 5 }); await p.mouse.up();
  const dragged = await p.$eval('#crop-stage img', i => i.style.transform);
  ok(dragged !== before, 'dragging moves the picture (' + before + ' → ' + dragged + ')');
  const z0 = Number(await p.inputValue('#crop-zoom')); await p.focus('#crop-stage'); await p.keyboard.press('+'); await p.keyboard.press('+');
  ok(Number(await p.inputValue('#crop-zoom')) > z0, 'the + key zooms in');
  await p.click('#crop-use');
  await p.waitForSelector('#p-avatar-status.success');
  const saved = g.sheets._avatars.data.find(r => r[0] === 'nida@example.com');
  ok(saved && /^data:image\/jpeg;base64,/.test(saved[1]) && saved[1].length < 38000, 'a big photo is shrunk to a small JPEG (' + (saved ? saved[1].length : 0) + ' chars) and saved');
  ok(await p.$eval('#p-avatar-preview img', i => i.naturalWidth === 192 && i.naturalHeight === 192), 'preview: 192 × 192 square');
  ok(await p.isVisible('.account-btn .account-avatar') && await p.$eval('.account-btn svg', s => getComputedStyle(s).display === 'none'), 'header button shows the picture');
  ok(await p.$eval('#dash-avatar img', i => i.complete && i.naturalWidth > 0), 'sidebar shows the picture');
  ok(await p.isVisible('#p-avatar-remove') && (await p.textContent('#p-avatar-pick')).trim() === 'เปลี่ยนรูป', 'remove button + "change picture"');
  await p.screenshot({ path: out + '/avatar-1366light.png' });
  await p.reload(); await p.waitForSelector('#dash-nav .dash-link');
  await p.waitForFunction(() => { const i = document.querySelector('.account-btn .account-avatar'); return i && !i.hidden && i.complete && i.naturalWidth > 0; });
  ok(true, 'picture still there after reload');
  await dashNav(p, 'แก้ไขโปรไฟล์');
  await p.setInputFiles('#p-avatar-file', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await p.waitForSelector('#p-avatar-status.error');
  ok(/ใช้ไฟล์นี้ไม่ได้/.test(await p.textContent('#p-avatar-status')), 'a non-picture file is refused with a clear message');
  await p.click('#p-avatar-remove'); await p.waitForSelector('#p-avatar-status.success');
  ok(!g.sheets._avatars.data.some(r => r[0] === 'nida@example.com') && (await p.textContent('#p-avatar-preview')).trim() === 'น' && await p.isHidden('.account-btn .account-avatar'), 'remove: deleted on the server, initial back everywhere');
  await ctx.close();

  // ---- an organisation customer: a logo, fitted (not cropped); the team sees it, a person's picture stays private
  ({ ctx, p } = await open(corp, { viewport: { width: 390, height: 844 }, theme: 'dark' }));
  await dashNav(p, 'แก้ไขโปรไฟล์'); await p.waitForSelector('#p-avatar-pick', { state: 'visible' });
  ok((await p.textContent('#p-avatar-label')).trim() === 'โลโก้องค์กร' && /ทีมงานของร้านจะเห็น/.test(await p.textContent('#p-avatar-hint')), 'organisation: "logo" label + team-visible hint');
  await p.setInputFiles('#p-avatar-file', path.join(ROOT, 'img', 'og-image.jpg'));
  await p.waitForSelector('#crop-dialog[open]'); await p.waitForTimeout(250);
  ok(await p.$eval('#crop-stage', e => e.classList.contains('is-logo')) && Number(await p.inputValue('#crop-zoom')) === 0 && /โลโก้/.test(await p.textContent('#crop-title')),
     'logo: square guide, starts whole (fitted), can zoom in to choose the part');
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'crop pop-up fits a 390 phone');
  ok(await p.$eval('#crop-stage img', i => i.complete && i.naturalWidth > 0), 'logo shows inside the crop area');
  await p.screenshot({ path: out + '/crop-org-390dark.png' });
  await p.fill('#crop-zoom', '400'); await p.click('#crop-use');
  await p.waitForSelector('#p-avatar-status.success');
  ok(await p.$eval('#p-avatar-preview', e => e.classList.contains('is-logo')), 'logo shown in a rounded square');
  await p.screenshot({ path: out + '/avatar-org-390dark.png', fullPage: false });
  const sx = await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth); ok(sx, 'no sideways scroll at 390');
  await ctx.close();
  g.post({ action: 'setAvatar', token: nida, avatar: 'data:image/jpeg;base64,' + Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2]).toString('base64') });
  ({ ctx, p } = await open(admin));
  await dashNav(p, 'ผู้ใช้และบทบาท'); await p.waitForSelector('.dash-user');
  const corpRow = p.locator('.dash-user', { hasText: 'buyer@acme.example.com' }), nidaRow = p.locator('.dash-user', { hasText: 'nida@example.com' });
  ok(await corpRow.locator('.dash-user-logo').count() === 1 && await nidaRow.locator('.dash-user-logo').count() === 0, 'admin users list: organisation logo shown, a person\'s picture not');
  await p.screenshot({ path: out + '/avatar-admin-users-1366.png' });
  await ctx.close();
  ok(errors.length === 0, 'no page errors (' + errors.join('; ') + ')');
  await b.close();
})().catch(e => { console.log('FAIL crashed: ' + e.message); process.exitCode = 1; });
