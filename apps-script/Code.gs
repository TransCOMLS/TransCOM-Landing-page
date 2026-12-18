/**
 * TransCOM — Google Apps Script backend (Web App, bound to the Google Sheet)
 *
 * Customer accounts (sign in with a one-time emailed code, no passwords), job
 * submission (Phase 3: createJob → uploadFile → finishJob) and the public status
 * lookup (Phase 4: trackJob). setup() also builds the "Dashboard" and "Glossary" sheets.
 *
 * Setup (once): open the Sheet → Extensions → Apps Script → paste this file →
 * run setup() → Deploy → New deployment → Web app, Execute as "Me",
 * Who has access "Anyone" → copy the /exec URL into js/config.js (appsScriptUrl).
 *
 * Requests: POST, body = JSON text { action, lang, ... } sent as text/plain
 * (avoids a CORS preflight). Replies: { ok: true, ... } or { ok: false, error }.
 */

var CONFIG = {
  serviceName: 'TransCOM',
  // Shown in every email (header picture, buttons and footer)
  siteUrl: 'https://www.prathaitranslation.com',
  contactEmail: 'contact@prathaitranslation.com',
  contactPhone: '080-629-7450',
  lineId: '@transcomls',
  lineUrl: 'https://line.me/R/ti/p/@transcomls',
  codeTtlMin: 10,        // sign-in code valid for (minutes)
  codeMaxAttempts: 5,    // wrong codes allowed before a new code is needed
  codeResendSec: 60,     // wait before another code can be sent to the same email
  codeMaxPerHour: 5,     // codes per email per hour
  sessionDays: 30,       // how long a sign-in lasts
  passwordMin: 8,        // optional password (set after the first sign-in with an emailed code)
  passwordIters: 2000,   // HMAC-SHA256 rounds per password check (slows down guessing)
  passwordMaxFails: 5,   // wrong passwords per email in 15 minutes, then a pause
  passwordFailsPerHour: 300,  // wrong passwords from everyone together, then a pause
  freshMin: 15,          // after signing in with an emailed code, a new password can be set without the old one
  maxJobs: 50,           // jobs returned in the account history
  idRetentionDays: 15,   // civil registration jobs (ID attached): delete data this many
                         // days after the customer confirms the translation
  retentionDays: 90,     // other jobs: delete files and personal data this many days after delivery
  revisionDays: 7,       // customers may ask for corrections within this many days
  // Shared accounts "transcom-account v1" (owner 2026-12-18; docs/superpowers/specs/2026-12-18-shared-accounts-design.md).
  // Return URLs must match exactly. Each client's secret is Script Property SSO_SECRET_<CLIENT> (never in the repo).
  ssoClients: {
    learn: { name: 'TransCOM Learning Platform', returnUrls: ['https://learn.prathaitranslation.com/#login/sso'] }
  },
  ssoCodeSec: 120,       // one-time handoff code lifetime (seconds)

  // Job submission (Phase 3)
  certifier: 'TransCOM (ผู้ให้บริการแปลและรับรองคำแปล)',   // shown when a certificate QR is scanned; per job in "Certificates"
  jobPrefix: 'TR',       // job numbers: TR-<Buddhist year>-<6 random characters>, e.g. TR-2569-K7F3QD
  maxFiles: 10,          // per job, documents + ID files together
  maxFileMB: 10,
  allowedExt: ['pdf', 'jpg', 'jpeg', 'png', 'docx'],
  idCategories: ['civil'],   // categories that need an ID card attached
  jobsPerHour: 5,        // jobs per email per hour (stops floods)
  uploadHours: 6,        // how long an unfinished upload can be resumed

  // Status lookup (Phase 4)
  lookupsPerHour: 30,    // per email (stops someone trying job numbers one by one)
  lookupFailsPerHour: 300, // wrong lookups from everyone together, then a pause

  // Phase 6 — money (owner's decisions 2026-11-09)
  sellerName: 'TransCOM Language Service',   // on receipts; tax ID + address are Script Properties (personal data)
  sellerOwner: 'นาย ชุษณะ รุ่งเป้า',
  quoteDays: 15,         // a quote (and its Beam payment link) can be paid for this many days
  bahtPerPoint: 100,     // members get 1 point per 100 THB paid
  tierDays: 365,         // a membership level lasts a year from the last paid job
  // Payment methods offered on Beam's checkout page (owner 2026-11-09: all). Beam needs them listed on every link.
  // Script Property BEAM_METHODS (e.g. "card,qrPromptPay") overrides this list if Beam refuses one for the account.
  payMethods: ['card', 'qrPromptPay', 'eWallets', 'mobileBanking', 'cardInstallments', 'buyNowPayLater'],
  tiers: [               // level by points earned (redeeming gifts does not lower it) → discount on every translation
    { code: 'bronze',   name: 'Bronze',   points: 50,  percent: 5 },
    { code: 'silver',   name: 'Silver',   points: 100, percent: 10 },
    { code: 'gold',     name: 'Gold',     points: 200, percent: 15 },
    { code: 'platinum', name: 'Platinum', points: 300, percent: 20 }
  ],
  // Phase 7 — translators (owner 2026-11-18). Fees match js/config.js certificationFee / shippingFee.
  certificationFee: 300,
  shippingFee: 50,
  translator: {
    docsVersion: '2026-11-19',   // must equal TRANSLATOR_DOCS.version in js/translator-docs.js; a new one asks everyone to accept again
    rate: 70,              // % of the translation fee (before discounts, without certification + shipping); per translator in "Translators"
    // Withholding tax on translator pay (owner 2026-11-19): OFF — the shop is a sole proprietor, and ท.ป.4/2528 ข้อ 8 / 12/1
    // make only companies and other juristic persons withhold 3% on hire of work / services (translation = 40(8), ruling 0706/7572).
    // Turn on (with a new contract version) if the shop becomes a juristic person. Rules when on: 3% from 1,000 baht a contract (ข้อ 12/7).
    withhold: false,
    whtPercent: 3,
    whtMin: 1000,
    payDay: 10,            // paid by this day of the next month
    acceptHours: 2,        // assigned jobs: accept or decline within this many hours (then admin is reminded)
    dueBufferDays: 1,      // translator's due date = a working day before the customer's date
    // English test on the application (owner 2026-11-19): minimum CEFR B1, per the test makers' CEFR tables.
    // Keep in step with js/config.js translatorTests (a unit test checks).
    tests: {
      ielts:     { min: 0,  max: 9,   b1: 4 },     // band 4.0–5.0 = B1
      toefl:     { min: 0,  max: 120, b1: 42 },    // TOEFL iBT 42–71 = B1
      toeic:     { min: 10, max: 990, b1: 550 },   // TOEIC Listening & Reading: 275 + 275
      cambridge: { min: 80, max: 230, b1: 140 },   // Cambridge English Scale 140–159 = B1
      cutep:     { min: 0,  max: 120, b1: 35 },    // CU-TEP (Chulalongkorn) — mapping study: B1 from 35
      tugetcbt:  { min: 0,  max: 120, b1: 36 },    // TU-GET CBT (Thammasat) — comparison tables: B1 36–48
      kuept:     { min: 0,  max: 80,  b1: 33 },    // KU-EPT (Kasetsart) — 2024 alignment study: B1 33–63
      cefr:      { levels: ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'], b1: 'B1' },
      other:     {}                                // another test / certificate: admin decides from the proof
    }
  },
  // Phase 8 — accounting (owner 2026-11-19). Not VAT-registered: watch the yearly threshold.
  accounting: {
    payerIsCompany: false,   // the shop is a sole proprietor (บุคคลธรรมดา): shown on the withholding tax page
    vatThreshold: 1800000,   // revenue a year that makes VAT registration compulsory
    vatWarnPercent: 80,      // the owner is emailed once a year at this share, and again over the line
    // Flat-rate expenses on the yearly summary: the allowed rate depends on how the income is classed under section 40
    // (confirm with the accountant), so 0 = not shown. Set e.g. 60 once confirmed.
    flatExpensePercent: 0,
    // Withholding tax certificate (50 ทวิ) for translators: the line of the form and the wording. Confirm with the accountant.
    whtIncomeRow: '5',
    whtIncomeText: 'ค่าจ้างทำของ (ค่าแปลเอกสาร)',
    evidenceMB: 10,          // per file
    evidenceFiles: 5         // per entry
  },
  // System health card on the admin overview (owner 2026-12-07): [warn, bad] thresholds. Reaching "bad" often =
  // time to plan the move off Apps Script (README "สุขภาพระบบ").
  health: {
    account: 'workspace',          // the script owner's account: 'workspace' or 'consumer' (gmail.com) → HEALTH_LIMITS
    mailLeftPct: [20, 5],          // % of the day's e-mail recipients still left (lower is worse)
    triggerPct: [50, 80],          // % of the day's trigger run time used (worst day of the last 7)
    jobsRows:   [5000, 10000],     // rows in the Jobs sheet
    cellsPct:   [50, 80],          // % of the 10 million cells a spreadsheet may hold
    avgMs:      [2000, 4000],      // average server time per request over 7 days
    slowPct:    [5, 15],           // % of requests over slowMs
    errors:     [5, 20],           // system errors (ErrorLog) in 7 days
    limits:     [1, 5],            // of those, Google limit errors (time, quota, "too many times")
    busy:       [1, 10],           // requests refused because the system was busy (lock wait)
    slowMs: 5000
  }
};

// Category codes sent by the website (js/config.js categories) → names for the Sheet,
// emails and the Dashboard. Add a line here when a category is added to config.js.
var CATEGORY_NAMES = {
  civil:    ['เอกสารทะเบียนราษฎร', 'Civil registration documents'],
  official: ['เอกสารราชการ', 'Official documents'],
  academic: ['เอกสารการศึกษา', 'Academic documents'],
  business: ['เอกสารธุรกิจและสัญญา', 'Business & contracts'],
  other:    ['เอกสารอื่น ๆ', 'Other documents']
};
function categoryName_(code, th) {
  var n = CATEGORY_NAMES[String(code || '')];
  return n ? n[th ? 0 : 1] : String(code || '-');
}

var SHEETS = { users: 'Users', jobs: 'Jobs', sessions: '_sessions', promotions: 'Promotions', news: 'News',
              dashboard: 'Dashboard', glossary: 'Glossary', discounts: 'Discounts',
              coupons: 'Coupons', couponUses: 'CouponUses', certs: 'Certificates',
              quotes: 'Quotes', payments: 'Payments', rewards: 'Rewards', redemptions: 'Redemptions',
              translators: 'Translators', payouts: 'Payouts',
              ledger: 'Ledger', accCats: 'AccountCategories', accLog: 'AccountLog',
              errors: 'ErrorLog', reports: 'Reports', avatars: '_avatars' };

// Column headers (Thai, for the owner) and the keys the code uses.
// Columns are found by header text, so the owner may reorder them.
var USER_COLS = [
  ['email', 'อีเมล'],
  ['name', 'ชื่อ–นามสกุล'],
  ['line', 'LINE ID'],
  ['phone', 'โทรศัพท์'],
  ['nameSpelling', 'การสะกดชื่อ (หนังสือเดินทาง)'],
  ['langPair', 'คู่ภาษาที่ใช้บ่อย'],
  ['lang', 'ภาษาเว็บไซต์'],
  ['createdAt', 'สมัครเมื่อ'],
  ['lastLoginAt', 'เข้าสู่ระบบล่าสุด'],
  ['role', 'บทบาท'],                    // Phase 5: ลูกค้า (ว่าง) / พนักงาน / ผู้ดูแลระบบ
  ['customerType', 'ประเภทลูกค้า'],     // Phase 5: ทั่วไป / องค์กร/บริษัท / เอเจนซี่/ตัวแทน / นักเรียน/นักศึกษา
  ['passwordHash', 'รหัสผ่าน (เข้ารหัส — ห้ามแก้)'],   // optional; salted + peppered, never the password itself
  ['passwordSetAt', 'ตั้งรหัสผ่านเมื่อ'],
  ['backupEmail', 'อีเมลสำรอง'],          // verified with a code; can receive sign-in codes
  ['sub', 'รหัสผู้ใช้ (ห้ามแก้)']          // shared accounts (2026-12-18): 7-digit user ID, never changes
];

// Profile pictures (owner 2026-12-02): own hidden sheet, so the Users sheet — read on nearly every request — stays light.
// Column order is fixed (email, picture): avatarOf_ reads one cell. Everyone may set one; only they see it, except
// organisation customers (customer type องค์กร/บริษัท, เอเจนซี่/ตัวแทน), whose picture (a logo) the team sees too.
var AVATAR_COLS = [['email', 'อีเมล'], ['avatar', 'รูปโปรไฟล์ / โลโก้ (ข้อมูลภาพ — ห้ามแก้)'], ['updatedAt', 'อัปเดตเมื่อ']];
var AVATAR_MAX = 40000;          // characters of the data: URL (a Sheets cell holds 50,000); the site sends ~10–20K
var ORG_TYPES = ['corporate', 'agency'];

// Phase 5: roles. Admin sets them on the website (or in the "บทบาท" column).
// The provider email, the script owner and Script Property ADMIN_EMAILS are always admins.
var ROLES = [
  { code: 'customer', th: 'ลูกค้า' },
  { code: 'staff',    th: 'พนักงาน' },
  { code: 'admin',    th: 'ผู้ดูแลระบบ' },
  // Phase 8 (owner 2026-11-19): money only — never customer files or job content
  { code: 'accountant', th: 'ฝ่ายบัญชี' },            // records income/expenses, marks translator pay as sent, tax documents
  { code: 'auditor',    th: 'ผู้ตรวจบัญชีภายนอก' }     // an outside accounting office: reads and exports only
];
var CUSTOMER_TYPES = [
  { code: 'general',   th: 'ทั่วไป',             en: 'General' },
  { code: 'corporate', th: 'องค์กร/บริษัท',      en: 'Corporate' },
  { code: 'agency',    th: 'เอเจนซี่/ตัวแทน',     en: 'Agency' },
  { code: 'student',   th: 'นักเรียน/นักศึกษา',   en: 'Student' }
];
// Discounts sheet (Admin edits on the website). Used on quotes from Phase 6.
var DISCOUNT_COLS = [
  ['kind', 'ชนิด'],                 // type = ประเภทลูกค้า, tier = ขั้นสมาชิกตามยอดใช้จ่าย
  ['code', 'รหัส'],
  ['nameTh', 'ชื่อ (ไทย)'],
  ['nameEn', 'ชื่อ (EN)'],
  ['percent', 'ส่วนลด (%)'],
  ['minSpend', 'ยอดสะสมขั้นต่ำ (บาท)'],
  ['active', 'ใช้งาน']
];
var TRANSLATED_FOLDER = 'งานแปล (ส่งลูกค้า)';

// Phase 3 writes these columns; history reads them.
var JOB_COLS = [
  ['jobNo', 'เลขที่งาน'],
  ['submittedAt', 'วันที่ส่งงาน'],
  ['status', 'สถานะ'],
  ['name', 'ชื่อ–นามสกุล'],
  ['email', 'อีเมล'],
  ['line', 'LINE ID'],
  ['phone', 'โทรศัพท์'],
  ['langPair', 'คู่ภาษา'],
  ['category', 'ประเภทเอกสาร'],
  ['pages', 'จำนวนหน้า'],
  ['neededBy', 'วันที่ต้องการรับงาน'],
  ['certified', 'รับรองคำแปล'],
  ['shipping', 'จัดส่งฉบับจริง'],
  ['address', 'ที่อยู่จัดส่ง'],
  ['nameSpelling', 'การสะกดชื่อ'],
  ['notes', 'หมายเหตุ'],
  ['folder', 'โฟลเดอร์ไฟล์'],
  ['lang', 'ภาษาลูกค้า'],
  ['requiresId', 'แนบบัตร (ทะเบียนราษฎร)'],
  ['confirmedAt', 'ลูกค้ายืนยันความถูกต้องเมื่อ'],
  ['deleteBy', 'กำหนดลบข้อมูล'],
  ['fileCount', 'จำนวนไฟล์'],
  ['deliveredAt', 'ส่งมอบเมื่อ'],
  ['purgedAt', 'ลบข้อมูลแล้วเมื่อ'],
  ['assignee', 'ผู้รับผิดชอบ'],          // Phase 5: staff email
  ['readyAt', 'แปลเสร็จเมื่อ'],          // staff marked the translation ready for checking
  ['cancelRequest', 'คำขอยกเลิก'],       // customer's request, waiting for Admin
  ['internalNotes', 'บันทึกภายใน'],      // staff/admin only — customers never see this
  ['revisionRequest', 'คำขอแก้ไขล่าสุด'],  // the customer's latest "please correct" message
  ['certCode', 'รหัสตรวจสอบการรับรอง'],   // certified jobs: code printed as a QR on the translation (see Certificates)
  ['billName', 'ออกเอกสารในนาม (บริษัท)'],     // owner 2026-11-11: quotation + receipt in a company's name
  ['billTaxId', 'เลขผู้เสียภาษี (บริษัท)'],
  ['billBranch', 'สาขา (บริษัท)'],
  ['billAddress', 'ที่อยู่ออกเอกสาร (บริษัท)'],
  // Phase 7 — translators
  ['assignedAt', 'มอบหมายเมื่อ'],
  ['acceptedAt', 'ผู้แปลรับงานเมื่อ'],
  ['translatorDue', 'กำหนดส่งของผู้แปล'],
  ['translatorConfirmedAt', 'ผู้แปลยืนยันตรวจทานเมื่อ'],
  ['approvedAt', 'ร้านอนุมัติงานเมื่อ'],
  ['returnCount', 'ร้านส่งกลับให้แก้ (ครั้ง)'],
  ['revisionCount', 'ลูกค้าขอแก้ (ครั้ง)'],
  ['translatorBase', 'ค่าแปล (ฐานคิดผู้แปล)'],      // blank = quote subtotal − certification − shipping
  ['translatorAdjust', 'ปรับยอดผู้แปล (บาท)'],
  ['translatorAdjustNote', 'เหตุผลการปรับยอด'],
  ['translatorReminders', 'แจ้งเตือนผู้แปลแล้ว (ห้ามแก้)']
];

// Home page content the owner edits in the Sheet (tick "แสดง" to publish).
// Text may use {civilFrom} {minPrice} {expressDays} {normalDays} {certFee}.
var PROMO_COLS = [
  ['active', 'แสดง'],
  ['start', 'เริ่ม'],
  ['end', 'สิ้นสุด'],
  ['tagTh', 'ป้าย (ไทย)'],
  ['tagEn', 'ป้าย (EN)'],
  ['titleTh', 'หัวข้อ (ไทย)'],
  ['titleEn', 'หัวข้อ (EN)'],
  ['textTh', 'รายละเอียด (ไทย)'],
  ['textEn', 'รายละเอียด (EN)'],
  ['cta', 'ปุ่มไปหน้า'],
  ['id', 'รหัสโพสต์']          // set by the system; edits from the dashboard find the row by it
];
var NEWS_COLS = [
  ['active', 'แสดง'],
  ['date', 'วันที่'],
  ['titleTh', 'หัวข้อ (ไทย)'],
  ['titleEn', 'หัวข้อ (EN)'],
  ['textTh', 'รายละเอียด (ไทย)'],
  ['textEn', 'รายละเอียด (EN)'],
  ['image', 'รูปภาพ (ลิงก์)'],     // square picture; a Google Drive share link works too
  ['cta', 'ปุ่มไปหน้า'],
  ['id', 'รหัสโพสต์']
];

// Discount codes (Admin manages them on the website). Applied on quotes from Phase 6;
// checkCoupon_ already validates them. Uses are logged in "CouponUses".
var COUPON_COLS = [
  ['code', 'โค้ด'],
  ['active', 'ใช้งาน'],
  ['kind', 'ชนิดส่วนลด'],          // percent | amount
  ['value', 'มูลค่า'],               // % or THB
  ['maxDiscount', 'ลดสูงสุด (บาท)'], // cap for % codes; 0 = no cap
  ['minSpend', 'ยอดขั้นต่ำ (บาท)'],
  ['start', 'เริ่ม'],
  ['end', 'สิ้นสุด'],
  ['maxUses', 'จำนวนสิทธิ์ทั้งหมด'], // 0 = unlimited (e.g. 100 = first 100 people)
  ['perUser', 'ใช้ได้ต่อบัญชี'],     // 0 = unlimited, 1 = once per account
  ['membersOnly', 'เฉพาะสมาชิก'],
  ['note', 'หมายเหตุ'],
  ['createdAt', 'สร้างเมื่อ'],
  ['stackable', 'ใช้ร่วมกับส่วนลดสมาชิกได้']   // Phase 6: off = the customer gets the bigger of code / member discount
];
// Certificates: one row per certified translation, checked by anyone who scans the QR
// (owner's request 2026-11-09). No customer name or contact details — terms 4.6 — so the
// row can stay after the job's personal data is deleted.
var CERT_COLS = [
  ['code', 'รหัสตรวจสอบ'],
  ['jobNo', 'เลขที่งาน'],
  ['status', 'สถานะ'],               // รอรับรอง / รับรองแล้ว / ยกเลิกการรับรอง
  ['docTitle', 'ชื่อเอกสาร'],         // e.g. สูติบัตร — set on the job page by staff/admin
  ['category', 'ประเภทเอกสาร'],
  ['langPair', 'คู่ภาษา'],
  ['pages', 'จำนวนหน้า'],
  ['certifiedAt', 'วันที่รับรอง'],     // the day the customer accepted the translation
  ['certifier', 'ผู้รับรอง'],
  ['createdAt', 'สร้างเมื่อ'],
  ['note', 'หมายเหตุ']
];
var CERT_STATUSES = [
  { code: 'pending', th: 'รอรับรอง' },
  { code: 'valid', th: 'รับรองแล้ว' },
  { code: 'revoked', th: 'ยกเลิกการรับรอง' }
];

var COUPON_USE_COLS = [
  ['code', 'โค้ด'],
  ['email', 'อีเมล'],
  ['jobNo', 'เลขที่งาน'],
  ['discount', 'ส่วนลด (บาท)'],
  ['at', 'ใช้เมื่อ']
];
var CTA_PAGES = ['services', 'pricing', 'calculator', 'submit', 'track', 'account', 'how', 'faq', 'contact', 'news', 'privacy', 'terms'];

var SESSION_COLS = [
  ['tokenHash', 'tokenHash'],
  ['email', 'email'],
  ['createdAt', 'createdAt'],
  ['expiresAt', 'expiresAt']
];

// Status dropdown in "Jobs" (Thai label in the sheet → code sent to the website)
var STATUSES = [
  { code: 'received',   th: 'ได้รับงานแล้ว',      en: 'Received',   color: '#e8f0fe', text: '#1a4fa0' },
  { code: 'quoted',     th: 'ส่งใบเสนอราคาแล้ว', en: 'Quote sent', color: '#fef7e0', text: '#8a5a00' },
  { code: 'paid',       th: 'ชำระเงินแล้ว',       en: 'Paid',       color: '#e6f4ea', text: '#137333' },
  { code: 'inProgress', th: 'กำลังแปล',          en: 'Translating', color: '#e3f2fd', text: '#01417b' },
  { code: 'review',     th: 'รอลูกค้าตรวจ',       en: 'Ready for your review', color: '#f3e8ff', text: '#6b3fa0' },
  { code: 'delivered',  th: 'ส่งมอบแล้ว',         en: 'Delivered',  color: '#d2f0dc', text: '#0b6b2d' },
  { code: 'cancelled',  th: 'ยกเลิก',            en: 'Cancelled',  color: '#f1f3f4', text: '#566072' }
];

// Language pairs: code → [Thai name, English name, open for new jobs]. Keep in step with js/config.js
// languagePairs (same codes, same active flags). Prepared pairs stay false until the owner opens them.
var LANG_PAIRS = {
  'th-en': ['ไทย → อังกฤษ', 'Thai → English', true],
  'en-th': ['อังกฤษ → ไทย', 'English → Thai', true],
  'th-zh': ['ไทย → จีน', 'Thai → Chinese', false],
  'zh-th': ['จีน → ไทย', 'Chinese → Thai', false],
  'th-ja': ['ไทย → ญี่ปุ่น', 'Thai → Japanese', false],
  'ja-th': ['ญี่ปุ่น → ไทย', 'Japanese → Thai', false],
  'th-ko': ['ไทย → เกาหลี', 'Thai → Korean', false],
  'ko-th': ['เกาหลี → ไทย', 'Korean → Thai', false],
  'th-fr': ['ไทย → ฝรั่งเศส', 'Thai → French', false],
  'fr-th': ['ฝรั่งเศส → ไทย', 'French → Thai', false],
  'th-de': ['ไทย → เยอรมัน', 'Thai → German', false],
  'de-th': ['เยอรมัน → ไทย', 'German → Thai', false],
  'th-es': ['ไทย → สเปน', 'Thai → Spanish', false],
  'es-th': ['สเปน → ไทย', 'Spanish → Thai', false],
  'th-ru': ['ไทย → รัสเซีย', 'Thai → Russian', false],
  'ru-th': ['รัสเซีย → ไทย', 'Russian → Thai', false],
  'th-vi': ['ไทย → เวียดนาม', 'Thai → Vietnamese', false],
  'vi-th': ['เวียดนาม → ไทย', 'Vietnamese → Thai', false],
  'th-lo': ['ไทย → ลาว', 'Thai → Lao', false],
  'lo-th': ['ลาว → ไทย', 'Lao → Thai', false],
  'th-my': ['ไทย → เมียนมา', 'Thai → Burmese', false],
  'my-th': ['เมียนมา → ไทย', 'Burmese → Thai', false]
};
function langPairActive_(code) {
  var n = LANG_PAIRS[String(code || '')];
  return !!(n && n[2]);
}
function langPairName_(code, th) {
  var n = LANG_PAIRS[String(code || '')];
  return n ? n[th ? 0 : 1] : String(code || '-');
}

var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@.]{2,}$/;
var LINE_RE = /^[A-Za-z0-9._\-@]{0,60}$/;

/* ======================================================================
   Web app entry points
   ====================================================================== */

function doGet(e) {
  var p = (e && e.parameter) || {};
  if (p.confirm) return confirmPage_(p.confirm, p.t);
  return json_({ ok: true, service: CONFIG.serviceName });
}

function doPost(e) {
  var out;
  if (e && e.parameter && e.parameter.hook) return json_(beamHook_(e));   // Beam webhook (Phase 6)
  var req = {}, t0 = Date.now();   // timed for the health card (perfNote_)
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    var action = ACTIONS[req.action];
    out = action ? action(req) : { ok: false, error: 'unknown_action' };
  } catch (err) {
    if (!err.code) {
      console.error(err && err.stack || err);
      // owner 2026-11-30: unexpected errors get a reference code the person can quote (details in "ErrorLog")
      out = { ok: false, error: 'server', ref: logError_(req && req.action, err) };
    } else out = { ok: false, error: err.code };
  }
  perfNote_(req && req.action, Date.now() - t0, out && out.error === 'busy');
  return json_(out);
}

var ACTIONS = {
  requestCode: requestCode_,
  verifyCode: verifyCode_,
  getAccount: getAccount_,
  ssoCode: ssoCode_,
  ssoRedeem: ssoRedeem_,
  login: login_,
  verifyResetCode: verifyResetCode_,
  resetPassword: resetPassword_,
  setPassword: setPassword_,
  removePassword: removePassword_,
  requestBackupCode: requestBackupCode_,
  verifyBackupCode: verifyBackupCode_,
  removeBackupEmail: removeBackupEmail_,
  updateProfile: updateProfile_,
  setAvatar: setAvatar_,
  logout: logout_,
  deleteAccount: deleteAccount_,
  getContent: getContent_,
  createJob: createJob_,
  uploadFile: uploadFile_,
  finishJob: finishJob_,
  trackJob: trackJob_,
  // Phase 5 — customer
  myJob: myJob_,
  jobFile: jobFile_,
  requestCancel: requestCancel_,
  confirmTranslation: confirmTranslation_,
  requestRevision: requestRevision_,
  // Phase 5 — staff (and admin)
  staffJobs: staffJobs_,
  staffJob: staffJob_,
  uploadTranslation: uploadTranslation_,
  deleteTranslation: deleteTranslation_,
  staffUpdate: staffUpdate_,
  // Phase 5 — admin
  adminOverview: adminOverview_,
  adminJobs: adminJobs_,
  adminJob: adminJob_,
  adminUpdateJob: adminUpdateJob_,
  adminUsers: adminUsers_,
  adminSetUser: adminSetUser_,
  adminDiscounts: adminDiscounts_,
  adminSaveDiscounts: adminSaveDiscounts_,
  // visitors, discount codes, posts
  visit: visit_,
  checkCoupon: checkCoupon_,
  adminCoupons: adminCoupons_,
  adminSaveCoupon: adminSaveCoupon_,
  adminDeleteCoupon: adminDeleteCoupon_,
  adminPosts: adminPosts_,
  adminSavePost: adminSavePost_,
  adminDeletePost: adminDeletePost_,
  adminUploadImage: adminUploadImage_,
  adminChangeEmail: adminChangeEmail_,
  // certification check (QR) — public lookup + staff/admin edits
  boot: boot_,              // home page: visitor count + offers/news in one request (saves executions)
  verifyCert: verifyCert_,
  certUpdate: certUpdate_,
  // Phase 6 — money. Public with the token from the email / account page: payInfo, payStart, payCheck, receipt
  payInfo: payInfo_,
  payStart: payStart_,
  payPrice: payPrice_,
  payCheck: payCheck_,
  receipt: receipt_,
  myPayments: myPayments_,
  myMembership: myMembership_,
  redeemReward: redeemReward_,
  adminSaveQuote: adminSaveQuote_,
  adminCancelQuote: adminCancelQuote_,
  adminPayments: adminPayments_,
  adminRefund: adminRefund_,
  adminRewards: adminRewards_,
  adminSaveReward: adminSaveReward_,
  adminDeleteReward: adminDeleteReward_,
  adminRedemption: adminRedemption_,
  // Phase 7 — translators
  translatorMe: translatorMe_,
  translatorApply: translatorApply_,
  translatorAccept: translatorAccept_,
  translatorProfile: translatorProfile_,
  translatorClaim: translatorClaim_,
  translatorRespond: translatorRespond_,
  translatorEarnings: translatorEarnings_,
  adminTranslators: adminTranslators_,
  adminTranslatorUpdate: adminTranslatorUpdate_,
  adminPayouts: adminPayouts_,
  adminPayoutMark: adminPayoutMark_,
  whtCert: whtCert_,
  // Phase 8 — accounting (accountant / auditor / admin)
  accOverview: accOverview_,
  accLedger: accLedger_,
  accSaveEntry: accSaveEntry_,
  accVoidEntry: accVoidEntry_,
  accUploadEvidence: accUploadEvidence_,
  accRemoveEvidence: accRemoveEvidence_,
  accFile: accFile_,
  accCategories: accCategories_,
  accSaveCategory: accSaveCategory_,
  accReport: accReport_,
  accReceipts: accReceipts_,
  accWht: accWht_,
  accTaxYear: accTaxYear_,
  accClose: accClose_,
  accLog: accLogList_,
  // error codes + problem reports (owner 2026-11-30)
  reportProblem: reportProblem_,
  adminReports: adminReports_,
  adminReportUpdate: adminReportUpdate_,
  adminReportFile: adminReportFile_,
  adminReportExport: adminReportExport_,
  adminReportBatchDone: adminReportBatchDone_
};

/* ======================================================================
   Sign in with an emailed code
   ====================================================================== */

function requestCode_(req) {
  var email = email_(req.email);
  var lang = req.lang === 'en' ? 'en' : 'th';
  var reset = req.purpose === 'reset';       // "forgot password": the code only lets them set a new one
  var cache = CacheService.getScriptCache();
  var now = Date.now();

  return withLock_(function () {
    var prev = parse_(cache.get('code:' + email));
    if (prev && now - prev.sentAt < CONFIG.codeResendSec * 1000) fail_('too_soon');

    var sent = parseInt(cache.get('sent:' + email) || '0', 10);
    if (sent >= CONFIG.codeMaxPerHour) fail_('rate_limited');

    var code = randomCode_();
    var entry = { h: hash_(code + '|' + email), a: 0, sentAt: now, exp: now + CONFIG.codeTtlMin * 60000, p: reset ? 'reset' : 'login' };
    cache.put('code:' + email, JSON.stringify(entry), CONFIG.codeTtlMin * 60);
    cache.put('sent:' + email, String(sent + 1), 3600);

    sendCodeMail_(email, code, lang, reset ? 'reset' : '');
    // Same reply whether or not the email has an account (no account discovery)
    return { ok: true, resendSec: CONFIG.codeResendSec };
  });
}

// Check an emailed code (used once). Throws on a wrong / expired code.
function takeCode_(email, code, purpose) {
  code = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) fail_('code_invalid');
  var cache = CacheService.getScriptCache();
  var key = 'code:' + email;
  var entry = parse_(cache.get(key));
  var now = Date.now();
  if (!entry || now > entry.exp) fail_('code_expired');
  if ((entry.p || 'login') !== purpose) fail_('code_invalid');   // a "forgot password" code can't sign in directly
  if (entry.a >= CONFIG.codeMaxAttempts) fail_('too_many_attempts');
  if (hash_(code + '|' + email) !== entry.h) {
    entry.a += 1;
    var left = Math.max(1, Math.floor((entry.exp - now) / 1000));
    cache.put(key, JSON.stringify(entry), left);
    fail_(entry.a >= CONFIG.codeMaxAttempts ? 'too_many_attempts' : 'code_invalid');
  }
  cache.remove(key);
}

function verifyCode_(req) {
  var email = email_(req.email);

  return withLock_(function () {
    takeCode_(email, req.code, 'login');

    var users = table_(SHEETS.users, USER_COLS);
    var user = userByLogin_(users, email);   // the account's email, or its verified backup email
    var isNew = !user;
    var stamp = new Date();
    if (isNew) {
      var sub = newSub_(users);
      appendRow_(users, { email: email, lang: req.lang === 'en' ? 'en' : 'th', createdAt: stamp, lastLoginAt: stamp, sub: keepText_(sub) });
      user = { email: email, lang: req.lang === 'en' ? 'en' : 'th', sub: sub };
    } else {
      updateRow_(users, user, { lastLoginAt: stamp });
    }
    var token = createSession_(email_(user.email, true));
    markFresh_(token);
    return { ok: true, token: token, isNew: isNew, fresh: true, profile: profile_(user) };
  });
}

/* ======================================================================
   Shared accounts "transcom-account v1" (owner 2026-12-18)
   Another TransCOM system (the Learning Platform) sends a signed-in person here with ?sso=<client>&state=…&return=…;
   after the person confirms, ssoCode gives a one-time code (only its hash is kept, 120 s, single use) and the site
   redirects to the return URL. That system's server then calls ssoRedeem with its secret and gets the person's
   sub / email / name — never role, phone, address or anything else. Contract + vectors: docs/contracts/.
   ====================================================================== */

var SUB_RE = /^[1-9][0-9]{6,}$/;
var SSO_STATE_RE = /^[A-Za-z0-9_-]{16,64}$/;

function subStr_(v) {
  var s = typeof v === 'number' ? String(Math.round(v)) : String(v == null ? '' : v).replace(/^'/, '').trim();
  return SUB_RE.test(s) ? s : '';
}
// Random 7-digit ID, unique in Users (call under the lock)
function newSub_(users) {
  var taken = {};
  users.rows.forEach(function (r) { var s = subStr_(r.sub); if (s) taken[s] = 1; });
  for (var i = 0; i < 50; i++) {
    var hex = Utilities.getUuid().replace(/-/g, '');
    var s = String(1000000 + parseInt(hex.slice(0, 12), 16) % 9000000);
    if (!taken[s]) { taken[s] = 1; return s; }
  }
  fail_('busy');
}
function ensureSub_(users, email, user) {
  var row = find_(users, 'email', email);
  if (!row) return '';
  var s = subStr_(row.sub);
  if (!s) { s = newSub_(users); updateRow_(users, row, { sub: keepText_(s) }); }
  if (user) user.sub = s;
  return s;
}
function fillSubs_() {
  var users = table_(SHEETS.users, USER_COLS);
  if (!('sub' in users.idx)) return;
  users.rows.forEach(function (r) { if (r.email && !subStr_(r.sub)) updateRow_(users, r, { sub: keepText_(newSub_(users)) }); });
}

// Check a start request (also used by the page before asking the person)
function ssoClient_(client, state, ret) {
  var c = Object.prototype.hasOwnProperty.call(CONFIG.ssoClients, String(client)) ? CONFIG.ssoClients[client] : null;
  if (!c) fail_('sso_bad_client');
  if (c.returnUrls.indexOf(String(ret || '')) === -1) fail_('sso_bad_return');
  if (!SSO_STATE_RE.test(String(state || ''))) fail_('sso_bad_state');
  return c;
}

function ssoCode_(req) {
  var email = auth_(req.token);
  var client = String(req.client || ''), state = String(req.state || ''), ret = String(req['return'] || '');
  var c = ssoClient_(client, state, ret);
  return withLock_(function () {
    var users = table_(SHEETS.users, USER_COLS);
    if (!find_(users, 'email', email)) fail_('session_expired');
    ensureSub_(users, email);
    var code = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 32).toLowerCase();
    CacheService.getScriptCache().put('sso:' + hash_(code), JSON.stringify({ email: email, client: client }), CONFIG.ssoCodeSec);
    var i = ret.indexOf('#');
    var base = i > -1 ? ret.slice(0, i) : ret, frag = i > -1 ? ret.slice(i) : '';
    var redirect = base + (base.indexOf('?') > -1 ? '&' : '?') + 'code=' + code + '&state=' + encodeURIComponent(state) + frag;
    return { ok: true, redirect: redirect, clientName: c.name };
  });
}

// Server-to-server. Every answer carries v: 1; one generic sso_code_invalid for every bad-code case.
function ssoRedeem_(req) {
  try { return ssoRedeemInner_(req); }
  catch (err) { if (err && err.code) return { ok: false, v: 1, error: err.code }; throw err; }
}
function ssoRedeemInner_(req) {
  var cache = CacheService.getScriptCache();
  var all = parseInt(cache.get('ssoAll') || '0', 10);
  if (all >= 300) fail_('busy');
  cache.put('ssoAll', String(all + 1), 3600);
  if (Number(req.v) !== 1) fail_('sso_bad_version');
  var client = String(req.client || '');
  if (!Object.prototype.hasOwnProperty.call(CONFIG.ssoClients, client)) fail_('sso_bad_client');
  var badKey = 'ssobad:' + client, bad = parseInt(cache.get(badKey) || '0', 10);
  if (bad >= 20) fail_('busy');
  var secret = PropertiesService.getScriptProperties().getProperty('SSO_SECRET_' + client.toUpperCase()) || '';
  var given = String(req.secret || '');
  if (secret.length < 32 || !sameText_(given, secret)) { cache.put(badKey, String(bad + 1), 3600); fail_('sso_bad_client'); }
  var code = String(req.code || '');
  if (!/^[0-9a-f]{32}$/.test(code)) fail_('sso_code_invalid');
  return withLock_(function () {
    var key = 'sso:' + hash_(code);
    var entry = parse_(cache.get(key));
    if (entry) cache.remove(key);        // single use, whatever happens next
    if (!entry || entry.client !== client) fail_('sso_code_invalid');
    var users = table_(SHEETS.users, USER_COLS);
    var u = find_(users, 'email', entry.email);
    if (!u) fail_('sso_code_invalid');
    var sub = ensureSub_(users, entry.email);
    return { ok: true, v: 1, user: { sub: sub, email: email_(u.email, true), name: String(u.name || ''), emailVerified: true },
             issuedAt: new Date().toISOString() };
  });
}
// Compare without stopping at the first different character
function sameText_(a, b) {
  if (a.length !== b.length) return false;
  var d = 0;
  for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/* ======================================================================
   Account
   ====================================================================== */

function getAccount_(req) {
  var email = auth_(req.token);
  var users = table_(SHEETS.users, USER_COLS);
  var user = find_(users, 'email', email);
  if (!user) fail_('session_expired');
  if (!subStr_(user.sub)) withLock_(function () { ensureSub_(table_(SHEETS.users, USER_COLS), email, user); });
  return { ok: true, profile: profile_(user), jobs: jobsFor_(email), fresh: isFresh_(req.token) };
}


function updateProfile_(req) {
  var email = auth_(req.token);
  var p = req.profile || {};
  var changes = {
    name: text_(p.name, 120),
    line: text_(p.line, 60),
    phone: keepText_(text_(p.phone, 20)),
    nameSpelling: text_(p.nameSpelling, 200).toUpperCase(),
    langPair: text_(p.langPair, 20),
    lang: p.lang === 'en' ? 'en' : 'th'
  };
  if (!LINE_RE.test(changes.line)) fail_('invalid_line');
  if (changes.phone) {
    var digits = changes.phone.replace(/\D/g, '');
    if (!/^[+\d][\d\s\-()]*$/.test(plainText_(changes.phone)) || digits.length < 9 || digits.length > 15) fail_('invalid_phone');
  }
  return withLock_(function () {
    var users = table_(SHEETS.users, USER_COLS);
    var user = find_(users, 'email', email);
    if (!user) fail_('session_expired');
    updateRow_(users, user, changes);
    for (var k in changes) user[k] = changes[k];
    return { ok: true, profile: profile_(user) };
  });
}

function logout_(req) {
  var hash = hash_(String(req.token || ''));
  withLock_(function () {
    dropSessions_(function (r) { return r.tokenHash === hash; });
  });
  return { ok: true };
}

// PDPA: the person can delete their account. Jobs stay in "Jobs" for the
// retention period in the privacy policy (needed to finish and invoice work).
function deleteAccount_(req) {
  var email = auth_(req.token);
  if (roleOf_(email) !== 'customer') fail_('forbidden');   // staff/admin: ask an admin
  withLock_(function () {
    var users = table_(SHEETS.users, USER_COLS);
    deleteRows_(users, function (r) { return email_(r.email, true) === email; });
    dropAvatar_(email);
    dropSessions_(function (r) { return r.email === email; });
    forgetRole_(email);
  });
  return { ok: true };
}

/* ======================================================================
   Optional password and backup email (owner's request 2026-11-06)
   - Everyone signs up with an emailed code. Afterwards they may set a
     password; without one they keep signing in with emailed codes.
   - A verified backup email can receive sign-in codes too, so losing the
     main inbox does not lock the person out. No SMS (it costs per message).
   - If both are lost, an admin changes the account's email (adminChangeEmail).
   ====================================================================== */

// The account for an email: its main email, or a verified backup email
function userByLogin_(users, email) {
  var u = find_(users, 'email', email);
  if (u) return u;
  for (var i = 0; i < users.rows.length; i++) {
    if (users.rows[i].email && email_(users.rows[i].backupEmail, true) === email) return users.rows[i];
  }
  return null;
}

function hex_(bytes) {
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

// Salted, peppered, iterated HMAC-SHA256 ("v1$rounds$salt$hash"). The pepper lives in
// Script Properties, so the Users sheet alone is not enough to test guesses.
function pwHash_(password, salt, rounds) {
  rounds = rounds || CONFIG.passwordIters;
  salt = salt || Utilities.getUuid().replace(/-/g, '');
  var key = Utilities.newBlob(salt + '|' + pepper_()).getBytes();
  var h = Utilities.computeHmacSha256Signature(Utilities.newBlob(String(password)).getBytes(), key);
  for (var i = 1; i < rounds; i++) h = Utilities.computeHmacSha256Signature(h, key);
  return 'v1$' + rounds + '$' + salt + '$' + hex_(h);
}

function pwCheck_(password, stored) {
  var parts = String(stored || '').split('$');
  if (parts.length !== 4 || parts[0] !== 'v1') return false;
  var rounds = parseInt(parts[1], 10);
  if (!(rounds > 0 && rounds <= 100000)) return false;
  var a = pwHash_(password, parts[2], rounds), b = String(stored);
  var diff = a.length ^ b.length;
  for (var i = 0; i < a.length && i < b.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function checkNewPassword_(pw, email) {
  pw = String(pw || '');
  if (pw.length < CONFIG.passwordMin || pw.length > 100) fail_('password_weak');
  if (!/\d/.test(pw) || !/[^\d\s]/.test(pw)) fail_('password_weak');     // letters (any language) and numbers
  if (pw.toLowerCase() === String(email).toLowerCase()) fail_('password_weak');
  return pw;
}

// Signed in with an emailed code in the last few minutes (may set a new password without the old one)
function markFresh_(token) {
  CacheService.getScriptCache().put('fresh:' + hash_(token), '1', CONFIG.freshMin * 60);
}
function isFresh_(token) {
  return !!CacheService.getScriptCache().get('fresh:' + hash_(String(token || '')));
}

function pwFailGuard_(email) {
  var cache = CacheService.getScriptCache();
  var fails = parseInt(cache.get('pwfail:' + email) || '0', 10);
  var all = parseInt(cache.get('pwfail:all') || '0', 10);
  if (fails >= CONFIG.passwordMaxFails) fail_('password_locked');
  if (all >= CONFIG.passwordFailsPerHour) fail_('rate_limited');
  return function failed() {
    cache.put('pwfail:' + email, String(fails + 1), 900);
    cache.put('pwfail:all', String(all + 1), 3600);
  };
}

// Sign in with email (main or backup) + password. One generic error for every miss.
function login_(req) {
  var email = email_(req.email);
  var pw = String(req.password || '');
  var failed = pwFailGuard_(email);
  var users = table_(SHEETS.users, USER_COLS);
  var user = userByLogin_(users, email);
  var good = !!(user && user.passwordHash && pw.length <= 100 && pwCheck_(pw, user.passwordHash));
  if (!user || !user.passwordHash) pwHash_(pw || 'x');      // same work either way (no account discovery)
  if (!good) { failed(); fail_('login_invalid'); }
  CacheService.getScriptCache().remove('pwfail:' + email);
  return withLock_(function () {
    var t2 = table_(SHEETS.users, USER_COLS);
    var u = find_(t2, 'email', email_(user.email, true));
    if (!u) fail_('login_invalid');
    updateRow_(t2, u, { lastLoginAt: new Date() });
    return { ok: true, token: createSession_(email_(u.email, true)), isNew: false, fresh: false, profile: profile_(u) };
  });
}

// Forgot password, step 2: the emailed code gives a one-time permission (15 min) to set a new
// password. No session yet, so the person can't get in without choosing a new password first.
function verifyResetCode_(req) {
  var email = email_(req.email);
  return withLock_(function () {
    takeCode_(email, req.code, 'reset');
    var resetToken = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    CacheService.getScriptCache().put('reset:' + hash_(resetToken), email, CONFIG.freshMin * 60);
    return { ok: true, resetToken: resetToken };
  });
}

// Forgot password, step 3: new password → signed in. Every other sign-in of the account ends.
function resetPassword_(req) {
  var resetToken = String(req.resetToken || '');
  var cache = CacheService.getScriptCache();
  var key = 'reset:' + hash_(resetToken);
  var email = /^[0-9a-f]{64}$/.test(resetToken) ? cache.get(key) : null;
  if (!email) fail_('reset_expired');
  var pw = checkNewPassword_(req.password, email);
  return withLock_(function () {
    var users = table_(SHEETS.users, USER_COLS);
    var user = userByLogin_(users, email);     // the code may have gone to the backup email
    var stamp = new Date();
    var isNew = !user, had = !!(user && user.passwordHash);
    if (isNew) {
      appendRow_(users, { email: email, lang: req.lang === 'en' ? 'en' : 'th', createdAt: stamp, lastLoginAt: stamp, passwordHash: pwHash_(pw), passwordSetAt: stamp });
    } else {
      checkNewPassword_(pw, user.email);
      updateRow_(users, user, { passwordHash: pwHash_(pw), passwordSetAt: stamp, lastLoginAt: stamp });
    }
    var main = isNew ? email : email_(user.email, true);
    cache.remove(key);
    cache.remove('pwfail:' + main);
    cache.remove('pwfail:' + email);
    dropSessions_(function (r) { return r.email === main; });
    var u = find_(table_(SHEETS.users, USER_COLS), 'email', main);
    securityMail_(u, had ? 'pwChanged' : 'pwSet');
    return { ok: true, token: createSession_(main), isNew: isNew, fresh: false, profile: profile_(u) };
  });
}

// Set or change the password. With a password already set, the current one is needed
// unless the person signed in with an emailed code in the last few minutes (forgot password).
function setPassword_(req) {
  var email = auth_(req.token);
  var pw = checkNewPassword_(req.password, email);
  var fresh = isFresh_(req.token);
  var failed = pwFailGuard_(email);
  return withLock_(function () {
    var users = table_(SHEETS.users, USER_COLS);
    var user = find_(users, 'email', email);
    if (!user) fail_('session_expired');
    var had = !!user.passwordHash;
    if (had && !fresh && !pwCheck_(String(req.current || ''), user.passwordHash)) { failed(); fail_('password_current'); }
    updateRow_(users, user, { passwordHash: pwHash_(pw), passwordSetAt: new Date() });
    user = find_(table_(SHEETS.users, USER_COLS), 'email', email);
    endOtherSessions_(email, req.token);
    securityMail_(user, had ? 'pwChanged' : 'pwSet');
    return { ok: true, profile: profile_(user) };
  });
}

// Back to emailed codes only
function removePassword_(req) {
  var email = auth_(req.token);
  var fresh = isFresh_(req.token);
  var failed = pwFailGuard_(email);
  return withLock_(function () {
    var users = table_(SHEETS.users, USER_COLS);
    var user = find_(users, 'email', email);
    if (!user) fail_('session_expired');
    if (!user.passwordHash) return { ok: true, profile: profile_(user) };
    if (!fresh && !pwCheck_(String(req.current || ''), user.passwordHash)) { failed(); fail_('password_current'); }
    updateRow_(users, user, { passwordHash: '', passwordSetAt: '' });
    user = find_(table_(SHEETS.users, USER_COLS), 'email', email);
    securityMail_(user, 'pwRemoved');
    return { ok: true, profile: profile_(user) };
  });
}

function endOtherSessions_(email, keepToken) {
  var keep = hash_(String(keepToken || ''));
  dropSessions_(function (r) { return r.email === email && r.tokenHash !== keep; });
}

// An email that is not free to be someone's backup / new address
function emailTaken_(users, email, exceptUser) {
  return users.rows.some(function (r) {
    if (!r.email || r === exceptUser) return false;
    return email_(r.email, true) === email || email_(r.backupEmail, true) === email;
  });
}

// Step 1: send a code to the new backup email
function requestBackupCode_(req) {
  var email = auth_(req.token);
  var backup = email_(req.backupEmail);
  if (backup === email) fail_('backup_same');
  var lang = req.lang === 'en' ? 'en' : 'th';
  var cache = CacheService.getScriptCache();
  var now = Date.now();
  return withLock_(function () {
    var users = table_(SHEETS.users, USER_COLS);
    var me = find_(users, 'email', email);
    if (!me) fail_('session_expired');
    if (emailTaken_(users, backup, me)) fail_('email_in_use');
    var prev = parse_(cache.get('bcode:' + email));
    if (prev && now - prev.sentAt < CONFIG.codeResendSec * 1000) fail_('too_soon');
    var sent = parseInt(cache.get('sent:' + backup) || '0', 10);
    if (sent >= CONFIG.codeMaxPerHour) fail_('rate_limited');
    var code = randomCode_();
    cache.put('bcode:' + email, JSON.stringify({ h: hash_(code + '|' + backup), b: backup, a: 0, sentAt: now, exp: now + CONFIG.codeTtlMin * 60000 }), CONFIG.codeTtlMin * 60);
    cache.put('sent:' + backup, String(sent + 1), 3600);
    sendCodeMail_(backup, code, lang, 'backup');
    return { ok: true, resendSec: CONFIG.codeResendSec };
  });
}

// Step 2: the code proves the person can read the backup inbox
function verifyBackupCode_(req) {
  var email = auth_(req.token);
  var code = String(req.code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(code)) fail_('code_invalid');
  var cache = CacheService.getScriptCache();
  var key = 'bcode:' + email;
  return withLock_(function () {
    var entry = parse_(cache.get(key));
    var now = Date.now();
    if (!entry || now > entry.exp) fail_('code_expired');
    if (entry.a >= CONFIG.codeMaxAttempts) fail_('too_many_attempts');
    if (hash_(code + '|' + entry.b) !== entry.h) {
      entry.a += 1;
      cache.put(key, JSON.stringify(entry), Math.max(1, Math.floor((entry.exp - now) / 1000)));
      fail_(entry.a >= CONFIG.codeMaxAttempts ? 'too_many_attempts' : 'code_invalid');
    }
    cache.remove(key);
    var users = table_(SHEETS.users, USER_COLS);
    var user = find_(users, 'email', email);
    if (!user) fail_('session_expired');
    if (emailTaken_(users, entry.b, user)) fail_('email_in_use');
    updateRow_(users, user, { backupEmail: entry.b });
    user = find_(table_(SHEETS.users, USER_COLS), 'email', email);
    securityMail_(user, 'backupSet');
    return { ok: true, profile: profile_(user) };
  });
}

function removeBackupEmail_(req) {
  var email = auth_(req.token);
  return withLock_(function () {
    var users = table_(SHEETS.users, USER_COLS);
    var user = find_(users, 'email', email);
    if (!user) fail_('session_expired');
    if (user.backupEmail) {
      updateRow_(users, user, { backupEmail: '' });
      user = find_(table_(SHEETS.users, USER_COLS), 'email', email);
      securityMail_(user, 'backupRemoved');
    }
    return { ok: true, profile: profile_(user) };
  });
}

// Admin: move an account to a new email (the person lost the old inbox).
// Check who they are first (LINE / phone). Jobs and code uses move with the account;
// the person is signed out everywhere and both addresses get a notice.
function adminChangeEmail_(req) {
  var me = need_(req, ['admin']);
  var from = email_(req.email), to = email_(req.newEmail);
  if (from === to) fail_('invalid_email');
  if (bootstrapAdmins_().indexOf(from) > -1) fail_('fixed_admin');
  var moved = [], after = null;
  withLock_(function () {
    var users = table_(SHEETS.users, USER_COLS);
    var u = find_(users, 'email', from);
    if (!u) fail_('not_found');
    if (emailTaken_(users, to, u)) fail_('email_in_use');
    var changes = { email: to };
    if (email_(u.backupEmail, true) === to) changes.backupEmail = '';
    updateRow_(users, u, changes);
    if (ss_().getSheetByName(SHEETS.jobs)) {
      var jobs = table_(SHEETS.jobs, JOB_COLS);
      jobs.rows.forEach(function (r) {
        if (r.jobNo && email_(r.email, true) === from) { updateRow_(jobs, r, { email: to }); moved.push(r); }
      });
    }
    if (ss_().getSheetByName(SHEETS.couponUses)) {
      var uses = table_(SHEETS.couponUses, COUPON_USE_COLS);
      uses.rows.forEach(function (r) { if (email_(r.email, true) === from) updateRow_(uses, r, { email: to }); });
    }
    [[SHEETS.payments, PAY_COLS], [SHEETS.redemptions, REDEEM_COLS], [SHEETS.avatars, AVATAR_COLS]].forEach(function (d) {
      if (!ss_().getSheetByName(d[0])) return;
      var t = table_(d[0], d[1]);
      t.rows.forEach(function (r) { if (email_(r.email, true) === from) updateRow_(t, r, { email: to }); });
    });
    dropSessions_(function (r) { return r.email === from; });
    forgetRole_(from); forgetRole_(to);
    after = find_(table_(SHEETS.users, USER_COLS), 'email', to);
  });
  // note_ takes the lock itself, so it runs after ours is released
  moved.forEach(function (r) { note_(r, me.email, 'อีเมลลูกค้าเปลี่ยนจาก ' + from + ' เป็น ' + to); });
  securityMail_(after, 'emailChanged', to);
  securityMail_(after, 'emailChanged', from);
  return adminUsers_(req);
}

// Short security notices (sent to the account's email unless `to` is given)
function securityMail_(user, kind, to) {
  if (!user) return;
  var th = user.lang !== 'en';
  var email = String(user.email || '');
  var T = {
    pwSet:        ['ตั้งรหัสผ่านแล้ว', 'Password set', 'บัญชีของท่านตั้งรหัสผ่านแล้ว ต่อไปเข้าสู่ระบบด้วยรหัสผ่าน หรือรหัสทางอีเมลก็ได้', 'A password was set on your account. You can now sign in with it, or with an emailed code.'],
    pwChanged:    ['เปลี่ยนรหัสผ่านแล้ว', 'Password changed', 'รหัสผ่านของบัญชีถูกเปลี่ยน และอุปกรณ์อื่นที่เข้าสู่ระบบอยู่ถูกออกจากระบบแล้ว', 'Your password was changed and other devices were signed out.'],
    pwRemoved:    ['ลบรหัสผ่านแล้ว', 'Password removed', 'บัญชีของท่านไม่มีรหัสผ่านแล้ว เข้าสู่ระบบด้วยรหัสทางอีเมลตามเดิม', 'Your account no longer has a password. Sign in with an emailed code.'],
    backupSet:    ['เพิ่มอีเมลสำรองแล้ว', 'Backup email added', 'เพิ่มอีเมลสำรองแล้ว: ' + String(user.backupEmail || '') + ' — ใช้รับรหัสเข้าสู่ระบบได้หากเข้าอีเมลหลักไม่ได้', 'Backup email added: ' + String(user.backupEmail || '') + ' — it can receive sign-in codes if you cannot reach your main inbox.'],
    backupRemoved:['ลบอีเมลสำรองแล้ว', 'Backup email removed', 'อีเมลสำรองถูกลบออกจากบัญชีแล้ว', 'The backup email was removed from your account.'],
    emailChanged: ['อีเมลบัญชีถูกเปลี่ยน', 'Account email changed', 'ผู้ดูแลระบบเปลี่ยนอีเมลของบัญชีเป็น ' + email + ' ตามคำขอ ประวัติงานย้ายไปด้วยแล้ว', 'At your request, our team changed the account email to ' + email + '. Your job history moved with it.']
  }[kind];
  if (!T) return;
  var title = th ? T[0] : T[1], line = th ? T[2] : T[3];
  var small = th ? 'หากท่านไม่ได้ทำรายการนี้ โปรดติดต่อเราทันทีทาง LINE ' + CONFIG.lineId + ' หรือโทร ' + CONFIG.contactPhone
                 : 'If this was not you, contact us now on LINE ' + CONFIG.lineId + ' or call ' + CONFIG.contactPhone + '.';
  try {
    MailApp.sendEmail({
      to: to || email,
      subject: CONFIG.serviceName + ': ' + title,
      body: line + '\n\n' + small + '\n\n— ' + CONFIG.serviceName,
      htmlBody: mailLayout_({ th: th, preheader: line, title: title, intro: [esc_(line)], small: esc_(small) }),
      name: CONFIG.serviceName
    });
  } catch (e) { console.log('securityMail_: ' + e); }
}

function profile_(u) {
  var email = String(u.email || '');
  return {
    email: email,
    sub: subStr_(u.sub),
    role: roleOf_(email, u),
    customerType: typeCode_(u.customerType),
    name: String(u.name || ''),
    line: String(u.line || ''),
    phone: phone_(u.phone),
    nameSpelling: String(u.nameSpelling || ''),
    langPair: String(u.langPair || ''),
    lang: u.lang === 'en' ? 'en' : 'th',
    hasPassword: !!String(u.passwordHash || ''),
    backupEmail: String(u.backupEmail || ''),
    avatar: avatarOf_(email)          // only ever returned to the person themself (and organisations' logos to the team)
  };
}

/* ---------- profile picture (owner 2026-12-02) ---------- */
function avatarOf_(email) {
  var sh = ss_().getSheetByName(SHEETS.avatars);
  if (!email || !sh || sh.getLastRow() < 2) return '';
  var emails = sh.getRange(2, 1, sh.getLastRow() - 1, 1).getValues();
  for (var i = 0; i < emails.length; i++) {
    if (email_(emails[i][0], true) === email) return String(sh.getRange(i + 2, 2, 1, 1).getValues()[0][0] || '');
  }
  return '';
}
function isOrg_(u) { return !!u && ORG_TYPES.indexOf(typeCode_(u.customerType)) > -1 && roleOf_(email_(u.email, true), u) === 'customer'; }
// The team sees a customer's picture only when the customer is an organisation (it is their logo)
function orgLogo_(email) {
  var u = find_(table_(SHEETS.users, USER_COLS), 'email', email);
  return isOrg_(u) ? avatarOf_(email) : '';
}
function cleanAvatar_(v) {
  var s = String(v == null ? '' : v);
  if (!s) return '';
  var m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+\/]+={0,2})$/.exec(s);
  if (!m || s.length > AVATAR_MAX) fail_('bad_file');
  var b;
  try { b = Utilities.base64Decode(m[2]); } catch (e) { fail_('bad_file'); }
  var x = function (i) { return (b[i] + 256) % 256; };
  var ok = m[1] === 'jpeg' ? (x(0) === 0xFF && x(1) === 0xD8 && x(2) === 0xFF)
         : m[1] === 'png' ? (x(0) === 0x89 && x(1) === 0x50 && x(2) === 0x4E && x(3) === 0x47)
         : (x(0) === 0x52 && x(1) === 0x49 && x(2) === 0x46 && x(3) === 0x46 && x(8) === 0x57 && x(9) === 0x45 && x(10) === 0x42 && x(11) === 0x50);
  if (!ok) fail_('bad_file');
  return s;
}
// Set (avatar = data: URL, already cropped and shrunk by the site) or remove (avatar = '')
function setAvatar_(req) {
  var email = auth_(req.token);
  var data = cleanAvatar_(req.avatar);
  withLock_(function () {
    var t = table_(SHEETS.avatars, AVATAR_COLS);
    if (!data) { deleteRows_(t, function (r) { return email_(r.email, true) === email; }); return; }
    var row = find_(t, 'email', email);
    if (row) updateRow_(t, row, { avatar: data, updatedAt: new Date() });
    else appendRow_(t, { email: email, avatar: data, updatedAt: new Date() });
    if (!t.sheet.isSheetHidden()) t.sheet.hideSheet();
  });
  var user = find_(table_(SHEETS.users, USER_COLS), 'email', email);
  if (!user) fail_('session_expired');
  return { ok: true, profile: profile_(user) };
}
function dropAvatar_(email) {
  if (!ss_().getSheetByName(SHEETS.avatars)) return;
  var t = table_(SHEETS.avatars, AVATAR_COLS);
  deleteRows_(t, function (r) { return email_(r.email, true) === email; });
}

function jobsFor_(email) {
  if (!ss_().getSheetByName(SHEETS.jobs)) return [];
  var jobs = table_(SHEETS.jobs, JOB_COLS);
  return jobs.rows
    .filter(function (r) { return r.jobNo && r.status && email_(r.email, true) === email; })
    .map(function (r) {
      return {
        jobNo: String(r.jobNo),
        submittedAt: iso_(r.submittedAt),
        status: statusCode_(r.status),
        langPair: String(r.langPair || ''),
        category: String(r.category || ''),
        pages: r.pages === '' || r.pages == null ? null : Number(r.pages),
        neededBy: iso_(r.neededBy),
        deliveredAt: iso_(r.deliveredAt),
        cancelRequested: !!String(r.cancelRequest || '').trim(),
        purged: !!r.purgedAt
      };
    })
    .sort(function (a, b) { return (b.submittedAt || '').localeCompare(a.submittedAt || ''); })
    .slice(0, CONFIG.maxJobs);
}

function statusCode_(label) {
  var v = String(label || '').trim();
  for (var i = 0; i < STATUSES.length; i++) {
    if (STATUSES[i].th === v || STATUSES[i].code === v) return STATUSES[i].code;
  }
  return v ? 'other' : 'received';
}

/* ======================================================================
   Phase 5 — roles and dashboards
   customer: own jobs, delivered files, cancel request
   staff:    jobs assigned to them (no customer contact details), files, upload translation
   admin:    everything, assign staff, statuses, users, discount settings
   Every action checks the role on the server.
   ====================================================================== */

var bootstrapAdminsMemo_ = null;   // reused within a request (the users list asks for every row)
function bootstrapAdmins_() {
  var raw = String(PropertiesService.getScriptProperties().getProperty('ADMIN_EMAILS') || '');
  if (bootstrapAdminsMemo_ && bootstrapAdminsMemo_.raw === raw) return bootstrapAdminsMemo_.list;
  var list = raw.split(/[,\s]+/);
  list.push(providerEmail_());
  try { list.push(Session.getEffectiveUser().getEmail()); } catch (e) { /* not available */ }
  list = list.map(function (e) { return String(e || '').trim().toLowerCase(); }).filter(Boolean);
  bootstrapAdminsMemo_ = { raw: raw, list: list };
  return list;
}

function roleCode_(label) {
  var v = String(label || '').trim();
  for (var i = 0; i < ROLES.length; i++) if (ROLES[i].th === v || ROLES[i].code === v) return ROLES[i].code;
  return 'customer';
}
function roleLabel_(code) {
  for (var i = 0; i < ROLES.length; i++) if (ROLES[i].code === code) return ROLES[i].th;
  return '';
}
function typeCode_(label) {
  var v = String(label || '').trim();
  for (var i = 0; i < CUSTOMER_TYPES.length; i++) if (CUSTOMER_TYPES[i].th === v || CUSTOMER_TYPES[i].code === v) return CUSTOMER_TYPES[i].code;
  return 'general';
}
function typeLabel_(code) {
  for (var i = 0; i < CUSTOMER_TYPES.length; i++) if (CUSTOMER_TYPES[i].code === code) return CUSTOMER_TYPES[i].th;
  return CUSTOMER_TYPES[0].th;
}

function roleOf_(email, user) {
  email = String(email || '').toLowerCase();
  if (bootstrapAdmins_().indexOf(email) > -1) return 'admin';
  if (user !== undefined) return user ? roleCode_(user.role) : 'customer';
  // Speed: remembered for 5 minutes; adminSetUser / adminChangeEmail / deleteAccount forget it
  var cache = CacheService.getScriptCache();
  var hit = cache.get('role:' + email);
  if (hit) return hit;
  user = find_(table_(SHEETS.users, USER_COLS), 'email', email);
  var role = user ? roleCode_(user.role) : 'customer';
  cache.put('role:' + email, role, 300);
  return role;
}
function forgetRole_(email) { CacheService.getScriptCache().remove('role:' + String(email || '').toLowerCase()); }

// Signed-in person with one of the given roles → { email, role }
function need_(req, roles) {
  var email = auth_(req.token);
  var role = roleOf_(email);
  if (roles.indexOf(role) === -1) fail_('forbidden');
  return { email: email, role: role };
}

function jobRow_(jobs, jobNo) {
  jobNo = String(jobNo || '').trim().toUpperCase();
  if (!JOBNO_RE.test(jobNo)) fail_('not_found');
  for (var i = 0; i < jobs.rows.length; i++) {
    if (String(jobs.rows[i].jobNo).trim().toUpperCase() === jobNo && String(jobs.rows[i].status || '').trim()) return jobs.rows[i];
  }
  fail_('not_found');
}

function folderOf_(row) {
  var m = /folders\/([\w-]+)/.exec(String(row.folder || ''));
  if (!m || row.purgedAt) return null;
  try { return DriveApp.getFolderById(m[1]); } catch (e) { return null; }
}
function subFolder_(folder, test, create) {
  var it = folder.getFolders();
  while (it.hasNext()) { var f = it.next(); if (test(f.getName())) return f; }
  return create ? folder.createFolder(create) : null;
}
function fileInfo_(f, kind) {
  return { id: f.getId(), name: f.getName(), size: f.getSize(), kind: kind };
}
function filesIn_(folder, kind) {
  var out = [];
  if (!folder) return out;
  var it = folder.getFiles();
  while (it.hasNext()) out.push(fileInfo_(it.next(), kind));
  return out.sort(function (a, b) { return a.name.localeCompare(b.name); });
}
// Files of a job: source documents, ID copies, translations
function jobFiles_(row, kinds) {
  var folder = folderOf_(row);
  if (!folder) return [];
  var out = [];
  if (kinds.indexOf('doc') > -1) out = out.concat(filesIn_(folder, 'doc'));
  if (kinds.indexOf('id') > -1) out = out.concat(filesIn_(subFolder_(folder, function (n) { return n.indexOf('บัตร') === 0; }), 'id'));
  if (kinds.indexOf('translation') > -1) out = out.concat(filesIn_(subFolder_(folder, function (n) { return n === TRANSLATED_FOLDER; }), 'translation'));
  return out;
}

function jobSummary_(r, tz) {
  return {
    jobNo: String(r.jobNo),
    status: statusCode_(r.status),
    category: String(r.category || ''),
    langPair: String(r.langPair || ''),
    pages: r.pages === '' || r.pages == null ? null : Number(r.pages),
    certified: r.certified === true || String(r.certified).toUpperCase() === 'TRUE',
    shipping: r.shipping === true || String(r.shipping).toUpperCase() === 'TRUE',
    requiresId: String(r.requiresId).toUpperCase() === 'TRUE',
    submittedAt: day_(r.submittedAt, tz),
    neededBy: day_(r.neededBy, tz),
    deliveredAt: day_(r.deliveredAt, tz),
    confirmedAt: day_(r.confirmedAt, tz),
    readyAt: day_(r.readyAt, tz),
    cancelRequested: !!String(r.cancelRequest || '').trim(),
    purged: !!r.purgedAt
  };
}

/* ---------- customer ---------- */

function myJob_(req) {
  var me = need_(req, ['customer', 'staff', 'admin']);
  var jobs = table_(SHEETS.jobs, JOB_COLS);
  var r = jobRow_(jobs, req.jobNo);
  if (email_(r.email, true) !== me.email) fail_('not_found');
  var job = jobSummary_(r, ss_().getSpreadsheetTimeZone());
  job.files = job.status === 'delivered' || job.status === 'review' ? jobFiles_(r, ['translation']) : [];
  job.revisionRequest = String(r.revisionRequest || '');
  job.cert = certInfo_(r);
  var q = quotesOf_(job.jobNo)[0];
  job.quote = q ? { version: q.version, total: q.total, validUntil: q.validUntil, status: q.status } : null;
  job.payToken = payToken_(job.jobNo);
  job.payments = paymentsOf_(function (p) { return String(p.jobNo).toUpperCase() === job.jobNo.toUpperCase(); });
  if (job.status === 'delivered' && !job.confirmedAt && r.deliveredAt) {
    job.revisionUntil = day_(addDays_(new Date(r.deliveredAt), CONFIG.revisionDays), ss_().getSpreadsheetTimeZone());
  }
  return { ok: true, job: job };
}

// Download one file (base64). Customer: own delivered translations. Staff: assigned jobs. Admin: any.
function jobFile_(req) {
  var me = need_(req, ['customer', 'staff', 'admin']);
  var jobs = table_(SHEETS.jobs, JOB_COLS);
  var r = jobRow_(jobs, req.jobNo);
  var kinds;
  if (me.role === 'admin') kinds = ['doc', 'id', 'translation'];
  else if (me.role === 'staff' && docsOk_(translatorOf_(me.email)) && translatorAccess_(me, r).files) kinds = ['doc', 'id', 'translation'];
  else if (email_(r.email, true) === me.email && ['review', 'delivered'].indexOf(statusCode_(r.status)) > -1) kinds = ['translation'];
  else fail_('not_found');
  var hit = jobFiles_(r, kinds).filter(function (f) { return f.id === String(req.fileId || ''); })[0];
  if (!hit) fail_('not_found');
  var file = DriveApp.getFileById(hit.id);
  return { ok: true, name: hit.name, mime: file.getMimeType(), data: Utilities.base64Encode(file.getBlob().getBytes()) };
}

function requestCancel_(req) {
  var me = need_(req, ['customer', 'staff', 'admin']);
  var reason = text_(req.reason, 500);
  var row = withLock_(function () {
    var jobs = table_(SHEETS.jobs, JOB_COLS);
    var r = jobRow_(jobs, req.jobNo);
    if (email_(r.email, true) !== me.email) fail_('not_found');
    var code = statusCode_(r.status);
    if (['received', 'quoted'].indexOf(code) === -1) fail_('cannot_cancel');   // work has started: contact us
    if (String(r.cancelRequest || '').trim()) return r;
    var tz = ss_().getSpreadsheetTimeZone();
    var note = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm') + ' — ' + (reason || '-');
    updateRow_(jobs, r, { cancelRequest: note });
    r.cancelRequest = note;
    return r;
  });
  try {
    MailApp.sendEmail({
      to: providerEmail_(), replyTo: String(row.email), name: CONFIG.serviceName,
      subject: 'คำขอยกเลิก ' + row.jobNo + ' — ' + row.name,
      htmlBody: mailLayout_({ th: true, title: 'ลูกค้าขอยกเลิกงาน ' + row.jobNo,
        intro: ['เหตุผล: ' + esc_(reason || '-'), 'อนุมัติหรือปฏิเสธได้ในหน้า <b>บัญชีของฉัน → งานทั้งหมด</b> บนเว็บไซต์'],
        button: { label: 'เปิดหน้าจัดการ', url: CONFIG.siteUrl + '/#account' } })
    });
  } catch (e) { console.error('cancel mail ' + row.jobNo + ': ' + e); }
  return { ok: true };
}

// The customer checked the files and confirms they are correct
function confirmTranslation_(req) {
  var me = need_(req, ['customer', 'staff', 'admin']);
  var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), req.jobNo);
  if (email_(r.email, true) !== me.email) fail_('not_found');
  var code = statusCode_(r.status);
  if (code !== 'review' && code !== 'delivered') fail_('not_ready');
  confirm_(r.jobNo);
  return myJob_(req);
}

// The customer asks for corrections: back to "กำลังแปล", the team gets the details
function requestRevision_(req) {
  var me = need_(req, ['customer', 'staff', 'admin']);
  var text = text_(req.text, 1500);
  if (text.length < 5) fail_('revision_text');
  var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), req.jobNo);
  if (email_(r.email, true) !== me.email) fail_('not_found');
  var code = statusCode_(r.status);
  if (code === 'delivered') {
    if (r.confirmedAt) fail_('already_confirmed');
    var since = r.deliveredAt ? (Date.now() - new Date(r.deliveredAt).getTime()) / 864e5 : 0;
    if (since > CONFIG.revisionDays) fail_('revision_closed');
  } else if (code !== 'review') fail_('not_ready');
  var tz = ss_().getSpreadsheetTimeZone();
  var stamp = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm');
  withLock_(function () {
    var t = table_(SHEETS.jobs, JOB_COLS), row = jobRow_(t, r.jobNo);
    updateRow_(t, row, { revisionRequest: stamp + ' — ' + text, readyAt: '', approvedAt: '', translatorConfirmedAt: '',
                         revisionCount: (Number(row.revisionCount) || 0) + 1 });
  });
  note_(r, me.email, 'ลูกค้าขอแก้ไข: ' + text);
  setStatus_(r.jobNo, 'inProgress', null);
  try {
    var to = [providerEmail_()];
    if (r.assignee && email_(r.assignee, true) !== providerEmail_().toLowerCase()) to.push(email_(r.assignee, true));
    MailApp.sendEmail({
      to: to.join(','), replyTo: String(r.email), name: CONFIG.serviceName,
      subject: 'ลูกค้าขอแก้ไขงาน ' + r.jobNo,
      htmlBody: mailLayout_({ th: true, status: 'inProgress', title: 'ลูกค้าขอแก้ไขงาน ' + r.jobNo,
        intro: ['รายละเอียดที่ลูกค้าแจ้ง:', '<b>' + esc_(text).replace(/\n/g, '<br>') + '</b>', 'สถานะกลับเป็น "กำลังแปล" แล้ว แก้ไฟล์แล้วอัปโหลดใหม่ จากนั้นเปลี่ยนเป็น "รอลูกค้าตรวจ" อีกครั้ง'],
        button: { label: 'เปิดหน้าจัดการ', url: CONFIG.siteUrl + '/#account' } })
    });
  } catch (e) { console.error('revision mail ' + r.jobNo + ': ' + e); }
  return myJob_(req);
}

/* ---------- staff ---------- */

function staffJobs_(req) {
  var me = needTranslator_(req);
  var tz = ss_().getSpreadsheetTimeZone();
  var jobs = table_(SHEETS.jobs, JOB_COLS).rows.filter(function (r) {
    return r.jobNo && String(r.status || '').trim() && !r.purgedAt && email_(r.assignee, true) === me.email;
  }).map(function (r) { return translatorJobView_(r, tz, me); });
  jobs.sort(function (a, b) { return (a.translatorDue || a.neededBy || '9').localeCompare(b.translatorDue || b.neededBy || '9'); });
  var out = { ok: true, jobs: jobs };
  if (me.translator) { out.open = me.translator.available ? openJobsFor_(me.translator, tz) : []; out.available = me.translator.available; }
  return out;
}

// What a translator needs — never the customer's contact details or address
function staffView_(r, tz, me) {
  var j = translatorJobView_(r, tz, me);
  var acc = me ? translatorAccess_(me, r) : { files: true, work: true };
  j.nameSpelling = String(r.nameSpelling || '');
  j.notes = String(r.notes || '');
  j.internalNotes = String(r.internalNotes || '');
  j.revisionRequest = String(r.revisionRequest || '');
  // Translators: files only once accepted + paid, and no more once delivered (Phase 7)
  j.files = acc.files ? jobFiles_(r, ['doc', 'id', 'translation']) : [];
  j.canWork = !!acc.work;
  j.filesLocked = !acc.files;
  j.translatorConfirmedAt = day_(r.translatorConfirmedAt, tz);
  j.cert = certInfo_(r, true);
  return j;
}

function staffJob_(req) {
  var me = needTranslator_(req);
  var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), req.jobNo);
  if (me.role !== 'admin' && email_(r.assignee, true) !== me.email) fail_('not_found');
  var job = staffView_(r, ss_().getSpreadsheetTimeZone(), me);
  job.customerLogo = orgLogo_(email_(r.email, true));     // organisations only; a person's picture stays private
  return { ok: true, job: job };
}

function canWork_(me, r) {
  if (me.role !== 'admin' && email_(r.assignee, true) !== me.email) fail_('not_found');
  if (r.purgedAt || ['cancelled'].indexOf(statusCode_(r.status)) > -1) fail_('job_closed');
  if (me.role !== 'admin') {
    if (!docsOk_(translatorOf_(me.email))) fail_('contract_required');
    var acc = translatorAccess_(me, r);
    if (!acc.accepted) fail_('accept_first');
    if (!acc.work) fail_(statusCode_(r.status) === 'quoted' ? 'not_paid' : 'job_closed');
  }
}

function uploadTranslation_(req) {
  var me = needTranslator_(req);
  var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), req.jobNo);
  canWork_(me, r);
  var name = safeFileName_(req.name);
  var ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1];
  if (!ext || CONFIG.allowedExt.indexOf(ext.toLowerCase()) === -1) fail_('bad_file');
  var bytes;
  try { bytes = Utilities.base64Decode(String(req.data || '')); } catch (e) { fail_('bad_file'); }
  if (!bytes.length) fail_('bad_file');
  if (bytes.length > CONFIG.maxFileMB * 1048576) fail_('too_large');
  var folder = folderOf_(r);
  if (!folder) fail_('job_closed');
  var out = subFolder_(folder, function (n) { return n === TRANSLATED_FOLDER; }, TRANSLATED_FOLDER);
  var f = out.createFile(Utilities.newBlob(bytes, mimeFor_(ext), name));
  note_(r, me.email, 'อัปโหลดไฟล์งานแปล ' + name);
  return { ok: true, file: fileInfo_(f, 'translation') };
}

function deleteTranslation_(req) {
  var me = needTranslator_(req);
  var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), req.jobNo);
  canWork_(me, r);
  if (statusCode_(r.status) === 'delivered' && me.role !== 'admin') fail_('job_closed');
  var hit = jobFiles_(r, ['translation']).filter(function (f) { return f.id === String(req.fileId || ''); })[0];
  if (!hit) fail_('not_found');
  DriveApp.getFileById(hit.id).setTrashed(true);
  note_(r, me.email, 'ลบไฟล์งานแปล ' + hit.name);
  return { ok: true };
}

// Append a line to "บันทึกภายใน" (newest first)
function note_(r, by, text) {
  withLock_(function () {
    var jobs = table_(SHEETS.jobs, JOB_COLS);
    var row = jobRow_(jobs, r.jobNo);
    var tz = ss_().getSpreadsheetTimeZone();
    var line = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd HH:mm') + ' ' + by + ': ' + text_(text, 600);
    var all = (line + '\n' + String(row.internalNotes || '')).slice(0, 20000);
    updateRow_(jobs, row, { internalNotes: all });
    r.internalNotes = all;
  });
}

// Staff: start translating (status → กำลังแปล, customer is emailed), mark ready for checking, add a note
function staffUpdate_(req) {
  var me = needTranslator_(req);
  var jobs = table_(SHEETS.jobs, JOB_COLS);
  var r = jobRow_(jobs, req.jobNo);
  canWork_(me, r);
  if (req.note) note_(r, me.email, req.note);
  if (req.step === 'start') {
    if (statusCode_(r.status) !== 'inProgress') setStatus_(r.jobNo, 'inProgress', me.email);
  } else if (req.step === 'ready') {
    if (!jobFiles_(r, ['translation']).length) fail_('no_translation');
    // Translators confirm they translated, checked and followed the shop's policies (owner 2026-11-18)
    if (me.role !== 'admin' && req.confirm !== true) fail_('confirm_required');
    withLock_(function () {
      var t = table_(SHEETS.jobs, JOB_COLS), row = jobRow_(t, r.jobNo);
      updateRow_(t, row, { readyAt: new Date(), translatorConfirmedAt: me.role !== 'admin' ? new Date() : '' });
    });
    note_(r, me.email, 'แปลเสร็จ รอตรวจ');
    try {
      MailApp.sendEmail({
        to: providerEmail_(), name: CONFIG.serviceName,
        subject: 'แปลเสร็จ รอตรวจ ' + r.jobNo,
        htmlBody: mailLayout_({ th: true, title: 'งาน ' + r.jobNo + ' แปลเสร็จแล้ว',
          intro: [esc_(me.email) + ' อัปโหลดไฟล์งานแปลแล้ว ตรวจแล้วกด "ส่งมอบ" ในหน้าจัดการ'],
          button: { label: 'เปิดหน้าจัดการ', url: CONFIG.siteUrl + '/#account' } })
      });
    } catch (e) { console.error('ready mail ' + r.jobNo + ': ' + e); }
  }
  return { ok: true, job: staffView_(jobRow_(table_(SHEETS.jobs, JOB_COLS), r.jobNo), ss_().getSpreadsheetTimeZone(), me) };
}

// Change a job's status from the website (same effects as editing the sheet)
function setStatus_(jobNo, code, by) {
  if (!statusLabel_(code)) fail_('invalid_choice');
  var jobs, row;
  withLock_(function () {
    jobs = table_(SHEETS.jobs, JOB_COLS);
    row = jobRow_(jobs, jobNo);
    updateRow_(jobs, row, { status: statusLabel_(code) });
    row.status = statusLabel_(code);
  });
  afterStatus_(jobs, row, code);
  if (by) note_(row, by, 'เปลี่ยนสถานะเป็น ' + statusLabel_(code));
}

/* ---------- admin ---------- */

function adminOverview_(req) {
  need_(req, ['admin']);
  var tz = ss_().getSpreadsheetTimeZone();
  var today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var soon = Utilities.formatDate(addDays_(new Date(), 3), tz, 'yyyy-MM-dd');
  var counts = {}, open = 0, dueSoon = 0, overdue = 0, cancelRequests = 0, ready = 0, unassigned = 0, months = {};
  STATUSES.forEach(function (s) { counts[s.code] = 0; });
  table_(SHEETS.jobs, JOB_COLS).rows.forEach(function (r) {
    if (!r.jobNo || !String(r.status || '').trim()) return;
    var code = statusCode_(r.status);
    counts[code] = (counts[code] || 0) + 1;
    var m = day_(r.submittedAt, tz).slice(0, 7);
    if (m) months[m] = (months[m] || 0) + 1;
    if (code === 'delivered' || code === 'cancelled') return;
    open++;
    var need = day_(r.neededBy, tz);
    if (need && need < today) overdue++;
    else if (need && need <= soon) dueSoon++;
    if (String(r.cancelRequest || '').trim()) cancelRequests++;
    if (r.readyAt) ready++;
    if (!String(r.assignee || '').trim()) unassigned++;
  });
  return { ok: true, counts: counts, open: open, dueSoon: dueSoon, overdue: overdue,
           cancelRequests: cancelRequests, ready: ready, unassigned: unassigned, months: months,
           visits: visitStats_(), mailQuota: mailQuota_(), money: moneyStats_(), health: healthStats_(),
           reportsNew: rowsIfSheet_(SHEETS.reports, REPORT_COLS).filter(function (r) { return r.id && codeOf_(REPORT_STATUSES, r.status, 'new') === 'new'; }).length };
}

function adminJobs_(req) {
  need_(req, ['admin']);
  var tz = ss_().getSpreadsheetTimeZone();
  var q = String(req.q || '').trim().toLowerCase();
  var list = table_(SHEETS.jobs, JOB_COLS).rows.filter(function (r) {
    if (!r.jobNo || !String(r.status || '').trim()) return false;
    if (!q) return true;
    return [r.jobNo, r.name, r.email, r.assignee].some(function (v) { return String(v || '').toLowerCase().indexOf(q) > -1; });
  }).map(function (r) {
    var j = jobSummary_(r, tz);
    j.name = String(r.name || '');
    j.email = String(r.email || '');
    j.assignee = String(r.assignee || '');
    return j;
  });
  list.sort(function (a, b) { return b.jobNo.localeCompare(a.jobNo); });
  return { ok: true, jobs: list.slice(0, 500), staff: staffList_() };
}

function staffList_() {
  var admins = bootstrapAdmins_();
  return table_(SHEETS.users, USER_COLS).rows.filter(function (u) {
    var e = email_(u.email, true);
    return e && (['staff', 'admin'].indexOf(roleCode_(u.role)) > -1 || admins.indexOf(e) > -1);
  }).map(function (u) {
    var e = email_(u.email, true);
    var o = { email: e, name: String(u.name || ''), role: roleOf_(e, u) };
    if (o.role === 'staff') {
      var tr = translatorOf_(e);
      o.translator = tr ? { pairs: tr.pairs, categories: tr.categories, available: tr.available, docsOk: docsOk_(tr), status: tr.status } : null;
    }
    return o;
  });
}

function adminJob_(req) {
  need_(req, ['admin']);
  var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), req.jobNo);
  var tz = ss_().getSpreadsheetTimeZone();
  var j = staffView_(r, tz);
  ['name', 'email', 'line', 'phone', 'address', 'assignee', 'cancelRequest', 'folder', 'lang'].forEach(function (k) { j[k] = k === 'phone' ? phone_(r[k]) : String(r[k] || ''); });
  if (isTranslatorJob_(r)) {
    var tr = translatorOf_(email_(r.assignee, true));
    j.translatorJob = true;
    j.translatorPay = translatorPay_(r, tr ? tr.rate : CONFIG.translator.rate);
    j.translatorBaseSet = r.translatorBase !== '' && r.translatorBase != null;
  }
  j.bill = billOf_(r);
  var u = find_(table_(SHEETS.users, USER_COLS), 'email', email_(r.email, true));
  j.customerType = u ? typeCode_(u.customerType) : 'general';
  j.customerLogo = isOrg_(u) ? avatarOf_(email_(r.email, true)) : '';
  j.money = moneyFor_(r);
  return { ok: true, job: j, staff: staffList_() };
}

function adminUpdateJob_(req) {
  var me = need_(req, ['admin']);
  var jobNo = String(req.jobNo || '').trim().toUpperCase();
  var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), jobNo);
  if (req.assignee !== undefined) {
    var to = String(req.assignee || '').trim().toLowerCase();
    if (to && !staffList_().some(function (s) { return s.email === to; })) fail_('invalid_choice');
    if (to !== email_(r.assignee, true)) {
      var toTr = to && roleOf_(to) === 'staff' ? translatorOf_(to) : null;
      if (to && roleOf_(to) === 'staff' && !docsOk_(toTr)) fail_('translator_not_ready');
      withLock_(function () {
        var t = table_(SHEETS.jobs, JOB_COLS), row = jobRow_(t, jobNo);
        var now = new Date();
        // Admin assigning themselves needs no acceptance; a translator accepts or declines (Phase 7)
        updateRow_(t, row, { assignee: to, assignedAt: to ? now : '', acceptedAt: to && !toTr ? now : '',
                             translatorDue: to ? (row.translatorDue || defaultDue_(row)) : row.translatorDue, translatorReminders: '' });
      });
      note_(r, me.email, to ? 'มอบหมายให้ ' + to : 'ยกเลิกการมอบหมาย');
      if (to && to !== me.email) {
        try {
          MailApp.sendEmail({
            to: to, name: CONFIG.serviceName, subject: 'งานใหม่ที่มอบหมายให้คุณ ' + jobNo,
            htmlBody: mailLayout_({ th: true, title: 'มีงานแปลมอบหมายให้คุณ', intro: ['เลขที่งาน <b>' + esc_(jobNo) + '</b> · ' +
              esc_(categoryName_(r.category, true)) + ' · ' + esc_(langPairName_(r.langPair, true)) + ' · ต้องการ ' + esc_(dateText_(r.neededBy, true))],
              button: { label: 'เปิดงาน', url: CONFIG.siteUrl + '/#account' } })
          });
        } catch (e) { console.error('assign mail ' + jobNo + ': ' + e); }
      }
    }
  }
  if (req.cancel === 'approve' || req.cancel === 'reject') {
    // Once the customer has the translation to check, the job can't be cancelled (stops getting the work for free)
    if (req.cancel === 'approve' && ['review', 'delivered'].indexOf(statusCode_(r.status)) > -1) fail_('cannot_cancel');
    withLock_(function () {
      var t = table_(SHEETS.jobs, JOB_COLS), row = jobRow_(t, jobNo);
      updateRow_(t, row, { cancelRequest: '' });
    });
    note_(r, me.email, req.cancel === 'approve' ? 'อนุมัติคำขอยกเลิก' : 'ปฏิเสธคำขอยกเลิก');
    if (req.cancel === 'approve') setStatus_(jobNo, 'cancelled', null);
  }
  if (req.translatorDue !== undefined) {
    var due = String(req.translatorDue || '');
    if (due && (!/^\d{4}-\d{2}-\d{2}$/.test(due) || isNaN(new Date(due + 'T12:00:00')) || new Date(due + 'T12:00:00').toISOString().slice(0, 10) !== due)) fail_('invalid_date');
    withLock_(function () {
      var t = table_(SHEETS.jobs, JOB_COLS), row = jobRow_(t, jobNo);
      updateRow_(t, row, { translatorDue: due ? new Date(due + 'T12:00:00') : '', translatorReminders: '' });
    });
    note_(r, me.email, 'กำหนดส่งของผู้แปล: ' + (due || '-'));
  }
  if (req.translatorPay) {
    var tp = req.translatorPay, base = tp.base === '' || tp.base === null ? '' : Number(tp.base), adj = Number(tp.adjust) || 0;
    if (base !== '' && !(base >= 0)) fail_('invalid_amount');
    withLock_(function () {
      var t = table_(SHEETS.jobs, JOB_COLS), row = jobRow_(t, jobNo);
      updateRow_(t, row, { translatorBase: base, translatorAdjust: adj || '', translatorAdjustNote: text_(tp.note, 300) });
    });
    note_(r, me.email, 'ค่าตอบแทนผู้แปล: ฐาน ' + (base === '' ? 'อัตโนมัติ' : base) + (adj ? ', ปรับ ' + adj : ''));
  }
  // Translator's work: admin approves (→ "รอลูกค้าตรวจ") or sends it back with what to fix (Phase 7)
  if (req.review === 'return') {
    var why = text_(req.reviewNote, 1500);
    if (why.length < 3) fail_('reason_required');
    withLock_(function () {
      var t = table_(SHEETS.jobs, JOB_COLS), row = jobRow_(t, jobNo);
      updateRow_(t, row, { readyAt: '', translatorConfirmedAt: '', returnCount: (Number(row.returnCount) || 0) + 1 });
    });
    note_(r, me.email, 'ส่งกลับให้ผู้แปลแก้: ' + why);
    if (r.assignee) {
      try {
        MailApp.sendEmail({ to: email_(r.assignee, true), name: CONFIG.serviceName, subject: 'ร้านส่งงานกลับให้แก้ ' + jobNo,
          htmlBody: mailLayout_({ th: true, title: 'งาน ' + jobNo + ' ต้องแก้ไข', intro: ['จุดที่ต้องแก้:', '<b>' + esc_(why).replace(/\n/g, '<br>') + '</b>',
            'แก้แล้วอัปโหลดใหม่ และกด "พร้อมส่ง" อีกครั้ง'], button: { label: 'เปิดงาน', url: CONFIG.siteUrl + '/#account' } }) });
      } catch (e) { console.error('return mail ' + jobNo + ': ' + e); }
    }
  }
  if (req.review === 'approve') req.status = 'review';
  if (req.status === 'review' && statusCode_(r.status) !== 'review' && isTranslatorJob_(jobRow_(table_(SHEETS.jobs, JOB_COLS), jobNo))) {
    if (!jobRow_(table_(SHEETS.jobs, JOB_COLS), jobNo).readyAt) fail_('not_ready');
    withLock_(function () {
      var t = table_(SHEETS.jobs, JOB_COLS), row = jobRow_(t, jobNo);
      updateRow_(t, row, { approvedAt: new Date() });
    });
    note_(r, me.email, 'อนุมัติงานของผู้แปล');
  }
  if (req.status && statusCode_(r.status) !== req.status) setStatus_(jobNo, String(req.status), me.email);
  if (req.bill !== undefined) {
    var bill = cleanBill_(req.bill);
    withLock_(function () {
      var t = table_(SHEETS.jobs, JOB_COLS), row = jobRow_(t, jobNo);
      updateRow_(t, row, { billName: bill.name, billTaxId: keepText_(bill.taxId), billBranch: keepText_(bill.branch), billAddress: bill.address });
    });
    note_(r, me.email, bill.name ? 'แก้ข้อมูลออกเอกสาร: ' + bill.name : 'ออกเอกสารในนามลูกค้า (ลบข้อมูลบริษัท)');
  }
  if (req.note) note_(r, me.email, req.note);
  return adminJob_({ token: req.token, jobNo: jobNo });
}

function adminUsers_(req) {
  need_(req, ['admin']);
  var counts = {};
  table_(SHEETS.jobs, JOB_COLS).rows.forEach(function (r) {
    if (!r.jobNo || !String(r.status || '').trim()) return;
    var e = email_(r.email, true);
    counts[e] = (counts[e] || 0) + 1;
  });
  var tz = ss_().getSpreadsheetTimeZone();
  var logos = {};
  rowsIfSheet_(SHEETS.avatars, AVATAR_COLS).forEach(function (r) { if (r.email) logos[email_(r.email, true)] = String(r.avatar || ''); });
  var users = table_(SHEETS.users, USER_COLS).rows.filter(function (u) { return u.email; }).map(function (u) {
    var e = email_(u.email, true);
    return { email: e, sub: subStr_(u.sub), name: String(u.name || ''), phone: phone_(u.phone), role: roleOf_(e, u),
             backupEmail: String(u.backupEmail || ''), hasPassword: !!String(u.passwordHash || ''),
             customerType: typeCode_(u.customerType), jobs: counts[e] || 0,
             createdAt: day_(u.createdAt, tz), lastLoginAt: day_(u.lastLoginAt, tz),
             fixedAdmin: bootstrapAdmins_().indexOf(e) > -1,
             logo: isOrg_(u) ? (logos[e] || '') : '' };     // individuals' pictures stay private
  });
  users.sort(function (a, b) { return (b.lastLoginAt || '').localeCompare(a.lastLoginAt || ''); });
  return { ok: true, users: users };
}

// Set role / customer type. Adding a staff member who never signed in creates their row.
function adminSetUser_(req) {
  var me = need_(req, ['admin']);
  var email = email_(req.email);
  var changes = {};
  if (req.role !== undefined) {
    var role = String(req.role);
    if (!roleLabel_(role)) fail_('invalid_choice');
    if (email === me.email && role !== 'admin') fail_('cannot_demote_self');
    changes.role = role === 'customer' ? '' : roleLabel_(role);
  }
  if (req.customerType !== undefined) {
    var type = String(req.customerType);
    if (!CUSTOMER_TYPES.some(function (t) { return t.code === type; })) fail_('invalid_choice');
    changes.customerType = typeLabel_(type);
  }
  withLock_(function () {
    var users = table_(SHEETS.users, USER_COLS);
    var u = find_(users, 'email', email);
    if (u) updateRow_(users, u, changes);
    else appendRow_(users, Object.assign({ email: email, lang: 'th', createdAt: new Date() }, changes));
  });
  forgetRole_(email);
  return adminUsers_(req);
}

function discountRows_() {
  if (!ss_().getSheetByName(SHEETS.discounts)) return [];
  return table_(SHEETS.discounts, DISCOUNT_COLS).rows.filter(function (r) { return r.code; }).map(function (r) {
    return { kind: r.kind === 'tier' ? 'tier' : 'type', code: String(r.code), nameTh: String(r.nameTh || ''), nameEn: String(r.nameEn || ''),
             percent: Math.max(0, Math.min(100, Number(r.percent) || 0)), minSpend: Math.max(0, Number(r.minSpend) || 0), active: active_(r) };
  });
}

function adminDiscounts_(req) {
  need_(req, ['admin']);
  return { ok: true, items: discountRows_() };
}

// Replace the whole Discounts table (type rows for each customer type + any number of tiers)
function adminSaveDiscounts_(req) {
  need_(req, ['admin']);
  var items = (req.items || []).slice(0, 50).map(function (it) {
    var kind = it.kind === 'tier' ? 'tier' : 'type';
    var code = String(it.code || '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 30);
    if (!code) fail_('invalid_choice');
    if (kind === 'type' && !CUSTOMER_TYPES.some(function (t) { return t.code === code; })) fail_('invalid_choice');
    var pct = Number(it.percent), min = Number(it.minSpend || 0);
    if (!(pct >= 0 && pct <= 100) || !(min >= 0)) fail_('invalid_number');
    return [kind, code, text_(it.nameTh, 60), text_(it.nameEn, 60), Math.round(pct * 100) / 100, Math.round(min), it.active !== false];
  });
  withLock_(function () {
    var sh = ensureSheet_(SHEETS.discounts, DISCOUNT_COLS);
    if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, DISCOUNT_COLS.length).clearContent();
    if (items.length) sh.getRange(2, 1, items.length, DISCOUNT_COLS.length).setValues(items.map(function (r) { return r.map(safe_); }));
  });
  return adminDiscounts_(req);
}

/* ======================================================================
   Visitor counter (public): one count per browser per day (the website remembers the
   day in tr_visit). Totals live in Script Properties: VISITS_TOTAL and VISITS_<yyyy-MM-dd>.
   ====================================================================== */

function visit_(req) {
  var props = PropertiesService.getScriptProperties();
  var tz = ss_().getSpreadsheetTimeZone();
  var today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var cache = CacheService.getScriptCache();
  if (req.isNew === true) {
    var lock = LockService.getScriptLock();
    if (lock.tryLock(3000)) {
      try {
        props.setProperty('VISITS_TOTAL', String((parseInt(props.getProperty('VISITS_TOTAL') || '0', 10) || 0) + 1));
        props.setProperty('VISITS_' + today, String((parseInt(props.getProperty('VISITS_' + today) || '0', 10) || 0) + 1));
      } finally { lock.releaseLock(); }
      cache.remove('visits');
    }
  }
  var hit = cache.get('visits');
  var total = hit ? parseInt(hit, 10) : (parseInt(props.getProperty('VISITS_TOTAL') || '0', 10) || 0);
  if (!hit) cache.put('visits', String(total), 60);
  return { ok: true, total: total };
}

// One request instead of two for a first visit of the day (Apps Script quota: fewer executions)
function boot_(req) {
  var out = getContent_();
  out.total = visit_(req).total;
  return out;
}

function visitStats_() {
  var props = PropertiesService.getScriptProperties();
  var tz = ss_().getSpreadsheetTimeZone();
  var days = [];
  for (var i = 6; i >= 0; i--) {
    var d = Utilities.formatDate(addDays_(new Date(), -i), tz, 'yyyy-MM-dd');
    days.push({ day: d, count: parseInt(props.getProperty('VISITS_' + d) || '0', 10) || 0 });
  }
  return { total: parseInt(props.getProperty('VISITS_TOTAL') || '0', 10) || 0, days: days };
}

/* ======================================================================
   Discount codes
   ====================================================================== */

function couponRow_(r, tz, uses) {
  return {
    code: String(r.code || '').toUpperCase(),
    active: active_(r),
    kind: r.kind === 'amount' ? 'amount' : 'percent',
    value: Number(r.value) || 0,
    maxDiscount: Number(r.maxDiscount) || 0,
    minSpend: Number(r.minSpend) || 0,
    start: day_(r.start, tz),
    end: day_(r.end, tz),
    maxUses: Number(r.maxUses) || 0,
    perUser: r.perUser === '' || r.perUser == null ? 1 : Number(r.perUser) || 0,
    membersOnly: active_({ active: r.membersOnly }),
    stackable: active_({ active: r.stackable }),
    note: String(r.note || ''),
    used: uses ? (uses[String(r.code || '').toUpperCase()] || 0) : 0
  };
}
function couponUses_() {
  var out = {};
  rowsIfSheet_(SHEETS.couponUses, COUPON_USE_COLS).forEach(function (u) {
    var c = String(u.code || '').toUpperCase();
    if (!c) return;
    out[c] = (out[c] || 0) + 1;
    var k = c + '|' + email_(u.email, true);
    out[k] = (out[k] || 0) + 1;
  });
  return out;
}

// Is this code usable now by this person for this amount? → { ok, discount } or fail_(reason)
function evalCoupon_(code, email, amount) {
  code = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) fail_('coupon_invalid');
  var tz = ss_().getSpreadsheetTimeZone();
  var today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var uses = couponUses_();
  var row = rowsIfSheet_(SHEETS.coupons, COUPON_COLS).filter(function (r) { return String(r.code || '').toUpperCase() === code; })[0];
  if (!row) fail_('coupon_invalid');
  var c = couponRow_(row, tz, uses);
  if (!c.active) fail_('coupon_invalid');
  if (c.start && today < c.start) fail_('coupon_not_started');
  if (c.end && today > c.end) fail_('coupon_expired');
  if (c.maxUses && c.used >= c.maxUses) fail_('coupon_used_up');
  if ((c.membersOnly || c.perUser) && !email) fail_('coupon_sign_in');
  if (c.perUser && email && (uses[code + '|' + email] || 0) >= c.perUser) fail_('coupon_already_used');
  amount = Number(amount) || 0;
  if (c.minSpend && amount && amount < c.minSpend) fail_('coupon_min_spend');
  var discount = c.kind === 'percent' ? amount * c.value / 100 : c.value;
  if (c.kind === 'percent' && c.maxDiscount) discount = Math.min(discount, c.maxDiscount);
  if (amount) discount = Math.min(discount, amount);
  return { code: code, kind: c.kind, value: c.value, minSpend: c.minSpend, discount: Math.round(discount * 100) / 100 };
}

// Customers (and the quote screen in Phase 6) can check a code
function checkCoupon_(req) {
  var email = '';
  if (req.token) { try { email = auth_(req.token); } catch (e) { email = ''; } }
  var cache = CacheService.getScriptCache(), key = 'cc:' + (email || 'guest');
  var n = parseInt(cache.get(key) || '0', 10);
  if (n >= 30) fail_('rate_limited');                // stops guessing codes
  cache.put(key, String(n + 1), 3600);
  return { ok: true, coupon: evalCoupon_(req.code, email, req.amount) };
}

function adminCoupons_(req) {
  need_(req, ['admin']);
  var tz = ss_().getSpreadsheetTimeZone(), uses = couponUses_();
  var list = rowsIfSheet_(SHEETS.coupons, COUPON_COLS).filter(function (r) { return r.code; })
    .map(function (r) { return couponRow_(r, tz, uses); });
  return { ok: true, coupons: list };
}

function adminSaveCoupon_(req) {
  need_(req, ['admin']);
  var c = req.coupon || {};
  var code = String(c.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) fail_('coupon_code');
  var kind = c.kind === 'amount' ? 'amount' : 'percent';
  var value = Number(c.value), maxDiscount = Number(c.maxDiscount || 0), minSpend = Number(c.minSpend || 0);
  var maxUses = parseInt(c.maxUses || 0, 10), perUser = parseInt(c.perUser == null ? 1 : c.perUser, 10);
  if (!(value > 0) || (kind === 'percent' && value > 100) || !(maxDiscount >= 0) || !(minSpend >= 0) || !(maxUses >= 0) || !(perUser >= 0)) fail_('invalid_number');
  var dateOk = function (d) { return !d || /^\d{4}-\d{2}-\d{2}$/.test(d); };
  if (!dateOk(c.start) || !dateOk(c.end) || (c.start && c.end && c.end < c.start)) fail_('invalid_date');
  withLock_(function () {
    var t = table_(SHEETS.coupons, COUPON_COLS);
    var row = t.rows.filter(function (r) { return String(r.code || '').toUpperCase() === code; })[0];
    if (req.isNew && row) fail_('coupon_exists');
    var obj = { code: code, active: c.active !== false, kind: kind, value: value, maxDiscount: maxDiscount, minSpend: minSpend,
                start: c.start || '', end: c.end || '', maxUses: maxUses, perUser: perUser, membersOnly: c.membersOnly === true,
                stackable: c.stackable === true, note: text_(c.note, 200) };
    if (row) updateRow_(t, row, obj);
    else { obj.createdAt = new Date(); appendRow_(t, obj); }
  });
  return adminCoupons_(req);
}

function adminDeleteCoupon_(req) {
  need_(req, ['admin']);
  var code = String(req.code || '').trim().toUpperCase();
  withLock_(function () {
    var t = table_(SHEETS.coupons, COUPON_COLS);
    deleteRows_(t, function (r) { return String(r.code || '').toUpperCase() === code; });
  });
  return adminCoupons_(req);
}

/* ======================================================================
   News & offers from the dashboard (same "News" / "Promotions" sheets the owner can edit)
   ====================================================================== */

function postSheet_(kind) {
  return kind === 'promo' ? { name: SHEETS.promotions, cols: PROMO_COLS } : { name: SHEETS.news, cols: NEWS_COLS };
}

function adminPosts_(req) {
  need_(req, ['admin']);
  var ps = postSheet_(req.kind), tz = ss_().getSpreadsheetTimeZone();
  var t = table_(ps.name, ps.cols);
  var out = [];
  withLock_(function () {
    t = table_(ps.name, ps.cols);
    t.rows.forEach(function (r) {
      if (!r.titleTh && !r.titleEn) return;
      if (!r.id) updateRow_(t, r, { id: Utilities.getUuid().slice(0, 8) });   // give older rows an id
      out.push({
        id: String(r.id), active: active_(r),
        date: day_(r.date, tz), start: day_(r.start, tz), end: day_(r.end, tz),
        tagTh: String(r.tagTh || ''), tagEn: String(r.tagEn || ''),
        titleTh: String(r.titleTh || ''), titleEn: String(r.titleEn || ''),
        textTh: String(r.textTh || ''), textEn: String(r.textEn || ''),
        image: String(r.image || ''), imageUrl: imageUrl_(r.image), cta: String(r.cta || '')
      });
    });
  });
  out.sort(function (a, b) { return (b.date || b.start || '').localeCompare(a.date || a.start || ''); });
  return { ok: true, kind: req.kind === 'promo' ? 'promo' : 'news', posts: out };
}

function adminSavePost_(req) {
  need_(req, ['admin']);
  var ps = postSheet_(req.kind), p = req.post || {};
  var obj = {
    active: p.active === true,
    titleTh: text_(p.titleTh, 200), titleEn: text_(p.titleEn, 200),
    textTh: String(p.textTh || '').replace(/\r/g, '').slice(0, 4000), textEn: String(p.textEn || '').replace(/\r/g, '').slice(0, 4000),
    cta: CTA_PAGES.indexOf(String(p.cta || '')) > -1 ? String(p.cta) : ''
  };
  if (!obj.titleTh && !obj.titleEn) fail_('post_title');
  var dateOk = function (d) { return !d || /^\d{4}-\d{2}-\d{2}$/.test(d); };
  if (req.kind === 'promo') {
    if (!dateOk(p.start) || !dateOk(p.end)) fail_('invalid_date');
    obj.start = p.start || ''; obj.end = p.end || '';
    obj.tagTh = text_(p.tagTh, 40); obj.tagEn = text_(p.tagEn, 40);
  } else {
    if (!dateOk(p.date)) fail_('invalid_date');
    obj.date = p.date || Utilities.formatDate(new Date(), ss_().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
    var img = String(p.image || '').trim();
    if (img && !/^https:\/\/[^\s"'<>]+$/.test(img)) fail_('post_image');
    obj.image = img;
  }
  withLock_(function () {
    var t = table_(ps.name, ps.cols);
    var row = p.id ? t.rows.filter(function (r) { return String(r.id) === String(p.id); })[0] : null;
    if (p.id && !row) fail_('not_found');
    if (row) updateRow_(t, row, obj);
    else { obj.id = Utilities.getUuid().slice(0, 8); appendRow_(t, obj); }
  });
  CacheService.getScriptCache().remove('content');    // the website shows it at once
  return adminPosts_(req);
}

function adminDeletePost_(req) {
  need_(req, ['admin']);
  var ps = postSheet_(req.kind);
  withLock_(function () {
    var t = table_(ps.name, ps.cols);
    deleteRows_(t, function (r) { return String(r.id) === String(req.id || '-'); });
  });
  CacheService.getScriptCache().remove('content');
  return adminPosts_(req);
}

// Post pictures go to a public folder ("anyone with the link can view")
function imagesFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('IMAGES_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* deleted: make a new one */ } }
  var folder = DriveApp.createFolder('TransCOM – รูปข่าวสาร (สาธารณะ)');
  try { folder.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { /* org policy: file sharing below */ }
  props.setProperty('IMAGES_FOLDER_ID', folder.getId());
  return folder;
}

function adminUploadImage_(req) {
  need_(req, ['admin']);
  var name = safeFileName_(req.name || 'image.jpg');
  var ext = ((name.match(/\.([a-z0-9]+)$/i) || [])[1] || '').toLowerCase();
  if (['jpg', 'jpeg', 'png', 'webp', 'gif'].indexOf(ext) === -1) fail_('bad_file');
  var bytes;
  try { bytes = Utilities.base64Decode(String(req.data || '')); } catch (e) { fail_('bad_file'); }
  if (!bytes.length) fail_('bad_file');
  if (bytes.length > 5 * 1048576) fail_('too_large');
  var mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
  var file = imagesFolder_().createFile(Utilities.newBlob(bytes, mime, name));
  try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); }
  catch (e) { file.setTrashed(true); fail_('sharing_blocked'); }
  var link = 'https://drive.google.com/file/d/' + file.getId() + '/view';
  return { ok: true, image: link, imageUrl: imageUrl_(link) };
}

/* ======================================================================
   Status lookup (Phase 4, public): job number + the email the job was sent with.
   A wrong number, a wrong email, an unfinished upload and a job whose data has been
   deleted all get the same "not_found", so guessing teaches nothing. Only the status
   and dates go back — never names, files or the address.
   ====================================================================== */

// New numbers: 6 random characters; older ones (TR-2569-0001) still work
var JOBNO_RE = /^[A-Z]{1,5}-\d{4}-[0-9A-Z]{4,8}$/;

// "tr 2569 k7f3qd", "TR2569K7F3QD", other dashes → TR-2569-K7F3QD
function normJobNo_(v) {
  var s = String(v || '').toUpperCase().replace(/[\s\u200b]+/g, '').replace(/[\u2010-\u2015\u2212_.\/]/g, '-').replace(/-+/g, '-');
  var m = /^([A-Z]{1,5})-?(\d{4})-?([0-9A-Z]{4,8})$/.exec(s);
  return m ? m[1] + '-' + m[2] + '-' + m[3] : s;
}

function trackJob_(req) {
  var email = email_(req.email);
  var jobNo = normJobNo_(req.jobNo);
  if (!JOBNO_RE.test(jobNo)) fail_('invalid_jobNo');

  var cache = CacheService.getScriptCache();
  var mine = parseInt(cache.get('track:' + email) || '0', 10);
  var fails = parseInt(cache.get('trackfail') || '0', 10);
  if (mine >= CONFIG.lookupsPerHour || fails >= CONFIG.lookupFailsPerHour) fail_('rate_limited');
  cache.put('track:' + email, String(mine + 1), 3600);

  var r = null;
  if (ss_().getSheetByName(SHEETS.jobs)) {
    var t = table_(SHEETS.jobs, JOB_COLS);
    for (var i = 0; i < t.rows.length; i++) {
      if (String(t.rows[i].jobNo).trim().toUpperCase() === jobNo) { r = t.rows[i]; break; }
    }
  }
  if (!r || !String(r.status || '').trim() || r.purgedAt || email_(r.email, true) !== email) {
    cache.put('trackfail', String(fails + 1), 3600);
    fail_('not_found');
  }
  var tz = ss_().getSpreadsheetTimeZone();
  return {
    ok: true,
    job: {
      jobNo: jobNo,
      status: statusCode_(r.status),
      category: String(r.category || ''),
      langPair: String(r.langPair || ''),
      pages: r.pages === '' || r.pages == null ? null : Number(r.pages),
      submittedAt: day_(r.submittedAt, tz),
      neededBy: day_(r.neededBy, tz),
      deliveredAt: day_(r.deliveredAt, tz),
      confirmedAt: day_(r.confirmedAt, tz)
    }
  };
}

/* ======================================================================
   Home page content (public)
   ====================================================================== */

// Emails Apps Script may still send today (Google's daily limit; sign-in codes and status emails use it)
function mailQuota_() {
  try { return MailApp.getRemainingDailyQuota(); } catch (e) { return null; }
}

function getContent_() {
  var cache = CacheService.getScriptCache();
  var hit = parse_(cache.get('content'));
  if (hit) return hit;
  var tz = ss_().getSpreadsheetTimeZone();
  var out = {
    ok: true,
    promotions: rowsIfSheet_(SHEETS.promotions, PROMO_COLS).filter(active_).map(function (r) {
      return {
        start: day_(r.start, tz), end: day_(r.end, tz),
        tag: { th: str_(r.tagTh), en: str_(r.tagEn) },
        title: { th: str_(r.titleTh), en: str_(r.titleEn) },
        text: { th: longStr_(r.textTh), en: longStr_(r.textEn) },
        cta: CTA_PAGES.indexOf(str_(r.cta)) > -1 ? str_(r.cta) : ''
      };
    }).filter(function (p) { return p.title.th || p.title.en; }),
    news: rowsIfSheet_(SHEETS.news, NEWS_COLS).filter(active_).map(function (r) {
      return {
        date: day_(r.date, tz),
        title: { th: str_(r.titleTh), en: str_(r.titleEn) },
        text: { th: longStr_(r.textTh), en: longStr_(r.textEn) },
        image: imageUrl_(r.image),
        cta: CTA_PAGES.indexOf(str_(r.cta)) > -1 ? str_(r.cta) : ''
      };
    }).filter(function (n) { return n.title.th || n.title.en; })
  };
  cache.put('content', JSON.stringify(out), 300);   // 5 minutes
  return out;
}

function rowsIfSheet_(name, cols) {
  return ss_().getSheetByName(name) ? table_(name, cols).rows : [];
}
function active_(r) { return r.active === true || String(r.active).toUpperCase() === 'TRUE'; }
function str_(v) { return String(v == null ? '' : v).trim().slice(0, 600); }
function longStr_(v) { return String(v == null ? '' : v).trim().slice(0, 4000); }

// https links only; a Google Drive share link becomes a direct image link
// (the file must be shared as "Anyone with the link")
function imageUrl_(v) {
  var s = str_(v);
  var m = /drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:export=\w+&)?id=)([\w-]{10,})/.exec(s);
  if (m) return 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w1080';
  return /^https:\/\/[^\s"'<>]+$/.test(s) ? s : '';
}
function day_(v, tz) {
  if (Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v)) return Utilities.formatDate(v, tz, 'yyyy-MM-dd');
  var s = str_(v);
  return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : '';
}

/* ======================================================================
   Jobs (Phase 3): create → upload each file → finish
   Files go one per request (a request can't carry many 10 MB files),
   so an interrupted upload can be resumed with the same job number.
   ====================================================================== */

var LANG_PAIR_RE = /^[a-z]{2}-[a-z]{2}$/;
var CATEGORY_RE = /^[a-z]{2,20}$/;

// Company details for the quotation / receipt (all blank = in the person's own name)
function cleanBill_(b) {
  if (!b || typeof b !== 'object') return { name: '', taxId: '', branch: '', address: '' };
  var out = { name: text_(b.name, 160), taxId: String(b.taxId || '').replace(/[\s-]/g, ''), branch: text_(b.branch, 60), address: text_(b.address, 400) };
  if (!out.name && !out.taxId && !out.address) return { name: '', taxId: '', branch: '', address: '' };
  if (out.name.length < 3 || !/^\d{13}$/.test(out.taxId) || out.address.length < 15) fail_('invalid_bill');
  return out;
}
function billOf_(r) {
  return r && r.billName ? { name: String(r.billName), taxId: taxId_(r.billTaxId), branch: plainText_(r.billBranch), address: String(r.billAddress || '') } : null;
}

function createJob_(req) {
  if (req.hp) fail_('rejected');                       // honeypot field filled in by a bot
  var j = req.job || {};
  var email = email_(j.email);
  var name = text_(j.name, 120);
  if (!name) fail_('invalid_name');
  var langPair = text_(j.langPair, 10);
  var category = text_(j.category, 20);
  if (!LANG_PAIR_RE.test(langPair) || !langPairActive_(langPair) || !CATEGORY_RE.test(category)) fail_('invalid_choice');
  var pages = j.pages === null || j.pages === undefined || j.pages === '' ? '' : parseInt(j.pages, 10);
  if (pages !== '' && !(pages >= 1 && pages <= 999)) fail_('invalid_pages');
  var tz = ss_().getSpreadsheetTimeZone();
  var today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var neededBy = String(j.neededBy || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(neededBy) || neededBy < today) fail_('invalid_date');
  if (j.consent !== true) fail_('consent');
  var line = text_(j.line, 60), phone = text_(j.phone, 20);
  if (!LINE_RE.test(line)) fail_('invalid_line');
  if (phone) {
    var digits = phone.replace(/\D/g, '');
    if (!/^[+\d][\d\s\-()]*$/.test(phone) || digits.length < 9 || digits.length > 15) fail_('invalid_phone');
  }
  var shipping = j.shipping === true;
  var address = shipping ? text_(j.address, 400) : '';
  if (shipping && address.length < 15) fail_('invalid_address');
  var bill = cleanBill_(j.bill);

  var requiresId = CONFIG.idCategories.indexOf(category) > -1;
  var docs = fileList_(j.files);
  var ids = requiresId ? fileList_(j.idFiles) : [];
  if (!docs.length) fail_('files_required');
  if (requiresId && (!ids.length || j.idConsent !== true)) fail_('id_required');
  if (docs.length + ids.length > CONFIG.maxFiles) fail_('too_many_files');

  var cache = CacheService.getScriptCache();
  var sent = parseInt(cache.get('jobs:' + email) || '0', 10);
  if (sent >= CONFIG.jobsPerHour) fail_('rate_limited');

  var lang = req.lang === 'en' ? 'en' : 'th';
  var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  return withLock_(function () {
    var jobNo = nextJobNo_();
    var folder = jobsFolder_().createFolder(jobNo + ' – ' + name.slice(0, 40));
    var idFolder = ids.length ? folder.createFolder('บัตร-เอกสารราชการ (ลบภายใน ' + CONFIG.idRetentionDays + ' วันหลังยืนยัน)') : null;
    var jobs = table_(SHEETS.jobs, JOB_COLS);
    appendRow_(jobs, {
      jobNo: jobNo, submittedAt: new Date(), status: '', name: name, email: email, line: line, phone: keepText_(phone),
      langPair: langPair, category: category, pages: pages, neededBy: neededBy, certified: j.certified === true,
      shipping: shipping, address: address, nameSpelling: text_(j.nameSpelling, 200).toUpperCase(),
      notes: text_(j.notes, 2000), folder: folder.getUrl(), lang: lang, requiresId: requiresId, fileCount: 0,
      billName: bill.name, billTaxId: keepText_(bill.taxId), billBranch: keepText_(bill.branch), billAddress: bill.address
    });
    cache.put('jobs:' + email, String(sent + 1), 3600);
    var up = {
      h: hash_(token), folder: folder.getId(), idFolder: idFolder ? idFolder.getId() : '',
      expect: { doc: docs.map(function (f) { return f.name; }), id: ids.map(function (f) { return f.name; }) },
      got: { doc: [], id: [] }
    };
    cache.put('up:' + jobNo, JSON.stringify(up), CONFIG.uploadHours * 3600);
    return { ok: true, jobNo: jobNo, uploadToken: token };
  });
}

function uploadFile_(req) {
  var jobNo = String(req.jobNo || '');
  var up = upload_(jobNo, req.uploadToken);
  var kind = req.kind === 'id' ? 'id' : 'doc';
  var name = safeFileName_(req.name);
  if (up.expect[kind].indexOf(String(req.name)) === -1) fail_('unexpected_file');
  var ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1];
  if (!ext || CONFIG.allowedExt.indexOf(ext.toLowerCase()) === -1) fail_('bad_file');
  var bytes;
  try { bytes = Utilities.base64Decode(String(req.data || '')); } catch (e) { fail_('bad_file'); }
  if (!bytes.length) fail_('bad_file');
  if (bytes.length > CONFIG.maxFileMB * 1048576) fail_('too_large');

  // Already stored (a retry after a dropped connection): don't save it twice
  if (up.got[kind].indexOf(String(req.name)) === -1) {
    var folder = DriveApp.getFolderById(kind === 'id' ? up.idFolder : up.folder);
    folder.createFile(Utilities.newBlob(bytes, mimeFor_(ext), name));
    up.got[kind].push(String(req.name));
    CacheService.getScriptCache().put('up:' + jobNo, JSON.stringify(up), CONFIG.uploadHours * 3600);
  }
  return { ok: true };
}

function finishJob_(req) {
  var jobNo = String(req.jobNo || '');
  var up = upload_(jobNo, req.uploadToken);
  var missing = ['doc', 'id'].some(function (k) {
    return up.expect[k].some(function (n) { return up.got[k].indexOf(n) === -1; });
  });
  if (missing) fail_('upload_incomplete');

  var row = withLock_(function () {
    var jobs = table_(SHEETS.jobs, JOB_COLS);
    var r = find_(jobs, 'jobNo', jobNo);
    if (!r) fail_('server');
    if (!r.status) {
      updateRow_(jobs, r, { status: statusLabel_('received'), fileCount: up.got.doc.length + up.got.id.length });
      r.status = statusLabel_('received');
    }
    return r;
  });
  CacheService.getScriptCache().remove('up:' + jobNo);
  try { sendNewJobMails_(row); } catch (e) { console.error('mail failed for ' + jobNo + ': ' + e); }
  return { ok: true, jobNo: jobNo };
}

function upload_(jobNo, token) {
  if (!JOBNO_RE.test(jobNo)) fail_('upload_expired');
  var up = parse_(CacheService.getScriptCache().get('up:' + jobNo));
  if (!up || up.h !== hash_(String(token || ''))) fail_('upload_expired');
  return up;
}

function fileList_(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, CONFIG.maxFiles + 1).map(function (f) {
    return { name: String((f && f.name) || '').slice(0, 200), size: Number(f && f.size) || 0 };
  }).filter(function (f) { return f.name; });
}

function safeFileName_(n) {
  return String(n || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 150);
}

function mimeFor_(ext) {
  return {
    pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
    docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  }[ext.toLowerCase()] || 'application/octet-stream';
}

// TR-2569-K7F3QD — Buddhist year + 6 random characters (owner's request 2026-11-09: a running
// number made other people's job numbers easy to guess and showed how many jobs we get).
// No 0/O or 1/I/L, so they are easy to read out; checked against the Jobs sheet, so never repeated.
var JOBNO_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function nextJobNo_() {
  var be = Number(Utilities.formatDate(new Date(), ss_().getSpreadsheetTimeZone(), 'yyyy')) + 543;
  var used = {};
  if (ss_().getSheetByName(SHEETS.jobs)) {
    table_(SHEETS.jobs, JOB_COLS).rows.forEach(function (r) { used[String(r.jobNo || '').trim().toUpperCase()] = 1; });
  }
  for (var tries = 0; tries < 20; tries++) {
    var hex = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    var code = '';
    for (var i = 0; i < 6; i++) code += JOBNO_CHARS.charAt(parseInt(hex.substr(i * 4, 4), 16) % JOBNO_CHARS.length);
    var jobNo = CONFIG.jobPrefix + '-' + be + '-' + code;
    if (!used[jobNo]) return jobNo;
  }
  fail_('busy');
}

// Private Drive folder for job files (created by setup(), or on first use)
function jobsFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('JOBS_FOLDER_ID');
  if (id) {
    try { return DriveApp.getFolderById(id); } catch (e) { /* deleted: make a new one */ }
  }
  var folder = DriveApp.createFolder('TransCOM – งานแปล');
  props.setProperty('JOBS_FOLDER_ID', folder.getId());
  return folder;
}

function statusLabel_(code) {
  for (var i = 0; i < STATUSES.length; i++) if (STATUSES[i].code === code) return STATUSES[i].th;
  return '';
}

/* ======================================================================
   Emails about jobs
   ====================================================================== */

function providerEmail_() {
  return PropertiesService.getScriptProperties().getProperty('PROVIDER_EMAIL') ||
    Session.getEffectiveUser().getEmail();
}

function yesNo_(v, th) { return v === true || String(v).toUpperCase() === 'TRUE' ? (th ? 'ต้องการ' : 'Yes') : (th ? 'ไม่ต้องการ' : 'No'); }

function dateText_(v, th) {
  if (!v) return '-';
  var d = Object.prototype.toString.call(v) === '[object Date]' ? v : new Date(String(v) + 'T00:00:00');
  if (isNaN(d)) return String(v);
  var tz = ss_().getSpreadsheetTimeZone();
  var y = Number(Utilities.formatDate(d, tz, 'yyyy'));
  return Utilities.formatDate(d, tz, 'd/M/') + (th ? y + 543 : y);
}

function esc_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

/* ---------- Branded email layout ----------
   Table-based HTML with inline styles (works in Gmail, Outlook, Apple Mail and phones).
   o = { th, preheader, title, status (code), steps (code), intro: [html], rows: [[label, text]],
         button: { label, url }, after: [html], small: html }                                   */
var MAIL_STEPS = ['received', 'quoted', 'paid', 'inProgress', 'review', 'delivered'];

function mailLayout_(o) {
  var th = o.th !== false, F = 'Sarabun,Tahoma,Arial,sans-serif';
  var st = o.status ? STATUSES.filter(function (x) { return x.code === o.status; })[0] : null;
  var h = '';
  // hidden preview text (the line shown next to the subject in the inbox)
  if (o.preheader) h += '<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">' + esc_(o.preheader) + '</div>';
  h += '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#eef3f9;padding:24px 12px">' +
    '<tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;border-collapse:separate">';
  // header picture (navy fallback colour when images are off)
  h += '<tr><td style="background:#01417b;border-radius:16px 16px 0 0;overflow:hidden;line-height:0">' +
    '<a href="' + esc_(CONFIG.siteUrl) + '"><img src="' + esc_(CONFIG.siteUrl) + '/img/email/header.jpg" width="600" alt="' +
    esc_(CONFIG.serviceName) + ' — ' + (th ? 'บริการแปลเอกสาร' : 'Document translation') +
    '" style="display:block;width:100%;max-width:600px;height:auto;border:0;border-radius:16px 16px 0 0;color:#ffffff;font:700 22px ' + F + '"></a></td></tr>';
  // card
  h += '<tr><td style="background:#ffffff;padding:28px 28px 8px;font-family:' + F + ';font-size:15px;line-height:1.65;color:#1d2433">';
  if (st) h += '<span style="display:inline-block;padding:4px 14px;border-radius:999px;background:' + st.color + ';color:' + st.text +
    ';font-size:13px;font-weight:700;margin-bottom:10px">' + esc_(th ? st.th : st.en) + '</span>';
  h += '<h1 style="margin:0 0 14px;font-size:22px;line-height:1.35;color:#01417b;font-family:' + F + '">' + esc_(o.title) + '</h1>';
  (o.intro || []).forEach(function (p) { h += '<p style="margin:0 0 12px">' + p + '</p>'; });
  if (o.steps) h += mailSteps_(o.steps, th);
  if (o.rows && o.rows.length) {
    h += '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:16px 0;border:1px solid #d9dee7;border-radius:12px;border-collapse:separate;overflow:hidden">';
    o.rows.forEach(function (r, i) {
      var bg = i % 2 ? '#ffffff' : '#f6f8fb';
      h += '<tr><td style="background:' + bg + ';padding:9px 14px;width:42%;color:#566072;font-size:14px;vertical-align:top;font-family:' + F + '">' + esc_(r[0]) +
        '</td><td style="background:' + bg + ';padding:9px 14px;font-weight:600;font-size:14px;vertical-align:top;word-break:break-word;font-family:' + F + '">' +
        (r[2] ? r[1] : esc_(r[1])) + '</td></tr>';
    });
    h += '</table>';
  }
  if (o.button && o.button.url) {
    h += '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0 8px"><tr>' +
      '<td style="background:#01417b;border-radius:999px"><a href="' + esc_(o.button.url) + '" style="display:inline-block;padding:13px 30px;' +
      'color:#ffffff;font-weight:700;font-size:15px;text-decoration:none;font-family:' + F + '">' + esc_(o.button.label) + ' →</a></td></tr></table>';
  }
  (o.after || []).forEach(function (p) { h += '<p style="margin:12px 0 0">' + p + '</p>'; });
  if (o.small) h += '<p style="margin:16px 0 0;font-size:13px;color:#566072">' + o.small + '</p>';
  h += '<p style="margin:22px 0 20px;color:#566072">' + (th ? 'ขอบคุณที่ใช้บริการ<br>ทีมงาน ' : 'Thank you,<br>The ') + esc_(CONFIG.serviceName) + (th ? '' : ' team') + '</p></td></tr>';
  // footer
  var link = 'color:#ffffff;text-decoration:none;font-weight:600';
  h += '<tr><td style="background:#0f1b2e;border-radius:0 0 16px 16px;padding:20px 28px;font-family:' + F + ';font-size:13px;line-height:1.8;color:#b8c4d6">' +
    '<span style="color:#ffffff;font-weight:700;font-size:15px">' + esc_(CONFIG.serviceName) + '</span> · ' + (th ? 'บริการแปลเอกสาร ไทย ⇄ อังกฤษ' : 'Thai ⇄ English document translation') + '<br>' +
    '☎ <a href="tel:' + esc_(CONFIG.contactPhone.replace(/-/g, '')) + '" style="' + link + '">' + esc_(CONFIG.contactPhone) + '</a> &nbsp;·&nbsp; ' +
    'LINE <a href="' + esc_(CONFIG.lineUrl) + '" style="' + link + '">' + esc_(CONFIG.lineId) + '</a> &nbsp;·&nbsp; ' +
    '<a href="mailto:' + esc_(CONFIG.contactEmail) + '" style="' + link + '">' + esc_(CONFIG.contactEmail) + '</a><br>' +
    '<a href="' + esc_(CONFIG.siteUrl) + '" style="' + link + '">' + esc_(CONFIG.siteUrl.replace(/^https:\/\//, '')) + '</a> &nbsp;·&nbsp; ' +
    (th ? 'ทุกวัน 09:00–17:00 น.' : 'Daily 9:00–17:00 (GMT+7)') + '<br>' +
    '<span style="color:#7f8ba0;font-size:12px">' + (th ? 'อีเมลฉบับนี้ส่งจากระบบอัตโนมัติ หากมีคำถาม ตอบกลับอีเมลนี้ได้เลย'
      : 'This email was sent automatically. Just reply if you have any questions.') + '</span></td></tr>';
  h += '</table></td></tr></table>';
  return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>' +
    '<body style="margin:0;padding:0;background:#eef3f9">' + h + '</body></html>';
}

// Five-step progress row: done ✓ · current (highlighted) · still to come
function mailSteps_(code, th) {
  var at = MAIL_STEPS.indexOf(code);
  if (at < 0) return '';
  var F = 'Sarabun,Tahoma,Arial,sans-serif';
  var cells = MAIL_STEPS.map(function (c, i) {
    var st = STATUSES.filter(function (x) { return x.code === c; })[0];
    var done = i < at || (i === at && c === 'delivered'), cur = i === at;
    var dot = done ? '#0b6b2d' : cur ? '#006192' : '#ffffff';
    var ring = done ? '#0b6b2d' : cur ? '#006192' : '#b9c1ce';
    var mark = done ? '✓' : String(i + 1);
    return '<td align="center" valign="top" style="width:' + Math.floor(100 / MAIL_STEPS.length) + '%;padding:0 2px;font-family:' + F + '">' +
      '<div style="width:30px;height:30px;line-height:30px;border-radius:50%;margin:0 auto;background:' + dot + ';border:2px solid ' + ring +
      ';color:' + (done || cur ? '#ffffff' : '#7f8ba0') + ';font-weight:700;font-size:14px">' + mark + '</div>' +
      '<div style="margin-top:6px;font-size:12px;line-height:1.3;color:' + (cur ? '#01417b' : done ? '#1d2433' : '#7f8ba0') + ';font-weight:' + (cur ? 700 : 400) + '">' +
      esc_(th ? st.th : st.en) + '</div></td>';
  }).join('');
  return '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 6px;background:#f6f8fb;border-radius:12px;padding:14px 6px"><tr>' + cells + '</tr></table>';
}

function trackUrl_() { return CONFIG.siteUrl + '/#track'; }
// The job's page in My account (the customer signs in with the same email, then it opens)
function jobUrl_(jobNo) { return CONFIG.siteUrl + '/?job=' + encodeURIComponent(jobNo) + '#account'; }

function sendNewJobMails_(r) {
  var th = r.lang !== 'en';
  var summaryTh = [
    ['เลขที่งาน', r.jobNo], ['ประเภทเอกสาร', categoryName_(r.category, true)], ['คู่ภาษา', langPairName_(r.langPair, true)],
    ['จำนวนหน้า (โดยประมาณ)', r.pages || '-'], ['วันที่ต้องการรับงาน', dateText_(r.neededBy, true)],
    ['รับรองคำแปล', yesNo_(r.certified, true)], ['รับฉบับจริงทางไปรษณีย์', yesNo_(r.shipping, true)]
  ];
  var summaryEn = [
    ['Job number', r.jobNo], ['Document category', categoryName_(r.category, false)], ['Language pair', langPairName_(r.langPair, false)],
    ['Pages (approx.)', r.pages || '-'], ['Needed by', dateText_(r.neededBy, false)],
    ['Certified translation', yesNo_(r.certified, false)], ['Paper copy by post', yesNo_(r.shipping, false)]
  ];

  // 1) Customer receipt
  MailApp.sendEmail({
    to: String(r.email),
    subject: th ? 'ได้รับงานแปลแล้ว เลขที่งาน ' + r.jobNo + ' — ' + CONFIG.serviceName
                : 'We have received your job ' + r.jobNo + ' — ' + CONFIG.serviceName,
    htmlBody: mailLayout_(th ? {
      th: true, status: 'received', steps: 'received',
      preheader: 'เลขที่งาน ' + r.jobNo + ' — เราจะตรวจสอบเอกสารและส่งใบเสนอราคาให้ทางอีเมลนี้',
      title: 'ได้รับงานแปลของท่านแล้ว',
      intro: ['เรียนคุณ' + esc_(r.name),
        'ขอบคุณที่ใช้บริการ เราได้รับเอกสารของท่านเรียบร้อยแล้ว ทีมงานจะตรวจสอบเอกสารและส่ง<b>ใบเสนอราคา</b>ให้ทางอีเมลนี้'],
      rows: summaryTh,
      button: { label: 'ติดตามสถานะงาน', url: trackUrl_() },
      small: 'ใช้เลขที่งาน <b>' + esc_(r.jobNo) + '</b> และอีเมลนี้ในหน้าติดตามงาน'
    } : {
      th: false, status: 'received', steps: 'received',
      preheader: 'Job ' + r.jobNo + ' — we will check your documents and email you a quote.',
      title: 'Your job has been received',
      intro: ['Dear ' + esc_(r.name) + ',',
        'Thank you. We have received your documents and will email you a <b>quote</b> after checking them.'],
      rows: summaryEn,
      button: { label: 'Track your job', url: trackUrl_() },
      small: 'Use job number <b>' + esc_(r.jobNo) + '</b> and this email on the tracking page.'
    }),
    name: CONFIG.serviceName,
    replyTo: providerEmail_()
  });

  // 2) Notice to the provider, with everything needed to quote
  var all = summaryTh.concat([
    ['ชื่อ', r.name], ['อีเมล', r.email], ['LINE ID', r.line || '-'], ['โทรศัพท์', phone_(r.phone) || '-'],
    ['การสะกดชื่อ', r.nameSpelling || '-'], ['ที่อยู่จัดส่ง', r.address || '-'], ['หมายเหตุ', r.notes || '-'],
    ['แนบบัตร (ทะเบียนราษฎร)', yesNo_(r.requiresId, true)],
    ['ออกเอกสารในนาม', r.billName ? r.billName + ' · เลขผู้เสียภาษี ' + taxId_(r.billTaxId) + (r.billBranch ? ' · ' + r.billBranch : '') + ' · ' + r.billAddress : 'ชื่อลูกค้า'],
    ['ชีต Jobs', '<a href="' + esc_(ss_().getUrl()) + '" style="color:#006192">เปิดชีต Jobs</a>', true]
  ]);
  MailApp.sendEmail({
    to: providerEmail_(),
    subject: 'งานใหม่ ' + r.jobNo + ' — ' + r.name,
    htmlBody: mailLayout_({
      th: true, status: 'received',
      preheader: r.name + ' · ' + categoryName_(r.category, true) + ' · ต้องการ ' + dateText_(r.neededBy, true),
      title: 'มีงานแปลใหม่ ' + r.jobNo,
      intro: ['ลูกค้าส่งงานใหม่จากเว็บไซต์ ตรวจไฟล์แล้วส่งใบเสนอราคา และเปลี่ยนสถานะในชีต Jobs'],
      rows: all,
      button: { label: 'เปิดโฟลเดอร์ไฟล์', url: r.folder }
    }),
    name: CONFIG.serviceName,
    replyTo: String(r.email)
  });
}

// Installable "On edit" trigger (created by setup): email the customer when the status changes
function onJobEdit_(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet();
  if (sh.getName() !== SHEETS.jobs) return;
  var statusCol = colIndex_(sh, 'สถานะ');
  var first = e.range.getColumn(), last = first + e.range.getNumColumns() - 1;
  if (!statusCol || statusCol < first || statusCol > last) return;
  var jobs = table_(SHEETS.jobs, JOB_COLS);
  for (var r = e.range.getRow(); r < e.range.getRow() + e.range.getNumRows(); r++) {
    if (r < 2) continue;
    var row = jobs.rows[r - 2];
    if (!row || !row.jobNo || row.purgedAt) continue;
    if (e.range.getNumRows() === 1 && e.oldValue === row.status) continue;
    afterStatus_(jobs, row, statusCode_(row.status));
  }
}

// Side effects of a new status (sheet edit or website): delivery dates, then the customer email
function afterStatus_(jobs, row, code) {
  // Paid or further on: a cancel request still waiting can't be approved any more (closed automatically)
  if (['paid', 'inProgress', 'review', 'delivered'].indexOf(code) > -1 && String(row.cancelRequest || '').trim()) {
    updateRow_(jobs, row, { cancelRequest: '' });
    try { note_(row, 'system', 'ปิดคำขอยกเลิกอัตโนมัติ (งานถึงขั้น ' + statusLabel_(code) + ' แล้ว)'); } catch (e) { /* note only */ }
  }
  if (code === 'delivered') {
    var changes = { deliveredAt: new Date() };
    if (!row.deleteBy) changes.deleteBy = addDays_(new Date(), CONFIG.retentionDays);
    updateRow_(jobs, row, changes);
    for (var k in changes) row[k] = changes[k];
  }
  try { certSync_(row); } catch (err) { console.error('cert ' + row.jobNo + ': ' + err); }
  try { sendStatusMail_(row, code); } catch (err) { console.error('status mail ' + row.jobNo + ': ' + err); }
}

function sendStatusMail_(r, code) {
  var th = r.lang !== 'en';
  var text = {
    quoted:     ['ผู้ให้บริการส่งใบเสนอราคาให้ท่านแล้ว กรุณาตรวจสอบอีเมลที่ได้รับ', 'We have sent you a quote. Please check your email.'],
    paid:       ['ได้รับการชำระเงินแล้ว เราจะเริ่มแปลเอกสารของท่าน', 'Payment received. We will start translating your documents.'],
    inProgress: ['เอกสารของท่านอยู่ระหว่างการแปลและตรวจทาน', 'Your documents are being translated and reviewed.'],
    review:     ['งานแปลพร้อมให้ท่านตรวจแล้ว กรุณาเปิดดูไฟล์บนเว็บไซต์ แล้วกดยืนยันว่าถูกต้อง หรือแจ้งจุดที่ต้องการแก้ไข',
                 'Your translation is ready for you to check. Please open the files on our website, then confirm it is correct or tell us what to change.'],
    delivered:  ['ส่งมอบงานแปลแล้ว ดาวน์โหลดไฟล์ได้ที่หน้างานบนเว็บไซต์ หากพบข้อผิดพลาด แจ้งได้ภายใน ' + CONFIG.revisionDays + ' วัน',
                 'Your translation has been delivered. Download the files from the job page on our website — you can ask for corrections within ' + CONFIG.revisionDays + ' days.'],
    cancelled:  ['งานนี้ถูกยกเลิกแล้ว หากมีข้อสงสัย กรุณาตอบกลับอีเมลนี้', 'This job has been cancelled. Reply to this email if you have any questions.']
  }[code];
  if (!text || !r.email) return;
  var st = STATUSES.filter(function (x) { return x.code === code; })[0];
  var o = {
    th: th, status: code, steps: code === 'cancelled' ? '' : code,
    preheader: (th ? 'เลขที่งาน ' : 'Job ') + r.jobNo + ' — ' + (th ? text[0] : text[1]),
    title: (th ? 'งาน ' : 'Job ') + r.jobNo + (th ? ': ' + st.th : ': ' + st.en),
    intro: [th ? 'เรียนคุณ' + esc_(r.name) : 'Dear ' + esc_(r.name) + ',', esc_(th ? text[0] : text[1])],
    button: { label: th ? 'ติดตามสถานะงาน' : 'Track your job', url: trackUrl_() }
  };
  var civil = String(r.requiresId).toUpperCase() === 'TRUE';
  var idNote = civil ? (th ? ' เมื่อยืนยันแล้ว ข้อมูลและไฟล์ทั้งหมดของงานนี้ รวมถึงสำเนาบัตร จะถูกลบภายใน ' + CONFIG.idRetentionDays + ' วัน'
                           : ' Once you confirm, all data and files for this job, including the ID copy, are deleted within ' + CONFIG.idRetentionDays + ' days.') : '';
  // Review and delivery link to the job page: the customer looks at the files before confirming
  if (code === 'review') {
    o.button = { label: th ? 'ดูและตรวจงานแปล' : 'View and check the translation', url: jobUrl_(r.jobNo) };
    o.small = (th ? 'เข้าสู่ระบบด้วยอีเมลนี้ (ไม่ต้องใช้รหัสผ่าน) แล้วระบบจะเปิดหน้างานให้' : 'Sign in with this email (no password needed) and the job page opens.') + idNote;
  }
  if (code === 'delivered') {
    o.button = { label: th ? 'ดูและดาวน์โหลดงานแปล' : 'View and download the translation', url: jobUrl_(r.jobNo) };
    if (r.confirmedAt) {
      o.intro[1] = esc_(th ? 'ขอบคุณที่ยืนยันความถูกต้อง งานนี้เสร็จสมบูรณ์แล้ว ดาวน์โหลดไฟล์งานแปลได้ที่หน้างานบนเว็บไซต์'
                           : 'Thank you for confirming. This job is complete — you can download the translated files from the job page.');
    } else {
      o.small = (th ? 'ตรวจงานแปลแล้ว กดยืนยันความถูกต้องหรือแจ้งแก้ไขได้ที่หน้างาน' : 'After checking, confirm the translation or ask for corrections on the job page.') + idNote;
    }
  }
  if (code === 'cancelled') o.button = { label: th ? 'ติดต่อเรา' : 'Contact us', url: CONFIG.siteUrl + '/#contact' };
  // Phase 6: the quote itself, with a button to pay online (no sign-in needed)
  var oq = code === 'quoted' ? openQuote_(r.jobNo) : null;
  if (oq) {
    o.title = th ? 'ใบเสนอราคา งาน ' + r.jobNo : 'Quote for job ' + r.jobNo;
    o.preheader = (th ? 'ยอดชำระ ' : 'Total ') + baht_(oq.total, th) + (th ? ' — ชำระออนไลน์ได้ถึง ' : ' — pay online by ') + dateText_(oq.validUntil, th);
    o.intro = [th ? 'เรียนคุณ' + esc_(r.name) : 'Dear ' + esc_(r.name) + ',',
      esc_(th ? 'เราตรวจเอกสารของท่านแล้ว นี่คือใบเสนอราคา เมื่อชำระเงินแล้วเราจะเริ่มแปลทันที'
              : 'We have checked your documents. Here is your quote — we start translating as soon as it is paid.')];
    if (oq.note) o.intro.push(esc_(oq.note));
    o.rows = quoteRowsHtml_(oq, th);
    o.button = { label: th ? 'ดูใบเสนอราคาและชำระเงิน' : 'View quote and pay', url: payUrl_(r.jobNo) };
    o.after = [(th ? 'ต้องการใบเสนอราคาเป็นเอกสาร (เช่น สำหรับองค์กร): ' : 'Need the quotation as a document (e.g. for your company): ') +
      '<a href="' + esc_(payUrl_(r.jobNo) + '&doc=quote') + '" style="color:#006192;font-weight:600">' +
      (th ? 'เปิด / พิมพ์ / บันทึกเป็น PDF' : 'open / print / save as PDF') + '</a>'];
    o.small = esc_(th ? 'ชำระด้วยบัตรเครดิต/เดบิต QR พร้อมเพย์ วอลเล็ต หรือแอปธนาคาร ผ่านระบบ Beam Checkout ร้านไม่เก็บข้อมูลบัตร ใช้คูปองส่วนลดได้ที่หน้าชำระเงิน'
                     : 'Pay by card, PromptPay QR, e-wallet or banking app through Beam Checkout — we never see your card details. Discount codes can be added on the payment page.');
  }
  MailApp.sendEmail({
    to: String(r.email),
    subject: (th ? 'สถานะงาน ' : 'Job ') + r.jobNo + ': ' + (th ? st.th : st.en) + ' — ' + CONFIG.serviceName,
    htmlBody: mailLayout_(o),
    name: CONFIG.serviceName,
    replyTo: providerEmail_()
  });
}

/* ======================================================================
   Certification check (owner's request 2026-11-09)
   Every certified job gets a random code (XXXX-XXXX-XXXX). Staff put its QR on the certified
   translation; whoever receives the document scans it and sees, on the website, the date the
   translation was certified (the day the customer accepted it), the document, the language pair,
   the number of pages and who certified it. Never the customer's name (terms 4.6).
   ====================================================================== */

var CERT_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;

function isCertified_(r) { return r.certified === true || String(r.certified).toUpperCase() === 'TRUE'; }
function certStatusCode_(label) {
  var v = String(label || '').trim();
  for (var i = 0; i < CERT_STATUSES.length; i++) if (CERT_STATUSES[i].th === v || CERT_STATUSES[i].code === v) return CERT_STATUSES[i].code;
  return 'pending';
}
function certStatusLabel_(code) {
  for (var i = 0; i < CERT_STATUSES.length; i++) if (CERT_STATUSES[i].code === code) return CERT_STATUSES[i].th;
  return CERT_STATUSES[0].th;
}
function normCertCode_(v) {
  var c = String(v || '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  return c.length === 12 ? c.slice(0, 4) + '-' + c.slice(4, 8) + '-' + c.slice(8) : '';
}
function certUrl_(code) { return CONFIG.siteUrl + '/?verify=' + code; }

function newCertCode_(certs) {
  var used = {};
  certs.rows.forEach(function (r) { used[String(r.code || '')] = 1; });
  for (var tries = 0; tries < 20; tries++) {
    var hex = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    var c = '';
    for (var i = 0; i < 12; i++) c += JOBNO_CHARS.charAt(parseInt(hex.substr(i * 4, 4), 16) % JOBNO_CHARS.length);
    c = c.slice(0, 4) + '-' + c.slice(4, 8) + '-' + c.slice(8);
    if (!used[c]) return c;
  }
  fail_('busy');
}

// The job's Certificates row (made the first time it is needed). No lock inside: callers hold it,
// or run from a status change. Returns the row, or null for jobs without certification.
function certRow_(r) {
  if (!isCertified_(r)) return null;
  var certs = table_(SHEETS.certs, CERT_COLS);
  var code = String(r.certCode || '').trim();
  if (code) {
    var hit = find_(certs, 'code', code);
    if (hit) return hit;
  } else {
    code = newCertCode_(certs);
    var jobs = table_(SHEETS.jobs, JOB_COLS);
    var jr = jobRow_(jobs, r.jobNo);
    updateRow_(jobs, jr, { certCode: code });
    r.certCode = code;
  }
  appendRow_(certs, {
    code: code, jobNo: String(r.jobNo), status: certStatusLabel_('pending'), docTitle: '',
    category: String(r.category || ''), langPair: String(r.langPair || ''), pages: r.pages === '' ? '' : r.pages,
    certifiedAt: '', certifier: CONFIG.certifier, createdAt: new Date(), note: ''
  });
  return find_(table_(SHEETS.certs, CERT_COLS), 'code', code);
}

// Keep the certificate in step with the job: delivered → certified (date = when the customer
// accepted it, else the delivery day); cancelled → withdrawn. A certificate the admin withdrew stays withdrawn.
function certSync_(r) {
  if (!isCertified_(r) || !ss_().getSheetByName(SHEETS.certs)) return;
  var c = certRow_(r);
  if (!c) return;
  var code = statusCode_(r.status), now = certStatusCode_(c.status);
  var changes = {};
  if (code === 'delivered' && now !== 'revoked') {
    changes.status = certStatusLabel_('valid');
    changes.certifiedAt = r.confirmedAt ? new Date(r.confirmedAt) : (r.deliveredAt ? new Date(r.deliveredAt) : new Date());
  } else if (code === 'cancelled') {
    changes.status = certStatusLabel_('revoked');
  }
  if (r.pages !== '' && r.pages != null && String(c.pages) !== String(r.pages)) changes.pages = r.pages;
  if (Object.keys(changes).length) updateRow_(table_(SHEETS.certs, CERT_COLS), find_(table_(SHEETS.certs, CERT_COLS), 'code', c.code), changes);
}

// Shown on the job page (customer: code + link; staff/admin: also the editable details)
function certInfo_(r, staff) {
  if (!isCertified_(r) || !ss_().getSheetByName(SHEETS.certs)) return null;
  var c = withLock_(function () { return certRow_(r); });
  if (!c) return null;
  var tz = ss_().getSpreadsheetTimeZone();
  var out = { code: String(c.code), url: certUrl_(String(c.code)), status: certStatusCode_(c.status), certifiedAt: day_(c.certifiedAt, tz) };
  if (staff) { out.docTitle = String(c.docTitle || ''); out.certifier = String(c.certifier || ''); }
  return out;
}

// Public lookup from the QR / the "Check a certification" page. One generic not_found;
// 300 misses an hour from everyone together pause lookups (codes have 31^12 combinations).
function verifyCert_(req) {
  var code = normCertCode_(req.code);
  if (!CERT_RE.test(code)) fail_('invalid_code');
  var cache = CacheService.getScriptCache();
  var misses = parseInt(cache.get('certmiss') || '0', 10);
  if (misses >= 300) fail_('rate_limited');
  var c = ss_().getSheetByName(SHEETS.certs) ? find_(table_(SHEETS.certs, CERT_COLS), 'code', code) : null;
  if (!c) { cache.put('certmiss', String(misses + 1), 3600); fail_('not_found'); }
  var tz = ss_().getSpreadsheetTimeZone();
  var st = certStatusCode_(c.status);
  return { ok: true, cert: {
    code: code, status: st, jobNo: String(c.jobNo || ''),
    certifiedAt: st === 'valid' ? day_(c.certifiedAt, tz) : '',
    docTitle: String(c.docTitle || ''), category: String(c.category || ''), langPair: String(c.langPair || ''),
    pages: c.pages === '' || c.pages == null ? null : Number(c.pages),
    certifier: String(c.certifier || CONFIG.certifier)
  } };
}

// Staff (their jobs): document title. Admin: also who certifies and the status (withdraw / restore).
function certUpdate_(req) {
  var me = need_(req, ['staff', 'admin']);
  var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), req.jobNo);
  if (me.role !== 'admin' && email_(r.assignee, true) !== me.email) fail_('not_found');
  if (!isCertified_(r)) fail_('not_found');
  var changes = {};
  if (req.docTitle !== undefined) changes.docTitle = text_(req.docTitle, 200);
  if (me.role === 'admin') {
    if (req.certifier !== undefined) changes.certifier = text_(req.certifier, 200) || CONFIG.certifier;
    if (req.status !== undefined) {
      if (['pending', 'valid', 'revoked'].indexOf(String(req.status)) === -1) fail_('invalid_choice');
      changes.status = certStatusLabel_(String(req.status));
      if (req.status === 'valid') {
        var c0 = certRow_(r);
        if (c0 && !c0.certifiedAt) changes.certifiedAt = r.confirmedAt ? new Date(r.confirmedAt) : new Date();
      }
    }
  }
  withLock_(function () {
    var c = certRow_(r);
    updateRow_(table_(SHEETS.certs, CERT_COLS), find_(table_(SHEETS.certs, CERT_COLS), 'code', c.code), changes);
  });
  note_(r, me.email, 'แก้ไขข้อมูลการรับรอง ' + Object.keys(changes).join(', '));
  return { ok: true, cert: certInfo_(jobRow_(table_(SHEETS.jobs, JOB_COLS), req.jobNo), true) };
}

/* ======================================================================
   "The translation is correct" link (from the delivery email)
   ====================================================================== */

function confirmToken_(jobNo) { return hash_(jobNo + '|confirm').slice(0, 32); }

function confirmUrl_(jobNo) {
  var base = ScriptApp.getService().getUrl();
  return base ? base + '?confirm=' + encodeURIComponent(jobNo) + '&t=' + confirmToken_(jobNo) : '';
}

// The customer confirms the translation is correct (job page, or the link in older emails).
// From "รอลูกค้าตรวจ" this also delivers the job. Civil jobs: delete-by moves to idRetentionDays.
function confirm_(jobNo) {
  var row = withLock_(function () {
    var jobs = table_(SHEETS.jobs, JOB_COLS);
    var r = find_(jobs, 'jobNo', jobNo);
    if (!r) return null;
    if (!r.confirmedAt) {
      var changes = { confirmedAt: new Date(), revisionRequest: '' };
      if (String(r.requiresId).toUpperCase() === 'TRUE') {
        var due = addDays_(new Date(), CONFIG.idRetentionDays);
        if (!r.deleteBy || new Date(r.deleteBy) > due) changes.deleteBy = due;
      }
      updateRow_(jobs, r, changes);
    }
    return r;
  });
  if (row && statusCode_(row.status) === 'review') setStatus_(row.jobNo, 'delivered', null);
  else if (row) { try { certSync_(row); } catch (err) { console.error('cert ' + jobNo + ': ' + err); } }
  return row;
}

function confirmPage_(jobNo, token) {
  jobNo = String(jobNo || '');
  var ok = token && String(token) === confirmToken_(jobNo);
  var msg;
  if (ok && confirm_(jobNo)) msg = 'ขอบคุณที่ยืนยัน งาน ' + jobNo + ' เรียบร้อยแล้ว<br>Thank you — job ' + jobNo + ' is confirmed.';
  if (!msg) msg = 'ลิงก์ไม่ถูกต้องหรือหมดอายุ<br>This link is not valid.';
  var good = msg.indexOf('ขอบคุณ') === 0;
  return HtmlService.createHtmlOutput(
    '<div style="font-family:Sarabun,Tahoma,Arial,sans-serif;max-width:520px;margin:40px auto;border-radius:16px;overflow:hidden;' +
    'box-shadow:0 12px 28px rgba(16,24,40,.12);border:1px solid #d9dee7;text-align:center;color:#1d2433;font-size:17px;line-height:1.7">' +
    '<img src="' + esc_(CONFIG.siteUrl) + '/img/email/header.jpg" alt="' + esc_(CONFIG.serviceName) + '" style="display:block;width:100%;height:auto;background:#01417b">' +
    '<div style="padding:28px 24px 30px"><div style="font-size:44px;line-height:1;color:' + (good ? '#0b6b2d' : '#b42318') + '">' + (good ? '✓' : '!') + '</div>' +
    '<p style="margin:12px 0 18px">' + msg.split('<br>').map(esc_).join('<br>') + '</p>' +
    '<a href="' + esc_(CONFIG.siteUrl) + '" target="_top" style="display:inline-block;padding:12px 28px;border-radius:999px;background:#01417b;color:#fff;' +
    'text-decoration:none;font-weight:700">' + esc_(CONFIG.siteUrl.replace(/^https:\/\//, '')) + '</a></div></div>'
  ).setTitle(CONFIG.serviceName).addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

/* ======================================================================
   Daily clean-up (time-driven trigger created by setup)
   Civil registration jobs: idRetentionDays after the customer confirms.
   Other jobs: retentionDays after delivery. Files go to the Drive bin,
   personal details are cleared; job number, dates and status stay.
   ====================================================================== */

function purgeDueJobs_() {
  var now = new Date();
  withLock_(function () {
    var jobs = table_(SHEETS.jobs, JOB_COLS);
    jobs.rows.forEach(function (r) {
      if (!r.jobNo || r.purgedAt || !r.deleteBy) return;
      if (new Date(r.deleteBy).getTime() > now.getTime()) return;
      var id = (String(r.folder || '').match(/folders\/([\w-]+)/) || [])[1];
      if (id) { try { DriveApp.getFolderById(id).setTrashed(true); } catch (e) { console.error('trash ' + r.jobNo + ': ' + e); } }
      updateRow_(jobs, r, {
        name: '', email: '', line: '', phone: '', address: '', nameSpelling: '', notes: '', folder: '',
        billName: '', billTaxId: '', billBranch: '', billAddress: '',
        purgedAt: now
      });
    });
  });
  try { vatWatch_(); } catch (e) { console.error('vatWatch_: ' + e); }   // Phase 8: once a day
}

function addDays_(d, n) { return new Date(d.getTime() + n * 86400000); }

function installTriggers_() {
  var have = ScriptApp.getProjectTriggers().map(function (t) { return t.getHandlerFunction(); });
  if (have.indexOf('onJobEdit') === -1) ScriptApp.newTrigger('onJobEdit').forSpreadsheet(ss_()).onEdit().create();
  if (have.indexOf('purgeDueJobs') === -1) ScriptApp.newTrigger('purgeDueJobs').timeBased().everyDays(1).atHour(3).create();
  if (have.indexOf('checkPayments') === -1) ScriptApp.newTrigger('checkPayments').timeBased().everyMinutes(15).create();
  if (have.indexOf('translatorChecks') === -1) ScriptApp.newTrigger('translatorChecks').timeBased().everyHours(1).create();
  // owner 2026-12-01: monthly summary of problem reports, 1st of the month
  if (have.indexOf('reportsDigest') === -1) ScriptApp.newTrigger('reportsDigest').timeBased().onMonthDay(1).atHour(8).create();
}

/* ======================================================================
   Sessions
   ====================================================================== */

function createSession_(email) {
  var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  var now = new Date();
  var sessions = table_(SHEETS.sessions, SESSION_COLS);
  // Tidy up: drop expired sign-ins
  deleteRows_(sessions, function (r) { return new Date(r.expiresAt).getTime() < now.getTime(); });
  sessions = table_(SHEETS.sessions, SESSION_COLS);
  appendRow_(sessions, {
    tokenHash: hash_(token),
    email: email,
    createdAt: now,
    expiresAt: new Date(now.getTime() + CONFIG.sessionDays * 86400000)
  });
  return token;
}

// Speed: a checked sign-in is remembered in CacheService for 10 minutes, so most calls skip
// reading the whole _sessions sheet. dropSessions_ forgets it when a sign-in ends.
function auth_(token) {
  token = String(token || '');
  if (!/^[0-9a-f]{64}$/.test(token)) fail_('session_expired');
  var hash = hash_(token);
  var cache = CacheService.getScriptCache();
  var hit = parse_(cache.get('sess:' + hash));
  if (hit && hit.email) {
    if (hit.exp < Date.now()) fail_('session_expired');
    return String(hit.email);
  }
  var s = find_(table_(SHEETS.sessions, SESSION_COLS), 'tokenHash', hash);
  var exp = s ? new Date(s.expiresAt).getTime() : 0;
  if (!s || !(exp > Date.now())) fail_('session_expired');
  cache.put('sess:' + hash, JSON.stringify({ email: String(s.email), exp: exp }), 600);
  return String(s.email);
}

// Delete sign-ins (rows of _sessions) and forget them in the cache
function dropSessions_(test) {
  var sessions = table_(SHEETS.sessions, SESSION_COLS);
  var cache = CacheService.getScriptCache();
  sessions.rows.forEach(function (r) { if (test(r)) cache.remove('sess:' + r.tokenHash); });
  deleteRows_(sessions, test);
}

/* ======================================================================
   Email
   ====================================================================== */

function sendCodeMail_(email, code, lang, kind) {
  var th = lang !== 'en';
  var W = {   // [subject TH, subject EN, line TH, line EN, title TH, title EN]
    backup: ['รหัสยืนยันอีเมลสำรอง', 'backup email code', 'รหัสยืนยันอีเมลสำรองของท่านคือ', 'Your code to confirm this backup email is', 'ยืนยันอีเมลสำรอง', 'Confirm your backup email'],
    reset:  ['รหัสตั้งรหัสผ่านใหม่', 'password reset code', 'รหัสสำหรับตั้งรหัสผ่านใหม่ของท่านคือ', 'Your code to set a new password is', 'ตั้งรหัสผ่านใหม่', 'Set a new password'],
    login:  ['รหัสเข้าสู่ระบบ', 'sign-in code', 'รหัสเข้าสู่ระบบของท่านคือ', 'Your sign-in code is', 'รหัสเข้าสู่ระบบของท่าน', 'Your sign-in code']
  }[kind || 'login'] || null;
  W = W || ['รหัสเข้าสู่ระบบ', 'sign-in code', 'รหัสเข้าสู่ระบบของท่านคือ', 'Your sign-in code is', 'รหัสเข้าสู่ระบบของท่าน', 'Your sign-in code'];
  var subject = th ? W[0] + ' ' + CONFIG.serviceName + ': ' + code : CONFIG.serviceName + ' ' + W[1] + ': ' + code;
  var lines = th
    ? [W[2], code, 'รหัสนี้ใช้ได้ ' + CONFIG.codeTtlMin + ' นาที และใช้ได้ครั้งเดียว',
       'หากท่านไม่ได้ขอรหัสนี้ โปรดเพิกเฉยต่ออีเมลฉบับนี้' + (kind === 'reset' ? ' รหัสผ่านเดิมยังใช้ได้ตามปกติ' : '') +
       ' ' + CONFIG.serviceName + ' จะไม่ขอรหัสนี้จากท่าน อย่าบอกรหัสนี้แก่ผู้ใด']
    : [W[3], code, 'It is valid for ' + CONFIG.codeTtlMin + ' minutes and can be used once.',
       'If you did not ask for this code, you can ignore this email.' + (kind === 'reset' ? ' Your current password still works.' : '') +
       ' ' + CONFIG.serviceName + ' will never ask you for this code. Do not share it with anyone.'];
  var html = mailLayout_({
    th: th,
    preheader: lines[0] + ' ' + code,
    title: th ? W[4] : W[5],
    intro: [esc_(lines[0]) + ':',
      '<span style="display:inline-block;margin:4px 0;padding:14px 26px;border-radius:12px;background:#eef2f8;border:1px dashed #b9c1ce;' +
      'font-size:34px;font-weight:700;letter-spacing:8px;color:#01417b;font-family:Consolas,Menlo,monospace">' + code + '</span>',
      esc_(lines[2])],
    small: esc_(lines[3])
  });
  MailApp.sendEmail({
    to: email,
    subject: subject,
    body: lines[0] + ' ' + code + '\n\n' + lines[2] + '\n' + lines[3] + '\n\n— ' + CONFIG.serviceName,
    htmlBody: html,
    name: CONFIG.serviceName
  });
}

/* ======================================================================
   Phase 6 — money (owner's decisions 2026-11-04 … 2026-11-09)
   Quote (admin, Quotes sheet) → the customer pays on Beam's hosted page (Payment Link: cards,
   PromptPay, wallets, banking apps, installments — whatever is on for the Beam account) → paid:
   Payments row, electronic receipt RC-<BE yy><CE yy>-00001, points, emails.

   Beam signs webhooks in a header that Apps Script cannot read, so a webhook is only a nudge:
   we always ask Beam (with our key) for the real state before recording anything. The customer's
   return from Beam and a 15-minute trigger (checkPayments) do the same check, so a payment is
   recorded even if a webhook never arrives. Recording is idempotent (one row per Beam chargeId).

   Script Properties: BEAM_MODE (test | live; test when empty), BEAM_MERCHANT_ID_TEST +
   BEAM_API_KEY_TEST (Playground), BEAM_MERCHANT_ID + BEAM_API_KEY (Production),
   BEAM_HOOK_SECRET (made by setup), RECEIPT_TAX_ID, RECEIPT_ADDRESS (+ optional RECEIPT_ADDRESS_EN for English receipts) (owner's personal data —
   never in the public repo), RECEIPT_SEQ_<yyyy> / RECEIPT_SEQ_TEST_<yyyy> (receipt counters).
   ====================================================================== */

var QUOTE_COLS = [
  ['jobNo', 'เลขที่งาน'],
  ['version', 'ฉบับที่'],
  ['status', 'สถานะ'],                     // ใช้งาน / ชำระแล้ว / มีฉบับใหม่แทน / หมดอายุ / ยกเลิก
  ['items', 'รายการ'],                     // one line per item: "รายละเอียด = จำนวนเงิน"
  ['subtotal', 'ยอดก่อนส่วนลด (บาท)'],
  ['discountName', 'ส่วนลดที่ใช้'],
  ['discountPercent', 'ส่วนลด (%)'],
  ['discount', 'ส่วนลด (บาท)'],
  ['total', 'ยอดตามใบเสนอราคา (บาท)'],
  ['validUntil', 'ใช้ได้ถึง'],
  ['note', 'หมายเหตุถึงลูกค้า'],
  ['createdAt', 'สร้างเมื่อ'],
  ['createdBy', 'สร้างโดย'],
  ['couponCode', 'โค้ดส่วนลด'],
  ['couponDiscount', 'ส่วนลดจากโค้ด (บาท)'],
  ['payAmount', 'ยอดที่ส่งชำระ (บาท)'],
  ['linkId', 'Beam ลิงก์ (ห้ามแก้)'],
  ['linkUrl', 'ลิงก์ชำระเงิน'],
  ['linkAt', 'สร้างลิงก์เมื่อ'],
  ['mode', 'โหมด']                         // ทดสอบ (Playground) / จริง
];
var QUOTE_STATUSES = [
  { code: 'active', th: 'ใช้งาน' },
  { code: 'paid', th: 'ชำระแล้ว' },
  { code: 'replaced', th: 'มีฉบับใหม่แทน' },
  { code: 'expired', th: 'หมดอายุ' },
  { code: 'cancelled', th: 'ยกเลิก' }
];
var PAY_COLS = [
  ['receiptNo', 'เลขที่ใบเสร็จ'],
  ['jobNo', 'เลขที่งาน'],
  ['version', 'ใบเสนอราคาฉบับที่'],
  ['paidAt', 'ชำระเมื่อ'],
  ['name', 'ชื่อลูกค้า'],
  ['email', 'อีเมล'],
  ['items', 'รายการ'],
  ['subtotal', 'ยอดก่อนส่วนลด (บาท)'],
  ['discountName', 'ส่วนลดที่ใช้'],
  ['discount', 'ส่วนลด (บาท)'],
  ['couponCode', 'โค้ดส่วนลด'],
  ['couponDiscount', 'ส่วนลดจากโค้ด (บาท)'],
  ['amount', 'ยอดชำระ (บาท)'],
  ['method', 'ช่องทาง'],
  ['fee', 'ค่าธรรมเนียม Beam (บาท)'],
  ['feeVat', 'VAT ค่าธรรมเนียม (บาท)'],
  ['net', 'ยอดสุทธิที่ได้รับ (บาท)'],
  ['member', 'สมาชิก'],
  ['points', 'แต้มที่ได้'],
  ['status', 'สถานะ'],                     // ชำระแล้ว / กำลังคืนเงิน / คืนเงินบางส่วน / คืนเงินแล้ว
  ['refundAmount', 'คืนเงิน (บาท)'],
  ['refundStatus', 'สถานะการคืนเงิน'],      // pending / succeeded / failed
  ['refundAt', 'คืนเงินเมื่อ'],
  ['refundReason', 'เหตุผลการคืนเงิน'],
  ['refundId', 'Beam refundId (ห้ามแก้)'],
  ['billName', 'ออกเอกสารในนาม (บริษัท)'],     // owner 2026-11-11: quotation + receipt in a company's name
  ['billTaxId', 'เลขผู้เสียภาษี (บริษัท)'],
  ['billBranch', 'สาขา (บริษัท)'],
  ['billAddress', 'ที่อยู่ออกเอกสาร (บริษัท)'],
  ['chargeId', 'Beam chargeId (ห้ามแก้)'],
  ['linkId', 'Beam ลิงก์ (ห้ามแก้)'],
  ['mode', 'โหมด']
];
var REWARD_COLS = [
  ['id', 'รหัส'],
  ['active', 'แสดง'],
  ['nameTh', 'ของสมนาคุณ (ไทย)'],
  ['nameEn', 'ของสมนาคุณ (EN)'],
  ['points', 'ใช้แต้ม'],
  ['stock', 'คงเหลือ (ว่าง = ไม่จำกัด)'],
  ['note', 'หมายเหตุ']
];
var REDEEM_COLS = [
  ['id', 'เลขที่คำขอ'],
  ['at', 'ขอเมื่อ'],
  ['email', 'อีเมล'],
  ['name', 'ชื่อ'],
  ['rewardId', 'รหัสของสมนาคุณ'],
  ['rewardName', 'ของสมนาคุณ'],
  ['points', 'ใช้แต้ม'],
  ['status', 'สถานะ'],                     // รอดำเนินการ / ส่งแล้ว / ยกเลิก
  ['note', 'ที่อยู่/หมายเหตุจากลูกค้า'],
  ['doneAt', 'ดำเนินการเมื่อ']
];
var REDEEM_STATUSES = [
  { code: 'requested', th: 'รอดำเนินการ' },
  { code: 'sent', th: 'ส่งแล้ว' },
  { code: 'cancelled', th: 'ยกเลิก' }
];
var PAY_METHOD_NAMES = {
  CARD: ['บัตรเครดิต/เดบิต', 'Credit/debit card'],
  CARD_INSTALLMENTS: ['ผ่อนชำระผ่านบัตร', 'Card instalments'],
  QR_PROMPT_PAY: ['QR พร้อมเพย์', 'PromptPay QR'],
  ALIPAY: ['Alipay', 'Alipay'], LINE_PAY: ['Rabbit LINE Pay', 'LINE Pay'], SHOPEE_PAY: ['ShopeePay', 'ShopeePay'],
  TRUE_MONEY: ['TrueMoney Wallet', 'TrueMoney Wallet'], WECHAT_PAY: ['WeChat Pay', 'WeChat Pay'],
  KPLUS: ['K PLUS', 'K PLUS'], MAKE: ['MAKE by KBank', 'MAKE by KBank'], SCB_EASY: ['SCB EASY', 'SCB EASY'],
  KRUNGSRI_APP: ['KMA กรุงศรี', 'Krungsri app'], BANGKOK_BANK_APP: ['Bangkok Bank', 'Bangkok Bank app'],
  KRUNGTHAI_NEXT: ['Krungthai NEXT', 'Krungthai NEXT'], SPAY_LATER: ['SPayLater', 'SPayLater']
};
function payMethodName_(code, th) {
  var n = PAY_METHOD_NAMES[String(code || '')];
  return n ? n[th ? 0 : 1] : String(code || '-');
}
function labelOf_(list, code) { for (var i = 0; i < list.length; i++) if (list[i].code === code) return list[i].th; return ''; }
function codeOf_(list, label, dflt) {
  var v = String(label || '').trim();
  for (var i = 0; i < list.length; i++) if (list[i].th === v || list[i].code === v) return list[i].code;
  return dflt;
}
function money_(v) { var n = Math.round((Number(v) || 0) * 100) / 100; return n > 0 ? n : 0; }
function satang_(v) { return Math.round(money_(v) * 100); }
function baht_(v, th) {
  var n = money_(v), s = n.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (th ? '' : 'THB ') + s + (th ? ' บาท' : '');
}
function today_() { return Utilities.formatDate(new Date(), ss_().getSpreadsheetTimeZone(), 'yyyy-MM-dd'); }
function dayPlus_(n) { return Utilities.formatDate(addDays_(new Date(), n), ss_().getSpreadsheetTimeZone(), 'yyyy-MM-dd'); }

/* ---------- Beam API ---------- */

function beamMode_() {
  return String(PropertiesService.getScriptProperties().getProperty('BEAM_MODE') || '').trim().toLowerCase() === 'live' ? 'live' : 'test';
}
function modeLabel_(mode) { return mode === 'live' ? 'จริง' : 'ทดสอบ'; }
function modeCode_(label) { return String(label || '').trim() === 'จริง' || label === 'live' ? 'live' : 'test'; }

function beamCfg_() {
  var p = PropertiesService.getScriptProperties(), mode = beamMode_();
  var id = String(p.getProperty(mode === 'live' ? 'BEAM_MERCHANT_ID' : 'BEAM_MERCHANT_ID_TEST') || '').trim();
  var key = String(p.getProperty(mode === 'live' ? 'BEAM_API_KEY' : 'BEAM_API_KEY_TEST') || '').trim();
  if (!id || !key) fail_('pay_not_ready');
  return { mode: mode, id: id, key: key,
           base: mode === 'live' ? 'https://api.beamcheckout.com' : 'https://playground.api.beamcheckout.com' };
}
// Run from the Apps Script editor (Run ▶ testBeam): checks the keys and that a payment link can be made.
// Prints Beam's own answers in the Execution log; never prints the API key. The test link (1 THB) is disabled at once.
function testBeam() {
  var c = beamCfg_();
  console.log('mode: ' + c.mode + ' · ' + c.base + ' · merchant ' + c.id.slice(0, 4) + '…' + ' · key length ' + c.key.length);
  var opt = { muteHttpExceptions: true, contentType: 'application/json',
              headers: { Authorization: 'Basic ' + Utilities.base64Encode(c.id + ':' + c.key) } };
  var r1 = UrlFetchApp.fetch(c.base + '/api/v1/payment-links/transcom-key-check', Object.assign({ method: 'get' }, opt));
  console.log('1) key check → HTTP ' + r1.getResponseCode() + ' ' + r1.getContentText().slice(0, 300) +
              (r1.getResponseCode() === 404 ? '   ✓ keys accepted' : r1.getResponseCode() === 401 ? '   ✗ wrong merchant ID / key, or a Playground key in live mode' : ''));
  // 2) one 1-THB test link per payment method group, each disabled at once
  var ok = [];
  PAY_GROUPS.forEach(function (g) {
    var body = { order: { currency: 'THB', netAmount: 100, description: CONFIG.serviceName + ' — test (disabled at once)', referenceId: 'TEST-LINK' },
                 collectPhoneNumber: false, linkSettings: linkSettings_([g]) };
    var r2 = UrlFetchApp.fetch(c.base + '/api/v1/payment-links', Object.assign({ method: 'post', payload: JSON.stringify(body) }, opt));
    var made = parse_(r2.getContentText());
    if (made && made.id) {
      UrlFetchApp.fetch(c.base + '/api/v1/payment-links/' + encodeURIComponent(made.id) + '/disable', Object.assign({ method: 'patch' }, opt));
      ok.push(g);
      console.log('2) ' + g + ' → ✓ works (test link disabled)');
    } else console.log('2) ' + g + ' → ✗ HTTP ' + r2.getResponseCode() + ' ' + r2.getContentText().slice(0, 300));
  });
  console.log('methods that work: ' + (ok.join(', ') || 'none') + '   · the website offers: ' + payGroups_().join(', '));
  console.log('last error seen by the website: ' + (PropertiesService.getScriptProperties().getProperty('BEAM_LAST_ERROR') || '-'));
}

function payReady_() { try { beamCfg_(); return true; } catch (e) { return false; } }

// One Beam call. Retries once on 429 / 5xx / network with the same idempotency key.
function beam_(method, path, body, idem) {
  var c = beamCfg_();
  var opt = { method: method, muteHttpExceptions: true, contentType: 'application/json',
              headers: { Authorization: 'Basic ' + Utilities.base64Encode(c.id + ':' + c.key) } };
  if (idem) opt.headers['x-beam-idempotency-key'] = idem;
  if (body) opt.payload = JSON.stringify(body);
  for (var attempt = 0; attempt < 2; attempt++) {
    var res = null;
    try { res = UrlFetchApp.fetch(c.base + path, opt); } catch (e) { console.error('beam ' + path + ': ' + e); }
    var code = res ? res.getResponseCode() : 0;
    if (code >= 200 && code < 300) return parse_(res.getContentText()) || {};
    var err = res ? parse_(res.getContentText()) : null;
    var ec = err && err.error && err.error.errorCode || '';
    if (code === 404) fail_('not_found');
    if (attempt === 0 && (!code || code === 429 || code >= 500)) { Utilities.sleep(1500); continue; }
    console.error('beam ' + method + ' ' + path + ' → ' + code + ' ' + ec + ' ' + (res ? res.getContentText().slice(0, 300) : ''));
    try {
      PropertiesService.getScriptProperties().setProperty('BEAM_LAST_ERROR', new Date().toISOString() + ' ' + method.toUpperCase() + ' ' + path.split('?')[0] +
        ' → HTTP ' + code + ' ' + ec + ' ' + (res ? res.getContentText().slice(0, 300) : 'no response'));
    } catch (e) { /* diagnostics only */ }
    var err2 = new Error(code === 401 ? 'pay_not_ready' : 'pay_failed');
    err2.code = code === 401 ? 'pay_not_ready' : 'pay_failed';
    err2.status = code; err2.beamCode = ec; err2.beamMessage = String(err && err.error && err.error.errorMessage || err && err.message || '');
    throw err2;
  }
}

// linkSettings for a list of groups (card, qrPromptPay, eWallets, mobileBanking, cardInstallments, buyNowPayLater)
var PAY_GROUPS = ['card', 'qrPromptPay', 'eWallets', 'mobileBanking', 'cardInstallments', 'buyNowPayLater'];
function linkSettings_(groups) {
  var out = {};
  PAY_GROUPS.forEach(function (g) {
    var on = groups.indexOf(g) > -1;
    out[g] = { isEnabled: on };
    if (g === 'cardInstallments') ['installments3m', 'installments4m', 'installments6m', 'installments10m'].forEach(function (m) { out[g][m] = { isEnabled: on }; });
  });
  return out;
}
function payGroups_() {
  var raw = String(PropertiesService.getScriptProperties().getProperty('BEAM_METHODS') || '').trim();
  var list = raw ? raw.split(/[,\s]+/) : CONFIG.payMethods;
  list = list.filter(function (g) { return PAY_GROUPS.indexOf(g) > -1; });
  return list.length ? list : ['card', 'qrPromptPay'];
}
// Create a payment link; if Beam refuses the method list (a method not open on the account), try fewer methods
function createLink_(body) {
  var tries = [payGroups_(), ['card', 'qrPromptPay'], ['qrPromptPay'], ['card']], seen = {}, last = null;
  for (var i = 0; i < tries.length; i++) {
    var key = tries[i].join(',');
    if (seen[key]) continue;
    seen[key] = true;
    body.linkSettings = linkSettings_(tries[i]);
    try { return beam_('post', '/api/v1/payment-links', body, Utilities.getUuid()); }
    catch (e) {
      last = e;
      if (e.status !== 400) throw e;              // only a validation error is worth retrying with fewer methods
    }
  }
  throw last;
}

/* ---------- tokens: links in emails work without signing in ---------- */

function payToken_(jobNo) { return hash_(String(jobNo).toUpperCase() + '|pay').slice(0, 32); }
function payUrl_(jobNo) { return CONFIG.siteUrl + '/?pay=' + encodeURIComponent(jobNo) + '&t=' + payToken_(jobNo); }
function receiptToken_(no) { return hash_(String(no) + '|receipt').slice(0, 32); }
function receiptUrl_(no) { return CONFIG.siteUrl + '/?receipt=' + encodeURIComponent(no) + '&t=' + receiptToken_(no); }
function checkToken_(want, got) {
  if (!/^[0-9a-f]{32}$/.test(String(got || '')) || want !== String(got)) fail_('not_found');
}

/* ---------- quotes ---------- */

function parseItems_(text) {
  return String(text || '').split('\n').map(function (line) {
    var at = line.lastIndexOf(' = ');
    if (at < 0) return null;
    return { text: line.slice(0, at).trim(), amount: money_(String(line.slice(at + 3)).replace(/,/g, '')) };
  }).filter(function (x) { return x && x.text; });
}
function itemsText_(items) {
  return items.map(function (it) { return it.text.replace(/ = /g, ' - ') + ' = ' + money_(it.amount).toFixed(2); }).join('\n');
}

function quoteObj_(r, tz) {
  return {
    jobNo: String(r.jobNo || '').toUpperCase(),
    version: Number(r.version) || 1,
    status: codeOf_(QUOTE_STATUSES, r.status, 'active'),
    items: parseItems_(r.items),
    subtotal: money_(r.subtotal),
    discountName: String(r.discountName || ''),
    discountPercent: Number(r.discountPercent) || 0,
    discount: money_(r.discount),
    total: money_(r.total),
    validUntil: day_(r.validUntil, tz),
    note: String(r.note || ''),
    createdAt: day_(r.createdAt, tz),
    couponCode: String(r.couponCode || ''),
    couponDiscount: money_(r.couponDiscount),
    payAmount: money_(r.payAmount),
    linkId: String(r.linkId || ''),
    linkUrl: String(r.linkUrl || ''),
    mode: modeCode_(r.mode)
  };
}
function quotesOf_(jobNo) {
  jobNo = String(jobNo || '').toUpperCase();
  var tz = ss_().getSpreadsheetTimeZone();
  return rowsIfSheet_(SHEETS.quotes, QUOTE_COLS).filter(function (r) { return String(r.jobNo || '').toUpperCase() === jobNo; })
    .map(function (r) { return quoteObj_(r, tz); }).sort(function (a, b) { return b.version - a.version; });
}
// The quote the customer can pay now (null if none, or out of date)
function openQuote_(jobNo) {
  var q = quotesOf_(jobNo).filter(function (x) { return x.status === 'active'; })[0];
  return q && (!q.validUntil || q.validUntil >= today_()) ? q : null;
}

// Best discount for this customer: membership level vs Discounts sheet (customer type / spend) — the higher wins
function bestDiscount_(email) {
  email = email_(email, true);
  var u = email ? find_(table_(SHEETS.users, USER_COLS), 'email', email) : null;
  var best = { name: '', percent: 0 };
  function offer(name, pct) { if (pct > best.percent) best = { name: name, percent: pct }; }
  if (!u) return best;                                             // membership offers are for members only
  var m = memberInfo_(email, u);
  if (m.tier) offer('สมาชิก ' + m.tier.name, m.tier.percent);
  var type = typeCode_(u.customerType), spend = m.lifetimeSpend;
  discountRows_().forEach(function (d) {
    if (!d.active || !d.percent) return;
    if (d.kind === 'type' && d.code === type) offer(d.nameTh || typeLabel_(type), d.percent);
    if (d.kind === 'tier' && spend >= d.minSpend) offer(d.nameTh || d.code, d.percent);
  });
  return best;
}

// Admin: the form's starting values (suggested discount) and the job's quotes and payments
function moneyFor_(r) {
  var jobNo = String(r.jobNo).toUpperCase();
  return {
    quotes: quotesOf_(jobNo),
    payments: paymentsOf_(function (p) { return String(p.jobNo).toUpperCase() === jobNo; }),
    suggested: bestDiscount_(r.email),
    payUrl: payUrl_(jobNo),
    payReady: payReady_(),
    mode: beamMode_(),
    quoteDays: CONFIG.quoteDays
  };
}

function adminSaveQuote_(req) {
  var me = need_(req, ['admin']);
  var jobNo = String(req.jobNo || '').trim().toUpperCase();
  var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), jobNo);
  var code = statusCode_(r.status);
  if (['received', 'quoted'].indexOf(code) === -1) fail_('quote_locked');
  if (!email_(r.email, true)) fail_('not_found');
  var items = (req.items || []).slice(0, 15).map(function (it) {
    var text = text_(it && it.text, 160), amount = Number(it && it.amount);
    if (!text || !(amount >= 0) || amount > 10000000) fail_('invalid_number');
    return { text: text, amount: money_(amount) };
  });
  if (!items.length) fail_('quote_empty');
  var subtotal = money_(items.reduce(function (s, it) { return s + it.amount; }, 0));
  var pct = Number(req.discountPercent || 0);
  if (!(pct >= 0 && pct <= 100)) fail_('invalid_number');
  var discount = money_(subtotal * pct / 100), total = money_(subtotal - discount);
  if (!(total >= 1)) fail_('quote_too_small');                     // Beam needs at least 1 baht
  var days = Math.max(1, Math.min(60, parseInt(req.days || CONFIG.quoteDays, 10) || CONFIG.quoteDays));
  var old = [];
  withLock_(function () {
    var t = table_(SHEETS.quotes, QUOTE_COLS), version = 1;
    t.rows.forEach(function (q) {
      if (String(q.jobNo || '').toUpperCase() !== jobNo) return;
      version = Math.max(version, (Number(q.version) || 0) + 1);
      if (codeOf_(QUOTE_STATUSES, q.status, 'active') === 'active') {
        if (q.linkId) old.push(String(q.linkId));
        updateRow_(t, q, { status: labelOf_(QUOTE_STATUSES, 'replaced') });
      }
    });
    appendRow_(t, {
      jobNo: jobNo, version: version, status: labelOf_(QUOTE_STATUSES, 'active'), items: itemsText_(items),
      subtotal: subtotal, discountName: pct ? (text_(req.discountName, 80) || 'ส่วนลด') : '', discountPercent: pct,
      discount: discount, total: total, validUntil: dayPlus_(days), note: text_(req.note, 600),
      createdAt: new Date(), createdBy: me.email, mode: modeLabel_(beamMode_())
    });
  });
  old.forEach(disableLink_);
  if (code !== 'quoted') setStatus_(jobNo, 'quoted', me.email);    // emails the quote (sendStatusMail_)
  else {
    note_(r, me.email, 'ออกใบเสนอราคาฉบับใหม่');
    try { sendStatusMail_(r, 'quoted'); } catch (e) { console.error('quote mail ' + jobNo + ': ' + e); }
  }
  return adminJob_({ token: req.token, jobNo: jobNo });
}

function adminCancelQuote_(req) {
  var me = need_(req, ['admin']);
  var jobNo = String(req.jobNo || '').trim().toUpperCase();
  var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), jobNo);
  var links = [];
  withLock_(function () {
    var t = table_(SHEETS.quotes, QUOTE_COLS);
    t.rows.forEach(function (q) {
      if (String(q.jobNo || '').toUpperCase() === jobNo && codeOf_(QUOTE_STATUSES, q.status, 'active') === 'active') {
        if (q.linkId) links.push(String(q.linkId));
        updateRow_(t, q, { status: labelOf_(QUOTE_STATUSES, 'cancelled') });
      }
    });
  });
  links.forEach(disableLink_);
  note_(r, me.email, 'ยกเลิกใบเสนอราคา');
  return adminJob_({ token: req.token, jobNo: jobNo });
}

function disableLink_(linkId) {
  if (!linkId || !payReady_()) return;
  try { beam_('patch', '/api/v1/payment-links/' + encodeURIComponent(linkId) + '/disable', null, Utilities.getUuid()); }
  catch (e) { /* already paid / expired / disabled */ }
}

/* ---------- paying (public: job number + token from the email or the account page) ---------- */

// Shop details on receipts and quotation documents (tax ID + address from Script Properties)
function sellerInfo_() {
  var props = PropertiesService.getScriptProperties();
  return { name: CONFIG.sellerName, owner: CONFIG.sellerOwner,
           taxId: String(props.getProperty('RECEIPT_TAX_ID') || ''), address: String(props.getProperty('RECEIPT_ADDRESS') || ''),
           addressEn: String(props.getProperty('RECEIPT_ADDRESS_EN') || ''),
           phone: CONFIG.contactPhone, email: CONFIG.contactEmail, web: CONFIG.siteUrl.replace(/^https:\/\//, '') };
}

function payView_(jobNo) {
  var tz = ss_().getSpreadsheetTimeZone();
  var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), jobNo);
  var all = quotesOf_(jobNo), q = openQuote_(jobNo);
  var last = all[0] || null;
  var paid = paymentsOf_(function (p) { return String(p.jobNo).toUpperCase() === String(jobNo).toUpperCase(); });
  var email = email_(r.email, true);
  var isMember = !!(email && find_(table_(SHEETS.users, USER_COLS), 'email', email));
  return {
    jobNo: String(r.jobNo).toUpperCase(),
    status: statusCode_(r.status),
    category: String(r.category || ''), langPair: String(r.langPair || ''),
    pages: r.pages === '' || r.pages == null ? null : Number(r.pages),
    name: String(r.name || ''),
    email: email,
    bill: billOf_(r),
    seller: sellerInfo_(),               // for the printable quotation (owner's request 2026-11-10: companies need a document)
    payUrl: payUrl_(jobNo),
    quote: q || (last && last.status !== 'active' ? last : null),
    canPay: !!q && statusCode_(r.status) === 'quoted' && !paid.length,
    expired: !!(last && last.status === 'active' && !q) || !!(last && last.status === 'expired'),
    payments: paid,
    member: isMember,
    mode: beamMode_(),
    ready: payReady_(),
    today: day_(new Date(), tz)
  };
}

function payInfo_(req) {
  var jobNo = String(req.jobNo || '').trim().toUpperCase();
  checkToken_(payToken_(jobNo), req.t);
  return { ok: true, pay: payView_(jobNo) };
}

// Price after a discount code (members only codes need the job's email to have an account)
function withCoupon_(q, code, email, isMember) {
  var out = { couponCode: '', couponDiscount: 0, discount: q.discount, amount: q.total };
  code = String(code || '').trim().toUpperCase();
  if (!code) return out;
  var c = evalCoupon_(code, email, q.subtotal);
  var row = rowsIfSheet_(SHEETS.coupons, COUPON_COLS).filter(function (x) { return String(x.code || '').toUpperCase() === code; })[0];
  if (row && active_({ active: row.membersOnly }) && !isMember) fail_('coupon_sign_in');
  var stack = row ? active_({ active: row.stackable }) : false;
  var base = stack ? q.total : q.subtotal;
  var cd = c.kind === 'percent' ? base * c.value / 100 : c.value;
  if (c.kind === 'percent' && c.maxDiscount) cd = Math.min(cd, c.maxDiscount);
  cd = money_(Math.min(cd, base - 1));
  if (stack) return { couponCode: code, couponDiscount: cd, discount: q.discount, amount: money_(q.total - cd) };
  // not combinable with the member/customer discount: the customer gets the bigger of the two
  if (cd <= q.discount) fail_('coupon_lower');
  return { couponCode: code, couponDiscount: cd, discount: 0, amount: money_(q.subtotal - cd) };
}

function payStart_(req) {
  var jobNo = String(req.jobNo || '').trim().toUpperCase();
  checkToken_(payToken_(jobNo), req.t);
  var cache = CacheService.getScriptCache(), key = 'paystart:' + jobNo;
  var n = parseInt(cache.get(key) || '0', 10);
  if (n >= 20) fail_('rate_limited');
  cache.put(key, String(n + 1), 3600);
  var v = payView_(jobNo);
  if (v.payments.length) return { ok: true, paid: true, pay: v };
  if (!v.canPay) fail_(v.expired ? 'quote_expired' : 'quote_none');
  var cfg = beamCfg_();
  var q = v.quote;
  var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), jobNo);
  var price = withCoupon_(q, req.coupon, email_(r.email, true), v.member);
  // Same price and an unpaid link from the same mode: send the customer back to it
  if (q.linkId && q.mode === cfg.mode && q.payAmount === price.amount && q.couponCode === price.couponCode) {
    var link = null;
    try { link = beam_('get', '/api/v1/payment-links/' + encodeURIComponent(q.linkId)); } catch (e) { link = null; }
    if (link && link.status === 'ACTIVE' && link.url) return { ok: true, url: link.url };
    if (link && link.status === 'PAID') { syncLink_(q.linkId); return { ok: true, paid: true, pay: payView_(jobNo) }; }
  }
  if (q.linkId && q.mode === cfg.mode) disableLink_(q.linkId);
  var back = CONFIG.siteUrl + '/?pay=' + encodeURIComponent(jobNo) + '&t=' + payToken_(jobNo);
  var made = createLink_({
    order: {
      currency: 'THB',
      netAmount: satang_(price.amount),
      description: CONFIG.serviceName + ' ' + jobNo + ' — ' + categoryName_(r.category, true),
      referenceId: jobNo,
      internalNote: 'quote v' + q.version
    },
    redirectUrl: back + '&back=1',
    cancelUrl: back + '&cancelled=1',
    expiresAt: new Date(q.validUntil + 'T23:59:59+07:00').toISOString(),
    collectPhoneNumber: false
  });
  if (!made || !made.id || !made.url) fail_('pay_failed');
  withLock_(function () {
    var t = table_(SHEETS.quotes, QUOTE_COLS);
    var row = t.rows.filter(function (x) { return String(x.jobNo || '').toUpperCase() === jobNo && Number(x.version) === q.version; })[0];
    if (row) updateRow_(t, row, { couponCode: price.couponCode, couponDiscount: price.couponDiscount, payAmount: price.amount,
                                  linkId: String(made.id), linkUrl: String(made.url), linkAt: new Date(), mode: modeLabel_(cfg.mode) });
  });
  return { ok: true, url: String(made.url) };
}

// The pay page shows the price with a discount code before the customer pays
function payPrice_(req) {
  var jobNo = String(req.jobNo || '').trim().toUpperCase();
  checkToken_(payToken_(jobNo), req.t);
  var cache = CacheService.getScriptCache(), key = 'payprice:' + jobNo;
  var n = parseInt(cache.get(key) || '0', 10);
  if (n >= 30) fail_('rate_limited');                // stops guessing codes
  cache.put(key, String(n + 1), 3600);
  var v = payView_(jobNo);
  if (!v.canPay) fail_(v.expired ? 'quote_expired' : 'quote_none');
  var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), jobNo);
  return { ok: true, price: withCoupon_(v.quote, req.coupon, email_(r.email, true), v.member) };
}

// Customer is back from Beam (or presses "check again"): ask Beam, record if paid
function payCheck_(req) {
  var jobNo = String(req.jobNo || '').trim().toUpperCase();
  checkToken_(payToken_(jobNo), req.t);
  var cache = CacheService.getScriptCache(), key = 'paycheck:' + jobNo;
  var n = parseInt(cache.get(key) || '0', 10);
  if (n < 60) {
    cache.put(key, String(n + 1), 3600);
    var q = quotesOf_(jobNo).filter(function (x) { return x.linkId && x.mode === beamMode_() && x.status === 'active'; })[0];
    var failure = '';
    if (q && payReady_()) {
      try {
        if (!syncLink_(q.linkId)) {
          // not paid: tell the customer why the last attempt failed (card declined, not enough money…)
          var list = beam_('get', '/api/v1/charges?source_in=PAYMENT_LINK&sourceId=' + encodeURIComponent(q.linkId) + '&limit=5');
          var charges = (list && (list.data || list.charges || list.items)) || [];
          charges.sort(function (a, b) { return String(b.createdAt || '').localeCompare(String(a.createdAt || '')); });
          var last = charges[0];
          if (last && last.status === 'FAILED') failure = String(last.failureCode || 'CH_PROCESSING_FAILED');
        }
      } catch (e) { console.error('paycheck ' + jobNo + ': ' + e); }
    }
    var v = payView_(jobNo);
    if (failure && !v.payments.length) v.failure = failure;
    return { ok: true, pay: v };
  }
  return { ok: true, pay: payView_(jobNo) };
}

/* ---------- Beam → us ---------- */

// Webhook URL registered in Beam Lighthouse: <web app URL>?hook=<BEAM_HOOK_SECRET>
function beamHook_(e) {
  var secret = String(PropertiesService.getScriptProperties().getProperty('BEAM_HOOK_SECRET') || '');
  if (!secret || String(e.parameter.hook) !== secret) return { ok: false };
  var b = parse_(e.postData && e.postData.contents) || {};
  try {
    if (b.paymentLinkId) syncLink_(String(b.paymentLinkId));
    else if (b.transactionId) syncFees_(String(b.transactionId), b.transactionType);
    else if (b.refundId) syncRefund_(String(b.refundId));
    else if (b.chargeId && b.source === 'PAYMENT_LINK' && b.sourceId) syncLink_(String(b.sourceId));
  } catch (err) { console.error('hook: ' + (err && err.stack || err)); }
  return { ok: true };                       // always 2xx: the real state is fetched, retries add nothing
}

// Ask Beam about a payment link; if it is paid, record the payment (once)
function syncLink_(linkId) {
  var q = rowsIfSheet_(SHEETS.quotes, QUOTE_COLS).filter(function (x) { return String(x.linkId) === String(linkId); })[0];
  if (!q) return null;                        // not ours (or an old test link)
  var link = beam_('get', '/api/v1/payment-links/' + encodeURIComponent(linkId));
  if (!link || link.status !== 'PAID') return null;
  var list = beam_('get', '/api/v1/charges?source_in=PAYMENT_LINK&sourceId=' + encodeURIComponent(linkId) + '&limit=20');
  var charges = (list && (list.data || list.charges || list.items)) || (Array.isArray(list) ? list : []);
  var ch = charges.filter(function (c) { return c && c.status === 'SUCCEEDED'; })[0];
  if (!ch) return null;
  return recordPayment_(quoteObj_(q, ss_().getSpreadsheetTimeZone()), ch, linkId);
}

function nextReceiptNo_(mode, when) {
  var tz = ss_().getSpreadsheetTimeZone();
  var ce = Number(Utilities.formatDate(when, tz, 'yyyy')), be = ce + 543;
  var props = PropertiesService.getScriptProperties();
  var key = 'RECEIPT_SEQ_' + (mode === 'live' ? '' : 'TEST_') + ce;
  var n = (parseInt(props.getProperty(key) || '0', 10) || 0) + 1;
  props.setProperty(key, String(n));
  var no = 'RC-' + String(be).slice(-2) + String(ce).slice(-2) + '-' + ('0000' + n).slice(-5);
  return mode === 'live' ? no : 'TEST-' + no;
}

function recordPayment_(q, ch, linkId) {
  var jobNo = q.jobNo, made = null;
  withLock_(function () {
    var pays = table_(SHEETS.payments, PAY_COLS);
    if (pays.rows.some(function (p) { return String(p.chargeId) === String(ch.chargeId); })) return;
    var jobs = table_(SHEETS.jobs, JOB_COLS), r = jobRow_(jobs, jobNo);
    var email = email_(r.email, true);
    var isMember = !!(email && find_(table_(SHEETS.users, USER_COLS), 'email', email));
    var paidAt = ch.transactionTime ? new Date(ch.transactionTime) : new Date();
    if (isNaN(paidAt)) paidAt = new Date();
    var amount = money_((Number(ch.amount) || 0) / 100);
    if (Math.abs(amount - q.payAmount) > 0.009) console.error('amount differs ' + jobNo + ': beam ' + amount + ' quote ' + q.payAmount);
    var mode = q.mode;
    var no = nextReceiptNo_(mode, paidAt);
    // a code that can't be combined replaced the member/customer discount (see withCoupon_)
    var keepDiscount = !q.couponCode || Math.abs(q.payAmount - money_(q.total - q.couponDiscount)) < 0.01;
    made = {
      receiptNo: no, jobNo: jobNo, version: q.version, paidAt: paidAt, name: String(r.name || ''), email: email,
      items: itemsText_(q.items), subtotal: q.subtotal, discountName: keepDiscount ? q.discountName : '',
      discount: keepDiscount ? q.discount : 0, couponCode: q.couponCode, couponDiscount: q.couponDiscount,
      amount: amount, method: String(ch.paymentMethod && ch.paymentMethod.paymentMethodType || ''),
      member: isMember, points: isMember ? Math.floor(amount / CONFIG.bahtPerPoint) : 0,
      status: 'ชำระแล้ว', chargeId: String(ch.chargeId), linkId: String(linkId), mode: modeLabel_(mode),
      // kept with the payment: receipts outlive the job's personal data (purgeDueJobs)
      billName: String(r.billName || ''), billTaxId: keepText_(taxId_(r.billTaxId)), billBranch: keepText_(plainText_(r.billBranch)), billAddress: String(r.billAddress || '')
    };
    appendRow_(pays, made);
    var t = table_(SHEETS.quotes, QUOTE_COLS);
    t.rows.forEach(function (x) {
      if (String(x.jobNo || '').toUpperCase() === jobNo && Number(x.version) === q.version) updateRow_(t, x, { status: labelOf_(QUOTE_STATUSES, 'paid') });
    });
    if (q.couponCode) appendRow_(table_(SHEETS.couponUses, COUPON_USE_COLS),
      { code: q.couponCode, email: email, jobNo: jobNo, discount: q.couponDiscount, at: paidAt });
  });
  if (!made) return null;
  var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), jobNo);
  if (['received', 'quoted'].indexOf(statusCode_(r.status)) > -1) setStatus_(jobNo, 'paid', null);
  note_(r, 'system', 'ชำระเงินแล้ว ' + baht_(made.amount, true) + ' (' + payMethodName_(made.method, true) + ') ใบเสร็จ ' + made.receiptNo);
  try { sendReceiptMail_(made, r); } catch (e) { console.error('receipt mail ' + jobNo + ': ' + e); }
  try { syncFees_(made.chargeId, 'PAYMENT'); } catch (e) { /* the transaction may not exist yet; the trigger tries again */ }
  return made;
}

// Beam's fee and what the shop actually receives (Transactions API)
function syncFees_(transactionId, type) {
  if (/^re_/.test(transactionId) || type === 'REFUND' || type === 'VOID') return;
  var tx = beam_('get', '/api/v1/transactions/' + encodeURIComponent(transactionId));
  if (!tx || tx.transactionType && tx.transactionType !== 'PAYMENT') return;
  withLock_(function () {
    var pays = table_(SHEETS.payments, PAY_COLS);
    var p = pays.rows.filter(function (x) { return String(x.chargeId) === String(transactionId); })[0];
    if (p) updateRow_(pays, p, { fee: money_((tx.feeAmount || 0) / 100), feeVat: money_((tx.vatAmount || 0) / 100),
                                  net: money_((tx.netAmount || 0) / 100) });
  });
}

/* ---------- payments ---------- */

function payStatusCode_(p) {
  var rs = String(p.refundStatus || ''), ra = money_(p.refundAmount);
  if (rs === 'pending') return 'refunding';
  if (rs === 'succeeded') return ra >= money_(p.amount) ? 'refunded' : 'partRefunded';
  return 'paid';
}
var PAY_STATUS_TH = { paid: 'ชำระแล้ว', refunding: 'กำลังคืนเงิน', partRefunded: 'คืนเงินบางส่วน', refunded: 'คืนเงินแล้ว' };

function payObj_(p, tz, admin) {
  var o = {
    receiptNo: String(p.receiptNo || ''), jobNo: String(p.jobNo || ''), paidAt: iso_(p.paidAt), paidDay: day_(p.paidAt, tz),
    amount: money_(p.amount), method: String(p.method || ''), status: payStatusCode_(p),
    refundAmount: String(p.refundStatus) === 'succeeded' || String(p.refundStatus) === 'pending' ? money_(p.refundAmount) : 0,
    refundStatus: String(p.refundStatus || ''), refundDay: day_(p.refundAt, tz),
    points: Number(p.points) || 0, mode: modeCode_(p.mode),
    receiptUrl: p.receiptNo ? receiptUrl_(p.receiptNo) : ''
  };
  if (admin) {
    o.name = String(p.name || ''); o.email = String(p.email || '');
    o.fee = p.fee === '' || p.fee == null ? null : money_(p.fee);
    o.feeVat = p.feeVat === '' || p.feeVat == null ? null : money_(p.feeVat);
    o.net = p.net === '' || p.net == null ? null : money_(p.net);
    o.refundReason = String(p.refundReason || '');
    o.couponCode = String(p.couponCode || '');
  }
  return o;
}
function paymentsOf_(test, admin) {
  var tz = ss_().getSpreadsheetTimeZone();
  return rowsIfSheet_(SHEETS.payments, PAY_COLS).filter(function (p) { return p.receiptNo && test(p); })
    .map(function (p) { return payObj_(p, tz, admin); })
    .sort(function (a, b) { return b.paidAt.localeCompare(a.paidAt); });
}

function myPayments_(req) {
  var me = need_(req, ['customer', 'staff', 'admin']);
  var tz = ss_().getSpreadsheetTimeZone(), today = today_();
  var mine = {}, jobStatus = {};
  rowsIfSheet_(SHEETS.jobs, JOB_COLS).forEach(function (r) {
    if (r.jobNo && String(r.status || '').trim() && email_(r.email, true) === me.email) {
      mine[String(r.jobNo).toUpperCase()] = true;
      jobStatus[String(r.jobNo).toUpperCase()] = statusCode_(r.status);
    }
  });
  var latest = {};
  rowsIfSheet_(SHEETS.quotes, QUOTE_COLS).forEach(function (r) {
    var q = quoteObj_(r, tz);
    if (!mine[q.jobNo]) return;
    if (!latest[q.jobNo] || q.version > latest[q.jobNo].version) latest[q.jobNo] = q;
  });
  var quotes = Object.keys(latest).map(function (k) {
    var q = latest[k];
    var open = q.status === 'active' && (!q.validUntil || q.validUntil >= today) && jobStatus[k] === 'quoted';
    return { jobNo: k, version: q.version, total: q.total, validUntil: q.validUntil, createdAt: q.createdAt,
             status: q.status === 'active' && !open && q.validUntil && q.validUntil < today ? 'expired' : q.status,
             canPay: open, t: payToken_(k) };
  }).sort(function (a, b) { return (b.createdAt || '').localeCompare(a.createdAt || ''); });
  return { ok: true, payments: paymentsOf_(function (p) { return email_(p.email, true) === me.email; }),
           quotes: quotes, membership: membershipView_(me.email) };
}

function adminPayments_(req) {
  var me = need_(req, ACC_READ);
  var mode = req.mode === 'test' ? 'test' : req.mode === 'live' ? 'live' : beamMode_();
  var list = paymentsOf_(function (p) { return modeCode_(p.mode) === mode; }, true);
  var secret = PropertiesService.getScriptProperties().getProperty('BEAM_HOOK_SECRET') || '';
  var url = '';
  try { url = ScriptApp.getService().getUrl() || ''; } catch (e) { url = ''; }
  var sum = { count: 0, gross: 0, fee: 0, net: 0, refunded: 0 }, month = today_().slice(0, 7);
  list.forEach(function (p) {
    if (p.paidDay.slice(0, 7) !== month) return;
    sum.count++; sum.gross = money_(sum.gross + p.amount); sum.refunded = money_(sum.refunded + (p.status === 'refunding' ? 0 : p.refundAmount));
    sum.fee = money_(sum.fee + (p.fee || 0) + (p.feeVat || 0)); sum.net = money_(sum.net + (p.net || 0));
  });
  return { ok: true, payments: list.slice(0, 500), mode: mode, current: beamMode_(), ready: payReady_(), month: sum,
           hookUrl: me.role === 'admin' && url && secret ? url + '?hook=' + secret : '' };
}

/* ---------- refunds (admin) ---------- */

function adminRefund_(req) {
  var me = need_(req, ['admin']);
  var no = String(req.receiptNo || '').trim();
  var reason = text_(req.reason, 400);
  var p = rowsIfSheet_(SHEETS.payments, PAY_COLS).filter(function (x) { return String(x.receiptNo) === no; })[0];
  if (!p) fail_('not_found');
  if (modeCode_(p.mode) !== beamMode_()) fail_('pay_mode');
  if (String(p.refundStatus) === 'pending' || String(p.refundStatus) === 'succeeded') fail_('refund_exists');
  var paid = money_(p.amount);
  var amount = req.amount === '' || req.amount == null ? paid : money_(req.amount);
  if (!(amount > 0) || amount > paid) fail_('invalid_number');
  if (amount < paid && String(p.method) !== 'CARD') fail_('refund_full_only');   // Beam: partial refunds are card only
  var res = beam_('post', '/api/v1/refunds', { chargeId: String(p.chargeId), amount: satang_(amount), reason: reason || 'refund' }, Utilities.getUuid());
  if (!res || !res.refundId) fail_('pay_failed');
  withLock_(function () {
    var pays = table_(SHEETS.payments, PAY_COLS);
    var row = pays.rows.filter(function (x) { return String(x.receiptNo) === no; })[0];
    updateRow_(pays, row, { refundId: String(res.refundId), refundAmount: amount, refundStatus: 'pending', refundReason: reason,
                            status: PAY_STATUS_TH.refunding });
  });
  var jobs = table_(SHEETS.jobs, JOB_COLS);
  try { note_(jobRow_(jobs, p.jobNo), me.email, 'ขอคืนเงิน ' + baht_(amount, true) + ' ใบเสร็จ ' + no + (reason ? ' — ' + reason : '')); } catch (e) { /* job purged */ }
  accLog_(me.email, 'refund', no, 'ขอคืนเงิน ' + baht_(amount, true) + (reason ? ' — ' + reason : ''));
  try { syncRefund_(String(res.refundId)); } catch (e) { /* the webhook or the trigger finishes it */ }
  return { ok: true, payments: paymentsOf_(function (x) { return String(x.jobNo) === String(p.jobNo); }, true) };
}

function syncRefund_(refundId) {
  var p0 = rowsIfSheet_(SHEETS.payments, PAY_COLS).filter(function (x) { return String(x.refundId) === String(refundId); })[0];
  if (!p0 || String(p0.refundStatus) !== 'pending') return;
  var rf = beam_('get', '/api/v1/refunds/' + encodeURIComponent(refundId));
  if (!rf || (rf.status !== 'SUCCEEDED' && rf.status !== 'FAILED')) return;
  var done = null;
  withLock_(function () {
    var pays = table_(SHEETS.payments, PAY_COLS);
    var p = pays.rows.filter(function (x) { return String(x.refundId) === String(refundId); })[0];
    if (!p || String(p.refundStatus) !== 'pending') return;
    if (rf.status === 'SUCCEEDED') {
      var amt = money_((Number(rf.amount) || satang_(p.refundAmount)) / 100);
      var left = money_(money_(p.amount) - amt);
      updateRow_(pays, p, { refundStatus: 'succeeded', refundAmount: amt, refundAt: new Date(),
                            status: left > 0 ? PAY_STATUS_TH.partRefunded : PAY_STATUS_TH.refunded,
                            points: active_({ active: p.member }) ? Math.floor(left / CONFIG.bahtPerPoint) : 0 });
    } else updateRow_(pays, p, { refundStatus: 'failed', status: PAY_STATUS_TH.paid });
    done = { ok: rf.status === 'SUCCEEDED', p: p };
  });
  if (!done) return;
  try {
    var r = jobRow_(table_(SHEETS.jobs, JOB_COLS), done.p.jobNo);
    note_(r, 'system', done.ok ? 'คืนเงินสำเร็จ (ส่งเรื่องถึงผู้ให้บริการชำระเงินแล้ว) ใบเสร็จ ' + done.p.receiptNo
                               : 'คืนเงินไม่สำเร็จ ใบเสร็จ ' + done.p.receiptNo + ' — ลองใหม่ได้ที่หน้างาน');
    if (done.ok) sendRefundMail_(done.p, r);
  } catch (e) { console.error('refund after ' + refundId + ': ' + e); }
}

/* ---------- every 15 minutes: payments the webhook may have missed, expiry, fees, refunds ---------- */

function checkPayments_() {
  if (!payReady_()) return;
  var mode = beamMode_(), today = today_(), tz = ss_().getSpreadsheetTimeZone();
  var quotes = rowsIfSheet_(SHEETS.quotes, QUOTE_COLS).map(function (r) { return quoteObj_(r, tz); })
    .filter(function (q) { return q.status === 'active'; });
  var expired = quotes.filter(function (q) { return q.validUntil && q.validUntil < today; });
  quotes.filter(function (q) { return q.linkId && q.mode === mode; }).slice(0, 40).forEach(function (q) {
    try { syncLink_(q.linkId); } catch (e) { console.error('check ' + q.jobNo + ': ' + e); }
  });
  if (expired.length) {
    var stillOpen = {};
    rowsIfSheet_(SHEETS.quotes, QUOTE_COLS).forEach(function (r) { var q = quoteObj_(r, tz); if (q.status === 'active') stillOpen[q.jobNo + '|' + q.version] = true; });
    withLock_(function () {
      var t = table_(SHEETS.quotes, QUOTE_COLS);
      t.rows.forEach(function (r) {
        var q = quoteObj_(r, tz);
        if (q.status === 'active' && q.validUntil && q.validUntil < today && stillOpen[q.jobNo + '|' + q.version]) updateRow_(t, r, { status: labelOf_(QUOTE_STATUSES, 'expired') });
      });
    });
  }
  var week = addDays_(new Date(), -7).getTime();
  rowsIfSheet_(SHEETS.payments, PAY_COLS).forEach(function (p) {
    if (modeCode_(p.mode) !== mode) return;
    try {
      if (String(p.refundStatus) === 'pending' && p.refundId) syncRefund_(String(p.refundId));
      if ((p.net === '' || p.net == null) && p.chargeId && new Date(p.paidAt).getTime() > week) syncFees_(String(p.chargeId), 'PAYMENT');
    } catch (e) { console.error('check pay ' + p.receiptNo + ': ' + e); }
  });
}

/* ---------- receipts ---------- */

function receipt_(req) {
  var no = String(req.no || '').trim().toUpperCase();
  checkToken_(receiptToken_(no), req.t);
  var p = rowsIfSheet_(SHEETS.payments, PAY_COLS).filter(function (x) { return String(x.receiptNo).toUpperCase() === no; })[0];
  if (!p) fail_('not_found');
  var props = PropertiesService.getScriptProperties();
  var o = payObj_(p, ss_().getSpreadsheetTimeZone(), false);
  o.items = parseItems_(p.items);
  o.subtotal = money_(p.subtotal);
  o.discountName = String(p.discountName || ''); o.discount = money_(p.discount);
  o.couponCode = String(p.couponCode || ''); o.couponDiscount = money_(p.couponDiscount);
  o.buyer = { name: String(p.name || ''), email: String(p.email || '') };
  o.bill = billOf_(p);
  o.seller = sellerInfo_();
  return { ok: true, receipt: o };
}

function quoteRowsHtml_(q, th) {
  var rows = q.items.map(function (it) { return [it.text, baht_(it.amount, th)]; });
  rows.push([th ? 'รวม' : 'Subtotal', baht_(q.subtotal, th)]);
  if (q.discount) rows.push([(th ? 'ส่วนลด ' : 'Discount ') + (q.discountName ? '(' + q.discountName + ' ' + q.discountPercent + '%)' : ''), '−' + baht_(q.discount, th)]);
  rows.push([th ? 'ยอดชำระ' : 'Total', '<span style="font-size:17px;color:#01417b">' + esc_(baht_(q.total, th)) + '</span>', true]);
  rows.push([th ? 'ใช้ได้ถึง' : 'Valid until', dateText_(q.validUntil, th)]);
  return rows;
}

function sendReceiptMail_(p, r) {
  var th = r.lang !== 'en';
  var rows = [[th ? 'เลขที่ใบเสร็จ' : 'Receipt no.', p.receiptNo], [th ? 'เลขที่งาน' : 'Job no.', p.jobNo],
              [th ? 'วันที่ชำระ' : 'Paid on', dateText_(p.paidAt, th)], [th ? 'ช่องทาง' : 'Method', payMethodName_(p.method, th)],
              [th ? 'ยอดชำระ' : 'Amount', baht_(p.amount, th)]];
  if (p.points) rows.push([th ? 'แต้มที่ได้รับ' : 'Points earned', String(p.points)]);
  MailApp.sendEmail({
    to: p.email, name: CONFIG.serviceName, replyTo: providerEmail_(),
    subject: (th ? 'ใบเสร็จรับเงิน ' : 'Receipt ') + p.receiptNo + ' — ' + CONFIG.serviceName,
    htmlBody: mailLayout_({
      th: th, status: 'paid', steps: 'paid',
      preheader: (th ? 'ได้รับชำระเงินแล้ว ' : 'Payment received ') + baht_(p.amount, th),
      title: th ? 'ได้รับชำระเงินแล้ว ขอบคุณครับ' : 'Payment received — thank you',
      intro: [th ? 'เรียนคุณ' + esc_(p.name) : 'Dear ' + esc_(p.name) + ',',
        esc_(th ? 'เราได้รับชำระเงินสำหรับงาน ' + p.jobNo + ' แล้ว และจะเริ่มแปลเอกสารของท่าน ใบเสร็จรับเงินอิเล็กทรอนิกส์ดูและพิมพ์ได้จากปุ่มด้านล่าง'
                : 'We have received your payment for job ' + p.jobNo + ' and will start translating. View or print your electronic receipt below.')],
      rows: rows,
      button: { label: th ? 'ดู / พิมพ์ใบเสร็จ' : 'View / print receipt', url: receiptUrl_(p.receiptNo) },
      small: p.mode === modeLabel_('test') ? (th ? 'โหมดทดสอบ — ไม่มีการเรียกเก็บเงินจริง' : 'Test mode — no real money was taken.') : ''
    })
  });
  MailApp.sendEmail({
    to: providerEmail_(), name: CONFIG.serviceName,
    subject: 'ได้รับชำระเงิน ' + p.jobNo + ' ' + baht_(p.amount, true) + (p.mode === modeLabel_('test') ? ' (ทดสอบ)' : ''),
    htmlBody: mailLayout_({ th: true, status: 'paid', title: 'ลูกค้าชำระเงินแล้ว ' + p.jobNo,
      intro: ['ระบบเปลี่ยนสถานะงานเป็น "ชำระเงินแล้ว" และส่งใบเสร็จให้ลูกค้าแล้ว มอบหมายผู้แปลได้ที่หน้างาน'],
      rows: rows.concat([['ลูกค้า', p.name + ' · ' + p.email]]),
      button: { label: 'เปิดหน้างาน', url: CONFIG.siteUrl + '/#account' } })
  });
}

function sendRefundMail_(p, r) {
  var th = String(r.lang) !== 'en';
  MailApp.sendEmail({
    to: String(p.email), name: CONFIG.serviceName, replyTo: providerEmail_(),
    subject: (th ? 'คืนเงินงาน ' : 'Refund for job ') + p.jobNo + ' — ' + CONFIG.serviceName,
    htmlBody: mailLayout_({ th: th,
      title: th ? 'เราดำเนินการคืนเงินให้ท่านแล้ว' : 'Your refund is on its way',
      intro: [th ? 'เรียนคุณ' + esc_(p.name) : 'Dear ' + esc_(p.name) + ',',
        esc_(th ? 'เราส่งเรื่องคืนเงินไปยังช่องทางที่ท่านชำระแล้ว ระยะเวลาที่เงินเข้าขึ้นอยู่กับธนาคารหรือผู้ให้บริการบัตร/กระเป๋าเงินของท่าน (โดยทั่วไปไม่กี่วันทำการ)'
                : 'We have sent the refund to the payment method you used. How soon it arrives depends on your bank or card/wallet provider (usually a few working days).')],
      rows: [[th ? 'เลขที่ใบเสร็จ' : 'Receipt no.', String(p.receiptNo)], [th ? 'จำนวนเงินที่คืน' : 'Amount refunded', baht_(p.refundAmount, th)]],
      button: { label: th ? 'ติดต่อเรา' : 'Contact us', url: CONFIG.siteUrl + '/#contact' } })
  });
}

/* ---------- membership: points, levels, rewards ---------- */

function tierFor_(points) {
  var best = null;
  CONFIG.tiers.forEach(function (t) { if (points >= t.points) best = t; });
  return best;
}

// { member, points (balance this year), tier, tierPoints, tierUntil, cycleEnd, lifetimeSpend, next }
function memberInfo_(email, user) {
  email = email_(email, true);
  var tz = ss_().getSpreadsheetTimeZone();
  if (user === undefined) user = email ? find_(table_(SHEETS.users, USER_COLS), 'email', email) : null;
  var mode = beamMode_();
  var pays = rowsIfSheet_(SHEETS.payments, PAY_COLS).filter(function (p) {
    return p.receiptNo && email_(p.email, true) === email && modeCode_(p.mode) === mode;
  }).map(function (p) {
    var refunded = String(p.refundStatus) === 'succeeded' ? money_(p.refundAmount) : 0;
    return { at: new Date(p.paidAt).getTime(), points: Number(p.points) || 0, spend: money_(money_(p.amount) - refunded) };
  }).filter(function (p) { return !isNaN(p.at); }).sort(function (a, b) { return a.at - b.at; });
  var out = { member: !!user, points: 0, tier: null, tierPoints: 0, tierUntil: '', cycleEnd: '', lifetimeSpend: 0, next: null,
              tiers: CONFIG.tiers, bahtPerPoint: CONFIG.bahtPerPoint };
  pays.forEach(function (p) { out.lifetimeSpend = money_(out.lifetimeSpend + p.spend); });
  if (!user) return out;
  // level: points earned in a run of jobs with less than a year between them; lapses a year after the last paid job
  var YEAR = CONFIG.tierDays * 86400000, run = 0, last = 0;
  pays.forEach(function (p) { if (last && p.at - last > YEAR) run = 0; run += p.points; last = p.at; });
  if (last && Date.now() - last <= YEAR) {
    out.tierPoints = run;
    out.tier = tierFor_(run);
    out.tierUntil = day_(new Date(last + YEAR), tz);
  }
  var higher = CONFIG.tiers.filter(function (t) { return t.points > out.tierPoints; })[0];
  out.next = higher ? { code: higher.code, name: higher.name, points: higher.points, need: higher.points - out.tierPoints } : null;
  // point balance: earned − redeemed since the last signup anniversary (the whole balance resets each year)
  var since = new Date(user.createdAt);
  if (isNaN(since)) since = new Date();
  var start = new Date(since.getTime()), now = new Date();
  while (true) {
    var nx = new Date(start.getTime()); nx.setFullYear(nx.getFullYear() + 1);
    if (nx.getTime() > now.getTime()) { out.cycleEnd = day_(nx, tz); break; }
    start = nx;
  }
  var earned = 0;
  pays.forEach(function (p) { if (p.at >= start.getTime()) earned += p.points; });
  var used = 0;
  rowsIfSheet_(SHEETS.redemptions, REDEEM_COLS).forEach(function (x) {
    if (email_(x.email, true) !== email) return;
    if (codeOf_(REDEEM_STATUSES, x.status, 'requested') === 'cancelled') return;
    if (new Date(x.at).getTime() >= start.getTime()) used += Number(x.points) || 0;
  });
  out.points = Math.max(0, earned - used);
  return out;
}

function rewardsList_(all) {
  return rowsIfSheet_(SHEETS.rewards, REWARD_COLS).filter(function (r) { return r.id && (all || active_(r)); }).map(function (r) {
    return { id: String(r.id), active: active_(r), nameTh: String(r.nameTh || ''), nameEn: String(r.nameEn || ''),
             points: Math.max(0, parseInt(r.points, 10) || 0), stock: r.stock === '' || r.stock == null ? null : Math.max(0, parseInt(r.stock, 10) || 0),
             note: String(r.note || '') };
  });
}
function redemptionObj_(x, tz) {
  return { id: String(x.id), at: day_(x.at, tz), email: String(x.email || ''), name: String(x.name || ''),
           rewardId: String(x.rewardId || ''), rewardName: String(x.rewardName || ''), points: Number(x.points) || 0,
           status: codeOf_(REDEEM_STATUSES, x.status, 'requested'), note: String(x.note || ''), doneAt: day_(x.doneAt, tz) };
}

function membershipView_(email) {
  var tz = ss_().getSpreadsheetTimeZone();
  var m = memberInfo_(email);
  m.rewards = rewardsList_(false);
  m.redemptions = rowsIfSheet_(SHEETS.redemptions, REDEEM_COLS).filter(function (x) { return email_(x.email, true) === email; })
    .map(function (x) { return redemptionObj_(x, tz); }).reverse().slice(0, 30);
  return m;
}

function myMembership_(req) {
  var me = need_(req, ['customer', 'staff', 'admin']);
  return { ok: true, membership: membershipView_(me.email) };
}

function redeemReward_(req) {
  var me = need_(req, ['customer', 'staff', 'admin']);
  var id = String(req.rewardId || '');
  var note = text_(req.note, 400);
  var made = null;
  withLock_(function () {
    var t = table_(SHEETS.rewards, REWARD_COLS);
    var rw = t.rows.filter(function (r) { return String(r.id) === id && active_(r); })[0];
    if (!rw) fail_('not_found');
    var cost = Math.max(0, parseInt(rw.points, 10) || 0);
    if (!cost) fail_('not_found');
    if (rw.stock !== '' && rw.stock != null && !(parseInt(rw.stock, 10) > 0)) fail_('reward_out');
    var m = memberInfo_(me.email);
    if (!m.member) fail_('forbidden');
    if (m.points < cost) fail_('points_short');
    if (rw.stock !== '' && rw.stock != null) updateRow_(t, rw, { stock: parseInt(rw.stock, 10) - 1 });
    var u = find_(table_(SHEETS.users, USER_COLS), 'email', me.email);
    made = { id: 'RW-' + Utilities.getUuid().replace(/-/g, '').slice(0, 8).toUpperCase(), at: new Date(), email: me.email,
             name: u ? String(u.name || '') : '', rewardId: id, rewardName: String(rw.nameTh || rw.nameEn || id), points: cost,
             status: labelOf_(REDEEM_STATUSES, 'requested'), note: note };
    appendRow_(table_(SHEETS.redemptions, REDEEM_COLS), made);
  });
  try {
    MailApp.sendEmail({ to: providerEmail_(), name: CONFIG.serviceName, replyTo: me.email,
      subject: 'คำขอแลกของสมนาคุณ ' + made.id + ' — ' + made.rewardName,
      htmlBody: mailLayout_({ th: true, title: 'ลูกค้าขอแลกของสมนาคุณ',
        intro: ['ตรวจสอบและส่งของ แล้วกด "ส่งแล้ว" ที่หน้า "ของสมนาคุณ" ในแดชบอร์ด'],
        rows: [['เลขที่คำขอ', made.id], ['ของสมนาคุณ', made.rewardName], ['ใช้แต้ม', String(made.points)],
               ['ลูกค้า', (made.name || '-') + ' · ' + made.email], ['ที่อยู่/หมายเหตุ', made.note || '-']],
        button: { label: 'เปิดแดชบอร์ด', url: CONFIG.siteUrl + '/#account' } }) });
  } catch (e) { console.error('redeem mail: ' + e); }
  return { ok: true, membership: membershipView_(me.email) };
}

function adminRewards_(req) {
  need_(req, ['admin']);
  var tz = ss_().getSpreadsheetTimeZone();
  return { ok: true, rewards: rewardsList_(true),
           redemptions: rowsIfSheet_(SHEETS.redemptions, REDEEM_COLS).filter(function (x) { return x.id; })
             .map(function (x) { return redemptionObj_(x, tz); }).reverse().slice(0, 300) };
}

function adminSaveReward_(req) {
  need_(req, ['admin']);
  var it = req.reward || {};
  var nameTh = text_(it.nameTh, 120), nameEn = text_(it.nameEn, 120);
  var points = parseInt(it.points, 10);
  var stock = it.stock === '' || it.stock == null ? '' : parseInt(it.stock, 10);
  if (!nameTh && !nameEn) fail_('reward_name');
  if (!(points > 0) || points > 100000 || (stock !== '' && !(stock >= 0))) fail_('invalid_number');
  withLock_(function () {
    var t = table_(SHEETS.rewards, REWARD_COLS);
    var obj = { active: it.active !== false, nameTh: nameTh, nameEn: nameEn, points: points, stock: stock, note: text_(it.note, 300) };
    var row = it.id ? t.rows.filter(function (r) { return String(r.id) === String(it.id); })[0] : null;
    if (row) updateRow_(t, row, obj);
    else { obj.id = 'G' + Utilities.getUuid().replace(/-/g, '').slice(0, 6).toUpperCase(); appendRow_(t, obj); }
  });
  return adminRewards_(req);
}

function adminDeleteReward_(req) {
  need_(req, ['admin']);
  withLock_(function () {
    deleteRows_(table_(SHEETS.rewards, REWARD_COLS), function (r) { return String(r.id) === String(req.id || ''); });
  });
  return adminRewards_(req);
}

function adminRedemption_(req) {
  need_(req, ['admin']);
  var status = String(req.status || '');
  if (['sent', 'cancelled', 'requested'].indexOf(status) === -1) fail_('invalid_choice');
  var x = null;
  withLock_(function () {
    var t = table_(SHEETS.redemptions, REDEEM_COLS);
    x = t.rows.filter(function (r) { return String(r.id) === String(req.id || ''); })[0];
    if (!x) fail_('not_found');
    var was = codeOf_(REDEEM_STATUSES, x.status, 'requested');
    if (was === status) return;
    updateRow_(t, x, { status: labelOf_(REDEEM_STATUSES, status), doneAt: status === 'requested' ? '' : new Date() });
    // cancelling gives the gift back to stock (the points return by themselves: cancelled rows don't count)
    if (status === 'cancelled' || was === 'cancelled') {
      var rt = table_(SHEETS.rewards, REWARD_COLS);
      var rw = rt.rows.filter(function (r) { return String(r.id) === String(x.rewardId); })[0];
      if (rw && rw.stock !== '' && rw.stock != null) updateRow_(rt, rw, { stock: Math.max(0, (parseInt(rw.stock, 10) || 0) + (status === 'cancelled' ? 1 : -1)) });
    }
  });
  if (status === 'sent' && x && x.email) {
    try {
      var u = find_(table_(SHEETS.users, USER_COLS), 'email', email_(x.email, true));
      var th = !u || u.lang !== 'en';
      MailApp.sendEmail({ to: String(x.email), name: CONFIG.serviceName, replyTo: providerEmail_(),
        subject: (th ? 'ส่งของสมนาคุณแล้ว ' : 'Your reward is on its way ') + '— ' + CONFIG.serviceName,
        htmlBody: mailLayout_({ th: th, title: th ? 'เราส่งของสมนาคุณให้ท่านแล้ว' : 'Your reward is on its way',
          intro: [esc_(th ? 'ขอบคุณที่เป็นสมาชิกของเรา' : 'Thank you for being a member.')],
          rows: [[th ? 'ของสมนาคุณ' : 'Reward', String(x.rewardName)], [th ? 'ใช้แต้ม' : 'Points used', String(x.points)]],
          button: { label: th ? 'ดูแต้มของฉัน' : 'See my points', url: CONFIG.siteUrl + '/#account' } }) });
    } catch (e) { console.error('reward mail: ' + e); }
  }
  return adminRewards_(req);
}

// Admin overview: this month in the current mode
function moneyStats_() {
  var mode = beamMode_(), month = today_().slice(0, 7), tz = ss_().getSpreadsheetTimeZone();
  var out = { mode: mode, ready: payReady_(), count: 0, gross: 0, net: 0, toPay: 0 };
  rowsIfSheet_(SHEETS.payments, PAY_COLS).forEach(function (p) {
    if (!p.receiptNo || modeCode_(p.mode) !== mode || day_(p.paidAt, tz).slice(0, 7) !== month) return;
    var refunded = String(p.refundStatus) === 'succeeded' ? money_(p.refundAmount) : 0;
    out.count++; out.gross = money_(out.gross + money_(p.amount) - refunded);
    if (p.net !== '' && p.net != null) out.net = money_(out.net + money_(p.net) - refunded);
  });
  var today = today_();
  rowsIfSheet_(SHEETS.quotes, QUOTE_COLS).forEach(function (r) {
    var q = quoteObj_(r, tz);
    if (q.status === 'active' && (!q.validUntil || q.validUntil >= today)) out.toPay++;
  });
  return out;
}

/* ======================================================================
   Setup (run once from the editor)
   ====================================================================== */

/* ======================================================================
   Phase 7 — translators (owner 2026-11-18)
   Freelance translators apply on the website → admin approves (role "staff") → they accept the current
   translator documents (contract + NDA/PDPA + policies; js/translator-docs.js, version CONFIG.translator.docsVersion)
   → they take jobs: assigned by admin (accept / decline) or claimed from the open list (first come, first served).
   Files only once the customer has paid; access ends when the job is delivered or they are taken off it.
   "Ready" needs the translator's confirmation tick; admin approves before the customer sees anything.
   Pay = rate % (default 70) of the translation fee (job "ค่าแปล (ฐานคิดผู้แปล)", or the quote subtotal minus the
   certification + shipping fees) + adjustments; monthly by deliveredAt, 3 % tax withheld when the month's total
   is over 1,000 THB; admin marks a month paid (Payouts sheet keeps the frozen figures).
   (A glossary/dictionary page for translators was tried and dropped at the owner's request, 2026-11-18.)
   ====================================================================== */

var TRANSLATOR_COLS = [
  ['email', 'อีเมล'],
  ['status', 'สถานะ'],                     // สมัครแล้ว / อนุมัติ / ไม่ผ่าน / ระงับ
  ['name', 'ชื่อ–นามสกุล'],
  ['idNumber', 'เลขบัตรประชาชน'],
  ['address', 'ที่อยู่'],
  ['phone', 'โทรศัพท์'],
  ['pairs', 'คู่ภาษาที่รับ'],              // codes, comma separated (th-en,en-th)
  ['categories', 'ประเภทเอกสารที่ถนัด'],    // codes, comma separated
  ['level', 'ระดับภาษา / ผลสอบ'],          // e.g. "TOEIC 925 — ผ่านเกณฑ์ B1"
  ['testType', 'ประเภทการสอบ'],
  ['testScore', 'คะแนน / ระดับ'],
  ['testResult', 'เทียบเกณฑ์ B1'],          // ผ่าน / รอตรวจหลักฐาน
  ['experience', 'ประสบการณ์'],
  ['bankName', 'ธนาคาร'],
  ['bankAccount', 'เลขบัญชี'],
  ['bankAccountName', 'ชื่อบัญชี'],
  ['folder', 'โฟลเดอร์เอกสาร'],
  ['appliedAt', 'สมัครเมื่อ'],
  ['decidedAt', 'พิจารณาเมื่อ'],
  ['decidedBy', 'พิจารณาโดย'],
  ['docsVersion', 'ฉบับเอกสารที่ยอมรับ'],
  ['acceptedAt', 'ยอมรับเมื่อ'],
  ['acceptedName', 'ชื่อที่พิมพ์ยืนยัน'],
  ['rate', 'ค่าตอบแทน (%)'],
  ['available', 'ว่างรับงาน'],
  ['note', 'บันทึก (แอดมิน)']
];
var TRANSLATOR_STATUSES = [
  { code: 'applied', th: 'สมัครแล้ว' },
  { code: 'approved', th: 'อนุมัติ' },
  { code: 'rejected', th: 'ไม่ผ่าน' },
  { code: 'suspended', th: 'ระงับ' }
];
var PAYOUT_COLS = [
  ['month', 'เดือน'],                      // yyyy-MM
  ['email', 'อีเมลผู้แปล'],
  ['name', 'ชื่อผู้แปล'],
  ['jobs', 'งาน'],                         // one line per job: "TR-… = 140.00"
  ['gross', 'ค่าตอบแทนรวม (บาท)'],
  ['wht', 'หักภาษี ณ ที่จ่าย (บาท)'],
  ['net', 'โอนจริง (บาท)'],
  ['paidAt', 'โอนเมื่อ'],
  ['paidBy', 'บันทึกโดย'],
  ['ref', 'อ้างอิงการโอน'],
  ['whtCertNo', 'เลขที่ 50 ทวิ']            // Phase 8: withholding tax certificate (book/no.), when tax was withheld
];
var TRANSLATOR_FOLDER = 'TransCOM – ผู้แปล (ส่วนตัว)';
var WORK_STATUSES = ['paid', 'inProgress', 'review'];      // a translator may open the files at these steps
var BOARD_STATUSES = ['quoted', 'paid'];                   // priced, not yet given to anyone → open list

function bool_(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }
// Digits a sheet would turn into a number (leading 0 lost): keep as text
function keepText_(v) { v = String(v || ''); return /^\d/.test(v) ? "'" + v : v; }
function plainText_(v) { return String(v == null ? '' : v).replace(/^'/, ''); }
// Owner 2026-11-28: Sheets turned "0993000302354" / "0806297450" into numbers and dropped the leading 0.
// Written with keepText_ from now on; older cells (stored as numbers) are repaired when read.
function taxId_(v) {
  var s = plainText_(v).replace(/[\s-]/g, '');
  return typeof v === 'number' && /^\d{1,12}$/.test(s) ? ('0000000000000' + s).slice(-13) : s;
}
function phone_(v) {
  var s = plainText_(v);
  return typeof v === 'number' && /^\d{8,9}$/.test(s) ? '0' + s : s;   // Thai numbers start with 0 (9–10 digits)
}
function list_(v) { return String(v || '').split(/[,\s]+/).filter(String); }
function round2_(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function sameName_(a, b) {
  var f = function (s) { return String(s || '').replace(/\s+/g, ' ').trim().toLowerCase(); };
  return f(a) && f(a) === f(b);
}

function translatorRow_(t, email) { return find_(t, 'email', email); }
function translatorObj_(r, tz) {
  if (!r) return null;
  var rate = r.rate === '' || r.rate == null ? CONFIG.translator.rate : Number(r.rate);
  return {
    email: email_(r.email, true), status: codeOf_(TRANSLATOR_STATUSES, r.status, 'applied'),
    name: String(r.name || ''), idNumber: taxId_(r.idNumber), address: String(r.address || ''), phone: phone_(r.phone),
    pairs: list_(r.pairs), categories: list_(r.categories), level: String(r.level || ''), experience: String(r.experience || ''),
    testType: String(r.testType || ''), testScore: plainText_(r.testScore), testResult: String(r.testResult || '') === 'ผ่าน' ? 'pass' : String(r.testResult || '') ? 'review' : '',
    bankName: String(r.bankName || ''), bankAccount: plainText_(r.bankAccount), bankAccountName: String(r.bankAccountName || ''),
    folder: String(r.folder || ''), appliedAt: day_(r.appliedAt, tz), decidedAt: day_(r.decidedAt, tz),
    // Sheets turns "2026-11-18" into a date: read it back as yyyy-MM-dd (owner 2026-11-19: accepted contracts showed as not accepted)
    docsVersion: day_(r.docsVersion, tz) || plainText_(r.docsVersion), acceptedAt: day_(r.acceptedAt, tz), acceptedName: String(r.acceptedName || ''),
    rate: isFinite(rate) && rate >= 0 && rate <= 100 ? rate : CONFIG.translator.rate,
    available: r.available === '' || r.available == null ? true : bool_(r.available), note: String(r.note || '')
  };
}
function translatorOf_(email) {
  if (!ss_().getSheetByName(SHEETS.translators)) return null;
  return translatorObj_(translatorRow_(table_(SHEETS.translators, TRANSLATOR_COLS), email), ss_().getSpreadsheetTimeZone());
}
// A translator (staff, not admin) may work once approved and the current documents are accepted
function docsOk_(tr) { return !!(tr && tr.status === 'approved' && tr.docsVersion === CONFIG.translator.docsVersion); }
function needTranslator_(req) {
  var me = need_(req, ['staff', 'admin']);
  if (me.role === 'admin') return me;
  var tr = translatorOf_(me.email);
  if (!tr || tr.status !== 'approved') fail_('translator_profile');
  if (!docsOk_(tr)) fail_('contract_required');
  me.translator = tr;
  return me;
}
function isTranslatorJob_(r) {
  var a = email_(r.assignee, true);
  return !!a && roleOf_(a) !== 'admin';
}
// What a translator may do with a job right now
function translatorAccess_(me, r) {
  if (me.role === 'admin') return { files: true, work: true };
  var mine = email_(r.assignee, true) === me.email && !r.purgedAt;
  var code = statusCode_(r.status);
  var accepted = !!r.acceptedAt;
  return { mine: mine, accepted: accepted,
           files: mine && accepted && WORK_STATUSES.indexOf(code) > -1,
           work: mine && accepted && ['paid', 'inProgress'].indexOf(code) > -1 };
}

function translatorFolder_(email) {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('TRANSLATOR_FOLDER_ID'), root = null;
  if (id) { try { root = DriveApp.getFolderById(id); } catch (e) { root = null; } }
  if (!root) { root = DriveApp.createFolder(TRANSLATOR_FOLDER); props.setProperty('TRANSLATOR_FOLDER_ID', root.getId()); }
  return subFolder_(root, function (n) { return n === email; }, email);
}

// Translation fee the pay is based on: set on the job, else the quote's subtotal less certification + shipping
function translatorBase_(r) {
  if (r.translatorBase !== '' && r.translatorBase != null && isFinite(Number(r.translatorBase))) return Math.max(0, round2_(r.translatorBase));
  var qs = quotesOf_(r.jobNo).filter(function (q) { return q.status === 'paid' || q.status === 'active'; });
  if (!qs.length) return 0;
  var q = qs.filter(function (x) { return x.status === 'paid'; })[0] || qs[qs.length - 1];
  var base = q.subtotal;
  if (bool_(r.certified)) base -= CONFIG.certificationFee;
  if (bool_(r.shipping)) base -= CONFIG.shippingFee;
  return Math.max(0, round2_(base));
}
function translatorPay_(r, rate) {
  var base = translatorBase_(r);
  return { base: base, rate: rate, adjust: round2_(r.translatorAdjust), adjustNote: String(r.translatorAdjustNote || ''),
           amount: Math.max(0, round2_(base * rate / 100 + round2_(r.translatorAdjust))) };
}
function defaultDue_(r) {
  // A working day before the customer's date (express: same day — admin may move it); never in the past
  var need = r.neededBy ? new Date(r.neededBy) : null, now = new Date();
  if (!need || isNaN(need)) return addDays_(now, 3);
  var d = addDays_(need, -CONFIG.translator.dueBufferDays);
  while (d.getDay() === 0 || d.getDay() === 6) d = addDays_(d, -1);
  return d < now ? need : d;
}

function translatorQuality_(email, tz) {
  var q = { done: 0, onTime: 0, late: 0, returns: 0, revisions: 0, open: 0 };
  table_(SHEETS.jobs, JOB_COLS).rows.forEach(function (r) {
    if (!r.jobNo || !String(r.status || '').trim() || email_(r.assignee, true) !== email) return;
    var code = statusCode_(r.status);
    q.returns += Number(r.returnCount) || 0;
    q.revisions += Number(r.revisionCount) || 0;
    if (code === 'delivered') q.done++;
    else if (code !== 'cancelled') q.open++;
    if (r.readyAt && r.translatorDue) {
      if (day_(r.readyAt, tz) <= day_(r.translatorDue, tz)) q.onTime++; else q.late++;
    }
  });
  return q;
}

function translatorJobView_(r, tz, me) {
  var j = jobSummary_(r, tz);
  j.translatorDue = day_(r.translatorDue, tz);
  j.acceptedAt = day_(r.acceptedAt, tz);
  j.assignedAt = day_(r.assignedAt, tz);
  j.approvedAt = day_(r.approvedAt, tz);
  j.returnCount = Number(r.returnCount) || 0;
  j.revisionCount = Number(r.revisionCount) || 0;
  if (me && me.translator) j.pay = translatorPay_(r, me.translator.rate);
  return j;
}

/* ---------- application, profile, documents ---------- */

function translatorMe_(req) {
  var me = need_(req, ['customer', 'staff', 'admin']);
  var tz = ss_().getSpreadsheetTimeZone();
  var tr = translatorOf_(me.email);
  var out = { ok: true, role: me.role, translator: tr, docsVersion: CONFIG.translator.docsVersion, docsOk: me.role === 'admin' || docsOk_(tr),
              rateDefault: CONFIG.translator.rate };
  if (tr && tr.status === 'approved') out.quality = translatorQuality_(me.email, tz);
  return out;
}

var TR_FILE_KINDS = ['cv', 'sample', 'id', 'bank', 'test', 'certificate'];

// Languages (other than Thai) → both pairs with Thai, when the pair exists (owner 2026-11-19: pick languages, not pairs)
function pairsFromLanguages_(langs) {
  var out = [];
  (langs || []).map(String).forEach(function (x) {
    ['th-' + x, x + '-th'].forEach(function (p) { if (LANG_PAIRS[p] && out.indexOf(p) === -1) out.push(p); });
  });
  return out;
}
// English test → { type, score, result: 'pass' | 'review', text }; below CEFR B1 is refused
function checkTest_(type, score) {
  var T = CONFIG.translator.tests, def = T[type];
  if (!def) fail_('test_required');
  var names = { ielts: 'IELTS', toefl: 'TOEFL iBT', toeic: 'TOEIC', cambridge: 'Cambridge English Scale', cutep: 'CU-TEP', tugetcbt: 'TU-GET CBT', kuept: 'KU-EPT', cefr: 'CEFR', other: '' };
  if (type === 'other') {
    var what = text_(score, 120);
    if (what.length < 2) fail_('invalid_score');
    return { type: type, score: what, result: 'review', text: what + ' — รอตรวจหลักฐาน' };
  }
  if (type === 'cefr') {
    var lv = String(score || '').toUpperCase();
    if (def.levels.indexOf(lv) === -1) fail_('invalid_score');
    if (def.levels.indexOf(lv) < def.levels.indexOf(def.b1)) fail_('below_b1');
    return { type: type, score: lv, result: 'pass', text: 'CEFR ' + lv + ' — ผ่านเกณฑ์ B1' };
  }
  var n = Number(score);
  if (String(score).trim() === '' || !isFinite(n) || n < def.min || n > def.max) fail_('invalid_score');
  if (n < def.b1) fail_('below_b1');
  return { type: type, score: String(n), result: 'pass', text: names[type] + ' ' + n + ' — ผ่านเกณฑ์ B1' };
}
function translatorApply_(req) {
  var me = need_(req, ['customer', 'staff', 'admin']);
  var a = req.application || {};
  var v = {
    name: text_(a.name, 120), idNumber: String(a.idNumber || '').replace(/\D/g, ''), address: text_(a.address, 300),
    phone: text_(a.phone, 30), experience: text_(a.experience, 1500),
    bankName: text_(a.bankName, 80), bankAccount: String(a.bankAccount || '').replace(/[^\d-]/g, '').slice(0, 30),
    bankAccountName: text_(a.bankAccountName, 120),
    pairs: a.languages ? pairsFromLanguages_(a.languages) : (a.pairs || []).map(String).filter(function (p) { return LANG_PAIRS[p]; }),
    categories: (a.categories || []).map(String).filter(function (c) { return CATEGORY_NAMES[c]; })
  };
  var test = checkTest_(String(a.testType || ''), a.testScore);
  if (v.name.length < 3) fail_('invalid_name');
  if (!/^\d{13}$/.test(v.idNumber)) fail_('invalid_id_number');
  if (v.address.length < 10) fail_('invalid_address');
  if (!v.pairs.length) fail_('pairs_required');
  if (!v.bankName || v.bankAccount.replace(/\D/g, '').length < 8 || !v.bankAccountName) fail_('bank_required');
  if (!a.consent) fail_('consent');
  var files = (req.files || []).slice(0, 8);
  var existing = translatorOf_(me.email);
  if (existing && existing.status === 'suspended') fail_('forbidden');
  if (!files.length && !(existing && existing.folder)) fail_('files_required');
  // proof of the test result: needed with a new application or a changed test
  var testChanged = !existing || existing.testType !== test.type || existing.testScore !== test.score;
  if (testChanged && !files.some(function (f) { return f.kind === 'test'; })) fail_('test_proof_required');
  var saved = [];
  var folder = translatorFolder_(me.email);
  files.forEach(function (f) {
    var name = safeFileName_(f.name), ext = (name.match(/\.([a-z0-9]+)$/i) || [])[1];
    if (!ext || CONFIG.allowedExt.indexOf(ext.toLowerCase()) === -1) fail_('bad_file');
    var bytes;
    try { bytes = Utilities.base64Decode(String(f.data || '')); } catch (e) { fail_('bad_file'); }
    if (!bytes.length || bytes.length > 5 * 1048576) fail_('too_large');
    var kind = TR_FILE_KINDS.indexOf(f.kind) > -1 ? f.kind : 'other';
    folder.createFile(Utilities.newBlob(bytes, mimeFor_(ext), kind + ' - ' + name));
    saved.push(kind + ': ' + name);
  });
  // Someone who is already staff (added before Phase 7) is approved straight away
  var status = me.role === 'staff' || me.role === 'admin' ? 'approved' : (existing && existing.status === 'approved' ? 'approved' : 'applied');
  withLock_(function () {
    var t = table_(SHEETS.translators, TRANSLATOR_COLS);
    var row = translatorRow_(t, me.email);
    var o = { email: me.email, name: v.name, idNumber: keepText_(v.idNumber), address: v.address, phone: keepText_(v.phone),
              pairs: v.pairs.join(','), categories: v.categories.join(','), level: test.text, experience: v.experience,
              testType: test.type, testScore: keepText_(test.score), testResult: test.result === 'pass' ? 'ผ่าน' : 'รอตรวจหลักฐาน',
              bankName: v.bankName, bankAccount: keepText_(v.bankAccount), bankAccountName: v.bankAccountName,
              folder: folder.getUrl ? folder.getUrl() : '', status: codeLabel_(TRANSLATOR_STATUSES, status) };
    if (row) {
      if (existing.status === 'approved' && (v.name !== existing.name || v.idNumber !== existing.idNumber || v.address !== existing.address)) {
        o.docsVersion = ''; o.acceptedAt = ''; o.acceptedName = '';      // contract parties changed: accept again
      }
      updateRow_(t, row, o);
    } else appendRow_(t, Object.assign(o, { appliedAt: new Date(), available: true, rate: '' }));
  });
  if (status === 'applied') {
    try {
      MailApp.sendEmail({
        to: providerEmail_(), name: CONFIG.serviceName, subject: 'ใบสมัครผู้แปลใหม่ — ' + v.name,
        htmlBody: mailLayout_({ th: true, title: 'มีผู้สมัครเป็นผู้แปล', intro: [esc_(v.name) + ' (' + esc_(me.email) + ')',
          'คู่ภาษา: ' + esc_(v.pairs.map(function (p) { return langPairName_(p, true); }).join(', ')),
          'ไฟล์แนบ: ' + esc_(saved.join(', ') || '-'), 'พิจารณาได้ในหน้า <b>บัญชีของฉัน → ผู้แปล</b>'],
          button: { label: 'เปิดหน้าผู้แปล', url: CONFIG.siteUrl + '/#account' } })
      });
    } catch (e) { console.error('apply mail: ' + e); }
  }
  return translatorMe_(req);
}

function codeLabel_(list, code) {
  for (var i = 0; i < list.length; i++) if (list[i].code === code) return list[i].th;
  return list[0].th;
}

// Accept the current translator documents. The page sends what the person read (contract filled in from their
// profile); it is kept as a PDF in their folder and emailed to both sides.
function translatorAccept_(req) {
  var me = need_(req, ['staff']);
  var tr = translatorOf_(me.email);
  if (!tr || tr.status !== 'approved') fail_('translator_profile');
  if (String(req.version) !== CONFIG.translator.docsVersion) fail_('docs_changed');
  if (!sameName_(req.name, tr.name)) fail_('name_mismatch');
  var html = String(req.html || '');
  if (html.length < 500 || html.length > 400000) fail_('bad_request');
  var now = new Date(), tz = ss_().getSpreadsheetTimeZone();
  var when = Utilities.formatDate(now, tz, 'yyyy-MM-dd HH:mm:ss');
  var pdf = null;
  try {
    var page = '<html><head><meta charset="utf-8"><style>body,p,li,td,th,h1,h2,h3,h4{font-family:"Sarabun",sans-serif}body{font-size:11pt;line-height:1.5}' +
      'table{border-collapse:collapse}td,th{border:1px solid #999;padding:3px 6px}</style></head><body>' + html +
      '<hr><p>ยอมรับทางอิเล็กทรอนิกส์โดย ' + esc_(tr.name) + ' (' + esc_(me.email) + ') เมื่อ ' + esc_(when) +
      ' · ฉบับเอกสาร ' + esc_(CONFIG.translator.docsVersion) + '</p></body></html>';
    // owner 2026-11-19: one font (Sarabun) and the shop's letterhead — via Google Docs, plain PDF if that fails
    pdf = docPdf_(page, 'สัญญาผู้แปล ' + CONFIG.translator.docsVersion + ' - ' + tr.name);
    translatorFolder_(me.email).createFile(pdf);
  } catch (e) { console.error('contract pdf: ' + e); }
  withLock_(function () {
    var t = table_(SHEETS.translators, TRANSLATOR_COLS);
    updateRow_(t, translatorRow_(t, me.email), { docsVersion: keepText_(CONFIG.translator.docsVersion), acceptedAt: now, acceptedName: text_(req.name, 120) });
  });
  try {
    var msg = { name: CONFIG.serviceName, subject: 'สัญญาผู้แปล TransCOM (ฉบับ ' + CONFIG.translator.docsVersion + ') — ' + tr.name,
      htmlBody: mailLayout_({ th: true, title: 'ยอมรับสัญญาผู้แปลแล้ว', intro: [esc_(tr.name) + ' ยอมรับสัญญาและนโยบายผู้แปล ฉบับ ' +
        esc_(CONFIG.translator.docsVersion) + ' เมื่อ ' + esc_(when), 'สำเนาสัญญาแนบมากับอีเมลนี้ โปรดเก็บไว้เป็นหลักฐาน'],
        button: { label: 'เปิดแดชบอร์ด', url: CONFIG.siteUrl + '/#account' } }) };
    if (pdf) msg.attachments = [pdf];
    MailApp.sendEmail(Object.assign({ to: me.email }, msg));
    MailApp.sendEmail(Object.assign({ to: providerEmail_() }, msg));
  } catch (e) { console.error('contract mail: ' + e); }
  return translatorMe_(req);
}

function translatorProfile_(req) {
  var me = need_(req, ['staff']);
  var p = req.profile || {};
  withLock_(function () {
    var t = table_(SHEETS.translators, TRANSLATOR_COLS);
    var row = translatorRow_(t, me.email);
    if (!row) fail_('translator_profile');
    var ch = {};
    if (p.languages) ch.pairs = pairsFromLanguages_(p.languages).join(',');
    else if (p.pairs) ch.pairs = p.pairs.map(String).filter(function (x) { return LANG_PAIRS[x]; }).join(',');
    if (p.categories) ch.categories = p.categories.map(String).filter(function (x) { return CATEGORY_NAMES[x]; }).join(',');
    if (p.available !== undefined) ch.available = !!p.available;
    if (p.phone !== undefined) ch.phone = keepText_(text_(p.phone, 30));
    if (p.bankName !== undefined) ch.bankName = text_(p.bankName, 80);
    if (p.bankAccount !== undefined) ch.bankAccount = keepText_(String(p.bankAccount || '').replace(/[^\d-]/g, '').slice(0, 30));
    if (p.bankAccountName !== undefined) ch.bankAccountName = text_(p.bankAccountName, 120);
    if (ch.pairs === '') fail_('pairs_required');
    updateRow_(t, row, ch);
  });
  return translatorMe_(req);
}

/* ---------- jobs: open list, claim, accept / decline ---------- */

function openJobsFor_(tr, tz) {
  return table_(SHEETS.jobs, JOB_COLS).rows.filter(function (r) {
    return r.jobNo && !r.purgedAt && BOARD_STATUSES.indexOf(statusCode_(r.status)) > -1 && !String(r.assignee || '').trim() &&
      !String(r.cancelRequest || '').trim() && (!tr || tr.pairs.indexOf(String(r.langPair)) > -1);
  }).map(function (r) {
    var j = jobSummary_(r, tz);
    j.translatorDue = day_(defaultDue_(r), tz);
    if (tr) j.pay = translatorPay_(r, tr.rate);
    return j;
  });
}

function translatorClaim_(req) {
  var me = needTranslator_(req);
  if (me.role === 'admin') fail_('forbidden');
  if (!me.translator.available) fail_('not_available');
  var jobNo = String(req.jobNo || '').trim().toUpperCase();
  var r = withLock_(function () {
    var t = table_(SHEETS.jobs, JOB_COLS), row = jobRow_(t, jobNo);
    if (String(row.assignee || '').trim()) fail_('already_taken');
    if (BOARD_STATUSES.indexOf(statusCode_(row.status)) === -1 || row.purgedAt || String(row.cancelRequest || '').trim()) fail_('not_open');
    if (me.translator.pairs.indexOf(String(row.langPair)) === -1) fail_('not_open');
    var now = new Date();
    updateRow_(t, row, { assignee: me.email, assignedAt: now, acceptedAt: now, translatorDue: row.translatorDue || defaultDue_(row),
                         translatorReminders: '' });
    return row;
  });
  note_(r, me.email, 'ขอรับงานจากรายการงานที่เปิดรับ');
  try {
    MailApp.sendEmail({ to: providerEmail_(), name: CONFIG.serviceName, subject: 'ผู้แปลขอรับงาน ' + jobNo,
      htmlBody: mailLayout_({ th: true, title: 'งาน ' + jobNo + ' มีผู้แปลรับแล้ว', intro: [esc_(me.translator.name) + ' (' + esc_(me.email) +
        ') รับงานนี้จากรายการงานที่เปิดรับ', 'ถอนงานคืนได้ในหน้าจัดการงาน'], button: { label: 'เปิดหน้าจัดการ', url: CONFIG.siteUrl + '/#account' } }) });
  } catch (e) { console.error('claim mail: ' + e); }
  return staffJobs_(req);
}

function translatorRespond_(req) {
  var me = needTranslator_(req);
  var jobNo = String(req.jobNo || '').trim().toUpperCase();
  var accept = req.accept === true;
  var reason = text_(req.reason, 500);
  if (!accept && reason.length < 3) fail_('reason_required');
  var r = withLock_(function () {
    var t = table_(SHEETS.jobs, JOB_COLS), row = jobRow_(t, jobNo);
    if (email_(row.assignee, true) !== me.email) fail_('not_found');
    if (row.acceptedAt) fail_('already_accepted');
    if (accept) updateRow_(t, row, { acceptedAt: new Date() });
    else updateRow_(t, row, { assignee: '', assignedAt: '', acceptedAt: '', translatorReminders: '' });
    return row;
  });
  note_(r, me.email, accept ? 'รับงาน' : 'ปฏิเสธงาน: ' + reason);
  try {
    MailApp.sendEmail({ to: providerEmail_(), name: CONFIG.serviceName,
      subject: (accept ? 'ผู้แปลรับงาน ' : 'ผู้แปลปฏิเสธงาน ') + jobNo,
      htmlBody: mailLayout_({ th: true, title: (accept ? 'รับงาน ' : 'ปฏิเสธงาน ') + jobNo,
        intro: [esc_(me.email) + (accept ? ' รับงานแล้ว' : ' ปฏิเสธงาน — เหตุผล: ' + esc_(reason)), accept ? '' : 'งานนี้กลับเป็น "ยังไม่มอบหมาย" แล้ว'].filter(String),
        button: { label: 'เปิดหน้าจัดการ', url: CONFIG.siteUrl + '/#account' } }) });
  } catch (e) { console.error('respond mail: ' + e); }
  return staffJobs_(req);
}

/* ---------- pay ---------- */

function monthOf_(v, tz) { return day_(v, tz).slice(0, 7); }
function payoutRows_() {
  return rowsIfSheet_(SHEETS.payouts, PAYOUT_COLS).filter(function (r) { return r.month && r.email; });
}
// One translator's statement for a month (yyyy-MM): delivered jobs, gross, tax, net, paid?
function statement_(email, month, rate, tz, jobsTable) {
  var jobs = (jobsTable || table_(SHEETS.jobs, JOB_COLS)).rows.filter(function (r) {
    return r.jobNo && email_(r.assignee, true) === email && statusCode_(r.status) === 'delivered' && monthOf_(r.deliveredAt, tz) === month;
  }).map(function (r) { var p = translatorPay_(r, rate); return { jobNo: String(r.jobNo), base: p.base, adjust: p.adjust, adjustNote: p.adjustNote, amount: p.amount }; });
  var gross = round2_(jobs.reduce(function (s, j) { return s + j.amount; }, 0));
  var wht = CONFIG.translator.withhold && gross >= CONFIG.translator.whtMin ? round2_(gross * CONFIG.translator.whtPercent / 100) : 0;
  var paid = payoutRows_().filter(function (p) { return String(p.month) === month && email_(p.email, true) === email; })[0];
  var out = { month: month, email: email, jobs: jobs, gross: gross, wht: wht, net: round2_(gross - wht), paid: false };
  if (paid) {   // frozen at payment time
    out.paid = true; out.paidAt = day_(paid.paidAt, tz); out.ref = String(paid.ref || ''); out.whtCertNo = String(paid.whtCertNo || '');
    out.gross = money_(paid.gross); out.wht = money_(paid.wht); out.net = money_(paid.net);
  }
  return out;
}
// The last n months, newest first, counted from today in the spreadsheet's time zone (not the script's):
// on the 1st of a month in Bangkok the server clock may still be in the previous month
function recentMonths_(n, tz) {
  var now = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
  var y = Number(now.slice(0, 4)), m = Number(now.slice(5, 7)), out = [];
  for (var i = 0; i < n; i++) {
    out.push(y + '-' + (m < 10 ? '0' : '') + m);
    if (--m < 1) { m = 12; y--; }
  }
  return out;
}
function translatorEarnings_(req) {
  var me = needTranslator_(req);
  if (me.role === 'admin') fail_('forbidden');
  var tz = ss_().getSpreadsheetTimeZone(), jt = table_(SHEETS.jobs, JOB_COLS);
  var months = recentMonths_(12, tz).map(function (m) { return statement_(me.email, m, me.translator.rate, tz, jt); })
    .filter(function (s, i) { return i < 2 || s.jobs.length || s.paid; });
  var pending = jt.rows.filter(function (r) {
    return r.jobNo && email_(r.assignee, true) === me.email && ['review', 'inProgress', 'paid'].indexOf(statusCode_(r.status)) > -1;
  }).map(function (r) { return { jobNo: String(r.jobNo), status: statusCode_(r.status), amount: translatorPay_(r, me.translator.rate).amount }; });
  return { ok: true, rate: me.translator.rate, months: months, pending: pending,
           withhold: CONFIG.translator.withhold, whtPercent: CONFIG.translator.whtPercent, whtMin: CONFIG.translator.whtMin, payDay: CONFIG.translator.payDay };
}
function adminPayouts_(req) {
  var me = need_(req, ACC_READ);
  var tz = ss_().getSpreadsheetTimeZone();
  var month = /^\d{4}-\d{2}$/.test(String(req.month || '')) ? String(req.month) : recentMonths_(2, tz)[1];
  var jt = table_(SHEETS.jobs, JOB_COLS);
  var list = rowsIfSheet_(SHEETS.translators, TRANSLATOR_COLS).filter(function (r) { return r.email; })
    .map(function (r) { return translatorObj_(r, tz); })
    .map(function (tr) { var s = statement_(tr.email, month, tr.rate, tz, jt); s.name = tr.name;
      s.bank = [tr.bankName, tr.bankAccount, tr.bankAccountName].filter(String).join(' · '); return s; })
    .filter(function (s) { return s.jobs.length || s.paid; });
  return { ok: true, month: month, months: recentMonths_(12, tz), statements: list, canMark: ACC_WRITE.indexOf(me.role) > -1 };
}
function adminPayoutMark_(req) {
  var me = need_(req, ACC_WRITE);
  var tz = ss_().getSpreadsheetTimeZone();
  var month = String(req.month || ''), email = email_(req.email);
  if (!/^\d{4}-\d{2}$/.test(month)) fail_('bad_request');
  var tr = translatorOf_(email);
  if (!tr) fail_('not_found');
  var s = statement_(email, month, tr.rate, tz);
  if (s.paid) fail_('already_paid');
  if (!s.jobs.length) fail_('nothing_to_pay');
  withLock_(function () {
    appendRow_(table_(SHEETS.payouts, PAYOUT_COLS), { month: month, email: email, name: tr.name,
      jobs: s.jobs.map(function (j) { return j.jobNo + ' = ' + j.amount.toFixed(2); }).join('\n'),
      gross: s.gross, wht: s.wht, net: s.net, paidAt: new Date(), paidBy: me.email, ref: text_(req.ref, 120),
      whtCertNo: s.wht > 0 ? whtNextNo_(today_()) : '' });
  });
  accLog_(me.email, 'payout', month + ' ' + email, 'โอนค่าตอบแทน ' + baht_(s.net, true) + ' (รวม ' + baht_(s.gross, true) + ', หักภาษี ' + baht_(s.wht, true) + ')' + (req.ref ? ' อ้างอิง ' + text_(req.ref, 120) : ''));
  try {
    MailApp.sendEmail({ to: email, name: CONFIG.serviceName, subject: 'โอนค่าตอบแทนเดือน ' + month + ' แล้ว',
      htmlBody: mailLayout_({ th: true, title: 'โอนค่าตอบแทนแล้ว', intro: ['เดือน ' + esc_(month) + ' · ' + s.jobs.length + ' งาน',
        s.wht > 0 ? 'ค่าตอบแทนรวม ' + s.gross.toFixed(2) + ' บาท · หักภาษี ณ ที่จ่าย ' + s.wht.toFixed(2) + ' บาท · โอนจริง <b>' + s.net.toFixed(2) + ' บาท</b>'
                  : 'โอนจริง <b>' + s.net.toFixed(2) + ' บาท</b> (ไม่หักภาษี ณ ที่จ่าย — ผู้แปลยื่นภาษีเงินได้ของตนเอง)',
        req.ref ? 'อ้างอิง: ' + esc_(req.ref) : ''].filter(String), button: { label: 'ดูรายละเอียด', url: CONFIG.siteUrl + '/#account' } }) });
  } catch (e) { console.error('payout mail: ' + e); }
  return adminPayouts_({ token: req.token, month: month });
}

/* ---------- admin: translators ---------- */

function adminTranslators_(req) {
  need_(req, ['admin']);
  var tz = ss_().getSpreadsheetTimeZone();
  var list = rowsIfSheet_(SHEETS.translators, TRANSLATOR_COLS).filter(function (r) { return r.email; }).map(function (r) {
    var tr = translatorObj_(r, tz);
    tr.docsOk = docsOk_(tr);
    tr.quality = tr.status === 'approved' ? translatorQuality_(tr.email, tz) : null;
    return tr;
  });
  return { ok: true, translators: list, docsVersion: CONFIG.translator.docsVersion, rateDefault: CONFIG.translator.rate };
}
function adminTranslatorUpdate_(req) {
  var me = need_(req, ['admin']);
  var email = email_(req.email);
  var tr = translatorOf_(email);
  if (!tr) fail_('not_found');
  var ch = {}, roleTo = null, mail = null;
  if (req.decision) {
    var d = String(req.decision);
    if (['approve', 'reject', 'suspend', 'restore'].indexOf(d) === -1) fail_('invalid_choice');
    var to = { approve: 'approved', reject: 'rejected', suspend: 'suspended', restore: 'approved' }[d];
    ch.status = codeLabel_(TRANSLATOR_STATUSES, to); ch.decidedAt = new Date(); ch.decidedBy = me.email;
    roleTo = to === 'approved' ? 'staff' : 'customer';
    if (roleOf_(email) === 'admin') roleTo = null;          // never demote an admin from here
    mail = d === 'approve' ? ['ใบสมัครผู้แปลได้รับการอนุมัติ', 'ยินดีต้อนรับสู่ทีมผู้แปล TransCOM เข้าสู่ระบบแล้วอ่านและกดยอมรับสัญญาผู้แปลในหน้า "บัญชีของฉัน" เพื่อเริ่มรับงาน']
      : d === 'reject' ? ['ผลการพิจารณาใบสมัครผู้แปล', 'ขอบคุณที่สนใจร่วมงานกับ TransCOM ครั้งนี้ใบสมัครของท่านยังไม่ผ่านการพิจารณา' + (req.note ? ' — ' + esc_(text_(req.note, 300)) : '')]
      : d === 'suspend' ? ['บัญชีผู้แปลถูกระงับ', 'บัญชีผู้แปลของท่านถูกระงับ' + (req.note ? ' — ' + esc_(text_(req.note, 300)) : '') + ' หากมีข้อสงสัยติดต่อ LINE OA ' + CONFIG.lineId]
      : ['บัญชีผู้แปลกลับมาใช้งานได้', 'บัญชีผู้แปลของท่านกลับมาใช้งานได้แล้ว'];
  }
  if (req.rate !== undefined) {
    var rate = req.rate === '' || req.rate === null ? '' : Number(req.rate);
    if (rate !== '' && !(rate >= 0 && rate <= 100)) fail_('invalid_rate');
    ch.rate = rate;
  }
  if (req.note !== undefined && !req.decision) ch.note = text_(req.note, 1000);
  withLock_(function () {
    var t = table_(SHEETS.translators, TRANSLATOR_COLS);
    updateRow_(t, translatorRow_(t, email), ch);
    if (roleTo) {
      var users = table_(SHEETS.users, USER_COLS), u = find_(users, 'email', email);
      var label = roleTo === 'customer' ? '' : roleLabel_(roleTo);
      if (u) updateRow_(users, u, { role: label });
      else appendRow_(users, { email: email, lang: 'th', createdAt: new Date(), role: label, name: tr.name });
    }
  });
  if (roleTo) forgetRole_(email);
  if (mail) {
    try {
      MailApp.sendEmail({ to: email, name: CONFIG.serviceName, subject: mail[0],
        htmlBody: mailLayout_({ th: true, title: mail[0], intro: ['เรียนคุณ' + esc_(tr.name), mail[1]],
          button: { label: 'เปิดบัญชีของฉัน', url: CONFIG.siteUrl + '/#account' } }) });
    } catch (e) { console.error('translator decision mail: ' + e); }
  }
  return adminTranslators_(req);
}

/* ---------- reminders (hourly trigger) ---------- */

function translatorChecks_() {
  var tz = ss_().getSpreadsheetTimeZone(), now = new Date(), today = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  var tomorrow = Utilities.formatDate(addDays_(now, 1), tz, 'yyyy-MM-dd');
  var sends = [];
  withLock_(function () {
    var t = table_(SHEETS.jobs, JOB_COLS);
    t.rows.forEach(function (r) {
      if (!r.jobNo || r.purgedAt || !isTranslatorJob_(r)) return;
      var code = statusCode_(r.status);
      if (['delivered', 'cancelled'].indexOf(code) > -1) return;
      var done = list_(r.translatorReminders), add = [];
      var who = email_(r.assignee, true);
      if (!r.acceptedAt && r.assignedAt && now - new Date(r.assignedAt) > CONFIG.translator.acceptHours * 3600000 && done.indexOf('accept') === -1) {
        add.push('accept');
        sends.push({ to: providerEmail_(), subject: 'ผู้แปลยังไม่ตอบรับงาน ' + r.jobNo, text: who + ' ยังไม่กดรับหรือปฏิเสธงานเกิน ' + CONFIG.translator.acceptHours + ' ชั่วโมง พิจารณามอบให้ผู้อื่นได้' });
      }
      var due = day_(r.translatorDue, tz);
      if (r.acceptedAt && due && !r.readyAt) {
        if (due === tomorrow && done.indexOf('due') === -1) {
          add.push('due');
          sends.push({ to: who, subject: 'ใกล้ถึงกำหนดส่งงาน ' + r.jobNo, text: 'งาน ' + r.jobNo + ' ครบกำหนดส่งให้ร้านพรุ่งนี้ (' + dateText_(r.translatorDue, true) + ') หากคาดว่าจะไม่ทัน แจ้งร้านทาง LINE OA ' + CONFIG.lineId });
        }
        if (due < today && done.indexOf('late') === -1) {
          add.push('late');
          sends.push({ to: who + ',' + providerEmail_(), subject: 'เลยกำหนดส่งงาน ' + r.jobNo, text: 'งาน ' + r.jobNo + ' เลยกำหนดส่งให้ร้าน (' + dateText_(r.translatorDue, true) + ') แล้ว กรุณาส่งงานหรือแจ้งร้านโดยด่วน' });
        }
      }
      if (add.length) updateRow_(t, r, { translatorReminders: done.concat(add).join(',') });
    });
  });
  sends.forEach(function (s) {
    try {
      MailApp.sendEmail({ to: s.to, name: CONFIG.serviceName, subject: s.subject,
        htmlBody: mailLayout_({ th: true, title: s.subject, intro: [esc_(s.text)], button: { label: 'เปิดแดชบอร์ด', url: CONFIG.siteUrl + '/#account' } }) });
    } catch (e) { console.error('translator reminder: ' + e); }
  });
  return sends.length;
}

/* ======================================================================
   Phase 8 — accounting (owner 2026-11-19)
   "Ledger" = income and expenses that do not come through the website (with evidence files);
   online payments, Beam fees, refunds and translator pay are read live from Payments / Payouts,
   never copied, so the books always match them. Reports, the receipt register, withholding tax
   (50 ทวิ + the ภ.ง.ด.3 list), a yearly summary for the owner's income tax and a VAT watch.
   Roles: accountant (ฝ่ายบัญชี) records; auditor (ผู้ตรวจบัญชีภายนอก) reads and exports; admin both.
   Nobody here sees customer files or job content. Every change is written to "AccountLog".
   ====================================================================== */

var ACC_WRITE = ['admin', 'accountant'];
var ACC_READ = ['admin', 'accountant', 'auditor'];
var LEDGER_COLS = [
  ['id', 'รหัสรายการ (ห้ามแก้)'],
  ['date', 'วันที่'],
  ['kind', 'ประเภท'],                        // รายรับ / รายจ่าย
  ['category', 'หมวด'],                      // code from AccountCategories
  ['description', 'รายการ'],
  ['party', 'คู่ค้า (ผู้จ่าย/ผู้รับเงิน)'],
  ['partyTaxId', 'เลขผู้เสียภาษีคู่ค้า'],
  ['partyAddress', 'ที่อยู่คู่ค้า'],
  ['docNo', 'เลขที่เอกสาร/บิล'],
  ['amount', 'จำนวนเงิน (บาท)'],             // before withholding tax
  ['wht', 'ภาษีหัก ณ ที่จ่าย (บาท)'],         // expense: we withheld it (ภ.ง.ด.3); income: the payer withheld it (tax credit)
  ['whtCertNo', 'เลขที่ 50 ทวิ'],
  ['method', 'ช่องทาง'],
  ['evidence', 'หลักฐาน (ห้ามแก้)'],           // one file per line: <Drive file id>|<name>
  ['note', 'หมายเหตุ'],
  ['status', 'สถานะ'],                       // ใช้งาน / ยกเลิก (entries are never deleted)
  ['voidReason', 'เหตุผลที่ยกเลิก'],
  ['createdAt', 'บันทึกเมื่อ'],
  ['createdBy', 'บันทึกโดย'],
  ['updatedAt', 'แก้ไขล่าสุด'],
  ['updatedBy', 'แก้ไขโดย']
];
var ACC_CAT_COLS = [
  ['code', 'รหัสหมวด (ห้ามแก้)'],
  ['kind', 'ประเภท'],
  ['nameTh', 'ชื่อหมวด (ไทย)'],
  ['nameEn', 'ชื่อหมวด (EN)'],
  ['active', 'ใช้งาน']
];
var ACC_LOG_COLS = [['at', 'เวลา'], ['by', 'ผู้ทำรายการ'], ['action', 'การกระทำ'], ['ref', 'อ้างอิง'], ['detail', 'รายละเอียด']];
var ACC_KINDS = [{ code: 'income', th: 'รายรับ' }, { code: 'expense', th: 'รายจ่าย' }];
var ACC_STATUSES = [{ code: 'active', th: 'ใช้งาน' }, { code: 'void', th: 'ยกเลิก' }];
var ACC_METHODS = ['transfer', 'cash', 'promptpay', 'card', 'cheque', 'other'];
var ACC_DEFAULT_CATS = [
  ['translation', 'income', 'ค่าบริการแปล (ช่องทางอื่น)', 'Translation (other channels)'],
  ['otherIncome', 'income', 'รายได้อื่น', 'Other income'],
  ['translatorExt', 'expense', 'ค่าจ้างผู้แปล (นอกระบบ)', 'Translators (outside the system)'],
  ['postage', 'expense', 'ค่าไปรษณีย์และขนส่ง', 'Postage and delivery'],
  ['software', 'expense', 'ซอฟต์แวร์ โดเมน และเว็บไซต์', 'Software, domain and website'],
  ['marketing', 'expense', 'โฆษณาและการตลาด', 'Advertising and marketing'],
  ['office', 'expense', 'เครื่องเขียนและวัสดุสำนักงาน', 'Stationery and office supplies'],
  ['telecom', 'expense', 'โทรศัพท์และอินเทอร์เน็ต', 'Phone and internet'],
  ['professional', 'expense', 'ค่าบริการวิชาชีพ (บัญชี/กฎหมาย)', 'Professional fees (accounting, legal)'],
  ['fees', 'expense', 'ค่าธรรมเนียมธนาคารและราชการ', 'Bank and government fees'],
  ['equipment', 'expense', 'อุปกรณ์และคอมพิวเตอร์', 'Equipment and computers'],
  ['travel', 'expense', 'ค่าเดินทาง', 'Travel'],
  ['otherExpense', 'expense', 'ค่าใช้จ่ายอื่น', 'Other expenses']
];
// Read live from other sheets; cannot be picked for a hand-written entry
var ACC_AUTO_CATS = {
  sales: ['income', 'รับชำระจากลูกค้า (ออนไลน์)', 'Customer payments (online)'],
  refund: ['income', 'คืนเงินลูกค้า', 'Refunds to customers'],
  beamFee: ['expense', 'ค่าธรรมเนียมรับชำระเงิน (Beam)', 'Payment fees (Beam)'],
  translatorPay: ['expense', 'ค่าตอบแทนผู้แปล', 'Translator pay']
};
var DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
var MONTH_RE = /^\d{4}-\d{2}$/;

function accSetup_() {
  var isNew = !ss_().getSheetByName(SHEETS.accCats);
  [[SHEETS.ledger, LEDGER_COLS], [SHEETS.accCats, ACC_CAT_COLS], [SHEETS.accLog, ACC_LOG_COLS]]
    .forEach(function (d) { addMissingColumns_(ensureSheet_(d[0], d[1]), d[1]); });
  if (isNew) {
    var t = table_(SHEETS.accCats, ACC_CAT_COLS);
    ACC_DEFAULT_CATS.forEach(function (c) { appendRow_(t, { code: c[0], kind: labelOf_(ACC_KINDS, c[1]), nameTh: c[2], nameEn: c[3], active: true }); });
  }
  var cs = ss_().getSheetByName(SHEETS.accCats), col = colIndex_(cs, 'ใช้งาน');
  if (col) cs.getRange(2, col, Math.max(cs.getMaxRows() - 1, 1), 1).insertCheckboxes();
  var ls = ss_().getSheetByName(SHEETS.ledger);
  [['ประเภท', ACC_KINDS], ['สถานะ', ACC_STATUSES]].forEach(function (d) {
    var c = colIndex_(ls, d[0]);
    if (c) ls.getRange(2, c, Math.max(ls.getMaxRows() - 1, 1), 1).setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(d[1].map(function (x) { return x.th; }), true).build());
  });
}

function accLog_(by, action, ref, detail) {
  try {
    appendRow_(table_(SHEETS.accLog, ACC_LOG_COLS), { at: new Date(), by: String(by || ''), action: action, ref: String(ref || ''), detail: text_(detail, 1000) });
  } catch (e) { console.error('accLog_: ' + e); }
}
function accClosed_() { return list_(PropertiesService.getScriptProperties().getProperty('ACC_CLOSED')).filter(function (m) { return MONTH_RE.test(m); }).sort(); }
function accOpen_(date) { if (accClosed_().indexOf(String(date).slice(0, 7)) > -1) fail_('period_closed'); }
function accYear_(v) { var y = Number(v); return y >= 2020 && y <= 2100 && Math.floor(y) === y ? y : Number(today_().slice(0, 4)); }
function accMode_(req) { return req.mode === 'test' ? 'test' : 'live'; }

function accCats_() {
  var rows = rowsIfSheet_(SHEETS.accCats, ACC_CAT_COLS).filter(function (r) { return r.code; });
  if (!rows.length) return ACC_DEFAULT_CATS.map(function (c) { return { code: c[0], kind: c[1], nameTh: c[2], nameEn: c[3], active: true }; });
  return rows.map(function (r) {
    return { code: String(r.code), kind: codeOf_(ACC_KINDS, r.kind, 'expense'), nameTh: String(r.nameTh || r.code), nameEn: String(r.nameEn || r.nameTh || r.code),
             active: r.active === '' || r.active == null ? true : bool_(r.active) };
  });
}
function accAutoCats_() {
  return Object.keys(ACC_AUTO_CATS).map(function (k) { var c = ACC_AUTO_CATS[k]; return { code: k, kind: c[0], nameTh: c[1], nameEn: c[2], auto: true }; });
}

function accEvidence_(v) {
  return String(v || '').split('\n').filter(String).map(function (l) { var i = l.indexOf('|'); return { id: i > -1 ? l.slice(0, i) : l, name: i > -1 ? l.slice(i + 1) : l }; });
}
function accEntryObj_(r, tz) {
  return {
    id: String(r.id), date: day_(r.date, tz), kind: codeOf_(ACC_KINDS, r.kind, 'expense'), category: String(r.category || ''),
    description: String(r.description || ''), party: String(r.party || ''), partyTaxId: taxId_(r.partyTaxId), partyAddress: String(r.partyAddress || ''),
    docNo: plainText_(r.docNo), amount: money_(r.amount), wht: money_(r.wht), whtCertNo: String(r.whtCertNo || ''), method: String(r.method || ''),
    evidence: accEvidence_(r.evidence), note: String(r.note || ''), status: codeOf_(ACC_STATUSES, r.status, 'active'), voidReason: String(r.voidReason || ''),
    createdAt: iso_(r.createdAt), createdBy: String(r.createdBy || ''), updatedAt: iso_(r.updatedAt), updatedBy: String(r.updatedBy || '')
  };
}
function accEntryRow_(t, id) {
  for (var i = 0; i < t.rows.length; i++) if (String(t.rows[i].id) === String(id || '-')) return t.rows[i];
  fail_('not_found');
}

// Every money line between two dates (yyyy-MM-dd, inclusive): online payments, fees, refunds, translator pay, ledger
function accRows_(from, to, mode, tz) {
  var rows = [];
  var inside = function (d) { return d && d >= from && d <= to; };
  rowsIfSheet_(SHEETS.payments, PAY_COLS).forEach(function (p) {
    if (!p.receiptNo || modeCode_(p.mode) !== mode) return;
    var no = String(p.receiptNo), d = day_(p.paidAt, tz), who = String(p.billName || p.name || '');
    if (inside(d)) {
      rows.push({ date: d, kind: 'income', category: 'sales', description: 'ใบเสร็จ ' + no + ' · งาน ' + p.jobNo, party: who, docNo: no,
                  amount: money_(p.amount), wht: 0, method: String(p.method || ''), source: 'payment', ref: no, auto: true });
      var fee = money_(Number(p.fee || 0) + Number(p.feeVat || 0));
      if (fee > 0) rows.push({ date: d, kind: 'expense', category: 'beamFee', description: 'ค่าธรรมเนียม + VAT · ใบเสร็จ ' + no, party: 'Beam Checkout', docNo: no,
                               amount: fee, wht: 0, method: '', source: 'fee', ref: no, auto: true });
    }
    var rd = day_(p.refundAt, tz);
    if (String(p.refundStatus) === 'succeeded' && inside(rd) && money_(p.refundAmount) > 0) {
      rows.push({ date: rd, kind: 'income', category: 'refund', description: 'คืนเงิน · ใบเสร็จ ' + no + (p.refundReason ? ' — ' + p.refundReason : ''), party: who, docNo: no,
                  amount: -money_(p.refundAmount), wht: 0, method: String(p.method || ''), source: 'refund', ref: no, auto: true });
    }
  });
  if (mode === 'live') {
    payoutRows_().forEach(function (p) {
      var d = day_(p.paidAt, tz);
      if (!inside(d)) return;
      rows.push({ date: d, kind: 'expense', category: 'translatorPay', description: 'ค่าตอบแทนผู้แปลเดือน ' + p.month + (p.ref ? ' · ' + p.ref : ''), party: String(p.name || p.email),
                  docNo: String(p.whtCertNo || ''), amount: money_(p.gross), wht: money_(p.wht), method: 'transfer', source: 'payout', ref: p.month + '|' + email_(p.email, true), auto: true });
    });
    rowsIfSheet_(SHEETS.ledger, LEDGER_COLS).forEach(function (r) {
      if (!r.id) return;
      var e = accEntryObj_(r, tz);
      if (!inside(e.date)) return;
      e.source = 'ledger'; e.ref = e.id;
      rows.push(e);
    });
  }
  rows.sort(function (a, b) { return a.date === b.date ? 0 : a.date < b.date ? -1 : 1; });
  return rows;
}
function accCounts_(r) { return r.status !== 'void'; }
function accSum_(rows) {
  var s = { income: 0, expense: 0, net: 0, whtWithheld: 0, whtCredit: 0 };
  rows.filter(accCounts_).forEach(function (r) {
    if (r.kind === 'income') { s.income += r.amount; s.whtCredit += r.wht; } else { s.expense += r.amount; s.whtWithheld += r.wht; }
  });
  for (var k in s) s[k] = round2_(s[k]);
  s.net = round2_(s.income - s.expense);
  return s;
}
function accCaps_(me) { return { role: me.role, canEdit: ACC_WRITE.indexOf(me.role) > -1, canReopen: me.role === 'admin', canRefund: me.role === 'admin' }; }

/* ---------- ledger ---------- */

function accLedger_(req) {
  var me = need_(req, ACC_READ);
  var tz = ss_().getSpreadsheetTimeZone(), today = today_();
  var from = DATE_RE.test(String(req.from || '')) ? String(req.from) : today.slice(0, 8) + '01';
  var to = DATE_RE.test(String(req.to || '')) ? String(req.to) : today;
  if (to < from) fail_('bad_range');
  if ((new Date(to) - new Date(from)) / 864e5 > 400) fail_('range_too_long');
  var mode = accMode_(req);
  var rows = accRows_(from, to, mode, tz);
  if (req.kind === 'income' || req.kind === 'expense') rows = rows.filter(function (r) { return r.kind === req.kind; });
  if (req.category) rows = rows.filter(function (r) { return r.category === String(req.category); });
  if (req.source === 'ledger' || req.source === 'auto') rows = rows.filter(function (r) { return req.source === 'ledger' ? !r.auto : r.auto; });
  if (req.noEvidence) rows = rows.filter(function (r) { return !r.auto && r.kind === 'expense' && r.status !== 'void' && !r.evidence.length; });
  var q = text_(req.q, 80).toLowerCase();
  if (q) rows = rows.filter(function (r) { return [r.description, r.party, r.docNo, r.note, r.ref].join(' ').toLowerCase().indexOf(q) > -1; });
  return { ok: true, from: from, to: to, mode: mode, rows: rows.slice(-2000), totals: accSum_(rows), cats: accCats_(), auto: accAutoCats_(),
           closed: accClosed_(), methods: ACC_METHODS, caps: accCaps_(me) };
}

function accSaveEntry_(req) {
  var me = need_(req, ACC_WRITE);
  var e = req.entry || {};
  var tz = ss_().getSpreadsheetTimeZone();
  var v = {
    date: String(e.date || ''), kind: String(e.kind || ''), category: String(e.category || ''), description: text_(e.description, 300),
    party: text_(e.party, 200), partyTaxId: String(e.partyTaxId || '').replace(/\D/g, ''), partyAddress: text_(e.partyAddress, 300),
    docNo: text_(e.docNo, 60), amount: round2_(e.amount), wht: round2_(e.wht || 0), method: String(e.method || 'transfer'), note: text_(e.note, 600)
  };
  if (!DATE_RE.test(v.date) || isNaN(new Date(v.date)) || v.date > today_()) fail_('invalid_date');
  if (v.kind !== 'income' && v.kind !== 'expense') fail_('invalid_choice');
  if (!accCats_().some(function (c) { return c.code === v.category && c.kind === v.kind && c.active; })) fail_('invalid_category');
  if (v.description.length < 2) fail_('description_required');
  if (!(v.amount > 0) || v.amount > 10000000) fail_('invalid_amount');
  if (v.wht < 0 || v.wht >= v.amount) fail_('invalid_wht');
  if (v.partyTaxId && v.partyTaxId.length !== 13) fail_('invalid_tax_id');
  if (v.kind === 'expense' && v.wht > 0 && (!v.party || !v.partyTaxId || !v.partyAddress)) fail_('wht_party_required');
  if (ACC_METHODS.indexOf(v.method) === -1) fail_('invalid_choice');
  accOpen_(v.date);
  var row = { date: v.date, kind: labelOf_(ACC_KINDS, v.kind), category: v.category, description: v.description, party: v.party,
              partyTaxId: keepText_(v.partyTaxId), partyAddress: v.partyAddress, docNo: keepText_(v.docNo), amount: v.amount, wht: v.wht,
              method: v.method, note: v.note };
  var id = String(e.id || ''), saved;
  withLock_(function () {
    var t = table_(SHEETS.ledger, LEDGER_COLS);
    if (id) {
      var r = accEntryRow_(t, id);
      if (codeOf_(ACC_STATUSES, r.status, 'active') === 'void') fail_('entry_void');
      accOpen_(day_(r.date, tz));
      if (v.kind === 'expense' && v.wht > 0 && !r.whtCertNo) row.whtCertNo = whtNextNo_(v.date);
      row.updatedAt = new Date(); row.updatedBy = me.email;
      var before = accEntryObj_(r, tz);
      updateRow_(t, r, row);
      saved = accEntryObj_(r, tz);
      accLog_(me.email, 'edit', id, accDiff_(before, saved));
    } else {
      id = 'AC-' + v.date.replace(/-/g, '') + '-' + Utilities.getUuid().replace(/-/g, '').slice(0, 5).toUpperCase();
      row.id = id; row.status = labelOf_(ACC_STATUSES, 'active'); row.createdAt = new Date(); row.createdBy = me.email;
      if (v.kind === 'expense' && v.wht > 0) row.whtCertNo = whtNextNo_(v.date);
      appendRow_(t, row);
      saved = accEntryObj_(accEntryRow_(table_(SHEETS.ledger, LEDGER_COLS), id), tz);
      accLog_(me.email, 'create', id, labelOf_(ACC_KINDS, v.kind) + ' ' + baht_(v.amount, true) + ' · ' + v.description);
    }
  });
  return { ok: true, entry: saved };
}
function accDiff_(a, b) {
  var out = [];
  ['date', 'kind', 'category', 'description', 'party', 'partyTaxId', 'docNo', 'amount', 'wht', 'method', 'note'].forEach(function (k) {
    if (String(a[k]) !== String(b[k])) out.push(k + ': ' + a[k] + ' → ' + b[k]);
  });
  return out.join(' · ') || 'ไม่มีการเปลี่ยนแปลง';
}

function accVoidEntry_(req) {
  var me = need_(req, ACC_WRITE);
  var reason = text_(req.reason, 300);
  if (reason.length < 3) fail_('reason_required');
  var tz = ss_().getSpreadsheetTimeZone(), out;
  withLock_(function () {
    var t = table_(SHEETS.ledger, LEDGER_COLS), r = accEntryRow_(t, req.id);
    if (codeOf_(ACC_STATUSES, r.status, 'active') === 'void') fail_('entry_void');
    accOpen_(day_(r.date, tz));
    updateRow_(t, r, { status: labelOf_(ACC_STATUSES, 'void'), voidReason: reason, updatedAt: new Date(), updatedBy: me.email });
    out = accEntryObj_(r, tz);
  });
  accLog_(me.email, 'void', out.id, reason);
  return { ok: true, entry: out };
}

/* ---------- evidence files (private Drive folder, one subfolder a month) ---------- */

function accFolder_(month) {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('ACC_FOLDER_ID'), root = null;
  if (id) { try { root = DriveApp.getFolderById(id); } catch (e) { root = null; } }
  if (!root) { root = DriveApp.createFolder('TransCOM – บัญชี (หลักฐาน)'); props.setProperty('ACC_FOLDER_ID', root.getId()); }
  return subFolder_(root, function (n) { return n === month; }, month);
}
function accUploadEvidence_(req) {
  var me = need_(req, ACC_WRITE);
  var name = safeFileName_(req.name || 'file.pdf');
  var ext = ((name.match(/\.([a-z0-9]+)$/i) || [])[1] || '').toLowerCase();
  if (['pdf', 'jpg', 'jpeg', 'png'].indexOf(ext) === -1) fail_('bad_file');
  var bytes;
  try { bytes = Utilities.base64Decode(String(req.data || '')); } catch (e) { fail_('bad_file'); }
  if (!bytes.length) fail_('bad_file');
  if (bytes.length > CONFIG.accounting.evidenceMB * 1048576) fail_('too_large');
  var tz = ss_().getSpreadsheetTimeZone();
  var r0 = accEntryRow_(table_(SHEETS.ledger, LEDGER_COLS), req.id);
  if (codeOf_(ACC_STATUSES, r0.status, 'active') === 'void') fail_('entry_void');
  if (accEvidence_(r0.evidence).length >= CONFIG.accounting.evidenceFiles) fail_('too_many_files');
  var file = accFolder_(day_(r0.date, tz).slice(0, 7)).createFile(Utilities.newBlob(bytes, mimeFor_(ext), r0.id + ' - ' + name));
  var out;
  withLock_(function () {
    var t = table_(SHEETS.ledger, LEDGER_COLS), r = accEntryRow_(t, req.id);
    var list = String(r.evidence || '').split('\n').filter(String);
    list.push(file.getId() + '|' + name.replace(/\|/g, '_'));
    updateRow_(t, r, { evidence: list.join('\n'), updatedAt: new Date(), updatedBy: me.email });
    out = accEntryObj_(r, tz);
  });
  accLog_(me.email, 'evidence', out.id, 'แนบหลักฐาน ' + name);
  return { ok: true, entry: out };
}
function accRemoveEvidence_(req) {
  var me = need_(req, ACC_WRITE);
  var tz = ss_().getSpreadsheetTimeZone(), out, gone = null;
  withLock_(function () {
    var t = table_(SHEETS.ledger, LEDGER_COLS), r = accEntryRow_(t, req.id);
    accOpen_(day_(r.date, tz));
    var list = accEvidence_(r.evidence);
    gone = list.filter(function (f) { return f.id === String(req.fileId || ''); })[0];
    if (!gone) fail_('not_found');
    updateRow_(t, r, { evidence: list.filter(function (f) { return f !== gone; }).map(function (f) { return f.id + '|' + f.name; }).join('\n'),
                       updatedAt: new Date(), updatedBy: me.email });
    out = accEntryObj_(r, tz);
  });
  try { DriveApp.getFileById(gone.id).setTrashed(true); } catch (e) { /* already gone */ }
  accLog_(me.email, 'evidence', out.id, 'ลบหลักฐาน ' + gone.name);
  return { ok: true, entry: out };
}
function accFile_(req) {
  need_(req, ACC_READ);
  var r = accEntryRow_(table_(SHEETS.ledger, LEDGER_COLS), req.id);
  var hit = accEvidence_(r.evidence).filter(function (f) { return f.id === String(req.fileId || ''); })[0];
  if (!hit) fail_('not_found');
  var file = DriveApp.getFileById(hit.id);
  return { ok: true, name: hit.name, mime: file.getMimeType(), data: Utilities.base64Encode(file.getBlob().getBytes()) };
}

/* ---------- categories ---------- */

function accCategories_(req) {
  var me = need_(req, ACC_READ);
  return { ok: true, cats: accCats_(), auto: accAutoCats_(), caps: accCaps_(me) };
}
function accSaveCategory_(req) {
  var me = need_(req, ACC_WRITE);
  var c = req.cat || {};
  var v = { kind: String(c.kind || ''), nameTh: text_(c.nameTh, 80), nameEn: text_(c.nameEn, 80), active: c.active !== false };
  if (v.nameTh.length < 2) fail_('name_required');
  withLock_(function () {
    if (!rowsIfSheet_(SHEETS.accCats, ACC_CAT_COLS).some(function (r) { return r.code; })) accSetup_();
    var t = table_(SHEETS.accCats, ACC_CAT_COLS);
    var code = String(c.code || '');
    if (code) {
      var r = find_(t, 'code', code);
      if (!r) fail_('not_found');
      updateRow_(t, r, { nameTh: v.nameTh, nameEn: v.nameEn || v.nameTh, active: v.active });   // the kind stays: entries already use it
      accLog_(me.email, 'category', code, (v.active ? '' : '(ปิดใช้งาน) ') + v.nameTh);
    } else {
      if (v.kind !== 'income' && v.kind !== 'expense') fail_('invalid_choice');
      code = 'c' + Utilities.getUuid().replace(/-/g, '').slice(0, 6);
      appendRow_(t, { code: code, kind: labelOf_(ACC_KINDS, v.kind), nameTh: v.nameTh, nameEn: v.nameEn || v.nameTh, active: true });
      accLog_(me.email, 'category', code, 'เพิ่มหมวด ' + labelOf_(ACC_KINDS, v.kind) + ': ' + v.nameTh);
    }
  });
  return accCategories_(req);
}

/* ---------- reports ---------- */

function accTotals_(rows) {
  var s = { sales: 0, refunds: 0, otherIncome: 0, income: 0, fees: 0, payouts: 0, otherExpense: 0, expense: 0, net: 0, whtCredit: 0, whtWithheld: 0 };
  rows.filter(accCounts_).forEach(function (r) {
    if (r.category === 'sales') s.sales += r.amount;
    else if (r.category === 'refund') s.refunds -= r.amount;
    else if (r.category === 'beamFee') s.fees += r.amount;
    else if (r.category === 'translatorPay') { s.payouts += r.amount; s.whtWithheld += r.wht; }
    else if (r.kind === 'income') { s.otherIncome += r.amount; s.whtCredit += r.wht; }
    else { s.otherExpense += r.amount; s.whtWithheld += r.wht; }
  });
  s.income = s.sales - s.refunds + s.otherIncome;
  s.expense = s.fees + s.payouts + s.otherExpense;
  s.net = s.income - s.expense;
  for (var k in s) s[k] = round2_(s[k]);
  return s;
}
function accByCategory_(rows, th) {
  var map = {}, names = {};
  accCats_().concat(accAutoCats_()).forEach(function (c) { names[c.code] = c; });
  rows.filter(accCounts_).forEach(function (r) {
    var k = r.kind + '|' + r.category;
    if (!map[k]) map[k] = { kind: r.kind, code: r.category, nameTh: names[r.category] ? names[r.category].nameTh : r.category,
                            nameEn: names[r.category] ? names[r.category].nameEn : r.category, amount: 0, count: 0 };
    map[k].amount = round2_(map[k].amount + r.amount); map[k].count++;
  });
  return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return a.kind === b.kind ? Math.abs(b.amount) - Math.abs(a.amount) : a.kind === 'income' ? -1 : 1; });
}
function accReport_(req) {
  var me = need_(req, ACC_READ);
  var tz = ss_().getSpreadsheetTimeZone(), year = accYear_(req.year), mode = accMode_(req);
  var rows = accRows_(year + '-01-01', year + '-12-31', mode, tz);
  var months = [];
  for (var m = 1; m <= 12; m++) {
    var key = year + '-' + (m < 10 ? '0' : '') + m;
    var s = accTotals_(rows.filter(function (r) { return r.date.slice(0, 7) === key; }));
    s.month = key;
    months.push(s);
  }
  return { ok: true, year: year, mode: mode, months: months, totals: accTotals_(rows), byCategory: accByCategory_(rows), closed: accClosed_(), caps: accCaps_(me) };
}

// Receipt register: every receipt of the year, and any gap in the running numbers
function accReceipts_(req) {
  need_(req, ACC_READ);
  var tz = ss_().getSpreadsheetTimeZone(), year = String(accYear_(req.year)), mode = accMode_(req);
  var list = rowsIfSheet_(SHEETS.payments, PAY_COLS).filter(function (p) {
    return p.receiptNo && modeCode_(p.mode) === mode && day_(p.paidAt, tz).slice(0, 4) === year;
  }).map(function (p) {
    var o = payObj_(p, tz, true);
    return { no: o.receiptNo, date: o.paidDay, jobNo: o.jobNo, name: String(p.billName || p.name || ''), taxId: taxId_(p.billTaxId),
             amount: o.amount, method: o.method, status: o.status, refundAmount: o.refundAmount, refundDay: o.refundDay, receiptUrl: o.receiptUrl };
  }).sort(function (a, b) { return a.no < b.no ? -1 : a.no > b.no ? 1 : 0; });
  var series = {};
  list.forEach(function (r) {
    var m = /^(.*-)(\d{3,})$/.exec(r.no);
    if (!m) return;
    var s = series[m[1]] || (series[m[1]] = { prefix: m[1], nums: [] });
    s.nums.push(Number(m[2]));
  });
  var out = Object.keys(series).map(function (k) {
    var s = series[k], max = Math.max.apply(null, s.nums), have = {}, gaps = [];
    s.nums.forEach(function (n) { have[n] = true; });
    for (var i = 1; i <= max; i++) if (!have[i]) gaps.push(s.prefix + ('0000' + i).slice(-5));
    return { prefix: s.prefix, count: s.nums.length, first: s.prefix + ('0000' + Math.min.apply(null, s.nums)).slice(-5), last: s.prefix + ('0000' + max).slice(-5), gaps: gaps.slice(0, 200) };
  });
  var total = round2_(list.reduce(function (a, r) { return a + r.amount; }, 0));
  var refunded = round2_(list.reduce(function (a, r) { return a + (r.refundAmount || 0); }, 0));
  return { ok: true, year: Number(year), mode: mode, receipts: list, series: out, total: total, refunded: refunded };
}

/* ---------- withholding tax: 50 ทวิ numbers, the ภ.ง.ด.3 list, the certificate ---------- */

// Book = Buddhist year, number runs from 0001 each year and is never reused
function whtNextNo_(date) {
  var be = Number(String(date).slice(0, 4)) + 543;
  var props = PropertiesService.getScriptProperties();
  var key = 'WHT_SEQ_' + be;
  var n = (parseInt(props.getProperty(key) || '0', 10) || 0) + 1;
  props.setProperty(key, String(n));
  return be + '/' + ('000' + n).slice(-4);
}
function accWhtRows_(month, tz) {
  var trs = {};
  rowsIfSheet_(SHEETS.translators, TRANSLATOR_COLS).forEach(function (r) { if (r.email) trs[email_(r.email, true)] = translatorObj_(r, tz); });
  var out = [];
  payoutRows_().forEach(function (p) {
    var d = day_(p.paidAt, tz);
    if (d.slice(0, 7) !== month || !(money_(p.wht) > 0)) return;
    var tr = trs[email_(p.email, true)] || {};
    out.push({ source: 'payout', key: p.month + '|' + email_(p.email, true), certNo: String(p.whtCertNo || ''), name: String(tr.name || p.name || ''),
               taxId: String(tr.idNumber || ''), address: String(tr.address || ''), payDate: d, amount: money_(p.gross), wht: money_(p.wht),
               text: CONFIG.accounting.whtIncomeText, ref: 'ค่าตอบแทนเดือน ' + p.month });
  });
  rowsIfSheet_(SHEETS.ledger, LEDGER_COLS).forEach(function (r) {
    if (!r.id) return;
    var e = accEntryObj_(r, tz);
    if (e.status === 'void' || e.kind !== 'expense' || !(e.wht > 0) || e.date.slice(0, 7) !== month) return;
    out.push({ source: 'ledger', key: e.id, certNo: e.whtCertNo, name: e.party, taxId: e.partyTaxId, address: e.partyAddress, payDate: e.date,
               amount: e.amount, wht: e.wht, text: e.description, ref: e.id });
  });
  return out.sort(function (a, b) { return a.payDate < b.payDate ? -1 : a.payDate > b.payDate ? 1 : 0; });
}
// Older payouts (paid before Phase 8) get their certificate number the first time they are listed
function accWhtNumber_(rows) {
  var need = rows.filter(function (r) { return !r.certNo && r.source === 'payout'; });
  if (!need.length) return;
  withLock_(function () {
    var t = table_(SHEETS.payouts, PAYOUT_COLS);
    need.forEach(function (w) {
      var p = t.rows.filter(function (x) { return x.month + '|' + email_(x.email, true) === w.key; })[0];
      if (!p) return;
      if (!p.whtCertNo) updateRow_(t, p, { whtCertNo: whtNextNo_(w.payDate) });
      w.certNo = String(p.whtCertNo);
    });
  });
}
function nextMonth_(month) {
  var y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7)) + 1;
  if (m > 12) { m = 1; y++; }
  return y + '-' + (m < 10 ? '0' : '') + m;
}
function accWht_(req) {
  var me = need_(req, ACC_READ);
  var tz = ss_().getSpreadsheetTimeZone();
  var month = MONTH_RE.test(String(req.month || '')) ? String(req.month) : recentMonths_(2, tz)[1];
  var rows = accWhtRows_(month, tz);
  accWhtNumber_(rows);
  var nm = nextMonth_(month);
  return { ok: true, month: month, months: recentMonths_(24, tz), rows: rows,
           totals: { count: rows.length, amount: round2_(rows.reduce(function (a, r) { return a + r.amount; }, 0)), wht: round2_(rows.reduce(function (a, r) { return a + r.wht; }, 0)) },
           due: nm + '-07', dueOnline: nm + '-15', payer: sellerInfo_(), payerIsCompany: CONFIG.accounting.payerIsCompany,
           translatorWithhold: CONFIG.translator.withhold, caps: accCaps_(me) };
}
// One certificate (50 ทวิ). Translators may open their own; accounting roles any.
function whtCert_(req) {
  var me = need_(req, ['admin', 'accountant', 'auditor', 'staff']);
  var tz = ss_().getSpreadsheetTimeZone();
  var source = req.source === 'ledger' ? 'ledger' : 'payout', key = String(req.key || '');
  var month;
  if (source === 'payout') {
    var p = payoutRows_().filter(function (x) { return x.month + '|' + email_(x.email, true) === key; })[0];
    if (!p) fail_('not_found');
    if (me.role === 'staff' && email_(p.email, true) !== me.email) fail_('not_found');
    month = day_(p.paidAt, tz).slice(0, 7);
  } else {
    if (me.role === 'staff') fail_('not_found');
    month = accEntryObj_(accEntryRow_(table_(SHEETS.ledger, LEDGER_COLS), key), tz).date.slice(0, 7);
  }
  var rows = accWhtRows_(month, tz).filter(function (r) { return r.source === source && r.key === key; });
  if (!rows.length) fail_('not_found');
  accWhtNumber_(rows);
  var all = accWhtRows_(month, tz), seq = 0;
  all.forEach(function (r, i) { if (r.source === source && r.key === key) seq = i + 1; });   // line on that month's ภ.ง.ด.3 attachment
  var w = rows[0], s = sellerInfo_();
  return { ok: true, cert: { seq: seq, certNo: w.certNo, book: w.certNo.split('/')[0], no: w.certNo.split('/')[1], payDate: w.payDate, amount: w.amount, wht: w.wht,
    text: w.text, row: CONFIG.accounting.whtIncomeRow, form: 'pnd3',
    payer: { name: s.owner, shop: s.name, taxId: s.taxId, address: s.address },
    payee: { name: w.name, taxId: w.taxId, address: w.address } } };
}

/* ---------- the owner's income tax (ภ.ง.ด.94 half year, ภ.ง.ด.90 full year) and the VAT watch ---------- */

function accTaxYear_(req) {
  need_(req, ACC_READ);
  var tz = ss_().getSpreadsheetTimeZone(), year = accYear_(req.year), mode = accMode_(req);
  var rows = accRows_(year + '-01-01', year + '-12-31', mode, tz);
  var pick = function (list) {
    var s = accTotals_(list);
    return { income: s.income, expense: s.expense, flat: round2_(s.income * CONFIG.accounting.flatExpensePercent / 100), whtCredit: s.whtCredit, net: s.net };
  };
  return { ok: true, year: year, mode: mode, half: pick(rows.filter(function (r) { return r.date <= year + '-06-30'; })), full: pick(rows),
           byCategory: accByCategory_(rows).filter(function (c) { return c.kind === 'expense'; }), flatPercent: CONFIG.accounting.flatExpensePercent };
}
function vatStatus_(year) {
  var tz = ss_().getSpreadsheetTimeZone();
  var s = accTotals_(accRows_(year + '-01-01', year + '-12-31', 'live', tz));
  var limit = CONFIG.accounting.vatThreshold, pct = limit ? round2_(s.income / limit * 100) : 0;
  return { year: year, income: s.income, threshold: limit, percent: pct, warnPercent: CONFIG.accounting.vatWarnPercent,
           level: s.income > limit ? 'over' : pct >= CONFIG.accounting.vatWarnPercent ? 'warn' : 'ok' };
}
// Daily (from purgeDueJobs): email the owner once a year at the warning share, and once more over the line
function vatWatch_() {
  var year = Number(today_().slice(0, 4)), v = vatStatus_(year);
  if (v.level === 'ok') return null;
  var props = PropertiesService.getScriptProperties(), key = 'VAT_ALERT_' + year, sent = props.getProperty(key) || '';
  if (sent === 'over' || sent === v.level) return null;
  props.setProperty(key, v.level);
  var title = v.level === 'over' ? 'รายรับปี ' + (year + 543) + ' เกินเกณฑ์จดทะเบียน VAT แล้ว' : 'รายรับปี ' + (year + 543) + ' ใกล้เกณฑ์จดทะเบียน VAT';
  try {
    MailApp.sendEmail({ to: providerEmail_(), name: CONFIG.serviceName, subject: title,
      htmlBody: mailLayout_({ th: true, title: title, intro: ['รายรับสะสมตั้งแต่ 1 มกราคม: <b>' + baht_(v.income, true) + '</b> (' + v.percent + '% ของ ' + baht_(v.threshold, true) + ')',
        v.level === 'over' ? 'ผู้ประกอบการที่มีรายรับเกิน 1.8 ล้านบาทต่อปีต้องจดทะเบียนภาษีมูลค่าเพิ่มภายใน 30 วันนับจากวันที่รายรับเกิน โปรดปรึกษาผู้ทำบัญชีโดยเร็ว'
                           : 'โปรดวางแผนกับผู้ทำบัญชีล่วงหน้า หากรายรับเกิน 1.8 ล้านบาทต่อปีต้องจดทะเบียนภาษีมูลค่าเพิ่ม'],
        button: { label: 'เปิดหน้าบัญชี', url: CONFIG.siteUrl + '/#account' } }) });
  } catch (e) { console.error('vat mail: ' + e); }
  accLog_('system', 'vat', String(year), title);
  return v.level;
}

/* ---------- overview, closing a month, the change log ---------- */

function accOverview_(req) {
  var me = need_(req, ACC_READ);
  var tz = ss_().getSpreadsheetTimeZone(), today = today_(), year = Number(today.slice(0, 4)), month = today.slice(0, 7);
  var ytd = accRows_(year + '-01-01', today, 'live', tz);
  var last = recentMonths_(2, tz)[1];
  var missing = ytd.filter(function (r) { return r.source === 'ledger' && r.kind === 'expense' && r.status !== 'void' && !r.evidence.length; }).length;
  var jt = table_(SHEETS.jobs, JOB_COLS);
  var unpaid = rowsIfSheet_(SHEETS.translators, TRANSLATOR_COLS).filter(function (r) { return r.email; }).map(function (r) {
    var tr = translatorObj_(r, tz); return statement_(tr.email, last, tr.rate, tz, jt);
  }).filter(function (s) { return s.jobs.length && !s.paid; });
  var wht = accWhtRows_(last, tz);
  return { ok: true, month: month, lastMonth: last,
           thisMonth: accTotals_(ytd.filter(function (r) { return r.date.slice(0, 7) === month; })), ytd: accTotals_(ytd),
           vat: vatStatus_(year), missingEvidence: missing,
           payouts: { month: last, count: unpaid.length, net: round2_(unpaid.reduce(function (a, s) { return a + s.net; }, 0)) },
           wht: { month: last, count: wht.length, tax: round2_(wht.reduce(function (a, r) { return a + r.wht; }, 0)), due: nextMonth_(last) + '-07', dueOnline: nextMonth_(last) + '-15' },
           closed: accClosed_(), caps: accCaps_(me) };
}
function accClose_(req) {
  var me = need_(req, ACC_WRITE);
  var month = String(req.month || '');
  if (!MONTH_RE.test(month) || month >= today_().slice(0, 7)) fail_('bad_month');   // only months that have ended
  var close = req.close !== false;
  if (!close && me.role !== 'admin') fail_('forbidden');
  var list = accClosed_().filter(function (m) { return m !== month; });
  if (close) list.push(month);
  PropertiesService.getScriptProperties().setProperty('ACC_CLOSED', list.sort().join(','));
  accLog_(me.email, close ? 'close' : 'reopen', month, close ? 'ปิดงวดบัญชี' : 'เปิดงวดบัญชีอีกครั้ง');
  return { ok: true, closed: accClosed_() };
}
function accLogList_(req) {
  need_(req, ACC_READ);
  var tz = ss_().getSpreadsheetTimeZone();
  var rows = rowsIfSheet_(SHEETS.accLog, ACC_LOG_COLS).filter(function (r) { return r.action; }).slice(-300).reverse().map(function (r) {
    return { at: iso_(r.at), day: day_(r.at, tz), by: String(r.by || ''), action: String(r.action), ref: String(r.ref || ''), detail: String(r.detail || '') };
  });
  return { ok: true, log: rows };
}

/* ======================================================================
   Documents on the shop's letterhead (owner 2026-11-19): A4, Sarabun throughout.
   HTML → Google Doc (Drive import) → letterhead header/footer + one font → PDF. A plain PDF if any step fails.
   createLetterhead() (run once in the editor) makes a Google Docs letterhead template in Drive.
   The logo comes from the live site (img/letterhead-logo.png); address + tax ID from Script Properties.
   ====================================================================== */

var DOC_FONT = 'Sarabun';
var DOC_NAVY = '#01417b', DOC_BLUE = '#006192', DOC_GREY = '#566072';

function letterheadLogo_() {
  try {
    var r = UrlFetchApp.fetch(CONFIG.siteUrl + '/img/letterhead-logo.png', { muteHttpExceptions: true });
    return r.getResponseCode() === 200 ? r.getBlob() : null;
  } catch (e) { return null; }
}

// HTML → a Google Doc in Drive (Drive API import keeps headings, lists and tables)
function htmlToDoc_(html, name) {
  var boundary = 'tc' + Utilities.getUuid().replace(/-/g, '');
  var body = '--' + boundary + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' +
    JSON.stringify({ name: name, mimeType: 'application/vnd.google-apps.document' }) + '\r\n--' + boundary +
    '\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n' + html + '\r\n--' + boundary + '--';
  var res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id', {
    method: 'post', contentType: 'multipart/related; boundary=' + boundary, payload: Utilities.newBlob(body).getBytes(),
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (res.getResponseCode() >= 300) throw new Error('drive import ' + res.getResponseCode() + ' ' + String(res.getContentText()).slice(0, 200));
  return JSON.parse(res.getContentText()).id;
}

// A thin coloured bar: a one-row table with filled cells (Docs has no coloured rules)
function docBar_(section, height) {
  var t = section.appendTable([['', '']]);
  t.setBorderWidth(0);
  [[0, DOC_NAVY, 380], [1, DOC_BLUE, 103]].forEach(function (c) {
    var cell = t.getCell(0, c[0]);
    cell.setBackgroundColor(c[1]).setWidth(c[2]).setPaddingTop(0).setPaddingBottom(0).setPaddingLeft(0).setPaddingRight(0);
    cell.getChild(0).asParagraph().setSpacingBefore(0).setSpacingAfter(0).setLineSpacing(1).editAsText().setFontSize(height || 2);
  });
  return t;
}
function docLine_(cell, text, size, color, bold) {
  var p = cell.appendParagraph(text);
  p.setAlignment(DocumentApp.HorizontalAlignment.RIGHT).setSpacingBefore(0).setSpacingAfter(0).setLineSpacing(1);
  p.editAsText().setFontSize(size).setForegroundColor(color).setBold(!!bold);
  return p;
}

// Header: logo left, shop name + contacts right, navy/blue bar. Footer: bar, address + tax ID, contacts.
function letterhead_(doc) {
  var s = sellerInfo_();
  var body = doc.getBody();
  body.setPageWidth(595.28).setPageHeight(841.89)                 // A4
      .setMarginTop(34).setMarginBottom(34).setMarginLeft(57).setMarginRight(51);
  var header = doc.getHeader() || doc.addHeader();
  header.clear();
  var t = header.appendTable([['', '']]);
  t.setBorderWidth(0);
  var c0 = t.getCell(0, 0), c1 = t.getCell(0, 1);
  c0.setWidth(170).setPaddingLeft(0).setPaddingTop(0).setPaddingBottom(4);
  c1.setWidth(313).setPaddingRight(0).setPaddingTop(0).setPaddingBottom(4).setVerticalAlignment(DocumentApp.VerticalAlignment.BOTTOM);
  var logo = letterheadLogo_();
  if (logo) {
    var img = c0.getChild(0).asParagraph().appendInlineImage(logo);
    var w = 150;
    img.setHeight(Math.round(img.getHeight() * w / img.getWidth())).setWidth(w);
  } else {
    c0.getChild(0).asParagraph().appendText(CONFIG.serviceName).setFontSize(20).setBold(true).setForegroundColor(DOC_NAVY);
  }
  var first = c1.getChild(0).asParagraph();
  first.appendText(s.name).setFontSize(14).setBold(true).setForegroundColor(DOC_NAVY);
  first.setAlignment(DocumentApp.HorizontalAlignment.RIGHT).setSpacingAfter(0);
  docLine_(c1, 'ทรานส์คอม แลงเกวจ เซอร์วิส · บริการแปลเอกสารและรับรองคำแปล', 9, DOC_GREY);
  docLine_(c1, 'โทร ' + s.phone + '  ·  ' + s.email, 9, DOC_GREY);
  docLine_(c1, s.web + '  ·  LINE ' + CONFIG.lineId, 9, DOC_BLUE);
  docBar_(header, 2);
  var footer = doc.getFooter() || doc.addFooter();
  footer.clear();
  docBar_(footer, 1);
  var addr = [s.address, s.taxId ? 'เลขประจำตัวผู้เสียภาษี ' + s.taxId : ''].filter(String).join('  ·  ');
  [addr, 'โทร ' + s.phone + '  ·  ' + s.email + '  ·  ' + s.web].filter(String).forEach(function (line) {
    var p = footer.appendParagraph(line);
    p.setAlignment(DocumentApp.HorizontalAlignment.CENTER).setSpacingBefore(0).setSpacingAfter(0);
    p.editAsText().setFontSize(8).setForegroundColor(DOC_GREY).setBold(false);
  });
  // one font everywhere (Thai and Latin alike)
  [body, header, footer].forEach(function (sec) { try { sec.editAsText().setFontFamily(DOC_FONT); } catch (e) { console.error('font: ' + e); } });
}

// HTML → PDF on the letterhead; falls back to the plain HTML → PDF conversion
function docPdf_(html, name) {
  var id = null;
  try {
    id = htmlToDoc_(html, name);
    var doc = DocumentApp.openById(id);
    letterhead_(doc);
    doc.saveAndClose();
    return DriveApp.getFileById(id).getAs('application/pdf').setName(name + '.pdf');
  } catch (e) {
    console.error('docPdf_ (plain PDF instead): ' + e);
    return Utilities.newBlob(html, 'text/html', 'doc.html').getAs('application/pdf').setName(name + '.pdf');
  } finally {
    if (id) { try { DriveApp.getFileById(id).setTrashed(true); } catch (e) { /* already gone */ } }
  }
}

// Run once in the editor: a letterhead template in Google Docs (File → Make a copy for each letter)
function createLetterhead() {
  var doc = DocumentApp.create('TransCOM – กระดาษหัวจดหมาย (A4)');
  letterhead_(doc);
  var body = doc.getBody();
  body.clear();
  ['วันที่ ', '', 'เรื่อง ', 'เรียน ', '', '(ข้อความ)', '', '', 'ขอแสดงความนับถือ', '', '', '(' + CONFIG.sellerOwner + ')', CONFIG.sellerName]
    .forEach(function (line, i) {
      var p = i === 0 ? body.getChild(0).asParagraph().setText(line) : body.appendParagraph(line);
      if (i === 0) p.setAlignment(DocumentApp.HorizontalAlignment.RIGHT);
      if (i >= 8) p.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
    });
  body.editAsText().setFontFamily(DOC_FONT).setFontSize(12).setForegroundColor('#1d2433');
  doc.saveAndClose();
  console.log('กระดาษหัวจดหมาย: ' + doc.getUrl());
  return doc.getUrl();
}

/* ======================================================================
   Error codes + problem reports (owner 2026-11-30)
   An unexpected server error gets a reference code (E-yyMMdd-XXXX) that the pop-up shows; the details go to
   "ErrorLog" (no request data — only the action, the message and the stack). Anyone can send a problem report
   (text, optional e-mail, optional screenshot, the page and browser details, recent reference codes) →
   "Reports" sheet + screenshot in a private Drive folder + e-mail to the shop. Admin reads both on the website.
   ====================================================================== */

var ERROR_COLS = [['at', 'เวลา'], ['ref', 'รหัสอ้างอิง'], ['action', 'คำสั่ง'], ['message', 'ข้อความ'], ['stack', 'รายละเอียด (stack)']];
var REPORT_COLS = [
  ['id', 'เลขที่รายงาน'],
  ['at', 'แจ้งเมื่อ'],
  ['status', 'สถานะ'],                 // ใหม่ / กำลังแก้ / แก้แล้ว
  ['email', 'อีเมลผู้แจ้ง'],
  ['name', 'ชื่อผู้แจ้ง'],
  ['page', 'หน้า'],
  ['ref', 'รหัสอ้างอิง'],
  ['text', 'รายละเอียดปัญหา'],
  ['tech', 'ข้อมูลอุปกรณ์'],
  ['shot', 'ภาพหน้าจอ (ห้ามแก้)'],      // <Drive file id>|<name>
  ['note', 'บันทึก (แอดมิน)'],
  ['updatedAt', 'แก้ไขล่าสุด'],
  ['updatedBy', 'แก้ไขโดย'],
  ['batch', 'รอบแก้ไข']                // B-<yyyy-MM-dd>, set when exported for the developer
];
var REPORT_STATUSES = [{ code: 'new', th: 'ใหม่' }, { code: 'working', th: 'กำลังแก้' }, { code: 'sent', th: 'ส่งผู้พัฒนาแล้ว' }, { code: 'done', th: 'แก้แล้ว' }];
var REF_CHARS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

function refCode_(prefix) {
  var hex = Utilities.getUuid().replace(/-/g, ''), out = '';
  for (var i = 0; i < 4; i++) out += REF_CHARS.charAt(parseInt(hex.substr(i * 2, 2), 16) % REF_CHARS.length);
  var d = Utilities.formatDate(new Date(), ss_().getSpreadsheetTimeZone(), 'yyyy-MM-dd').replace(/-/g, '').slice(2);
  return prefix + '-' + d + '-' + out;
}
// Called from doPost for errors that were not expected (no err.code)
function logError_(action, err) {
  var ref = 'E-000000-0000';
  try {
    ref = refCode_('E');
    appendRow_(table_(SHEETS.errors, ERROR_COLS), { at: new Date(), ref: ref, action: text_(action, 60),
      message: text_(err && err.message || err, 500), stack: String(err && err.stack || '').slice(0, 2000) });
  } catch (e) { console.error('logError_: ' + e); }
  return ref;
}

function reportsFolder_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('REPORTS_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* deleted: make a new one */ } }
  var f = DriveApp.createFolder('TransCOM – รายงานปัญหา (ส่วนตัว)');
  props.setProperty('REPORTS_FOLDER_ID', f.getId());
  return f;
}

// Public: a problem report. Signed-in people are recognised; guests may leave an e-mail.
function reportProblem_(req) {
  if (req.hp) fail_('rejected');
  var r = req.report || {};
  var who = '', name = '';
  if (req.token) { try { who = auth_(req.token); } catch (e) { who = ''; } }
  if (who) { var u = find_(table_(SHEETS.users, USER_COLS), 'email', who); name = u ? String(u.name || '') : ''; }
  var email = who || (r.email ? email_(r.email) : '');
  var text = String(r.text == null ? '' : r.text).replace(/\r/g, '').trim().slice(0, 3000);
  if (text.length < 10) fail_('report_text');
  var cache = CacheService.getScriptCache();
  var key = 'rep:' + (email || 'guest'), n = parseInt(cache.get(key) || '0', 10), all = parseInt(cache.get('rep:all') || '0', 10);
  if (n >= (email ? 5 : 20) || all >= 60) fail_('rate_limited');
  cache.put(key, String(n + 1), 3600); cache.put('rep:all', String(all + 1), 3600);
  var shot = '';
  if (req.shot && req.shot.data) {
    var nm = safeFileName_(req.shot.name || 'screenshot.png');
    var ext = ((nm.match(/\.([a-z0-9]+)$/i) || [])[1] || '').toLowerCase();
    if (['png', 'jpg', 'jpeg', 'webp'].indexOf(ext) === -1) fail_('bad_file');
    var bytes;
    try { bytes = Utilities.base64Decode(String(req.shot.data)); } catch (e) { fail_('bad_file'); }
    if (!bytes.length) fail_('bad_file');
    if (bytes.length > 5 * 1048576) fail_('too_large');
    var mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    var f = reportsFolder_().createFile(Utilities.newBlob(bytes, mime, nm));
    shot = f.getId() + '|' + nm.replace(/\|/g, '_');
  }
  var id = refCode_('R');
  var row = { id: id, at: new Date(), status: labelOf_(REPORT_STATUSES, 'new'), email: email, name: text_(name, 120),
              page: text_(r.page, 120), ref: text_(r.ref, 200), text: text, tech: String(r.tech == null ? '' : r.tech).slice(0, 3000), shot: shot };
  withLock_(function () { appendRow_(table_(SHEETS.reports, REPORT_COLS), row); });
  try {
    MailApp.sendEmail({ to: providerEmail_(), name: CONFIG.serviceName, replyTo: email || undefined,
      subject: 'รายงานปัญหา ' + id + (row.ref ? ' (' + row.ref + ')' : ''),
      htmlBody: mailLayout_({ th: true, title: 'มีผู้แจ้งปัญหาการใช้งาน', intro: [
        'เลขที่ ' + id + ' · ' + esc_(email || 'ไม่ระบุอีเมล') + (row.page ? ' · หน้า ' + esc_(row.page) : ''),
        row.ref ? 'รหัสอ้างอิง: ' + esc_(row.ref) : '',
        esc_(text).replace(/\n/g, '<br>')].filter(String),
        button: { label: 'เปิดหน้ารายงานปัญหา', url: CONFIG.siteUrl + '/#account' } }) });
  } catch (e) { console.error('report mail: ' + e); }
  return { ok: true, id: id };
}

function reportObj_(r, tz) {
  var shot = String(r.shot || ''), i = shot.indexOf('|');
  return { id: String(r.id), at: iso_(r.at), day: day_(r.at, tz), status: codeOf_(REPORT_STATUSES, r.status, 'new'),
           email: String(r.email || ''), name: String(r.name || ''), page: String(r.page || ''), ref: String(r.ref || ''),
           text: String(r.text || ''), tech: String(r.tech || ''), shot: shot ? { id: shot.slice(0, i), name: shot.slice(i + 1) } : null,
           note: String(r.note || ''), updatedAt: iso_(r.updatedAt), updatedBy: String(r.updatedBy || ''), batch: String(r.batch || '') };
}
function adminReports_(req) {
  need_(req, ['admin']);
  var tz = ss_().getSpreadsheetTimeZone();
  var reports = rowsIfSheet_(SHEETS.reports, REPORT_COLS).filter(function (r) { return r.id; }).map(function (r) { return reportObj_(r, tz); }).reverse();
  var errors = rowsIfSheet_(SHEETS.errors, ERROR_COLS).filter(function (r) { return r.ref; }).slice(-200).reverse().map(function (r) {
    return { at: iso_(r.at), day: day_(r.at, tz), ref: String(r.ref), action: String(r.action || ''), message: String(r.message || ''), stack: String(r.stack || '') };
  });
  var batches = {};
  reports.forEach(function (r) {
    if (!r.batch) return;
    var b = batches[r.batch] || (batches[r.batch] = { batch: r.batch, count: 0, open: 0 });
    b.count++; if (r.status !== 'done') b.open++;
  });
  return { ok: true, reports: reports.slice(0, 300), errors: errors,
           batches: Object.keys(batches).sort().reverse().map(function (k) { return batches[k]; }).slice(0, 24),
           lastExport: PropertiesService.getScriptProperties().getProperty('REPORT_LAST_EXPORT') || '',
           counts: { new: reports.filter(function (r) { return r.status === 'new'; }).length,
                     open: reports.filter(function (r) { return r.status === 'new' || r.status === 'working'; }).length, total: reports.length } };
}
function adminReportUpdate_(req) {
  var me = need_(req, ['admin']);
  var status = String(req.status || '');
  if (status && !REPORT_STATUSES.some(function (s) { return s.code === status; })) fail_('invalid_choice');
  withLock_(function () {
    var t = table_(SHEETS.reports, REPORT_COLS), r = find_(t, 'id', String(req.id || ''));
    if (!r) fail_('not_found');
    var ch = { updatedAt: new Date(), updatedBy: me.email };
    if (status) ch.status = labelOf_(REPORT_STATUSES, status);
    if (req.note !== undefined) ch.note = text_(req.note, 1000);
    updateRow_(t, r, ch);
  });
  return adminReports_(req);
}
function adminReportFile_(req) {
  need_(req, ['admin']);
  var r = find_(table_(SHEETS.reports, REPORT_COLS), 'id', String(req.id || ''));
  var o = r ? reportObj_(r, ss_().getSpreadsheetTimeZone()) : null;
  if (!o || !o.shot) fail_('not_found');
  var file = DriveApp.getFileById(o.shot.id);
  return { ok: true, name: o.shot.name, mime: file.getMimeType(), data: Utilities.base64Encode(file.getBlob().getBytes()) };
}

/* ---------- fix rounds: export for the developer → fix → mark the round fixed (owner 2026-12-01) ----------
   Export takes every open report (ใหม่ / กำลังแก้), gives them a round code (B-<yyyy-MM-dd>), marks them "ส่งผู้พัฒนาแล้ว"
   and returns one zip: bugs.md (no e-mails, names or phone numbers; matching ErrorLog details; system errors since the
   last export, grouped) + the screenshots. When the update is live, the admin marks the whole round fixed (optionally
   e-mailing the people who left an address). Monthly summary e-mail: reportsDigest (trigger, 1st of the month). */

function scrub_(s) {
  return String(s || '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[อีเมล]')
    .replace(/(^|[^\d])0\d[\d\s-]{7,11}\d(?!\d)/g, '$1[เบอร์โทร]')
    .replace(/\b\d{13}\b/g, '[เลข 13 หลัก]');
}
function refsIn_(s) { return String(s || '').match(/\b[ECJS]-\d{6}-[2-9A-HJKMNP-Z]{4}\b/g) || []; }
function errorGroups_(errs) {
  var map = {};
  errs.forEach(function (e) {
    var k = e.action + '|' + e.message;
    if (!map[k]) map[k] = { action: e.action, message: e.message, count: 0, first: e.at, last: e.at, refs: [], stack: e.stack };
    var g = map[k]; g.count++; if (e.at < g.first) g.first = e.at; if (e.at > g.last) g.last = e.at;
    if (g.refs.length < 5) g.refs.push(e.ref);
  });
  return Object.keys(map).map(function (k) { return map[k]; }).sort(function (a, b) { return b.count - a.count; });
}

function adminReportExport_(req) {
  var me = need_(req, ['admin']);
  var tz = ss_().getSpreadsheetTimeZone(), today = today_();
  var props = PropertiesService.getScriptProperties();
  var since = props.getProperty('REPORT_LAST_EXPORT') || '';
  var batch = 'B-' + today, picked = [];
  withLock_(function () {
    var t = table_(SHEETS.reports, REPORT_COLS);
    // a second export on the same day joins that day's round
    t.rows.forEach(function (r) {
      if (!r.id) return;
      var st = codeOf_(REPORT_STATUSES, r.status, 'new');
      if (st !== 'new' && st !== 'working') return;
      updateRow_(t, r, { status: labelOf_(REPORT_STATUSES, 'sent'), batch: batch, updatedAt: new Date(), updatedBy: me.email });
      picked.push(reportObj_(r, tz));
    });
  });
  var errs = rowsIfSheet_(SHEETS.errors, ERROR_COLS).filter(function (r) { return r.ref; }).map(function (r) {
    return { at: iso_(r.at), ref: String(r.ref), action: String(r.action || ''), message: String(r.message || ''), stack: String(r.stack || '') };
  });
  var byRef = {};
  errs.forEach(function (e) { byRef[e.ref] = e; });
  var newErrs = errs.filter(function (e) { return !since || e.at > since; });
  var L = [];
  L.push('# TransCOM — รายงานปัญหา รอบ ' + batch);
  L.push('');
  L.push('- ส่งออกเมื่อ: ' + Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd') + ' โดยผู้ดูแลระบบ');
  L.push('- รายงานจากผู้ใช้: ' + picked.length + ' เรื่อง · ข้อผิดพลาดของระบบ' + (since ? 'ตั้งแต่ส่งออกครั้งก่อน (' + since.slice(0, 10) + ')' : 'ทั้งหมด') + ': ' + newErrs.length + ' ครั้ง');
  L.push('- ตัดอีเมล ชื่อ เบอร์โทร และเลข 13 หลักออกแล้ว');
  L.push('');
  L.push('## รายงานจากผู้ใช้');
  if (!picked.length) L.push('', '_ไม่มี_');
  picked.forEach(function (r, i) {
    L.push('', '### ' + (i + 1) + '. ' + r.id + ' (' + r.day + ', หน้า ' + (r.page || '-') + ')');
    L.push('', '> ' + scrub_(r.text).replace(/\n/g, '\n> '));
    var refs = refsIn_(r.ref + ' ' + r.tech).filter(function (x, j, a) { return a.indexOf(x) === j; });
    if (refs.length) {
      L.push('', '**รหัสอ้างอิง:** ' + refs.join(', '));
      refs.forEach(function (ref) {
        var e = byRef[ref];
        if (e) L.push('', '- `' + ref + '` ' + e.action + ': ' + e.message, '', '```', scrub_(e.stack).slice(0, 1500), '```');
      });
    }
    if (r.tech) L.push('', '<details><summary>ข้อมูลอุปกรณ์</summary>', '', '```', scrub_(r.tech), '```', '', '</details>');
    if (r.shot) L.push('', 'ภาพหน้าจอ: `screenshots/' + r.id + '-' + r.shot.name + '`');
    if (r.note) L.push('', 'บันทึกแอดมิน: ' + scrub_(r.note));
  });
  L.push('', '## ข้อผิดพลาดของระบบ (จัดกลุ่ม)');
  var groups = errorGroups_(newErrs);
  if (!groups.length) L.push('', '_ไม่มี_');
  groups.forEach(function (g) {
    L.push('', '- **' + g.count + ' ครั้ง** · ' + g.action + ': ' + g.message + ' (' + g.first.slice(0, 10) + ' – ' + g.last.slice(0, 10) + ') · ' + g.refs.join(', '));
    if (g.stack) L.push('', '```', scrub_(g.stack).slice(0, 1500), '```');
  });
  var blobs = [Utilities.newBlob(L.join('\n') + '\n', 'text/markdown', 'bugs-' + batch + '.md')];
  picked.forEach(function (r) {
    if (!r.shot) return;
    try { blobs.push(DriveApp.getFileById(r.shot.id).getBlob().setName('screenshots/' + r.id + '-' + r.shot.name)); } catch (e) { /* file removed */ }
  });
  var zip = Utilities.zip(blobs, 'transcom-bugs-' + batch + '.zip');
  props.setProperty('REPORT_LAST_EXPORT', new Date().toISOString());
  var out = adminReports_(req);
  out.export = { batch: batch, count: picked.length, errors: newErrs.length, name: 'transcom-bugs-' + batch + '.zip',
                 data: Utilities.base64Encode(zip.getBytes()) };
  return out;
}

// The update is live: close the whole round (and thank the people who left an e-mail)
function adminReportBatchDone_(req) {
  var me = need_(req, ['admin']);
  var batch = String(req.batch || '');
  if (!/^B-\d{4}-\d{2}-\d{2}$/.test(batch)) fail_('not_found');
  var note = text_(req.note, 300), mails = [];
  withLock_(function () {
    var t = table_(SHEETS.reports, REPORT_COLS), n = 0;
    t.rows.forEach(function (r) {
      if (String(r.batch) !== batch || codeOf_(REPORT_STATUSES, r.status, 'new') === 'done') return;
      n++;
      var add = 'แก้แล้วในรอบ ' + batch + (note ? ' — ' + note : '');
      updateRow_(t, r, { status: labelOf_(REPORT_STATUSES, 'done'), note: (String(r.note || '') ? r.note + '\n' : '') + add,
                         updatedAt: new Date(), updatedBy: me.email });
      if (req.notify === true && r.email) mails.push({ to: String(r.email), id: String(r.id) });
    });
    if (!n) fail_('not_found');
  });
  mails.forEach(function (m) {
    try {
      MailApp.sendEmail({ to: m.to, name: CONFIG.serviceName, subject: 'ปัญหาที่ท่านแจ้งได้รับการแก้ไขแล้ว (' + m.id + ')',
        htmlBody: mailLayout_({ th: true, title: 'ขอบคุณที่แจ้งปัญหา', intro: ['ปัญหาที่ท่านแจ้งไว้ (เลขที่ ' + m.id + ') ได้รับการแก้ไขในการปรับปรุงระบบรอบล่าสุดแล้ว',
          'หากยังพบปัญหาอยู่ แจ้งได้อีกครั้งจากลิงก์ "แจ้งปัญหาการใช้งาน" ท้ายเว็บไซต์'], button: { label: 'เปิดเว็บไซต์', url: CONFIG.siteUrl } }) });
    } catch (e) { console.error('fixed mail: ' + e); }
  });
  var out = adminReports_(req);
  out.notified = mails.length;
  return out;
}

// Monthly summary to the shop (trigger: 1st of each month, morning)
function reportsDigest_() {
  var tz = ss_().getSpreadsheetTimeZone();
  var month = recentMonths_(2, tz)[1];
  var reports = rowsIfSheet_(SHEETS.reports, REPORT_COLS).filter(function (r) { return r.id; }).map(function (r) { return reportObj_(r, tz); });
  var inMonth = reports.filter(function (r) { return r.day.slice(0, 7) === month; });
  var open = reports.filter(function (r) { return r.status === 'new' || r.status === 'working'; });
  var sent = reports.filter(function (r) { return r.status === 'sent'; });
  var errs = rowsIfSheet_(SHEETS.errors, ERROR_COLS).filter(function (r) { return r.ref && day_(r.at, tz).slice(0, 7) === month; }).map(function (r) {
    return { at: iso_(r.at), ref: String(r.ref), action: String(r.action || ''), message: String(r.message || '') };
  });
  if (!inMonth.length && !open.length && !sent.length && !errs.length) return 'quiet';
  var top = errorGroups_(errs).slice(0, 5).map(function (g) { return g.count + ' ครั้ง · ' + esc_(g.action + ': ' + g.message); });
  var intro = [
    'เดือน ' + month + ': รายงานจากผู้ใช้ <b>' + inMonth.length + '</b> เรื่อง · ข้อผิดพลาดของระบบ <b>' + errs.length + '</b> ครั้ง',
    'ยังไม่ได้ส่งแก้: <b>' + open.length + '</b> เรื่อง' + (sent.length ? ' · ส่งผู้พัฒนาแล้ว รอแก้: ' + sent.length + ' เรื่อง' : ''),
    top.length ? 'ข้อผิดพลาดที่เกิดบ่อย:<br>' + top.join('<br>') : '',
    open.length ? 'พร้อมเมื่อไร กด "ส่งออกให้ผู้พัฒนา" ในหน้ารายงานปัญหา แล้วส่งไฟล์ให้ผู้พัฒนา' : ''
  ].filter(String);
  try {
    MailApp.sendEmail({ to: providerEmail_(), name: CONFIG.serviceName, subject: 'สรุปรายงานปัญหาประจำเดือน ' + month,
      htmlBody: mailLayout_({ th: true, title: 'สรุปรายงานปัญหาประจำเดือน', intro: intro, button: { label: 'เปิดหน้ารายงานปัญหา', url: CONFIG.siteUrl + '/#account' } }) });
  } catch (e) { console.error('digest mail: ' + e); }
  return 'sent';
}

/* ======================================================================
   Setup
   ====================================================================== */

function setup() {
  var users = ensureSheet_(SHEETS.users, USER_COLS);
  var jobs = ensureSheet_(SHEETS.jobs, JOB_COLS);
  var sessions = ensureSheet_(SHEETS.sessions, SESSION_COLS);
  sessions.hideSheet();
  // Columns added by later phases go on the right of existing sheets; data is untouched
  console.log('setup: columns');
  addMissingColumns_(users, USER_COLS);
  addMissingColumns_(jobs, JOB_COLS);
  fillSubs_();   // shared accounts: every account gets its 7-digit user ID
  // Phase 5: dropdowns for role and customer type on "Users"
  [['บทบาท', ROLES.filter(function (r) { return r.code !== 'customer'; }).map(function (r) { return r.th; })],
   ['ประเภทลูกค้า', CUSTOMER_TYPES.map(function (t) { return t.th; })]].forEach(function (d) {
    var c = colIndex_(users, d[0]);
    if (c) users.getRange(2, c, users.getMaxRows() - 1, 1).setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(d[1], true).setAllowInvalid(false).build());
  });
  addMissingColumns_(ensureSheet_(SHEETS.coupons, COUPON_COLS), COUPON_COLS);
  ensureSheet_(SHEETS.couponUses, COUPON_USE_COLS);
  // Phase 6: money sheets (filled by the website — read them, but leave the "ห้ามแก้" columns alone)
  console.log('setup: Phase 6 sheets');
  [[SHEETS.quotes, QUOTE_COLS], [SHEETS.payments, PAY_COLS], [SHEETS.rewards, REWARD_COLS], [SHEETS.redemptions, REDEEM_COLS]]
    .forEach(function (d) { addMissingColumns_(ensureSheet_(d[0], d[1]), d[1]); });
  // Phase 7: translators, monthly pay
  [[SHEETS.translators, TRANSLATOR_COLS], [SHEETS.payouts, PAYOUT_COLS]]
    .forEach(function (d) { addMissingColumns_(ensureSheet_(d[0], d[1]), d[1]); });
  // Phase 8: accounting
  accSetup_();
  // error log + problem reports (owner 2026-11-30)
  [[SHEETS.errors, ERROR_COLS], [SHEETS.reports, REPORT_COLS]].forEach(function (d) { addMissingColumns_(ensureSheet_(d[0], d[1]), d[1]); });
  var rpSheet = ss_().getSheetByName(SHEETS.reports), rpCol = colIndex_(rpSheet, 'สถานะ');
  if (rpCol) rpSheet.getRange(2, rpCol, Math.max(rpSheet.getMaxRows() - 1, 1), 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(REPORT_STATUSES.map(function (x) { return x.th; }), true).build());
  var trSheet = ss_().getSheetByName(SHEETS.translators), trCol = colIndex_(trSheet, 'สถานะ');
  if (trCol) trSheet.getRange(2, trCol, Math.max(trSheet.getMaxRows() - 1, 1), 1).setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(TRANSLATOR_STATUSES.map(function (x) { return x.th; }), true).build());
  var rwSheet = ss_().getSheetByName(SHEETS.rewards), rwCol = colIndex_(rwSheet, 'แสดง');
  if (rwCol) rwSheet.getRange(2, rwCol, rwSheet.getMaxRows() - 1, 1).insertCheckboxes();
  var props0 = PropertiesService.getScriptProperties();
  if (!props0.getProperty('BEAM_HOOK_SECRET')) props0.setProperty('BEAM_HOOK_SECRET', (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, ''));
  var certSheet = ensureSheet_(SHEETS.certs, CERT_COLS);
  addMissingColumns_(certSheet, CERT_COLS);
  var certStatusCol = colIndex_(certSheet, 'สถานะ');
  if (certStatusCol) {
    certSheet.getRange(2, certStatusCol, Math.max(certSheet.getMaxRows() - 1, 1), 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(CERT_STATUSES.map(function (x) { return x.th; }), true).build());
  }
  // Phase 5: discount settings, one row per customer type (0 % until the owner sets them)
  if (!ss_().getSheetByName(SHEETS.discounts)) {
    var disc = ensureSheet_(SHEETS.discounts, DISCOUNT_COLS);
    disc.getRange(2, 1, CUSTOMER_TYPES.length, DISCOUNT_COLS.length).setValues(CUSTOMER_TYPES.map(function (t) {
      return ['type', t.code, t.th, t.en, 0, 0, true];
    }));
  }

  // Status dropdown with colours on "Jobs"
  var statusCol = colIndex_(jobs, 'สถานะ');
  if (statusCol) {
    var range = jobs.getRange(2, statusCol, jobs.getMaxRows() - 1, 1);
    range.setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInList(STATUSES.map(function (s) { return s.th; }), true)
      .setAllowInvalid(false).build());
    var rules = jobs.getConditionalFormatRules().filter(function (r) {
      return r.getRanges().every(function (g) { return g.getColumn() !== statusCol; });
    });
    STATUSES.forEach(function (s) {
      rules.push(SpreadsheetApp.newConditionalFormatRule()
        .whenTextEqualTo(s.th).setBackground(s.color).setRanges([range]).build());
    });
    jobs.setConditionalFormatRules(rules);
  }
  users.setColumnWidth(1, 240);
  console.log('setup: Drive folder + triggers');
  jobsFolder_();       // private Drive folder for job files
  installTriggers_();  // status emails (on edit) + daily clean-up

  // Home page content: tick boxes in "แสดง"; one example row (not shown) to copy
  [[SHEETS.promotions, PROMO_COLS, [false, '', '', 'ตัวอย่าง', 'Example', 'หัวข้อโปรโมชั่น', 'Offer title',
     'รายละเอียดสั้น ๆ', 'Short description', 'calculator']],
   [SHEETS.news, NEWS_COLS, [false, new Date(), 'หัวข้อข่าว', 'News title', 'รายละเอียด', 'Details', '', 'services']]]
    .forEach(function (def) {
      var isNew = !ss_().getSheetByName(def[0]);
      var sh = ensureSheet_(def[0], def[1]);
      addMissingColumns_(sh, def[1]);
      if (isNew) sh.appendRow(def[2]);
      var col = colIndex_(sh, 'แสดง');
      if (col) sh.getRange(2, col, sh.getMaxRows() - 1, 1).insertCheckboxes();
    });
  console.log('setup: Dashboard + Glossary');
  buildDashboard_();
  buildGlossary_();
  pepper_();
  console.log('setup: done');
}

/* ======================================================================
   "Dashboard" sheet (Phase 4): formulas only, rebuilt by setup().
   Columns of "Jobs" are found by their header (MATCH), so reordering them is fine.
   ====================================================================== */

function buildDashboard_() {
  var ss = ss_();
  var sh = ss.getSheetByName(SHEETS.dashboard) || ss.insertSheet(SHEETS.dashboard, 0);
  sh.clear();
  var J = "'" + SHEETS.jobs + "'!";
  var col = function (key) {
    var header = JOB_COLS.filter(function (c) { return c[0] === key; })[0][1];
    return 'INDEX(' + J + '$A$2:$AZ, 0, MATCH("' + header + '", ' + J + '$A$1:$AZ$1, 0))';
  };
  var status = col('status'), need = col('neededBy'), sub = col('submittedAt');
  var open = ', ' + status + ', "?*", ' + status + ', "<>' + statusLabel_('delivered') + '", ' +
             status + ', "<>' + statusLabel_('cancelled') + '"';
  var q = function (s) { return '"' + s + '"'; };

  var rows = [
    ['ภาพรวมงาน — ' + CONFIG.serviceName, '', '', '', ''],
    ['คำนวณจากชีต Jobs อัตโนมัติ · ไม่ต้องพิมพ์ในชีตนี้ (สร้างใหม่ได้ด้วย setup)', '', '', '', ''],
    ['', '', '', '', ''],
    ['สถานะ', 'จำนวนงาน', '', 'ประเภทเอกสาร', 'จำนวนงาน']
  ];
  var cats = Object.keys(CATEGORY_NAMES);
  var statusRows = STATUSES.map(function (s) {
    return [s.th, '=COUNTIF(' + status + ', ' + q(s.th) + ')'];
  });
  statusRows.push(['รวมทั้งหมด', '=COUNTIF(' + status + ', "?*")']);
  var n = Math.max(statusRows.length, cats.length + 1);
  for (var i = 0; i < n; i++) {
    var left = statusRows[i] || ['', ''];
    var right = i < cats.length
      ? [CATEGORY_NAMES[cats[i]][0], '=COUNTIFS(' + col('category') + ', ' + q(cats[i]) + ', ' + status + ', "?*")']
      : (i === cats.length ? ['รหัสอื่น / ไม่ระบุ', '=COUNTIF(' + status + ', "?*")-SUM(E5:E' + (4 + cats.length) + ')'] : ['', '']);
    rows.push([left[0], left[1], '', right[0], right[1]]);
  }
  var first = 5, statusEnd = first + STATUSES.length - 1;
  rows.push(['', '', '', '', '']);
  var followRow = rows.length + 1;
  rows.push(['ต้องติดตาม', 'จำนวนงาน', '', '', '']);
  var openCount = STATUSES.map(function (x) { return x.code; }).indexOf('delivered');   // received … review
  rows.push(['งานที่ยังไม่เสร็จ', '=SUM(B' + first + ':B' + (first + openCount - 1) + ')', '', '', '']);
  rows.push(['ครบกำหนดภายใน 3 วัน', '=COUNTIFS(' + need + ', ">="&TODAY(), ' + need + ', "<="&TODAY()+3' + open + ')', '', '', '']);
  rows.push(['เลยวันที่ลูกค้าต้องการแล้ว', '=COUNTIFS(' + need + ', "<"&TODAY()' + open + ')', '', '', '']);
  rows.push(['จะลบข้อมูลภายใน 7 วัน', '=COUNTIFS(' + col('deleteBy') + ', ">="&TODAY(), ' + col('deleteBy') + ', "<="&TODAY()+7, ' + col('purgedAt') + ', "")', '', '', '']);
  rows.push(['', '', '', '', '']);
  var monthRow = rows.length + 1;
  rows.push(['งานรายเดือน (6 เดือนล่าสุด)', 'จำนวนงาน', '', '', '']);
  for (var m = 0; m < 6; m++) {
    var r = rows.length + 1;
    rows.push(['=EOMONTH(TODAY(), ' + (-m - 1) + ')+1',
      '=COUNTIFS(' + sub + ', ">="&A' + r + ', ' + sub + ', "<"&EDATE(A' + r + ', 1), ' + status + ', "?*")', '', '', '']);
  }

  sh.getRange(1, 1, rows.length, 5).setValues(rows);
  sh.getRange(1, 1).setFontSize(16).setFontWeight('bold');
  sh.getRange(2, 1).setFontColor('#5f6368');
  [4, followRow, monthRow].forEach(function (r) {
    sh.getRange(r, 1, 1, r === 4 ? 5 : 2).setFontWeight('bold').setBackground('#e8f0fe');
  });
  sh.getRange(4, 3).setBackground(null);
  sh.getRange(first + STATUSES.length, 1, 1, 2).setFontWeight('bold');
  sh.getRange(monthRow + 1, 1, 6, 1).setNumberFormat('mmmm yyyy').setHorizontalAlignment('left');
  sh.setColumnWidth(1, 260); sh.setColumnWidth(2, 110); sh.setColumnWidth(3, 30);
  sh.setColumnWidth(4, 220); sh.setColumnWidth(5, 110);
  sh.setFrozenRows(0);
  return sh;
}

/* ======================================================================
   "Glossary" sheet (Phase 4): the provider's own word list so names of documents,
   offices and places are translated the same way every time. Created once with
   common civil-registration terms; the owner adds rows. The website does not read it.
   ====================================================================== */

var GLOSSARY_COLS = [
  ['th', 'คำศัพท์ (ไทย)'],
  ['en', 'English'],
  ['group', 'หมวด'],
  ['notes', 'หมายเหตุ / ที่มา']
];

var GLOSSARY_SEED = [
  ['สูติบัตร', 'Birth Certificate', 'ทะเบียนราษฎร', ''],
  ['มรณบัตร', 'Death Certificate', 'ทะเบียนราษฎร', ''],
  ['ทะเบียนบ้าน', 'House Registration', 'ทะเบียนราษฎร', 'ท.ร.14'],
  ['บัตรประจำตัวประชาชน', 'Thai National ID Card', 'ทะเบียนราษฎร', ''],
  ['เลขประจำตัวประชาชน', 'Personal Identification Number', 'ทะเบียนราษฎร', '13 หลัก'],
  ['ใบสำคัญการสมรส', 'Marriage Certificate', 'ทะเบียนราษฎร', 'คร.3'],
  ['ทะเบียนสมรส', 'Marriage Registration', 'ทะเบียนราษฎร', 'คร.2'],
  ['ใบสำคัญการหย่า', 'Divorce Certificate', 'ทะเบียนราษฎร', 'คร.7'],
  ['ทะเบียนหย่า', 'Divorce Registration', 'ทะเบียนราษฎร', 'คร.6'],
  ['หนังสือสำคัญการเปลี่ยนชื่อ', 'Certificate of Change of Name', 'ทะเบียนราษฎร', 'ช.3'],
  ['หนังสือรับรองการใช้คำนำหน้านาม', 'Certificate of Use of Title', 'ทะเบียนราษฎร', ''],
  ['นายทะเบียน', 'Registrar', 'หน่วยงาน', ''],
  ['สำนักทะเบียนอำเภอ', 'District Registration Office', 'หน่วยงาน', ''],
  ['สำนักทะเบียนท้องถิ่น', 'Local Registration Office', 'หน่วยงาน', ''],
  ['กรมการปกครอง', 'Department of Provincial Administration', 'หน่วยงาน', ''],
  ['จังหวัด', 'Province', 'ที่อยู่', ''],
  ['อำเภอ / เขต', 'District', 'ที่อยู่', 'เขต = กรุงเทพฯ'],
  ['ตำบล / แขวง', 'Sub-district', 'ที่อยู่', 'แขวง = กรุงเทพฯ'],
  ['หมู่ที่', 'Village No. (Moo)', 'ที่อยู่', ''],
  ['นาย', 'Mr.', 'คำนำหน้า', ''],
  ['นาง', 'Mrs.', 'คำนำหน้า', ''],
  ['นางสาว', 'Miss', 'คำนำหน้า', ''],
  ['เด็กชาย', 'Master', 'คำนำหน้า', ''],
  ['เด็กหญิง', 'Miss', 'คำนำหน้า', ''],
  ['พ.ศ.', 'B.E. (Buddhist Era)', 'วันที่', 'ค.ศ. = พ.ศ. − 543']
];

function buildGlossary_() {
  var isNew = !ss_().getSheetByName(SHEETS.glossary);
  var sh = ensureSheet_(SHEETS.glossary, GLOSSARY_COLS);
  if (isNew) {
    sh.getRange(2, 1, GLOSSARY_SEED.length, GLOSSARY_COLS.length).setValues(GLOSSARY_SEED);
    sh.setColumnWidth(1, 260); sh.setColumnWidth(2, 300); sh.setColumnWidth(3, 120); sh.setColumnWidth(4, 220);
  }
  return sh;
}

function addMissingColumns_(sh, cols) {
  var last = Math.max(sh.getLastColumn(), 1);
  var head = sh.getRange(1, 1, 1, last).getValues()[0].map(function (h) { return String(h).trim(); });
  var add = cols.filter(function (c) { return head.indexOf(c[1]) === -1; }).map(function (c) { return c[1]; });
  if (!add.length) return;
  var start = head.filter(String).length ? last + 1 : 1;
  // A new Google Sheet has only 26 columns (A–Z): make room before writing past the edge
  var need = start + add.length - 1 - sh.getMaxColumns();
  if (need > 0) sh.insertColumnsAfter(sh.getMaxColumns(), need);
  sh.getRange(1, start, 1, add.length).setValues([add]).setFontWeight('bold');
}

function ensureSheet_(name, cols) {
  var ss = ss_();
  var sh = ss.getSheetByName(name) || ss.insertSheet(name);
  if (sh.getLastRow() === 0) {
    if (cols.length > sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), cols.length - sh.getMaxColumns());
    sh.getRange(1, 1, 1, cols.length).setValues([cols.map(function (c) { return c[1]; })]);
  }
  sh.getRange(1, 1, 1, sh.getLastColumn()).setFontWeight('bold');
  sh.setFrozenRows(1);
  return sh;
}

/* ======================================================================
   Sheet helpers — rows as objects, columns found by header text
   ====================================================================== */

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function table_(name, cols) {
  var sh = ss_().getSheetByName(name);
  if (!sh) sh = ensureSheet_(name, cols);
  var lastRow = sh.getLastRow(), lastCol = Math.max(sh.getLastColumn(), 1);
  var values = lastRow ? sh.getRange(1, 1, lastRow, lastCol).getValues() : [[]];
  var head = values[0].map(function (h) { return String(h).trim(); });
  var idx = {};
  cols.forEach(function (c) {
    var i = head.indexOf(c[1]);
    if (i > -1) idx[c[0]] = i;
  });
  var rows = values.slice(1).map(function (r, i) {
    var o = { _row: i + 2, _values: r };
    for (var k in idx) o[k] = r[idx[k]];
    return o;
  });
  return { sheet: sh, idx: idx, width: lastCol, rows: rows };
}

function find_(t, key, value) {
  for (var i = 0; i < t.rows.length; i++) {
    var v = t.rows[i][key];
    if (key === 'email' ? email_(v, true) === value : v === value) return t.rows[i];
  }
  return null;
}

function appendRow_(t, obj) {
  var row = [];
  for (var c = 0; c < t.width; c++) row.push('');
  for (var k in obj) if (k in t.idx) row[t.idx[k]] = safe_(obj[k]);
  t.sheet.appendRow(row);
}

function updateRow_(t, rowObj, changes) {
  var row = rowObj._values.slice();
  for (var k in changes) if (k in t.idx) row[t.idx[k]] = safe_(changes[k]);
  t.sheet.getRange(rowObj._row, 1, 1, row.length).setValues([row]);
  // keep the in-memory copy current, so a second update of the same row can't undo the first
  rowObj._values = row;
  for (var c in changes) rowObj[c] = changes[c];
}

function deleteRows_(t, test) {
  // bottom-up so row numbers stay valid
  for (var i = t.rows.length - 1; i >= 0; i--) {
    if (test(t.rows[i])) t.sheet.deleteRow(t.rows[i]._row);
  }
}

function colIndex_(sh, header) {
  var head = sh.getRange(1, 1, 1, Math.max(sh.getLastColumn(), 1)).getValues()[0];
  var i = head.indexOf(header);
  return i === -1 ? 0 : i + 1;
}

/* ======================================================================
   Small helpers
   ====================================================================== */

function withLock_(fn) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(15000)) fail_('busy');
  try { return fn(); } finally { lock.releaseLock(); }
}

function fail_(code) {
  var err = new Error(code);
  err.code = code;
  throw err;
}

// Normalised email; throws unless lenient
function email_(v, lenient) {
  var e = String(v || '').trim().toLowerCase();
  if (!lenient && (e.length > 160 || !EMAIL_RE.test(e))) fail_('invalid_email');
  return e;
}

function text_(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max);
}

// Stop text typed by customers from being read as a formula by Sheets
function safe_(v) {
  return typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v;
}

function iso_(v) {
  if (Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v)) return v.toISOString();
  return v ? String(v) : '';
}

function parse_(s) {
  try { return s ? JSON.parse(s) : null; } catch (e) { return null; }
}

function randomCode_() {
  var hex = Utilities.getUuid().replace(/-/g, '');
  var n = parseInt(hex.slice(0, 12), 16) % 1000000;
  return ('00000' + n).slice(-6);
}

function pepper_() {
  var props = PropertiesService.getScriptProperties();
  var p = props.getProperty('PEPPER');
  if (!p) {
    p = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    props.setProperty('PEPPER', p);
  }
  return p;
}

function hash_(s) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s + '|' + pepper_(), Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}


/* ---------- system health (owner 2026-12-07) ----------
 * doPost notes each request's server time in CacheService (`perf:<day>`, JSON {n, ms, slow, busy, max}); every
 * 10th request copies it to Script Property PERF_<day> so a cache eviction loses little. Uploads and exports are
 * left out: they are slow by nature. healthStats_() turns 7 days of that, the e-mail quota, sheet size and ErrorLog
 * into rows with a level (ok / warn / bad) for the admin overview. */
var PERF_SKIP = { uploadFile: 1, uploadTranslation: 1, adminUploadImage: 1, adminReportExport: 1, reportProblem: 1,
                  adminReportFile: 1, jobFile: 1, accUploadEvidence: 1 };
var CELL_LIMIT = 10000000;

function perfNote_(action, ms, busy) {
  try {
    if (!action || PERF_SKIP[action]) return;
    var day = Utilities.formatDate(new Date(), ss_().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
    var cache = CacheService.getScriptCache(), props = PropertiesService.getScriptProperties();
    var key = 'perf:' + day, raw = cache.get(key), p;
    if (raw) p = JSON.parse(raw);
    else {
      raw = props.getProperty('PERF_' + day);
      p = raw ? JSON.parse(raw) : { n: 0, ms: 0, slow: 0, busy: 0, max: 0 };
      if (!raw) {   // first request of the day: drop the day that just left the 7-day window
        var old = Utilities.formatDate(addDays_(new Date(), -8), ss_().getSpreadsheetTimeZone(), 'yyyy-MM-dd');
        if (props.deleteProperty) props.deleteProperty('PERF_' + old);
      }
    }
    p.n++; p.ms += ms; p.max = Math.max(p.max || 0, ms);
    if (ms > CONFIG.health.slowMs) p.slow++;
    if (busy) p.busy++;
    var txt = JSON.stringify(p);
    cache.put(key, txt, 21600);
    if (p.n % 10 === 1 || busy || ms > CONFIG.health.slowMs) props.setProperty('PERF_' + day, txt);
  } catch (e) { /* measuring must never break a request */ }
}

function perfWeek_() {
  var tz = ss_().getSpreadsheetTimeZone(), cache = CacheService.getScriptCache(), props = PropertiesService.getScriptProperties();
  var sum = { n: 0, ms: 0, slow: 0, busy: 0, max: 0 };
  for (var i = 0; i < 7; i++) {
    var day = Utilities.formatDate(addDays_(new Date(), -i), tz, 'yyyy-MM-dd');
    var raw = cache.get('perf:' + day) || props.getProperty('PERF_' + day);
    if (!raw) continue;
    try { var p = JSON.parse(raw); } catch (e) { continue; }
    sum.n += p.n || 0; sum.ms += p.ms || 0; sum.slow += p.slow || 0; sum.busy += p.busy || 0;
    sum.max = Math.max(sum.max, p.max || 0);
  }
  return sum;
}

// higher = worse unless low is true (e-mails left)
function healthLevel_(v, t, low) {
  if (v == null) return 'unknown';
  if (low) return v < t[1] ? 'bad' : v < t[0] ? 'warn' : 'ok';
  return v >= t[1] ? 'bad' : v >= t[0] ? 'warn' : 'ok';
}

// Google's quota messages (developers.google.com/apps-script/guides/services/quotas): "Limit exceeded: …",
// "Service invoked too many times …", "Service using too much computer time for one day" (trigger time),
// "There are too many scripts running simultaneously …" (30 at once per user), "Exceeded maximum execution time" (6 min).
var LIMIT_ERROR_RE = /exceeded maximum execution time|too many times|service invoked|too much computer time|too many scripts|running simultaneously|quota|rate limit|limit exceeded|\block\b/i;

// Daily limits per account type (Google's quota table, 2026-12-08). The owner's script runs on Google Workspace.
var HEALTH_LIMITS = {
  workspace: { mail: 1500, triggerMin: 360 },
  consumer:  { mail: 100,  triggerMin: 90 }
};
function healthLimits_() { return HEALTH_LIMITS[CONFIG.health.account] || HEALTH_LIMITS.workspace; }

/* Time-based and on-edit triggers keep their names (installed triggers call them by name) and run through
 * runTrigger_: the run time goes to Script Property TRIG_<day> {ms, runs, fails} (Google allows 6 h of trigger time
 * a day on Workspace, 90 min on gmail.com) and a failure is written to ErrorLog, then re-thrown so Google's own
 * failure e-mail still comes. */
function onJobEdit(e) { return runTrigger_('onJobEdit', onJobEdit_, [e]); }
function purgeDueJobs() { return runTrigger_('purgeDueJobs', purgeDueJobs_); }
function checkPayments() { return runTrigger_('checkPayments', checkPayments_); }
function translatorChecks() { return runTrigger_('translatorChecks', translatorChecks_); }
function reportsDigest() { return runTrigger_('reportsDigest', reportsDigest_); }

function runTrigger_(name, fn, args) {
  var t0 = Date.now(), failed = false;
  try { return fn.apply(null, args || []); }
  catch (err) { failed = true; logError_('trigger:' + name, err); throw err; }
  finally { trigNote_(Date.now() - t0, failed); }
}

function trigNote_(ms, failed) {
  try {
    var tz = ss_().getSpreadsheetTimeZone(), props = PropertiesService.getScriptProperties();
    var day = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd'), raw = props.getProperty('TRIG_' + day);
    var p = raw ? JSON.parse(raw) : { ms: 0, runs: 0, fails: 0 };
    if (!raw && props.deleteProperty) props.deleteProperty('TRIG_' + Utilities.formatDate(addDays_(new Date(), -8), tz, 'yyyy-MM-dd'));
    p.ms += ms; p.runs++; if (failed) p.fails++;
    props.setProperty('TRIG_' + day, JSON.stringify(p));
  } catch (e) { /* measuring must never break a trigger */ }
}

// worst day of the last 7: trigger minutes used
function trigWeek_() {
  var tz = ss_().getSpreadsheetTimeZone(), props = PropertiesService.getScriptProperties(), worst = null;
  for (var i = 0; i < 7; i++) {
    var raw = props.getProperty('TRIG_' + Utilities.formatDate(addDays_(new Date(), -i), tz, 'yyyy-MM-dd'));
    if (!raw) continue;
    try { var p = JSON.parse(raw); } catch (e) { continue; }
    if (!worst || p.ms > worst.ms) worst = p;
  }
  return worst;
}

function healthStats_() {
  var H = CONFIG.health, items = [];
  function add(key, value, level, extra) {
    var it = { key: key, value: value, level: level };
    for (var k in (extra || {})) it[k] = extra[k];
    items.push(it);
  }
  var L = healthLimits_(), mail = mailQuota_();
  var mailPct = mail == null ? null : Math.round(mail / L.mail * 1000) / 10;
  add('mail', mail, healthLevel_(mailPct, H.mailLeftPct, true), { pct: mailPct, limit: L.mail });

  var jobsRows = null, cells = 0;
  try {
    var jobs = ss_().getSheetByName(SHEETS.jobs);
    jobsRows = jobs ? Math.max(0, jobs.getLastRow() - 1) : 0;
    (ss_().getSheets ? ss_().getSheets() : []).forEach(function (sh) { cells += sh.getMaxRows() * sh.getMaxColumns(); });
  } catch (e) { cells = null; }
  add('jobs', jobsRows, healthLevel_(jobsRows, H.jobsRows));
  var pct = cells == null ? null : Math.round(cells / CELL_LIMIT * 1000) / 10;
  add('cells', pct, healthLevel_(pct, H.cellsPct), { cells: cells, limit: CELL_LIMIT });

  var w = perfWeek_();
  var avg = w.n ? Math.round(w.ms / w.n) : null;
  add('speed', avg, w.n ? healthLevel_(avg, H.avgMs) : 'unknown', { requests: w.n, max: w.max });
  var slowPct = w.n ? Math.round(w.slow / w.n * 1000) / 10 : null;
  add('slow', w.slow, w.n ? healthLevel_(slowPct, H.slowPct) : 'unknown', { pct: slowPct, slowMs: H.slowMs });
  add('busy', w.busy, healthLevel_(w.busy, H.busy));

  var tw = trigWeek_(), tMin = tw ? Math.round(tw.ms / 6000) / 10 : null;
  var tPct = tw ? Math.round(tMin / L.triggerMin * 1000) / 10 : null;
  add('triggers', tMin, tw ? healthLevel_(tPct, H.triggerPct) : 'unknown',
      { pct: tPct, limit: L.triggerMin, runs: tw ? tw.runs : 0, fails: tw ? tw.fails : 0 });

  var since = addDays_(new Date(), -7).getTime(), errors = 0, limits = 0;
  rowsIfSheet_(SHEETS.errors, ERROR_COLS).forEach(function (r) {
    var at = r.at instanceof Date ? r.at.getTime() : Date.parse(String(r.at || '').replace(' ', 'T'));
    if (!r.ref || !(at >= since)) return;
    errors++;
    if (LIMIT_ERROR_RE.test(String(r.message || ''))) limits++;
  });
  add('errors', errors, healthLevel_(errors, H.errors));
  add('limits', limits, healthLevel_(limits, H.limits));

  var rank = { ok: 0, unknown: 0, warn: 1, bad: 2 }, worst = 'ok';
  items.forEach(function (it) { if (rank[it.level] > rank[worst]) worst = it.level; });
  return { level: worst, items: items };
}
