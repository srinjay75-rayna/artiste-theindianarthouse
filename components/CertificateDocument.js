"use client";

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { ArrowLeft, Download, ExternalLink } from 'lucide-react';
import { getBrowserSupabase } from '@/lib/supabase-browser';


function certificatePresentation(item = {}) {
  const key = String(item.photography_presentation_format || '').trim().toLowerCase();
  const formats = {
    only_print: 'Only Print',
    print_1_frame: 'Print + 1" Frame',
    margin_2_frame: '2" Margin + 1" Frame',
    gallery_wrap: 'Gallery Wrap',
    floating_frame: 'Gallery Wrap',
    gallery_wrap_floating_frame: 'Gallery Wrap + Floating Frame',
  };
  const format = formats[key];
  if (!format) return '';
  const substrates = {
    grade_1: 'Canson® Edition Etching Rag 310 gsm',
    grade_2: 'Hahnemühle Photo Rag Ultra Smooth 305 gsm',
    grade_2_canvas: 'Hahnemühle Daguerre Canvas 400 gsm',
    grade_3: 'Hahnemühle Photo Rag 308 gsm',
    grade_4: 'Hahnemühle Photo Rag Baryta 315 gsm',
  };
  const substrate = String(item.photography_material_label || item.photography_substrate_label || substrates[item.photography_substrate_key] || item.substrate_specs || '').trim();
  const framed = ['print_1_frame', 'margin_2_frame', 'gallery_wrap_floating_frame'].includes(key);
  if (key === 'gallery_wrap') return [substrate, 'Gallery Wrap'].filter(Boolean).join(' · ');
  if (!framed) return [substrate, format, 'Not Applicable — Unframed'].filter(Boolean).join(' · ');
  const category = String(item.frame_catalogue_category || '').trim();
  const id = String(item.frame_finish_id || '').trim();
  const number = id.match(/(\d+)$/)?.[1] || '';
  const code = String(item.frame_finish_code || (number ? `${category === 'floating_canvas' ? 'CANVAS FLOATING FINISH' : 'STANDARD FINISH'} ${number.padStart(2, '0')}` : '')).trim();
  const title = String(item.frame_finish_title || item.frame_finish_name || '').trim();
  const finish = [code, title].filter(Boolean).join(' — ') || 'Selected frame catalogue finish not recorded';
  return [substrate, format, finish].filter(Boolean).join(' · ');
}

