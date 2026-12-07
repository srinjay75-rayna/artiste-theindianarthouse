import { cookies } from 'next/headers';
import { ADMIN_COOKIE, verifyAdminToken } from '@/lib/admin-auth';
import AdminDashboard from '@/components/AdminDashboard';
import AdminLogin from '@/components/AdminLogin';
import PhotographyGradesController from '@/components/PhotographyGradesController';
import HostCollectionActions from '@/components/HostCollectionActions';

export const dynamic = 'force-dynamic';

export const metadata = {
  title: 'Studio Vault | Artiste™',
  robots: { index: false, follow: false, noarchive: true },
};

export default async function StudioVaultOwnerPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(ADMIN_COOKIE)?.value || '';
  return verifyAdminToken(token) ? <><AdminDashboard /><div className="mx-auto w-full max-w-7xl px-4 md:px-8"><PhotographyGradesController /><HostCollectionActions /></div></> : <AdminLogin />;
}
