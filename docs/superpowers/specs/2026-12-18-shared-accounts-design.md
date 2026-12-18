# บัญชีเดียวใช้ได้ทุกบริการ — สัญญาบัญชีร่วม (transcom-account v1)

สถานะ: **ร่าง รอเจ้าของตรวจ** (2026-12-18) · ใช้กับ: เว็บหลัก (ผู้ออกบัญชี), Learning Platform (LP), CALMS (ภายหลัง)
ไฟล์ตัวอย่างร่วม: `docs/contracts/account-v1.vectors.json` (คัดลอกไปไว้ใน repo ของ LP และ CALMS โดยไม่แก้ไข)

## 1. เป้าหมาย
- ใช้บัญชีเว็บหลัก (ชีต Users) เข้าสู่ระบบ LP ได้โดยไม่ต้องสมัครใหม่
- แต่ละระบบยังมี backend, session และ role ของตนเอง (แบบ B ที่ตัดสินใจไว้แล้ว)
- รูปแบบ request/response คงที่และไม่ผูกกับ Apps Script: วันย้ายไป Railway เปลี่ยนแค่ URL
- ไม่ทำให้ผู้ใดเข้าระบบไม่ได้ระหว่างเปลี่ยน และไม่เปลี่ยนกติกาลบข้อมูลของ LP

ไม่อยู่ในขอบเขตรอบนี้: ระบบ progress ผู้เรียนบนเซิร์ฟเวอร์ (login ผู้เรียนเป็นทางเลือก — ทำเป็นงานแยก), CALMS (ออกแบบรองรับไว้เท่านั้น)

## 2. ข้อเปลี่ยนจากบันทึกส่งต่อ (ต้องให้เจ้าของยืนยัน)
บันทึกส่งต่อเสนอให้ LP ส่ง token ของเว็บหลักไปตรวจกับเว็บหลัก (`whoami` / `verifySession`) **ทุกครั้ง** ที่เรียกใช้งาน
spec นี้เสนอ **ตรวจครั้งเดียวตอนเข้าสู่ระบบ** แล้ว LP ออก session ของตนเอง (แบบ "ส่งต่อด้วยรหัสใช้ครั้งเดียว") เพราะ
1. token เว็บหลักอยู่ใน localStorage ของ `www.` — หน้า `learn.` อ่านไม่ได้อยู่แล้ว (คงโดเมนแยกตามที่ตัดสินใจ)
2. Apps Script เรียก Apps Script ใช้เวลาราว 1–3 วินาที ถ้าทำทุกคำขอ ระบบสอบจะช้าลงชัดเจน และกินโควตา UrlFetch
3. token เว็บหลัก (อายุ 30 วัน เปิดดูงานแปล/การเงินได้) ไม่ต้องออกจาก `www.` เลย — ลดความเสี่ยงหากหลุด
4. CALMS ใช้วิธีเดียวกันได้ทันที (Flask เรียก HTTP ได้ตรง ๆ)

ผลที่ตามมา: ออกจากระบบที่เว็บหลักไม่ได้ออกจาก LP ทันที (session LP มีอายุของตัวเอง) — ยอมรับได้ เพราะ LP ไม่ถือข้อมูลการเงิน

## 3. ขั้นตอน (ผู้ใช้กด "เข้าสู่ระบบด้วยบัญชี TransCOM" ที่ LP)
1. **LP หน้าเว็บ** สุ่ม `state` (16–64 ตัว `A-Za-z0-9_-`) เก็บใน Store `ssoState` แล้วไปที่
   `https://www.prathaitranslation.com/?sso=learn&state=<state>&return=<URL เข้ารหัส>`
2. **เว็บหลัก หน้าเว็บ** ตรวจ `client` + `return` กับรายการที่อนุญาต (ไม่ตรง → แจ้งผิดพลาด ไม่ redirect)
   ยังไม่ login → แสดงหน้าเข้าสู่ระบบเดิม (รหัสอีเมล / รหัสผ่าน) แล้วกลับมาขั้นนี้
   login แล้ว → แสดงหน้ายืนยัน "ใช้บัญชี <อีเมล> เข้าสู่ TransCOM Learning Platform" + ปุ่ม "ดำเนินการต่อ" (กันการถูกพาไปโดยไม่รู้ตัว)
3. **เว็บหลัก backend** action ใหม่ `ssoCode {token, client, return}` → สร้าง `code` 32 hex สุ่ม เก็บเฉพาะ hash ใน cache
   `sso:<hash>` = {email, client, return} อายุ **120 วินาที ใช้ได้ครั้งเดียว**
