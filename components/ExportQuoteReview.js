'use client';

import { useEffect, useState } from 'react';
import { hostFetch } from '@/lib/host-fetch';

function Field({ name, label, type = 'number', initial, min = 0 }) {
  return <label className="label">{label}<input className="field mt-1" required name={name} type={type}
    min={type === 'number' ? min : undefined} step={type === 'number' ? 'any' : undefined} defaultValue={initial}/></label>;
}

export default function ExportQuoteReview({ paintings }) {
  const [quotes, setQuotes] = useState([]);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    hostFetch('/api/owner/international-quotes').then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      setQuotes(data.quotes.filter(quote => quote.status === 'draft'));
    }).catch(error => setMessage(error.message));
  }, []);
  async function approve(event, quote) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const number = name => Number(form.get(name));
    const date = new Date(form.get('expiry')).toISOString();
    setBusy(true);
    try {
      const works = quote.selections.map(selection => {
        const id = selection.paintingId;
        const work = paintings.find(row => row.id === id);
        const frame = form.get(id + '-presentation') === 'framed';
        return { id, category: work?.category, presentation: frame ? 'framed' : 'flat', framed: frame,
          customHandlingApproved: frame, glazing: frame ? 'acrylic' : null, classificationReviewed: true,
          customsClassification: form.get(id + '-hsn') };
      });
      const parcels = works.map(({ id }) => ({ workIds: [id], measuredAt: new Date().toISOString(),
        weightKg: number(id + '-weight'), lengthCm: number(id + '-length'), breadthCm: number(id + '-breadth'),
        heightCm: number(id + '-height'), insured: true, insuredCarrierCost: number(id + '-freight'),
        pickupPincode: form.get(id + '-pickup'), courierId: number(id + '-service'), carrierQuoteId: form.get(id + '-carrier') }));
      const response = await hostFetch('/api/owner/international-quotes', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: quote.id, works, parcels, validityEndsAt: date,
          gatewayFeeRate: number('fee') / 100, fxCost: number('fx'), exportHandling: number('handling'),
          landedCosts: { currency: 'INR', country: quote.destination.country, postalCode: quote.destination.postalCode,
            quoteReference: form.get('broker'), expiresAt: date, duty: number('duty'), importTax: number('tax'), brokerage: number('brokerage') } }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setQuotes(current => current.filter(row => row.id !== quote.id));
      setMessage('Duty-paid quote is ready in the collector’s account.');
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  }
  return <section className="mt-5 rounded-2xl border bg-white p-5">
    <h2 className="font-display text-xl">International delivery quotes</h2>
    {message && <p role="status">{message}</p>}
    {!quotes.length && !message && <p className="text-sm">No quotes awaiting review.</p>}
    {quotes.map(quote => <details key={quote.id} className="mt-3 border-t pt-3">
      <summary>{quote.destination.fullName} · {quote.destination.city}, {quote.destination.country}</summary>
      <form className="mt-3 grid gap-3" onSubmit={event => approve(event, quote)}>
        <p>{quote.destination.address}, {quote.destination.postalCode}</p>
        {quote.selections.map(selection => {
          const id = selection.paintingId;
          const work = paintings.find(row => row.id === id);
          const format = selection.photography_presentation_format || selection.art_o_adda_presentation_key || selection.presentation_key || work?.framed_status || '';
          const framed = /frame/i.test(format) && !/unframed/i.test(format);
          return <fieldset key={id} className="grid gap-2 rounded-xl border p-3 sm:grid-cols-3"><legend>{work?.title || id} · {format} {selection.edition_size}</legend>
            <input type="hidden" name={id+'-presentation'} value={framed ? 'framed' : 'flat'}/>
            <Field name={id+'-hsn'} label="Reviewed customs classification" type="text"/>
            {[['weight','Gross weight (kg)'],['length','Length (cm)'],['breadth','Breadth (cm)'],['height','Height (cm)']].map(([key,label]) =>
              <Field key={key} name={id+'-'+key} label={label} min=".01"/>)}
            <Field name={id+'-pickup'} label="Registered pickup PIN" type="text"/>
            <Field name={id+'-service'} label="Insured Shiprocket courier ID" min="1"/>
            <Field name={id+'-carrier'} label="Insured carrier quote reference" type="text"/>
            <Field name={id+'-freight'} label="Insured freight (INR)" min=".01"/>
            {framed && <label><input required type="checkbox"/> Carrier approved this packed frame with acrylic glazing.</label>}
          </fieldset>;
        })}
        <div className="grid gap-2 sm:grid-cols-3">
          <Field name="broker" label="Duty-paid quote reference" type="text"/>
          <Field name="expiry" label="Earliest carrier or broker expiry" type="datetime-local"/>
          {[['duty','Duty (INR)'],['tax','Import tax (INR)'],['brokerage','Brokerage (INR)'],['handling','Export handling (INR)'],['fx','FX provision (INR)'],['fee','Gateway fee including tax (%)']].map(([key,label]) => <Field key={key} name={key} label={label}/>)}
        </div>
        <button className="btn-primary" disabled={busy}>Approve duty-paid quote</button>
      </form>
    </details>)}
  </section>;
}
