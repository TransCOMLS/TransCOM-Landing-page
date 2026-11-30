// Owner 2026-11-30: unexpected server errors get a reference code (ErrorLog); anyone can report a problem (Reports);
// the admin reads both on the website
const { load } = require('../lib/mock');
const g = load(require('../lib/paths').CODE_GS);
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const P = g.post, S = g.sheets, C = g.ctx;
C.setup();
ok(S.ErrorLog && S.Reports, 'setup makes ErrorLog + Reports');
const signIn = email => { P({ action: 'requestCode', email }); return P({ action: 'verifyCode', email, code: g.lastCode() }).token; };
const admin = signIn('owner@example.com'), cust = signIn('cust@example.com');

// an unexpected error → reference code + log row (no request data)
C.ACTIONS.boom = () => { null.x = 1; };
let r = P({ action: 'boom', secret: 'do-not-log' });
ok(r.ok === false && r.error === 'server' && /^E-\d{6}-[2-9A-HJKMNP-Z]{4}$/.test(r.ref), 'unexpected error → server + reference ' + r.ref);
const row = S.ErrorLog.data[S.ErrorLog.data.length - 1];
ok(row.includes(r.ref) && row.includes('boom') && !JSON.stringify(row).includes('do-not-log'), 'logged with the action and message, not the request data');
ok(P({ action: 'trackJob', jobNo: 'x', email: 'a@b.co' }).ref === undefined, 'expected errors (with a code) get no reference');

// reports
ok(P({ action: 'reportProblem', report: { text: 'short' } }).error === 'report_text', 'needs a description of 10+ characters');
ok(P({ action: 'reportProblem', report: { text: 'ปุ่มส่งงานกดแล้วไม่ไปต่อ', email: 'nope' } }).error === 'invalid_email', 'a guest e-mail must be valid');
ok(P({ action: 'reportProblem', hp: 'bot', report: { text: 'ปุ่มส่งงานกดแล้วไม่ไปต่อ' } }).error === 'rejected', 'honeypot');
let n = g.mail.length;
r = P({ action: 'reportProblem', report: { text: 'กดชำระเงินแล้วขึ้นข้อผิดพลาด', email: 'guest@example.com', ref: 'E-261130-ABCD', page: '#pay', tech: 'browser: test' },
        shot: { name: 'shot.png', data: 'QUJD' } });
ok(r.ok && /^R-\d{6}-/.test(r.id), 'guest report saved ' + r.id);
ok(g.mail.slice(n).some(m => /รายงานปัญหา/.test(m.subject) && /E-261130-ABCD/.test(m.subject) && m.replyTo === 'guest@example.com'), 'shop e-mailed (reply goes to the reporter)');
ok(g.drive.files.some(f => f.name === 'shot.png' && !f.sharing) && Object.values(g.drive.folders).some(f => /รายงานปัญหา/.test(f.name)), 'screenshot kept in a private folder');
ok(P({ action: 'reportProblem', report: { text: 'x'.repeat(20) }, shot: { name: 'a.exe', data: 'QUJD' } }).error === 'bad_file', 'screenshots: pictures only');
const r2 = P({ action: 'reportProblem', token: cust, report: { text: 'หน้าบัญชีโหลดช้ามาก', email: 'other@example.com' } });
ok(r2.ok && S.Reports.data.some(x => x.includes(r2.id) && x.includes('cust@example.com') && !x.includes('other@example.com')), 'signed-in reports use the account e-mail');
for (let i = 0; i < 5; i++) P({ action: 'reportProblem', token: cust, report: { text: 'ทดสอบส่งซ้ำหลายครั้ง ' + i } });
ok(P({ action: 'reportProblem', token: cust, report: { text: 'ครั้งที่เกินกำหนดแล้ว' } }).error === 'rate_limited', 'at most 5 reports an hour per person');

// admin
ok(P({ action: 'adminReports', token: cust }).error === 'forbidden', 'customers cannot read reports');
let a = P({ action: 'adminReports', token: admin });
ok(a.ok && a.reports[0].id !== r.id && a.reports.some(x => x.id === r.id && x.status === 'new' && x.shot && x.ref === 'E-261130-ABCD') && a.errors.length === 1, 'admin lists reports (newest first) and system errors');
ok(P({ action: 'adminOverview', token: admin }).reportsNew === a.counts.new && a.counts.new >= 2, 'overview counts new reports');
a = P({ action: 'adminReportUpdate', token: admin, id: r.id, status: 'done', note: 'แก้ปุ่มชำระเงินแล้ว' });
const up = a.reports.find(x => x.id === r.id);
ok(up.status === 'done' && up.note === 'แก้ปุ่มชำระเงินแล้ว' && up.updatedBy === 'owner@example.com', 'status + note saved');
ok(P({ action: 'adminReportUpdate', token: admin, id: r.id, status: 'nope' }).error === 'invalid_choice', 'only known statuses');
const f = P({ action: 'adminReportFile', token: admin, id: r.id });
ok(f.ok && f.data === 'QUJD' && f.name === 'shot.png', 'admin downloads the screenshot');
