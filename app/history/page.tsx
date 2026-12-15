import { redirect } from 'next/navigation';
import HistoryClient from '@/components/HistoryClient';
import { listBillsForSession } from '@/lib/server/bills-repo';
import { getServerSession } from '@/lib/server/session';
import { BillListItem } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function HistoryPage() {
  const session = await getServerSession();
  if (!session) {
    redirect('/login?next=/history');
  }

  let bills: BillListItem[] = [];
  let initialError = '';
  try {
    bills = await listBillsForSession(session);
  } catch (err) {
    initialError = err instanceof Error ? err.message : 'ไม่สามารถโหลดรายการบิลได้';
  }

  return <HistoryClient initialBills={bills} session={session} initialError={initialError} />;
}
