import { inclusiveCheckoutConfig } from '@/lib/inclusive-checkout-config';
import Link from 'next/link';
import { ArrowLeft, Clock3, PackageCheck, ShieldCheck, Truck } from 'lucide-react';

export const metadata = {
  title: 'Shipping, Cancellation & Returns | Artiste™',
  description: 'Clear dispatch, cancellation, refund and transit-damage terms for Artiste™ collectors.',
};

const policies = [
  {
    icon: Clock3,
    title: 'Cancellation — only before packing or production begins',
    body: 'A collector may cancel a paid order directly from Account → My Orders only while the order is Awaiting Packing / In Preparation and before the Artist or production partner selects “Mark Packed & Schedule Courier Pickup”. A valid pre-packing cancellation receives a full refund to the original payment method within 5–7 business days, subject to the standard Razorpay and bank settlement timeline.',
  },
  {
    icon: PackageCheck,
    title: 'No cancellation or return after packing or production',
    body: 'Once an order is marked packed, once fine-art photography production has begun, or once courier pickup is scheduled, it cannot be cancelled or returned. Photography editions are custom-printed to the collector’s exact specifications. Original paintings are taken off the market when sold and prepared for museum-standard packing. For these reasons, packed, in-production and pickup-scheduled orders are non-cancellable and non-returnable.',
  },
  {
    icon: Truck,
    title: 'Dispatch within 72 hours using your selected courier',
    body: 'After payment confirmation, the Artist or production partner prepares the artwork and schedules handover to the exact courier partner selected by the collector at checkout. The target handover and pickup window is within 72 hours of order confirmation. Every order is prepared with a signed Certificate of Authenticity (COA). Fine-art photography editions also include white cotton art-handling gloves.',
  },
  {
    icon: ShieldCheck,
    title: 'Transit damage — report within 48 hours of delivery',
    body: 'Shipments are covered against physical transit damage. If an artwork arrives damaged, email artiste.galleryindia@gmail.com within 48 hours of delivery. Include clear photographs of the outer shipping box and a continuous, unedited unboxing video showing the parcel from before opening through inspection of the artwork. Artiste™ will review the evidence and arrange a replacement or full resolution.',
  },
];

export default function ShippingReturnsPage() {
  const inclusive = inclusiveCheckoutConfig().active;
  const displayedPolicies = inclusive ? policies.map(policy => policy.icon === Truck ? {
    ...policy, title: 'Insured dispatch within 72 hours',
    body: 'Free Insured Shipping Across India is included in the displayed MRP. Indian checkout adds no shipping or packing fee. We verify the delivery PIN for serviceability. International prices are calculated from the packed parcel and destination tier; unusually large or remote international deliveries may require a custom quote. Import duties are shown separately where applicable. Couriered frames require acrylic glazing.',
  } : policy) : policies;
  return (
    <main className="paper-grain min-h-screen px-5 py-12 md:px-10 md:py-16">
      <div className="mx-auto max-w-5xl">
        <Link href="/" className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-clay"><ArrowLeft size={14}/> Back to Artiste™</Link>
        <p className="eyebrow mt-8">Collector care · Clear terms before purchase</p>
        <h1 className="mt-3 max-w-4xl font-display text-4xl leading-tight md:text-6xl">Shipping, Cancellation &amp; Returns Policy</h1>
        <p className="mt-5 max-w-3xl text-sm leading-7 text-muted">Please read these terms before placing an order. The cancellation option is available only before packing or production begins. The order status in Account → My Orders shows when that window has closed.</p>
        <div className="mt-9 grid gap-4">
          {displayedPolicies.map(({ icon: Icon, title, body }, index) => (
            <section key={title} className="rounded-2xl border border-[#D5C5AA] bg-[#F9F4EA] p-6 md:p-7">
              <div className="flex items-start gap-4">
                <span className="mt-1 rounded-full border border-[#D5C5AA] bg-white/70 p-3 text-clay"><Icon size={20}/></span>
                <div><p className="text-[10px] font-bold uppercase tracking-[.16em] text-clay">Policy {index + 1}</p><h2 className="mt-1 font-display text-2xl md:text-3xl">{title}</h2><p className="mt-3 text-sm leading-7 text-muted">{body}</p></div>
              </div>
            </section>
          ))}
        </div>
        <p className="mt-8 text-xs leading-6 text-muted">For cancellation assistance or transit-damage reporting, write to <a className="font-semibold text-clay underline" href="mailto:artiste.galleryindia@gmail.com">artiste.galleryindia@gmail.com</a>. For a cancellation that is still eligible, use Account → My Orders so the request is tied to the correct order.</p>
      </div>
    </main>
  );
}
