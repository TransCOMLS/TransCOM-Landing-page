// Profile pictures (owner 2026-12-02): everyone may set one; only they see it — except organisation customers
// (องค์กร/บริษัท, เอเจนซี่/ตัวแทน), whose picture is their logo and the team sees it.
const { load } = require('../lib/mock');
const ok = (c, m) => { console.log((c ? 'PASS ' : 'FAIL ') + m); if (!c) process.exitCode = 1; };
const g = load(require('../lib/paths').CODE_GS); g.ctx.setup(); const P = g.post;
const signIn = e => { P({ action: 'requestCode', email: e }); return P({ action: 'verifyCode', email: e, code: g.lastCode() }).token; };
const admin = signIn('owner@example.com'), nida = signIn('nida@example.com'), corp = signIn('buyer@acme.example.com'), staff = signIn('staff@example.com');
P({ action: 'adminSetUser', token: admin, email: 'staff@example.com', role: 'staff' });
g.translator(staff, 'สตาฟ ทดสอบ');
P({ action: 'adminSetUser', token: admin, email: 'buyer@acme.example.com', customerType: 'corporate' });

const JPEG = 'data:image/jpeg;base64,' + Buffer.from([0xFF, 0xD8, 0xFF, 0xE0, 1, 2, 3, 4]).toString('base64');
const PNG = 'data:image/png;base64,' + Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]).toString('base64');
const WEBP = 'data:image/webp;base64,' + Buffer.from('RIFF\x10\x00\x00\x00WEBPVP8 ', 'latin1').toString('base64');

// set / read back
let r = P({ action: 'setAvatar', token: nida, avatar: JPEG });
ok(r.ok && r.profile.avatar === JPEG, 'set a picture; profile returns it');
ok(P({ action: 'getAccount', token: nida }).profile.avatar === JPEG, 'getAccount returns my picture');
ok(g.sheets._avatars && g.sheets._avatars.hidden && !g.sheets.Users.data[0].some(h => /รูป/.test(h)), 'stored in the hidden _avatars sheet, not in Users');
ok(P({ action: 'setAvatar', token: nida, avatar: PNG }).profile.avatar === PNG && g.sheets._avatars.data.length === 2, 'replacing keeps one row');
ok(P({ action: 'setAvatar', token: nida, avatar: WEBP }).ok, 'WebP accepted');
// checks
ok(P({ action: 'setAvatar', token: nida, avatar: 'data:image/gif;base64,R0lGODlh' }).error === 'bad_file', 'other formats refused');
ok(P({ action: 'setAvatar', token: nida, avatar: 'data:image/jpeg;base64,' + Buffer.from('<svg onload=x>').toString('base64') }).error === 'bad_file', 'content must really be the image type it claims');
ok(P({ action: 'setAvatar', token: nida, avatar: 'data:image/jpeg;base64,/9j/' + 'A'.repeat(41000) }).error === 'bad_file', 'too large refused');
ok(P({ action: 'setAvatar', token: nida, avatar: 'javascript:alert(1)' }).error === 'bad_file', 'only data: images');
ok(P({ action: 'setAvatar', avatar: JPEG }).ok === false, 'needs a sign-in');
// remove
ok(P({ action: 'setAvatar', token: nida, avatar: '' }).profile.avatar === '' && g.sheets._avatars.data.length === 1, 'remove');
P({ action: 'setAvatar', token: nida, avatar: JPEG });

// who sees what
P({ action: 'setAvatar', token: corp, avatar: PNG });
P({ action: 'setAvatar', token: staff, avatar: JPEG });
const users = P({ action: 'adminUsers', token: admin }).users;
const u = e => users.find(x => x.email === e);
ok(u('buyer@acme.example.com').logo === PNG, 'admin users list: an organisation customer shows its logo');
ok(u('nida@example.com').logo === '' && u('staff@example.com').logo === '' && !JSON.stringify(users).includes(JPEG), 'admin users list: a person\'s picture is never sent');
ok(!('avatar' in u('nida@example.com')), 'no avatar field for others');
// jobs
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
function job(email, name) {
  const c = P({ action: 'createJob', lang: 'th', job: { name, email, langPair: 'th-en', category: 'official', pages: 1, neededBy: day(5), consent: true, files: [{ name: 'a.pdf', size: 3 }] } });
  P({ action: 'uploadFile', jobNo: c.jobNo, uploadToken: c.uploadToken, kind: 'doc', name: 'a.pdf', data: 'QUJD' });
  P({ action: 'finishJob', jobNo: c.jobNo, uploadToken: c.uploadToken });
  return c.jobNo;
}
const jCorp = job('buyer@acme.example.com', 'บริษัท แอคมี'), jNida = job('nida@example.com', 'นิดา ใจดี');
ok(P({ action: 'adminJob', token: admin, jobNo: jCorp }).job.customerLogo === PNG, 'admin job page: organisation logo');
ok(P({ action: 'adminJob', token: admin, jobNo: jNida }).job.customerLogo === '', 'admin job page: no picture of a person');
P({ action: 'adminUpdateJob', token: admin, jobNo: jCorp, assignee: 'staff@example.com' });
P({ action: 'adminUpdateJob', token: admin, jobNo: jNida, assignee: 'staff@example.com' });
ok(P({ action: 'staffJob', token: staff, jobNo: jCorp }).job.customerLogo === PNG, 'staff job page: organisation logo');
ok(P({ action: 'staffJob', token: staff, jobNo: jNida }).job.customerLogo === '', 'staff job page: no picture of a person');
const cj = JSON.stringify(P({ action: 'myJob', token: nida, jobNo: jNida }));
ok(!cj.includes(JPEG.slice(30)) && !/customerLogo/.test(cj), 'customers never get the translator\'s picture');
// back to an individual → logo private again
P({ action: 'adminSetUser', token: admin, email: 'buyer@acme.example.com', customerType: 'general' });
ok(P({ action: 'adminJob', token: admin, jobNo: jCorp }).job.customerLogo === '' &&
   P({ action: 'adminUsers', token: admin }).users.find(x => x.email === 'buyer@acme.example.com').logo === '', 'customer type back to general: picture private again');
// e-mail change moves it; deleting the account removes it
ok(P({ action: 'adminChangeEmail', token: admin, email: 'nida@example.com', newEmail: 'nida2@example.com' }).ok, 'admin changes the e-mail');
const nida2 = signIn('nida2@example.com');
ok(P({ action: 'getAccount', token: nida2 }).profile.avatar === JPEG, 'e-mail change moves the picture');
ok(P({ action: 'deleteAccount', token: nida2 }).ok && !g.sheets._avatars.data.some(row => row.includes('nida2@example.com')), 'deleting the account deletes the picture (PDPA)');
