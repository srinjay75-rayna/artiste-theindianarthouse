import DispatchReadyClient from '@/components/DispatchReadyClient';

export const dynamic = 'force-dynamic';
export const metadata = {
  title: 'Production Dispatch Confirmation | Artiste™',
  robots: { index: false, follow: false, noarchive: true },
};

export default async function DispatchReadyPage({ searchParams }) {
  const params = await searchParams;
  return (
    <DispatchReadyClient
      orderId={String(params?.orderId || '')}
      shipmentId={String(params?.shipmentId || '')}
      token={String(params?.token || '')}
    />
  );
}
