// Owner 2026-12-07: "สุขภาพระบบ" card on the admin overview — e-mail quota, sheet size, server speed, busy refusals,
// system errors and Google-limit errors over 7 days, each with ok / warn / bad
const { load } = require('../lib/mock');
const g = load(require('../lib/paths').CODE_GS);
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const P = g.post, S = g.sheets, C = g.ctx;
C.setup();
const signIn = email => { P({ action: 'requestCode', email }); return P({ action: 'verifyCode', email, code: g.lastCode() }).token; };
const admin = signIn('owner@example.com'), cust = signIn('cust@example.com');
const item = (h, k) => h.items.find(i => i.key === k);
const day = (n = 0) => C.Utilities.formatDate(new Date(Date.now() - n * 86400000), 'Asia/Bangkok', 'yyyy-MM-dd');

g.ctx.mailQuota = 1500;   // the owner's script runs on Google Workspace
let o = P({ action: 'adminOverview', token: admin });
ok(o.ok && o.health && Array.isArray(o.health.items), 'overview carries health');
ok(['mail', 'jobs', 'cells', 'speed', 'slow', 'busy', 'triggers', 'errors', 'limits'].every(k => item(o.health, k)), 'all nine rows present');
ok(o.mailQuota === 1500 && item(o.health, 'mail').level === 'ok' && item(o.health, 'mail').limit === 1500, 'mail 1,500 of 1,500 → ok (mailQuota kept)');
ok(item(o.health, 'triggers').level === 'unknown' && item(o.health, 'triggers').limit === 360, 'no trigger runs yet → no data, Workspace limit 360 min');
ok(item(o.health, 'speed').requests > 0 && item(o.health, 'speed').value != null, 'requests are timed (' + item(o.health, 'speed').requests + ')');
ok(o.health.level === 'ok', 'healthy system → ok overall');
ok(P({ action: 'adminOverview', token: cust }).error === 'forbidden', 'customers cannot see it');

// requests are counted in cache + snapshotted to a property
ok(g.cache.get('perf:' + day()) && g.props['PERF_' + day()], 'counts in cache and Script Property for today');
const n0 = JSON.parse(g.cache.get('perf:' + day()).v).n;
P({ action: 'uploadFile', token: cust });
ok(JSON.parse(g.cache.get('perf:' + day()).v).n === n0, 'uploads are not timed');
P({ action: 'getContent' });
ok(JSON.parse(g.cache.get('perf:' + day()).v).n === n0 + 1, 'other actions are timed');

// cache lost → continue from the property; the 8-day-old snapshot is dropped on the first request of a day
g.props['PERF_' + day(8)] = JSON.stringify({ n: 1, ms: 1, slow: 0, busy: 0, max: 1 });
g.props['PERF_' + day(2)] = JSON.stringify({ n: 40, ms: 60000, slow: 2, busy: 3, max: 9000 });
g.cache.delete('perf:' + day());
delete g.props['PERF_' + day()];
P({ action: 'getContent' });
ok(!g.props['PERF_' + day(8)], 'snapshot older than 7 days removed');
o = P({ action: 'adminOverview', token: admin });
ok(item(o.health, 'busy').value === 3 && item(o.health, 'busy').level === 'warn', 'busy refusals from earlier days count → warn');
ok(item(o.health, 'slow').value === 2 && item(o.health, 'speed').max === 9000, 'slow requests + slowest time over the week');
ok(o.health.level === 'warn', 'overall = worst row');

// a lock time-out is noted as busy
C.ACTIONS.lockTest = () => C.withLock_(() => 1);
const realLock = C.LockService;
C.LockService = { getScriptLock: () => ({ tryLock: () => false, waitLock: () => { throw new Error('x'); }, releaseLock() {} }) };
const r = P({ action: 'lockTest' });
C.LockService = realLock;
ok(r.error === 'busy' && JSON.parse(g.cache.get('perf:' + day()).v).busy === 1, 'busy answer is counted');

// errors and Google-limit errors from ErrorLog
C.ACTIONS.boom = () => { throw new Error('Exceeded maximum execution time'); };
C.ACTIONS.boom2 = () => { null.x = 1; };
for (let i = 0; i < 5; i++) P({ action: 'boom' });
P({ action: 'boom2' });
o = P({ action: 'adminOverview', token: admin });
ok(item(o.health, 'errors').value === 6 && item(o.health, 'errors').level === 'warn', '6 errors in 7 days → warn');
ok(item(o.health, 'limits').value === 5 && item(o.health, 'limits').level === 'bad', '5 limit errors → bad');
ok(o.health.level === 'bad', 'overall bad');

