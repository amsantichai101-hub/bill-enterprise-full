import { redirect } from 'next/navigation';
import LoginForm from '@/components/LoginForm';
import { sanitizeRedirectPath } from '@/lib/rbac';
import { getServerSession } from '@/lib/server/session';

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const [session, resolvedParams] = await Promise.all([getServerSession(), searchParams]);
  const nextPath = sanitizeRedirectPath(resolvedParams?.next);

  if (session) {
    redirect(nextPath);
  }

  return (
    <main className="page-shell bill-ui">
      <div className="page-wrap">
        <LoginForm nextPath={nextPath} />
      </div>
    </main>
  );
}