4. **เว็บหลัก หน้าเว็บ** redirect ไป `<return ที่ตัด #>?code=<code>&state=<state>#login/sso`
5. **LP หน้าเว็บ** ตรวจ `state` ตรงกับที่เก็บ (ไม่ตรง → ไม่ดำเนินการ) ลบ `code` ออกจาก address bar แล้วเรียก LP backend `ssoLogin {code}`
6. **LP backend** เรียกเว็บหลักแบบ server-to-server: `ssoRedeem` (ข้อ 4) ได้ `user` → หา/สร้างแถวใน `Accounts` ตาม email
   → ออก session LP (token เดิม `staffToken`) → คืน `me` เหมือน `login`
7. หน้า LP ไปตาม `category` เหมือนเดิม (staff → `#staff`, examinee → `#exam`, pending → รออนุมัติ)

## 4. สัญญา `ssoRedeem` (ส่วนที่คงที่)
POST JSON ไป endpoint ของเว็บหลัก (ตอนนี้ = Web App `/exec`; Railway = `/api` เดิม ไม่ต้องแก้ฝั่งผู้เรียก)

Request: `{ "action": "ssoRedeem", "v": 1, "client": "learn", "secret": "<ความลับของ client>", "code": "<32 hex>" }`
- `secret` อยู่ใน body เพราะ Apps Script อ่าน header ไม่ได้; เก็บใน Script Properties `SSO_SECRET_LEARN` ทั้งสองฝั่ง (เจ้าของตั้งเอง ไม่อยู่ใน repo/chat)

Response สำเร็จ: `{ "ok": true, "v": 1, "user": { "sub", "email", "name", "emailVerified": true }, "issuedAt": ISO }`
- `sub` = รหัสถาวรของบัญชีเว็บหลัก (`u_` + 8 ตัว, คอลัมน์ใหม่ใน Users สร้างครั้งแรกที่ใช้) — อีเมลเปลี่ยนได้ (`adminChangeEmail`) แต่ `sub` ไม่เปลี่ยน
- **ไม่ส่ง role, เบอร์โทร, ประเภทลูกค้า, งานแปล ฯลฯ** (ข้อมูลน้อยที่สุด; vectors มีรายการ `neverInUser` ให้ test ตรวจ)

Response ผิดพลาด: `{ "ok": false, "v": 1, "error": <code> }`
| error | เมื่อ |
|---|---|
| `sso_bad_client` | client ไม่รู้จัก หรือ secret ผิด |
| `sso_code_invalid` | code ผิด / ใช้แล้ว / หมดอายุ / เป็นของ client อื่น (คำตอบเดียวกันทุกกรณี) |
| `sso_bad_version` | `v` ไม่รองรับ |
| `busy` | เกินอัตรา (secret ผิด 20 ครั้ง/ชม. ต่อ client → หยุด 1 ชม.; ทั้งระบบ 300 ครั้ง/ชม.) |

กติกาเวอร์ชัน: เพิ่ม key ใหม่ใน response ได้โดยไม่เปลี่ยน `v` (ผู้เรียกต้องไม่ล้มเมื่อเจอ key ที่ไม่รู้จัก); เปลี่ยนความหมาย/ลบ key = `v: 2`

## 5. บัญชีและบทบาท (role mapping)
- **ตัวเชื่อมคืออีเมล** (ตัวพิมพ์เล็ก ตัดช่องว่าง) + เก็บ `mainSub` ในแถว `Accounts` ของ LP เมื่อเข้าด้วยวิธีนี้ครั้งแรก
  ครั้งถัดไปหาจาก `mainSub` ก่อน — ถ้าอีเมลในเว็บหลักเปลี่ยน LP อัปเดตอีเมลให้ (ย้าย Staff/candidate ตาม `adminChangeEmail` ของ LP) — **ถามเจ้าของ (Q3)**
- **Role ไม่ข้ามระบบ:** role ของ LP (admin/manager/proctor/examinee/pending) มาจากชีต Staff/candidates ของ LP เท่านั้น
  role เว็บหลัก (customer/staff/admin/accountant/auditor) ไม่มีผลใน LP — ผู้ดูแลเว็บหลักไม่ได้เป็น admin ระบบสอบโดยอัตโนมัติ
- คนที่ไม่มี role ใน LP → `pending` เหมือนสมัครเอง (นับในกติกาลบ 90 วันเหมือนเดิม) **หรือ** เป็น "ผู้เรียน" ถ้าวันหนึ่งเปิด login ผู้เรียน
- ชื่อ: ใช้ชื่อใน `Accounts` ของ LP ถ้ามี; ไม่มีจึงใช้ `user.name` (ผู้ใช้แก้ได้ที่ "ข้อมูลของฉัน")

