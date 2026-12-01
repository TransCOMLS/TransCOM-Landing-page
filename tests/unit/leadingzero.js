// Owner 2026-11-28: a company tax ID "0993000302354" lost its leading 0 (Sheets stored it as a number), so the
// 13-digit check refused to save it again. Tax IDs and phone numbers are now written as text, and cells that
// Sheets already turned into numbers are repaired when read.
const { load } = require('../lib/mock');
const g = load(require('../lib/paths').CODE_GS);
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const P = g.post, S = g.sheets, C = g.ctx;
C.setup();
const signIn = email => { P({ action: 'requestCode', email }); return P({ action: 'verifyCode', email, code: g.lastCode() }).token; };
const admin = signIn('owner@example.com'), cust = signIn('cust@example.com');

ok(C.taxId_(993000302354) === '0993000302354' && C.taxId_("'0993000302354") === '0993000302354' && C.taxId_('1101700000001') === '1101700000001', 'taxId_: number repaired to 13 digits, text kept');
ok(C.phone_(806297450) === '0806297450' && C.phone_(21234567) === '021234567' && C.phone_('0806297450') === '0806297450' && C.phone_('+66 80 629 7450') === '+66 80 629 7450', 'phone_: number gets its leading 0 back, text kept');
ok(C.keepText_('0993000302354') === "'0993000302354", 'written as text (leading apostrophe)');

// job with company billing
const bill = { name: 'สมาคมกีฬาทางน้ำแห่งประเทศไทย', taxId: '0993000302354', branch: '', address: 'ชั้น 21 อาคารเฉลิมพระเกียรติ 7 รอบพระชนมพรรษา กรุงเทพฯ 10240' };
const r = P({ action: 'createJob', job: { name: 'คุณลูกค้า', email: 'cust@example.com', phone: '0806297450', langPair: 'th-en', category: 'official', pages: 1, neededBy: '2099-01-01', consent: true, bill, files: [{ name: 'a.pdf', size: 3 }], idFiles: [] } });
P({ action: 'uploadFile', jobNo: r.jobNo, uploadToken: r.uploadToken, kind: 'doc', name: 'a.pdf', data: 'QUJD' });
P({ action: 'finishJob', jobNo: r.jobNo, uploadToken: r.uploadToken });
let j = P({ action: 'adminJob', token: admin, jobNo: r.jobNo }).job;
ok(j.bill && j.bill.taxId === '0993000302354' && j.phone === '0806297450', 'saved and shown with the leading 0');

// what the live sheet holds after Sheets converted the cells: numbers
const jobs = C.table_('Jobs', C.JOB_COLS), row = C.find_(jobs, 'jobNo', r.jobNo);
C.updateRow_(jobs, row, { billTaxId: 993000302354, phone: 806297450 });
j = P({ action: 'adminJob', token: admin, jobNo: r.jobNo }).job;
ok(j.bill.taxId === '0993000302354' && j.phone === '0806297450', 'older rows stored as numbers are shown correctly');
const sv = P({ action: 'adminUpdateJob', token: admin, jobNo: r.jobNo, bill: j.bill });
ok(sv.ok && sv.job.bill.taxId === '0993000302354', 'saving the shown details again works (no 13-digit error)');

// profile phone
const pr = P({ action: 'updateProfile', token: cust, profile: { name: 'คุณลูกค้า', phone: '0806297450', lang: 'th' } });
ok(pr.ok && pr.profile.phone === '0806297450', 'profile phone kept with its 0');
const users = C.table_('Users', C.USER_COLS);
C.updateRow_(users, C.find_(users, 'email', 'cust@example.com'), { phone: 806297450 });
C.CacheService.getScriptCache().remove('acct:cust@example.com');
ok(P({ action: 'getAccount', token: cust }).profile.phone === '0806297450', 'profile phone stored as a number is repaired when read');
