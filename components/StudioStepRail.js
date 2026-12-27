'use client';

import { Check } from 'lucide-react';

/** Progress through a long form. Every field stays on the page; a step scrolls to its section. */
export default function StudioStepRail({ steps = [], label = 'Listing steps' }) {
  const complete = steps.filter((step) => step.done).length;
  const next = steps.find((step) => !step.done);

  function goTo(id) {
    const target = document.getElementById(id);
    if (!target) return;
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' });
  }

  return (
    <nav aria-label={label} className="step-rail">
      <ol>
        {steps.map((step, index) => (
          <li key={step.id}>
            <button type="button" onClick={() => goTo(step.id)} data-done={step.done} data-next={step.id === next?.id} aria-label={`Step ${index + 1}, ${step.label}, ${step.done ? 'complete' : 'to do'}`}>
              <span aria-hidden="true">{step.done ? <Check size={13} strokeWidth={3} /> : index + 1}</span>
              {step.label}
            </button>
          </li>
        ))}
      </ol>
      <p aria-live="polite">{next ? `${complete} of ${steps.length} done. Next: ${next.label}.` : 'Everything is filled in. Ready to publish.'}</p>
    </nav>
  );
}
