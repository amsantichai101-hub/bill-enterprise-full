import Link from 'next/link';
import { redirect } from 'next/navigation';
import { AlertCircle } from 'lucide-react';
import BillEditor from '@/components/BillEditor';
import { getBillDetailForSession } from '@/lib/server/bills-repo';
import { getServerSession } from '@/lib/server/session';
import { listSlipsForBill } from '@/lib/server/slips-store';

export const dynamic = 'force-dynamic';

export default async function BillDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const [{ id }, session] = await Promise.all([params, getServerSession()]);
  if (!session) {
    redirect(`/login?next=${encodeURIComponent(`/bill/${id}`)}`);
  }

  const result = await getBillDetailForSession(session, id);

  if (result.status !== 200) {
    return (
      <main className="page-shell bill-ui">
        <div className="page-wrap">
          <section className="hero card">
            <div className="hero-content">
              <div className="eyebrow">{result.status === 403 ? '403 Forbidden' : '404 Not Found'}</div>
              <h1>{result.status === 403 ? 'ไม่มีสิทธิ์เข้าดูบิลนี้' : 'ไม่พบบิล'}</h1>
              <p>{result.error}</p>
            </div>
            <div className="actions-row">
              <Link className="btn secondary" href="/history">
                กลับหน้าประวัติบิล
              </Link>
              {session.canCreateBill && (
                <Link className="btn primary" href="/bill/create">
                  สร้างบิลใหม่
                </Link>
              )}
            </div>
          </section>
        </div>
      </main>
    );
  }

  const readOnly = !result.access.canEdit;
  const slips = await listSlipsForBill(session, result.bill).catch(() => []);

  return (
    <>
      {readOnly && (
        <div className="page-wrap no-print" style={{ paddingBottom: 0 }}>
          <div className="readonly-banner">
            <AlertCircle size={18} />
            <span>
              โหมดผู้เข้าร่วม: คุณสามารถสแกน QR จ่ายเงินและอัปโหลดสลิปได้ทันที (แก้ไขรายละเอียดบิลได้เฉพาะเจ้าของบิลหรือแอดมิน)
            </span>
          </div>
        </div>
      )}
      <BillEditor
        initialState={result.bill}
        mode="edit"
        isReadOnly={readOnly}
        lockedOwnerName={session.role === 'member' ? session.memberName : undefined}
        currentUserName={session.role === 'admin' ? undefined : session.displayName}
        canReviewSlips={result.access.canEdit}
        initialSlips={slips}
      />
    </>
  );
}
