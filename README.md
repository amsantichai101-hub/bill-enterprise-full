# Bill Enterprise System

ระบบจัดการบิลและหารค่าใช้จ่ายด้วย Next.js 16 + Supabase พร้อมระบบควบคุมสิทธิ์ (RBAC) ฝั่งเซิร์ฟเวอร์

## RBAC Roles
- **Admin**: ล็อกอินด้วยรหัสผ่าน (`ADMIN_PASSWORD`) เข้าถึงทุกบิล ทุกหน้า และจัดการรายชื่อสมาชิกได้ (`/admin/members`)
- **Member (สมาชิกในระบบ)**: ล็อกอินด้วยชื่อที่ตรงกับรายชื่อที่แอดมินสร้างไว้หรือรายชื่อในบิลเดิม
  - เห็นเฉพาะบิลที่มีชื่อตัวเองเป็น **ผู้จ่าย (`ownerName`)** หรือ **ผู้เข้าร่วม (`people`)**
  - แก้ไข/ลบได้เฉพาะบิลที่ตัวเองเป็นผู้จ่าย และสร้างบิลใหม่ของตัวเองได้
  - บิลที่เป็นแค่ผู้เข้าร่วมจะอยู่ในโหมดดูอย่างเดียว (Read-only) + สแกน QR
- **Guest (คนใหม่)**: กรอกชื่อและเลือกบิลที่เข้าร่วมเพื่อดูรายละเอียดและสแกน QR แบบ Read-only (ไม่สามารถสร้างหรือแก้ไขบิลได้)

## Setup
1. คัดลอก `.env.local.example` เป็น `.env.local` แล้วกรอกค่า Supabase, `ADMIN_PASSWORD`, และ `SESSION_SECRET`
2. รัน SQL migration ตามลำดับใน Supabase SQL Editor:
   - `supabase/migrations/0001_init_schema.sql`
   - `supabase/migrations/0002_rbac_members.sql`
3. ติดตั้งและรัน:
```bash
npm install
npm run dev
```

## Verification Commands
```bash
npm run typecheck
npm test
npm run build
```
