import Link from 'next/link';
import { redirect } from 'next/navigation';
import BillEditor from '@/components/BillEditor';
import { canCreateBill } from '@/lib/rbac';
import { getServerSession } from '@/lib/server/session';

export const dynamic = 'force-dynamic';

export default async function CreateBillPage() {
  const session = await getServerSession();
  if (!session) {
    redirect('/login?next=/bill/create');
  }

  if (!canCreateBill(session)) {
    return (
      <main className="page-shell bill-ui">
        <div className="page-wrap">
          <section className="hero card">
            <div className="hero-content">
              <div className="eyebrow">403 Forbidden</div>
              <h1>ไม่สามารถสร้างบิลใหม่ได้</h1>
              <p>
                การสร้างบิลอนุญาตเฉพาะสมาชิกที่มีรายชื่อที่แอดมินสร้างไว้ก่อนแล้วหรือแอดมินเท่านั้น
                กรุณาติดต่อแอดมินเพื่อเพิ่มชื่อของคุณเข้าสู่ระบบ
              </p>
            </div>
            <div className="actions-row">
              <Link className="btn secondary" href="/history">
                กลับไปดูบิลที่เลือก
              </Link>
            </div>
          </section>
        </div>
      </main>
    );
  }

  return (
    <BillEditor
      key="create-new-bill"
      mode="create"
      lockedOwnerName={session.role === 'member' ? session.memberName : undefined}
      currentUserName={session.role === 'member' ? session.memberName : undefined}
      canReviewSlips={true}
    />
  );
}
