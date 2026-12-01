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

// ---- fix rounds (owner 2026-12-01): export → zip for the developer → round marked fixed; monthly summary
ok(g.triggers.includes('reportsDigest'), 'monthly summary trigger installed');
const r3 = P({ action: 'reportProblem', report: { text: 'โทร 0812345678 หรืออีเมล someone@example.com ก็ได้ เลขบัตร 1101700000001', email: 'guest2@example.com', ref: 'E-261130-ABCD', tech: 'recent errors:\n  x E-261130-ABCD server' }, shot: { name: 'shot2.png', data: 'QUJD' } });
g.ctx.ACTIONS.boom = () => { null.x = 1; };
const ref2 = P({ action: 'boom' }).ref, ref3 = P({ action: 'boom' }).ref;
let ex = P({ action: 'adminReportExport', token: admin });
const files = JSON.parse(Buffer.from(ex.export.data, 'base64').toString('utf8'));
const md = files.find(f => /\.md$/.test(f.name)).text;
ok(ex.ok && /^B-\d{4}-\d{2}-\d{2}$/.test(ex.export.batch) && ex.export.count >= 2 && /transcom-bugs-B-/.test(ex.export.name), 'export: round ' + ex.export.batch + ', ' + ex.export.count + ' reports, one zip');
ok(md.includes(r3.id) && md.includes('[เบอร์โทร]') && md.includes('[อีเมล]') && md.includes('[เลข 13 หลัก]') && !/@example\.com|0812345678|1101700000001/.test(md), 'markdown: reports in, e-mails / phones / 13-digit numbers removed');
ok(md.includes('3 ครั้ง') && md.includes('boom') && md.includes(ref2) && md.includes(ref3), 'system errors grouped (3× boom) with their codes');
ok(files.some(f => /^screenshots\/R-.*shot2\.png$/.test(f.name)), 'screenshots in the zip');
ex = P({ action: 'adminReports', token: admin });
const sent = ex.reports.filter(x => x.status === 'sent');
ok(sent.length >= 2 && sent.every(x => x.batch) && ex.counts.open === 0 && ex.batches[0].open === sent.length, 'exported reports marked "sent to developer" with the round');
const again = P({ action: 'adminReportExport', token: admin });
ok(again.export.count === 0 && !JSON.parse(Buffer.from(again.export.data, 'base64').toString('utf8'))[0].text.includes('boom'), 'a second export has no repeats (reports or errors)');
n = g.mail.length;
let bd = P({ action: 'adminReportBatchDone', token: admin, batch: sent[0].batch, note: 'อัปเดต 20261201a', notify: true });
ok(bd.ok && bd.reports.filter(x => x.batch === sent[0].batch).every(x => x.status === 'done' && /แก้แล้วในรอบ/.test(x.note)), 'round marked fixed with a note');
ok(bd.notified >= 1 && g.mail.slice(n).some(m => m.to === 'guest2@example.com' && /แก้ไขแล้ว/.test(m.subject)), 'people who left an e-mail are thanked');
ok(P({ action: 'adminReportBatchDone', token: admin, batch: sent[0].batch }).error === 'not_found', 'a closed round cannot be closed again');
ok(P({ action: 'adminReportExport', token: cust }).error === 'forbidden', 'only the admin exports');
// monthly summary
n = g.mail.length;
const dg = g.ctx.reportsDigest();
ok((dg === 'sent' && g.mail.slice(n).some(m => /สรุปรายงานปัญหาประจำเดือน/.test(m.subject))) || dg === 'quiet', 'monthly summary e-mail (' + dg + ')');