## 6. การเปลี่ยนผ่าน (ไม่มีใครเข้าไม่ได้)
- **ทุกวิธีเดิมของ LP ใช้ได้ต่อ:** รหัสผ่าน LP, รหัส 6 หลักทางอีเมล, invite code, ลิงก์ `?reg=` — เพิ่มปุ่มใหม่เท่านั้น
- ไม่ย้ายรหัสผ่านข้ามระบบ (PEPPER คนละตัว) และไม่ลบ `_passwords` ของ LP — การเลิกรหัสผ่าน LP เป็นการตัดสินใจภายหลัง (ถามก่อน)
- คนที่มีบัญชีทั้งสองระบบด้วยอีเมลเดียวกัน → login ได้ทั้งสองทาง และเป็นแถว `Accounts` เดียวกัน
- คนที่มีบัญชี LP แต่ไม่มีบัญชีเว็บหลัก → กดปุ่มใหม่แล้วสมัครที่เว็บหลักด้วยรหัสอีเมล (ต้องยอมรับนโยบายเว็บหลัก) — หรือใช้วิธีเดิมต่อ
- กติกา retention ของ LP (`purgeDue`, `PENDING_DAYS_`) ไม่เปลี่ยน; `mainSub` ถูกลบพร้อมแถว Accounts
- หน้า privacy ทั้งสองเว็บเพิ่มย่อหน้า: เว็บหลักส่ง อีเมล + ชื่อ ให้ LP เมื่อผู้ใช้กดยืนยันเท่านั้น (**ข้อความนโยบาย — ขออนุมัติเจ้าของก่อนแก้**)

## 7. ความปลอดภัย
- `return` ต้องตรงรายการทุกตัวอักษร (ไม่ใช่ prefix) — กัน open redirect
- code ใช้ครั้งเดียว 120 วินาที, ผูก client; เก็บเฉพาะ hash; `state` กัน CSRF/login สลับคน
- code อยู่ใน query ไม่กี่วินาทีและ LP ลบออกทันที (`history.replaceState`); หน้า LP ไม่มี script ภายนอก จึงไม่รั่วทาง Referer
- secret เปลี่ยนได้โดยตั้ง `SSO_SECRET_LEARN` ใหม่ทั้งสองฝั่ง (README บอกวิธี)
- test ทั้งสองฝั่งใช้ mock — ไม่ยิงเว็บจริง

## 8. งานที่ต้องทำ (หลังเจ้าของอนุมัติ spec)
**เว็บหลัก:** Users คอลัมน์ `sub`; action `ssoCode` (ต้อง login), `ssoRedeem` (ไม่ต้อง login, ใช้ secret); `CONFIG.ssoClients`
(return URLs); หน้า `?sso=` (ยืนยัน + redirect, i18n ไทย/อังกฤษ); unit test อ่าน vectors; e2e ขั้น 2–4; README + CLAUDE.md; bump `?v=`
**LP:** action `ssoLogin {code}` (UrlFetchApp → `ssoRedeem`), `Accounts.mainSub`, Script Properties `MAIN_API_URL` + `SSO_SECRET_LEARN`;
ปุ่มใน `#login` + route `#login/sso` (strings ไทย/อังกฤษ); unit test อ่าน vectors ชุดเดียวกัน; e2e (mock เว็บหลัก); README + CLAUDE.md; bump version
**เจ้าของ:** ตั้ง secret ทั้งสองฝั่ง, Deploy Code.gs ทั้งสอง + `setup()` ฝั่งเว็บหลัก (คอลัมน์ใหม่)
**Railway ภายหลัง:** Node ตอบ `ssoRedeem` รูปแบบเดิม → LP เปลี่ยนแค่ `MAIN_API_URL`

## 9. คำถามถึงเจ้าของ
1. ยอมรับการเปลี่ยนจาก "ตรวจ token ทุกครั้ง" เป็น "ส่งต่อด้วยรหัสใช้ครั้งเดียว" (ข้อ 2) ไหม
2. Role ไม่ข้ามระบบ (ข้อ 5) — ผู้ดูแลเว็บหลักต้องถูกตั้งเป็น admin ใน LP แยกเอง ตกลงไหม
3. อีเมลในเว็บหลักเปลี่ยน → ให้ LP ย้ายอีเมลตามอัตโนมัติ หรือให้ admin LP ทำเอง
4. หน้ายืนยันก่อนส่งต่อ (ข้อ 3 ขั้น 2) — ต้องการทุกครั้ง หรือเฉพาะครั้งแรกต่อ client
