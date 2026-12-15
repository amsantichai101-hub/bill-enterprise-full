import { redirect } from 'next/navigation';
import CombineClient from '@/components/CombineClient';
import { listBillsForSession } from '@/lib/server/bills-repo';
import { getServerSession } from '@/lib/server/session';
import { BillListItem } from '@/lib/types';

export const dynamic = 'force-dynamic';

export default async function CombineBillsPage() {
  const session = await getServerSession();
  if (!session) {
    redirect('/login?next=/combine');
  }

  let bills: BillListItem[] = [];
  let initialError = '';
  try {
    bills = await listBillsForSession(session);
  } catch (err) {
    initialError = err instanceof Error ? err.message : 'ไม่สามารถโหลดข้อมูลบิลได้';
  }

  return <CombineClient initialBills={bills} session={session} initialError={initialError} />;
}