// mail quota and sheet size
g.ctx.mailQuota = 60;
o = P({ action: 'adminOverview', token: admin });
ok(item(o.health, 'mail').value === 60 && item(o.health, 'mail').level === 'bad', '60 of 1,500 left (4%) → bad');
g.ctx.mailQuota = 250;
ok(item(P({ action: 'adminOverview', token: admin }).health, 'mail').level === 'warn', '250 left (17%) → warn');
C.CONFIG.health.account = 'consumer'; g.ctx.mailQuota = 30;
let m = item(P({ action: 'adminOverview', token: admin }).health, 'mail');
ok(m.limit === 100 && m.level === 'ok', 'gmail.com account: 30 of 100 → ok');
C.CONFIG.health.account = 'workspace'; g.ctx.mailQuota = 1500;
const cells = item(o.health, 'cells');
ok(cells.cells === Object.values(S).reduce((t, s) => t + s.getMaxRows() * s.getMaxColumns(), 0) && cells.limit === 10000000, 'cells = all sheets, of 10 million');
ok(C.healthLevel_(6000, [5000, 10000]) === 'warn' && C.healthLevel_(10000, [5000, 10000]) === 'bad' && C.healthLevel_(null, [1, 2]) === 'unknown', 'thresholds');

// measuring never breaks a request
const realCache = C.CacheService;
C.CacheService = { getScriptCache: () => ({ get() { throw new Error('cache down'); }, put() {}, remove() {} }) };
let threw = false; try { C.perfNote_('getContent', 10, false); } catch (e) { threw = true; }
ok(!threw, 'a broken cache does not break the timing note');
C.CacheService = realCache;

// Google's own limit messages all count as limit errors
['Service using too much computer time for one day.', 'There are too many scripts running simultaneously for this Google user account.',
 'Limit exceeded: Email Attachments Per Message.', 'Service invoked too many times in a short time: Calendar.', 'Exceeded maximum execution time']
  .forEach(m => ok(C.LIMIT_ERROR_RE.test(m), 'limit message: ' + m.slice(0, 40)));
ok(!C.LIMIT_ERROR_RE.test('Cannot read properties of null'), 'ordinary error is not a limit');

// triggers: timed per day, failures logged + re-thrown, the 8-day-old day dropped
g.props['TRIG_' + day(8)] = JSON.stringify({ ms: 1, runs: 1, fails: 0 });
const tk = 'TRIG_' + day();
delete g.props[tk];
C.translatorChecks(); C.checkPayments(); C.purgeDueJobs();
let tr = JSON.parse(g.props[tk]);
ok(tr.runs === 3 && tr.fails === 0 && tr.ms >= 0, 'three trigger runs counted');
ok(!g.props['TRIG_' + day(8)], 'trigger day older than 7 days removed');
{ const d = C.reportsDigest(); ok(d === 'quiet' || d === 'sent', 'reportsDigest still returns its result'); }
const errRows = () => S.ErrorLog.data.length;
const e0 = errRows(), realPurge = C.purgeDueJobs_;
C.purgeDueJobs_ = () => { throw new Error('Service using too much computer time for one day.'); };
let thrown = null; try { C.purgeDueJobs(); } catch (e) { thrown = e; }
C.purgeDueJobs_ = realPurge;
tr = JSON.parse(g.props[tk]);
ok(thrown && /computer time/.test(thrown.message), 'a failing trigger still throws (Google e-mails the owner)');
ok(errRows() === e0 + 1 && S.ErrorLog.data[S.ErrorLog.data.length - 1].some(v => v === 'trigger:purgeDueJobs'), 'and is written to ErrorLog');
ok(tr.fails === 1, 'failure counted');
o = P({ action: 'adminOverview', token: admin });
ok(item(o.health, 'triggers').runs === tr.runs && item(o.health, 'triggers').level === 'ok', 'trigger row: today, ok');
g.props['TRIG_' + day(3)] = JSON.stringify({ ms: 200 * 60000, runs: 96, fails: 0 });
let tt = item(P({ action: 'adminOverview', token: admin }).health, 'triggers');
ok(tt.value === 200 && tt.pct === 55.6 && tt.level === 'warn', 'busiest day 200 of 360 min → warn');
g.props['TRIG_' + day(3)] = JSON.stringify({ ms: 300 * 60000, runs: 96, fails: 0 });
ok(item(P({ action: 'adminOverview', token: admin }).health, 'triggers').level === 'bad', '300 of 360 min → bad');
C.CONFIG.health.account = 'consumer';
tt = item(P({ action: 'adminOverview', token: admin }).health, 'triggers');
ok(tt.limit === 90 && tt.level === 'bad', 'gmail.com: 90 min a day');
C.CONFIG.health.account = 'workspace';
const realProps = C.PropertiesService;
C.PropertiesService = { getScriptProperties: () => ({ getProperty() { throw new Error('props down'); } }) };
let tthrew = false; try { C.trigNote_(5, false); } catch (e) { tthrew = true; }
C.PropertiesService = realProps;
ok(!tthrew, 'a broken property store does not break a trigger');
