// Shared accounts (2026-12-18): ?sso=learn → confirm pop-up every time → redirect with a one-time code; user ID in My details
const { chromium } = require('../lib/browser'); const { load } = require('../lib/mock');
const out = require('../lib/paths').out(__filename); const g = load(require('../lib/paths').CODE_GS); g.ctx.setup();
const { dashNav } = require('../lib/dash');
const URL = 'https://script.google.com/macros/s/TEST/exec';
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
g.props.SSO_SECRET_LEARN = 's'.repeat(40);
g.post({ action: 'requestCode', email: 'nida@example.com' });
const tok = g.post({ action: 'verifyCode', email: 'nida@example.com', code: g.lastCode() }).token;
g.post({ action: 'updateProfile', token: tok, profile: { name: 'นิดา ใจดี' } });
const RET = 'https://learn.prathaitranslation.com/#login/sso', STATE = 'Zq3vX9pL2mT8aB4c';
const START = 'http://localhost:8765/?sso=learn&state=' + STATE + '&return=' + encodeURIComponent(RET);

(async () => {
  const b = await chromium.launch(); const errors = [];
  async function open(token, url, opts) {
    const ctx = await b.newContext(Object.assign({ viewport: { width: 1366, height: 900 } }, opts || {}));
    await ctx.route('**/js/config.js*', async r => { const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()) + `\nwindow.APP_CONFIG.appsScriptUrl = "${URL}";` }); });
    await ctx.route(URL, async r => r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(g.post(JSON.parse(r.request().postData()))) }));
    await ctx.route('https://learn.prathaitranslation.com/**', r => r.fulfill({ status: 200, contentType: 'text/html', body: '<!doctype html><title>learn</title><p>learn stand-in</p>' }));
    if (token) await ctx.addInitScript(tk => { try { localStorage.setItem('tr_session', tk); } catch (e) {} }, token);
    const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message));
    await p.goto(url);
    return { ctx, p };
  }

  // signed in: pop-up asks first, cancel does nothing
  let { ctx, p } = await open(tok, START);
  await p.waitForSelector('#sso-dialog[open]');
  ok(/TransCOM Learning Platform/.test(await p.textContent('#sso-title')) && /nida@example\.com/.test(await p.textContent('#sso-text')), 'confirm pop-up names the system and the account');
  ok(/ชื่อ อีเมล และรหัสผู้ใช้/.test(await p.textContent('#sso-share')), 'says what is shared');
  ok(!/sso=/.test(p.url()) && /#account$/.test(p.url()), 'query removed from the address');
  await p.screenshot({ path: out + '/sso-1366.png' });
  await p.click('#sso-cancel'); await p.waitForSelector('#sso-dialog', { state: 'hidden' });
  ok(/localhost:8765/.test(p.url()), 'cancel stays on the site');
  await ctx.close();

  // continue → redirect with code + state, and the code redeems once
  ({ ctx, p } = await open(tok, START));
  await p.waitForSelector('#sso-dialog[open]');
  await Promise.all([p.waitForURL(/learn\.prathaitranslation\.com/), p.click('#sso-go')]);
  const m = /^https:\/\/learn\.prathaitranslation\.com\/\?code=([0-9a-f]{32})&state=Zq3vX9pL2mT8aB4c#login\/sso$/.exec(p.url());
  ok(!!m, 'redirected to the return URL with code + state: ' + p.url());
  const r = g.post({ action: 'ssoRedeem', v: 1, client: 'learn', secret: 's'.repeat(40), code: m && m[1] });
  ok(r.ok && r.user.email === 'nida@example.com' && r.user.name === 'นิดา ใจดี', 'the code redeems to this person');
  await ctx.close();

  // a bad return URL → error in the pop-up, no redirect
  ({ ctx, p } = await open(tok, 'http://localhost:8765/?sso=learn&state=' + STATE + '&return=' + encodeURIComponent('https://evil.example/#x'), { viewport: { width: 390, height: 800 } }));
  await p.waitForSelector('#sso-dialog[open]'); await p.click('#sso-go');
  await p.waitForSelector('#sso-err:not([hidden])');
  ok(/ไม่ถูกต้อง/.test(await p.textContent('#sso-err')) && /localhost/.test(p.url()), 'bad return refused with a message');
  ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no sideways scroll at 390');
  await ctx.close();

  // signed out: asked to sign in first, then the pop-up comes after signing in
  ({ ctx, p } = await open(null, START));
  await p.waitForSelector('#acct-signin-status:not([hidden])');
  ok(/เข้าสู่ระบบบัญชี TransCOM ก่อน/.test(await p.textContent('#acct-signin-status')), 'signed out: told to sign in first');
  ok(await p.isHidden('#sso-dialog'), 'no pop-up before signing in');
  g.cache.delete('code:nida@example.com');
  await p.fill('#a-email', 'nida@example.com'); await p.click('#a-submit');
  await p.waitForSelector('#acct-code-form:not([hidden])');
  await p.fill('#a-code', g.lastCode()); await p.click('#a-verify');
  await p.waitForSelector('#sso-dialog[open]');
  ok(true, 'after signing in, the confirm pop-up opens');
  await ctx.close();

  // user ID in My details
  ({ ctx, p } = await open(tok, 'http://localhost:8765/#account'));
  await p.waitForSelector('#dash-nav .dash-link');
  await dashNav(p, 'แก้ไขโปรไฟล์');
  await p.waitForSelector('#acct-uid:not([hidden])');
  ok(/^\d{3} \d{4}$/.test((await p.textContent('#acct-uid-num')).trim()), 'user ID shown as "123 4567": ' + await p.textContent('#acct-uid-num'));
  await ctx.close();

  // admin finds a person by user ID
  g.post({ action: 'requestCode', email: 'owner@example.com' });
  const adm = g.post({ action: 'verifyCode', email: 'owner@example.com', code: g.lastCode() }).token;
  const sub = g.post({ action: 'getAccount', token: tok }).profile.sub;
  ({ ctx, p } = await open(adm, 'http://localhost:8765/#account'));
  await p.waitForSelector('#dash-nav .dash-link');
  await dashNav(p, 'ผู้ใช้และบทบาท'); await p.waitForSelector('.dash-user');
  await p.fill('input[type=search]', sub.slice(0, 3) + ' ' + sub.slice(3));
  const names = await p.$$eval('.dash-user-name', a => a.map(x => x.textContent));
  ok(names.length === 1 && /นิดา/.test(names[0]), 'admin search by user ID finds the person');
  await ctx.close();

  ok(errors.length === 0, 'no page errors ' + errors.join(' | '));
  await b.close();
})();
