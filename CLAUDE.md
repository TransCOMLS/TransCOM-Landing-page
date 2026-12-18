# TransCOM — document translation service website

Bilingual (Thai/English) site for a document translation service. Customers learn
about the service, estimate a price and submit a job in one flow on a phone. The
provider manages all jobs from one Google Sheet, with no paid server.

## Tech stack (strict)
- Plain HTML + CSS + vanilla JavaScript. No frameworks, no build step, no npm deps.
  One exception (owner's OK, 2026-11-09): `js/vendor/pdf-lib.min.js` (pdf-lib 1.17.1, MIT, licence beside it),
  self-hosted and loaded only when staff upload a PDF that gets the e-certification stamp.
- Hosted on GitHub Pages (public repo, `main` / root) at https://www.prathaitranslation.com
  (DNS at Cloudflare, "DNS only"). Google Sites embedding was dropped on 2026-11-06 so the
  address bar follows the `#hash` page; the code still works inside an iframe.
- Backend: Google Apps Script Web App (doPost/doGet) + Google Sheet + Google Drive.
- Fonts (owner 2026-12-01): the site uses **Ekkamai Vibe** (Ekkamai Foundry, free 1.001, SIL OFL 1.1 with Reserved Font Name
  "Ekkamai Vibe"; licence `css/fonts/OFL-EkkamaiVibe.txt`). WOFF2 converted from the TTFs with nothing else changed (its README
  allows WOFF2 — do not subset or rename). Its Bold is barely heavier than Regular, so Bold serves weight 600 and Heavy serves 700.
  It uses an old Thai encoding: U+00A0–00FF (× © · é …) show Thai shapes and ฤๅ / ๎ / ๚ / ๛ / U+0E3B–0E3E are blank, so the
  `unicode-range` keeps it to ASCII, Thai minus those, and – — ‘ ’ “ ” • …; anything else falls back to Sarabun.
  **Financial and tax documents stay in "Sarabun"** (the web version of TH Sarabun New): `--font-doc` on `.receipt` (receipt,
  quotation, 50 ทวิ) and `.print-sheet`; the certification stamp (stamp.js) and server-made PDFs / emails also use Sarabun.
  Sarabun is self-hosted (the exact woff2 files and unicode ranges Google Fonts serves, 400/600/700 × thai, latin, latin-ext,
  vietnamese, `OFL.txt`) and only downloads where it is used. Both sets of `@font-face` rules sit at the top of `css/style.css`.
  No Google Fonts link. The Ekkamai New zip the owner sent first was not used: its free licence covers one weight only.

## Files
- `index.html` — CSS/JS links carry `?v=<date+letter>` (cache-busting: GitHub Pages lets browsers keep
  files ~10 min) — **bump it on every release** or customers keep running old JS.
  Single page; 15 `.panel` sections in `<main>`: home, services, pricing,
  calculator, news, submit, track, verify, pay, account, how, faq, contact, privacy, terms (each id also in app.js `TAB_IDS`;
  `pay` is not in the menu). Ids double as `#hash` routes.
  Menu (`.main-nav` in the header): Home · Services & pricing ▾ (services, pricing,
  calculator, news) · Orders ▾ (how, submit, track, verify) · Help ▾ (faq, privacy, terms) · Contact.
  Items carry `data-tab`; other in-page links use `data-goto`. "My account" is the
  `.account-btn` in the header (≥640px) and a menu item below 1024px.
- `css/style.css` — mobile-first. All colours are tokens on `:root` (light) and
  `:root[data-theme="dark"]` (+ a `prefers-color-scheme` fallback when JS is off); never
  hard-code colours in components — only white text on the always-dark hero, footer, CTA
  band and post covers. Page background = `--page-grad` (logo-blue washes) + `--waves`
  (faint wave lines like the logo); cards/fields/menus use `--surface`. Breakpoints: phone/tablet (<1024px, menu button opens
  a panel under the header; groups are an accordion — one open at a time, starting with the
  current page's group), header submit button (≥640px),
  calculator 2-column (≥900px), PC (≥1024px, menu in the header bar with dropdowns).
- `js/config.js` — `window.APP_CONFIG`: service name, Apps Script URL, contact,
  language pairs, categories + per-page prices, turnaround, certification fee
  (per job), revision/retention days, upload limits. All editable values live here.
  Category `civil` (civil registration documents, `requiresId: true`) has a lower
  "special rate"; `civilDocuments` lists the 18 documents (TH/EN); `idRetentionDays: 15`.
  Prices are per-page ranges `[min, max]` (a single number also works); use
  `App.priceRange(cat, urgency)` / `App.formatRange(min, max)`, never `cat.normal` directly.
  `languagePairs` (owner 2026-11-18): th-en/en-th `active: true`; 20 prepared pairs th⇄zh/ja/ko/fr/de/es/ru/vi/lo/my are
  `active: false` — hidden from forms (app.js `renderSelectOptions`, except a value already saved), names still shown on old jobs;
  Code.gs `LANG_PAIRS` (code → [th, en, open]) must match (a unit test checks) and `createJob` refuses closed pairs; the stamp
  wording is Thai only when the target is Thai. README "เปิดรับคู่ภาษาเพิ่ม" tells the owner how to open one.
  `shippingFee` (paper copy by post, per job) adds a calculator option and, in the job form,
  a shipping choice with a required delivery address (`f-address`). LINE OA `@transcomls`
  is on (`contact.showLine: true`); `false` hides every LINE link (`[data-contact="line"]`).
- `js/i18n.js` — `window.I18N.th`; `js/i18n-en.js` — `window.I18N.en` (split 2026-11-11 for speed: Thai visitors
  skip the English file). Flat keys; every key must exist in both files. `index.html` writes the English script tag
  right after i18n.js only when `tr_lang` is `en`; otherwise app.js `setLanguage()` loads it on the switch
  (preloaded 1.5 s after load and on hover/touch/focus of the EN button).
  `{tokens}` are filled from config (`{serviceName}`, `{retentionDays}`, …).
- `js/app.js` — IIFE; exposes `window.App` (`t`, `config`, `getLang`, `showTab`,
  `formatNumber`) and fires `langchange` / `tabchange` events on `document` for
  later phases to hook into. Menu is a disclosure pattern (`aria-expanded`, current page
  `aria-current="page"`); Escape and outside clicks close it. After load it scrolls back
  to the top, since the browser jumps to the `#hash` section.
  Theme: Auto (follows the device, live) · Light · Dark. Header `.theme-btn` (≥640px) cycles
  them; the phone/tablet menu has `.theme-seg`. Choice saved in `tr_theme` (removed for Auto).
  A small inline script in `<head>` sets `data-theme` before first paint (no white flash).
  Dark mode shows `img/logo-white.svg` in the header.
  Switching by hand plays a circle reveal from the pressed button (View Transitions,
  550ms; skipped when the colours would not change); the device switching on Auto, or a
  browser without View Transitions, gets a 0.45s colour fade (`.theme-anim`). Reduced
  motion: instant.
  Page switches play a short fade-and-rise (`.panel-enter`, 0.28s; not on first load,
  off under prefers-reduced-motion; fill-mode `backwards` so no transform is left behind).
  Policy pop-up (`<dialog id="policy-dialog">`, content copied from `#privacy` or `#terms`):
  opened by `[data-modal="privacy"|"terms"]` (consent links in the job form) and by
  `data-goto` to those pages while on the submit page, so customers never leave the form.
  Privacy and terms pages have a contents list (`.doc-toc`, built by `buildTocs()`).
  `App.busy` (`<dialog id="busy-dialog">`): pop-up while sending the job form or uploading
  translations — spinner + step + progress + "don't close, large files take a moment"; Escape is
  ignored and leaving the page asks first; `done()` shows a tick, then it closes by itself
  (owner's choice, ~1.8 s); `close()` on errors (the form keeps its data). Owner's request 2026-11-10: `fail({title,text})`
  = red ✗ + short reason + OK button (`#busy-ok`); `open({guard:false})` = plain loading without the leave-page question;
  `release()` drops the guard but keeps the pop-up (going on to Beam). `open({beam:true})` (owner 2026-11-18, used by pay.js on the way to Beam) adds
  `#busy-beam`: "Pay securely with" + Beam's wordmark (inline SVG, the "Beam" letters from Beam's own docs site, `currentColor`) and two
  assurances (`pay.beam.*`); hidden again on done/fail and every other pop-up. Used by pay.js (going to Beam, confirming on return
  with 5 checks, payment failure reason from Beam `failureCode` → `pay.fail.*`, cancelled) and portal.js `load()` (pop-up
  only when a view takes over 0.7 s; ✗ on error). The track form normalises job numbers (`normJobNo`: spaces, no dashes,
  lower case; server `normJobNo_` too).
- `js/terms.js` — `window.TERMS.th` / `.en`: terms and conditions text (legal; edited by
  the owner — do not reword without being asked). `**bold**` is rendered as <strong>.
  Source: the owner's Claude doc "ข้อกำหนดและเงื่อนไขการรับบริการ TransCOM",
  https://claude.ai/artifact/WPowapbhHQNouryR3mHDZB (since 2026-11-05 terms.js has LINE removed,
  at the owner's request; the doc may still mention it; on 2026-11-09 clauses 2.5, 2.6, the refund paragraph after 2.10,
  5.2, 5.5, 8.1 and the closing line were updated for Beam payments at the owner's request — the doc still has the old text). Numbers are written out ("เจ็ด (7)") and
  do NOT follow config.js — if a policy number changes (retention, revision days, refunds),
  change the doc, terms.js and the privacy text in i18n.js together. Thai version prevails (9.6).
- `js/home.js` — home page: instant estimate in the hero (carries into the calculator),
  offers & highlights (`config.promotions`), popular documents (`config.popularDocs`,
  open the calculator), compact steps, FAQ teaser, closing CTA. Also the News page
  (`config.news`): square posts (owner's https image, or a generated navy cover with the
  title) that open `#post-dialog`, which always shows the post picture (beside the text on ≥768px).
  Each post has `active` (true = shown, false = draft); the owner picks what goes live.
  The News menu item is always shown; with no active posts the page shows an empty message.
  When Apps Script is connected, offers/news come from the "Promotions" / "News" sheets
  (action `getContent`, 5-min cache) if they have ticked rows. Only real offers — no
  invented reviews, statistics or discounts. Account offer shows only once connected.
- `js/submit.js` — Phase 3: sends the job form (`jobsubmit`) to Apps Script as createJob →
  uploadFile (one request per file, base64) → finishJob, with a progress bar. A dropped
  connection keeps the form; pressing Submit again resumes the same job and only sends the
  missing files. Duplicate file names get " (2)". Success panel shows the job number (copy
  button), fills the track form, fires `jobsubmitted` (account history reloads). Honeypot
  field `#f-website`. Inactive while `appsScriptUrl` is empty (app.js "not open yet" notice).
- `js/track.js` — Phase 4: hooks `tracksubmit`, calls action `trackJob`, shows `#track-card`
  (job no., status chip, 6-step timeline received → quoted → paid → inProgress → review → delivered —
  vertical on phone, a row ≥640px; cancelled = note only; unknown status = `other`), next-step
  note, dates, contact link. Redraws on `langchange`; editing an input hides the old card;
  signed-in customers get their email filled in.
- `js/verify.js` — certification check page `#verify` (owner's request 2026-11-09): the QR on a certified
  translation opens `/?verify=XXXX-XXXX-XXXX`; action `verifyCert` → status (pending / valid / revoked),
  certified date (= customer's acceptance), document title + category, language pair, pages, certifier, job no.
  Never the customer's name (terms 4.6). A job number typed here (TR-2569-ZCT46R also has 12 characters) is recognised and
  the person is sent to Track with it filled in. `js/qr.js` — own QR encoder (byte mode, level M, versions 1–6; matches
  the Python `qrcode` reference module-for-module), loaded on demand by portal.js `certCard` (job pages:
  QR, PNG download, copy link; staff set the document title, admin also certifier + status via `certUpdate`).
- `js/stamp.js` — e-certification stamp (owner's design 2026-11-09; layout changed 2026-11-11): statement, check QR and
  code stacked and centred; shop seal `img/seal.png` on their left, never overlapping them, shifted ±6 pt and tilted
  ±10° like a hand stamp (3 variants cycling across pages, fixed per cert code; `Stamp.canvas(job, scale, variant)`);
  about 95 × 33 mm, so staff leave that much blank at the bottom right; wording from `config.certStamp` in the translation's language (en-th → Thai,
  otherwise English); bottom-right, 10 mm up / 14 mm in, on every page (`certStamp.pages`). Applied in the staff
  uploader (checkbox, ticked) only when the job is certified, not withdrawn and has NO paper copy by post
  (paper copies get the rubber stamp by hand). PDFs via pdf-lib (crop box + page rotation handled), JPG/PNG via
  canvas; DOCX are uploaded unstamped and staff are told. `Stamp.canvas` also gives a PNG download on the cert card.
- `js/pay.js` — Phase 6, panel `#pay`: `/?pay=<jobNo>&t=<payToken>` = quote + discount code (`payPrice`) + Pay → `payStart`
  → Beam hosted checkout; back with `&back=1` (`payCheck`, retries 2/4/8/16 s) or `&cancelled=1`; `/?receipt=<no>&t=<token>` =
  printable electronic receipt (`receipt`; amount in Thai words; print CSS shows only `.receipt`, which is always white "paper" —
  the one place with fixed colours besides the dark bands). Query kept only while on `#pay`. `window.Pay.open/receipt`.
  `&doc=quote` (owner's request 2026-11-10, companies need a document) = printable quotation in the same layout
  (`docHead`/`docBar` shared with the receipt): no. `QT-<BE year>-<job code>-<version>`, date, valid until, buyer, items,
  discount, total + Thai words, note, QR to the pay link (or "paid — receipt …"). Linked from the quote email, the pay page,
  the customer's job page and the admin job page; needs `payInfo` to return `seller` (Code.gs `sellerInfo_`).
  Company billing (owner 2026-11-11): job form checkbox `#f-billCompany` → `#bill-fields` (`f-billName`, `f-billTaxId` 13 digits,
  `f-billBranch` blank = head office, `f-billAddress`); `jobsubmit` detail `bill`. Code.gs `cleanBill_` (`invalid_bill`), Jobs +
  Payments columns billName/billTaxId/billBranch/billAddress (Payments copy at payment time, so receipts survive the purge;
  purge clears the job's copy), `billOf_` → `payInfo.bill`, `receipt.bill`, `adminJob.bill`; admin edits with
  `adminUpdateJob {bill}` (portal.js `billCard`). Documents show the company + tax ID + branch + address, then "Contact: name".
- `js/portal.js` — Phase 5: the signed-in dashboard in `#account` (`.dash`: sidebar `#dash-nav` +
  `#dash-view`; `#dash-settings` holds account.js's profile/manage cards). Menu and views per
  `profile.role`: customer (overview, orders open/closed/cancel, job detail + translated-file
  download + cancel request, quotes/payment = "coming soon" until Phase 6, settings), staff
  (assigned jobs, job detail without customer contacts, source download, translation upload,
  start / ready, internal notes), admin (overview stats + bars, all jobs search/filter, job
  detail: assign, status, cancel approve/reject, notes, files; users & roles; discounts). Listens
  to `accountchange` from account.js. New accounts without a name open on the profile view.
  Customers are never told who translated. Menu (owner 2026-12-02, `drawMenu`): groups fold like the header menu — one open
  at a time (`state.navOpen`), the current page's group opens by itself on each page change; group rows are bold with an icon
  (`ICON_PATHS`/`GROUP_ICON`) and a chevron, pages sit indented under a guide line. Sidebar on ≥1024px; below that the groups are
  wrapping chips and the open group's pages show in a tinted box under them. Tests click pages with `tests/lib/dash.js` `dashNav`.
  Phase 6: customer `c-quotes`/`c-pay`/`c-payHistory`/`c-points` (membership card, levels, rewards), quote card on `c-job`;
  admin quote form + payments/refund on `a-job` (`adminMoneyCard`), `a-payments` (live/test tabs, month totals, webhook URL),
  `a-rewards` (gifts + redemption requests), money stats on `a-overview`; coupon flag `stackable`.
- `js/account.js` — customer accounts (optional; guests can still submit): sign in with a
  6-digit code emailed by Apps Script; after that an optional password (`login`; form remembers
  password mode in `tr_login`) and a verified backup email (security card `#acct-security` in
  settings; overview nudges until one is set). No SMS (owner: only if free — it isn't). Job history, profile that fills in
  the job form, sign out, delete account (PDPA). Exposes `App.api(action, payload)` and
  `App.account` (`token()`, `profile()`, `isSignedIn()`). Session token in localStorage
  key `tr_session`; if storage is blocked (e.g. some iframes) the sign-in lasts until reload.
- `apps-script/Code.gs` — Web App bound to the Sheet. `doPost` actions: requestCode,
  verifyCode, getAccount, updateProfile, logout, deleteAccount, getContent, createJob,
  uploadFile, finishJob, trackJob (job no. + email → status and dates only; one generic
  `not_found` for wrong pair / unfinished / purged; 30 lookups/email/hour + 300 failed/hour overall);
  Phase 5: myJob, jobFile (base64 download, checked per role), requestCancel, staffJobs, staffJob,
  uploadTranslation, deleteTranslation, staffUpdate (start / ready / note), adminOverview,
  adminJobs, adminJob, adminUpdateJob (assignee, status via setStatus_ → afterStatus_ = same
  emails as onJobEdit, cancel approve/reject, note), adminUsers, adminSetUser, adminDiscounts,
  adminSaveDiscounts; visit (counter: Script Properties `VISITS_TOTAL` + `VISITS_<yyyy-MM-dd>`, shown in
  adminOverview `visits`), checkCoupon (for Phase 6 quotes), adminCoupons / adminSaveCoupon / adminDeleteCoupon
  ("Coupons" sheet: code, % or THB, max discount, min spend, start/end, maxUses, perUser, membersOnly;
  "CouponUses" log counts uses), adminPosts / adminSavePost / adminDeletePost (News/Promotions rows get a
  "รหัสโพสต์" id; clear the content cache), adminUploadImage (≤5 MB image into the public Drive folder
  `IMAGES_FOLDER_ID`, shared anyone-with-link; `sharing_blocked` if Workspace forbids it); login, setPassword,
  removePassword, requestBackupCode, verifyBackupCode, removeBackupEmail, adminChangeEmail (owner's request
  2026-11-06). Passwords: Users "รหัสผ่าน (เข้ารหัส — ห้ามแก้)" = `v1$rounds$salt$hex` iterated HMAC-SHA256 with
  the PEPPER; one generic `login_invalid`; 5 misses/email/15 min → `password_locked`. Changing needs the
  current password unless the session came from an emailed code in the last 15 min (`fresh`, cache) —
  Forgot password is its own flow: requestCode `purpose: 'reset'` (own email wording) →
  verifyResetCode (no session; a 15-min reset token) → resetPassword (new password required, ends every
  session, then signs in). Reset and sign-in codes can't be swapped. Setting a password signs out other sessions. A verified
  `backupEmail` can receive sign-in codes and log in (`userByLogin_`). adminChangeEmail moves Users,
  Jobs (+ note) and CouponUses to the new email, ends sessions, emails both. Security notices:
  `securityMail_`. Certificates sheet (`CERT_COLS`, no personal data, survives the purge): one row per certified
  job, code `XXXX-XXXX-XXXX` (31-char alphabet) in Jobs `certCode`, made on first view (`certRow_`), kept in
  step by `certSync_` (delivered → valid, cancelled → revoked; admin's revoke sticks); `verifyCert` 300 misses/h
  pause; `CONFIG.certifier` default signer. Roles: Users "บทบาท" (ROLES), bootstrap admins = provider email, script
  owner, Script Property ADMIN_EMAILS (`need_(req, roles)` checks every call). Customer types in
  "ประเภทลูกค้า" (CUSTOMER_TYPES); "Discounts" sheet (type % + tiers by spend) for Phase 6 quotes.
  Jobs gain assignee, readyAt, cancelRequest, internalNotes (log). Translations go to subfolder
  `งานแปล (ส่งลูกค้า)`. setup() adds missing columns to existing sheets (`addMissingColumns_`).
  `CATEGORY_NAMES` maps category codes to TH/EN names (emails, Dashboard) — keep in step with config. `doGet?confirm=<jobNo>&t=<token>` = "translation is correct" page.
  Jobs: number `TR-<BE year>-<6 random chars>` (e.g. `TR-2569-K7F3QD`; no 0/O/1/I/L; checked unique against
  Jobs; owner 2026-11-09: running numbers were guessable; old `TR-2569-0001` still valid); files in a Drive folder
  per job under `JOBS_FOLDER_ID` (ID files in a subfolder); server re-checks every field,
  file type/size, max 10 files, 5 jobs/email/hour; upload state in CacheService (6 h).
  Emails: all use `mailLayout_()` — table-based, inline styles, header picture
  `img/email/header.jpg` served from the live site (`CONFIG.siteUrl`; must be on `main`), status
  badge, 6-step progress (`mailSteps_`), details table, one button, navy footer with contacts
  (`CONFIG.contactPhone/lineId/contactEmail` — keep in step with js/config.js). Language pairs and
  categories show as names (`LANG_PAIRS`, `CATEGORY_NAMES`). Customer receipt + provider notice (`PROVIDER_EMAIL` or the script owner);
  Phase 6 (section "money"): Quotes / Payments / Rewards / Redemptions sheets; actions payInfo, payPrice, payStart, payCheck,
  receipt (public, with hash tokens `payToken_` / `receiptToken_`), myPayments, myMembership, redeemReward, adminSaveQuote,
  adminCancelQuote, adminPayments, adminRefund, adminRewards, adminSaveReward, adminDeleteReward, adminRedemption.
  `beam_()` = UrlFetchApp + Basic auth + idempotency key (retry once on 429/5xx). Links always send `linkSettings`
  (Beam refuses a link with none: the account had no defaults) from `CONFIG.payMethods` or Script Property `BEAM_METHODS`;
  `createLink_` retries with card+PromptPay on a 400. `testBeam()` (run in the editor) checks keys + each method; failed calls
  leave Beam's answer in Script Property `BEAM_LAST_ERROR`. Webhook = `doPost` with `?hook=<BEAM_HOOK_SECRET>`
  → `beamHook_` only re-fetches (`syncLink_`, `syncRefund_`, `syncFees_`); `recordPayment_` is idempotent per chargeId (receipt no.,
  quote paid, CouponUses, status paid, emails, fees). Trigger `checkPayments` every 15 min (missed payments, quote expiry, fees,
  pending refunds). Test mode (`BEAM_MODE` ≠ live) uses Playground and `TEST-RC-…` receipt numbers with their own counter.
  Points/levels are computed from Payments (`memberInfo_`), nothing stored. The quoted status email carries the quote + pay link.
  installable `onJobEdit` emails the customer on each status change (delivered → sets
  deliveredAt, deleteBy +90 d). Status `review` "รอลูกค้าตรวจ" (owner's request 2026-11-06): the
  email links to the job page (`jobUrl_` = `/?job=TR-…#account`; portal.js opens it after sign-in,
  then clears the query); the customer downloads the files and either confirms
  (`confirmTranslation` → confirm_ → delivered + confirmedAt) or asks for corrections
  (`requestRevision` → back to inProgress, `revisionRequest` column, admin + assignee emailed).
  Emails never carry a one-click confirm any more; old `?confirm=` links still work.
  No cancelling once paid: customers may request it only at received/quoted; reaching paid or later
  closes a pending request (afterStatus_), and approving is refused at review/delivered (owner: anti-fraud). Confirming a civil job moves
  deleteBy to +15 d; daily `purgeDueJobs` trashes the folder and clears personal columns.
  `setup()` creates sheets, the jobs folder and both triggers (idempotent), rebuilds the
  formula-only "Dashboard" (columns found by header with MATCH) and seeds "Glossary" once. Sheets: "Users", "Jobs",
  "Promotions", "News" (incl. picture link — Drive share links are turned into image links)
  (columns defined in `JOB_COLS`, written by Phase 3), hidden "_sessions". Codes live in
  CacheService (10 min, 5 tries, 1/min, 5/hour); codes and tokens are stored only as
  salted SHA-256; customer text is escaped against Sheets formulas. Run `setup()` once.
- SEO: `<head>` has title/description, canonical, icons (`img/favicon-32.png`, `icon-192.png`, `icon-512.png`,
  `apple-touch-icon.png`), Open Graph/Twitter (`img/og-image.jpg` 1200×630) and JSON-LD `ProfessionalService`
  (keep it in step with contact details in config.js); `robots.txt` + `sitemap.xml` at the root.
  Footer visitor pill `#visit-count` (home.js `loadVisits`, once per device per day via `tr_visit`;
  `config.showVisitorCount`). DBD Registered trustmark (granted 2026-11-17 for www.prathaitranslation.com): DBD's 3-line `<a><img></a>` code
  sits in the footer `.dbd-badge` exactly as sent — DBD forbids any change and any `<script>` wrapper; style it only
  from CSS (white plate on the dark footer). Tests answer `dbdregistered.dbd.go.th` with a local stand-in picture. Admin dashboard also has "โค้ดส่วนลด" (`a-coupons`) and "ประชาสัมพันธ์"
  (`a-posts`, news/promo tabs, picture upload) views in portal.js.
- `img/logo.svg` (header, on white) and `img/logo-white.svg` (footer, on `--footer-bg`):
  the owner's logo, cropped to its content. Colours `#01417b` / `#006192` set `--accent`
  and `--accent-bright`.
- `README.md` — Thai setup guide for the owner: Drive folders, Sheet + Apps Script setup, Web App
  deployment, daily use of the News/Promotions sheets, updating, GitHub Pages + Cloudflare domain, leaving Google Sites. Keep
  it in step when sheets, columns or config keys change (Phase 4 adds the status-lookup parts).

## Conventions
- Text goes in `i18n.js` and is bound with `data-i18n`, `data-i18n-placeholder`,
  `data-i18n-aria`. No hard-coded UI text in HTML or JS.
- External links (the site may still be framed): (incl. `tel:`, `mailto:`, LINE)
  use `target="_blank"`; navigation is in-page only; forms always `preventDefault`.
- Device priority (owner's choice): 1. PC  2. phone  3. tablet. Design and review PC
  first, then phone, then tablet. CSS stays mobile-first in code (base = phone, PC in
  `min-width` queries); that is a coding technique, not the design priority.
- Must work from 320px wide with no horizontal scroll, on tablet and on PC.
  Tap targets ≥44px. One primary button per section. Light page = soft logo-blue gradient
  with white cards; navy accent (`--accent`). Check both themes when changing styles.
- `localStorage` only via the try/catch helpers in `app.js` (`App.storage`; keys `tr_lang`,
  `tr_session`, `tr_theme`, `tr_visit`, `tr_login`; speed caches `tr_content` (last getContent),
  `tr_visits` (last count), `tr_account` (last profile + jobs, tagged with the token, removed on sign-out)) — plus the try/catch theme read in the `<head>` script.
- Thai copy: formal but concise; years in Thai text use พ.ศ. (job no. `TR-2569-K7F3QD`).
- Placeholders in `[brackets]` in config.js are filled in by the owner — keep them.

## Status / phases
- [x] Phase 1 — static content, tabs, TH/EN toggle, pricing from config (merged, PR #1)
- [x] Responsive tablet + PC layout
- [x] Phase 2 — price calculator logic + client-side form validation (TH/EN errors;
      file types PDF/JPG/PNG/DOCX, ≤10 MB each, multiple; PDPA consent required;
      needed-by date not in the past). Field ids: `f-*` with `f-*-err` error slots.
      Submit fires a cancelable `jobsubmit` event (detail = `App.getJobData()`, incl.
      `files` as File objects); track form fires `tracksubmit`. Phase 3/4 hook these and
      call `preventDefault()`; otherwise a "not open yet" notice is shown.
- [x] Accounts (owner's request between phases) — see `js/account.js` / `Code.gs` above.
- [x] Civil registration documents (owner's request): special-rate category `civil`;
      the job form then requires ID files (`f-idFiles`, separate picker) and an
      acknowledgement (`f-idConsent`); notice that all data for the job, incl. the ID copy,
      is deleted within 15 days of the customer confirming the translation is correct.
      `jobsubmit` detail has `requiresId`, `idFiles`, `idConsent`.
- [x] Phase 3 — job submission end to end (see `js/submit.js` and `Code.gs` above).
- [x] Phase 4 — status lookup (POST action `trackJob`, so the email stays out of URLs;
      job no. + email, status only) with the `js/track.js` card, "Dashboard" and "Glossary"
      sheets, README sections 5.1.1, 5.5, 5.6. Built before the owner deployed Phase 3.
- [x] Phase 5 — role dashboards (owner's request 2026-11-06): customer · staff (incl. translators)
      · admin, managed on the website; discount settings stored for Phase 6. Owner's choices:
      no wallet / top-up, translators never named to customers, "pay" + "payment history" in one
      Payment group, admin manages nearly everything on the web.
- [x] Phase 6 — finance (built 2026-11-10; live payment tested OK 2026-11-10: 100 THB PromptPay → RC-6926-00001, receipt,
      emails, status, Payments row). Beam account so far allows only qrPromptPay + mobileBanking (cards, e-wallets, instalments,
      BNPL refused) → owner set Script Property BEAM_METHODS = qrPromptPay,mobileBanking. Owner's decisions 2026-11-04, all switchable
      in config and managed from the Sheet:
      - Not VAT-registered: issue **electronic receipts** (ใบเสร็จรับเงิน). Tax invoices
        (full + abbreviated) are built but **off** until VAT registration (illegal to issue
        before; e-Tax Invoice by Email needs Revenue Department sign-up). Owner to confirm
        details with their accountant.
      - Payment (changed 2026-11-09): **Beam Payment Gateway** is the main channel (cards, PromptPay QR;
        Merchant API key only in Script Properties — the repo is public). Terms 2.5/2.6/2.10/5.2/5.5/8.1 were
        updated for Beam at the owner's request; other methods (e.g. SWIFT transfer) only when the quote says so.
        `TransCOM-store-policy.pdf` (made from terms.js) is the store policy uploaded to Beam.
      - Owner's Phase 6 decisions (2026-11-09): build 6A (quotes, payment records, receipts, points) and
        6B (Beam charges) together once the Beam API docs + Playground keys arrive. The shop bears every
        payment fee (no surcharge; terms 2.5 say so; fee table hidden). Receipt numbers run without gaps,
        restart each year, 5 digits: `RC-<BE yy><CE yy>-00001`, e.g. `RC-6926-00001` for 2569/2026 (owner's
        choice 2026-11-09; counter per year in Script Properties, never reused). Loyalty points are in scope.
      - Quotes per job (Quotes sheet), payment records, receipts with running numbers.
      - Beam integration (docs read 2026-11-09, https://docs.beamcheckout.com/llms.txt — pages as `<path>.md`):
        **Payment Links** (`POST /api/v1/payment-links` → `id`, `url`; `GET /api/v1/payment-links/{id}` → `status`
        ACTIVE/PAID/EXPIRED/DISABLED/VOIDED/REFUNDED; `PATCH …/{id}/disable`; single use, not editable, no iframe).
        Body: `order {currency:"THB", netAmount (satang), description, referenceId = jobNo, internalNote, orderItems}`,
        `redirectUrl`, `cancelUrl`, `expiresAt` (ISO), `collectPhoneNumber:false`, `linkSettings` omitted = account
        defaults (owner: ALL methods on). Charges: `GET /api/v1/charges?source_in=PAYMENT_LINK&sourceId=<linkId>` →
        `SUCCEEDED` charge gives `chargeId`, `paymentMethod.paymentMethodType`, `transactionTime`. Fees: Transactions
        (`transaction.created`: grossAmount, feeAmount, vatAmount, netAmount, satang). Refunds: `POST /api/v1/refunds
        {chargeId, amount?, reason}` (partial = CARD only; uses Beam balance). Header `x-beam-idempotency-key` on POST.
        Playground `https://playground.api.beamcheckout.com`, Production `https://api.beamcheckout.com`.
        Webhooks are signed in a header (`X-Beam-Signature`, event in `X-Beam-Event`) that Apps Script CANNOT read →
        treat a webhook only as a nudge (+ secret `?hook=` in the URL), always re-fetch the link/charge from Beam
        with our key before marking paid; also check on the customer's return and with a 15-min trigger; dedupe.
        Script Properties: `BEAM_MERCHANT_ID_TEST`/`BEAM_API_KEY_TEST` (Playground), `BEAM_MERCHANT_ID`/`BEAM_API_KEY`
        (Production), `BEAM_MODE` test|live, receipt `RECEIPT_TAX_ID` + `RECEIPT_ADDRESS` (+ optional `RECEIPT_ADDRESS_EN`, shown on English receipts) (owner's personal data —
        never in the public repo). Receipt seller: "TransCOM Language Service" (นาย ชุษณะ รุ่งเป้า).
      - Owner's answers 2026-11-09: all payment methods on; quote + payment link valid **15 days**.
        Membership (members only): 1 point per 100 THB paid. Tier by points EARNED (redeeming does not lower it):
        Bronze 50 · Silver 100 · Gold 200 · Platinum 300 → member discount 5 / 10 / 15 / 20 % on every translation;
        tier lasts 1 year from the last paid job (then lapses). Points are redeemed for gifts (Rewards sheet, admin
        sets gifts + cost, customer requests, admin marks sent) — not cash. Point balance expires on each signup
        anniversary (whole balance resets). Member tier % vs Discounts sheet (customer type) → the higher one wins.
        Coupons combine with the member discount only if the coupon allows it (per-coupon flag).
      - Fill the dashboard's Quotes, Pay and Payment history views.

- [x] Phase 7 — freelance translators (owner 2026-11-18). Code.gs section "Phase 7": sheets Translators (TRANSLATOR_COLS,
      statuses applied/approved/rejected/suspended), Payouts; Jobs columns assignedAt, acceptedAt, translatorDue,
      translatorConfirmedAt, approvedAt, returnCount, revisionCount, translatorBase, translatorAdjust(+Note), translatorReminders.
      CONFIG.translator {docsVersion, rate 70, whtPercent 3, whtMin 1000, payDay 10, acceptHours 2, dueBufferDays 1};
      CONFIG.certificationFee/shippingFee (keep in step with config.js). Actions translatorMe/Apply/Accept/Profile/Claim/Respond/
      Earnings, adminTranslators/TranslatorUpdate/Payouts/PayoutMark; hourly
      trigger `translatorChecks` (accept 2 h → admin; due tomorrow → translator; late → both; once each). Rules: staff (not admin)
      work only when approved + current docs accepted (`needTranslator_`: translator_profile / contract_required); files only
      after accepting AND the customer paid (paid/inProgress/review), none once delivered or reassigned (`translatorAccess_`,
      also in jobFile_); open list = quoted/paid, unassigned, translator's pairs, first claim wins; "ready" needs `confirm:true`;
      status review on a translator's job needs readyAt (admin `review: approve|return`). Pay = rate % of translatorBase (or quote
      subtotal − certification − shipping) + adjust; monthly by deliveredAt; tax when the month's total > 1,000; Payouts row freezes.
      `js/translator-docs.js` = window.TRANSLATOR_DOCS {version, sections[7]} (Thai; from the owner's doc
      https://claude.ai/artifact/JJFJz9qNMxTKtKD5nUGGyS, adapted to the web flow; «fields» filled in from the profile). portal.js:
      customer menu "สมัครเป็นผู้แปล" (t-apply); staff t-earnings/t-manual/t-profile + trGate (profile → contract);
      s-jobs respond box + open list; s-job confirm tick + locked-file notices; admin a-translators/a-payouts and
      `adminTranslatorCard` on a-job. A glossary + dictionary page for translators was built and dropped (owner 2026-11-18:
      hard to control) — standard terms go in a job's internal notes (docs 3.6).
      Owner 2026-11-19: the form asks for languages (config `translatorLanguages`; server `pairsFromLanguages_` → both pairs with
      Thai) and an English test (config `translatorTests` = Code.gs `CONFIG.translator.tests`, unit-checked; B1: IELTS 4, TOEFL iBT 42,
      TOEIC 550, Cambridge 140, CU-TEP 35, TU-GET CBT 36, KU-EPT 33/80 (Thai tests from published mapping studies; TU-GET paper
      had no reliable table → "other"), CEFR B1; `checkTest_` refuses below_b1, "other" → testResult review) + a `test` proof file. Tests: unit/translators.js, e2e/translators.js, mock `g.translator(token, name)`.
      Owner 2026-11-19: Sheets turned the accepted version "2026-11-18" into a date ("not accepted" shown) — `translatorObj_` reads it with `day_`,
      written with `keepText_`. Owner 2026-11-19 (after reading ท.ป.4/2528 the owner supplied): ข้อ 8 / 12/1 make only companies and other
      juristic persons withhold 3% on hire of work / services and the shop is a sole proprietor → **no withholding on translator pay**
      (`CONFIG.translator.withhold: false`); contract ข้อ 4, 5.1, 5.2 reworded, docs version **2026-11-19** (everyone re-accepts). With the switch
      on: 3% when a month is ≥ 1,000 (ข้อ 12/7 counts per contract).
- [x] Phase 8 — accounting (owner 2026-11-19; owner: tax documents must follow Revenue Department rules). Roles `accountant` (ฝ่ายบัญชี: records,
      closes months, marks translator pay sent, tax documents) and `auditor` (ผู้ตรวจบัญชีภายนอก: read + export only); neither sees jobs, customer
      files or users; refunds stay admin. Code.gs section "Phase 8": `ACC_WRITE`/`ACC_READ`; sheets Ledger (LEDGER_COLS; entries never deleted —
      void with reason), AccountCategories (seeded ACC_DEFAULT_CATS; system categories sales/refund/beamFee/translatorPay are read live from
      Payments/Payouts, never copied), AccountLog (every change + refunds, payouts, VAT alerts). Cash basis, live mode only. Evidence files in
      private Drive "TransCOM – บัญชี (หลักฐาน)"/yyyy-MM (`ACC_FOLDER_ID`). Month close: Script Property `ACC_CLOSED` (admin reopens).
      50 ทวิ numbers `<BE year>/<0001>` (`WHT_SEQ_<BE>`), stored in Payouts/Ledger `whtCertNo`, given at payout / entry save, older payouts on first
      listing. `whtCert` → official layout in js/accounting.js (both copies, all ภ.ง.ด. boxes, income rows 1–6, row 5 = ม.3 เตรส ค่าจ้างทำของ, ผู้จ่ายเงิน
      options, มาตรา 35 warning; Thai form wording regardless of page language); translators open their own from t-earnings. ภ.ง.ด.3 list + CSV,
      due 7th / 15th online. Yearly summary (ภ.ง.ด.94/90) shows actual expenses; `CONFIG.accounting.flatExpensePercent` 0 = no flat-rate line
      until the accountant confirms. VAT watch: `vatWatch_` daily (from purgeDueJobs), emails at 80% and over 1.8 M once a year (`VAT_ALERT_<year>`).
      Checked against the official PDFs the owner supplied (50 ทวิ form, ใบแนบ ภ.ง.ด.3 Mar 2017 print, ท.ป.4/2528 consolidated 25-06-2026,
      ruling 0706/7572): the certificate reproduces every box/line of the form (13-digit labels, row 4 sub-lines, ID footnote, stamp place);
      the ภ.ง.ด.3 CSV follows the attachment's columns (name / surname split, Buddhist-year dates, condition 1). A sole-proprietor notice
      (`CONFIG.accounting.payerIsCompany: false`) explains that the shop rarely has to withhold. The other "50 ทวิ" PDF the owner sent is the
      rough-gem trade variant — not used.
      Frontend: `js/accounting.js` (loaded on demand by portal.js `draw()` for `acc-*` views; uses `App.portal.h` helpers; exposes
      `App.accounting.whtDoc`). Tests: unit/accounting.js, e2e/accounting.js.
- [x] Leading zeros (owner 2026-11-28): Sheets turned a company tax ID "0993000302354" and phone numbers into numbers, dropping the
      leading 0 (then the 13-digit check refused to save). Tax IDs, branch codes and phones are written with `keepText_`; reads go through
      `taxId_` (number → 13 digits) and `phone_` (number → leading 0). Test: unit/leadingzero.js.
- [x] Pop-ups, error codes, problem reports, DBD fallback (owner 2026-11-30):
      - All `<dialog>` pop-ups open/close with a short fade: app.js `openDialog` / `closeDialog(dlg, after)` (adds `.is-closing` 0.2 s,
        reopening cancels) / `softClose` (Escape + backdrop); busy, policy, post and report dialogs use them. Reduced motion: instant.
      - portal.js `load()` shows the slow-load pop-up only while the account page is visible (it also loads in the background).
      - Code.gs `doPost`: an error without `err.code` → `{error:'server', ref:'E-yyMMdd-XXXX'}` + a row in "ErrorLog" (action, message,
        stack — never the request). account.js api attaches `err.ref`; `App.noteError` keeps the last 10 errors on the device and gives
        `C-…` (network) refs; page script errors get `J-…`. `App.refNote(err)` adds "(รหัสอ้างอิง …)" to messages; `App.busy.fail({err})`
        shows the code on its own line + "report this problem" (`#busy-ref`, `#busy-report`).
      - `js/report.js` (on demand via `App.openReport({ref})`, footer `[data-report]` link): text ≥10, guest e-mail optional, screenshot
        (PNG/JPG/WebP, big ones shrunk to JPEG), technical details (page hash + path without query, version, browser, viewport, role,
        recent errors; can be unticked), honeypot. Code.gs `reportProblem` → "Reports" (REPORT_COLS, statuses ใหม่/กำลังแก้/แก้แล้ว),
        screenshot in private Drive `REPORTS_FOLDER_ID`, mail to the shop (reply-to the reporter); 5/h per person, 20/h guests, 60/h all.
        Admin `a-reports` (reports + system errors tabs; `adminReports`, `adminReportUpdate`, `adminReportFile`), overview `reportsNew`.
      - DBD badge: if DBD's picture fails to load, app.js `initDbdBadge` adds `.is-broken` (CSS hides DBD's plate) and our own
        `.dbd-fallback` text link to the same DBD page; DBD's snippet stays untouched. Cause on the owner's phone unknown (DBD's
        server is unreachable from here to test).
      - Fix rounds (owner 2026-12-01: collect reports, export monthly, fix as one update): status `sent` (ส่งผู้พัฒนาแล้ว) + Reports
        column `batch` (`B-<yyyy-MM-dd>`). `adminReportExport` marks every new/working report sent, returns one zip
        (`Utilities.zip`: `bugs-B-….md` scrubbed by `scrub_` — e-mails, Thai phones, 13-digit numbers; matching ErrorLog stacks by ref;
        system errors since Script Property `REPORT_LAST_EXPORT`, grouped by `errorGroups_`; `screenshots/<id>-<name>`).
        `adminReportBatchDone {batch, note, notify}` closes a round (+ thank-you mail). Monthly `reportsDigest` trigger (1st, 8 am; quiet
        months send nothing). portal.js `roundsCard`. **When the owner sends a `transcom-bugs-B-….zip`: unzip, fix every item as one
        update, add tests, then tell the owner to mark the round fixed.**
      Tests: unit/reports.js, e2e/report.js.
- [x] Profile pictures (owner 2026-12-02): everyone may set one in the profile form (account.js `initAvatar`). The person picks the
      part to keep in a crop pop-up (`cropAvatar`, `#crop-dialog`: drag, slider / wheel / pinch / arrow + − keys; circle guide for people,
      rounded square for logos; photos start filling the square, logos start whole on white), saved as a 192 px JPEG (≤ 38 K chars). Only the person sees their own
      picture (header `.account-avatar`, sidebar `#dash-avatar`, profile preview) — **except organisation customers** (customer type
      corporate / agency, `ORG_TYPES`), whose picture is their logo and the team sees it: admin users list (`logo`), admin and staff
      job pages (`customerLogo`). Customers never see anyone else's picture. Code.gs: hidden sheet `_avatars` (`AVATAR_COLS`, fixed
      order email / picture, made on first use — no setup() needed) so the Users sheet stays light; `avatarOf_` reads one cell;
      `setAvatar` (`cleanAvatar_`: data: URL of jpeg/png/webp, magic bytes checked, ≤ `AVATAR_MAX`); removed with deleteAccount,
      moved by adminChangeEmail. Tests: unit/avatar.js, e2e/avatar.js.
- [x] Shared accounts, main-site side (owner 2026-12-18; spec `docs/superpowers/specs/2026-12-18-shared-accounts-design.md`, contract
      vectors `docs/contracts/account-v1.vectors.json` — copied unchanged to every system; LP in TransCOMLS/learning-platform, CALMS read-only
      here). Users column `sub` "รหัสผู้ใช้ (ห้ามแก้)": random 7-digit ID (`SUB_RE`, `newSub_` unique, `keepText_`, never changes; `fillSubs_`
      in setup(), new accounts at verifyCode, `ensureSub_` on getAccount); `profile.sub`, adminUsers `sub` (portal search by ID). `?sso=<client>&state=…
      &return=…` → account.js `ssoRead` → sign in → `#sso-dialog` confirm **every time** → action `ssoCode` (checks `CONFIG.ssoClients` exact
      return URL + state; 32-hex one-time code, only `sso:<hash>` in cache, `ssoCodeSec` 120 s) → redirect `<return>?code=&state=#…`. Server-to-
      server `ssoRedeem {v:1, client, secret, code}` (secret = Script Property `SSO_SECRET_<CLIENT>`, ≥32 chars; 20 wrong/h per client and 300
      calls/h → `busy`; one generic `sso_code_invalid`) → `{ok, v:1, user:{sub, email, name, emailVerified}, issuedAt}` — never role/phone/etc.
      Roles never cross systems. js/config.js `ssoClients` = display names only. Code email says TransCOM never asks for the code.
      Tests: unit/sso.js, e2e/sso.js.
- [x] Letterhead (owner 2026-11-19): `docPdf_(html, name)` = HTML → Google Doc (Drive API import with `ScriptApp.getOAuthToken()`) →
      `letterhead_` (A4, logo `img/letterhead-logo.png` fetched from the live site, shop name + contacts, navy/blue bar, footer with
      RECEIPT_ADDRESS + RECEIPT_TAX_ID, Sarabun everywhere) → PDF, temp Doc trashed; plain HTML→PDF if anything fails. Used for the translator
      contract. `createLetterhead()` (run in the editor) makes a Google Docs letterhead template. Needs the Documents scope (re-authorise once).

The owner asked to stop after each phase and show the result before continuing.

## Speed (rough pass 2026-11-07; fuller pass 2026-11-11)
- `terms.js` and `portal.js` are not in `index.html`: `App.loadScript()` fetches terms for the terms page / pop-up or
  1.5 s after load, and the dashboard for signed-in people or the account page (portal.js catches up via
  `App.account` if `accountchange` already fired). Logos are rounded to 1 decimal (same look, ~45% smaller).
- Offers/news, the visitor count and the signed-in account show the last copy at once, then the fresh one.
- Quota (2026-11-09): home.js asks Apps Script only when needed — visit once a day per device, offers/news when the
  device copy (`tr_content.at`) is over 10 min old, both together as one `boot` request. Admin overview shows
  `MailApp.getRemainingDailyQuota()` (`mailQuota`), the limit most likely to run out — now inside the health card (below).
- System health card (owner 2026-12-07, to know when to move off Apps Script — future plan Railway + PostgreSQL + Node, e-mail
  to an outside provider first): `adminOverview.health` = Code.gs `healthStats_()` → `{level, items:[{key,value,level,…}]}` for mail
  (quota left), jobs (Jobs rows), cells (all tabs' maxRows×maxCols vs `CELL_LIMIT` 10 M), speed (avg server ms, 7 d), slow (% over
  `slowMs`), busy (lock refusals), errors (ErrorLog rows 7 d), limits (ErrorLog rows matching `LIMIT_ERROR_RE`). Levels ok/warn/bad/unknown
  from `CONFIG.health` [warn, bad]; overall = worst row. `doPost` times each action (`perfNote_`, never throws; skips `PERF_SKIP`
  file transfers): day counts `{n,ms,slow,busy,max}` in cache `perf:<day>` + Script Property `PERF_<day>` (written every 10th
  request, on busy/slow; 8-day-old property deleted). portal.js `healthCard` (`.health-*` styles, i18n `health.*`) with a tip per
  warn/bad row and the migration hint when bad. Tests: unit/health.js, e2e/health.js.
  2026-12-08 (owner: the script owner is a **Google Workspace** account; Google's quota page): `CONFIG.health.account`
  'workspace' | 'consumer' picks `HEALTH_LIMITS` (mail 1,500 / 100 recipients a day, trigger time 360 / 90 min a day); mail is
  judged as % left (`mailLeftPct` [20, 5]). New row `triggers` (busiest day of 7, % of the limit, `triggerPct` [50, 80]): the 5
  installed triggers keep their public names (checkPayments, purgeDueJobs, translatorChecks, reportsDigest, onJobEdit) as thin
  wrappers around `*_` bodies via `runTrigger_(name, fn, args)` — times the run, `trigNote_` adds `{ms, runs, fails}` to Script
  Property `TRIG_<day>` (never throws; 8-day-old key deleted), failures go to ErrorLog as `trigger:<name>` and are re-thrown.
  `LIMIT_ERROR_RE` also matches "too much computer time" and "too many scripts … running simultaneously". 9 rows now.
- Code.gs caches checked sign-ins (`sess:<hash>`, 10 min; `dropSessions_` forgets them) and roles (`role:<email>`,
  5 min; `forgetRole_` on admin changes). A role typed straight into the sheet takes up to 5 min.
- 2026-11-11 pass (owner: features and look must not change): every page's text comes from i18n via JS, so the
  biggest gain was a smaller i18n on the critical path (English split off). Header logos are `loading="lazy"`
  and the theme script in `<head>` preloads only the one the theme shows; the news avatar is lazy; Sarabun is
  self-hosted (no connections to 2 Google hosts before first paint); since 2026-12-01 the page font is Ekkamai Vibe (3 × ~26 KB). Measured on a GitHub-Pages-like local
  server (gzip), phone profile (slow 4G 1.6 Mbps/150 ms, 4× CPU), median of 5: home LCP 2.07 → 1.31 s, load
  2.44 → 1.56 s, 265 → 215 KB; desktop LCP 0.46 → 0.32 s. 120 screenshots (15 pages × light/dark × th/en ×
  1366/390) pixel-identical before/after. Tried and rejected: svgo on the logos (a few edge pixels change),
  lazy pay.js/verify.js (~10 KB for risky start-up paths from email/QR links).
- Icons + celebrations (owner 2026-12-17, ideas reused from the Learning Platform, no library): token `--gold` (both themes);
  `.draw-mark` = SVG paths with `pathLength="1"` draw themselves (`ic-draw`); `.burst` = 8 dots (even ones gold) flying out only
  under an `.is-celebrating` ancestor — `#submit-done` always, the busy pop-up only with `App.busy.done({celebrate:true})` (pay.js on a
  confirmed payment). Track: done steps get an SVG tick (`.track-tick`) drawn one after another (`--i`). Verify ✓ / ✗ / clock are drawn.
  PC dashboard (≥1024px): menu icons sit in 34px tiles, filled navy for the current page / group. Reduced motion: no burst, no drawing.
  Test: e2e/celebrate.js.
- Not in the repo: Cloudflare is "DNS only"; turning on the proxy would add a CDN and longer caching, but needs
  care with GitHub Pages HTTPS — owner's decision.

## Testing
`node tests/run.js` runs every suite (see `tests/README.md`): `tests/unit/` = Code.gs against a mocked Apps Script
(`tests/lib/mock.js`), `tests/e2e/` = the site in Playwright Chromium on port 8765 with the same mock. 43 suites, ~1,390 checks (2026-12-17). `tests/lib/browser.js` blocks the live Apps Script / Beam / site, and the runner fails any
suite that tried. Suites print `PASS `/`FAIL ` lines; update a test in the same commit as an intended change, and add
one for each new feature. Still check by eye: every page in priority order — PC 1366, 1920, 1280, 1024; phone 390, 320;
tablet 768 — in both languages and themes; `node --check js/*.js`; i18n keys match between th/en.

## Artifacts copy
The owner keeps a matching preview copy on claude.ai: https://claude.ai/artifact/WrtJLSJG77T717XyWkqMrF
After each phase, republish it with the Artifact tool, passing that URL as `url` (read it first).
Publish `index.html` with its `<!DOCTYPE>`, `<html>`, `<head>`/`<body>` tags and the charset/viewport
metas removed (title, the stylesheet link and the theme script stay), plus `css/style.css`, the 15
`css/fonts/*.woff2` files (12 Sarabun + 3 Ekkamai Vibe), the `js/*.js` files (config, i18n, i18n-en, terms, app, account, submit, track, verify,
pay, portal, accounting, report, home, qr, stamp, translator-docs, vendor/pdf-lib.min.js) and `img/seal.png` and the two `img/*.svg` logos under the same paths via `files`. Add `.site-header { top: env(safe-area-inset-top, 0px); }`
inline for that copy only.
