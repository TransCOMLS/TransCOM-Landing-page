// Shared accounts "transcom-account v1": 7-digit user ID, ssoCode, ssoRedeem (contract vectors in docs/contracts/)
const path = require('path');
const { load } = require('../lib/mock');
const g = load(require('../lib/paths').CODE_GS);
const V = require(path.join(__dirname, '../../docs/contracts/account-v1.vectors.json'));
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const P = g.post;
g.ctx.setup();
const SECRET = 'x'.repeat(40);
g.props.SSO_SECRET_LEARN = SECRET;
const U = g.sheets.Users;
const subCol = () => U.data[0].indexOf('รหัสผู้ใช้ (ห้ามแก้)');
ok(subCol() > -1, 'Users has the user-ID column');

// an old account without an ID gets one from setup()
U.data.push(['old@example.com', 'Old', '', '', '', '', 'th', '', '', '', '', '', '', '', '']);
g.ctx.setup();
const oldSub = String(U.data.find(r => r[0] === 'old@example.com')[subCol()]).replace(/^'/, '');
ok(new RegExp(V.redeem.subPattern).test(oldSub) && oldSub.length === 7, 'setup gives old accounts a 7-digit ID: ' + oldSub);
g.ctx.setup();
ok(String(U.data.find(r => r[0] === 'old@example.com')[subCol()]).replace(/^'/, '') === oldSub, 'running setup again keeps the ID');

P({ action: 'requestCode', email: 'somchai@example.com' });
let r = P({ action: 'verifyCode', email: 'somchai@example.com', code: g.lastCode() });
const tok = r.token, sub = r.profile.sub;
ok(/^[1-9]\d{6}$/.test(sub) && sub !== oldSub, 'new account gets its own 7-digit ID in the profile');
P({ action: 'updateProfile', token: tok, profile: { name: 'สมชาย ใจดี', phone: '0812345678' } });
ok(P({ action: 'getAccount', token: tok }).profile.sub === sub, 'the ID never changes');
ok(g.mail.some(m => m.to === 'somchai@example.com' && /จะไม่ขอรหัสนี้/.test(m.body + m.htmlBody)), 'code email says TransCOM never asks for the code');

// start checks (vectors)
const start = (c) => P({ action: 'ssoCode', token: tok, client: c.client, state: c.state, return: c.return });
V.start.invalid.forEach(c => ok(start(c).error === c.error, 'start refused: ' + c.why + ' → ' + c.error));
ok(P({ action: 'ssoCode', token: 'f'.repeat(64), client: 'learn', state: V.start.valid[0].state, return: V.start.valid[0].return }).error === 'session_expired', 'ssoCode needs a sign-in');
r = start(V.start.valid[0]);
const m = /^https:\/\/learn\.prathaitranslation\.com\/\?code=([0-9a-f]{32})&state=Zq3vX9pL2mT8aB4c#login\/sso$/.exec(r.redirect || '');
ok(r.ok && m, 'valid start → redirect in the contract shape: ' + r.redirect);
const code = m && m[1];
ok(new RegExp(V.redirect.codePattern).test(code), 'code matches codePattern');
ok(!JSON.stringify(g.cache).includes(code) && ![...g.cache.keys()].some(k => k.includes(code)), 'only the code hash is stored');

const redeem = (o) => P(Object.assign({ action: 'ssoRedeem', v: 1, client: 'learn', secret: SECRET, code }, o));
ok(redeem({ v: 2 }).error === 'sso_bad_version', 'unknown version → sso_bad_version');
ok(redeem({ secret: 'wrong' }).error === 'sso_bad_client', 'wrong secret → sso_bad_client');
ok(redeem({ client: 'calms' }).error === 'sso_bad_client', 'unknown client → sso_bad_client');
r = redeem({});
ok(r.ok && r.v === 1 && r.user.sub === sub && r.user.email === 'somchai@example.com' && r.user.name === 'สมชาย ใจดี' && r.user.emailVerified === true && !isNaN(Date.parse(r.issuedAt)), 'redeem → user');
ok(JSON.stringify(Object.keys(r.user).sort()) === JSON.stringify(V.redeem.userKeys.slice().sort()), 'user has exactly the contract keys');
ok(V.redeem.neverInUser.every(k => !(k in r.user)) && !JSON.stringify(r).includes('0812345678'), 'no role, phone or other fields');
ok(redeem({}).error === 'sso_code_invalid' && redeem({}).v === 1, 'a code works once');
ok(redeem({ code: '0'.repeat(32) }).error === 'sso_code_invalid', 'unknown code → same generic error');

// expiry
const c2 = /code=([0-9a-f]{32})/.exec(start(V.start.valid[0]).redirect)[1];
const realNow = Date.now; Date.now = () => realNow() + 121000;
ok(redeem({ code: c2 }).error === 'sso_code_invalid', 'expired code (>120 s) → sso_code_invalid');
Date.now = realNow;

// no secret set → refused
delete g.props.SSO_SECRET_LEARN;
const c3 = /code=([0-9a-f]{32})/.exec(start(V.start.valid[0]).redirect)[1];
ok(redeem({ code: c3 }).error === 'sso_bad_client', 'no secret in Script Properties → sso_bad_client');
g.props.SSO_SECRET_LEARN = SECRET;

// 20 wrong secrets → paused
for (let i = 0; i < 20; i++) redeem({ secret: 'nope' });
ok(redeem({}).error === 'busy', '20 wrong secrets in an hour → busy (even with the right one)');

// admin users list carries the ID
