import { redirect } from 'next/navigation';
import ReportClient from '@/components/ReportClient';
import { listBillsForSession } from '@/lib/server/bills-repo';
import { getServerSession } from '@/lib/server/session';
import { BillListItem } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function ReportPage() {
  const session = await getServerSession();
  if (!session) {
    redirect('/login?next=/report');
  }

  let bills: BillListItem[] = [];
  let initialError = '';
  try {
    bills = await listBillsForSession(session);
  } catch (err) {
    initialError = err instanceof Error ? err.message : 'ไม่สามารถโหลดรายงานได้';
  }

  return <ReportClient initialBills={bills} session={session} initialError={initialError} />;
}
