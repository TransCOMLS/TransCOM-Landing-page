// Owner 2026-12-07: "สุขภาพระบบ" card on the admin overview — rows with ok / watch / critical chips, advice when
// something is off, in both languages and themes, no sideways scroll from 320 px
const { chromium } = require('../lib/browser');
const { load } = require('../lib/mock');
const OUT = require('../lib/paths').out(__filename), out = f => require('path').join(OUT, f);
const g = load(require('../lib/paths').CODE_GS);
g.ctx.setup();
const URL = 'https://script.google.com/macros/s/TEST/exec';
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const P = g.post;
const signIn = email => { P({ action: 'requestCode', email }); return P({ action: 'verifyCode', email, code: g.lastCode() }).token; };
const admin = signIn('owner@example.com');
P({ action: 'updateProfile', token: admin, profile: { name: 'เจ้าของร้าน' } });

(async () => {
  const b = await chromium.launch();
  async function open(w, h, lang, theme) {
    const ctx = await b.newContext({ viewport: { width: w, height: h } });
    await ctx.addInitScript(a => { try { localStorage.setItem('tr_session', a[0]); localStorage.setItem('tr_lang', a[1]); if (a[2]) localStorage.setItem('tr_theme', a[2]); } catch (e) {} }, [admin, lang, theme || '']);
    await ctx.route('**/js/config.js*', async r => { const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()).replace(/appsScriptUrl: "[^"]*"/, `appsScriptUrl: "${URL}"`) }); });
    await ctx.route(URL, async r => {
      const ans = P(JSON.parse(r.request().postData()));
      r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(ans) });
    });
    const p = await ctx.newPage(); p.errs = [];
    p.on('pageerror', e => p.errs.push(e.message));
    await p.goto('http://localhost:8765/#account');
    await p.waitForSelector('.health-card', { timeout: 10000 }).catch(() => {});
    return { ctx, p };
  }
  const overflow = p => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const rows = p => p.$$eval('.health-row', els => els.map(e => ({ cls: e.className, label: e.querySelector('.health-label').textContent, value: e.querySelector('.health-value').textContent })));

  // ---- 1. healthy: every row normal (speed may read "no data" only before any request)
  g.ctx.mailQuota = 1500;   // Workspace: 1,500 recipients a day
  let { ctx, p } = await open(1366, 900, 'th');
  let r = await rows(p);
  ok(await p.$('.health-card') && r.length === 9, 'admin overview shows the health card with 9 rows');
  ok(/ปกติ/.test(await p.textContent('.health-head .health-chip')), 'overall chip: ปกติ');
  ok(r.every(x => !/lv-(warn|bad)/.test(x.cls)) && await p.$('.health-tips') === null && /ปกติ/.test(await p.textContent('.health-card')), 'no advice when all is well');
  ok(r.some(x => /ผู้รับอีเมลที่ส่งได้อีกวันนี้/.test(x.label) && /1,500 จาก 1,500 ผู้รับ/.test(x.value)), 'e-mail quota row (1,500 of 1,500)');
  ok(!await p.$('text=/Apps Script ส่งอีเมลได้อีก/'), 'old e-mail note replaced');
  await ctx.close();

  // ---- 2. trouble: low quota, limit errors → critical + advice
  g.ctx.mailQuota = 200;   // 13% of 1,500 left → watch
  g.props['TRIG_' + g.ctx.Utilities.formatDate(new Date(), 'Asia/Bangkok', 'yyyy-MM-dd')] = JSON.stringify({ ms: 200 * 60000, runs: 120, fails: 0 });
  g.ctx.ACTIONS.boom = () => { throw new Error('Service invoked too many times for one day: email.'); };
  for (let i = 0; i < 5; i++) P({ action: 'boom' });
  for (const [w, h, lang, theme] of [[1366, 900, 'th', 'light'], [1366, 900, 'en', 'dark'], [390, 844, 'th', 'dark'], [320, 640, 'en', 'light'], [768, 1024, 'th', 'light']]) {
    ({ ctx, p } = await open(w, h, lang, theme));
    r = await rows(p);
    const head = await p.textContent('.health-head .health-chip');
    ok(/lv-bad/.test(await p.getAttribute('.health-head .health-chip', 'class')) && (lang === 'th' ? /วิกฤต/ : /Critical/).test(head), `${w} ${lang}: overall critical`);
    ok(r.filter(x => /lv-warn/.test(x.cls)).length >= 3 && r.some(x => /lv-warn/.test(x.cls) && (lang === 'th' ? /200 จาก 360 นาที/ : /200 of 360 min/).test(x.value)) && r.filter(x => /lv-bad/.test(x.cls)).length >= 1, `${w} ${lang}: mail + trigger time watch, limits critical`);
    const tips = await p.textContent('.health-tips');
    ok((lang === 'th' ? /บริการส่งอีเมลภายนอก[\s\S]*ขีดจำกัดของ Google[\s\S]*ฐานข้อมูลจริง/ : /outside email service[\s\S]*Google limit[\s\S]*real server and database/).test(tips), `${w} ${lang}: advice for each problem + the move plan`);
    ok(await overflow(p) <= 0, `${w}: no sideways scroll`);
    ok(!p.errs.length, `${w} ${lang}: no page errors ${p.errs.join(' | ')}`);
    const card = await p.$('.health-card');
    if (card) await card.screenshot({ path: out(`health-${w}-${lang}-${theme}.png`) });
    await ctx.close();
  }
  await b.close();
})().catch(e => { console.log('FAIL ' + e.stack); process.exitCode = 1; });
