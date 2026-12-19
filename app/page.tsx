import Link from 'next/link';
import {
  ArrowRight,
  BellRing,
  CheckCircle2,
  PlusCircle,
  QrCode,
  ReceiptText,
  Sparkles,
  Upload,
  Users,
  Wallet,
  WalletCards,
} from 'lucide-react';
import { WeBillMark } from '@/components/WeBillLogo';
import { getServerSession } from '@/lib/server/session';

export default async function HomePage() {
  const session = await getServerSession();

  return (
    <main className="page-shell bill-ui welcome-page">
      <div className="page-wrap">
        <section className="welcome-hero card">
          <div className="welcome-hero-inner">
            <div className="welcome-logo-stage">
              <div className="welcome-logo-halo" />
              <WeBillMark size={84} />
            </div>

            <div className="welcome-badge">
              <Sparkles size={14} />
              <span>We Bill • Bill Experience</span>
            </div>

            <h1 className="welcome-title">
              หารบิล สแกนจ่าย แนบสลิป
              <span className="welcome-gradient-text"> จบครบในหน้าเดียว</span>
            </h1>

            <p className="welcome-desc">
              ลงทะเบียนด้วยชื่อเล่นสั้น ๆ รับแจ้งเตือนทันทีเมื่อมีบิลใหม่ เห็นยอดและ PromptPay QR
              ของตัวเองก่อนใคร พร้อมอัปโหลดสลิปเพื่ออัปเดตสถานะจ่ายแล้วอัตโนมัติ
            </p>

            <div className="welcome-cta-row">
              {session ? (
                <>
                  <Link className="btn primary btn-lg" href="/bill/create">
                    <PlusCircle size={18} />
                    <span>สร้างบิลใหม่</span>
                  </Link>
                  <Link className="btn secondary btn-lg" href="/history">
                    <ReceiptText size={18} />
                    <span>บิลของ {session.displayName}</span>
                  </Link>
                </>
              ) : (
                <Link className="btn primary btn-lg" href="/login">
                  <span>เริ่มต้นใช้งานด้วยชื่อเล่น</span>
                  <ArrowRight size={18} />
                </Link>
              )}
            </div>

            {session && (
              <div className="welcome-quick-links">
                <Link href="/report" className="quick-chip">
                  <Wallet size={15} />
                  <span>บิลรวมของฉัน</span>
                </Link>
                <Link href="/combine" className="quick-chip">
                  <WalletCards size={15} />
                  <span>รวมบิลเรียกเก็บ</span>
                </Link>
                {session.role === 'admin' && (
                  <Link href="/admin/members" className="quick-chip">
                    <Users size={15} />
                    <span>จัดการสมาชิก</span>
                  </Link>
                )}
              </div>
            )}
          </div>
        </section>

        <section className="welcome-features">
          <article className="feature-card card">
            <div className="feature-icon icon-blue">
              <QrCode size={22} />
            </div>
            <h3>เห็นยอดตัวเอง + QR ก่อนเลย</h3>
            <p>
              เปิดลิงก์บิลเมื่อไหร่ ระบบไฮไลต์ยอดของคุณพร้อมคิวอาร์โค้ดไว้ด้านบนสุด สแกนจ่ายได้ทันทีแล้วค่อยเลื่อนดูรายละเอียด
            </p>
          </article>

          <article className="feature-card card">
            <div className="feature-icon icon-purple">
              <BellRing size={22} />
            </div>
            <h3>ส่งบิล &amp; Follow-up ทันที</h3>
            <p>
              คิดเงินเสร็จกดส่งบิลหาสมาชิกได้ทันที พร้อมปุ่มกดตามเฉพาะคนที่ยังค้างจ่ายผ่าน Push Notification และแจ้งเตือนในแอป
            </p>
          </article>

          <article className="feature-card card">
            <div className="feature-icon icon-emerald">
              <Upload size={22} />
            </div>
            <h3>อัปสลิป = จ่ายแล้วอัตโนมัติ</h3>
            <p>
              แนบหลักฐานการโอนจากมือถือ ระบบแจ้งเตือนเจ้าของบิลทันที อัปเดตสถานะจ่ายแล้วให้เลย และดูสลิปย้อนหลังได้ทุกเมื่อ
            </p>
          </article>

          <article className="feature-card card">
            <div className="feature-icon icon-amber">
              <CheckCircle2 size={22} />
            </div>
            <h3>แยกสิทธิ์ชัดเจน เป็นส่วนตัว</h3>
            <p>
              ทุกคนสร้างบิลของตัวเองได้ เมนูบิลรวมรายคนเห็นเฉพาะของตัวเอง และหน้ารวมบิลเรียกเก็บแสดงเฉพาะคนที่ค้างบิลคุณ
            </p>
          </article>
        </section>
      </div>
    </main>
  );
}
