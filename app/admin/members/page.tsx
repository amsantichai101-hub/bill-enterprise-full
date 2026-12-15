import Link from 'next/link';
import { redirect } from 'next/navigation';
import AdminMembersClient from '@/components/AdminMembersClient';
import { canManageMembers } from '@/lib/rbac';
import { getServerSession } from '@/lib/server/session';

export default async function AdminMembersPage() {
  const session = await getServerSession();
  if (!session) {
    redirect('/login?next=/admin/members');
  }

  if (!canManageMembers(session)) {
    return (
      <main className="page-shell bill-ui">
        <div className="page-wrap">
          <section className="hero card">
            <div className="hero-content">
              <div className="eyebrow">403 Forbidden</div>
              <h1>เฉพาะแอดมินเท่านั้น</h1>
              <p>คุณไม่มีสิทธิ์จัดการรายชื่อสมาชิก</p>
            </div>
            <div className="actions-row">
              <Link className="btn secondary" href="/history">
                กลับหน้าประวัติบิล
              </Link>
            </div>
          </section>
        </div>
      </main>
    );
  }

  return <AdminMembersClient />;
}