export default function CertificateDocument() {
  const params = useParams();
  const orderId = String(params?.orderId || '');
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        let token = '';
        try {
          const { data: sessionData } = await getBrowserSupabase().auth.getSession();
          token = sessionData.session?.access_token || '';
        } catch {
          // The same-origin session cookie remains available when bearer
          // token retrieval is unavailable in a browser refresh.
        }
        const response = await fetch(`/api/order-documents/${encodeURIComponent(orderId)}`, {
          cache: 'no-store',
          credentials: 'same-origin',
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || 'Certificate unavailable.');
        if (active) setData(result);
      } catch (loadError) {
        if (active) setError(loadError.message || 'Certificate unavailable.');
      } finally {
        if (active) setBusy(false);
      }
    }
    if (orderId) load();
    else setBusy(false);
    return () => { active = false; };
  }, [orderId]);

  if (busy) {
    return <main className="min-h-screen bg-[#F7F2E7] p-10 text-center text-[#51483D]">Preparing your original Certificate of Authenticity…</main>;
  }

  if (error || !data) {
    return <main className="min-h-screen bg-[#F7F2E7] p-8">
      <div className="mx-auto max-w-xl rounded-2xl border border-[#B88746]/45 bg-[#FBF8F0] p-8 text-center">
        <h1 className="font-display text-3xl text-[#2B231D]">Certificate unavailable</h1>
        <p className="mt-3 text-sm leading-6 text-red-800">{error || 'The requested certificate could not be loaded.'}</p>
        <a href="/account" className="mt-5 inline-flex rounded-full border border-[#B88746] px-5 py-2 text-xs font-bold uppercase tracking-wider text-[#2F4239]">Back to account</a>
      </div>
    </main>;
  }

  const items = (data.items || []).filter((item) =>
    (item.category === 'Photography' && (item.print_lab_managed || item.creator_role === 'Photographer'))
      || (item.category !== 'Photography' && Boolean(item.coa_pdf_serial || item.coa_pdf_url)),
  );

  return <main className="min-h-screen bg-[#F7F2E7] px-4 py-8 text-[#2B231D] md:px-8">
    <div className="no-print mx-auto mb-5 flex max-w-5xl flex-wrap items-center justify-between gap-3">
      <a href={data.role === 'owner' ? '/studio-vault-owner' : data.role === 'artist' ? '/artist' : '/account'} className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#8C6B42]"><ArrowLeft size={14}/> Back</a>
      <p className="text-[10px] font-semibold uppercase tracking-[.16em] text-[#827666]">Artiste™ · The Indian Art House</p>
    </div>

    <div className="mx-auto grid max-w-5xl gap-7">
      {items.map((item, index) => <article key={item.id || index} className="overflow-hidden rounded-[24px] border border-[#B88746]/65 bg-[#FBF8F0] p-4 shadow-[0_14px_40px_rgba(43,35,29,.08)] md:p-6">
        <div className="no-print mb-4 flex flex-wrap items-start justify-between gap-3 border-b border-[#B88746]/35 pb-4">
          <div className="min-w-0">
            <p className="text-[9px] font-bold uppercase tracking-[.2em] text-[#A8793D]">Original A5 Certificate of Authenticity</p>
            <h1 className="mt-1 font-display text-2xl text-[#2F4239]">{item.title || (item.category === 'Photography' ? 'Fine-Art Photograph' : 'Original Painting')}</h1>
            <p className="mt-1 text-xs text-[#756B5C]">By {item.artist_name || 'Artist'}</p>{item.organization_name === 'Art O Adda' && <p className="mt-1 text-[10px] text-[#8A672E]">Presented in collaboration with Art O Adda, Kolkata · Founder &amp; Mentor: Sri Pranab Roy</p>}
            {certificatePresentation(item) && <p className="mt-2 text-xs leading-5 text-[#756B5C]"><b>Presentation:</b> {certificatePresentation(item)}</p>}
            {item.coa_pdf_serial && <p className="mt-1 text-[10px] uppercase tracking-wider text-[#827666]">Archive No. {item.coa_pdf_serial}</p>}
          </div>
          {item.coa_pdf_url && <div className="flex flex-wrap gap-2">
            <a href={item.coa_pdf_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-full border border-[#B88746] bg-white px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-[#2F4239]"><ExternalLink size={13}/> Open Original PDF</a>
            <a href={item.coa_pdf_url} target="_blank" rel="noreferrer" download={item.coa_pdf_filename || undefined} className="inline-flex items-center gap-2 rounded-full bg-[#2F4239] px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-[#F7F2E7]"><Download size={13}/> Download A5 COA</a>
          </div>}
        </div>

        {item.coa_pdf_url ? <iframe
          title={`Original A5 Certificate of Authenticity for ${item.title || 'photograph'}`}
          src={item.coa_pdf_url}
          className="block h-[780px] w-full rounded-xl border border-[#B88746]/45 bg-[#F7F2E7] md:h-[1050px]"
        /> : <div className="rounded-xl border border-dashed border-[#B88746]/60 bg-[#F7F2E7] p-8 text-center">
          <h2 className="font-display text-2xl text-[#2F4239]">The original A5 certificate is being prepared.</h2>
          <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-[#756B5C]">The official certificate PDF has not yet been attached to this paid order. Please refresh after the COA generation process completes, or contact Artiste™ support if it remains unavailable.</p>
        </div>}
      </article>)}

      {!items.length && <div className="rounded-2xl border border-[#B88746]/45 bg-[#FBF8F0] p-8 text-center">
        <h1 className="font-display text-3xl text-[#2F4239]">No Original Artwork Certificate</h1>
        <p className="mt-2 text-sm text-[#756B5C]">This order does not contain a confirmed painting or Fine-Art Photography certificate.</p>
      </div>}
    </div>

    <style jsx global>{`@media print { html, body { background:#F7F2E7 !important; } .no-print { display:none !important; } main { padding:0 !important; } article { border:0 !important; box-shadow:none !important; break-after:page; } iframe { height:1000px !important; border:0 !important; } }`}</style>
  </main>;
}
